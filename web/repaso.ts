/**
 * Biblioteca de repaso de un curso: /repaso.html?curso=<id>[&estado=revisado|todos]
 *
 * Lista los reels del alumno (GET /api/reels), reproduce cada clip en una ventana
 * (reel-player.ts) y permite marcarlos como repasados (POST /api/reels/:id/revisado).
 * Con ?preview=1 muestra datos de demostración (solo en desarrollo).
 */
import { abrirClip, mostrarErrorEnClip } from "./reel-player.js";
import {
  contarReels,
  filtrarReels,
  formatearDuracion,
  formatearMinuto,
  leerFiltro,
  textoRepeticiones,
  urlItinerario,
  urlLeccion,
  urlRepaso,
  FILTROS,
  type FiltroRepaso,
  type Reel,
} from "./repaso-datos.js";

type CursoMatriculado = { id: string; titulo: string };

const params = new URLSearchParams(window.location.search);
const preview = params.get("preview") === "1";
const cursoId = preview ? "1" : params.get("curso");
let filtro: FiltroRepaso = leerFiltro(params.get("estado"));
let reels: Reel[] = [];
let token: string | null = null;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const back = $<HTMLAnchorElement>("review-back");
const loading = $<HTMLParagraphElement>("review-loading");
const errorPanel = $<HTMLElement>("review-error");
const errorTitle = $<HTMLHeadingElement>("review-error-title");
const errorMessage = $<HTMLParagraphElement>("review-error-message");
const retry = $<HTMLButtonElement>("review-retry");
const login = $<HTMLAnchorElement>("review-login");
const errorBack = $<HTMLAnchorElement>("review-error-back");
const content = $<HTMLDivElement>("review-content");
const courseTitle = $<HTMLParagraphElement>("review-course");
const summaryCount = $<HTMLElement>("review-summary-count");
const summaryLabel = $<HTMLSpanElement>("review-summary-label");
const summaryDone = $<HTMLSpanElement>("review-summary-done");
const previewNote = $<HTMLParagraphElement>("review-preview-note");
const announcer = $<HTMLParagraphElement>("review-announcer");
const empty = $<HTMLElement>("review-empty");
const emptyTitle = $<HTMLHeadingElement>("review-empty-title");
const emptyMessage = $<HTMLParagraphElement>("review-empty-message");
const emptyAction = $<HTMLButtonElement>("review-empty-action");
const emptyLink = $<HTMLAnchorElement>("review-empty-link");
const list = $<HTMLUListElement>("review-list");
const filterButtons = [...document.querySelectorAll<HTMLButtonElement>(".review-filter__option")];

const NOMBRE_FILTRO: Record<FiltroRepaso, string> = {
  pendiente: "Pendientes",
  revisado: "Repasados",
  todos: "Todos",
};

const DEMO_VIDEO = "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4";
const DEMO_REELS: Reel[] = [
  {
    id: "1",
    concepto: "Parámetros y argumentos",
    motivo: "Pregunta para repasar: «¿Qué recibe una función cuando la llamas con hello(\"Ana\")?»",
    recomendacion: "El parámetro es el nombre que pones al definir la función; el argumento es el valor que le pasas al llamarla.",
    vecesDetectado: 2,
    revisada: false,
    fechaCreacion: new Date().toISOString(),
    curso: { id: "1", titulo: "CS50P: Introducción a Python" },
    leccion: { id: "1", titulo: "Funciones y variables", modulo: "Funciones", orden: 1 },
    clip: { url: DEMO_VIDEO, inicio: 0, fin: 5, duracion: 5, inicioTexto: "00:00", urlFragmento: `${DEMO_VIDEO}#t=0,5` },
  },
  {
    id: "2",
    concepto: "if y elif",
    motivo: "Pregunta para repasar: «¿Cuántas condiciones se comprueban si la primera es verdadera?»",
    recomendacion: "Con if/elif, Python se detiene en la primera condición verdadera y salta el resto.",
    vecesDetectado: 1,
    revisada: false,
    fechaCreacion: new Date().toISOString(),
    curso: { id: "1", titulo: "CS50P: Introducción a Python" },
    leccion: { id: "2", titulo: "Condicionales", modulo: "Condicionales", orden: 2 },
    clip: { url: DEMO_VIDEO, inicio: 1, fin: 4, duracion: 3, inicioTexto: "00:01", urlFragmento: `${DEMO_VIDEO}#t=1,4` },
  },
  {
    id: "3",
    concepto: "Bucles con range",
    motivo: "Pregunta para repasar: «¿Cuántas veces se repite for i in range(3)?»",
    recomendacion: "range(3) produce 0, 1 y 2: tres vueltas, empezando en cero.",
    vecesDetectado: 1,
    revisada: true,
    fechaCreacion: new Date().toISOString(),
    curso: { id: "1", titulo: "CS50P: Introducción a Python" },
    leccion: { id: "3", titulo: "Bucles", modulo: "Bucles", orden: 3 },
    clip: null,
  },
];

class SesionCaducada extends Error {}

function leerToken(): string | null {
  try {
    return window.sessionStorage.getItem("480_access_token");
  } catch {
    return null;
  }
}

function olvidarToken(): void {
  try {
    window.sessionStorage.removeItem("480_access_token");
  } catch {
    // Sin almacenamiento la sesión ya no se puede reutilizar.
  }
}

function mostrarError(
  titulo: string,
  mensaje: string,
  opciones: { sesion?: boolean; reintentar?: boolean } = {},
): void {
  loading.hidden = true;
  content.hidden = true;
  errorPanel.hidden = false;
  errorTitle.textContent = titulo;
  errorMessage.textContent = mensaje;
  login.hidden = !opciones.sesion;
  retry.hidden = !opciones.reintentar;
}

function sesionCaducada(): void {
  olvidarToken();
  mostrarError("Tu sesión ha caducado", "Inicia sesión de nuevo para ver tu biblioteca de repaso.", { sesion: true });
}

async function pedir<T>(ruta: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(ruta, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
  });
  if (response.status === 401) throw new SesionCaducada();
  const datos = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(datos.error ?? "El servidor no pudo completar la petición.");
  return datos;
}

// ——— Pintar la página ———

function pintarResumen(): void {
  const cuentas = contarReels(reels);
  summaryCount.textContent = String(cuentas.pendiente);
  summaryLabel.textContent = cuentas.pendiente === 1 ? "concepto por repasar" : "conceptos por repasar";
  summaryDone.textContent = cuentas.revisado === 0
    ? "Aún no has marcado ninguno como repasado"
    : `${cuentas.revisado} ${cuentas.revisado === 1 ? "repasado" : "repasados"}`;
  for (const boton of filterButtons) {
    const valor = boton.dataset.filtro as FiltroRepaso;
    boton.setAttribute("aria-pressed", String(valor === filtro));
    const cuenta = boton.querySelector<HTMLSpanElement>("[data-cuenta]");
    if (cuenta) cuenta.textContent = String(cuentas[valor]);
  }
}

function pintarVacio(visibles: number): void {
  empty.hidden = visibles > 0;
  list.hidden = visibles === 0;
  if (visibles > 0) return;

  emptyAction.hidden = true;
  emptyLink.hidden = true;
  if (reels.length === 0) {
    emptyTitle.textContent = "Todavía no tienes nada que repasar.";
    emptyMessage.textContent =
      "Cuando una pregunta del test de un vídeo se te resista, aquí aparecerá el fragmento exacto que la explica.";
    emptyLink.hidden = false;
  } else if (filtro === "pendiente") {
    emptyTitle.textContent = "Has repasado todos tus conceptos.";
    emptyMessage.textContent = "Buen trabajo. Puedes volver a ver los clips repasados siempre que quieras.";
    emptyAction.hidden = false;
    emptyAction.textContent = "Ver los repasados";
    emptyAction.dataset.filtro = "revisado";
  } else {
    emptyTitle.textContent = "Aún no has marcado ningún reel como repasado.";
    emptyMessage.textContent = "Cuando veas un clip, márcalo como repasado y lo encontrarás aquí.";
    emptyAction.hidden = false;
    emptyAction.textContent = "Ver los pendientes";
    emptyAction.dataset.filtro = "pendiente";
  }
}

function detalleDe(reel: Reel): string {
  const partes: string[] = [];
  if (reel.leccion?.titulo) partes.push(reel.leccion.titulo);
  if (reel.clip) partes.push(`desde ${formatearMinuto(reel.clip.inicio)}`, formatearDuracion(reel.clip.duracion));
  return partes.join(" · ");
}

function crear<K extends keyof HTMLElementTagNameMap>(etiqueta: K, clase: string, texto?: string): HTMLElementTagNameMap[K] {
  const elemento = document.createElement(etiqueta);
  elemento.className = clase;
  if (texto !== undefined) elemento.textContent = texto;
  return elemento;
}

function pintarReel(reel: Reel): HTMLLIElement {
  const item = crear("li", "review-list__item");
  const card = crear("article", `review-card${reel.revisada ? " is-reviewed" : ""}`);
  const tituloId = `review-card-${reel.id}`;
  card.setAttribute("aria-labelledby", tituloId);

  // Miniatura: abre el clip. Sin clip, explica por qué.
  const tile = crear(reel.clip ? "button" : "div", `review-card__tile${reel.clip ? "" : " is-empty"}`);
  if (reel.clip && tile instanceof HTMLButtonElement) {
    tile.type = "button";
    tile.setAttribute("aria-label", `Ver el clip de «${reel.concepto}», ${formatearDuracion(reel.clip.duracion)}`);
    tile.addEventListener("click", () => verClip(reel));
    const play = crear("span", "review-card__play");
    play.setAttribute("aria-hidden", "true");
    play.innerHTML = '<svg viewBox="0 0 24 24"><path d="M8 5.5v13l10.5-6.5L8 5.5Z"/></svg>';
    const minuto = crear("span", "review-card__tile-time", formatearMinuto(reel.clip.inicio));
    minuto.setAttribute("aria-hidden", "true");
    const duracion = crear("span", "review-card__tile-duration", formatearDuracion(reel.clip.duracion));
    duracion.setAttribute("aria-hidden", "true");
    tile.append(play, minuto, duracion);
  } else {
    tile.append(crear("span", "review-card__tile-empty", "Sin clip localizado"));
  }

  const body = crear("div", "review-card__body");
  const meta = crear("div", "review-card__meta");
  meta.append(
    crear(
      "span",
      `review-card__badge ${reel.revisada ? "review-card__badge--done" : "review-card__badge--pending"}`,
      reel.revisada ? "✓ Repasado" : "Pendiente de repaso",
    ),
  );
  const repeticiones = textoRepeticiones(reel.vecesDetectado);
  if (repeticiones) meta.append(crear("span", "review-card__repeat", repeticiones));

  const titulo = crear("h2", "review-card__title", reel.concepto);
  titulo.id = tituloId;
  const motivo = crear("p", "review-card__reason", reel.motivo);
  const recomendacion = crear("div", "review-card__tip");
  recomendacion.append(crear("strong", "", "Qué repasar"), crear("p", "", reel.recomendacion));

  const origen = crear("p", "review-card__origin");
  // El módulo solo se muestra si no se llama igual que la lección.
  const modulo = reel.leccion?.modulo && reel.leccion.modulo !== reel.leccion.titulo ? `${reel.leccion.modulo} · ` : "";
  origen.textContent = reel.leccion?.titulo
    ? `${modulo}${reel.leccion.titulo}${reel.clip ? ` · minuto ${formatearMinuto(reel.clip.inicio)}` : ""}`
    : "Lección no disponible";

  const error = crear("p", "review-card__error", "No se pudo guardar el cambio. Inténtalo de nuevo.");
  error.setAttribute("role", "alert");
  error.hidden = true;

  const acciones = crear("div", "review-card__actions");
  if (reel.clip) {
    const ver = crear("button", "button button--secondary review-card__watch");
    ver.type = "button";
    ver.innerHTML = '<span aria-hidden="true">▶</span> ';
    ver.append(`Ver el clip`);
    ver.addEventListener("click", () => verClip(reel));
    acciones.append(ver);
  }
  if (cursoId && reel.leccion) {
    const enlace = crear(
      "a",
      "text-button review-card__lesson",
      reel.clip ? `Abrir en la lección · ${formatearMinuto(reel.clip.inicio)}` : "Repasar la lección completa",
    );
    enlace.href = preview ? "/leccion.html?preview=1" : urlLeccion(cursoId, reel.leccion.id, reel.clip?.inicio);
    acciones.append(enlace);
  }
  const marcar = crear(
    "button",
    "text-button review-card__toggle",
    reel.revisada ? "Volver a pendientes" : "Marcar como repasado",
  );
  marcar.type = "button";
  marcar.addEventListener("click", async () => {
    marcar.disabled = true;
    marcar.setAttribute("aria-busy", "true");
    error.hidden = true;
    const correcto = await cambiarRevisado(reel, !reel.revisada);
    if (!correcto && marcar.isConnected) {
      marcar.disabled = false;
      marcar.removeAttribute("aria-busy");
      error.hidden = false;
    }
  });
  acciones.append(marcar);

  body.append(meta, titulo, motivo, recomendacion, origen, acciones, error);
  card.append(tile, body);
  item.append(card);
  return item;
}

function pintarLista(): void {
  const visibles = filtrarReels(reels, filtro);
  list.replaceChildren(...visibles.map(pintarReel));
  pintarResumen();
  pintarVacio(visibles.length);
}

function enfocarFiltro(): void {
  filterButtons.find((boton) => boton.dataset.filtro === filtro)?.focus();
}

function cambiarFiltro(nuevo: FiltroRepaso, foco = false): void {
  filtro = nuevo;
  if (cursoId && !preview) window.history.replaceState(null, "", urlRepaso(cursoId, filtro));
  pintarLista();
  announcer.textContent = `${NOMBRE_FILTRO[filtro]}: ${filtrarReels(reels, filtro).length} reels.`;
  if (foco) enfocarFiltro();
}

// ——— Acciones ———

async function cambiarRevisado(reel: Reel, revisada: boolean): Promise<boolean> {
  try {
    if (!preview) {
      await pedir(`/api/reels/${encodeURIComponent(reel.id)}/revisado`, {
        method: "POST",
        body: JSON.stringify({ revisada }),
      });
    }
  } catch (error) {
    if (error instanceof SesionCaducada) sesionCaducada();
    return false;
  }
  reel.revisada = revisada;
  pintarLista();
  announcer.textContent = revisada
    ? `«${reel.concepto}» se ha movido a Repasados.`
    : `«${reel.concepto}» vuelve a estar pendiente.`;
  // La tarjeta desaparece al volver a pintar: el foco pasa al filtro activo para no perderse.
  enfocarFiltro();
  return true;
}

function verClip(reel: Reel): void {
  if (!reel.clip) return;
  abrirClip({
    clip: reel.clip,
    titulo: reel.concepto,
    detalle: detalleDe(reel),
    // Si la tarjeta que abrió el clip ya no existe (se marcó como repasado), el foco vuelve al filtro.
    alCerrar: () => setTimeout(() => {
      if (document.activeElement === document.body) enfocarFiltro();
    }),
    accion: reel.revisada
      ? undefined
      : {
          texto: "✓ Marcar como repasado",
          alPulsar: async () => {
            const correcto = await cambiarRevisado(reel, true);
            if (!correcto) mostrarErrorEnClip("No se pudo guardar el cambio. Inténtalo de nuevo.");
            return correcto;
          },
        },
  });
}

// ——— Carga ———

async function cargar(): Promise<void> {
  loading.hidden = false;
  errorPanel.hidden = true;
  content.hidden = true;

  if (preview) {
    reels = DEMO_REELS.map((reel) => ({ ...reel }));
    mostrar("CS50P: Introducción a Python");
    previewNote.hidden = false;
    return;
  }

  if (!cursoId || !/^\d{1,19}$/.test(cursoId)) {
    mostrarError("No se indicó un curso válido", "Abre el repaso desde el itinerario de uno de tus cursos.");
    return;
  }
  token = leerToken();
  if (!token) {
    mostrarError("Inicia sesión para repasar", "Necesitas iniciar sesión para ver tu biblioteca de repaso.", { sesion: true });
    return;
  }

  try {
    const [matriculas, biblioteca] = await Promise.all([
      pedir<{ cursos?: CursoMatriculado[] }>("/api/courses/enrolled"),
      pedir<{ reels?: Reel[] }>(`/api/reels?estado=todos&curso=${encodeURIComponent(cursoId)}`),
    ]);
    const curso = (matriculas.cursos ?? []).find((item) => item.id === cursoId);
    if (!curso) {
      mostrarError("Acceso no disponible", "No tienes una matrícula activa en este curso.");
      return;
    }
    reels = biblioteca.reels ?? [];
    mostrar(curso.titulo);
  } catch (error) {
    if (error instanceof SesionCaducada) {
      sesionCaducada();
      return;
    }
    mostrarError(
      "No se pudo cargar el repaso",
      error instanceof TypeError
        ? "Comprueba la conexión con el servidor e inténtalo de nuevo."
        : (error as Error).message,
      { reintentar: true },
    );
  }
}

function mostrar(tituloCurso: string): void {
  courseTitle.textContent = tituloCurso;
  document.title = `Repaso · ${tituloCurso} · 480 Academy`;
  loading.hidden = true;
  content.hidden = false;
  pintarLista();
}

// ——— Arranque ———

if (cursoId && /^\d{1,19}$/.test(cursoId)) {
  const itinerario = preview ? "/cursos.html" : urlItinerario(cursoId);
  back.href = itinerario;
  errorBack.href = itinerario;
  errorBack.textContent = "Volver al itinerario";
  emptyLink.href = itinerario;
}
for (const boton of filterButtons) {
  boton.addEventListener("click", () => cambiarFiltro(boton.dataset.filtro as FiltroRepaso));
}
// Flechas izquierda/derecha para moverse entre filtros con el teclado.
document.querySelector(".review-filter")?.addEventListener("keydown", (evento) => {
  const tecla = (evento as KeyboardEvent).key;
  if (tecla !== "ArrowRight" && tecla !== "ArrowLeft") return;
  evento.preventDefault();
  const paso = tecla === "ArrowRight" ? 1 : -1;
  const siguiente = FILTROS[(FILTROS.indexOf(filtro) + paso + FILTROS.length) % FILTROS.length];
  cambiarFiltro(siguiente, true);
});
emptyAction.addEventListener("click", () => cambiarFiltro(leerFiltro(emptyAction.dataset.filtro ?? null), true));
retry.addEventListener("click", () => void cargar());

void cargar();
