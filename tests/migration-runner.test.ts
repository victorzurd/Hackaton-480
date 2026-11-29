import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { describe, test } from "node:test";
import { runMigrations, type Migration, type MigrationSeed } from "../src/db/migration-runner";

const migrationList: Migration[] = [
  { id: "001_auth_fields", sql: "-- 001" },
  { id: "002_itinerarios_personalizados", sql: "-- 002" },
  { id: "003_examen_inicial_curso", sql: "-- 003" },
  { id: "004_tests_interactivos_video", sql: "-- 004 tests" },
  { id: "005_actividades_sin_opcion_multiple", sql: "-- 005 activities" },
  { id: "006_examen_final_curso", sql: "-- 006 finals" },
  { id: "007_palabras_clave_actividades", sql: "-- 007 keywords" },
  { id: "008_cuestionarios_video", sql: "-- 008 video quizzes" },
];
const seed: MigrationSeed = { id: "seed_cs50p_demo", sql: "-- seed CS50P" };
const legacyId = "004_cuestionarios_video";
const legacyChecksum = "044e913a7211a5b96bc402dc58423705a39a9a0f18fcab95ed2cf142a4e22cae";

type StoredHistory = {
  migration_id: string;
  checksum: string;
  source: "migration" | "baseline" | "seed";
};

type FakeOptions = {
  pristine?: boolean;
  populatedWithoutHistory?: boolean;
  seeded?: boolean;
  failMigration?: string;
  finalSchemaValid?: boolean;
  finalIndexValid?: boolean;
};

function checksum(sql: string): string {
  return createHash("sha256").update(sql).digest("hex");
}

function createLock(): () => Promise<() => void> {
  let tail = Promise.resolve();
  return async () => {
    const previous = tail;
    let unlock = (): void => {};
    tail = new Promise<void>((resolve) => {
      unlock = resolve;
    });
    await previous;
    return unlock;
  };
}

function createFakeDatabase(options: FakeOptions = {}) {
  const history = new Map<string, StoredHistory>();
  const executed: string[] = [];
  let seedPresent = options.seeded ?? false;
  let pristine = options.pristine ?? true;
  let transactionHistory: Map<string, StoredHistory> | undefined;
  let transactionExecuted: string[] | undefined;
  let transactionSeedPresent: boolean | undefined;
  let unlock: (() => void) | undefined;
  const acquireLock = createLock();
  let connectCount = 0;

  const client = {
    query: async <T extends Record<string, unknown> = Record<string, unknown>>(
      sql: string,
      values: unknown[] = [],
    ) => {
      const statement = sql.trim();
      if (statement === "BEGIN") {
        transactionHistory = new Map(history);
        transactionExecuted = [...executed];
        transactionSeedPresent = seedPresent;
        return { rows: [], rowCount: 0 };
      }
      if (statement.startsWith("SELECT pg_advisory_xact_lock")) {
        unlock = await acquireLock();
        return { rows: [], rowCount: 1 };
      }
      if (statement === "COMMIT") {
        transactionHistory = undefined;
        transactionExecuted = undefined;
        transactionSeedPresent = undefined;
        unlock?.();
        unlock = undefined;
        return { rows: [], rowCount: 0 };
      }
      if (statement === "ROLLBACK") {
        if (transactionHistory) {
          history.clear();
          for (const [id, row] of transactionHistory) history.set(id, row);
          executed.splice(0, executed.length, ...(transactionExecuted ?? []));
          seedPresent = transactionSeedPresent ?? false;
        }
        transactionHistory = undefined;
        transactionExecuted = undefined;
        transactionSeedPresent = undefined;
        unlock?.();
        unlock = undefined;
        return { rows: [], rowCount: 0 };
      }
      if (statement.startsWith("SELECT to_regnamespace('academy')")) {
        return { rows: [{ exists: true } as T], rowCount: 1 };
      }
      if (statement.startsWith("CREATE TABLE IF NOT EXISTS academy.schema_migrations")) {
        return { rows: [], rowCount: 0 };
      }
      if (statement.includes("columns_valid") && statement.includes("primary_key_valid")) {
        return {
          rows: [{
            columns_valid: true,
            primary_key_valid: true,
            source_check_valid: true,
          } as T],
          rowCount: 1,
        };
      }
      if (statement.startsWith("SELECT migration_id, checksum, source")) {
        return { rows: [...history.values()] as T[], rowCount: history.size };
      }
      if (statement.startsWith("SELECT required.table_name")) {
        const names = values[0] as string[];
        return {
          rows: names.map((table_name) => ({ table_name, present: true }) as T),
          rowCount: names.length,
        };
      }
      if (statement.startsWith("SELECT") && statement.endsWith("AS valid")) {
        return { rows: [{ valid: true } as T], rowCount: 1 };
      }
      if (statement.includes("AS pristine")) {
        return {
          rows: [{
            pristine: pristine && !options.populatedWithoutHistory,
          } as T],
          rowCount: 1,
        };
      }
      if (statement.startsWith("SELECT index_class.relname AS index_name")) {
        const finalPredicate = options.finalIndexValid === false
          ? "((tipo)::text = 'intermedia'::text)"
          : "((tipo)::text = 'final'::text) AND (curso_id IS NOT NULL)";
        return {
          rows: [
            {
              index_name: "uq_evaluacion_final_curso",
              table_name: "evaluaciones",
              table_schema: "academy",
              access_method: "btree",
              is_unique: true,
              is_valid: true,
              is_ready: true,
              has_no_included_columns: true,
              columns: ["curso_id"],
              predicate: options.finalIndexValid === false
                ? finalPredicate
                : "(((tipo)::text = 'final'::text) AND (curso_id IS NOT NULL))",
            },
            {
              index_name: "uq_evaluacion_cuestionario_video",
              table_name: "evaluaciones",
              table_schema: "academy",
              access_method: "btree",
              is_unique: true,
              is_valid: true,
              is_ready: true,
              has_no_included_columns: true,
              columns: ["contenido_id"],
              predicate: "((tipo)::text = 'cuestionario_video'::text)",
            },
          ] as T[],
          rowCount: 2,
        };
      }
      if (statement.startsWith("SELECT table_class.relname AS table_name")) {
        const rows = options.finalSchemaValid === false
          ? []
          : [
              {
                table_name: "evaluaciones",
                constraint_name: "ck_evaluaciones_tipo",
                definition: "CHECK (tipo IN ('inicial', 'intermedia', 'final', 'cuestionario_video'))",
                validated: true,
              },
              {
                table_name: "evaluaciones",
                constraint_name: "ck_evaluaciones_ubicacion",
                definition: "CHECK (tipo = 'final' AND curso_id IS NOT NULL OR tipo = 'cuestionario_video')",
                validated: true,
              },
              {
                table_name: "preguntas",
                constraint_name: "ck_preguntas_tiempo_aparicion",
                definition: "CHECK (tiempo_aparicion IS NULL OR tiempo_aparicion >= 0)",
                validated: true,
              },
              {
                table_name: "preguntas",
                constraint_name: "ck_preguntas_tipo_interaccion",
                definition: "CHECK (tipo_interaccion IN ('ordenar', 'completar_espacios'))",
                validated: true,
              },
            ];
        return { rows: rows as T[], rowCount: rows.length };
      }
      if (statement.startsWith("SELECT table_name, column_name, udt_name")) {
        const rows = [
          { table_name: "preguntas", column_name: "tiempo_aparicion", udt_name: "int4", is_nullable: "YES" },
          { table_name: "preguntas", column_name: "tiempo_video", udt_name: "int4", is_nullable: "YES" },
          { table_name: "preguntas", column_name: "tipo_interaccion", udt_name: "varchar", is_nullable: "YES" },
        ];
        return { rows: rows as T[], rowCount: rows.length };
      }
      if (statement.startsWith("SELECT course.id AS course_id")) {
        const rows = seedPresent
          ? [{
              course_id: "1",
              exact_title: true,
              cs50p_hint: true,
              module_count: 10,
              content_count: 10,
              intermediate_evaluation_count: 10,
              original_intermediate_question_count: 20,
              course_initial_evaluation_count: 1,
              course_initial_question_count: 10,
            }]
          : [];
        return { rows: rows as T[], rowCount: rows.length };
      }
      if (statement.startsWith("INSERT INTO academy.schema_migrations")) {
        const [migration_id, storedChecksum, source] = values as [
          string,
          string,
          StoredHistory["source"],
        ];
        history.set(migration_id, {
          migration_id,
          checksum: storedChecksum,
          source,
        });
        return { rows: [], rowCount: 1 };
      }
      const migration = migrationList.find(({ sql }) => sql.trim() === statement);
      if (migration) {
        executed.push(migration.id);
        if (options.failMigration === migration.id) {
          throw new Error(`Simulated failure in ${migration.id}`);
        }
        pristine = false;
        return { rows: [], rowCount: 0 };
      }
      if (statement === seed.sql) {
        executed.push(seed.id);
        seedPresent = true;
        pristine = false;
        return { rows: [], rowCount: 0 };
      }
      if (statement === "RESET search_path") return { rows: [], rowCount: 0 };
      throw new Error(`Unexpected fake database query: ${statement}`);
    },
    release: () => undefined,
  };

  const pool = {
    connect: async () => {
      connectCount += 1;
      return client as unknown as PoolClient;
    },
  };
  return {
    pool: pool as Pick<Pool, "connect">,
    history,
    executed,
    get connectCount() {
      return connectCount;
    },
    seedPresent: () => seedPresent,
  };
}

function addLegacyHistory(database: ReturnType<typeof createFakeDatabase>): void {
  for (const migration of migrationList.slice(0, 3)) {
    database.history.set(migration.id, {
      migration_id: migration.id,
      checksum: checksum(migration.sql),
      source: "baseline",
    });
  }
  database.history.set(legacyId, {
    migration_id: legacyId,
    checksum: legacyChecksum,
    source: "baseline",
  });
  database.history.set(seed.id, {
    migration_id: seed.id,
    checksum: checksum(seed.sql),
    source: "baseline",
  });
}

describe("runMigrations", () => {
  test("ejecuta migraciones en una instalacion nueva y seed antes de 004–008", async () => {
    const database = createFakeDatabase({ pristine: true });

    const result = await runMigrations(database.pool, migrationList, seed);
    const second = await runMigrations(database.pool, migrationList, seed);

    assert.deepEqual(result.baselined, []);
    assert.deepEqual(database.executed, [
      ...migrationList.slice(0, 3).map(({ id }) => id),
      seed.id,
      ...migrationList.slice(3).map(({ id }) => id),
    ]);
    assert.equal(database.history.size, migrationList.length + 1);
    assert.deepEqual(second.applied, []);
    assert.deepEqual(second.skipped, migrationList.map(({ id }) => id));
    assert.equal(second.seedSkipped, true);
    assert.equal(database.executed.filter((id) => id === "005_actividades_sin_opcion_multiple").length, 1);
  });

  test("rechaza ordenes distintos y no se conecta a la base", async () => {
    const database = createFakeDatabase();
    await assert.rejects(
      runMigrations(database.pool, [...migrationList].reverse(), seed),
      /La secuencia debe ser exactamente/,
    );
    assert.equal(database.connectCount, 0);
  });

  test("revierte la ejecucion y el historial si falla una migracion", async () => {
    const database = createFakeDatabase({ failMigration: "005_actividades_sin_opcion_multiple" });
    await assert.rejects(
      runMigrations(database.pool, migrationList, seed),
      /Simulated failure in 005_actividades_sin_opcion_multiple/,
    );
    assert.equal(database.history.size, 0);
    assert.deepEqual(database.executed, []);
    assert.equal(database.seedPresent(), false);
  });

  test("rechaza una base poblada sin historial para no repetir cambios a ciegas", async () => {
    const database = createFakeDatabase({ pristine: false, populatedWithoutHistory: true });
    await assert.rejects(
      runMigrations(database.pool, migrationList, seed),
      /contiene datos pero no tiene historial/,
    );
    assert.equal(database.history.size, 0);
    assert.deepEqual(database.executed, []);
  });

  test("adopta el registro historico de la antigua 004 y aplica 008 al final", async () => {
    const database = createFakeDatabase({ pristine: false, seeded: true });
    addLegacyHistory(database);

    const result = await runMigrations(database.pool, migrationList, seed);

    assert.equal(database.executed.includes(legacyId), false);
    assert.deepEqual(database.executed, migrationList.slice(3).map(({ id }) => id));
    assert.equal(database.history.has(legacyId), true);
    assert.equal(database.history.has("008_cuestionarios_video"), true);
    assert.deepEqual(result.applied, migrationList.slice(3).map(({ id }) => id));
    assert.equal(result.seedSkipped, true);
  });

  test("rechaza un checksum historico alterado antes de ejecutar migraciones", async () => {
    const database = createFakeDatabase({ pristine: false });
    addLegacyHistory(database);
    const stored = database.history.get("003_examen_inicial_curso");
    assert.ok(stored);
    database.history.set(stored.migration_id, { ...stored, checksum: "incorrect" });

    await assert.rejects(
      runMigrations(database.pool, migrationList, seed),
      /checksum de 003_examen_inicial_curso/,
    );
    assert.deepEqual(database.executed, []);
  });

  test("rechaza un indice de examen por curso con definicion distinta", async () => {
    const database = createFakeDatabase({ pristine: true, finalIndexValid: false });
    await assert.rejects(
      runMigrations(database.pool, migrationList, seed),
      /uq_evaluacion_final_curso/,
    );
    assert.equal(database.history.size, 0);
  });
});
