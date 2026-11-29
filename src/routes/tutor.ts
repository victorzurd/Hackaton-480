/**
 * API del Tutor IA.
 *
 * - POST /api/tutor/sesiones                 Abre una sesión en un módulo del curso.
 * - GET  /api/tutor/sesiones/:id/mensajes    Historial de la sesión.
 * - POST /api/tutor/sesiones/:id/mensajes    Envía una pregunta (y la pantalla en la que está) y devuelve la respuesta.
 *   Con `streaming: true` responde en NDJSON según escribe Gemini: una línea `{ trozo }` por
 *   frase (ya filtrada) y al final `{ fin: true, pregunta, respuesta, rechazada? }` o `{ error }`.
 * - POST /api/tutor/sesiones/:id/cerrar      Cierra la sesión.
 *
 * El texto ya llega transcrito si el alumno habla (ver src/routes/voz.ts).
 * Se guarda filtrado: en la BD nunca queda un email, teléfono o DNI escrito al tutor.
 */
import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import type { MensajeGemini } from "../ia/gemini";
import type { OpcionesCliente } from "../ia/gemini/cliente";
import { protegerTexto, type DatosAlumno } from "../ia/proteccion";
import { leerPantalla } from "../ia/rag";
import { MAX_HISTORIAL, responderTutor, type ModoTutor } from "../ia/tutor";
import { requerirAlumno } from "../security/sesion-alumno";

type TutorDependencies = {
  db: Pool;
  jwtSecret: string;
  opcionesIA?: OpcionesCliente; // para los tests: simular Gemini
};

export const MAX_CARACTERES_MENSAJE = 1000;
// Límite por alumno para contener el coste de Gemini.
export const MAX_MENSAJES_POR_MINUTO = 10;

const MAX_BIGINT = 9_223_372_036_854_775_807n;

function idValido(valor: unknown): valor is string {
  return typeof valor === "string" && /^\d{1,19}$/.test(valor) && BigInt(valor) > 0n && BigInt(valor) <= MAX_BIGINT;
}

// Ventana deslizante en memoria: suficiente para un único servidor.
function crearLimitador(maximo: number, ventanaMs = 60_000) {
  const envios = new Map<string, number[]>();
  return (clave: string): boolean => {
    const ahora = Date.now();
    const recientes = (envios.get(clave) ?? []).filter((momento) => ahora - momento < ventanaMs);
    if (recientes.length >= maximo) {
      envios.set(clave, recientes);
      return false;
    }
    recientes.push(ahora);
    envios.set(clave, recientes);
    return true;
  };
}

// Solo el código del error de PostgreSQL: el mensaje puede incluir valores de la consulta.
function codigoError(error: unknown): string {
  const codigo = (error as { code?: unknown } | null)?.code;
  return typeof codigo === "string" ? `(código ${codigo})` : "";
}

type SesionActiva = { modulo_id: string; curso_id: string; estado: string; modulo: string };
// actual: es el vídeo del módulo de la sesión.
type VideoCurso = { contenidoId: string; titulo: string; modulo: string; actual: boolean };
const MAX_VIDEOS = 200;

export function createTutorRouter({ db, jwtSecret, opcionesIA = {} }: TutorDependencies) {
  const router = Router();
  const puedeEnviar = crearLimitador(MAX_MENSAJES_POR_MINUTO);

  router.use(requerirAlumno(db, jwtSecret));

  // Sesión del alumno, con su módulo y curso. Solo si sigue matriculado.
  async function buscarSesion(sesionId: string, alumnoId: string): Promise<SesionActiva | undefined> {
    const { rows } = await db.query<SesionActiva>(
      `SELECT s.modulo_id::text, m.curso_id::text, s.estado, m.titulo AS modulo
       FROM academy.sesiones_tutoria s
       JOIN academy.modulos m ON m.id = s.modulo_id
       JOIN academy.matriculas ma
         ON ma.curso_id = m.curso_id AND ma.alumno_id = s.alumno_id AND ma.estado <> 'cancelado'
       WHERE s.id = $1 AND s.alumno_id = $2`,
      [sesionId, alumnoId],
    );
    return rows[0];
  }

  // Vídeos del curso, para que la pantalla convierta «minuto 37:00» en un enlace al vídeo.
  async function videosDelCurso(cursoId: string, moduloId: string): Promise<VideoCurso[]> {
    const { rows } = await db.query<VideoCurso>(
      `SELECT c.id::text AS "contenidoId", c.titulo, m.titulo AS modulo, (c.modulo_id = $2::bigint) AS actual
       FROM academy.contenidos c
       JOIN academy.modulos m ON m.id = c.modulo_id
       WHERE m.curso_id = $1 AND c.tipo = 'video' AND c.disponible
       ORDER BY m.orden, c.orden
       LIMIT ${MAX_VIDEOS}`,
      [cursoId, moduloId],
    );
    return rows;
  }

  // Todo es opcional, para poder abrir el tutor desde cualquier pantalla:
  // - contenidoId (lección) o moduloId: ese módulo.
  // - Solo cursoId: el módulo por el que va el alumno (el primero con contenidos pendientes,
  //   según el orden de su itinerario).
  // - Nada: lo mismo, en su matrícula más reciente.
  router.post("/sesiones", async (request: Request, response: Response) => {
    const { cursoId, moduloId, contenidoId } = (request.body ?? {}) as Record<string, unknown>;
    const opcional = (valor: unknown) => valor === undefined || valor === null || idValido(valor);
    if (!opcional(cursoId) || !opcional(moduloId) || !opcional(contenidoId)) {
      response.status(400).json({ error: "El curso o la lección indicados no son válidos." });
      return;
    }

    try {
      const { rows } = await db.query<{ id: string; modulo: string; curso_id: string; modulo_id: string }>(
        `WITH curso AS (
           SELECT ma.curso_id
           FROM academy.matriculas ma
           WHERE ma.alumno_id = $1 AND ma.estado <> 'cancelado'
             AND ($2::bigint IS NULL OR ma.curso_id = $2::bigint)
           ORDER BY ma.fecha_matricula DESC
           LIMIT 1
         ), modulo AS (
           SELECT m.id, m.titulo, m.curso_id
           FROM academy.modulos m
           JOIN curso ON curso.curso_id = m.curso_id
           LEFT JOIN academy.itinerarios i ON i.modulo_id = m.id AND i.alumno_id = $1
           WHERE ($3::bigint IS NULL OR m.id = $3::bigint)
             AND ($4::bigint IS NULL OR m.id = (SELECT c.modulo_id FROM academy.contenidos c WHERE c.id = $4::bigint))
           ORDER BY
             EXISTS (
               SELECT 1
               FROM academy.contenidos c
               LEFT JOIN academy.progreso_contenido pc ON pc.contenido_id = c.id AND pc.alumno_id = $1
               WHERE c.modulo_id = m.id AND c.disponible
                 AND COALESCE(pc.estado, 'pendiente') NOT IN ('completado', 'saltado')
             ) DESC,
             COALESCE(i.orden_personalizado, m.orden), m.orden
           LIMIT 1
         ), nueva AS (
           INSERT INTO academy.sesiones_tutoria (alumno_id, modulo_id)
           SELECT $1, id FROM modulo
           RETURNING id, modulo_id
         )
         SELECT nueva.id::text, modulo.titulo AS modulo, modulo.curso_id::text, modulo.id::text AS modulo_id
         FROM nueva JOIN modulo ON modulo.id = nueva.modulo_id`,
        [response.locals.alumnoId, cursoId ?? null, moduloId ?? null, contenidoId ?? null],
      );
      if (!rows.length) {
        response.status(404).json({ error: "Matricúlate en un curso para hablar con el tutor." });
        return;
      }
      const videos = await videosDelCurso(rows[0].curso_id, rows[0].modulo_id);
      response.status(201).json({ sesionId: rows[0].id, modulo: rows[0].modulo, cursoId: rows[0].curso_id, videos });
    } catch (error) {
      console.error("Tutor IA: no se pudo abrir la sesión.", codigoError(error));
      response.status(500).json({ error: "No se pudo abrir la sesión con el tutor." });
    }
  });

  router.get("/sesiones/:id/mensajes", async (request: Request, response: Response) => {
    const sesionId = request.params.id;
    if (!idValido(sesionId)) {
      response.status(400).json({ error: "La sesión indicada no es válida." });
      return;
    }

    try {
      const sesion = await buscarSesion(sesionId, response.locals.alumnoId);
      if (!sesion) {
        response.status(404).json({ error: "No se encontró la sesión." });
        return;
      }
      const { rows } = await db.query<{ emisor: string; mensaje: string; fecha: Date }>(
        `SELECT emisor, mensaje, fecha
         FROM academy.mensajes_tutoria
         WHERE sesion_id = $1
         ORDER BY fecha, id`,
        [sesionId],
      );
      const videos = await videosDelCurso(sesion.curso_id, sesion.modulo_id);
      response.json({ estado: sesion.estado, modulo: sesion.modulo, cursoId: sesion.curso_id, videos, mensajes: rows });
    } catch (error) {
      console.error("Tutor IA: no se pudo leer el historial.", codigoError(error));
      response.status(500).json({ error: "No se pudo cargar la conversación." });
    }
  });

  router.post("/sesiones/:id/mensajes", async (request: Request, response: Response) => {
    const sesionId = request.params.id;
    const { texto, modo, pantalla, streaming } = (request.body ?? {}) as {
      texto?: unknown;
      modo?: unknown;
      pantalla?: unknown;
      streaming?: unknown;
    };
    if (!idValido(sesionId)) {
      response.status(400).json({ error: "La sesión indicada no es válida." });
      return;
    }
    if (typeof texto !== "string" || !texto.trim()) {
      response.status(400).json({ error: "Escribe o di tu pregunta." });
      return;
    }
    if (texto.length > MAX_CARACTERES_MENSAJE) {
      response.status(400).json({ error: `La pregunta no puede superar los ${MAX_CARACTERES_MENSAJE} caracteres.` });
      return;
    }
    if (modo !== undefined && modo !== "texto" && modo !== "voz") {
      response.status(400).json({ error: "El modo debe ser texto o voz." });
      return;
    }

    const alumnoId: string = response.locals.alumnoId;
    if (!puedeEnviar(alumnoId)) {
      response.status(429).json({ error: "Vas muy rápido. Espera un momento antes de seguir preguntando." });
      return;
    }

    try {
      const sesion = await buscarSesion(sesionId, alumnoId);
      if (!sesion) {
        response.status(404).json({ error: "No se encontró la sesión." });
        return;
      }
      if (sesion.estado !== "activa") {
        response.status(409).json({ error: "Esta sesión ya está cerrada. Abre una nueva para seguir." });
        return;
      }

      // Su nombre solo se usa aquí, para filtrarlo: nunca se envía a la IA.
      const usuario = await db.query<DatosAlumno>(
        "SELECT nombre, apellidos FROM academy.usuarios WHERE id = $1",
        [alumnoId],
      );
      const alumno: DatosAlumno = usuario.rows[0] ?? {};

      const pregunta = protegerTexto(texto.trim(), alumno);
      if (!pregunta.ok) {
        response.status(400).json({ error: "No se pudo procesar tu pregunta. Prueba a escribirla de otra forma." });
        return;
      }

      const anteriores = await db.query<{ emisor: string; mensaje: string }>(
        `SELECT emisor, mensaje FROM (
           SELECT emisor, mensaje, fecha, id
           FROM academy.mensajes_tutoria
           WHERE sesion_id = $1
           ORDER BY fecha DESC, id DESC
           LIMIT $2
         ) ultimos
         ORDER BY fecha, id`,
        [sesionId, MAX_HISTORIAL],
      );
      const historial: MensajeGemini[] = anteriores.rows.map((fila) => ({
        rol: fila.emisor === "alumno" ? "usuario" : "modelo",
        texto: fila.mensaje,
      }));

      // En streaming, la cabecera sale con la primera frase; los errores posteriores van como línea.
      const enviarLinea = (datos: object) => {
        if (!response.headersSent) {
          response.status(200);
          response.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
          response.setHeader("Cache-Control", "no-store");
          response.flushHeaders();
        }
        response.write(`${JSON.stringify(datos)}\n`);
      };
      const terminar = (codigo: number, datos: object) => {
        if (streaming !== true) response.status(codigo).json(datos);
        else if (!response.headersSent && codigo !== 200) response.status(codigo).json(datos);
        else {
          enviarLinea(codigo === 200 ? { fin: true, ...datos } : datos);
          response.end();
        }
      };

      const resultado = await responderTutor(
        db,
        {
          alumnoId,
          cursoId: sesion.curso_id,
          moduloId: sesion.modulo_id,
          pregunta: pregunta.texto,
          historial,
          alumno,
          modo: (modo as ModoTutor | undefined) ?? "texto",
          // Opcional: si no es una pantalla conocida, se ignora.
          pantalla: leerPantalla(pantalla),
        },
        opcionesIA,
        streaming === true ? (frase) => enviarLinea({ trozo: frase }) : undefined,
      );
      if (!resultado.ok) {
        terminar(503, { error: "El tutor no está disponible ahora mismo. Inténtalo de nuevo en unos segundos." });
        return;
      }
      // Una pregunta rechazada no se guarda: así no vuelve a Gemini con el historial.
      if (resultado.rechazo) {
        terminar(200, { pregunta: pregunta.texto, respuesta: resultado.respuesta, rechazada: true });
        return;
      }

      // Se guardan juntas la pregunta (filtrada) y la respuesta.
      await db.query(
        `INSERT INTO academy.mensajes_tutoria (sesion_id, emisor, mensaje, fecha)
         VALUES ($1, 'alumno', $2, clock_timestamp()), ($1, 'asistente', $3, clock_timestamp())`,
        [sesionId, pregunta.texto, resultado.respuesta],
      );
      terminar(200, { pregunta: pregunta.texto, respuesta: resultado.respuesta });
    } catch (error) {
      console.error("Tutor IA: no se pudo responder.", codigoError(error));
      if (!response.headersSent) response.status(500).json({ error: "No se pudo enviar tu pregunta." });
      else {
        response.write(`${JSON.stringify({ error: "No se pudo enviar tu pregunta." })}\n`);
        response.end();
      }
    }
  });

  router.post("/sesiones/:id/cerrar", async (request: Request, response: Response) => {
    const sesionId = request.params.id;
    if (!idValido(sesionId)) {
      response.status(400).json({ error: "La sesión indicada no es válida." });
      return;
    }

    try {
      const { rowCount } = await db.query(
        `UPDATE academy.sesiones_tutoria
         SET estado = 'finalizada',
             fecha_fin = CURRENT_TIMESTAMP,
             duracion_segundos = GREATEST(0, EXTRACT(EPOCH FROM CURRENT_TIMESTAMP - fecha_inicio))::int
         WHERE id = $1 AND alumno_id = $2 AND estado = 'activa'`,
        [sesionId, response.locals.alumnoId],
      );
      response.status(rowCount ? 200 : 404).json(
        rowCount ? { estado: "finalizada" } : { error: "No se encontró una sesión activa." },
      );
    } catch (error) {
      console.error("Tutor IA: no se pudo cerrar la sesión.", codigoError(error));
      response.status(500).json({ error: "No se pudo cerrar la sesión." });
    }
  });

  return router;
}
