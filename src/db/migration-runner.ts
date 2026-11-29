import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";

export type Migration = {
  id: string;
  sql: string;
};

export type MigrationSeed = {
  id: string;
  sql: string;
};

export type MigrationRunSummary = {
  applied: string[];
  skipped: string[];
  baselined: string[];
  seedApplied: boolean;
  seedSkipped: boolean;
  seedBaselined: boolean;
};

type HistoryRow = {
  migration_id: string;
  checksum: string;
  source: "migration" | "baseline" | "seed";
};

type SeedProfile = {
  course_id: string;
  exact_title: boolean;
  cs50p_hint: boolean;
  module_count: number;
  content_count: number;
  intermediate_evaluation_count: number;
  original_intermediate_question_count: number;
  course_initial_evaluation_count: number;
  course_initial_question_count: number;
};

type IndexRow = {
  index_name: string;
  table_name: string;
  table_schema: string;
  access_method: string;
  is_unique: boolean;
  is_valid: boolean;
  is_ready: boolean;
  has_no_included_columns: boolean;
  columns: unknown;
  predicate: string | null;
};

type ConstraintRow = {
  table_name: string;
  constraint_name: string;
  definition: string;
  validated: boolean;
};

const MIGRATION_IDS = [
  "001_auth_fields",
  "002_itinerarios_personalizados",
  "003_examen_inicial_curso",
  "004_tests_interactivos_video",
  "005_actividades_sin_opcion_multiple",
  "006_examen_final_curso",
  "007_palabras_clave_actividades",
  "008_cuestionarios_video",
] as const;
const SEED_ID = "seed_cs50p_demo";
const LEGACY_VIDEO_MIGRATION_ID = "004_cuestionarios_video";
const LEGACY_VIDEO_MIGRATION_CHECKSUM =
  "044e913a7211a5b96bc402dc58423705a39a9a0f18fcab95ed2cf142a4e22cae";
const LEGACY_RUNNER_CHECKSUMS: Record<string, string[]> = {
  "001_auth_fields": [
    "4b3c8a5b66b5bc1639309840263bf2e2c4ec202402bdfcc90e216df32d87eb99",
  ],
  "002_itinerarios_personalizados": [
    "1e589bc8fd31300822b22ead51349a38874d756dcf3cf2d889467966993406a8",
  ],
  "003_examen_inicial_curso": [
    "cdbe1c40c90f9800af6e4fbd4f614413acfe9d6b6aae64bef2f20eee9600cf31",
  ],
  [SEED_ID]: [
    "25c2e56a04315c90034a610ad68c7f16dbd55dad79f7ad23b7bc05e179d01e42",
  ],
};
const SEED_TITLE = "Introducción a Python — CS50P (demo)";
const LESSON_TITLES = [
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
const LOCK_CLASS_ID = 480;
const LOCK_OBJECT_ID = 48001;

const REQUIRED_TABLES = [
  "usuarios",
  "tutor_alumnos",
  "cursos",
  "matriculas",
  "modulos",
  "contenidos",
  "transcripciones",
  "fragmentos_transcripcion",
  "evaluaciones",
  "preguntas",
  "opciones_pregunta",
  "evaluacion_preguntas",
  "intentos_evaluacion",
  "respuestas",
  "progreso_contenido",
  "itinerarios",
  "itinerario_contenidos",
  "sesiones_tutoria",
  "mensajes_tutoria",
  "recomendaciones_repaso",
  "podcasts",
];

const PRISTINE_QUERY = `
  SELECT
    NOT EXISTS (SELECT 1 FROM academy.usuarios)
    AND NOT EXISTS (SELECT 1 FROM academy.tutor_alumnos)
    AND NOT EXISTS (SELECT 1 FROM academy.cursos)
    AND NOT EXISTS (SELECT 1 FROM academy.matriculas)
    AND NOT EXISTS (SELECT 1 FROM academy.modulos)
    AND NOT EXISTS (SELECT 1 FROM academy.contenidos)
    AND NOT EXISTS (SELECT 1 FROM academy.transcripciones)
    AND NOT EXISTS (SELECT 1 FROM academy.fragmentos_transcripcion)
    AND NOT EXISTS (SELECT 1 FROM academy.evaluaciones)
    AND NOT EXISTS (SELECT 1 FROM academy.preguntas)
    AND NOT EXISTS (SELECT 1 FROM academy.opciones_pregunta)
    AND NOT EXISTS (SELECT 1 FROM academy.evaluacion_preguntas)
    AND NOT EXISTS (SELECT 1 FROM academy.intentos_evaluacion)
    AND NOT EXISTS (SELECT 1 FROM academy.respuestas)
    AND NOT EXISTS (SELECT 1 FROM academy.progreso_contenido)
    AND NOT EXISTS (SELECT 1 FROM academy.itinerarios)
    AND NOT EXISTS (SELECT 1 FROM academy.itinerario_contenidos)
    AND NOT EXISTS (SELECT 1 FROM academy.sesiones_tutoria)
    AND NOT EXISTS (SELECT 1 FROM academy.mensajes_tutoria)
    AND NOT EXISTS (SELECT 1 FROM academy.recomendaciones_repaso)
    AND NOT EXISTS (SELECT 1 FROM academy.podcasts) AS pristine
`;

const REQUIRED_TABLES_QUERY = `
  SELECT required.table_name,
         to_regclass(format('%I.%I', 'academy', required.table_name)) IS NOT NULL AS present
  FROM unnest($1::text[]) AS required(table_name)
  ORDER BY required.table_name
`;

const HISTORY_SHAPE_QUERY = `
  SELECT
    (SELECT count(*) = 4 FROM information_schema.columns
     WHERE table_schema = 'academy' AND table_name = 'schema_migrations'
       AND (column_name, udt_name) IN (
         ('migration_id', 'text'),
         ('checksum', 'text'),
         ('applied_at', 'timestamptz'),
         ('source', 'text')
       )) AS columns_valid,
    EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conrelid = 'academy.schema_migrations'::regclass
        AND contype = 'p'
        AND pg_get_constraintdef(oid) = 'PRIMARY KEY (migration_id)'
    ) AS primary_key_valid,
    EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conrelid = 'academy.schema_migrations'::regclass
        AND contype = 'c'
        AND lower(pg_get_constraintdef(oid)) LIKE '%migration%'
        AND lower(pg_get_constraintdef(oid)) LIKE '%baseline%'
        AND lower(pg_get_constraintdef(oid)) LIKE '%seed%'
    ) AS source_check_valid
`;

const HISTORY_QUERY = `
  SELECT migration_id, checksum, source
  FROM academy.schema_migrations
`;

const SEED_PROFILE_QUERY = `
  SELECT course.id AS course_id,
         course.titulo = $1
           AND count(DISTINCT content.id) = cardinality($2::text[])
           AND count(DISTINCT content.titulo) FILTER (
             WHERE content.titulo = ANY($2::text[])
           ) = cardinality($2::text[]) AS exact_title,
         (coalesce(course.titulo, '') || ' ' || coalesce(course.descripcion, '')) ILIKE '%CS50P%' AS cs50p_hint,
         count(DISTINCT module.id)::int AS module_count,
         count(DISTINCT content.id)::int AS content_count,
         count(DISTINCT evaluation.id) FILTER (
           WHERE evaluation.tipo = 'intermedia'
         )::int AS intermediate_evaluation_count,
         count(DISTINCT evaluation_question.pregunta_id) FILTER (
           WHERE evaluation.tipo = 'intermedia' AND evaluation_question.origen = 'original'
         )::int AS original_intermediate_question_count,
         count(DISTINCT evaluation.id) FILTER (
           WHERE evaluation.tipo = 'inicial' AND evaluation.curso_id = course.id
         )::int AS course_initial_evaluation_count,
         count(DISTINCT evaluation_question.pregunta_id) FILTER (
           WHERE evaluation.tipo = 'inicial' AND evaluation.curso_id = course.id
         )::int AS course_initial_question_count
  FROM academy.cursos course
  LEFT JOIN academy.modulos module ON module.curso_id = course.id
  LEFT JOIN academy.contenidos content ON content.modulo_id = module.id
  LEFT JOIN academy.evaluaciones evaluation
    ON evaluation.curso_id = course.id OR evaluation.modulo_id = module.id
  LEFT JOIN academy.evaluacion_preguntas evaluation_question
    ON evaluation_question.evaluacion_id = evaluation.id
  GROUP BY course.id, course.titulo, course.descripcion
`;

const FINAL_INDEXES_QUERY = `
  SELECT index_class.relname AS index_name,
         table_class.relname AS table_name,
         table_namespace.nspname AS table_schema,
         access_method.amname AS access_method,
         index_row.indisunique AS is_unique,
         index_row.indisvalid AS is_valid,
         index_row.indisready AS is_ready,
         index_row.indnatts = index_row.indnkeyatts AS has_no_included_columns,
         ARRAY(
           SELECT attribute.attname::text
           FROM unnest(index_row.indkey) WITH ORDINALITY AS key(attnum, ordinal)
           JOIN pg_attribute attribute
             ON attribute.attrelid = index_row.indrelid
            AND attribute.attnum = key.attnum
           WHERE key.ordinal <= index_row.indnkeyatts
           ORDER BY key.ordinal
         ) AS columns,
         pg_get_expr(index_row.indpred, index_row.indrelid) AS predicate
  FROM pg_index index_row
  JOIN pg_class index_class ON index_class.oid = index_row.indexrelid
  JOIN pg_class table_class ON table_class.oid = index_row.indrelid
  JOIN pg_namespace table_namespace ON table_namespace.oid = table_class.relnamespace
  JOIN pg_am access_method ON access_method.oid = index_class.relam
  WHERE table_namespace.nspname = 'academy'
    AND index_class.relname IN (
      'uq_evaluacion_final_curso',
      'uq_evaluacion_cuestionario_video'
    )
`;

const FINAL_CONSTRAINTS_QUERY = `
  SELECT table_class.relname AS table_name,
         constraint_row.conname AS constraint_name,
         pg_get_constraintdef(constraint_row.oid) AS definition,
         constraint_row.convalidated AS validated
  FROM pg_constraint constraint_row
  JOIN pg_class table_class ON table_class.oid = constraint_row.conrelid
  JOIN pg_namespace table_namespace ON table_namespace.oid = table_class.relnamespace
  WHERE table_namespace.nspname = 'academy'
    AND (
      (table_class.relname = 'evaluaciones'
       AND constraint_row.conname IN ('ck_evaluaciones_tipo', 'ck_evaluaciones_ubicacion'))
      OR
      (table_class.relname = 'preguntas'
       AND constraint_row.conname IN (
         'ck_preguntas_tiempo_aparicion',
         'ck_preguntas_tipo_interaccion'
       ))
    )
`;

const FINAL_COLUMNS_QUERY = `
  SELECT table_name, column_name, udt_name, is_nullable
  FROM information_schema.columns
  WHERE table_schema = 'academy'
    AND (table_name, column_name) IN (
      ('preguntas', 'tiempo_aparicion'),
      ('preguntas', 'tiempo_video'),
      ('preguntas', 'tipo_interaccion')
    )
`;

const CHECKSUM_SQL = (sql: string) =>
  createHash("sha256").update(sql.replace(/\r\n/g, "\n")).digest("hex");

function normalizeSql(sql: string): string {
  return sql
    .toLowerCase()
    .replace(/::(?:character varying|text)(?:\[\])?/g, "")
    .replace(/\s+/g, "");
}

function normalizeColumns(value: unknown): string[] | null {
  if (Array.isArray(value) && value.every((item) => typeof item === "string")) {
    return value as string[];
  }
  if (typeof value !== "string" || !value.startsWith("{") || !value.endsWith("}")) {
    return null;
  }
  const body = value.slice(1, -1);
  return body === "" ? [] : body.split(",");
}

function expectedIndex(
  indexes: IndexRow[],
  name: string,
  column: string,
  predicate: string,
): boolean {
  const index = indexes.find((row) => row.index_name === name);
  return Boolean(
    index
    && index.table_name === "evaluaciones"
    && index.table_schema === "academy"
    && index.access_method === "btree"
    && index.is_unique
    && index.is_valid
    && index.is_ready
    && index.has_no_included_columns
    && JSON.stringify(normalizeColumns(index.columns)) === JSON.stringify([column])
    && index.predicate !== null
    && normalizeSql(index.predicate) === normalizeSql(predicate),
  );
}

function assertFinalSchema(
  indexes: IndexRow[],
  constraints: ConstraintRow[],
  columns: Array<{ table_name: string; column_name: string; udt_name: string; is_nullable: string }>,
): void {
  const issues: string[] = [];
  if (!expectedIndex(
    indexes,
    "uq_evaluacion_final_curso",
    "curso_id",
    "(((tipo)::text = 'final'::text) AND (curso_id IS NOT NULL))",
  )) {
    issues.push("uq_evaluacion_final_curso no conserva su definición por curso");
  }
  if (!expectedIndex(
    indexes,
    "uq_evaluacion_cuestionario_video",
    "contenido_id",
    "((tipo)::text = 'cuestionario_video'::text)",
  )) {
    issues.push("uq_evaluacion_cuestionario_video no es único por contenido");
  }

  const constraint = (table: string, name: string) =>
    constraints.find((row) => row.table_name === table && row.constraint_name === name);
  const typeCheck = constraint("evaluaciones", "ck_evaluaciones_tipo");
  if (
    !typeCheck?.validated
    || !normalizeSql(typeCheck.definition).includes("cuestionario_video")
  ) {
    issues.push("ck_evaluaciones_tipo no permite cuestionario_video");
  }
  const locationCheck = constraint("evaluaciones", "ck_evaluaciones_ubicacion");
  if (
    !locationCheck?.validated
    || !normalizeSql(locationCheck.definition).includes("cuestionario_video")
    || !normalizeSql(locationCheck.definition).includes("'final'")
    || !normalizeSql(locationCheck.definition).includes("curso_idisnotnull")
  ) {
    issues.push("ck_evaluaciones_ubicacion no conserva las ubicaciones de final y vídeo");
  }
  const appearanceCheck = constraint("preguntas", "ck_preguntas_tiempo_aparicion");
  if (!appearanceCheck?.validated || !normalizeSql(appearanceCheck.definition).includes("tiempo_aparicion>=0")) {
    issues.push("ck_preguntas_tiempo_aparicion falta o es incompatible");
  }
  const interactionCheck = constraint("preguntas", "ck_preguntas_tipo_interaccion");
  if (
    !interactionCheck?.validated
    || !normalizeSql(interactionCheck.definition).includes("ordenar")
    || !normalizeSql(interactionCheck.definition).includes("completar_espacios")
  ) {
    issues.push("ck_preguntas_tipo_interaccion no permite los tipos requeridos");
  }

  for (const [column, type] of [
    ["tiempo_aparicion", "int4"],
    ["tiempo_video", "int4"],
    ["tipo_interaccion", "varchar"],
  ] as const) {
    if (!columns.some((row) =>
      row.table_name === "preguntas"
      && row.column_name === column
      && row.udt_name === type
      && row.is_nullable === "YES"
    )) {
      issues.push(`preguntas.${column} falta o tiene tipo/nullabilidad incompatible`);
    }
  }

  if (issues.length > 0) {
    throw new Error(`El esquema final no coincide con la migración 008: ${issues.join("; ")}.`);
  }
}

async function inTransaction<T>(client: PoolClient, action: () => Promise<T>): Promise<T> {
  await client.query("BEGIN");
  try {
    await client.query("SELECT pg_advisory_xact_lock($1, $2)", [LOCK_CLASS_ID, LOCK_OBJECT_ID]);
    const result = await action();
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      throw new AggregateError(
        [error, rollbackError],
        "Falló una transacción de migración y también su rollback.",
      );
    }
    throw error;
  }
}

async function verifyHistoryTable(client: PoolClient): Promise<void> {
  const result = await client.query<{
    columns_valid: boolean;
    primary_key_valid: boolean;
    source_check_valid: boolean;
  }>(
    HISTORY_SHAPE_QUERY,
  );
  if (
    !result.rows[0]?.columns_valid
    || !result.rows[0]?.primary_key_valid
    || !result.rows[0]?.source_check_valid
  ) {
    throw new Error("academy.schema_migrations existe con una estructura incompatible.");
  }
}

async function readHistory(client: PoolClient): Promise<HistoryRow[]> {
  const result = await client.query<HistoryRow>(HISTORY_QUERY);
  return result.rows;
}

async function insertHistory(
  client: PoolClient,
  id: string,
  sql: string,
  source: HistoryRow["source"],
): Promise<void> {
  await client.query(
    `INSERT INTO academy.schema_migrations (migration_id, checksum, source)
     VALUES ($1, $2, $3)`,
    [id, CHECKSUM_SQL(sql), source],
  );
}

async function isPristine(client: PoolClient): Promise<boolean> {
  const result = await client.query<{ pristine: boolean }>(PRISTINE_QUERY);
  return result.rows[0]?.pristine ?? false;
}

async function assertRequiredSchema(client: PoolClient): Promise<void> {
  const tables = await client.query<{ table_name: string; present: boolean }>(
    REQUIRED_TABLES_QUERY,
    [REQUIRED_TABLES],
  );
  const missing = tables.rows.filter(({ present }) => !present).map(({ table_name }) => table_name);
  if (missing.length > 0) {
    throw new Error(`Faltan tablas del esquema bootstrap: ${missing.join(", ")}.`);
  }
}

async function assessSeed(client: PoolClient): Promise<
  | { status: "absent" }
  | { status: "present" }
  | { status: "ambiguous"; reason: string }
> {
  const result = await client.query<SeedProfile>(SEED_PROFILE_QUERY, [SEED_TITLE, LESSON_TITLES]);
  const profiles = result.rows;
  const exact = profiles.filter(({ exact_title }) => exact_title);
  const complete = (profile: SeedProfile) =>
    profile.module_count === 10
    && profile.content_count === 10
    && profile.intermediate_evaluation_count === 10
    && profile.original_intermediate_question_count === 20
    && profile.course_initial_evaluation_count === 1
    && profile.course_initial_question_count === 10;

  if (exact.length === 1 && complete(exact[0])) return { status: "present" };
  const candidates = profiles.some((profile) =>
    profile.cs50p_hint
    || profile.module_count > 0
    || profile.content_count > 0,
  );
  if (exact.length > 0 || candidates) {
    return {
      status: "ambiguous",
      reason: "hay datos CS50P parciales o con un título/estructura diferente",
    };
  }
  return { status: "absent" };
}

function validateMigrationSet(migrations: Migration[], seed: MigrationSeed): void {
  if (seed.id !== SEED_ID) {
    throw new Error(`El identificador del seed debe ser ${SEED_ID}.`);
  }
  const ids = migrations.map(({ id }) => id);
  if (JSON.stringify(ids) !== JSON.stringify(MIGRATION_IDS)) {
    throw new Error(
      `La secuencia debe ser exactamente ${MIGRATION_IDS.join(", ")}; se recibió ${ids.join(", ")}.`,
    );
  }
  if (new Set([...ids, seed.id]).size !== ids.length + 1) {
    throw new Error("Hay identificadores de migración o seed duplicados.");
  }
}

function validateHistory(
  history: HistoryRow[],
  migrations: Migration[],
  seed: MigrationSeed,
): Set<string> {
  const byId = new Map([...migrations.map((migration) => [migration.id, migration] as const)]);
  const seen = new Set<string>();
  for (const row of history) {
    if (seen.has(row.migration_id)) {
      throw new Error(`El historial contiene el identificador duplicado ${row.migration_id}.`);
    }
    seen.add(row.migration_id);
    if (!["migration", "baseline", "seed"].includes(row.source)) {
      throw new Error(`El historial tiene un origen inválido para ${row.migration_id}.`);
    }

    if (row.migration_id === LEGACY_VIDEO_MIGRATION_ID) {
      if (row.checksum !== LEGACY_VIDEO_MIGRATION_CHECKSUM) {
        throw new Error(
          "El checksum de 004_cuestionarios_video no coincide con la migración histórica conocida.",
        );
      }
      continue;
    }

    const expected = row.migration_id === seed.id
      ? CHECKSUM_SQL(seed.sql)
      : byId.has(row.migration_id)
        ? CHECKSUM_SQL(byId.get(row.migration_id)!.sql)
        : undefined;
    if (expected === undefined) {
      throw new Error(`El historial contiene una migración desconocida: ${row.migration_id}.`);
    }
    const recognizedLegacyChecksum =
      LEGACY_RUNNER_CHECKSUMS[row.migration_id]?.includes(row.checksum) ?? false;
    if (row.checksum !== expected && !recognizedLegacyChecksum) {
      throw new Error(
        `El checksum de ${row.migration_id} no coincide con el historial; se abortó sin aplicar SQL.`,
      );
    }
  }

  const recorded = new Set(history.map(({ migration_id }) => migration_id));
  let gap = false;
  for (let index = 0; index < MIGRATION_IDS.length; index += 1) {
    const id = MIGRATION_IDS[index];
    if (recorded.has(id)) {
      if (gap) {
        throw new Error("El historial tiene un hueco; se abortó sin aplicar SQL.");
      }
    } else {
      gap = true;
      if (MIGRATION_IDS.slice(index + 1).some((laterId) => recorded.has(laterId))) {
        throw new Error("El historial tiene una migración posterior sin las anteriores.");
      }
    }
  }

  const seedRecorded = recorded.has(seed.id);
  const recordedAfterSeed = MIGRATION_IDS.slice(3).some((id) => recorded.has(id));
  if (seedRecorded && !MIGRATION_IDS.slice(0, 3).every((id) => recorded.has(id))) {
    throw new Error("El historial registra el seed antes de completar 001–003.");
  }
  if (recordedAfterSeed && !seedRecorded) {
    throw new Error("Hay migraciones posteriores a 003 sin registro del seed.");
  }
  if (recorded.has(LEGACY_VIDEO_MIGRATION_ID)
    && !MIGRATION_IDS.slice(0, 3).every((id) => recorded.has(id))) {
    throw new Error("La 004 histórica figura aplicada sin registrar 001–003.");
  }
  return recorded;
}

async function verifyFinalSchema(client: PoolClient): Promise<void> {
  const [indexes, constraints, columns] = await Promise.all([
    client.query<IndexRow>(FINAL_INDEXES_QUERY),
    client.query<ConstraintRow>(FINAL_CONSTRAINTS_QUERY),
    client.query(FINAL_COLUMNS_QUERY),
  ]);
  assertFinalSchema(indexes.rows, constraints.rows, columns.rows);
}

export async function runMigrations(
  pool: Pick<Pool, "connect">,
  migrations: Migration[],
  seed: MigrationSeed,
): Promise<MigrationRunSummary> {
  validateMigrationSet(migrations, seed);
  const client = await pool.connect();
  try {
    return await inTransaction(client, async () => {
      const schemaExists = await client.query<{ exists: boolean }>(
        "SELECT to_regnamespace('academy') IS NOT NULL AS exists",
      );
      if (!schemaExists.rows[0]?.exists) {
        throw new Error("No existe el esquema academy; ejecute la inicialización de Database.sql.");
      }

      await client.query(`
        CREATE TABLE IF NOT EXISTS academy.schema_migrations (
          migration_id TEXT PRIMARY KEY,
          checksum TEXT NOT NULL,
          applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          source TEXT NOT NULL CHECK (source IN ('migration', 'baseline', 'seed'))
        )
      `);
      await verifyHistoryTable(client);
      await assertRequiredSchema(client);
      const history = await readHistory(client);
      const recorded = validateHistory(history, migrations, seed);

      const summary: MigrationRunSummary = {
        applied: [],
        skipped: [],
        baselined: [],
        seedApplied: false,
        seedSkipped: false,
        seedBaselined: false,
      };

      if (history.length === 0) {
        if (!(await isPristine(client))) {
          throw new Error(
            "La base contiene datos pero no tiene historial de migraciones. " +
            "No se repetirán migraciones de datos sin una adopción verificada; requiere revisión manual.",
          );
        }
      }

      for (let index = 0; index < migrations.length; index += 1) {
        const migration = migrations[index];
        if (index === 3) {
          const seedRecorded = recorded.has(seed.id);
          const seedState = await assessSeed(client);
          if (seedState.status === "ambiguous") {
            throw new Error(`No se puede reconocer el seed CS50P: ${seedState.reason}.`);
          }
          if (seedRecorded) {
            if (seedState.status !== "present") {
              throw new Error("El historial registra el seed, pero CS50P está ausente o incompleto.");
            }
            summary.seedSkipped = true;
          } else if (seedState.status === "present") {
            await insertHistory(client, seed.id, seed.sql, "baseline");
            recorded.add(seed.id);
            summary.seedBaselined = true;
          } else {
            await client.query(seed.sql);
            await client.query("RESET search_path");
            const afterSeed = await assessSeed(client);
            if (afterSeed.status !== "present") {
              throw new Error("El seed CS50P no superó la validación posterior.");
            }
            await insertHistory(client, seed.id, seed.sql, "seed");
            recorded.add(seed.id);
            summary.seedApplied = true;
          }
        }

        if (recorded.has(migration.id)) {
          summary.skipped.push(migration.id);
          continue;
        }
        await client.query(migration.sql);
        await insertHistory(client, migration.id, migration.sql, "migration");
        recorded.add(migration.id);
        summary.applied.push(migration.id);
      }

      if (!recorded.has(seed.id)) {
        throw new Error("No se registró el seed en su posición de la secuencia.");
      }
      await verifyFinalSchema(client);
      return summary;
    });
  } finally {
    client.release();
  }
}
