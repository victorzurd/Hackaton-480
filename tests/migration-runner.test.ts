import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { describe, test } from "node:test";
import { runMigrations, type Migration, type MigrationSeed } from "../src/db/migration-runner";

type StoredHistory = {
  migration_id: string;
  checksum: string;
  source: "migration" | "baseline" | "seed";
};

type FakeDatabaseState = {
  history: Map<string, StoredHistory>;
  committedMigrations: string[];
  committedSeedRuns: number;
  schemaVersion: number;
  pristine: boolean;
  seedPresent: boolean;
};

type FakeDatabaseOptions = {
  pristine?: boolean;
  seeded?: boolean;
  schemaVersion?: number;
  failMigration?: string;
  migrations?: Migration[];
  defect?:
    | "missing-002-index"
    | "wrong-location"
    | "wrong-video-predicate"
    | "missing-function"
    | "missing-trigger"
    | "missing-table"
    | "legacy-initial-predicate"
    | "wrong-initial-predicate"
    | "index-column-order"
    | "index-column-missing"
    | "index-column-extra"
    | "invalid-index"
    | "malformed-column-array"
    | "wrong-fk-order"
    | "wrong-fk-reference"
    | "wrong-fk-referenced-columns"
    | "wrong-fk-action"
    | "unique-column-order"
    | "unique-column-missing"
    | "unique-column-extra";
  arrayFormat?: "javascript" | "postgres-string";
  changedSeedTitle?: boolean;
  recordedHistory?: boolean;
};

const migrationList: Migration[] = [
  { id: "001_auth_fields", sql: "-- migration 001" },
  { id: "002_itinerarios_personalizados", sql: `CREATE OR REPLACE FUNCTION academy.crear_itinerario_al_matricular()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$ BEGIN RETURN NEW; END; $$;` },
  { id: "003_examen_inicial_curso", sql: `CREATE OR REPLACE FUNCTION academy.crear_itinerario_al_matricular()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$ BEGIN -- v003
RETURN NEW; END; $$;` },
  { id: "004_cuestionarios_video", sql: "-- migration 004" },
];
const seed: MigrationSeed = { id: "seed_cs50p_demo", sql: "-- cs50p seed" };
const seedTitle = "Introducción a Python — CS50P (demo)";
const lessonTitles = [
  "Funciones y variables",
  "Condicionales",
  "Bucles",
  "Excepciones",
  "Bibliotecas",
  "Pruebas unitarias",
  "Lectura y escritura de archivos",
  "Expresiones regulares",
  "Programación orientada a objetos",
  "Conceptos adicionales",
];

const locationV4 =
  "CHECK (((((tipo)::text = 'inicial'::text) AND (contenido_id IS NULL) AND (((curso_id IS NOT NULL) AND (modulo_id IS NULL)) OR ((curso_id IS NULL) AND (modulo_id IS NOT NULL)))) OR (((tipo)::text = ANY ((ARRAY['intermedia'::character varying, 'final'::character varying, 'cuestionario_video'::character varying])::text[])) AND (curso_id IS NULL) AND (modulo_id IS NOT NULL) AND (contenido_id IS NOT NULL))))";
const locationV3 = locationV4.replace(", 'cuestionario_video'::character varying", "");
const typeCheck =
  "CHECK (((tipo)::text = ANY ((ARRAY['inicial'::character varying, 'intermedia'::character varying, 'final'::character varying, 'cuestionario_video'::character varying])::text[])))";
const videoPredicate = "((tipo)::text = 'cuestionario_video'::text)";
const triggerDefinition =
  "CREATE TRIGGER trg_crear_itinerario_al_matricular AFTER INSERT OR UPDATE OF estado ON academy.matriculas FOR EACH ROW EXECUTE FUNCTION crear_itinerario_al_matricular()";

function copyState(state: FakeDatabaseState): FakeDatabaseState {
  return {
    history: new Map(state.history),
    committedMigrations: [...state.committedMigrations],
    committedSeedRuns: state.committedSeedRuns,
    schemaVersion: state.schemaVersion,
    pristine: state.pristine,
    seedPresent: state.seedPresent,
  };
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

function postgresArrayLiteral(value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  const escaped = value.map((item) =>
    `"${String(item).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`,
  );
  return `{${escaped.join(",")}}`;
}

function buildSnapshotRows(state: FakeDatabaseState, options: FakeDatabaseOptions) {
  const version = state.schemaVersion;
  const pristineInitializer =
    state.pristine && state.history.size === 0 && state.committedMigrations.length === 0;
  const columns: Record<string, unknown>[] = [];
  const addColumn = (
    table_name: string,
    column_name: string,
    udt_name: string,
    is_nullable: "YES" | "NO",
    column_default: string | null = null,
    character_maximum_length: number | null = null,
  ) => columns.push({
    table_name,
    column_name,
    udt_name,
    is_nullable,
    column_default,
    character_maximum_length,
  });

  addColumn("usuarios", "edad", "int2", "YES");
  addColumn("usuarios", "consentimiento_datos", "bool", "NO", "false");
  addColumn("usuarios", "fecha_consentimiento_datos", "timestamptz", "YES");
  addColumn("usuarios", "bolsa_trabajo", "bool", "NO", "false");
  const constraints: Record<string, unknown>[] = [
    { table_name: "usuarios", constraint_name: "ck_usuarios_edad_rango", constraint_type: "c", definition: "CHECK (((edad IS NULL) OR ((edad >= 0) AND (edad <= 120))))", validated: true, local_columns: ["edad"], referenced_table: null, delete_action: " " },
    { table_name: "usuarios", constraint_name: "ck_usuarios_consentimiento_consistente", constraint_type: "c", definition: "CHECK ((consentimiento_datos = (fecha_consentimiento_datos IS NOT NULL)))", validated: true, local_columns: ["consentimiento_datos", "fecha_consentimiento_datos"], referenced_table: null, delete_action: " " },
    { table_name: "usuarios", constraint_name: "ck_usuarios_bolsa_solo_adultos", constraint_type: "c", definition: "CHECK ((((edad IS NOT NULL) AND (edad >= 18)) OR (NOT bolsa_trabajo)))", validated: true, local_columns: ["edad", "bolsa_trabajo"], referenced_table: null, delete_action: " " },
  ];

  if (version >= 2) {
    addColumn("itinerario_contenidos", "modulo_id", "int8", "NO");
    constraints.push(
      { table_name: "contenidos", constraint_name: "uq_contenidos_id_modulo", constraint_type: "u", definition: "UNIQUE (id, modulo_id)", validated: true, local_columns: ["id", "modulo_id"], referenced_table: null, delete_action: " " },
      { table_name: "itinerarios", constraint_name: "uq_itinerarios_id_modulo", constraint_type: "u", definition: "UNIQUE (id, modulo_id)", validated: true, local_columns: ["id", "modulo_id"], referenced_table: null, delete_action: " " },
      { table_name: "itinerario_contenidos", constraint_name: "fk_itinerario_contenido_modulo", constraint_type: "f", definition: "FOREIGN KEY (contenido_id, modulo_id) REFERENCES academy.contenidos(id, modulo_id) ON DELETE CASCADE", validated: true, local_columns: ["contenido_id", "modulo_id"], referenced_table: "contenidos", delete_action: "c", referenced_columns: ["id", "modulo_id"] },
      { table_name: "itinerario_contenidos", constraint_name: "fk_itinerario_padre_modulo", constraint_type: "f", definition: "FOREIGN KEY (itinerario_id, modulo_id) REFERENCES academy.itinerarios(id, modulo_id) ON DELETE CASCADE", validated: true, local_columns: ["itinerario_id", "modulo_id"], referenced_table: "itinerarios", delete_action: "c", referenced_columns: ["id", "modulo_id"] },
    );
  }
  const contentModuleForeignKey = constraints.find(
    (row) => row.constraint_name === "fk_itinerario_contenido_modulo",
  );
  if (contentModuleForeignKey) {
    if (options.defect === "wrong-fk-order") {
      contentModuleForeignKey.local_columns = ["modulo_id", "contenido_id"];
    } else if (options.defect === "wrong-fk-reference") {
      contentModuleForeignKey.referenced_table = "itinerarios";
    } else if (options.defect === "wrong-fk-referenced-columns") {
      contentModuleForeignKey.referenced_columns = ["modulo_id", "id"];
    } else if (options.defect === "wrong-fk-action") {
      contentModuleForeignKey.delete_action = "a";
    }
  }
  const contentsUniqueConstraint = constraints.find(
    (row) => row.constraint_name === "uq_contenidos_id_modulo",
  );
  if (contentsUniqueConstraint) {
    if (options.defect === "unique-column-order") {
      contentsUniqueConstraint.local_columns = ["modulo_id", "id"];
    } else if (options.defect === "unique-column-missing") {
      contentsUniqueConstraint.local_columns = ["id"];
    } else if (options.defect === "unique-column-extra") {
      contentsUniqueConstraint.local_columns = ["id", "modulo_id", "curso_id"];
    }
  }

  if (version >= 3) {
    addColumn("itinerarios", "orden_personalizado", "int4", "NO", "1");
    addColumn("evaluaciones", "curso_id", "int8", "YES");
    addColumn("evaluaciones", "modulo_id", "int8", "YES");
    addColumn("evaluaciones", "tipo", "varchar", "NO", null, 20);
    constraints.push(
      { table_name: "evaluaciones", constraint_name: "fk_evaluaciones_curso", constraint_type: "f", definition: "FOREIGN KEY (curso_id) REFERENCES academy.cursos(id) ON DELETE CASCADE", validated: true, local_columns: ["curso_id"], referenced_table: "cursos", delete_action: "c", referenced_columns: ["id"] },
      { table_name: "itinerarios", constraint_name: "ck_itinerarios_orden_personalizado", constraint_type: "c", definition: "CHECK ((orden_personalizado > 0))", validated: true, local_columns: ["orden_personalizado"], referenced_table: null, delete_action: " " },
      { table_name: "evaluaciones", constraint_name: "ck_evaluaciones_ubicacion", constraint_type: "c", definition: options.defect === "wrong-location" ? "CHECK (tipo IS NOT NULL)" : version >= 4 ? locationV4 : locationV3, validated: true, local_columns: ["tipo", "contenido_id", "curso_id", "modulo_id"], referenced_table: null, delete_action: " " },
    );
  }

  if (version >= 4) {
    addColumn("preguntas", "tiempo_aparicion", "int4", "YES");
    addColumn("preguntas", "tiempo_video", "int4", "YES");
    addColumn("preguntas", "tipo_interaccion", "varchar", "YES", null, 30);
    constraints.push(
      { table_name: "evaluaciones", constraint_name: "ck_evaluaciones_tipo", constraint_type: "c", definition: typeCheck, validated: true, local_columns: ["tipo"], referenced_table: null, delete_action: " " },
      { table_name: "preguntas", constraint_name: "ck_preguntas_tiempo_aparicion", constraint_type: "c", definition: "CHECK (((tiempo_aparicion IS NULL) OR (tiempo_aparicion >= 0)))", validated: true, local_columns: ["tiempo_aparicion"], referenced_table: null, delete_action: " " },
      { table_name: "preguntas", constraint_name: "ck_preguntas_tipo_interaccion", constraint_type: "c", definition: "CHECK (((tipo_interaccion IS NULL) OR ((tipo_interaccion)::text = ANY ((ARRAY['texto'::character varying, 'opcion_multiple'::character varying, 'verdadero_falso'::character varying, 'drag_drop'::character varying, 'asociacion'::character varying, 'flechas'::character varying, 'respuesta_oral'::character varying, 'ordenar'::character varying, 'completar_espacios'::character varying])::text[]))))", validated: true, local_columns: ["tipo_interaccion"], referenced_table: null, delete_action: " " },
      { table_name: "preguntas", constraint_name: "preguntas_tiempo_video_check", constraint_type: "c", definition: "CHECK ((tiempo_video >= 0))", validated: true, local_columns: ["tiempo_video"], referenced_table: null, delete_action: " " },
    );
  }

  const indexes: Record<string, unknown>[] = [];
  const addIndex = (
    index_name: string,
    table_name: string,
    columns: string[],
    predicate: string | null,
    is_unique = true,
  ) => indexes.push({
    index_name,
    table_name,
    access_method: "btree",
    is_unique,
    is_valid: true,
    is_ready: true,
    columns,
    predicate,
  });
  if (version >= 2) {
    if (!pristineInitializer) {
      addIndex("idx_itinerario_contenidos_itinerario_orden", "itinerario_contenidos", ["itinerario_id", "orden"], null, false);
    }
  }
  if (version >= 3) {
    addIndex("uq_evaluacion_inicial_curso", "evaluaciones", ["curso_id"], "(((tipo)::text = 'inicial'::text) AND (curso_id IS NOT NULL))");
    addIndex(
      "uq_evaluacion_inicial",
      "evaluaciones",
      ["modulo_id"],
      options.defect === "legacy-initial-predicate"
        ? "((tipo)::text = 'inicial'::text)"
        : options.defect === "wrong-initial-predicate"
          ? "(((tipo)::text = 'inicial'::text) AND (curso_id IS NOT NULL))"
        : "(((tipo)::text = 'inicial'::text) AND (curso_id IS NULL))",
    );
  }
  if (version >= 4) {
    addIndex("uq_evaluacion_cuestionario_video", "evaluaciones", ["contenido_id"], options.defect === "wrong-video-predicate" ? "((tipo)::text = 'final'::text)" : videoPredicate);
    addIndex("uq_evaluacion_intermedia", "evaluaciones", ["contenido_id"], "((tipo)::text = 'intermedia'::text)");
    addIndex("uq_evaluacion_final", "evaluaciones", ["contenido_id"], "((tipo)::text = 'final'::text)");
  }
  if (options.defect === "missing-002-index") {
    const index = indexes.findIndex((row) => row.index_name === "idx_itinerario_contenidos_itinerario_orden");
    if (index >= 0) indexes.splice(index, 1);
  }
  const itineraryOrderIndex = indexes.find(
    (row) => row.index_name === "idx_itinerario_contenidos_itinerario_orden",
  );
  if (itineraryOrderIndex) {
    if (options.defect === "index-column-order") {
      itineraryOrderIndex.columns = ["orden", "itinerario_id"];
    } else if (options.defect === "index-column-missing") {
      itineraryOrderIndex.columns = ["itinerario_id"];
    } else if (options.defect === "index-column-extra") {
      itineraryOrderIndex.columns = ["itinerario_id", "orden", "id"];
    }
  }
  if (options.defect === "invalid-index") {
    const videoIndex = indexes.find((row) => row.index_name === "uq_evaluacion_cuestionario_video");
    if (videoIndex) videoIndex.is_valid = false;
  }
  if (options.arrayFormat === "postgres-string") {
    for (const constraint of constraints) {
      constraint.local_columns = postgresArrayLiteral(constraint.local_columns);
      constraint.referenced_columns = postgresArrayLiteral(constraint.referenced_columns);
    }
    for (const index of indexes) index.columns = postgresArrayLiteral(index.columns);
  }
  if (options.defect === "malformed-column-array") {
    const itineraryIndex = indexes.find(
      (row) => row.index_name === "idx_itinerario_contenidos_itinerario_orden",
    );
    if (itineraryIndex) itineraryIndex.columns = "{itinerario_id,orden";
  }

  const functionMigration = migrationList.find(({ id }) =>
    id === (version >= 3 ? "003_examen_inicial_curso" : "002_itinerarios_personalizados"),
  );
  const functionSource = pristineInitializer
    ? "BEGIN IF NEW.estado = 'activo' THEN RETURN NEW; END IF; RETURN NEW; END;"
    : functionMigration?.sql.match(/AS\s+\$\$([\s\S]*?)\$\$;/i)?.[1] ?? "";
  const functions = options.defect === "missing-function" || version < 2
    ? []
    : [{ function_name: "crear_itinerario_al_matricular", language: "plpgsql", result_type: "trigger", source: functionSource }];
  const triggers = options.defect === "missing-trigger" || version < 2
    ? []
    : [{
        trigger_name: "trg_crear_itinerario_al_matricular",
        table_name: "matriculas",
        function_name: "crear_itinerario_al_matricular",
        enabled: "O",
        is_internal: false,
        definition: triggerDefinition,
      }];

  return { columns, constraints, indexes, functions, triggers };
}

function createFakeDatabase(options: FakeDatabaseOptions = {}): {
  pool: Pick<Pool, "connect">;
  state: FakeDatabaseState;
  migrationAttempts: string[];
  seedAttempts: number;
} {
  const state: FakeDatabaseState = {
    history: new Map(),
    committedMigrations: [],
    committedSeedRuns: 0,
    schemaVersion: options.schemaVersion ?? 4,
    pristine: options.pristine ?? true,
    seedPresent: options.seeded ?? false,
  };
  const migrationAttempts: string[] = [];
  let seedAttempts = 0;
  const acquireLock = createLock();
  const knownMigrations = options.migrations ?? migrationList;

  if (options.recordedHistory) {
    for (const migration of migrationList) {
      state.history.set(migration.id, {
        migration_id: migration.id,
        checksum: createHash("sha256").update(migration.sql).digest("hex"),
        source: "baseline",
      });
    }
    state.history.set(seed.id, {
      migration_id: seed.id,
      checksum: createHash("sha256").update(seed.sql).digest("hex"),
      source: "baseline",
    });
  }

  const pool = {
    connect: async () => {
      let snapshot: FakeDatabaseState | undefined;
      let unlock: (() => void) | undefined;

      const client = {
        query: async (sql: string, values: unknown[] = []) => {
          const statement = sql.trim();
          if (statement === "BEGIN") return { rows: [], rowCount: 0 };
          if (statement.startsWith("SELECT pg_advisory_xact_lock")) {
            unlock = await acquireLock();
            snapshot = copyState(state);
            return { rows: [], rowCount: 1 };
          }
          if (statement === "COMMIT") {
            snapshot = undefined;
            unlock?.();
            unlock = undefined;
            return { rows: [], rowCount: 0 };
          }
          if (statement === "ROLLBACK") {
            if (snapshot) {
              state.history = new Map(snapshot.history);
              state.committedMigrations = [...snapshot.committedMigrations];
              state.committedSeedRuns = snapshot.committedSeedRuns;
              state.schemaVersion = snapshot.schemaVersion;
              state.pristine = snapshot.pristine;
              state.seedPresent = snapshot.seedPresent;
            }
            snapshot = undefined;
            unlock?.();
            unlock = undefined;
            return { rows: [], rowCount: 0 };
          }
          if (statement.startsWith("SELECT to_regnamespace('academy')")) {
            return { rows: [{ exists: true }], rowCount: 1 };
          }
          if (statement.startsWith("CREATE TABLE IF NOT EXISTS academy.schema_migrations")) {
            return { rows: [], rowCount: 0 };
          }
          if (statement.startsWith("SELECT migration_id, checksum, source")) {
            const rows = [...state.history.values()];
            return { rows, rowCount: rows.length };
          }
          if (statement.startsWith("SELECT required.table_name")) {
            const rows = [
              "usuarios", "tutor_alumnos", "cursos", "matriculas", "modulos",
              "contenidos", "transcripciones", "fragmentos_transcripcion",
              "evaluaciones", "preguntas", "opciones_pregunta", "evaluacion_preguntas",
              "intentos_evaluacion", "respuestas", "progreso_contenido", "itinerarios",
              "itinerario_contenidos", "sesiones_tutoria", "mensajes_tutoria",
              "recomendaciones_repaso", "podcasts",
            ].map((table_name) => ({ table_name, present: !(options.defect === "missing-table" && table_name === "itinerarios") }));
            return { rows, rowCount: rows.length };
          }
          if (statement.includes("AS pristine")) {
            return { rows: [{ pristine: state.pristine }], rowCount: 1 };
          }
          if (statement.startsWith("SELECT table_name, column_name")) {
            return { rows: buildSnapshotRows(state, options).columns, rowCount: 0 };
          }
          if (statement.startsWith("SELECT table_class.relname AS table_name")) {
            return { rows: buildSnapshotRows(state, options).constraints, rowCount: 0 };
          }
          if (statement.startsWith("SELECT index_class.relname AS index_name")) {
            return { rows: buildSnapshotRows(state, options).indexes, rowCount: 0 };
          }
          if (statement.startsWith("SELECT proc.proname AS function_name")) {
            return { rows: buildSnapshotRows(state, options).functions, rowCount: 0 };
          }
          if (statement.startsWith("SELECT trigger_row.tgname AS trigger_name")) {
            return { rows: buildSnapshotRows(state, options).triggers, rowCount: 0 };
          }
          if (statement.startsWith("SELECT course.id AS course_id")) {
            if (!state.seedPresent && !options.changedSeedTitle) return { rows: [], rowCount: 0 };
            const seeded = state.seedPresent || options.changedSeedTitle;
            return {
              rows: [{
                course_id: "1",
                exact_title: seeded && !options.changedSeedTitle,
                cs50p_hint: seeded,
                module_count: seeded ? 10 : 0,
                content_count: seeded ? 10 : 0,
                known_module_count: seeded ? 10 : 0,
                known_video_count: seeded ? 10 : 0,
                intermediate_evaluation_count: seeded ? 10 : 0,
                original_intermediate_question_count: seeded ? 20 : 0,
                course_initial_evaluation_count: seeded ? 1 : 0,
                course_initial_question_count: seeded ? 10 : 0,
              }],
              rowCount: 1,
            };
          }
          if (statement.startsWith("SELECT checksum FROM academy.schema_migrations")) {
            const row = state.history.get(String(values[0]));
            return { rows: row ? [{ checksum: row.checksum }] : [], rowCount: row ? 1 : 0 };
          }
          if (statement.startsWith("INSERT INTO academy.schema_migrations")) {
            const [migrationId, storedChecksum, source] = values as [string, string, StoredHistory["source"]];
            state.history.set(migrationId, {
              migration_id: migrationId,
              checksum: storedChecksum,
              source,
            });
            return { rows: [], rowCount: 1 };
          }

          const migration = knownMigrations.find((item) => item.sql.trim() === statement);
          if (migration) {
            migrationAttempts.push(migration.id);
            if (options.failMigration === migration.id) {
              throw new Error(`Fallo simulado en ${migration.id}`);
            }
            state.committedMigrations.push(migration.id);
            state.schemaVersion = migrationList.findIndex(({ id }) => id === migration.id) + 1;
            return { rows: [], rowCount: 0 };
          }
          if (statement === seed.sql) {
            seedAttempts += 1;
            state.committedSeedRuns += 1;
            state.seedPresent = true;
            state.pristine = false;
            return { rows: [], rowCount: 0 };
          }
          if (statement === "RESET search_path") return { rows: [], rowCount: 0 };
          throw new Error(`Consulta no prevista en fake DB: ${statement}`);
        },
        release: () => undefined,
      };

      return client as unknown as PoolClient;
    },
  };

  return {
    pool: pool as Pick<Pool, "connect">,
    state,
    migrationAttempts,
    get seedAttempts() {
      return seedAttempts;
    },
  };
}

describe("runMigrations", () => {
  test("ejecuta migraciones en orden y seed una sola vez en una instalación vacía", async () => {
    const database = createFakeDatabase({ pristine: true });

    const first = await runMigrations(database.pool, [...migrationList].reverse(), seed);
    const second = await runMigrations(database.pool, [...migrationList].reverse(), seed);

    assert.deepEqual(first.applied, migrationList.map(({ id }) => id));
    assert.equal(first.seedApplied, true);
    assert.deepEqual(second.applied, []);
    assert.deepEqual(second.skipped, migrationList.map(({ id }) => id));
    assert.equal(second.seedSkipped, true);
    assert.deepEqual(database.state.committedMigrations, migrationList.map(({ id }) => id));
    assert.equal(database.state.committedSeedRuns, 1);
    assert.equal(database.migrationAttempts.length, migrationList.length);
    assert.equal(database.seedAttempts, 1);
  });

  test("registra una migración solo después de que su SQL termina correctamente", async () => {
    const database = createFakeDatabase({ failMigration: "002_itinerarios_personalizados" });

    await assert.rejects(
      runMigrations(database.pool, migrationList, seed),
      /Fallo simulado en 002_itinerarios_personalizados/,
    );

    assert.equal(database.state.history.has("001_auth_fields"), true);
    assert.equal(database.state.history.has("002_itinerarios_personalizados"), false);
    assert.deepEqual(database.state.committedMigrations, ["001_auth_fields"]);
    assert.equal(database.state.committedSeedRuns, 0);
  });

  test("revierte la transacción fallida y no guarda su registro", async () => {
    const database = createFakeDatabase({ failMigration: "004_cuestionarios_video" });

    await assert.rejects(
      runMigrations(database.pool, migrationList, seed),
      /Fallo simulado en 004_cuestionarios_video/,
    );

    assert.equal(database.state.history.has("004_cuestionarios_video"), false);
    assert.deepEqual(database.state.committedMigrations, [
      "001_auth_fields",
      "002_itinerarios_personalizados",
      "003_examen_inicial_curso",
    ]);
    assert.equal(database.seedAttempts, 0);
  });

  test("serializa procesos concurrentes para que cada migración y el seed se ejecuten una vez", async () => {
    const database = createFakeDatabase({ pristine: true });

    const summaries = await Promise.all([
      runMigrations(database.pool, migrationList, seed),
      runMigrations(database.pool, migrationList, seed),
    ]);

    assert.equal(database.migrationAttempts.length, migrationList.length);
    assert.equal(database.seedAttempts, 1);
    assert.equal(database.state.history.size, migrationList.length + 1);
    assert.equal(summaries.reduce((count, item) => count + item.applied.length, 0), migrationList.length);
  });

  test("baselinea una instalación existente completa sin reejecutar SQL histórico", async () => {
    const database = createFakeDatabase({ pristine: false, seeded: true });

    const summary = await runMigrations(database.pool, migrationList, seed);

    assert.deepEqual(summary.baselined, migrationList.map(({ id }) => id));
    assert.equal(summary.seedBaselined, true);
    assert.deepEqual(summary.applied, []);
    assert.deepEqual(summary.skipped, migrationList.map(({ id }) => id));
    assert.deepEqual(database.migrationAttempts, []);
    assert.equal(database.seedAttempts, 0);
  });

  test("normaliza arrays PostgreSQL y acepta la definición histórica equivalente del índice inicial", async () => {
    const database = createFakeDatabase({
      pristine: false,
      seeded: true,
      arrayFormat: "postgres-string",
      defect: "legacy-initial-predicate",
    });

    const summary = await runMigrations(database.pool, migrationList, seed);

    assert.deepEqual(summary.baselined, migrationList.map(({ id }) => id));
    assert.equal(summary.seedBaselined, true);
    assert.deepEqual(database.migrationAttempts, []);
    assert.equal(database.seedAttempts, 0);
  });

  test("rechaza otras variantes del predicado del índice inicial", async () => {
    const database = createFakeDatabase({
      pristine: false,
      seeded: true,
      defect: "wrong-initial-predicate",
    });

    await assert.rejects(
      runMigrations(database.pool, migrationList, seed),
      /uq_evaluacion_inicial/,
    );
    assert.equal(database.state.history.size, 0);
  });

  test("no crea baseline si falta un índice importante de 002", async () => {
    const database = createFakeDatabase({
      pristine: false,
      seeded: true,
      defect: "missing-002-index",
    });

    await assert.rejects(
      runMigrations(database.pool, migrationList, seed),
      /idx_itinerario_contenidos_itinerario_orden/,
    );
    assert.equal(database.state.history.size, 0);
  });

  test("rechaza índices con columnas desordenadas, ausentes o adicionales", async () => {
    for (const defect of [
      "index-column-order",
      "index-column-missing",
      "index-column-extra",
    ] as const) {
      const database = createFakeDatabase({ pristine: false, seeded: true, defect });

      await assert.rejects(
        runMigrations(database.pool, migrationList, seed),
        /idx_itinerario_contenidos_itinerario_orden/,
      );
      assert.equal(database.state.history.size, 0);
    }
  });

  test("rechaza restricciones únicas con columnas desordenadas, ausentes o adicionales", async () => {
    for (const defect of [
      "unique-column-order",
      "unique-column-missing",
      "unique-column-extra",
    ] as const) {
      const database = createFakeDatabase({ pristine: false, seeded: true, defect });

      await assert.rejects(
        runMigrations(database.pool, migrationList, seed),
        /uq_contenidos_id_modulo/,
      );
      assert.equal(database.state.history.size, 0);
    }
  });

  test("rechaza índices no válidos aunque su definición coincida", async () => {
    const database = createFakeDatabase({
      pristine: false,
      seeded: true,
      defect: "invalid-index",
    });

    await assert.rejects(
      runMigrations(database.pool, migrationList, seed),
      /uq_evaluacion_cuestionario_video/,
    );
    assert.equal(database.state.history.size, 0);
  });

  test("rechaza una representación de columnas PostgreSQL malformada", async () => {
    const database = createFakeDatabase({
      pristine: false,
      seeded: true,
      defect: "malformed-column-array",
    });

    await assert.rejects(
      runMigrations(database.pool, migrationList, seed),
      /idx_itinerario_contenidos_itinerario_orden/,
    );
    assert.equal(database.state.history.size, 0);
  });

  test("rechaza claves foráneas con orden, referencia, columnas o acción incorrectos", async () => {
    for (const defect of [
      "wrong-fk-order",
      "wrong-fk-reference",
      "wrong-fk-referenced-columns",
      "wrong-fk-action",
    ] as const) {
      const database = createFakeDatabase({ pristine: false, seeded: true, defect });

      await assert.rejects(
        runMigrations(database.pool, migrationList, seed),
        /FK fk_itinerario_contenido_modulo/,
      );
      assert.equal(database.state.history.size, 0);
    }
  });

  test("rechaza una restricción de ubicación con definición incorrecta", async () => {
    const database = createFakeDatabase({ pristine: false, seeded: true, defect: "wrong-location" });

    await assert.rejects(
      runMigrations(database.pool, migrationList, seed),
      /ck_evaluaciones_ubicacion/,
    );
    assert.equal(database.state.history.size, 0);
  });

  test("rechaza un índice de cuestionario de vídeo con predicado incorrecto", async () => {
    const database = createFakeDatabase({
      pristine: false,
      seeded: true,
      defect: "wrong-video-predicate",
    });

    await assert.rejects(
      runMigrations(database.pool, migrationList, seed),
      /uq_evaluacion_cuestionario_video/,
    );
    assert.equal(database.state.history.size, 0);
  });

  test("rechaza una función o trigger ausente", async () => {
    for (const defect of ["missing-function", "missing-trigger"] as const) {
      const database = createFakeDatabase({ pristine: false, seeded: true, defect });
      await assert.rejects(
        runMigrations(database.pool, migrationList, seed),
        defect === "missing-function" ? /función academy/ : /trigger trg_crear/,
      );
      assert.equal(database.state.history.size, 0);
    }
  });

  test("no ejecuta el seed si detecta un curso CS50P con título modificado", async () => {
    const database = createFakeDatabase({
      pristine: false,
      changedSeedTitle: true,
    });

    await assert.rejects(
      runMigrations(database.pool, migrationList, seed),
      /no se puede reconocer con seguridad el seed CS50P/i,
    );
    assert.equal(database.state.history.size, 0);
    assert.equal(database.seedAttempts, 0);
  });

  test("falla si el historial existe pero el esquema cambió después", async () => {
    const database = createFakeDatabase({
      pristine: false,
      seeded: true,
      recordedHistory: true,
      defect: "wrong-video-predicate",
    });

    await assert.rejects(
      runMigrations(database.pool, migrationList, seed),
      /uq_evaluacion_cuestionario_video/,
    );
    assert.equal(database.seedAttempts, 0);
  });

  test("falla cerrada ante un esquema parcial sin escribir baseline", async () => {
    const database = createFakeDatabase({
      pristine: false,
      seeded: false,
      schemaVersion: 2,
      defect: "missing-table",
    });

    await assert.rejects(runMigrations(database.pool, migrationList, seed), /falta la tabla academy\.itinerarios/);
    assert.equal(database.state.history.size, 0);
    assert.deepEqual(database.migrationAttempts, []);
  });

  test("rechaza una instalación vacía cuyo esquema no coincide con Database.sql", async () => {
    const database = createFakeDatabase({
      pristine: true,
      defect: "wrong-location",
    });

    await assert.rejects(
      runMigrations(database.pool, migrationList, seed),
      /ck_evaluaciones_ubicacion/,
    );
    assert.equal(database.state.history.size, 0);
    assert.deepEqual(database.migrationAttempts, []);
  });

  test("rechaza un conjunto de migraciones futuro sin verificador", async () => {
    const migrations = [...migrationList, { id: "005_future_change", sql: "-- migration 005" }];
    const database = createFakeDatabase({ pristine: false, seeded: true, migrations });

    await assert.rejects(
      runMigrations(database.pool, migrations, seed),
      /Falta verificación estructural para: 005_future_change/,
    );
    assert.equal(database.state.history.size, 0);
  });
});
