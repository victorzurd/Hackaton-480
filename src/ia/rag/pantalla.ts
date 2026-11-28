/**
 * Qué está viendo el alumno: el tutor flota sobre todas las pantallas y así puede
 * responder a «¿cuánto me queda de este curso?» o «¿de qué va esta lección?».
 *
 * El navegador solo dice la pantalla y sus ids. Los datos salen de la BD y siempre
 * del alumno de la sesión: un id de un curso en el que no está matriculado no da nada.
 */
import { idValido, recortar, type BaseDatos } from "./bd";
import { formatearTiempo } from "./formato";

export type Pantalla =
  | { tipo: "cursos" }
  | { tipo: "curso"; cursoId: string }
  | { tipo: "leccion"; cursoId: string; contenidoId: string };

const MAX_CURSOS = 20;
const MAX_MODULOS = 40;
const TITULO = 160;

const ESTADOS: Record<string, string> = {
  pendiente: "pendiente",
  en_curso: "en curso",
  completado: "completado",
  saltado: "saltado (ya lo dominaba)",
};

const TIPOS: Record<string, string> = { video: "vídeo", podcast: "pódcast", video_corto: "vídeo corto" };

/** Valida lo que manda el navegador. Devuelve undefined si no es una pantalla conocida. */
export function leerPantalla(valor: unknown): Pantalla | undefined {
  if (!valor || typeof valor !== "object") return undefined;
  const { tipo, cursoId, contenidoId } = valor as Record<string, unknown>;
  if (tipo === "cursos") return { tipo };
  if (tipo === "curso" && idValido(cursoId)) return { tipo, cursoId: String(cursoId) };
  if (tipo === "leccion" && idValido(cursoId) && idValido(contenidoId)) {
    return { tipo, cursoId: String(cursoId), contenidoId: String(contenidoId) };
  }
  return undefined;
}

const titulo = (texto: unknown) => `«${recortar(String(texto ?? ""), TITULO)}»`;
const contados = (hechos: unknown, total: unknown) => `${Number(hechos)} de ${Number(total)} contenidos completados`;

async function misCursos(db: BaseDatos, alumnoId: string): Promise<string | undefined> {
  const { rows } = await db.query(
    `SELECT cu.titulo, ma.estado,
            count(c.id) AS total,
            count(pc.contenido_id) FILTER (WHERE pc.estado IN ('completado', 'saltado')) AS hechos
     FROM academy.matriculas ma
     JOIN academy.cursos cu ON cu.id = ma.curso_id
     LEFT JOIN academy.modulos m ON m.curso_id = cu.id
     LEFT JOIN academy.contenidos c ON c.modulo_id = m.id AND c.disponible
     LEFT JOIN academy.progreso_contenido pc ON pc.contenido_id = c.id AND pc.alumno_id = ma.alumno_id
     WHERE ma.alumno_id = $1 AND ma.estado <> 'cancelado'
     GROUP BY cu.id, cu.titulo, ma.estado, ma.fecha_matricula
     ORDER BY ma.fecha_matricula DESC
     LIMIT ${MAX_CURSOS}`,
    [alumnoId],
  );
  const lineas = rows.map((f) => `- ${titulo(f.titulo)}: ${contados(f.hechos, f.total)} (${f.estado})`);
  return (
    "## Pantalla en la que está el alumno: «Mis cursos»\n" +
    (lineas.length ? `Ve la lista de sus cursos:\n${lineas.join("\n")}` : "Aún no está matriculado en ningún curso.")
  );
}

async function unCurso(db: BaseDatos, alumnoId: string, cursoId: string): Promise<string | undefined> {
  const { rows } = await db.query(
    `SELECT cu.titulo AS curso, m.orden, m.titulo AS modulo,
            count(c.id) AS total,
            count(pc.contenido_id) FILTER (WHERE pc.estado IN ('completado', 'saltado')) AS hechos
     FROM academy.matriculas ma
     JOIN academy.cursos cu ON cu.id = ma.curso_id
     JOIN academy.modulos m ON m.curso_id = cu.id
     LEFT JOIN academy.contenidos c ON c.modulo_id = m.id AND c.disponible
     LEFT JOIN academy.progreso_contenido pc ON pc.contenido_id = c.id AND pc.alumno_id = ma.alumno_id
     WHERE ma.alumno_id = $1 AND ma.curso_id = $2 AND ma.estado <> 'cancelado'
     GROUP BY cu.titulo, m.id, m.orden, m.titulo
     ORDER BY m.orden
     LIMIT ${MAX_MODULOS}`,
    [alumnoId, cursoId],
  );
  if (!rows.length) return undefined;
  const lineas = rows.map((f) => `- Módulo ${f.orden}, ${titulo(f.modulo)}: ${contados(f.hechos, f.total)}`);
  return `## Pantalla en la que está el alumno: el curso ${titulo(rows[0].curso)}\nVe sus módulos:\n${lineas.join("\n")}`;
}

async function unaLeccion(db: BaseDatos, alumnoId: string, cursoId: string, contenidoId: string): Promise<string | undefined> {
  const { rows } = await db.query(
    `SELECT cu.titulo AS curso, m.orden, m.titulo AS modulo, c.titulo AS contenido, c.tipo,
            c.duracion_segundos, COALESCE(pc.estado, 'pendiente') AS estado, pc.porcentaje
     FROM academy.contenidos c
     JOIN academy.modulos m ON m.id = c.modulo_id
     JOIN academy.cursos cu ON cu.id = m.curso_id
     JOIN academy.matriculas ma
       ON ma.curso_id = cu.id AND ma.alumno_id = $1 AND ma.estado <> 'cancelado'
     LEFT JOIN academy.progreso_contenido pc ON pc.contenido_id = c.id AND pc.alumno_id = $1
     WHERE c.id = $2 AND cu.id = $3`,
    [alumnoId, contenidoId, cursoId],
  );
  const f = rows[0];
  if (!f) return undefined;
  const detalles = [
    f.duracion_segundos ? `dura ${formatearTiempo(Number(f.duracion_segundos))}` : null,
    `estado: ${ESTADOS[f.estado] ?? f.estado}`,
    f.estado === "en_curso" && f.porcentaje !== null ? `lleva un ${Math.round(Number(f.porcentaje))} %` : null,
  ].filter(Boolean);
  return (
    "## Pantalla en la que está el alumno: una lección\n" +
    `Está viendo el ${TIPOS[f.tipo] ?? f.tipo} ${titulo(f.contenido)} ` +
    `(módulo ${f.orden}, ${titulo(f.modulo)}, del curso ${titulo(f.curso)}); ${detalles.join(", ")}.`
  );
}

/** Texto para el contexto del tutor, o undefined si no hay nada (o falla: se registra y se omite). */
export async function describirPantalla(
  db: BaseDatos,
  alumnoId: number | string,
  pantalla: Pantalla | undefined,
): Promise<string | undefined> {
  if (!pantalla || !idValido(alumnoId)) return undefined;
  const alumno = String(alumnoId);
  try {
    if (pantalla.tipo === "cursos") return await misCursos(db, alumno);
    if (pantalla.tipo === "curso") return await unCurso(db, alumno, pantalla.cursoId);
    return await unaLeccion(db, alumno, pantalla.cursoId, pantalla.contenidoId);
  } catch {
    console.error("RAG: pantalla no incluida (error_bd).");
    return undefined;
  }
}
