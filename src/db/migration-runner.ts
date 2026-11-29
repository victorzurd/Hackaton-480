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

type TableRow = {
  table_name: string;
  present: boolean;
};

type ColumnRow = {
  table_name: string;
  column_name: string;
  udt_name: string;
  character_maximum_length: number | null;
  is_nullable: "YES" | "NO";
  column_default: string | null;
};

type ConstraintRow = {
  table_name: string;
  constraint_name: string;
  constraint_type: "c" | "f" | "p" | "u" | "x";
  definition: string;
  validated: boolean;
  referenced_table: string | null;
  delete_action: string;
  local_columns: unknown;
  referenced_columns: unknown;
};

type IndexRow = {
  index_name: string;
  table_name: string;
  access_method: string;
  is_unique: boolean;
  is_valid: boolean;
  is_ready: boolean;
  columns: unknown;
  predicate: string | null;
};

type FunctionRow = {
  function_name: string;
  language: string;
  result_type: string;
  source: string;
};

type TriggerRow = {
  trigger_name: string;
  table_name: string;
  function_name: string;
  enabled: string;
  is_internal: boolean;
  definition: string;
};

type SeedProfile = {
  course_id: string;
  exact_title: boolean;
  cs50p_hint: boolean;
  module_count: number;
  content_count: number;
  known_module_count: number;
  known_video_count: number;
  intermediate_evaluation_count: number;
  original_intermediate_question_count: number;
  course_initial_evaluation_count: number;
  course_initial_question_count: number;
};

type SchemaSnapshot = {
  missingTables: string[];
  columns: ColumnRow[];
  constraints: ConstraintRow[];
  indexes: IndexRow[];
  functions: FunctionRow[];
  triggers: TriggerRow[];
};

type SeedAssessment =
  | { status: "absent" }
  | { status: "present"; courseId: string }
  | { status: "ambiguous"; reason: string };

const LOCK_CLASS_ID = 480;
const LOCK_OBJECT_ID = 48001;
const LEGACY_BASELINE_VERSION = "004_cuestionarios_video";
const SEED_TITLE = "Introducción a Python — CS50P (demo)";
const SEED_ID = "seed_cs50p_demo";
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

const MIGRATION_VERSIONS = [
  "001_auth_fields",
  "002_itinerarios_personalizados",
  "003_examen_inicial_curso",
  "004_cuestionarios_video",
] as const;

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

const REQUIRED_TABLES_QUERY = `
  SELECT required.table_name,
         to_regclass(format('%I.%I', 'academy', required.table_name)) IS NOT NULL AS present
  FROM unnest($1::text[]) AS required(table_name)
  ORDER BY required.table_name
`;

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

const COLUMNS_QUERY = `
  SELECT table_name, column_name, udt_name, character_maximum_length,
         is_nullable, column_default
  FROM information_schema.columns
  WHERE table_schema = 'academy'
    AND (table_name, column_name) IN (
      ('usuarios', 'edad'),
      ('usuarios', 'consentimiento_datos'),
      ('usuarios', 'fecha_consentimiento_datos'),
      ('usuarios', 'bolsa_trabajo'),
      ('itinerarios', 'orden_personalizado'),
      ('itinerario_contenidos', 'modulo_id'),
      ('evaluaciones', 'curso_id'),
      ('evaluaciones', 'modulo_id'),
      ('evaluaciones', 'tipo'),
      ('preguntas', 'tiempo_aparicion'),
      ('preguntas', 'tiempo_video'),
      ('preguntas', 'tipo_interaccion')
    )
`;

const CONSTRAINTS_QUERY = `
  SELECT table_class.relname AS table_name,
         constraint_row.conname AS constraint_name,
         constraint_row.contype AS constraint_type,
         pg_get_constraintdef(constraint_row.oid) AS definition,
         constraint_row.convalidated AS validated,
         referenced_table.relname AS referenced_table,
         constraint_row.confdeltype::text AS delete_action,
         ARRAY(
           SELECT attribute.attname::text
           FROM unnest(constraint_row.conkey) WITH ORDINALITY AS key(attnum, ordinal)
           JOIN pg_attribute attribute
             ON attribute.attrelid = constraint_row.conrelid
            AND attribute.attnum = key.attnum
           ORDER BY key.ordinal
         ) AS local_columns,
         CASE WHEN constraint_row.contype = 'f' THEN ARRAY(
           SELECT attribute.attname::text
           FROM unnest(constraint_row.confkey) WITH ORDINALITY AS key(attnum, ordinal)
           JOIN pg_attribute attribute
             ON attribute.attrelid = constraint_row.confrelid
            AND attribute.attnum = key.attnum
           ORDER BY key.ordinal
         ) ELSE ARRAY[]::text[] END AS referenced_columns
  FROM pg_constraint constraint_row
  JOIN pg_class table_class ON table_class.oid = constraint_row.conrelid
  JOIN pg_namespace table_namespace ON table_namespace.oid = table_class.relnamespace
  LEFT JOIN pg_class referenced_table ON referenced_table.oid = constraint_row.confrelid
  WHERE table_namespace.nspname = 'academy'
    AND table_class.relname = ANY($1::text[])
`;

const INDEXES_QUERY = `
  SELECT index_class.relname AS index_name,
         table_class.relname AS table_name,
         access_method.amname AS access_method,
         index_row.indisunique AS is_unique,
         index_row.indisvalid AS is_valid,
         index_row.indisready AS is_ready,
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
    AND index_class.relname = ANY($1::text[])
`;

const FUNCTIONS_QUERY = `
  SELECT proc.proname AS function_name,
         proc_language.lanname AS language,
         pg_get_function_result(proc.oid) AS result_type,
         proc.prosrc AS source
  FROM pg_proc proc
  JOIN pg_namespace proc_namespace ON proc_namespace.oid = proc.pronamespace
  JOIN pg_language proc_language ON proc_language.oid = proc.prolang
  WHERE proc_namespace.nspname = 'academy'
    AND proc.proname = 'crear_itinerario_al_matricular'
`;

const TRIGGERS_QUERY = `
  SELECT trigger_row.tgname AS trigger_name,
         table_class.relname AS table_name,
         procedure.proname AS function_name,
         trigger_row.tgenabled AS enabled,
         trigger_row.tgisinternal AS is_internal,
         pg_get_triggerdef(trigger_row.oid) AS definition
  FROM pg_trigger trigger_row
  JOIN pg_class table_class ON table_class.oid = trigger_row.tgrelid
  JOIN pg_namespace table_namespace ON table_namespace.oid = table_class.relnamespace
  JOIN pg_proc procedure ON procedure.oid = trigger_row.tgfoid
  WHERE table_namespace.nspname = 'academy'
    AND trigger_row.tgname = 'trg_crear_itinerario_al_matricular'
`;

const SEED_PROFILE_QUERY = `
  SELECT course.id AS course_id,
         course.titulo = $1 AS exact_title,
         (coalesce(course.titulo, '') || ' ' || coalesce(course.descripcion, '')) ILIKE '%CS50P%' AS cs50p_hint,
         count(DISTINCT module.id)::int AS module_count,
         count(DISTINCT content.id)::int AS content_count,
         count(DISTINCT module.id) FILTER (
           WHERE module.titulo = ANY($2::text[])
         )::int AS known_module_count,
         count(DISTINCT content.id) FILTER (
           WHERE content.url LIKE 'https://cdn.cs50.net/python/2022/x/lectures/%/lecture%-360p.mp4'
         )::int AS known_video_count,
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

const INDEX_NAMES = [
  "idx_itinerario_contenidos_itinerario_orden",
  "uq_evaluacion_inicial",
  "uq_evaluacion_inicial_curso",
  "uq_evaluacion_intermedia",
  "uq_evaluacion_final",
  "uq_evaluacion_cuestionario_video",
];

const INDEX_PREDICATES = {
  initialModule: "(((tipo)::text = 'inicial'::text) AND (curso_id IS NULL))",
  initialModuleLegacy: "((tipo)::text = 'inicial'::text)",
  initialCourse: "(((tipo)::text = 'inicial'::text) AND (curso_id IS NOT NULL))",
  intermediate: "((tipo)::text = 'intermedia'::text)",
  final: "((tipo)::text = 'final'::text)",
  video: "((tipo)::text = 'cuestionario_video'::text)",
};

const CHECK_DEFINITIONS = {
  userAge: "CHECK (((edad IS NULL) OR ((edad >= 0) AND (edad <= 120))))",
  userConsent: "CHECK ((consentimiento_datos = (fecha_consentimiento_datos IS NOT NULL)))",
  userEmployment: "CHECK ((((edad IS NOT NULL) AND (edad >= 18)) OR (NOT bolsa_trabajo)))",
  itineraryOrder: "CHECK ((orden_personalizado > 0))",
  evaluationType:
    "CHECK (((tipo)::text = ANY ((ARRAY['inicial'::character varying, 'intermedia'::character varying, 'final'::character varying, 'cuestionario_video'::character varying])::text[])))",
  evaluationLocationV4:
    "CHECK (((((tipo)::text = 'inicial'::text) AND (contenido_id IS NULL) AND (((curso_id IS NOT NULL) AND (modulo_id IS NULL)) OR ((curso_id IS NULL) AND (modulo_id IS NOT NULL)))) OR (((tipo)::text = ANY ((ARRAY['intermedia'::character varying, 'final'::character varying, 'cuestionario_video'::character varying])::text[])) AND (curso_id IS NULL) AND (modulo_id IS NOT NULL) AND (contenido_id IS NOT NULL))))",
  questionAppearance:
    "CHECK (((tiempo_aparicion IS NULL) OR (tiempo_aparicion >= 0)))",
  questionInteraction:
    "CHECK (((tipo_interaccion IS NULL) OR ((tipo_interaccion)::text = ANY ((ARRAY['texto'::character varying, 'opcion_multiple'::character varying, 'verdadero_falso'::character varying, 'drag_drop'::character varying, 'asociacion'::character varying, 'flechas'::character varying, 'respuesta_oral'::character varying, 'ordenar'::character varying, 'completar_espacios'::character varying])::text[]))))",
};

const CHECK_DEFINITION_V3 = CHECK_DEFINITIONS.evaluationLocationV4.replace(
  ", 'cuestionario_video'::character varying",
  "",
);

const EXPECTED_TRIGGER_DEFINITION =
  "CREATE TRIGGER trg_crear_itinerario_al_matricular AFTER INSERT OR UPDATE OF estado ON academy.matriculas FOR EACH ROW EXECUTE FUNCTION crear_itinerario_al_matricular()";

const VERSION_BY_ID = new Map<string, number>(
  MIGRATION_VERSIONS.map((id, index) => [id, index + 1]),
);

function checksum(sql: string): string {
  return createHash("sha256").update(sql.replace(/\r\n/g, "\n")).digest("hex");
}

function normalizeSql(sql: string): string {
  return sql
    .toLowerCase()
    .replace(/::(?:character varying|text)(?:\[\])?/g, "")
    .replace(/\s+/g, "");
}

function normalizeFunctionSource(sql: string): string {
  return sql.replace(/\r\n/g, "\n").replace(/\s+/g, "").toLowerCase();
}

function normalizeColumnArray(value: unknown): string[] | null {
  if (Array.isArray(value)) {
    return value.every((column) => typeof column === "string")
      ? value.filter((column): column is string => typeof column === "string")
      : null;
  }
  if (typeof value !== "string") return null;

  const literal = value.trim();
  if (!literal.startsWith("{") || !literal.endsWith("}")) return null;
  const body = literal.slice(1, -1);
  if (body === "") return [];

  const columns: string[] = [];
  let token = "";
  let quoted = false;
  let wasQuoted = false;
  let justClosedQuote = false;

  const pushToken = (): boolean => {
    const column = wasQuoted ? token : token.trim();
    if (column === "" || (!wasQuoted && column.toUpperCase() === "NULL")) return false;
    columns.push(column);
    token = "";
    wasQuoted = false;
    return true;
  };

  for (let index = 0; index < body.length; index += 1) {
    const character = body[index];
    if (quoted) {
      if (character === "\\") {
        index += 1;
        if (index >= body.length) return null;
        token += body[index];
      } else if (character === "\"") {
        quoted = false;
        justClosedQuote = true;
      } else {
        token += character;
      }
      continue;
    }

    if (justClosedQuote) {
      if (/\s/.test(character)) continue;
      if (character !== ",") return null;
      if (!pushToken()) return null;
      justClosedQuote = false;
    } else if (character === ",") {
      if (!pushToken()) return null;
    } else if (character === "\"" && token.trim() === "") {
      token = "";
      quoted = true;
      wasQuoted = true;
    } else if (character === "\"") {
      return null;
    } else if (character === "\\") {
      index += 1;
      if (index >= body.length) return null;
      token += body[index];
    } else if (character === "{" || character === "}") {
      return null;
    } else {
      token += character;
    }
  }

  if (quoted || !pushToken()) return null;
  return columns;
}

function sameColumns(actual: unknown, expected: string[], ordered = true): boolean {
  const normalized = normalizeColumnArray(actual);
  if (normalized === null) return false;
  const actualColumns = ordered ? normalized : [...normalized].sort();
  const expectedColumns = ordered ? expected : [...expected].sort();
  return JSON.stringify(actualColumns) === JSON.stringify(expectedColumns);
}

function extractItineraryFunctionSource(sql: string): string | null {
  const match = sql.match(
    /CREATE OR REPLACE FUNCTION academy\.crear_itinerario_al_matricular\(\)[\s\S]*?\bAS\s+\$\$([\s\S]*?)\$\$;/i,
  );
  return match?.[1] ?? null;
}

async function inLockedTransaction<T>(
  client: PoolClient,
  action: () => Promise<T>,
): Promise<T> {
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

async function readHistory(client: PoolClient): Promise<HistoryRow[]> {
  const result = await client.query<HistoryRow>(
    "SELECT migration_id, checksum, source FROM academy.schema_migrations",
  );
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
    [id, checksum(sql), source],
  );
}

async function readSchemaSnapshot(client: PoolClient): Promise<SchemaSnapshot> {
  const tableResult = await client.query<TableRow>(REQUIRED_TABLES_QUERY, [REQUIRED_TABLES]);
  const missingTables = tableResult.rows
    .filter((table) => !table.present)
    .map((table) => table.table_name);
  if (missingTables.length > 0) {
    return { missingTables, columns: [], constraints: [], indexes: [], functions: [], triggers: [] };
  }

  const columns = await client.query<ColumnRow>(COLUMNS_QUERY);
  const constraints = await client.query<ConstraintRow>(CONSTRAINTS_QUERY, [[
    "usuarios",
    "contenidos",
    "itinerarios",
    "itinerario_contenidos",
    "evaluaciones",
    "preguntas",
  ]]);
  const indexes = await client.query<IndexRow>(INDEXES_QUERY, [INDEX_NAMES]);
  const functions = await client.query<FunctionRow>(FUNCTIONS_QUERY);
  const triggers = await client.query<TriggerRow>(TRIGGERS_QUERY);

  return {
    missingTables,
    columns: columns.rows,
    constraints: constraints.rows,
    indexes: indexes.rows,
    functions: functions.rows,
    triggers: triggers.rows,
  };
}

function findColumn(snapshot: SchemaSnapshot, table: string, column: string): ColumnRow | undefined {
  return snapshot.columns.find((row) => row.table_name === table && row.column_name === column);
}

function findConstraint(
  snapshot: SchemaSnapshot,
  table: string,
  name: string,
): ConstraintRow | undefined {
  return snapshot.constraints.find(
    (row) => row.table_name === table && row.constraint_name === name,
  );
}

function hasExpectedConstraint(
  snapshot: SchemaSnapshot,
  table: string,
  name: string,
  type: ConstraintRow["constraint_type"],
  definition: string,
  columns: string[],
): boolean {
  const constraint = findConstraint(snapshot, table, name);
  return Boolean(
    constraint
    && constraint.constraint_type === type
    && constraint.validated
    && normalizeSql(constraint.definition) === normalizeSql(definition)
    && sameColumns(constraint.local_columns, columns, type !== "c"),
  );
}

function hasForeignKey(
  snapshot: SchemaSnapshot,
  table: string,
  columns: string[],
  referencedTable: string,
  referencedColumns: string[],
): boolean {
  return snapshot.constraints.some((constraint) =>
    constraint.table_name === table
    && constraint.constraint_type === "f"
    && constraint.validated
    && constraint.referenced_table === referencedTable
    && constraint.delete_action === "c"
    && sameColumns(constraint.local_columns, columns)
    && sameColumns(constraint.referenced_columns, referencedColumns),
  );
}

function hasExpectedColumn(
  snapshot: SchemaSnapshot,
  expected: {
    table: string;
    column: string;
    type: string;
    nullable: "YES" | "NO";
    default?: string | null;
    maxLength?: number;
  },
): boolean {
  const actual = findColumn(snapshot, expected.table, expected.column);
  if (
    !actual
    || actual.udt_name !== expected.type
    || actual.is_nullable !== expected.nullable
    || (expected.maxLength !== undefined && actual.character_maximum_length !== expected.maxLength)
  ) {
    return false;
  }
  if (expected.default === undefined) return true;
  const actualDefault = actual.column_default?.replace(/::[a-z ]+$/i, "").replace(/[()]/g, "") ?? null;
  return actualDefault === expected.default;
}

function hasExpectedIndex(
  snapshot: SchemaSnapshot,
  name: string,
  table: string,
  columns: string[],
  unique: boolean,
  predicate: string | string[] | null,
): boolean {
  const index = snapshot.indexes.find((row) => row.index_name === name);
  const expectedPredicates = Array.isArray(predicate) ? predicate : [predicate];
  const predicateMatches = index && expectedPredicates.some((expectedPredicate) =>
    expectedPredicate === null
      ? index.predicate === null
      : index.predicate !== null
        && normalizeSql(index.predicate) === normalizeSql(expectedPredicate),
  );
  return Boolean(
    index
    && index.table_name === table
    && index.access_method === "btree"
    && index.is_unique === unique
    && index.is_valid
    && index.is_ready
    && sameColumns(index.columns, columns)
    && predicateMatches,
  );
}

function checkConstraint(
  snapshot: SchemaSnapshot,
  table: string,
  name: string,
  definition: string,
  columns: string[],
): boolean {
  return hasExpectedConstraint(snapshot, table, name, "c", definition, columns);
}

function validateSchemaVersion(
  snapshot: SchemaSnapshot,
  version: number,
  migrations: Migration[],
): string[] {
  const issues: string[] = snapshot.missingTables.map((table) => `falta la tabla academy.${table}`);
  if (issues.length > 0) return issues;

  const requireColumn = (column: Parameters<typeof hasExpectedColumn>[1], label: string) => {
    if (!hasExpectedColumn(snapshot, column)) issues.push(`columna ${label} ausente o incompatible`);
  };
  const requireConstraint = (
    table: string,
    name: string,
    definition: string,
    columns: string[],
  ) => {
    if (!checkConstraint(snapshot, table, name, definition, columns)) {
      issues.push(`restricción ${table}.${name} ausente o con definición incorrecta`);
    }
  };
  const requireUniqueConstraint = (table: string, name: string, columns: string[]) => {
    if (!hasExpectedConstraint(snapshot, table, name, "u", `UNIQUE (${columns.join(", ")})`, columns)) {
      issues.push(`restricción única ${table}.${name} ausente o incompatible`);
    }
  };
  const requireIndex = (
    name: string,
    table: string,
    columns: string[],
    predicate: string | string[] | null,
    unique = true,
  ) => {
    if (!hasExpectedIndex(snapshot, name, table, columns, unique, predicate)) {
      issues.push(`índice ${name} ausente, inválido o con columnas/predicado incorrectos`);
    }
  };

  if (version >= 1) {
    requireColumn({ table: "usuarios", column: "edad", type: "int2", nullable: "YES" }, "usuarios.edad");
    requireColumn({
      table: "usuarios",
      column: "consentimiento_datos",
      type: "bool",
      nullable: "NO",
      default: "false",
    }, "usuarios.consentimiento_datos");
    requireColumn({
      table: "usuarios",
      column: "fecha_consentimiento_datos",
      type: "timestamptz",
      nullable: "YES",
    }, "usuarios.fecha_consentimiento_datos");
    requireColumn({
      table: "usuarios",
      column: "bolsa_trabajo",
      type: "bool",
      nullable: "NO",
      default: "false",
    }, "usuarios.bolsa_trabajo");
    requireConstraint("usuarios", "ck_usuarios_edad_rango", CHECK_DEFINITIONS.userAge, ["edad"]);
    requireConstraint(
      "usuarios",
      "ck_usuarios_consentimiento_consistente",
      CHECK_DEFINITIONS.userConsent,
      ["consentimiento_datos", "fecha_consentimiento_datos"],
    );
    requireConstraint(
      "usuarios",
      "ck_usuarios_bolsa_solo_adultos",
      CHECK_DEFINITIONS.userEmployment,
      ["edad", "bolsa_trabajo"],
    );
  }

  if (version >= 2) {
    requireColumn({
      table: "itinerario_contenidos",
      column: "modulo_id",
      type: "int8",
      nullable: "NO",
    }, "itinerario_contenidos.modulo_id");
    requireUniqueConstraint("contenidos", "uq_contenidos_id_modulo", ["id", "modulo_id"]);
    requireUniqueConstraint("itinerarios", "uq_itinerarios_id_modulo", ["id", "modulo_id"]);
    if (!hasForeignKey(
      snapshot,
      "itinerario_contenidos",
      ["contenido_id", "modulo_id"],
      "contenidos",
      ["id", "modulo_id"],
    )) {
      issues.push("FK fk_itinerario_contenido_modulo ausente o con relación/acción incorrecta");
    }
    if (!hasForeignKey(
      snapshot,
      "itinerario_contenidos",
      ["itinerario_id", "modulo_id"],
      "itinerarios",
      ["id", "modulo_id"],
    )) {
      issues.push("FK fk_itinerario_padre_modulo ausente o con relación/acción incorrecta");
    }
    requireIndex(
      "idx_itinerario_contenidos_itinerario_orden",
      "itinerario_contenidos",
      ["itinerario_id", "orden"],
      null,
      false,
    );

    const expectedFunction = migrations.find(({ id }) =>
      id === MIGRATION_VERSIONS[version >= 3 ? 2 : 1],
    );
    const expectedSource = expectedFunction ? extractItineraryFunctionSource(expectedFunction.sql) : null;
    const functionRow = snapshot.functions.find(
      (row) => row.function_name === "crear_itinerario_al_matricular",
    );
    if (!functionRow) {
      issues.push("función academy.crear_itinerario_al_matricular ausente");
    } else if (
      functionRow.language !== "plpgsql"
      || functionRow.result_type !== "trigger"
    ) {
      issues.push("función academy.crear_itinerario_al_matricular con firma incompatible");
    } else if (
      !expectedSource
      || normalizeFunctionSource(functionRow.source) !== normalizeFunctionSource(expectedSource)
    ) {
      issues.push("función academy.crear_itinerario_al_matricular con cuerpo incompatible");
    }

    const triggerRow = snapshot.triggers.find(
      (row) => row.trigger_name === "trg_crear_itinerario_al_matricular",
    );
    const expectedTrigger = normalizeSql(EXPECTED_TRIGGER_DEFINITION).replace(/academy\./g, "");
    if (
      !triggerRow
      || triggerRow.table_name !== "matriculas"
      || triggerRow.function_name !== "crear_itinerario_al_matricular"
      || triggerRow.enabled !== "O"
      || triggerRow.is_internal
      || normalizeSql(triggerRow.definition).replace(/academy\./g, "") !== expectedTrigger
    ) {
      issues.push("trigger trg_crear_itinerario_al_matricular ausente o con definición incompatible");
    }
  }

  if (version >= 3) {
    requireColumn({
      table: "itinerarios",
      column: "orden_personalizado",
      type: "int4",
      nullable: "NO",
      default: "1",
    }, "itinerarios.orden_personalizado");
    requireColumn({
      table: "evaluaciones",
      column: "curso_id",
      type: "int8",
      nullable: "YES",
    }, "evaluaciones.curso_id");
    requireColumn({
      table: "evaluaciones",
      column: "modulo_id",
      type: "int8",
      nullable: "YES",
    }, "evaluaciones.modulo_id");
    if (!hasForeignKey(snapshot, "evaluaciones", ["curso_id"], "cursos", ["id"])) {
      issues.push("FK de evaluaciones.curso_id a cursos.id ausente o incompatible");
    }
    requireConstraint(
      "itinerarios",
      "ck_itinerarios_orden_personalizado",
      CHECK_DEFINITIONS.itineraryOrder,
      ["orden_personalizado"],
    );
    const locationDefinition = version >= 4 ? CHECK_DEFINITIONS.evaluationLocationV4 : CHECK_DEFINITION_V3;
    requireConstraint(
      "evaluaciones",
      "ck_evaluaciones_ubicacion",
      locationDefinition,
      ["tipo", "contenido_id", "curso_id", "modulo_id"],
    );
    requireIndex(
      "uq_evaluacion_inicial_curso",
      "evaluaciones",
      ["curso_id"],
      INDEX_PREDICATES.initialCourse,
    );
    requireIndex(
      "uq_evaluacion_inicial",
      "evaluaciones",
      ["modulo_id"],
      [INDEX_PREDICATES.initialModule, INDEX_PREDICATES.initialModuleLegacy],
    );
  }

  if (version >= 4) {
    requireColumn({
      table: "evaluaciones",
      column: "tipo",
      type: "varchar",
      nullable: "NO",
      maxLength: 20,
    }, "evaluaciones.tipo");
    requireColumn({
      table: "preguntas",
      column: "tiempo_aparicion",
      type: "int4",
      nullable: "YES",
    }, "preguntas.tiempo_aparicion");
    requireColumn({
      table: "preguntas",
      column: "tiempo_video",
      type: "int4",
      nullable: "YES",
    }, "preguntas.tiempo_video");
    requireColumn({
      table: "preguntas",
      column: "tipo_interaccion",
      type: "varchar",
      nullable: "YES",
      maxLength: 30,
    }, "preguntas.tipo_interaccion");
    requireConstraint(
      "evaluaciones",
      "ck_evaluaciones_tipo",
      CHECK_DEFINITIONS.evaluationType,
      ["tipo"],
    );
    requireIndex(
      "uq_evaluacion_cuestionario_video",
      "evaluaciones",
      ["contenido_id"],
      INDEX_PREDICATES.video,
    );
    requireIndex(
      "uq_evaluacion_intermedia",
      "evaluaciones",
      ["contenido_id"],
      INDEX_PREDICATES.intermediate,
    );
    requireIndex(
      "uq_evaluacion_final",
      "evaluaciones",
      ["contenido_id"],
      INDEX_PREDICATES.final,
    );
    requireConstraint(
      "preguntas",
      "preguntas_tiempo_video_check",
      "CHECK ((tiempo_video >= 0))",
      ["tiempo_video"],
    );
    requireConstraint(
      "preguntas",
      "ck_preguntas_tiempo_aparicion",
      CHECK_DEFINITIONS.questionAppearance,
      ["tiempo_aparicion"],
    );
    requireConstraint(
      "preguntas",
      "ck_preguntas_tipo_interaccion",
      CHECK_DEFINITIONS.questionInteraction,
      ["tipo_interaccion"],
    );
  }

  return issues;
}

async function isPristine(client: PoolClient): Promise<boolean> {
  const result = await client.query<{ pristine: boolean }>(PRISTINE_QUERY);
  return result.rows[0]?.pristine ?? false;
}

async function assessSeed(client: PoolClient): Promise<SeedAssessment> {
  const result = await client.query<SeedProfile>(SEED_PROFILE_QUERY, [SEED_TITLE, LESSON_TITLES]);
  const profiles = result.rows;
  const exactTitleProfiles = profiles.filter((profile) => profile.exact_title);

  const isComplete = (profile: SeedProfile) =>
    profile.module_count === 10
    && profile.content_count === 10
    && profile.known_module_count === 10
    && profile.known_video_count === 10
    && profile.intermediate_evaluation_count === 10
    && profile.original_intermediate_question_count === 20
    && profile.course_initial_evaluation_count === 1
    && profile.course_initial_question_count === 10;

  if (exactTitleProfiles.length === 1 && isComplete(exactTitleProfiles[0])) {
    return { status: "present", courseId: exactTitleProfiles[0].course_id };
  }

  const candidates = profiles.filter((profile) =>
    profile.cs50p_hint || profile.known_video_count > 0 || profile.known_module_count >= 2,
  );
  if (exactTitleProfiles.length > 0 || candidates.length > 0) {
    const reason = exactTitleProfiles.length > 1
      ? "hay más de un curso con el título CS50P esperado"
      : "hay datos compatibles con el seed, pero su título o estructura no coincide con los diez vídeos esperados";
    return { status: "ambiguous", reason };
  }

  return { status: "absent" };
}

function versionForMigration(id: string): number | undefined {
  return VERSION_BY_ID.get(id);
}

function migrationIdForVersion(version: number): string {
  return MIGRATION_VERSIONS[version - 1];
}

function assertSchemaVersion(snapshot: SchemaSnapshot, version: number, migrations: Migration[]): void {
  const issues = validateSchemaVersion(snapshot, version, migrations);
  if (issues.length > 0) {
    throw new Error(
      `Esquema incompatible con ${migrationIdForVersion(version)}: ${issues.join("; ")}.`,
    );
  }
}

function isKnownPristineInitializer(snapshot: SchemaSnapshot, migrations: Migration[]): boolean {
  const issues = validateSchemaVersion(snapshot, MIGRATION_VERSIONS.length, migrations);
  const allowedIssues: string[] = [];
  const indexName = "idx_itinerario_contenidos_itinerario_orden";
  if (!snapshot.indexes.some((index) => index.index_name === indexName)) {
    allowedIssues.push(`índice ${indexName} ausente, inválido o con columnas/predicado incorrectos`);
  }

  const expectedSource = extractItineraryFunctionSource(
    migrations.find(({ id }) => id === MIGRATION_VERSIONS[2])?.sql ?? "",
  );
  const functionRow = snapshot.functions.find(
    (row) => row.function_name === "crear_itinerario_al_matricular",
  );
  if (
    functionRow
    && functionRow.language === "plpgsql"
    && functionRow.result_type === "trigger"
    && expectedSource
    && normalizeFunctionSource(functionRow.source) !== normalizeFunctionSource(expectedSource)
  ) {
    allowedIssues.push("función academy.crear_itinerario_al_matricular con cuerpo incompatible");
  }

  return issues.length === allowedIssues.length
    && issues.every((issue) => allowedIssues.includes(issue));
}

async function ensureHistory(
  client: PoolClient,
  migrations: Migration[],
  seed: MigrationSeed,
): Promise<{ baselined: string[]; seedBaselined: boolean }> {
  return inLockedTransaction(client, async () => {
    const schemaExists = await client.query<{ exists: boolean }>(
      "SELECT to_regnamespace('academy') IS NOT NULL AS exists",
    );
    if (!schemaExists.rows[0]?.exists) {
      throw new Error("No existe el esquema academy; no se creó el historial.");
    }

    await client.query(`
      CREATE TABLE IF NOT EXISTS academy.schema_migrations (
        migration_id TEXT PRIMARY KEY,
        checksum TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        source TEXT NOT NULL CHECK (source IN ('migration', 'baseline', 'seed'))
      )
    `);

    const history = await readHistory(client);
    const knownChecksums = new Map([
      ...migrations.map((migration) => [migration.id, checksum(migration.sql)] as const),
      [seed.id, checksum(seed.sql)] as const,
    ]);

    for (const row of history) {
      const expectedChecksum = knownChecksums.get(row.migration_id);
      if (expectedChecksum === undefined) {
        throw new Error(`El historial contiene una migración desconocida: ${row.migration_id}.`);
      }
      if (row.checksum !== expectedChecksum) {
        throw new Error(
          `El checksum de ${row.migration_id} no coincide con el historial. No se ejecutó ningún cambio.`,
        );
      }
    }

    const recordedMigrationIds = new Set(
      history
        .map(({ migration_id }) => migration_id)
        .filter((id) => id !== seed.id),
    );
    let foundGap = false;
    for (const migration of migrations) {
      if (!recordedMigrationIds.has(migration.id)) {
        foundGap = true;
      } else if (foundGap) {
        throw new Error("El historial de migraciones tiene un hueco; se abortó sin aplicar SQL.");
      }
    }

    const recordedMigrations = migrations.filter(({ id }) => recordedMigrationIds.has(id));
    const latestRecorded = recordedMigrations[recordedMigrations.length - 1];
    if (history.length > 0 && !latestRecorded) {
      throw new Error("El historial no contiene una migración válida; se requiere revisión manual.");
    }
    const seedRecorded = history.some(({ migration_id }) => migration_id === seed.id);
    if (seedRecorded && (!latestRecorded || latestRecorded.id !== LEGACY_BASELINE_VERSION)) {
      throw new Error("El seed figura aplicado sin tener registradas todas las migraciones 001–004.");
    }

    const snapshot = await readSchemaSnapshot(client);
    const pristine = snapshot.missingTables.length === 0 ? await isPristine(client) : false;
    const finalVersion = MIGRATION_VERSIONS.length;

    if (history.length === 0) {
      if (pristine) {
        const issues = validateSchemaVersion(snapshot, finalVersion, migrations);
        if (issues.length > 0 && !isKnownPristineInitializer(snapshot, migrations)) {
          throw new Error(
            `La instalación vacía no coincide con Database.sql ni con el esquema final 004: ${issues.join("; ")}.`,
          );
        }
        const seedState = await assessSeed(client);
        if (seedState.status !== "absent") {
          throw new Error(
            "La base parece vacía, pero hay indicios de seed CS50P; se abortó para revisión manual.",
          );
        }
        return { baselined: [], seedBaselined: false };
      }

      assertSchemaVersion(snapshot, finalVersion, migrations);
      const seedState = await assessSeed(client);
      if (seedState.status === "ambiguous") {
        throw new Error(`No se puede reconocer con seguridad el seed CS50P: ${seedState.reason}.`);
      }

      for (const migration of migrations) {
        await insertHistory(client, migration.id, migration.sql, "baseline");
      }
      if (seedState.status === "present") {
        await insertHistory(client, seed.id, seed.sql, "baseline");
      }
      return {
        baselined: migrations.map(({ id }) => id),
        seedBaselined: seedState.status === "present",
      };
    }

    const recordedVersion = versionForMigration(latestRecorded.id);
    if (recordedVersion === undefined) {
      throw new Error(`No existe verificador estructural para ${latestRecorded.id}.`);
    }
    assertSchemaVersion(snapshot, recordedVersion, migrations);

    if (!pristine && recordedVersion < finalVersion) {
      const newerSchemaVersion = MIGRATION_VERSIONS
        .map((_, index) => index + 1)
        .filter((version) => version > recordedVersion)
        .find((version) => validateSchemaVersion(snapshot, version, migrations).length === 0);
      if (newerSchemaVersion !== undefined) {
        throw new Error(
          `El esquema parece llegar a ${migrationIdForVersion(newerSchemaVersion)}, ` +
          `pero el historial termina en ${latestRecorded.id}; se abortó por historial incompleto.`,
        );
      }
      throw new Error(
        `La base está poblada y el historial termina en ${latestRecorded.id}; ` +
        "no se aplicarán migraciones pendientes sobre datos existentes sin un baseline confirmado.",
      );
    }

    const seedState = await assessSeed(client);
    if (seedState.status === "ambiguous") {
      throw new Error(`No se puede reconocer con seguridad el seed CS50P: ${seedState.reason}.`);
    }
    if (seedRecorded && seedState.status !== "present") {
      throw new Error("El historial registra el seed, pero su estructura ya no coincide con CS50P.");
    }

    let seedBaselined = false;
    if (!seedRecorded && seedState.status === "present") {
      await insertHistory(client, seed.id, seed.sql, "baseline");
      seedBaselined = true;
    }

    return { baselined: [], seedBaselined };
  });
}

async function runMigration(
  client: PoolClient,
  migration: Migration,
  migrations: Migration[],
): Promise<boolean> {
  return inLockedTransaction(client, async () => {
    const result = await client.query<{ checksum: string }>(
      "SELECT checksum FROM academy.schema_migrations WHERE migration_id = $1",
      [migration.id],
    );
    if (result.rows.length > 0) {
      if (result.rows[0].checksum !== checksum(migration.sql)) {
        throw new Error(`El checksum de ${migration.id} cambió desde que fue aplicada.`);
      }
      return false;
    }

    await client.query(migration.sql);
    const snapshot = await readSchemaSnapshot(client);
    const version = versionForMigration(migration.id);
    if (version === undefined) {
      throw new Error(`No existe verificador estructural para ${migration.id}.`);
    }
    assertSchemaVersion(snapshot, version, migrations);
    await insertHistory(client, migration.id, migration.sql, "migration");
    return true;
  });
}

async function runSeed(
  client: PoolClient,
  seed: MigrationSeed,
): Promise<boolean> {
  return inLockedTransaction(client, async () => {
    const result = await client.query<{ checksum: string }>(
      "SELECT checksum FROM academy.schema_migrations WHERE migration_id = $1",
      [seed.id],
    );
    if (result.rows.length > 0) {
      if (result.rows[0].checksum !== checksum(seed.sql)) {
        throw new Error(`El checksum del seed ${seed.id} cambió desde que fue aplicado.`);
      }
      return false;
    }

    const beforeSeed = await assessSeed(client);
    if (beforeSeed.status === "ambiguous") {
      throw new Error(`No se ejecutará el seed CS50P: ${beforeSeed.reason}.`);
    }
    if (beforeSeed.status === "present") {
      throw new Error("El seed CS50P ya está presente pero no tiene registro; se requiere revisión manual.");
    }

    await client.query(seed.sql);
    await client.query("RESET search_path");
    const afterSeed = await assessSeed(client);
    if (afterSeed.status !== "present") {
      const reason = afterSeed.status === "ambiguous"
        ? afterSeed.reason
        : "la estructura completa esperada no aparece";
      throw new Error(`El seed CS50P no superó su comprobación posterior: ${reason}.`);
    }
    await insertHistory(client, seed.id, seed.sql, "seed");
    return true;
  });
}

export async function runMigrations(
  pool: Pick<Pool, "connect">,
  migrations: Migration[],
  seed: MigrationSeed,
): Promise<MigrationRunSummary> {
  if (migrations.length === 0) {
    throw new Error("No se encontraron archivos de migración.");
  }

  const orderedMigrations = [...migrations].sort((left, right) => left.id.localeCompare(right.id, "en"));
  const ids = [...orderedMigrations.map(({ id }) => id), seed.id];
  if (new Set(ids).size !== ids.length) {
    throw new Error("Hay identificadores de migración o seed duplicados.");
  }
  const unsupported = orderedMigrations.filter(({ id }) => !VERSION_BY_ID.has(id));
  if (unsupported.length > 0) {
    throw new Error(
      `Falta verificación estructural para: ${unsupported.map(({ id }) => id).join(", ")}.`,
    );
  }
  if (orderedMigrations.length !== MIGRATION_VERSIONS.length) {
    throw new Error("Falta una migración soportada; no se puede validar una instalación completa.");
  }
  for (let index = 0; index < orderedMigrations.length; index += 1) {
    if (orderedMigrations[index].id !== MIGRATION_VERSIONS[index]) {
      throw new Error("El conjunto de migraciones no coincide con la secuencia verificada 001–004.");
    }
  }
  if (seed.id !== SEED_ID) {
    throw new Error(`El identificador del seed debe ser ${SEED_ID}.`);
  }

  const client = await pool.connect();
  try {
    const baseline = await ensureHistory(client, orderedMigrations, seed);
    const summary: MigrationRunSummary = {
      applied: [],
      skipped: [],
      baselined: baseline.baselined,
      seedApplied: false,
      seedSkipped: false,
      seedBaselined: baseline.seedBaselined,
    };

    for (const migration of orderedMigrations) {
      if (await runMigration(client, migration, orderedMigrations)) {
        summary.applied.push(migration.id);
      } else {
        summary.skipped.push(migration.id);
      }
    }

    if (await runSeed(client, seed)) {
      summary.seedApplied = true;
    } else {
      summary.seedSkipped = true;
    }

    return summary;
  } finally {
    client.release();
  }
}
