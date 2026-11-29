import "dotenv/config";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { PoolClient, QueryResult } from "pg";
import {
  gradeVideoAnswer,
  publicVideoQuestionConfiguration,
} from "../src/quiz/video-quiz";

const COURSE_TITLE = "Introducción a Python — CS50P (demo)";
const VIDEO_QUIZ_TYPE = "cuestionario_video";
const IMPORT_ORIGIN = "original";
const INTERACTION_TYPES = [
  "opcion_multiple",
  "verdadero_falso",
  "asociacion",
  "ordenar",
  "completar_espacios",
] as const;
const ADVISORY_LOCK_NAMESPACE = 480;
const ADVISORY_LOCK_ID = 50;

type JsonRecord = Record<string, unknown>;
type Queryable = {
  query<Row extends JsonRecord = JsonRecord>(
    sql: string,
    values?: unknown[],
  ): Promise<Pick<QueryResult<Row>, "rows" | "rowCount">>;
};
type ImportPool = Queryable & {
  connect(): Promise<PoolClient>;
};

type FixtureOption = {
  valor: string;
  texto: string;
  orden: number;
  es_correcta: boolean;
};

type FixtureQuestion = {
  fixtureId: string;
  orden: number;
  origen: string;
  enunciado: string;
  tipo: "escrita" | "visual" | "oral";
  tipo_interaccion: (typeof INTERACTION_TYPES)[number];
  configuracion: JsonRecord;
  opciones_pregunta: FixtureOption[];
  respuesta_correcta: JsonRecord;
  explicacion: string;
  concepto: string;
  tiempo_video: number;
  tiempo_aparicion: number;
  dificultad: number;
};

type FixtureLesson = {
  seedLessonIndex: number;
  title: string;
  videoUrl: string;
  transcriptFile: string;
  evaluation: { tipo: string };
  questionCount: number;
  questions: FixtureQuestion[];
};

export type VideoQuizFixture = {
  schemaVersion: number;
  kind: string;
  source: {
    courseTitle: string;
    videoUrlPattern: string;
  };
  lessonCount: number;
  questionCount: number;
  interactionTypeCounts: Record<string, number>;
  lessons: FixtureLesson[];
};

type ResolvedLesson = {
  lesson: FixtureLesson;
  reference: string;
  courseId: string;
  moduleId: string;
  contentId: string;
  contentTitle: string;
  videoUrl: string;
};

type ExistingEvaluation = {
  id: string;
  module_id: string;
  content_id: string;
  tipo: string;
  titulo: string;
};

type StoredQuestion = {
  evaluation_id: string;
  orden: number;
  origen: string;
  id: string;
  module_id: string;
  content_id: string | null;
  enunciado: string;
  tipo: string;
  tipo_interaccion: string | null;
  configuracion: unknown;
  respuesta_correcta: unknown;
  explicacion: string | null;
  concepto: string | null;
  tiempo_video: number | null;
  tiempo_aparicion: number | null;
  dificultad: number | null;
  activa: boolean;
  opciones: FixtureOption[];
};

export type VideoQuizImportReport = {
  mode: "simulación" | "importación real";
  videosFound: Array<{ reference: string; title: string; contentId: string }>;
  evaluationsToCreate: number;
  newQuestions: number;
  matchingQuestions: number;
  conflicts: string[];
  questionsPerVideo: Array<{
    reference: string;
    title: string;
    total: number;
  }>;
  totalQuestions: number;
};

export class VideoQuizImportError extends Error {
  constructor(
    message: string,
    readonly report?: VideoQuizImportReport,
  ) {
    super(message);
    this.name = "VideoQuizImportError";
  }
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireRecord(value: unknown, path: string): JsonRecord {
  if (!isRecord(value)) throw new Error(`El fixture no es válido: ${path} debe ser un objeto.`);
  return value;
}

function requireString(value: unknown, path: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`El fixture no es válido: ${path} debe ser texto no vacío.`);
  }
  return value;
}

function requireInteger(value: unknown, path: string, minimum = 0): number {
  if (!Number.isInteger(value) || (value as number) < minimum) {
    throw new Error(`El fixture no es válido: ${path} debe ser un entero >= ${minimum}.`);
  }
  return value as number;
}

function validateQuestion(value: unknown, path: string): FixtureQuestion {
  const question = requireRecord(value, path);
  const interaction = requireString(question.tipo_interaccion, `${path}.tipo_interaccion`);
  if (!INTERACTION_TYPES.includes(interaction as (typeof INTERACTION_TYPES)[number])) {
    throw new Error(`El fixture no es válido: interacción no soportada en ${path}.`);
  }

  const questionType = requireString(question.tipo, `${path}.tipo`);
  const expectedType = interaction === "asociacion" || interaction === "ordenar" ? "visual" : "escrita";
  if (questionType !== expectedType) {
    throw new Error(`El fixture no es válido: tipo incompatible en ${path}.`);
  }

  if (!Array.isArray(question.opciones_pregunta)) {
    throw new Error(`El fixture no es válido: ${path}.opciones_pregunta debe ser una lista.`);
  }
  const options = question.opciones_pregunta.map((value, index): FixtureOption => {
    const option = requireRecord(value, `${path}.opciones_pregunta[${index}]`);
    if (typeof option.es_correcta !== "boolean") {
      throw new Error(`El fixture no es válido: ${path}.opciones_pregunta[${index}].es_correcta debe ser booleano.`);
    }
    return {
      valor: requireString(option.valor, `${path}.opciones_pregunta[${index}].valor`),
      texto: requireString(option.texto, `${path}.opciones_pregunta[${index}].texto`),
      orden: requireInteger(option.orden, `${path}.opciones_pregunta[${index}].orden`, 1),
      es_correcta: option.es_correcta,
    };
  });
  if (new Set(options.map(({ orden }) => orden)).size !== options.length ||
      new Set(options.map(({ valor }) => valor)).size !== options.length) {
    throw new Error(`El fixture no es válido: hay opciones duplicadas en ${path}.`);
  }

  const configuration = requireRecord(question.configuracion, `${path}.configuracion`);
  const correctAnswer = requireRecord(question.respuesta_correcta, `${path}.respuesta_correcta`);
  const difficulty = requireInteger(question.dificultad, `${path}.dificultad`, 1);
  if (difficulty > 5) throw new Error(`El fixture no es válido: ${path}.dificultad debe ser <= 5.`);
  const publicOptions = options.map(({ valor, texto }) => ({ value: valor, text: texto }));
  publicVideoQuestionConfiguration(interaction, configuration, publicOptions);
  const submittedAnswer = interaction === "completar_espacios"
    ? {
        huecos: Object.fromEntries(
          Object.entries(requireRecord(correctAnswer.huecos, `${path}.respuesta_correcta.huecos`))
            .map(([id, values]) => [id, Array.isArray(values) ? values[0] : values]),
        ),
      }
    : correctAnswer;
  gradeVideoAnswer(interaction, configuration, correctAnswer, publicOptions, submittedAnswer);

  if (interaction === "opcion_multiple" || interaction === "verdadero_falso") {
    const answerValue = requireString(correctAnswer.valor, `${path}.respuesta_correcta.valor`);
    if (options.length < 2 || options.filter(({ es_correcta }) => es_correcta).length !== 1 ||
        options.find(({ es_correcta }) => es_correcta)?.valor !== answerValue) {
      throw new Error(`El fixture no es válido: opciones y respuesta correcta no coinciden en ${path}.`);
    }
  } else if (options.length !== 0) {
    throw new Error(`El fixture no es válido: ${path} no debe tener opciones relacionales.`);
  }

  return {
    fixtureId: requireString(question.fixtureId, `${path}.fixtureId`),
    orden: requireInteger(question.orden, `${path}.orden`, 1),
    origen: requireString(question.origen, `${path}.origen`),
    enunciado: requireString(question.enunciado, `${path}.enunciado`),
    tipo: questionType as FixtureQuestion["tipo"],
    tipo_interaccion: interaction as FixtureQuestion["tipo_interaccion"],
    configuracion: configuration,
    opciones_pregunta: options,
    respuesta_correcta: correctAnswer,
    explicacion: requireString(question.explicacion, `${path}.explicacion`),
    concepto: requireString(question.concepto, `${path}.concepto`),
    tiempo_video: requireInteger(question.tiempo_video, `${path}.tiempo_video`),
    tiempo_aparicion: requireInteger(question.tiempo_aparicion, `${path}.tiempo_aparicion`),
    dificultad: difficulty,
  };
}

export function validateVideoQuizFixture(value: unknown): VideoQuizFixture {
  const fixture = requireRecord(value, "raíz");
  if (fixture.schemaVersion !== 1 || fixture.kind !== "video-quiz-generation-fixture") {
    throw new Error("El fixture no es válido: versión o tipo de documento desconocido.");
  }
  const source = requireRecord(fixture.source, "source");
  const courseTitle = requireString(source.courseTitle, "source.courseTitle");
  const videoUrlPattern = requireString(source.videoUrlPattern, "source.videoUrlPattern");
  if (courseTitle !== COURSE_TITLE) {
    throw new Error(`El fixture no corresponde al curso esperado: ${courseTitle}.`);
  }
  if (!videoUrlPattern.includes("{seedLessonIndex}")) {
    throw new Error("El fixture no es válido: source.videoUrlPattern debe incluir {seedLessonIndex}.");
  }
  if (fixture.lessonCount !== 10 || fixture.questionCount !== 50 || !Array.isArray(fixture.lessons) ||
      fixture.lessons.length !== 10) {
    throw new Error("El fixture debe contener exactamente diez lecciones y cincuenta preguntas.");
  }

  const lessons = fixture.lessons.map((value, index): FixtureLesson => {
    const lesson = requireRecord(value, `lessons[${index}]`);
    const seedLessonIndex = requireInteger(lesson.seedLessonIndex, `lessons[${index}].seedLessonIndex`);
    const transcriptFile = requireString(lesson.transcriptFile, `lessons[${index}].transcriptFile`);
    const referenceMatch = /^media\/cs50p\/lecture-(\d+)\.es\.vtt$/.exec(transcriptFile);
    if (!referenceMatch || Number(referenceMatch[1]) !== seedLessonIndex || seedLessonIndex > 9) {
      throw new Error(`El fixture no es válido: referencia de lección incoherente en lessons[${index}].`);
    }
    const expectedUrl = videoUrlPattern.replaceAll("{seedLessonIndex}", String(seedLessonIndex));
    const videoUrl = requireString(lesson.videoUrl, `lessons[${index}].videoUrl`);
    if (videoUrl !== expectedUrl) {
      throw new Error(`El fixture no es válido: URL inesperada en lecture-${seedLessonIndex}.`);
    }
    const evaluation = requireRecord(lesson.evaluation, `lessons[${index}].evaluation`);
    if (evaluation.tipo !== VIDEO_QUIZ_TYPE) {
      throw new Error(`El fixture no es válido: tipo de evaluación inesperado en lecture-${seedLessonIndex}.`);
    }
    if (!Array.isArray(lesson.questions)) {
      throw new Error(`El fixture no es válido: preguntas ausentes en lecture-${seedLessonIndex}.`);
    }
    const questions = lesson.questions.map((question, questionIndex) =>
      validateQuestion(question, `lessons[${index}].questions[${questionIndex}]`));
    if (questions.length !== 5 || lesson.questionCount !== questions.length ||
        questions.some((question, questionIndex) => question.orden !== questionIndex + 1)) {
      throw new Error(`El fixture debe tener cinco preguntas consecutivas en lecture-${seedLessonIndex}.`);
    }
    if (questions.some(({ origen }) => origen !== IMPORT_ORIGIN)) {
      throw new Error(`El origen de las preguntas de lecture-${seedLessonIndex} debe ser "${IMPORT_ORIGIN}".`);
    }
    return {
      seedLessonIndex,
      title: requireString(lesson.title, `lessons[${index}].title`),
      videoUrl,
      transcriptFile,
      evaluation: { tipo: VIDEO_QUIZ_TYPE },
      questionCount: questions.length,
      questions,
    };
  });

  if (new Set(lessons.map(({ seedLessonIndex }) => seedLessonIndex)).size !== 10 ||
      lessons.reduce((count, lesson) => count + lesson.questions.length, 0) !== 50) {
    throw new Error("El fixture debe contener una vez cada referencia lecture-0 a lecture-9 y sumar 50 preguntas.");
  }
  for (const interaction of INTERACTION_TYPES) {
    const expectedCount = lessons.flatMap(({ questions }) => questions)
      .filter(({ tipo_interaccion }) => tipo_interaccion === interaction).length;
    const declaredCount = requireRecord(fixture.interactionTypeCounts, "interactionTypeCounts")[interaction];
    if (declaredCount !== expectedCount || expectedCount !== 10) {
      throw new Error(`El fixture debe contener diez preguntas de tipo "${interaction}".`);
    }
  }

  return {
    schemaVersion: 1,
    kind: "video-quiz-generation-fixture",
    source: { courseTitle, videoUrlPattern },
    lessonCount: lessons.length,
    questionCount: 50,
    interactionTypeCounts: fixture.interactionTypeCounts as Record<string, number>,
    lessons: lessons.sort((left, right) => left.seedLessonIndex - right.seedLessonIndex),
  };
}

function conflictReport(
  mode: VideoQuizImportReport["mode"],
  conflicts: string[],
  lessons: ResolvedLesson[] = [],
  evaluationsToCreate = 0,
  newQuestions = 0,
  matchingQuestions = 0,
): VideoQuizImportReport {
  return {
    mode,
    videosFound: lessons.map(({ reference, contentTitle, contentId }) => ({
      reference,
      title: contentTitle,
      contentId,
    })),
    evaluationsToCreate,
    newQuestions,
    matchingQuestions,
    conflicts,
    questionsPerVideo: lessons.map(({ reference, contentTitle, lesson }) => ({
      reference,
      title: contentTitle,
      total: lesson.questions.length,
    })),
    totalQuestions: lessons.reduce((sum, { lesson }) => sum + lesson.questions.length, 0),
  };
}

function throwConflicts(report: VideoQuizImportReport): never {
  throw new VideoQuizImportError(
    `Importación abortada por ${report.conflicts.length} conflicto(s).`,
    report,
  );
}

async function resolveLessons(
  db: Queryable,
  fixture: VideoQuizFixture,
  mode: VideoQuizImportReport["mode"],
): Promise<ResolvedLesson[]> {
  const result = await db.query<{
    course_id: string;
    module_id: string;
    module_order: number;
    module_title: string;
    content_id: string;
    content_title: string;
    content_type: string;
    video_url: string | null;
  }>(
    `SELECT curso.id::text AS course_id,
            modulo.id::text AS module_id,
            modulo.orden AS module_order,
            modulo.titulo AS module_title,
            contenido.id::text AS content_id,
            contenido.titulo AS content_title,
            contenido.tipo AS content_type,
            contenido.url AS video_url
     FROM academy.cursos curso
     JOIN academy.modulos modulo ON modulo.curso_id = curso.id
     JOIN academy.contenidos contenido ON contenido.modulo_id = modulo.id
     WHERE curso.titulo = $1 AND contenido.tipo = 'video'
     ORDER BY modulo.orden, contenido.orden, contenido.id`,
    [fixture.source.courseTitle],
  );

  const conflicts: string[] = [];
  if (result.rows.length !== fixture.lessonCount) {
    conflicts.push(
      `Se esperaban ${fixture.lessonCount} vídeos del curso "${fixture.source.courseTitle}" y se encontraron ${result.rows.length}.`,
    );
  }
  const lessons: ResolvedLesson[] = [];
  const seenIndexes = new Set<number>();
  const seenContentIds = new Set<string>();
  const seenCourseIds = new Set<string>();

  for (const row of result.rows) {
    const index = row.module_order - 1;
    const lesson = fixture.lessons.find((item) => item.seedLessonIndex === index);
    if (!lesson) {
      conflicts.push(`El contenido ${row.content_id} está en un módulo inesperado (orden ${row.module_order}).`);
      continue;
    }
    if (seenIndexes.has(index)) {
      conflicts.push(`Hay más de un vídeo para lecture-${index}.`);
      continue;
    }
    seenIndexes.add(index);
    if (row.module_title !== lesson.title || row.content_title !== lesson.title) {
      conflicts.push(
        `lecture-${index}: título esperado "${lesson.title}", encontrado "${row.content_title}" (módulo "${row.module_title}").`,
      );
    }
    if (row.video_url !== lesson.videoUrl) {
      conflicts.push(`lecture-${index}: la URL del vídeo no coincide con el fixture.`);
    }
    if (row.content_type !== "video") {
      conflicts.push(`lecture-${index}: el contenido no es de tipo video.`);
    }
    if (seenContentIds.has(row.content_id)) {
      conflicts.push(`El contenido ${row.content_id} aparece más de una vez.`);
    }
    seenContentIds.add(row.content_id);
    seenCourseIds.add(row.course_id);
    lessons.push({
      lesson,
      reference: `lecture-${index}`,
      courseId: row.course_id,
      moduleId: row.module_id,
      contentId: row.content_id,
      contentTitle: row.content_title,
      videoUrl: row.video_url ?? "",
    });
  }

  if (seenIndexes.size !== fixture.lessonCount) {
    conflicts.push("No se pudieron resolver todas las referencias lecture-0 a lecture-9.");
  }
  if (seenCourseIds.size > 1) {
    conflicts.push("Las lecciones resueltas pertenecen a más de un curso con el mismo título.");
  }
  if (conflicts.length) throwConflicts(conflictReport(mode, conflicts, lessons));
  return lessons.sort((left, right) => left.lesson.seedLessonIndex - right.lesson.seedLessonIndex);
}

async function loadEvaluations(
  db: Queryable,
  lessons: ResolvedLesson[],
  mode: VideoQuizImportReport["mode"],
): Promise<Map<string, ExistingEvaluation>> {
  const contentIds = lessons.map(({ contentId }) => contentId);
  const moduleIds = lessons.map(({ moduleId }) => moduleId);
  const result = await db.query<ExistingEvaluation>(
    `SELECT evaluacion.id::text AS id,
            evaluacion.modulo_id::text AS module_id,
            evaluacion.contenido_id::text AS content_id,
            evaluacion.tipo,
            evaluacion.titulo
     FROM academy.evaluaciones evaluacion
     WHERE evaluacion.tipo = 'cuestionario_video'
       AND (evaluacion.contenido_id = ANY($1::bigint[])
         OR evaluacion.modulo_id = ANY($2::bigint[]))
     ORDER BY evaluacion.id`,
    [contentIds, moduleIds],
  );
  const lessonByContent = new Map(lessons.map((lesson) => [lesson.contentId, lesson]));
  const conflicts: string[] = [];
  const evaluations = new Map<string, ExistingEvaluation>();
  for (const evaluation of result.rows) {
    const lesson = lessonByContent.get(evaluation.content_id);
    if (!lesson || evaluation.module_id !== lesson.moduleId) {
      conflicts.push(
        `La evaluación de vídeo ${evaluation.id} está asociada a un contenido o módulo distinto del esperado.`,
      );
      continue;
    }
    if (evaluations.has(evaluation.content_id)) {
      conflicts.push(`lecture-${lesson.lesson.seedLessonIndex} tiene más de una evaluación de vídeo.`);
      continue;
    }
    evaluations.set(evaluation.content_id, evaluation);
  }
  if (conflicts.length) {
    throwConflicts(conflictReport(
      mode,
      conflicts,
      lessons,
      lessons.filter(({ contentId }) => !evaluations.has(contentId)).length,
    ));
  }
  return evaluations;
}

function normalizedQuestion(question: FixtureQuestion, lesson: ResolvedLesson) {
  return {
    module_id: lesson.moduleId,
    content_id: lesson.contentId,
    enunciado: question.enunciado,
    tipo: question.tipo,
    tipo_interaccion: question.tipo_interaccion,
    configuracion: question.configuracion,
    respuesta_correcta: question.respuesta_correcta,
    explicacion: question.explicacion,
    concepto: question.concepto,
    tiempo_video: question.tiempo_video,
    tiempo_aparicion: question.tiempo_aparicion,
    dificultad: question.dificultad,
    activa: true,
    opciones: question.opciones_pregunta,
  };
}

function normalizedStoredQuestion(question: StoredQuestion) {
  return {
    module_id: question.module_id,
    content_id: question.content_id,
    enunciado: question.enunciado,
    tipo: question.tipo,
    tipo_interaccion: question.tipo_interaccion,
    configuracion: question.configuracion,
    respuesta_correcta: question.respuesta_correcta,
    explicacion: question.explicacion,
    concepto: question.concepto,
    tiempo_video: question.tiempo_video,
    tiempo_aparicion: question.tiempo_aparicion,
    dificultad: question.dificultad,
    activa: question.activa,
    opciones: question.opciones ?? [],
  };
}

async function loadExistingQuestions(
  db: Queryable,
  evaluations: Map<string, ExistingEvaluation>,
): Promise<Map<string, StoredQuestion[]>> {
  const evaluationIds = [...evaluations.values()].map(({ id }) => id);
  if (!evaluationIds.length) return new Map();
  const result = await db.query<StoredQuestion>(
    `SELECT vinculacion.evaluacion_id::text AS evaluation_id,
            vinculacion.orden,
            vinculacion.origen,
            pregunta.id::text AS id,
            pregunta.modulo_id::text AS module_id,
            pregunta.contenido_id::text AS content_id,
            pregunta.enunciado,
            pregunta.tipo,
            pregunta.tipo_interaccion,
            pregunta.configuracion,
            pregunta.respuesta_correcta,
            pregunta.explicacion,
            pregunta.concepto,
            pregunta.tiempo_video,
            pregunta.tiempo_aparicion,
            pregunta.dificultad,
            pregunta.activa,
            COALESCE(opciones.opciones, '[]'::json) AS opciones
     FROM academy.evaluacion_preguntas vinculacion
     JOIN academy.preguntas pregunta ON pregunta.id = vinculacion.pregunta_id
     LEFT JOIN LATERAL (
       SELECT json_agg(
         json_build_object(
           'valor', opcion.valor,
           'texto', opcion.texto,
           'orden', opcion.orden,
           'es_correcta', opcion.es_correcta
         ) ORDER BY opcion.orden
       ) AS opciones
       FROM academy.opciones_pregunta opcion
       WHERE opcion.pregunta_id = pregunta.id
     ) opciones ON TRUE
     WHERE vinculacion.evaluacion_id = ANY($1::bigint[])
     ORDER BY vinculacion.evaluacion_id, vinculacion.orden`,
    [evaluationIds],
  );
  const questions = new Map<string, StoredQuestion[]>();
  for (const question of result.rows) {
    const current = questions.get(question.evaluation_id) ?? [];
    current.push(question);
    questions.set(question.evaluation_id, current);
  }
  return questions;
}

type PlannedLesson = {
  resolved: ResolvedLesson;
  evaluation: ExistingEvaluation | null;
  existingQuestions: StoredQuestion[];
  questionsToInsert: FixtureQuestion[];
};

type ImportPlan = {
  lessons: PlannedLesson[];
  report: VideoQuizImportReport;
};

async function createPlan(
  db: Queryable,
  fixture: VideoQuizFixture,
  mode: VideoQuizImportReport["mode"],
): Promise<ImportPlan> {
  const lessons = await resolveLessons(db, fixture, mode);
  const evaluations = await loadEvaluations(db, lessons, mode);
  const existingByEvaluation = await loadExistingQuestions(db, evaluations);
  const conflicts: string[] = [];
  let newQuestions = 0;
  let matchingQuestions = 0;
  const planned = lessons.map((resolved): PlannedLesson => {
    const evaluation = evaluations.get(resolved.contentId) ?? null;
    const existingQuestions = evaluation
      ? existingByEvaluation.get(evaluation.id) ?? []
      : [];
    const byOrder = new Map(existingQuestions.map((question) => [question.orden, question]));
    const questionsToInsert: FixtureQuestion[] = [];
    for (const question of resolved.lesson.questions) {
      const existing = byOrder.get(question.orden);
      if (!existing) {
        questionsToInsert.push(question);
        newQuestions++;
        continue;
      }
      if (
        existing.origen !== IMPORT_ORIGIN ||
        !isDeepStrictEqual(
          normalizedStoredQuestion(existing),
          normalizedQuestion(question, resolved),
        )
      ) {
        conflicts.push(
          `${resolved.reference}, posición ${question.orden}: existe una pregunta con datos diferentes.`,
        );
        continue;
      }
      matchingQuestions++;
    }
    for (const question of existingQuestions) {
      if (question.orden < 1 || question.orden > resolved.lesson.questions.length) {
        conflicts.push(
          `${resolved.reference}, posición ${question.orden}: hay una pregunta adicional fuera del fixture.`,
        );
      }
    }
    return { resolved, evaluation, existingQuestions, questionsToInsert };
  });

  const report = conflictReport(
    mode,
    conflicts,
    lessons,
    lessons.filter(({ contentId }) => !evaluations.has(contentId)).length,
    newQuestions,
    matchingQuestions,
  );
  if (conflicts.length) throwConflicts(report);
  return { lessons: planned, report };
}

async function insertQuestion(
  db: Queryable,
  evaluationId: string,
  lesson: ResolvedLesson,
  question: FixtureQuestion,
): Promise<void> {
  const insertedQuestion = await db.query<{ id: string }>(
    `INSERT INTO academy.preguntas (
       modulo_id, contenido_id, enunciado, tipo, tipo_interaccion, configuracion,
       respuesta_correcta, explicacion, concepto, tiempo_video, tiempo_aparicion,
       dificultad, activa
     ) VALUES (
       $1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9, $10, $11, $12, TRUE
     )
     RETURNING id::text AS id`,
    [
      lesson.moduleId,
      lesson.contentId,
      question.enunciado,
      question.tipo,
      question.tipo_interaccion,
      JSON.stringify(question.configuracion),
      JSON.stringify(question.respuesta_correcta),
      question.explicacion,
      question.concepto,
      question.tiempo_video,
      question.tiempo_aparicion,
      question.dificultad,
    ],
  );
  const questionId = insertedQuestion.rows[0]?.id;
  if (!questionId) throw new Error(`PostgreSQL no devolvió el ID de ${question.fixtureId}.`);

  for (const option of question.opciones_pregunta) {
    await db.query(
      `INSERT INTO academy.opciones_pregunta
         (pregunta_id, texto, valor, orden, es_correcta)
       VALUES ($1, $2, $3, $4, $5)`,
      [questionId, option.texto, option.valor, option.orden, option.es_correcta],
    );
  }
  await db.query(
    `INSERT INTO academy.evaluacion_preguntas
       (evaluacion_id, pregunta_id, orden, origen)
     VALUES ($1, $2, $3, $4)`,
    [evaluationId, questionId, question.orden, IMPORT_ORIGIN],
  );
}

async function applyPlan(db: Queryable, plan: ImportPlan): Promise<void> {
  for (const planned of plan.lessons) {
    let evaluationId = planned.evaluation?.id;
    if (!evaluationId) {
      const insertedEvaluation = await db.query<{ id: string }>(
        `INSERT INTO academy.evaluaciones
           (modulo_id, contenido_id, tipo, titulo, descripcion)
         VALUES ($1, $2, 'cuestionario_video', $3, $4)
         RETURNING id::text AS id`,
        [
          planned.resolved.moduleId,
          planned.resolved.contentId,
          `Cuestionario de vídeo: ${planned.resolved.contentTitle}`,
          `Cuestionario de práctica del vídeo ${planned.resolved.reference}.`,
        ],
      );
      evaluationId = insertedEvaluation.rows[0]?.id;
      if (!evaluationId) {
        throw new Error(`PostgreSQL no devolvió el ID de la evaluación ${planned.resolved.reference}.`);
      }
    }
    for (const question of planned.questionsToInsert) {
      await insertQuestion(db, evaluationId, planned.resolved, question);
    }
  }
}

function reportAfterApply(plan: ImportPlan): VideoQuizImportReport {
  return {
    ...plan.report,
    mode: "importación real",
    newQuestions: plan.report.newQuestions,
  };
}

async function rollbackTransaction(client: PoolClient, cause: unknown): Promise<never> {
  try {
    await client.query("ROLLBACK");
  } catch (rollbackError) {
    throw new AggregateError(
      [cause, rollbackError],
      "Falló la operación y también el rollback de la transacción.",
    );
  }
  throw cause;
}

export async function importVideoQuizFixture(
  pool: ImportPool,
  rawFixture: unknown,
  apply: boolean,
): Promise<VideoQuizImportReport> {
  const fixture = validateVideoQuizFixture(rawFixture);
  const client = await pool.connect();
  const mode = apply ? "importación real" : "simulación";
  let transactionStarted = false;
  try {
    if (apply) {
      await client.query("BEGIN");
      transactionStarted = true;
      await client.query(
        "SELECT pg_advisory_xact_lock($1::integer, $2::integer)",
        [ADVISORY_LOCK_NAMESPACE, ADVISORY_LOCK_ID],
      );
    } else {
      await client.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
      transactionStarted = true;
    }

    const plan = await createPlan(client, fixture, mode);
    if (apply) {
      await applyPlan(client, plan);
      await client.query("COMMIT");
      transactionStarted = false;
      return reportAfterApply(plan);
    }

    await client.query("ROLLBACK");
    transactionStarted = false;
    return plan.report;
  } catch (error) {
    if (transactionStarted) return rollbackTransaction(client, error);
    throw error;
  } finally {
    client.release();
  }
}

function printReport(report: VideoQuizImportReport): void {
  console.log(`Modo: ${report.mode}`);
  console.log(`Vídeos encontrados: ${report.videosFound.length}`);
  for (const video of report.videosFound) {
    console.log(`  ${video.reference} — ${video.title} (contenido ${video.contentId})`);
  }
  console.log(
    report.mode === "simulación"
      ? `Evaluaciones de vídeo que se crearían: ${report.evaluationsToCreate}`
      : `Evaluaciones de vídeo creadas: ${report.evaluationsToCreate}`,
  );
  console.log(
    report.mode === "simulación"
      ? `Preguntas nuevas previstas: ${report.newQuestions}`
      : `Preguntas nuevas insertadas: ${report.newQuestions}`,
  );
  console.log(`Preguntas existentes coincidentes: ${report.matchingQuestions}`);
  console.log("Conflictos detectados:");
  if (report.conflicts.length) {
    for (const conflict of report.conflicts) console.log(`  - ${conflict}`);
  } else {
    console.log("  Ninguno");
  }
  console.log("Preguntas por vídeo:");
  for (const lesson of report.questionsPerVideo) {
    console.log(`  ${lesson.reference} — ${lesson.title}: ${lesson.total}`);
  }
  console.log(`Total general: ${report.totalQuestions}`);
  if (report.mode === "simulación") {
    console.log("Simulación completada: no se ha modificado la base de datos.");
  } else {
    console.log("Importación real completada dentro de una única transacción.");
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.some((argument) => argument !== "--apply") || args.filter((arg) => arg === "--apply").length > 1) {
    throw new Error("Uso: npm run importar:cuestionarios-video [-- --apply]");
  }
  const apply = args.includes("--apply");
  const fixturePath = resolve(process.cwd(), "docs/fixtures/cuestionarios-video-cs50p.json");
  const rawFixture: unknown = JSON.parse(await readFile(fixturePath, "utf8"));
  const { pool } = await import("../src/db/pool");
  try {
    const report = await importVideoQuizFixture(pool, rawFixture, apply);
    printReport(report);
  } catch (error) {
    if (error instanceof VideoQuizImportError && error.report) {
      printReport(error.report);
      console.error(error.message);
    }
    throw error;
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error("No se pudo importar el fixture de cuestionarios de vídeo:", error);
    process.exitCode = 1;
  });
}
