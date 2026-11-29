/**
 * Pódcast de los vídeos (HU-07).
 *
 * - GET  /api/podcasts/:contenidoId   Estado del pódcast de ese vídeo.
 * - POST /api/podcasts/:contenidoId   Lo genera si aún no existe (en segundo plano: 202).
 *
 * El primer alumno que lo pide lo genera y queda guardado para todos. Solo para vídeos
 * de cursos en los que el alumno está matriculado y que tengan transcripción.
 * El audio se sirve en /podcasts/<id>.mp3.
 */
import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { generarPodcast, type OpcionesPodcast } from "../ia/podcast";
import { requerirAlumno } from "../security/sesion-alumno";

type PodcastsDependencies = OpcionesPodcast & {
  db: Pool;
  jwtSecret: string;
};

export const MAX_GENERACIONES_POR_HORA = 3; // por alumno: cada una gasta Gemini y CPU

const ES_ID = /^[1-9]\d{0,18}$/;

type Contenido = { titulo: string; tipo: string; con_transcripcion: boolean; portada_url: string | null };
type FilaPodcast = {
  id: string; titulo: string; guion: string | null; url_audio: string | null;
  duracion_segundos: number | null; estado: string;
};

function crearLimitador(maximo: number, ventanaMs: number) {
  const envios = new Map<string, number[]>();
  return (clave: string): boolean => {
    const ahora = Date.now();
    const recientes = (envios.get(clave) ?? []).filter((momento) => ahora - momento < ventanaMs);
    if (recientes.length >= maximo) return false;
    recientes.push(ahora);
    envios.set(clave, recientes);
    return true;
  };
}

function codigoError(error: unknown): string {
  const codigo = (error as { code?: unknown } | null)?.code;
  return typeof codigo === "string" ? codigo : "desconocido";
}

export function createPodcastsRouter({ db, jwtSecret, ...opciones }: PodcastsDependencies) {
  const router = Router();
  const puedeGenerar = crearLimitador(MAX_GENERACIONES_POR_HORA, 60 * 60_000);
  // Vídeos cuyo pódcast se está generando en este proceso. Si la BD dice «generando» y no
  // está aquí (p. ej. se reinició el servidor), se trata como error y se puede reintentar.
  const enCurso = new Set<string>();

  router.use(requerirAlumno(db, jwtSecret));

  async function buscarContenido(contenidoId: string, alumnoId: string): Promise<Contenido | undefined> {
    const { rows } = await db.query<Contenido>(
      `SELECT contenido.titulo, contenido.tipo, curso.portada_url,
              EXISTS (SELECT 1 FROM academy.transcripciones t WHERE t.contenido_id = contenido.id) AS con_transcripcion
       FROM academy.contenidos contenido
       JOIN academy.modulos modulo ON modulo.id = contenido.modulo_id
       JOIN academy.cursos curso ON curso.id = modulo.curso_id
       JOIN academy.matriculas ma
         ON ma.curso_id = modulo.curso_id AND ma.alumno_id = $2 AND ma.estado <> 'cancelado'
       WHERE contenido.id = $1 AND contenido.disponible`,
      [contenidoId, alumnoId],
    );
    return rows[0];
  }

  async function estado(contenidoId: string, contenido: Contenido) {
    const { rows } = await db.query<FilaPodcast>(
      `SELECT id::text, titulo, guion, url_audio, duracion_segundos, estado
       FROM academy.podcasts WHERE contenido_origen_id = $1`,
      [contenidoId],
    );
    const fila = rows[0];
    if (!fila) return { estado: "no_generado", puedeGenerarse: contenido.con_transcripcion };
    if (fila.estado === "disponible") {
      return {
        estado: "disponible", titulo: fila.titulo, url: fila.url_audio,
        duracionSegundos: fila.duracion_segundos, guion: fila.guion,
        portadaUrl: contenido.portada_url,
      };
    }
    if (fila.estado === "generando" && enCurso.has(contenidoId)) return { estado: "generando" };
    return { estado: "error", puedeGenerarse: contenido.con_transcripcion };
  }

  // Valida el id y que el alumno pueda ver ese vídeo. Responde y devuelve undefined si no.
  async function comprobar(request: Request, response: Response): Promise<{ id: string; contenido: Contenido } | undefined> {
    const id = request.params.contenidoId;
    if (!ES_ID.test(id)) {
      response.status(400).json({ error: "El contenido indicado no es válido." });
      return undefined;
    }
    const contenido = await buscarContenido(id, response.locals.alumnoId);
    if (!contenido) {
      response.status(404).json({ error: "No se encontró el contenido." });
      return undefined;
    }
    if (contenido.tipo !== "video") {
      response.status(400).json({ error: "Solo se pueden convertir vídeos en pódcast." });
      return undefined;
    }
    return { id, contenido };
  }

  router.get("/:contenidoId", async (request: Request, response: Response) => {
    try {
      const comprobado = await comprobar(request, response);
      if (comprobado) response.json(await estado(comprobado.id, comprobado.contenido));
    } catch (error) {
      console.error("Pódcast: no se pudo consultar.", codigoError(error));
      response.status(500).json({ error: "No se pudo consultar el pódcast." });
    }
  });

  router.post("/:contenidoId", async (request: Request, response: Response) => {
    try {
      const comprobado = await comprobar(request, response);
      if (!comprobado) return;
      const { id, contenido } = comprobado;

      const actual = await estado(id, contenido);
      if (actual.estado === "disponible") {
        response.json(actual);
        return;
      }
      if (actual.estado === "generando") {
        response.status(202).json(actual);
        return;
      }
      if (!contenido.con_transcripcion) {
        response.status(409).json({ error: "Este vídeo aún no tiene transcripción." });
        return;
      }
      if (!puedeGenerar(response.locals.alumnoId)) {
        response.status(429).json({ error: "Has pedido varios pódcast seguidos. Inténtalo dentro de un rato." });
        return;
      }

      // Una fila por vídeo: si otro alumno lo acaba de dejar listo, no se repite.
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO academy.podcasts (contenido_origen_id, titulo, estado)
         VALUES ($1, $2, 'generando')
         ON CONFLICT (contenido_origen_id) DO UPDATE
           SET estado = 'generando', fecha_generacion = NULL
           WHERE academy.podcasts.estado <> 'disponible'
         RETURNING id::text`,
        [id, `Pódcast: ${contenido.titulo}`.slice(0, 200)],
      );
      if (!rows.length || enCurso.has(id)) {
        response.json(await estado(id, contenido));
        return;
      }

      enCurso.add(id);
      void generarPodcast(db, { podcastId: rows[0].id, contenidoId: id }, opciones)
        .catch(() => console.error("Pódcast: no generado (error_interno)."))
        .finally(() => enCurso.delete(id));
      response.status(202).json({ estado: "generando" });
    } catch (error) {
      console.error("Pódcast: no se pudo pedir.", codigoError(error));
      response.status(500).json({ error: "No se pudo generar el pódcast." });
    }
  });

  return router;
}
