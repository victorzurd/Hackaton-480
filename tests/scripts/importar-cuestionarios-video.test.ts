import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, test } from "node:test";
import {
  importVideoQuizFixture,
  VideoQuizImportError,
  validateVideoQuizFixture,
  type VideoQuizFixture,
} from "../../scripts/importar-cuestionarios-video";

type TestRow = Record<string, unknown>;

function rowsAs<Row extends TestRow>(rows: unknown[]): Row[] {
  return rows as Row[];
}

const rawFixture: unknown = JSON.parse(
  readFileSync(resolve(process.cwd(), "docs/fixtures/cuestionarios-video-cs50p.json"), "utf8"),
);
const fixture = validateVideoQuizFixture(rawFixture);

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function makeDatabase(options: { failQuestionInsertAt?: number } = {}) {
  const state = {
    lessons: fixture.lessons.map((lesson, index) => ({
      course_id: "1",
      module_id: String(100 + index),
      module_order: index + 1,
      module_title: lesson.title,
      content_id: String(index + 1),
      content_title: lesson.title,
      content_type: "video",
      video_url: lesson.videoUrl,
    })),
    evaluations: [] as Array<{
      id: string;
      module_id: string;
      content_id: string;
      tipo: string;
      titulo: string;
      descripcion?: string;
    }>,
    questions: [] as TestRow[],
    options: [] as Array<TestRow & { pregunta_id: string }>,
    links: [] as Array<{
      evaluacion_id: string;
      pregunta_id: string;
      orden: number;
      origen: string;
    }>,
  };
  let nextEvaluationId = 1000;
  let nextQuestionId = 2000;
  let questionInsertCount = 0;
  let snapshot: typeof state | undefined;
  const statements: string[] = [];
  let mutationCount = 0;

  for (let index = 0; index < 10; index++) {
    for (const [offset, type] of ["intermedia", "final"].entries()) {
      const evaluationId = String(300 + index * 2 + offset);
      state.evaluations.push({
        id: evaluationId,
        module_id: String(100 + index),
        content_id: String(index + 1),
        tipo: type,
        titulo: `${type} antiguo ${index + 1}`,
      });
      for (let oldIndex = 0; oldIndex < 2; oldIndex++) {
        const questionId = String(600 + index * 4 + offset * 2 + oldIndex);
        state.questions.push({
          id: questionId,
          module_id: String(100 + index),
          content_id: String(index + 1),
          enunciado: `Pregunta antigua ${questionId}`,
          tipo: "escrita",
          tipo_interaccion: "opcion_multiple",
          configuracion: { seleccion: "unica" },
          respuesta_correcta: { valor: "a" },
          explicacion: "Explicación antigua",
          concepto: "Concepto antiguo",
          tiempo_video: null,
          tiempo_aparicion: null,
          dificultad: 1,
          activa: true,
        });
        state.links.push({
          evaluacion_id: evaluationId,
          pregunta_id: questionId,
          orden: oldIndex + 1,
          origen: "original",
        });
      }
    }
  }
  const originalNonVideoData = clone({
    evaluations: state.evaluations,
    questions: state.questions,
    options: state.options,
    links: state.links,
  });

  async function query<Row extends TestRow = TestRow>(
    sql: string,
    values: unknown[] = [],
  ): Promise<{ rows: Row[]; rowCount: number }> {
    const statement = sql.trim();
    statements.push(statement);
    if (statement === "BEGIN" || statement.startsWith("BEGIN TRANSACTION")) {
      snapshot = clone(state);
      return { rows: [], rowCount: 0 };
    }
    if (statement === "SELECT pg_advisory_xact_lock($1::integer, $2::integer)") {
      return { rows: [], rowCount: 0 };
    }
    if (statement === "COMMIT") {
      snapshot = undefined;
      return { rows: [], rowCount: 0 };
    }
    if (statement === "ROLLBACK") {
      if (snapshot) {
        state.lessons = snapshot.lessons;
        state.evaluations = snapshot.evaluations;
        state.questions = snapshot.questions;
        state.options = snapshot.options;
        state.links = snapshot.links;
      }
      snapshot = undefined;
      return { rows: [], rowCount: 0 };
    }
    if (statement.startsWith("SELECT curso.id::text AS course_id")) {
      return { rows: rowsAs<Row>(clone(state.lessons)), rowCount: state.lessons.length };
    }
    if (statement.startsWith("SELECT evaluacion.id::text AS id")) {
      const contentIds = values[0] as string[];
      const moduleIds = values[1] as string[];
      const rows = state.evaluations.filter((evaluation) =>
        evaluation.tipo === "cuestionario_video" &&
        (contentIds.includes(evaluation.content_id) || moduleIds.includes(evaluation.module_id)));
      return { rows: rowsAs<Row>(clone(rows)), rowCount: rows.length };
    }
    if (statement.startsWith("SELECT vinculacion.evaluacion_id::text AS evaluation_id")) {
      const evaluationIds = values[0] as string[];
      const rows = state.links
        .filter((link) => evaluationIds.includes(link.evaluacion_id))
        .sort((left, right) => left.evaluacion_id.localeCompare(right.evaluacion_id) || left.orden - right.orden)
        .map((link) => {
          const question = state.questions.find((item) => item.id === link.pregunta_id);
          assert.ok(question);
          return {
            evaluation_id: link.evaluacion_id,
            orden: link.orden,
            origen: link.origen,
            ...question,
            opciones: state.options
              .filter((option) => option.pregunta_id === link.pregunta_id)
              .sort((left, right) => Number(left.orden) - Number(right.orden))
              .map(({ valor, texto, orden, es_correcta }) => ({ valor, texto, orden, es_correcta })),
          };
        });
      return { rows: rowsAs<Row>(clone(rows)), rowCount: rows.length };
    }
    if (statement.startsWith("INSERT INTO academy.evaluaciones")) {
      mutationCount++;
      const id = String(nextEvaluationId++);
      state.evaluations.push({
        id,
        module_id: String(values[0]),
        content_id: String(values[1]),
        tipo: "cuestionario_video",
        titulo: String(values[2]),
        descripcion: String(values[3]),
      });
      return { rows: rowsAs<Row>([{ id }]), rowCount: 1 };
    }
    if (statement.startsWith("INSERT INTO academy.preguntas")) {
      mutationCount++;
      questionInsertCount++;
      if (questionInsertCount === options.failQuestionInsertAt) {
        throw new Error("Fallo de inserción simulado");
      }
      const id = String(nextQuestionId++);
      state.questions.push({
        id,
        module_id: String(values[0]),
        content_id: String(values[1]),
        enunciado: values[2],
        tipo: values[3],
        tipo_interaccion: values[4],
        configuracion: JSON.parse(String(values[5])),
        respuesta_correcta: JSON.parse(String(values[6])),
        explicacion: values[7],
        concepto: values[8],
        tiempo_video: values[9],
        tiempo_aparicion: values[10],
        dificultad: values[11],
        activa: true,
      });
      return { rows: rowsAs<Row>([{ id }]), rowCount: 1 };
    }
    if (statement.startsWith("INSERT INTO academy.opciones_pregunta")) {
      mutationCount++;
      state.options.push({
        pregunta_id: String(values[0]),
        texto: values[1],
        valor: values[2],
        orden: values[3],
        es_correcta: values[4],
      });
      return { rows: [], rowCount: 1 };
    }
    if (statement.startsWith("INSERT INTO academy.evaluacion_preguntas")) {
      mutationCount++;
      state.links.push({
        evaluacion_id: String(values[0]),
        pregunta_id: String(values[1]),
        orden: Number(values[2]),
        origen: String(values[3]),
      });
      return { rows: [], rowCount: 1 };
    }
    throw new Error(`Consulta de importador no contemplada en el mock: ${statement}`);
  }

  const client = {
    query,
    release: () => {},
  };
  const pool = {
    query,
    connect: async () => client,
  };
  return {
    pool: pool as unknown as Parameters<typeof importVideoQuizFixture>[0],
    state,
    statements,
    get mutationCount() {
      return mutationCount;
    },
    originalNonVideoData,
  };
}

describe("importador de cuestionarios de vídeo CS50P", () => {
  test("valida el fixture de 50 preguntas y las cinco interacciones", () => {
    const validated: VideoQuizFixture = validateVideoQuizFixture(rawFixture);
    assert.equal(validated.lessons.length, 10);
    assert.equal(validated.lessons.reduce((sum, lesson) => sum + lesson.questions.length, 0), 50);
    assert.deepEqual(validated.interactionTypeCounts, {
      opcion_multiple: 10,
      verdadero_falso: 10,
      asociacion: 10,
      ordenar: 10,
      completar_espacios: 10,
    });
  });

  test("resuelve las lecciones por contenido y crea diez evaluaciones independientes", async () => {
    const db = makeDatabase();
    const report = await importVideoQuizFixture(db.pool, rawFixture, true);
    assert.deepEqual(
      report.videosFound.map(({ reference, contentId }) => [reference, contentId]),
      fixture.lessons.map((lesson, index) => [`lecture-${index}`, String(index + 1)]),
    );
    const videoEvaluations = db.state.evaluations.filter(({ tipo }) => tipo === "cuestionario_video");
    assert.equal(videoEvaluations.length, 10);
    assert.equal(new Set(videoEvaluations.map(({ content_id }) => content_id)).size, 10);
    assert.deepEqual(
      videoEvaluations.map(({ module_id, content_id }) => [module_id, content_id]),
      fixture.lessons.map((_lesson, index) => [String(100 + index), String(index + 1)]),
    );
    assert.equal(report.evaluationsToCreate, 10);
    assert.equal(report.newQuestions, 50);
  });

  test("inserta los cinco tipos, opciones, respuesta y ambos tiempos", async () => {
    const db = makeDatabase();
    await importVideoQuizFixture(db.pool, rawFixture, true);
    const videoQuestionIds = new Set(
      db.state.links
        .filter(({ evaluacion_id }) =>
          db.state.evaluations.some(({ id, tipo }) => id === evaluacion_id && tipo === "cuestionario_video"))
        .map(({ pregunta_id }) => pregunta_id),
    );
    const imported = db.state.questions.filter(({ id }) => videoQuestionIds.has(String(id)));
    assert.equal(imported.length, 50);
    assert.deepEqual(
      [...new Set(imported.map(({ tipo_interaccion }) => tipo_interaccion))].sort(),
      ["asociacion", "completar_espacios", "opcion_multiple", "ordenar", "verdadero_falso"],
    );
    const sampleFixture = fixture.lessons[0].questions[0];
    const sampleQuestion = imported.find(({ enunciado }) => enunciado === sampleFixture.enunciado);
    assert.ok(sampleQuestion);
    assert.equal(sampleQuestion.tiempo_video, sampleFixture.tiempo_video);
    assert.equal(sampleQuestion.tiempo_aparicion, sampleFixture.tiempo_aparicion);
    assert.deepEqual(sampleQuestion.respuesta_correcta, sampleFixture.respuesta_correcta);
    assert.deepEqual(
      db.state.options.filter(({ pregunta_id }) => pregunta_id === sampleQuestion.id),
      sampleFixture.opciones_pregunta.map((option) => ({
        pregunta_id: sampleQuestion.id,
        texto: option.texto,
        valor: option.valor,
        orden: option.orden,
        es_correcta: option.es_correcta,
      })),
    );
    assert.ok(db.state.links
      .filter(({ pregunta_id }) => videoQuestionIds.has(pregunta_id))
      .every(({ origen }) => origen === "original"));
  });

  test("una segunda importación omite las 50 preguntas coincidentes", async () => {
    const db = makeDatabase();
    const first = await importVideoQuizFixture(db.pool, rawFixture, true);
    const insertCountAfterFirst = db.mutationCount;
    const second = await importVideoQuizFixture(db.pool, rawFixture, true);
    assert.equal(first.newQuestions, 50);
    assert.equal(second.newQuestions, 0);
    assert.equal(second.matchingQuestions, 50);
    assert.equal(db.mutationCount, insertCountAfterFirst);
    assert.equal(second.evaluationsToCreate, 0);
  });

  test("aborta ante una pregunta distinta en la misma posición y ante evaluación mal asociada", async () => {
    const questionConflictDb = makeDatabase();
    await importVideoQuizFixture(questionConflictDb.pool, rawFixture, true);
    const firstVideoEvaluation = questionConflictDb.state.evaluations.find(
      ({ tipo }) => tipo === "cuestionario_video",
    );
    assert.ok(firstVideoEvaluation);
    const firstQuestionLink = questionConflictDb.state.links.find(
      ({ evaluacion_id, orden }) => evaluacion_id === firstVideoEvaluation.id && orden === 1,
    );
    assert.ok(firstQuestionLink);
    const firstQuestion = questionConflictDb.state.questions.find(
      ({ id }) => id === firstQuestionLink.pregunta_id,
    );
    assert.ok(firstQuestion);
    firstQuestion.enunciado = "Pregunta modificada";
    const writesBeforeRetry = questionConflictDb.mutationCount;
    await assert.rejects(
      importVideoQuizFixture(questionConflictDb.pool, rawFixture, true),
      /Importación abortada por 1 conflicto/,
    );
    assert.equal(questionConflictDb.mutationCount, writesBeforeRetry);

    const associationConflictDb = makeDatabase();
    associationConflictDb.state.evaluations.push({
      id: "999",
      module_id: "100",
      content_id: "999",
      tipo: "cuestionario_video",
      titulo: "Evaluación mal asociada",
    });
    await assert.rejects(
      importVideoQuizFixture(associationConflictDb.pool, rawFixture, true),
      (error: unknown) =>
        error instanceof VideoQuizImportError &&
        error.report?.conflicts[0].includes("asociada a un contenido o módulo distinto") === true,
    );
    assert.equal(associationConflictDb.mutationCount, 0);
  });

  test("revierte toda la transacción si falla la inserción y preserva preguntas y evaluaciones antiguas", async () => {
    const db = makeDatabase({ failQuestionInsertAt: 8 });
    await assert.rejects(
      importVideoQuizFixture(db.pool, rawFixture, true),
      /Fallo de inserción simulado/,
    );
    assert.deepEqual(
      {
        evaluations: db.state.evaluations.filter(({ tipo }) => tipo !== "cuestionario_video"),
        questions: db.state.questions.filter(({ content_id }) => content_id !== null),
        options: db.state.options,
        links: db.state.links.filter(({ evaluacion_id }) =>
          db.state.evaluations.some(({ id, tipo }) => id === evaluacion_id && tipo !== "cuestionario_video")),
      },
      db.originalNonVideoData,
    );
    assert.equal(db.state.evaluations.some(({ tipo }) => tipo === "cuestionario_video"), false);
    assert.ok(db.statements.includes("ROLLBACK"));
    assert.equal(db.statements.includes("COMMIT"), false);
  });

  test("la simulación solo lee y no inserta ni confirma cambios", async () => {
    const db = makeDatabase();
    const report = await importVideoQuizFixture(db.pool, rawFixture, false);
    assert.equal(report.mode, "simulación");
    assert.equal(report.evaluationsToCreate, 10);
    assert.equal(report.newQuestions, 50);
    assert.equal(report.matchingQuestions, 0);
    assert.equal(report.totalQuestions, 50);
    assert.deepEqual(report.questionsPerVideo.map(({ total }) => total), Array(10).fill(5));
    assert.equal(db.mutationCount, 0);
    assert.equal(db.state.evaluations.some(({ tipo }) => tipo === "cuestionario_video"), false);
    assert.ok(db.statements[0].includes("READ ONLY"));
    assert.ok(db.statements.includes("ROLLBACK"));
    assert.equal(db.statements.includes("COMMIT"), false);
  });

  test("serializa las importaciones reales antes de leer el estado", async () => {
    const db = makeDatabase();
    await importVideoQuizFixture(db.pool, rawFixture, true);
    const beginIndex = db.statements.indexOf("BEGIN");
    const lockIndex = db.statements.indexOf("SELECT pg_advisory_xact_lock($1::integer, $2::integer)");
    const resolveIndex = db.statements.findIndex((sql) => sql.startsWith("SELECT curso.id::text AS course_id"));
    assert.ok(beginIndex >= 0 && beginIndex < lockIndex && lockIndex < resolveIndex);
  });
});
