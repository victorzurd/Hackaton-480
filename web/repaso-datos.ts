/**
 * Datos y cálculos de la biblioteca de repaso, sin tocar el DOM.
 * Los usan repaso.ts y reel-player.ts; los tests están en tests/web/repaso-datos.test.ts.
 */

/** Tramo del vídeo que explica el concepto. Lo devuelve GET /api/reels. */
export type ClipReel = {
  url: string;
  inicio: number;
  fin: number;
  duracion: number;
  inicioTexto: string;
  urlFragmento: string;
};

export type Reel = {
  id: string;
  concepto: string;
  motivo: string;
  recomendacion: string;
  vecesDetectado: number;
  revisada: boolean;
  fechaCreacion: string;
  curso: { id: string; titulo: string } | null;
  leccion: { id: string; titulo: string | null; modulo: string | null; orden: number | null } | null;
  clip: ClipReel | null;
};

export type FiltroRepaso = "pendiente" | "revisado" | "todos";

export const FILTROS: FiltroRepaso[] = ["pendiente", "revisado", "todos"];

/** Lee el filtro de la URL (?estado=). Si no es válido, muestra los pendientes. */
export function leerFiltro(valor: string | null): FiltroRepaso {
  return FILTROS.includes(valor as FiltroRepaso) ? (valor as FiltroRepaso) : "pendiente";
}

export function filtrarReels(reels: Reel[], filtro: FiltroRepaso): Reel[] {
  if (filtro === "todos") return reels;
  return reels.filter((reel) => reel.revisada === (filtro === "revisado"));
}

export function contarReels(reels: Reel[]): Record<FiltroRepaso, number> {
  const revisado = reels.filter((reel) => reel.revisada).length;
  return { pendiente: reels.length - revisado, revisado, todos: reels.length };
}

/** Segundos del vídeo como «4:05» o «1:02:03». */
export function formatearMinuto(segundos: number): string {
  const total = Math.max(0, Math.floor(segundos));
  const horas = Math.floor(total / 3600);
  const minutos = Math.floor((total % 3600) / 60);
  const resto = String(total % 60).padStart(2, "0");
  return horas > 0 ? `${horas}:${String(minutos).padStart(2, "0")}:${resto}` : `${minutos}:${resto}`;
}

/** Duración de un clip: «45 s», «1 min», «1 min 20 s». */
export function formatearDuracion(segundos: number): string {
  const total = Math.max(0, Math.round(segundos));
  if (total < 60) return `${total} s`;
  const minutos = Math.floor(total / 60);
  const resto = total % 60;
  return resto === 0 ? `${minutos} min` : `${minutos} min ${resto} s`;
}

/** Aviso cuando la misma pregunta ha vuelto a salir mal. Sin tono de castigo (directrices §10). */
export function textoRepeticiones(veces: number): string | null {
  return veces > 1 ? `Ha vuelto a aparecer ${veces} veces` : null;
}

export function urlLeccion(cursoId: string, contenidoId: string, segundo?: number): string {
  const url = new URL("/leccion.html", "http://x");
  url.searchParams.set("curso", cursoId);
  url.searchParams.set("contenido", contenidoId);
  if (segundo !== undefined && Number.isFinite(segundo) && segundo > 0) {
    url.searchParams.set("t", String(Math.floor(segundo)));
  }
  return `${url.pathname}${url.search}`;
}

export function urlItinerario(cursoId: string): string {
  const url = new URL("/curso.html", "http://x");
  url.searchParams.set("id", cursoId);
  url.searchParams.set("vista", "itinerary");
  return `${url.pathname}${url.search}`;
}

export function urlRepaso(cursoId: string, filtro?: FiltroRepaso): string {
  const url = new URL("/repaso.html", "http://x");
  url.searchParams.set("curso", cursoId);
  if (filtro && filtro !== "pendiente") url.searchParams.set("estado", filtro);
  return `${url.pathname}${url.search}`;
}

/**
 * Posición dentro del clip a partir del tiempo del vídeo completo.
 * `transcurrido` va de 0 a la duración del clip; `terminado` indica que se ha llegado al final.
 */
export function progresoDelClip(
  tiempoVideo: number,
  clip: Pick<ClipReel, "inicio" | "fin">,
): { transcurrido: number; total: number; porcentaje: number; terminado: boolean } {
  const total = Math.max(0, clip.fin - clip.inicio);
  const transcurrido = Math.min(total, Math.max(0, tiempoVideo - clip.inicio));
  return {
    transcurrido,
    total,
    porcentaje: total === 0 ? 0 : Math.round((transcurrido / total) * 100),
    terminado: tiempoVideo >= clip.fin,
  };
}

/** Si el alumno mueve la barra fuera del tramo, el vídeo vuelve dentro del clip. */
export function ajustarAlClip(tiempoVideo: number, clip: Pick<ClipReel, "inicio" | "fin">): number {
  if (tiempoVideo < clip.inicio) return clip.inicio;
  if (tiempoVideo > clip.fin) return clip.fin;
  return tiempoVideo;
}
