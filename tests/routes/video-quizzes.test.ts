import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import express from "express";
import type { Pool, PoolClient } from "pg";
import { after, describe, test } from "node:test";
import {
  gradeVideoAnswer,
  InvalidVideoQuizAnswerError,
  publicVideoQuestionConfiguration,
  type VideoQuizOption,
} from "../../src/quiz/video-quiz";
import { apiErrorHandler } from "../../src/http/api-error-handler";
import { createCoursesRouter } from "../../src/routes/courses";
import { createVideoQuizzesRouter } from "../../src/routes/video-quizzes";
import { createToken } from "../../src/security/token";

const JWT_SECRET = "video-quiz-route-tests-use-a-secret-with-32-bytes";
const BASE_URL = "http://127.0.0.1";

type QuestionFixture = {
  question_id: string;
  enunciado: string;
  tipo_interaccion: string;
  configuracion: unknown;
  respuesta_correcta: unknown;
  explicacion: string;
  concepto: string;
  tiempo_aparicion: number;
  tiempo_video: number;
  opciones: VideoQuizOption[];
  activa: boolean;
};

type StoredResponse = {
  respuesta_json: unknown;
  es_correcta: boolean | null;
  respondida: boolean;
  respuesta_texto: string | null;
  transcripcion_oral: string | null;
};

type Attempt = { id: string; studentId: string; evaluationId: string; estado: string };
type SqlResult<Row> = { rows: Row[]; rowCount: number };

function createQuizDatabase(options: {
  enrolled?: boolean;
  hasQuiz?: boolean;
  question?: Partial<QuestionFixture>;
  questions?: Partial<QuestionFixture>[];
} = {}) {
  const questionDefaults: QuestionFixture = {
    question_id: "501",
    enunciado: "¿Qué valor devuelve esta expresión?",
    tipo_interaccion: "opcion_multiple",
    configuracion: {},
    respuesta_correcta: { valor: "a" },
    explicacion: "La expresión devuelve el valor seleccionado.",
    concepto: "Valores",
    tiempo_aparicion: 12,
    tiempo_video: 8,
    opciones: [
      { value: "a", text: "El valor correcto" },
      { value: "b", text: "Otro valor" },
    ],
    activa: true,
  };
  const questions = options.questions
    ? options.questions.map((question, index) => ({
        ...questionDefaults,
        question_id: String(501 + index),
        ...question,
      }))
    : [{ ...questionDefaults, ...options.question }];
  const attempts: Attempt[] = [];
  const responses = new Map<string, StoredResponse>();
  const queryCalls: Array<{ sql: string; values: unknown[] }> = [];
  const attemptLocks = new Map<string, Promise<void>>();
  let nextAttemptId = 100;

  function result<Row>(rows: Row[]): SqlResult<Row> {
    return { rows, rowCount: rows.length };
  }

  function rowForQuestion(attemptId: string, question: QuestionFixture): Record<string, unknown> {
    const saved = responses.get(`${attemptId}:${question.question_id}`);
    return {
      ...question,
      respondida: saved?.respondida ?? null,
      es_correcta: saved?.es_correcta ?? null,
      respuesta_json: saved?.respuesta_json ?? null,
      respuesta_texto: saved?.respuesta_texto ?? null,
      transcripcion_oral: saved?.transcripcion_oral ?? null,
    };
  }

  async function acquireLock(key: string): Promise<() => void> {
    const previous = attemptLocks.get(key) ?? Promise.resolve();
    let releaseCurrent!: () => void;
    const current = new Promise<void>((resolve) => {
      releaseCurrent = resolve;
    });
    const tail = previous.then(() => current);
    attemptLocks.set(key, tail);
    await previous;
    return () => {
      releaseCurrent();
      if (attemptLocks.get(key) === tail) attemptLocks.delete(key);
    };
  }

  function createClient(): PoolClient {
    let unlockAttempt: (() => void) | undefined;
    const client = {
      query: async (sql: string, values: unknown[] = []) => {
        queryCalls.push({ sql, values });
        const statement = sql.trim();
        if (statement === "BEGIN") return result([]);
        if (statement === "COMMIT" || statement === "ROLLBACK") {
          unlockAttempt?.();
          unlockAttempt = undefined;
          return result([]);
        }
        if (statement.includes("FROM academy.usuarios")) {
          return result([{ id: String(values[0]) }]);
        }
        if (statement.includes("FROM academy.matriculas")) {
          return options.enrolled === false ? result([]) : result([{ enrolled: 1 }]);
        }
        if (statement.includes("FOR UPDATE OF intento")) {
          unlockAttempt = await acquireLock(String(values[0]));
          const attempt = attempts.find((item) =>
            item.id === values[0] && item.studentId === values[1] &&
            item.evaluationId === values[2] && item.estado === "en_curso");
          return result(attempt ? [{ id: attempt.id }] : []);
        }
        if (statement.includes("FROM academy.intentos_evaluacion") &&
            statement.includes("WHERE alumno_id = $1 AND evaluacion_id = $2")) {
          const found = attempts.filter((attempt) =>
            attempt.studentId === values[0] && attempt.evaluationId === values[1]);
          const latest = found[found.length - 1];
          return result(latest ? [{ id: latest.id, estado: latest.estado }] : []);
        }
        if (statement.startsWith("INSERT INTO academy.intentos_evaluacion")) {
          const attempt: Attempt = {
            id: String(nextAttemptId++),
            studentId: String(values[0]),
            evaluationId: String(values[1]),
            estado: "en_curso",
          };
          attempts.push(attempt);
          return result([{ id: attempt.id }]);
        }
        if (statement.includes("academy.evaluacion_preguntas vinculacion") &&
            statement.includes("WHERE evaluacion.id = $3")) {
          const question = questions.find((item) => item.question_id === values[1] && item.activa);
          if (!question) return result([]);
          return result([rowForQuestion(String(values[0]), question)]);
        }
        if (statement.includes("FROM academy.evaluacion_preguntas vinculacion")) {
          const attemptId = values[3] === null ? null : String(values[3]);
          return result(questions.filter((question) => question.activa).map((question) =>
            rowForQuestion(attemptId ?? "", question)));
        }
        if (statement.startsWith("INSERT INTO academy.respuestas")) {
          const answer: StoredResponse = statement.includes("VALUES ($1, $2, NULL, NULL, NULL, NULL, FALSE)")
            ? {
                respuesta_json: null,
                es_correcta: null,
                respondida: false,
                respuesta_texto: null,
                transcripcion_oral: null,
              }
            : {
                respuesta_json: JSON.parse(String(values[2])),
                es_correcta: Boolean(values[3]),
                respondida: true,
                respuesta_texto: null,
                transcripcion_oral: null,
              };
          responses.set(`${values[0]}:${values[1]}`, answer);
          return result([]);
        }
        throw new Error(`Consulta de cliente inesperada en el test: ${statement}`);
      },
      release: () => {
        unlockAttempt?.();
        unlockAttempt = undefined;
      },
    };
    return client as unknown as PoolClient;
  }

  const db = {
    query: async (sql: string, values: unknown[] = []) => {
      queryCalls.push({ sql, values });
      const statement = sql.trim();
      if (statement.includes("FROM academy.usuarios")) {
        return result([{ account: 1 }]);
      }
      if (statement.includes("FROM academy.matriculas")) {
        return options.enrolled === false ? result([]) : result([{ enrolled: 1 }]);
      }
      if (statement.includes("FROM academy.contenidos contenido")) {
        return result([{
          evaluationId: options.hasQuiz === false ? null : "50",
          moduleId: "60",
          contentId: String(values[1]),
          courseId: String(values[0]),
        }]);
      }
      if (statement.includes("FROM academy.intentos_evaluacion") &&
          statement.includes("WHERE alumno_id = $1 AND evaluacion_id = $2")) {
        const found = attempts.filter((attempt) =>
          attempt.studentId === values[0] && attempt.evaluationId === values[1]);
        const latest = found[found.length - 1];
        return result(latest ? [{ id: latest.id }] : []);
      }
      if (statement.includes("FROM academy.evaluacion_preguntas vinculacion") &&
          statement.includes("JOIN academy.respuestas respuesta")) {
        const attemptId = String(values[3]);
        return result(questions
          .filter((question) => responses.has(`${attemptId}:${question.question_id}`))
          .map((question) => rowForQuestion(attemptId, question)));
      }
      throw new Error(`Consulta inesperada en el test: ${statement}`);
    },
    connect: async () => createClient(),
  } as unknown as Pool;

  return { db, attempts, responses, queryCalls, questions };
}

async function startServer(db: Pool, path: "video-quizzes" | "courses" = "video-quizzes") {
  const app = express();
  app.use(express.json());
  if (path === "video-quizzes") {
    app.use(
      "/api/courses/:courseId/lessons/:contentId/video-quizzes",
      createVideoQuizzesRouter({ db, jwtSecret: JWT_SECRET }),
    );
  } else {
    app.use("/api/courses", createCoursesRouter({ db, jwtSecret: JWT_SECRET }));
  }
  const server = createServer(app).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return { server, url: `${BASE_URL}:${address.port}` };
}

async function stopServer(server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
}

async function postJson(url: string, studentId: string, body?: unknown) {
  return fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${createToken(studentId, JWT_SECRET)}`,
      "Content-Type": "application/json",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

const quizUrl = (base: string) => `${base}/api/courses/12/lessons/34/video-quizzes`;

describe("corrección de cuestionarios de vídeo", () => {
  const choiceOptions: VideoQuizOption[] = [
    { value: "verdadero", text: "Verdadero" },
    { value: "falso", text: "Falso" },
  ];

  test("valida y corrige opción múltiple y verdadero/falso", () => {
    assert.equal(
      gradeVideoAnswer("opcion_multiple", {}, { valor: "a" }, [
        { value: "a", text: "A" },
        { value: "b", text: "B" },
      ], { valor: "a" }).correct,
      true,
    );
    assert.equal(
      gradeVideoAnswer("verdadero_falso", {}, { valor: "falso" }, choiceOptions, { valor: "verdadero" }).correct,
      false,
    );
    assert.throws(
      () => gradeVideoAnswer("opcion_multiple", {}, { valor: "a" }, [
        { value: "a", text: "A" },
        { value: "b", text: "B" },
      ], { valor: "unknown" }),
      InvalidVideoQuizAnswerError,
    );
  });

  test("valida asociaciones y rechaza IDs ajenos a la pregunta", () => {
    const configuration = {
      elementosIzquierda: [{ id: "l1", texto: "Uno" }, { id: "l2", texto: "Dos" }],
      elementosDerecha: [{ id: "r1", texto: "A" }, { id: "r2", texto: "B" }],
    };
    const options: VideoQuizOption[] = [];
    assert.equal(gradeVideoAnswer("asociacion", configuration, {
      parejas: [{ izquierdaId: "l1", derechaId: "r1" }, { izquierdaId: "l2", derechaId: "r2" }],
    }, options, {
      parejas: [{ izquierdaId: "l1", derechaId: "r1" }, { izquierdaId: "l2", derechaId: "r2" }],
    }).correct, true);
    assert.throws(
      () => gradeVideoAnswer("asociacion", configuration, {
        parejas: [{ izquierdaId: "l1", derechaId: "r1" }, { izquierdaId: "l2", derechaId: "r2" }],
      }, options, {
        parejas: [{ izquierdaId: "external", derechaId: "r1" }, { izquierdaId: "l2", derechaId: "r2" }],
      }),
      InvalidVideoQuizAnswerError,
    );
  });

  test("corrige orden y espacios con normalización NFC, espacios y minúsculas", () => {
    const ordering = { elementos: [{ id: "one", texto: "Primero" }, { id: "two", texto: "Segundo" }] };
    assert.equal(gradeVideoAnswer(
      "ordenar",
      ordering,
      { orden: ["one", "two"] },
      [],
      { orden: ["one", "two"] },
    ).correct, true);

    const blanks = {
      plantilla: "Saluda a ___",
      huecos: [{ id: "greeting", marcador: "nombre" }],
    };
    assert.equal(gradeVideoAnswer(
      "completar_espacios",
      blanks,
      { huecos: { greeting: ["José Luis"] } },
      [],
      { huecos: { greeting: "  JOSÉ   LUIS " } },
    ).correct, true);
    assert.throws(
      () => gradeVideoAnswer(
        "completar_espacios",
        blanks,
        { huecos: { greeting: ["José Luis"] } },
        [],
        { huecos: { external: "José Luis" } },
      ),
      InvalidVideoQuizAnswerError,
    );
  });

  test("la configuración pública solo contiene los elementos necesarios para jugar", () => {
    assert.deepEqual(
      publicVideoQuestionConfiguration("opcion_multiple", { answer: "a" }, [
        { value: "a", text: "A" },
        { value: "b", text: "B" },
      ]),
      null,
    );
  });
});

describe("API de cuestionarios sincronizados", () => {
  const servers: Server[] = [];
  after(async () => {
    await Promise.all(servers.map(stopServer));
  });

  test("crea el intento una sola vez y no expone las respuestas correctas", async () => {
    const { db, attempts, queryCalls } = createQuizDatabase();
    const { server, url } = await startServer(db);
    servers.push(server);

    const first = await postJson(`${quizUrl(url)}/start`, "7");
    const firstBody = await first.json() as {
      attemptId: string;
      questions: Array<Record<string, unknown>>;
    };
    const second = await postJson(`${quizUrl(url)}/start`, "7");
    const secondBody = await second.json() as { attemptId: string };

    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(firstBody.attemptId, secondBody.attemptId);
    assert.equal(attempts.length, 1);
    assert.equal(firstBody.questions[0].status, "pending");
    assert.equal("explicacion" in firstBody.questions[0], false);
    assert.equal("respuesta_correcta" in firstBody.questions[0], false);
    assert.equal("es_correcta" in firstBody.questions[0], false);
    const optionRows = firstBody.questions[0].opciones as Array<Record<string, unknown>>;
    assert.equal("es_correcta" in optionRows[0], false);
    assert.ok(queryCalls.some(({ sql }) => sql.includes("FOR UPDATE")));
  });

  test("registra saltos sin marcarlos incorrectos y devuelve el contrato de resultados", async () => {
    const { db, attempts, responses } = createQuizDatabase();
    const { server, url } = await startServer(db);
    servers.push(server);

    await postJson(`${quizUrl(url)}/start`, "7");
    const skipped = await postJson(
      `${quizUrl(url)}/${attempts[0].id}/questions/501/skip`,
      "7",
    );
    const repeatedSkip = await postJson(
      `${quizUrl(url)}/${attempts[0].id}/questions/501/skip`,
      "7",
    );
    const skippedBody = await skipped.json() as Record<string, unknown>;
    const stored = responses.get(`${attempts[0].id}:501`);
    const reloaded = await postJson(`${quizUrl(url)}/start`, "7");
    const reloadedBody = await reloaded.json() as {
      questions: Array<Record<string, unknown>>;
    };
    const resultsResponse = await fetch(`${quizUrl(url)}/results`, {
      headers: { Authorization: `Bearer ${createToken("7", JWT_SECRET)}` },
    });
    const results = await resultsResponse.json() as {
      contentId: string;
      evaluationId: string;
      results: Array<Record<string, unknown>>;
    };

    assert.equal(skipped.status, 200);
    assert.equal(repeatedSkip.status, 200);
    assert.equal("explicacion" in skippedBody, false);
    assert.equal(reloadedBody.questions[0].status, "skipped");
    assert.equal("explicacion" in reloadedBody.questions[0], false);
    assert.deepEqual(stored, {
      respuesta_json: null,
      es_correcta: null,
      respondida: false,
      respuesta_texto: null,
      transcripcion_oral: null,
    });
    assert.deepEqual(results.results[0], {
      contentId: "34",
      evaluationId: "50",
      questionId: "501",
      status: "skipped",
      concept: "Valores",
      tiempoAparicion: 12,
      tiempoVideo: 8,
      answer: null,
    });
    assert.equal("respuesta_correcta" in results.results[0], false);
  });

  test("corrige en el servidor y conserva únicamente el resultado más reciente", async () => {
    const { db, attempts, responses } = createQuizDatabase();
    const { server, url } = await startServer(db);
    servers.push(server);
    await postJson(`${quizUrl(url)}/start`, "7");

    const correct = await postJson(
      `${quizUrl(url)}/${attempts[0].id}/questions/501/answer`,
      "7",
      { answer: { valor: "a" } },
    );
    const skipAfterCorrect = await postJson(
      `${quizUrl(url)}/${attempts[0].id}/questions/501/skip`,
      "7",
    );
    const incorrect = await postJson(
      `${quizUrl(url)}/${attempts[0].id}/questions/501/answer`,
      "7",
      { answer: { valor: "b" } },
    );
    const skipAfterIncorrect = await postJson(
      `${quizUrl(url)}/${attempts[0].id}/questions/501/skip`,
      "7",
    );
    const correctAgain = await postJson(
      `${quizUrl(url)}/${attempts[0].id}/questions/501/answer`,
      "7",
      { answer: { valor: "a" } },
    );
    const resultsResponse = await fetch(`${quizUrl(url)}/results`, {
      headers: { Authorization: `Bearer ${createToken("7", JWT_SECRET)}` },
    });
    const results = await resultsResponse.json() as { results: Array<Record<string, unknown>> };

    assert.equal(correct.status, 200);
    const correctBody = await correct.json() as { status: string; explicacion: string };
    assert.equal(correctBody.status, "correct");
    assert.equal(correctBody.explicacion, "La expresión devuelve el valor seleccionado.");
    assert.equal(skipAfterCorrect.status, 409);
    assert.equal(incorrect.status, 200);
    const incorrectBody = await incorrect.json() as { status: string; explicacion: string };
    assert.equal(incorrectBody.status, "incorrect");
    assert.equal(incorrectBody.explicacion, "La expresión devuelve el valor seleccionado.");
    assert.equal(skipAfterIncorrect.status, 409);
    assert.equal(correctAgain.status, 200);
    assert.equal(responses.size, 1);
    assert.equal(responses.get(`${attempts[0].id}:501`)?.es_correcta, true);
    assert.equal(results.results.length, 1);
    assert.equal(results.results[0].status, "correct");
    assert.deepEqual(results.results[0].answer, { valor: "a" });
    assert.equal("respuesta_correcta" in results.results[0], false);
  });

  test("permite contestar una pregunta saltada y actualiza el mismo registro", async () => {
    const { db, attempts, responses } = createQuizDatabase();
    const { server, url } = await startServer(db);
    servers.push(server);
    await postJson(`${quizUrl(url)}/start`, "7");
    await postJson(`${quizUrl(url)}/${attempts[0].id}/questions/501/skip`, "7");

    const answer = await postJson(
      `${quizUrl(url)}/${attempts[0].id}/questions/501/answer`,
      "7",
      { answer: { valor: "a" } },
    );

    assert.equal(answer.status, 200);
    assert.equal((await answer.json() as { status: string }).status, "correct");
    assert.equal(responses.size, 1);
    assert.equal(responses.get(`${attempts[0].id}:501`)?.respondida, true);
  });

  test("distingue cuestionario inexistente de cuestionario vacío sin crear intentos", async () => {
    const noQuiz = createQuizDatabase({ hasQuiz: false });
    const noQuizServer = await startServer(noQuiz.db);
    servers.push(noQuizServer.server);
    const noQuizResponse = await postJson(`${quizUrl(noQuizServer.url)}/start`, "7");

    assert.equal(noQuizResponse.status, 200);
    assert.deepEqual(await noQuizResponse.json(), {
      contentId: "34",
      evaluationId: null,
      attemptId: null,
      status: "no_quiz",
      questions: [],
    });
    assert.equal(noQuiz.attempts.length, 0);

    const empty = createQuizDatabase({ questions: [] });
    const emptyServer = await startServer(empty.db);
    servers.push(emptyServer.server);
    const emptyResponse = await postJson(`${quizUrl(emptyServer.url)}/start`, "7");

    assert.equal(emptyResponse.status, 200);
    assert.deepEqual(await emptyResponse.json(), {
      contentId: "34",
      evaluationId: "50",
      attemptId: null,
      status: "empty",
      questions: [],
    });
    assert.equal(empty.attempts.length, 0);
  });

  test("sirve cantidades variables de preguntas sin límite fijo", async () => {
    for (const count of [1, 5, 12]) {
      const { db } = createQuizDatabase({
        questions: Array.from({ length: count }, (_unused, index) => ({
          tiempo_aparicion: 12 + (index % 2),
        })),
      });
      const { server, url } = await startServer(db);
      servers.push(server);
      const response = await postJson(`${quizUrl(url)}/start`, "7");
      const body = await response.json() as {
        status: string;
        questions: Array<{ questionId: string; tiempoAparicion: number }>;
      };

      assert.equal(response.status, 200);
      assert.equal(body.status, "ready");
      assert.equal(body.questions.length, count);
      assert.deepEqual(
        body.questions.map((question) => question.tiempoAparicion),
        Array.from({ length: count }, (_unused, index) => 12 + (index % 2)),
      );
    }
  });

  test("serializa respuesta y salto concurrentes para conservar un estado válido", async () => {
    const { db, attempts, responses } = createQuizDatabase();
    const { server, url } = await startServer(db);
    servers.push(server);
    await postJson(`${quizUrl(url)}/start`, "7");

    const [answer, skip] = await Promise.all([
      postJson(
        `${quizUrl(url)}/${attempts[0].id}/questions/501/answer`,
        "7",
        { answer: { valor: "a" } },
      ),
      postJson(`${quizUrl(url)}/${attempts[0].id}/questions/501/skip`, "7"),
    ]);
    const result = responses.get(`${attempts[0].id}:501`);

    assert.equal(answer.status, 200);
    assert.ok(skip.status === 200 || skip.status === 409);
    assert.equal(responses.size, 1);
    assert.equal(result?.respondida, true);
    assert.equal(result?.es_correcta, true);
  });

  test("impide usar el intento de otro alumno y rechaza una matrícula ausente", async () => {
    const { db, attempts } = createQuizDatabase();
    const { server, url } = await startServer(db);
    servers.push(server);
    await postJson(`${quizUrl(url)}/start`, "7");

    const otherStudentAttempt = await postJson(
      `${quizUrl(url)}/${attempts[0].id}/questions/501/answer`,
      "8",
      { answer: { valor: "a" } },
    );
    assert.equal(otherStudentAttempt.status, 404);

    const unenrolled = createQuizDatabase({ enrolled: false });
    const other = await startServer(unenrolled.db);
    servers.push(other.server);
    const denied = await postJson(`${quizUrl(other.url)}/start`, "7");
    assert.equal(denied.status, 403);
  });
});

test("el itinerario conserva evaluaciones normales y excluye cuestionarios de vídeo", async () => {
  const calls: string[] = [];
  const db = {
    query: async (sql: string) => {
      calls.push(sql);
      if (sql.includes("FROM academy.usuarios")) return { rows: [{ account: 1 }], rowCount: 1 };
      if (sql.includes("AS completada")) return { rows: [{ completada: true }], rowCount: 1 };
      if (sql.includes("FROM academy.evaluaciones e")) {
        return {
          rows: [
            { id: "71", modulo_id: "60", contenido_id: "34", tipo: "intermedia", titulo: "Práctica", estado: "pendiente" },
            { id: "72", modulo_id: "60", contenido_id: "34", tipo: "final", titulo: "Examen", estado: "pendiente" },
          ],
          rowCount: 2,
        };
      }
      if (sql.includes("FROM academy.matriculas matricula")) {
        return {
          rows: [{
            curso_id: "12",
            curso_titulo: "Python",
            curso_descripcion: null,
            modulo_id: "60",
            modulo_titulo: "Lección",
            modulo_descripcion: null,
            modulo_orden: 1,
            contenido_id: "34",
            contenido_titulo: "Vídeo",
            contenido_tipo: "video",
            contenido_url: null,
            contenido_duracion: 120,
            contenido_orden: 1,
            estado: "pendiente",
            porcentaje: 0,
          }],
          rowCount: 1,
        };
      }
      throw new Error(`Consulta inesperada para itinerario: ${sql}`);
    },
  } as unknown as Pool;
  const { server, url } = await startServer(db, "courses");
  try {
    const response = await fetch(`${url}/api/courses/12/itinerary`, {
      headers: { Authorization: `Bearer ${createToken("7", JWT_SECRET)}` },
    });
    const body = await response.json() as {
      modulos: Array<{ evaluaciones: Array<{ tipo: string }> }>;
    };
    assert.equal(response.status, 200);
    assert.deepEqual(body.modulos[0].evaluaciones.map(({ tipo }) => tipo), ["intermedia", "final"]);
    assert.match(calls.find((sql) => sql.includes("FROM academy.evaluaciones e")) ?? "", /e\.tipo IN \('intermedia', 'final'\)/);
    assert.doesNotMatch(calls.find((sql) => sql.includes("FROM academy.evaluaciones e")) ?? "", /cuestionario_video/);
  } finally {
    await stopServer(server);
  }
});

test("el middleware global responde 400 genérico a JSON sintácticamente inválido", async () => {
  const app = express();
  app.use(express.json());
  app.post("/json", (_request, response) => response.json({ accepted: true }));
  app.use(apiErrorHandler);
  const server = createServer(app).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  try {
    const response = await fetch(`${BASE_URL}:${address.port}/json`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{\"answer\":",
    });

    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "El cuerpo JSON no es válido." });
  } finally {
    await stopServer(server);
  }
});
