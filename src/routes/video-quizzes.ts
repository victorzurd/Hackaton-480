import { Router, type Request, type Response } from "express";
import type { Pool, PoolClient } from "pg";
import { InvalidVideoQuizAnswerError, InvalidVideoQuizQuestionError, gradeVideoAnswer, publicVideoQuestionConfiguration, type VideoQuizOption } from "../quiz/video-quiz";
import { requerirAlumno } from "../security/sesion-alumno";

type VideoQuizDependencies = {
  db: Pool;
  jwtSecret: string;
};

type QuizContext = {
  evaluationId: string | null;
  moduleId: string;
  contentId: string;
  courseId: string;
};

type QuizQuestionRow = {
  question_id: string;
  enunciado: string;
  tipo_interaccion: string | null;
  configuracion: unknown;
  respuesta_correcta?: unknown;
  explicacion: string | null;
  concepto: string | null;
  tiempo_aparicion: number | null;
  tiempo_video: number | null;
  opciones: VideoQuizOption[] | null;
  respondida: boolean | null;
  es_correcta: boolean | null;
  respuesta_json: unknown;
  respuesta_texto: string | null;
  transcripcion_oral: string | null;
};

type VideoQuizStatus = "pending" | "correct" | "incorrect" | "skipped";

const MAX_BIGINT = 9_223_372_036_854_775_807n;

function isValidDatabaseId(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{1,19}$/.test(value)) return false;
  const parsed = BigInt(value);
  return parsed > 0n && parsed <= MAX_BIGINT;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function authenticatedStudentId(response: Response): string | null {
  const value: unknown = response.locals.alumnoId;
  return isValidDatabaseId(value) ? value : null;
}

function sendInvalidIds(response: Response): void {
  response.status(400).json({ error: "El curso o el contenido indicados no son válidos." });
}

async function findQuizContext(
  db: Pool,
  studentId: string,
  courseId: string,
  contentId: string,
): Promise<{ context?: QuizContext; status?: 403 | 404 }> {
  const enrollment = await db.query(
    `SELECT 1
     FROM academy.matriculas
     WHERE alumno_id = $1 AND curso_id = $2 AND estado IN ('activo', 'finalizado')
     LIMIT 1`,
    [studentId, courseId],
  );
  if (!enrollment.rowCount) return { status: 403 };

  const evaluation = await db.query<QuizContext>(
    `SELECT evaluacion.id::text AS "evaluationId",
            evaluacion.modulo_id::text AS "moduleId",
            contenido.id::text AS "contentId",
            modulo.curso_id::text AS "courseId"
     FROM academy.contenidos contenido
     JOIN academy.modulos modulo
       ON modulo.id = contenido.modulo_id AND modulo.curso_id = $1
     LEFT JOIN academy.evaluaciones evaluacion
       ON evaluacion.modulo_id = modulo.id
      AND evaluacion.contenido_id = contenido.id
      AND evaluacion.tipo = 'cuestionario_video'
     WHERE contenido.id = $2 AND contenido.tipo = 'video'
     LIMIT 1`,
    [courseId, contentId],
  );
  if (!evaluation.rows[0]) return { status: 404 };
  return { context: evaluation.rows[0] };
}

function questionStatus(row: QuizQuestionRow): VideoQuizStatus {
  if (row.respondida === null) {
    if (row.es_correcta !== null || row.respuesta_json !== null ||
        row.respuesta_texto !== null || row.transcripcion_oral !== null) {
      throw new InvalidVideoQuizQuestionError("El estado guardado de la pregunta no es coherente.");
    }
    return "pending";
  }
  if (row.respondida === false) {
    if (row.es_correcta !== null || row.respuesta_json !== null ||
        row.respuesta_texto !== null || row.transcripcion_oral !== null) {
      throw new InvalidVideoQuizQuestionError("El estado guardado del salto no es coherente.");
    }
    return "skipped";
  }
  if (row.es_correcta === true && row.respuesta_json !== null &&
      row.respuesta_texto === null && row.transcripcion_oral === null) return "correct";
  if (row.es_correcta === false && row.respuesta_json !== null &&
      row.respuesta_texto === null && row.transcripcion_oral === null) return "incorrect";
  throw new InvalidVideoQuizQuestionError("El resultado guardado de la pregunta no es coherente.");
}

function publicQuestion(row: QuizQuestionRow) {
  const interaction = row.tipo_interaccion;
  if (!interaction) throw new InvalidVideoQuizQuestionError("La pregunta no tiene tipo de interacción.");
  if (!Number.isInteger(row.tiempo_aparicion) || row.tiempo_aparicion! < 0 ||
      !Number.isInteger(row.tiempo_video) || row.tiempo_video! < 0) {
    throw new InvalidVideoQuizQuestionError("La pregunta no tiene timestamps válidos.");
  }
  if (!row.concepto?.trim() || !row.explicacion?.trim()) {
    throw new InvalidVideoQuizQuestionError("La pregunta necesita concepto y explicación.");
  }

  const options = row.opciones ?? [];
  const configuration = publicVideoQuestionConfiguration(interaction, row.configuracion, options);
  const status = questionStatus(row);
  return {
    questionId: row.question_id,
    enunciado: row.enunciado,
    tipoInteraccion: interaction,
    tiempoAparicion: row.tiempo_aparicion,
    tiempoVideo: row.tiempo_video,
    concepto: row.concepto,
    configuracion: configuration,
    opciones: options,
    status,
    answer: status === "pending" || status === "skipped" ? null : row.respuesta_json,
    ...(status === "correct" || status === "incorrect" ? { explicacion: row.explicacion } : {}),
  };
}

async function loadQuestions(
  client: PoolClient,
  context: QuizContext,
  attemptId: string | null,
): Promise<QuizQuestionRow[]> {
  const result = await client.query<QuizQuestionRow>(
    `SELECT pregunta.id::text AS question_id,
            pregunta.enunciado,
            pregunta.tipo_interaccion,
            pregunta.configuracion,
            pregunta.explicacion,
            pregunta.concepto,
            pregunta.tiempo_aparicion,
            pregunta.tiempo_video,
            COALESCE(opciones.opciones, '[]'::json) AS opciones,
            respuesta.respondida,
            respuesta.es_correcta,
            respuesta.respuesta_json,
            respuesta.respuesta_texto,
            respuesta.transcripcion_oral
     FROM academy.evaluacion_preguntas vinculacion
     JOIN academy.preguntas pregunta
       ON pregunta.id = vinculacion.pregunta_id
      AND pregunta.modulo_id = $2
      AND pregunta.contenido_id = $3
      AND pregunta.activa = TRUE
     LEFT JOIN academy.respuestas respuesta
       ON respuesta.intento_id = $4 AND respuesta.pregunta_id = pregunta.id
     LEFT JOIN LATERAL (
       SELECT json_agg(
         json_build_object('value', opcion.valor, 'text', opcion.texto)
         ORDER BY opcion.orden
       ) AS opciones
       FROM academy.opciones_pregunta opcion
       WHERE opcion.pregunta_id = pregunta.id
     ) opciones ON TRUE
     WHERE vinculacion.evaluacion_id = $1
     ORDER BY vinculacion.orden, pregunta.id`,
    [context.evaluationId, context.moduleId, context.contentId, attemptId],
  );
  return result.rows;
}

async function findQuestionForAttempt(
  client: PoolClient,
  context: QuizContext,
  studentId: string,
  attemptId: string,
  questionId: string,
): Promise<QuizQuestionRow | undefined> {
  const lockedAttempt = await client.query<{ id: string }>(
    `SELECT intento.id::text AS id
     FROM academy.intentos_evaluacion intento
     JOIN academy.evaluaciones evaluacion
       ON evaluacion.id = intento.evaluacion_id
      AND evaluacion.id = $3
      AND evaluacion.tipo = 'cuestionario_video'
     JOIN academy.modulos modulo
       ON modulo.id = evaluacion.modulo_id AND modulo.curso_id = $4
     JOIN academy.matriculas matricula
       ON matricula.alumno_id = intento.alumno_id
      AND matricula.curso_id = modulo.curso_id
      AND matricula.estado IN ('activo', 'finalizado')
     WHERE intento.id = $1
       AND intento.alumno_id = $2
       AND intento.estado = 'en_curso'
       AND evaluacion.contenido_id = $5
     FOR UPDATE OF intento`,
    [attemptId, studentId, context.evaluationId, context.courseId, context.contentId],
  );
  if (!lockedAttempt.rows[0]) return undefined;

  const result = await client.query<QuizQuestionRow>(
    `SELECT pregunta.id::text AS question_id,
            pregunta.enunciado,
            pregunta.tipo_interaccion,
            pregunta.configuracion,
            pregunta.respuesta_correcta,
            pregunta.explicacion,
            pregunta.concepto,
            pregunta.tiempo_aparicion,
            pregunta.tiempo_video,
            COALESCE(opciones.opciones, '[]'::json) AS opciones,
            respuesta.respondida,
            respuesta.es_correcta,
            respuesta.respuesta_json,
            respuesta.respuesta_texto,
            respuesta.transcripcion_oral
     FROM academy.evaluaciones evaluacion
     JOIN academy.evaluacion_preguntas vinculacion
       ON vinculacion.evaluacion_id = evaluacion.id
      AND vinculacion.pregunta_id = $2
     JOIN academy.preguntas pregunta
       ON pregunta.id = vinculacion.pregunta_id
      AND pregunta.modulo_id = evaluacion.modulo_id
      AND pregunta.contenido_id = evaluacion.contenido_id
      AND pregunta.activa = TRUE
     LEFT JOIN academy.respuestas respuesta
       ON respuesta.intento_id = $1 AND respuesta.pregunta_id = pregunta.id
     LEFT JOIN LATERAL (
       SELECT json_agg(
         json_build_object('value', opcion.valor, 'text', opcion.texto)
         ORDER BY opcion.orden
       ) AS opciones
       FROM academy.opciones_pregunta opcion
       WHERE opcion.pregunta_id = pregunta.id
     ) opciones ON TRUE
     WHERE evaluacion.id = $3
       AND evaluacion.tipo = 'cuestionario_video'
       AND evaluacion.contenido_id = $4
       AND evaluacion.modulo_id = $5`,
    [attemptId, questionId, context.evaluationId, context.contentId, context.moduleId],
  );
  return result.rows[0];
}

function validatePath(request: Request, response: Response): {
  studentId: string;
  courseId: string;
  contentId: string;
} | null {
  const studentId = authenticatedStudentId(response);
  const { courseId, contentId } = request.params;
  if (!studentId) {
    response.status(401).json({ error: "La sesión no es válida o ha caducado." });
    return null;
  }
  if (!isValidDatabaseId(courseId) || !isValidDatabaseId(contentId)) {
    sendInvalidIds(response);
    return null;
  }
  return { studentId, courseId, contentId };
}

function reportQuizError(response: Response, error: unknown, action: string): void {
  console.error(`Cuestionarios de vídeo: ${action}.`, error);
  response.status(500).json({ error: "No se pudo procesar el cuestionario de vídeo." });
}

export function createVideoQuizzesRouter({ db, jwtSecret }: VideoQuizDependencies) {
  const router = Router({ mergeParams: true });
  router.use(requerirAlumno(db, jwtSecret));

  router.post("/start", async (request: Request, response: Response) => {
    const path = validatePath(request, response);
    if (!path) return;

    try {
      const { studentId, courseId, contentId } = path;
      const { context, status } = await findQuizContext(db, studentId, courseId, contentId);
      if (!context) {
        response.status(status ?? 404).json({
          error: status === 403 ? "No estás inscrito en este curso." : "No se encontró el cuestionario de vídeo.",
        });
        return;
      }
      if (!context.evaluationId) {
        response.json({
          contentId,
          evaluationId: null,
          attemptId: null,
          status: "no_quiz",
          questions: [],
        });
        return;
      }

      const client = await db.connect();
      try {
        await client.query("BEGIN");
        const lockedStudent = await client.query(
          `SELECT id
           FROM academy.usuarios
           WHERE id = $1 AND activo = TRUE AND rol = 'alumno'
           FOR UPDATE`,
          [studentId],
        );
        if (!lockedStudent.rowCount) {
          await client.query("ROLLBACK");
          response.status(401).json({ error: "La cuenta ya no está disponible." });
          return;
        }
        const lockedEnrollment = await client.query(
          `SELECT 1
           FROM academy.matriculas
           WHERE alumno_id = $1 AND curso_id = $2 AND estado IN ('activo', 'finalizado')
           FOR UPDATE`,
          [studentId, courseId],
        );
        if (!lockedEnrollment.rowCount) {
          await client.query("ROLLBACK");
          response.status(403).json({ error: "No estás inscrito en este curso." });
          return;
        }

        const existing = await client.query<{ id: string; estado: string }>(
          `SELECT id::text, estado
           FROM academy.intentos_evaluacion
           WHERE alumno_id = $1 AND evaluacion_id = $2
           ORDER BY numero_intento DESC
           LIMIT 1
           FOR UPDATE`,
          [studentId, context.evaluationId],
        );
        let attemptId: string | null = null;
        let rows: QuizQuestionRow[];
        if (existing.rows[0]) {
          if (existing.rows[0].estado !== "en_curso") {
            await client.query("ROLLBACK");
            response.status(409).json({ error: "El intento del cuestionario ya no está disponible." });
            return;
          }
          attemptId = existing.rows[0].id;
          rows = await loadQuestions(client, context, attemptId);
        } else {
          rows = await loadQuestions(client, context, null);
        }
        if (!rows.length) {
          await client.query("ROLLBACK");
          response.json({
            contentId,
            evaluationId: context.evaluationId,
            attemptId: null,
            status: "empty",
            questions: [],
          });
          return;
        }
        const questions = rows.map(publicQuestion);
        if (!attemptId) {
          const created = await client.query<{ id: string }>(
            `INSERT INTO academy.intentos_evaluacion (alumno_id, evaluacion_id, numero_intento)
             VALUES ($1, $2, 1)
             RETURNING id::text`,
            [studentId, context.evaluationId],
          );
          attemptId = created.rows[0].id;
        }
        await client.query("COMMIT");
        response.json({
          contentId,
          evaluationId: context.evaluationId,
          attemptId,
          status: "ready",
          questions,
        });
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    } catch (error) {
      reportQuizError(response, error, "no se pudo iniciar el intento");
    }
  });

  router.post("/:attemptId/questions/:questionId/answer", async (request: Request, response: Response) => {
    const path = validatePath(request, response);
    if (!path) return;
    const { attemptId, questionId } = request.params;
    if (!isValidDatabaseId(attemptId) || !isValidDatabaseId(questionId)) {
      response.status(400).json({ error: "El intento o la pregunta indicados no son válidos." });
      return;
    }
    const body: unknown = request.body;
    if (!isRecord(body) || !Object.hasOwn(body, "answer")) {
      response.status(400).json({ error: "La respuesta enviada no es válida." });
      return;
    }

    try {
      const { studentId, courseId, contentId } = path;
      const { context, status } = await findQuizContext(db, studentId, courseId, contentId);
      if (!context || !context.evaluationId) {
        response.status(status ?? 404).json({
          error: status === 403 ? "No estás inscrito en este curso." : "No se encontró el cuestionario de vídeo.",
        });
        return;
      }
      const client = await db.connect();
      try {
        await client.query("BEGIN");
        const question = await findQuestionForAttempt(
          client,
          context,
          studentId,
          attemptId,
          questionId,
        );
        if (!question) {
          await client.query("ROLLBACK");
          response.status(404).json({ error: "No se encontró la pregunta en el intento indicado." });
          return;
        }
        const questionDetails = publicQuestion(question);
        const interaction = question.tipo_interaccion;
        if (!interaction) throw new InvalidVideoQuizQuestionError("La pregunta no tiene tipo de interacción.");
        const options = question.opciones ?? [];
        const grade = gradeVideoAnswer(
          interaction,
          question.configuracion,
          question.respuesta_correcta,
          options,
          body.answer,
        );
        await client.query(
          `INSERT INTO academy.respuestas
             (intento_id, pregunta_id, respuesta_json, es_correcta, respondida)
           VALUES ($1, $2, $3::jsonb, $4, TRUE)
           ON CONFLICT (intento_id, pregunta_id)
           DO UPDATE SET respuesta_texto = NULL,
                         respuesta_json = EXCLUDED.respuesta_json,
                         transcripcion_oral = NULL,
                         es_correcta = EXCLUDED.es_correcta,
                         respondida = TRUE,
                         fecha_respuesta = CURRENT_TIMESTAMP`,
          [attemptId, questionId, JSON.stringify(grade.answer), grade.correct],
        );
        await client.query("COMMIT");
        response.json({
          questionId,
          status: grade.correct ? "correct" : "incorrect",
          explicacion: question.explicacion,
          tiempoVideo: questionDetails.tiempoVideo,
        });
      } catch (error) {
        await client.query("ROLLBACK");
        if (error instanceof InvalidVideoQuizAnswerError) {
          response.status(400).json({ error: error.message });
          return;
        }
        if (error instanceof InvalidVideoQuizQuestionError) {
          console.error("Cuestionarios de vídeo: pregunta mal configurada.", error.message);
          response.status(500).json({ error: "La pregunta no está configurada correctamente." });
          return;
        }
        throw error;
      } finally {
        client.release();
      }
    } catch (error) {
      reportQuizError(response, error, "no se pudo guardar la respuesta");
    }
  });

  router.post("/:attemptId/questions/:questionId/skip", async (request: Request, response: Response) => {
    const path = validatePath(request, response);
    if (!path) return;
    const { attemptId, questionId } = request.params;
    if (!isValidDatabaseId(attemptId) || !isValidDatabaseId(questionId)) {
      response.status(400).json({ error: "El intento o la pregunta indicados no son válidos." });
      return;
    }

    try {
      const { studentId, courseId, contentId } = path;
      const { context, status } = await findQuizContext(db, studentId, courseId, contentId);
      if (!context || !context.evaluationId) {
        response.status(status ?? 404).json({
          error: status === 403 ? "No estás inscrito en este curso." : "No se encontró el cuestionario de vídeo.",
        });
        return;
      }
      const client = await db.connect();
      try {
        await client.query("BEGIN");
        const question = await findQuestionForAttempt(
          client,
          context,
          studentId,
          attemptId,
          questionId,
        );
        if (!question) {
          await client.query("ROLLBACK");
          response.status(404).json({ error: "No se encontró la pregunta en el intento indicado." });
          return;
        }
        const questionDetails = publicQuestion(question);
        const currentStatus = questionStatus(question);
        if (currentStatus === "correct" || currentStatus === "incorrect") {
          await client.query("ROLLBACK");
          response.status(409).json({ error: "La pregunta ya tiene una respuesta guardada." });
          return;
        }
        if (currentStatus === "pending") {
          await client.query(
            `INSERT INTO academy.respuestas
               (intento_id, pregunta_id, respuesta_texto, respuesta_json, transcripcion_oral, es_correcta, respondida)
             VALUES ($1, $2, NULL, NULL, NULL, NULL, FALSE)
             ON CONFLICT (intento_id, pregunta_id)
             DO UPDATE SET respuesta_texto = NULL,
                           respuesta_json = NULL,
                           transcripcion_oral = NULL,
                           es_correcta = NULL,
                           respondida = FALSE,
                           fecha_respuesta = CURRENT_TIMESTAMP`,
            [attemptId, questionId],
          );
        }
        await client.query("COMMIT");
        response.json({
          questionId,
          status: "skipped",
          tiempoVideo: questionDetails.tiempoVideo,
        });
      } catch (error) {
        await client.query("ROLLBACK");
        if (error instanceof InvalidVideoQuizQuestionError) {
          console.error("Cuestionarios de vídeo: pregunta mal configurada.", error.message);
          response.status(500).json({ error: "La pregunta no está configurada correctamente." });
          return;
        }
        throw error;
      } finally {
        client.release();
      }
    } catch (error) {
      reportQuizError(response, error, "no se pudo guardar el salto");
    }
  });

  router.get("/results", async (request: Request, response: Response) => {
    const path = validatePath(request, response);
    if (!path) return;

    try {
      const { studentId, courseId, contentId } = path;
      const { context, status } = await findQuizContext(db, studentId, courseId, contentId);
      if (!context || !context.evaluationId) {
        response.status(status ?? 404).json({
          error: status === 403 ? "No estás inscrito en este curso." : "No se encontró el cuestionario de vídeo.",
        });
        return;
      }
      const attempt = await db.query<{ id: string }>(
        `SELECT id::text
         FROM academy.intentos_evaluacion
         WHERE alumno_id = $1 AND evaluacion_id = $2
         ORDER BY numero_intento DESC
         LIMIT 1`,
        [studentId, context.evaluationId],
      );
      if (!attempt.rows[0]) {
        response.json({ contentId, evaluationId: context.evaluationId, results: [] });
        return;
      }
      const saved = await db.query<QuizQuestionRow>(
        `SELECT pregunta.id::text AS question_id,
                pregunta.enunciado,
                pregunta.tipo_interaccion,
                pregunta.configuracion,
                pregunta.explicacion,
                pregunta.concepto,
                pregunta.tiempo_aparicion,
                pregunta.tiempo_video,
                '[]'::json AS opciones,
                respuesta.respondida,
                respuesta.es_correcta,
                respuesta.respuesta_json,
                respuesta.respuesta_texto,
                respuesta.transcripcion_oral
         FROM academy.evaluacion_preguntas vinculacion
         JOIN academy.preguntas pregunta
           ON pregunta.id = vinculacion.pregunta_id
          AND pregunta.modulo_id = $2
          AND pregunta.contenido_id = $3
         JOIN academy.respuestas respuesta
           ON respuesta.pregunta_id = pregunta.id AND respuesta.intento_id = $4
         WHERE vinculacion.evaluacion_id = $1
         ORDER BY vinculacion.orden, pregunta.id`,
        [context.evaluationId, context.moduleId, contentId, attempt.rows[0].id],
      );
      const results = saved.rows.map((row) => {
        const state = questionStatus(row);
        if (state === "pending") {
          throw new InvalidVideoQuizQuestionError("Una respuesta guardada no puede estar pendiente.");
        }
        if (!row.concepto?.trim() || !Number.isInteger(row.tiempo_aparicion) ||
            !Number.isInteger(row.tiempo_video) || row.tiempo_aparicion! < 0 || row.tiempo_video! < 0) {
          throw new InvalidVideoQuizQuestionError("El resultado guardado no tiene metadatos completos.");
        }
        return {
          contentId,
          evaluationId: context.evaluationId,
          questionId: row.question_id,
          status: state,
          concept: row.concepto,
          tiempoAparicion: row.tiempo_aparicion,
          tiempoVideo: row.tiempo_video,
          answer: state === "skipped" ? null : row.respuesta_json,
        };
      });
      response.json({ contentId, evaluationId: context.evaluationId, results });
    } catch (error) {
      if (error instanceof InvalidVideoQuizQuestionError) {
        console.error("Cuestionarios de vídeo: resultados guardados incoherentes.", error.message);
        response.status(500).json({ error: "Los resultados del cuestionario no están disponibles." });
        return;
      }
      reportQuizError(response, error, "no se pudieron consultar los resultados");
    }
  });

  return router;
}
