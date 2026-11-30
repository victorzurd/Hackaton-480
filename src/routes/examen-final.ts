import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { emitirCertificado } from "../certificados/servicio";
import { evaluarExamenFinal, type RespuestaExamenFinal } from "../ia/itinerario/evaluar-final";
import { crearReelDesdeRespuesta } from "../reels/servicio";

export function createFinalAssessmentRouter(
  db: Pool,
  evaluateFinalAssessment: typeof evaluarExamenFinal = evaluarExamenFinal,
) {
  const router = Router({ mergeParams: true });
  const validId = (value: string) => /^\d{1,19}$/.test(value) && BigInt(value) <= 9_223_372_036_854_775_807n;

  router.post("/start", async (request: Request, response: Response) => {
    const courseId = request.params.courseId;
    if (!validId(courseId)) { response.status(400).json({ error: "El curso indicado no es válido." }); return; }
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      const enrollment = await client.query(
        `SELECT estado FROM academy.matriculas WHERE alumno_id = $1 AND curso_id = $2 AND estado IN ('activo', 'finalizado') FOR UPDATE`,
        [response.locals.alumnoId, courseId],
      );
      if (!enrollment.rowCount) { await client.query("ROLLBACK"); response.status(403).json({ error: "No estás inscrito en este curso." }); return; }
      const gate = await client.query<{ inicial: boolean; pendiente: boolean; superado: boolean; evaluacion_id: string | null; titulo: string | null }>(
        `SELECT EXISTS (
           SELECT 1 FROM academy.evaluaciones inicial JOIN academy.intentos_evaluacion i ON i.evaluacion_id = inicial.id AND i.alumno_id = $1 AND i.estado = 'completado'
           WHERE inicial.curso_id = $2 AND inicial.tipo = 'inicial'
         ) AS inicial,
         EXISTS (
           SELECT 1 FROM academy.itinerarios i JOIN academy.modulos m ON m.id = i.modulo_id
           JOIN academy.itinerario_contenidos ic ON ic.itinerario_id = i.id
           LEFT JOIN academy.progreso_contenido pc ON pc.alumno_id = i.alumno_id AND pc.contenido_id = ic.contenido_id
           WHERE i.alumno_id = $1 AND m.curso_id = $2 AND COALESCE(pc.estado, ic.estado) NOT IN ('completado', 'saltado')
         ) OR EXISTS (
           SELECT 1 FROM academy.evaluaciones e JOIN academy.contenidos c ON c.id = e.contenido_id
           JOIN academy.modulos m ON m.id = c.modulo_id AND m.curso_id = $2
           JOIN academy.itinerarios it ON it.modulo_id = m.id AND it.alumno_id = $1
           JOIN academy.itinerario_contenidos ic ON ic.itinerario_id = it.id AND ic.contenido_id = c.id
           WHERE e.tipo = 'intermedia' AND NOT EXISTS (
             SELECT 1 FROM academy.intentos_evaluacion terminado
             WHERE terminado.alumno_id = $1 AND terminado.evaluacion_id = e.id AND terminado.estado = 'completado'
           )
         ) AS pendiente,
         EXISTS (SELECT 1 FROM academy.matriculas WHERE alumno_id = $1 AND curso_id = $2 AND estado = 'finalizado') AS superado,
         final.id::text AS evaluacion_id, final.titulo
         FROM (SELECT 1) base LEFT JOIN academy.evaluaciones final ON final.curso_id = $2 AND final.tipo = 'final'`,
        [response.locals.alumnoId, courseId],
      );
      const status = gate.rows[0];
      if (!status.inicial) { await client.query("ROLLBACK"); response.status(409).json({ error: "Completa primero el examen inicial." }); return; }
      if (status.pendiente) { await client.query("ROLLBACK"); response.status(409).json({ error: "Completa todos los contenidos y tests del itinerario antes del examen final." }); return; }
      if (status.superado) { await client.query("ROLLBACK"); response.status(409).json({ error: "Ya has superado este curso.", yaSuperado: true }); return; }
      if (!status.evaluacion_id) { await client.query("ROLLBACK"); response.status(409).json({ error: "Este curso todavía no tiene examen final configurado." }); return; }
      const previous = await client.query<{ id: string; estado: string }>(
        `SELECT id::text, estado FROM academy.intentos_evaluacion WHERE alumno_id = $1 AND evaluacion_id = $2 ORDER BY numero_intento DESC LIMIT 1 FOR UPDATE`,
        [response.locals.alumnoId, status.evaluacion_id],
      );
      let intentoId = previous.rows[0]?.estado === "en_curso" ? previous.rows[0].id : null;
      if (!intentoId) {
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO academy.intentos_evaluacion (alumno_id, evaluacion_id, numero_intento)
           SELECT $1, $2, COALESCE(MAX(numero_intento), 0) + 1 FROM academy.intentos_evaluacion WHERE alumno_id = $1 AND evaluacion_id = $2 RETURNING id::text`,
          [response.locals.alumnoId, status.evaluacion_id],
        );
        intentoId = inserted.rows[0].id;
      }
      const questions = await client.query(
        `SELECT p.id::text, p.enunciado, p.concepto, p.configuracion->'estimulo' AS estimulo,
                m.titulo AS modulo_titulo, c.titulo AS contenido_titulo,
                COALESCE(r.transcripcion_oral, r.respuesta_texto) AS respuesta, r.respuesta_json->>'canal' AS canal
         FROM academy.evaluacion_preguntas ep JOIN academy.preguntas p ON p.id = ep.pregunta_id AND p.activa = TRUE
         JOIN academy.modulos m ON m.id = p.modulo_id LEFT JOIN academy.contenidos c ON c.id = p.contenido_id
         LEFT JOIN academy.respuestas r ON r.intento_id = $2 AND r.pregunta_id = p.id
         WHERE ep.evaluacion_id = $1 ORDER BY ep.orden`, [status.evaluacion_id, intentoId],
      );
      if (!questions.rowCount) { await client.query("ROLLBACK"); response.status(409).json({ error: "El examen final todavía no tiene preguntas." }); return; }
      await client.query("COMMIT");
      response.json({ intentoId, evaluacion: { id: status.evaluacion_id, titulo: status.titulo }, preguntas: questions.rows.map((q) => ({
        id: q.id, enunciado: q.enunciado, concepto: q.concepto, moduloTitulo: q.modulo_titulo,
        contenidoTitulo: q.contenido_titulo ?? q.modulo_titulo, estimulo: q.estimulo, respuesta: q.respuesta, canal: q.canal,
      })) });
    } catch (error) {
      await client.query("ROLLBACK"); console.error("Error al iniciar el examen final:", error);
      response.status(500).json({ error: "No se pudo iniciar el examen final." });
    } finally { client.release(); }
  });

  router.put("/answer", async (request: Request, response: Response) => {
    const { intentoId, preguntaId, respuesta, canal } = request.body as { intentoId?: unknown; preguntaId?: unknown; respuesta?: unknown; canal?: unknown };
    const courseId = request.params.courseId;
    if (!validId(courseId) || typeof intentoId !== "string" || !validId(intentoId) || typeof preguntaId !== "string" || !validId(preguntaId) || typeof respuesta !== "string" || respuesta.length > 4000 || (canal !== "texto" && canal !== "voz")) {
      response.status(400).json({ error: "La respuesta enviada no es válida." }); return;
    }
    try {
      const saved = await db.query(
        `INSERT INTO academy.respuestas (intento_id, pregunta_id, respuesta_texto, transcripcion_oral, respuesta_json, respondida)
         SELECT i.id, ep.pregunta_id, NULLIF(btrim($4), ''), CASE WHEN $5 = 'voz' THEN NULLIF(btrim($4), '') END, jsonb_build_object('canal', $5::text), TRUE
         FROM academy.intentos_evaluacion i JOIN academy.evaluaciones e ON e.id = i.evaluacion_id AND e.tipo = 'final' AND e.curso_id = $6
         JOIN academy.evaluacion_preguntas ep ON ep.evaluacion_id = e.id AND ep.pregunta_id = $3
         WHERE i.id = $1 AND i.alumno_id = $2 AND i.estado = 'en_curso'
         ON CONFLICT (intento_id, pregunta_id) DO UPDATE SET respuesta_texto = EXCLUDED.respuesta_texto,
           transcripcion_oral = EXCLUDED.transcripcion_oral, respuesta_json = EXCLUDED.respuesta_json,
           es_correcta = NULL, respondida = TRUE, fecha_respuesta = CURRENT_TIMESTAMP RETURNING id`,
        [intentoId, response.locals.alumnoId, preguntaId, respuesta, canal, courseId],
      );
      if (!saved.rowCount) { response.status(400).json({ error: "La pregunta no pertenece a este examen final activo." }); return; }
      response.json({ guardada: true });
    } catch (error) { console.error("Error al guardar respuesta del examen final:", error); response.status(500).json({ error: "No se pudo guardar la respuesta." }); }
  });

  router.post("/submit", async (request: Request, response: Response) => {
    const courseId = request.params.courseId;
    const intentoId = (request.body as { intentoId?: unknown }).intentoId;
    if (!validId(courseId) || typeof intentoId !== "string" || !validId(intentoId)) { response.status(400).json({ error: "El intento indicado no es válido." }); return; }
    try {
      const attempt = await db.query<{ evaluacion_id: string; estado: string; puntuacion: number | null }>(
        `SELECT i.evaluacion_id::text, i.estado, i.puntuacion FROM academy.intentos_evaluacion i JOIN academy.evaluaciones e ON e.id = i.evaluacion_id AND e.tipo = 'final' AND e.curso_id = $3 WHERE i.id = $1 AND i.alumno_id = $2`,
        [intentoId, response.locals.alumnoId, courseId],
      );
      if (!attempt.rowCount || attempt.rows[0].estado === "abandonado") { response.status(409).json({ error: "Este intento del examen final ya no está disponible." }); return; }
      if (attempt.rows[0].estado === "completado") {
        const missed = await db.query<{ explicacion: string | null; concepto: string | null }>(
          `SELECT p.explicacion, p.concepto FROM academy.respuestas r JOIN academy.preguntas p ON p.id = r.pregunta_id
           WHERE r.intento_id = $1 AND r.es_correcta = FALSE ORDER BY p.id`, [intentoId],
        );
        const score = Number(attempt.rows[0].puntuacion ?? 0);
        let certificado: { codigo: string } | null = null;
        if (score >= 70) {
          const client = await db.connect();
          try {
            await client.query("BEGIN");
            const issued = await emitirCertificado(client, response.locals.alumnoId, courseId);
            await client.query("COMMIT");
            certificado = issued ? { codigo: issued.codigo_verificacion } : null;
          } catch (error) {
            await client.query("ROLLBACK");
            throw error;
          } finally {
            client.release();
          }
        }
        response.json({ completado: true, aprobado: score >= 70, puntuacion: score, minimo: 70,
          certificado,
          temasAReforzar: missed.rows.map((row) => `${row.concepto ?? "Concepto"}: ${row.explicacion ?? "Conviene repasarlo."}`), resultados: [] });
        return;
      }
      const rows = await db.query<RespuestaExamenFinal & { respuesta_id: string }>(
        `SELECT p.id::text AS "preguntaId", COALESCE(c.titulo, m.titulo) AS "contenidoTitulo", p.enunciado AS pregunta,
                p.concepto, p.respuesta_correcta::text AS "respuestaEsperada", p.explicacion,
                COALESCE(r.transcripcion_oral, r.respuesta_texto, '') AS "respuestaAlumno", r.id::text AS respuesta_id
         FROM academy.evaluacion_preguntas ep JOIN academy.preguntas p ON p.id = ep.pregunta_id
         JOIN academy.modulos m ON m.id = p.modulo_id LEFT JOIN academy.contenidos c ON c.id = p.contenido_id
         LEFT JOIN academy.respuestas r ON r.intento_id = $2 AND r.pregunta_id = p.id AND r.respondida = TRUE
         WHERE ep.evaluacion_id = $1 ORDER BY ep.orden`, [attempt.rows[0].evaluacion_id, intentoId],
      );
      if (!rows.rowCount || rows.rows.some((row) => !row.respuesta_id)) { response.status(400).json({ error: "Responde todas las preguntas antes de terminar." }); return; }
      const decisions = await evaluateFinalAssessment(rows.rows);
      const byQuestion = new Map(decisions.map((item) => [item.preguntaId, item]));
      const score = Math.round(100 * decisions.filter((item) => item.correcta).length / decisions.length);
      const aprobado = score >= 70;
      const client = await db.connect();
      let certificado: { codigo: string } | null = null;
      try {
        await client.query("BEGIN");
        const locked = await client.query<{ estado: string }>(`SELECT estado FROM academy.intentos_evaluacion WHERE id = $1 AND alumno_id = $2 FOR UPDATE`, [intentoId, response.locals.alumnoId]);
        if (!locked.rowCount || locked.rows[0].estado !== "en_curso") { await client.query("ROLLBACK"); response.status(409).json({ error: "Este intento del examen final ya no está disponible." }); return; }
        if (aprobado) {
          const enrollment = await client.query(
            `UPDATE academy.matriculas SET estado = 'finalizado'
             WHERE alumno_id = $1 AND curso_id = $2 AND estado = 'activo'
             RETURNING alumno_id`,
            [response.locals.alumnoId, courseId],
          );
          if (!enrollment.rowCount) {
            await client.query("ROLLBACK");
            response.status(409).json({ error: "La matrícula ya no está activa; no se ha emitido ningún certificado." });
            return;
          }
        }
        await client.query(`UPDATE academy.respuestas r SET es_correcta = decision.correcta FROM jsonb_to_recordset($2::jsonb) AS decision(pregunta_id bigint, correcta boolean) WHERE r.intento_id = $1 AND r.pregunta_id = decision.pregunta_id`, [intentoId, JSON.stringify(decisions.map((d) => ({ pregunta_id: d.preguntaId, correcta: d.correcta })))]);
        await client.query(`UPDATE academy.intentos_evaluacion SET estado = 'completado', puntuacion = $2, fecha_fin = CURRENT_TIMESTAMP WHERE id = $1`, [intentoId, score]);
        if (aprobado) {
          const issued = await emitirCertificado(client, response.locals.alumnoId, courseId);
          if (!issued) throw new Error("No se pudo emitir el certificado para la matrícula finalizada.");
          certificado = { codigo: issued.codigo_verificacion };
        }
        await client.query("COMMIT");
      } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
      for (const row of rows.rows) if (!byQuestion.get(row.preguntaId)!.correcta) {
        try { await crearReelDesdeRespuesta(db, response.locals.alumnoId, row.respuesta_id); }
        catch (error) { console.error("No se pudo preparar un reel del examen final:", error); }
      }
      response.json({ completado: true, aprobado, puntuacion: score, minimo: 70, certificado,
        temasAReforzar: decisions.filter((d) => !d.correcta).map((d) => {
          const question = rows.rows.find((row) => row.preguntaId === d.preguntaId);
          return `${question?.concepto ?? question?.contenidoTitulo ?? "Concepto"}: ${d.feedback}`;
        }),
        resultados: decisions.map((d) => ({ preguntaId: d.preguntaId, correcta: d.correcta, feedback: d.correcta ? null : d.feedback })) });
    } catch (error) { console.error("Error al evaluar el examen final:", error); response.status(500).json({ error: "No se pudo finalizar el examen final." }); }
  });
  return router;
}
