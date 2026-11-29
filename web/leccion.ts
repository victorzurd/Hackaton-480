type LessonTranscript = {
  texto: string;
  idioma: string;
  fragmentos: TranscriptFragment[];
};

import {
  formatTranscriptTimestamp,
  getActiveTranscriptIndex,
  type TranscriptFragment,
} from "./transcript.js";
import { initializeVideoQuiz } from "./video-quiz.js";

type LessonDetails = {
  contenidoId: string;
  titulo: string;
  moduloTitulo: string;
  videoUrl: string | null;
  duracionSegundos: number | null;
  progreso?: { ultimoSegundoVisto: number; porcentaje: number } | null;
  transcripcion: LessonTranscript | null;
};

type LessonResponse = {
  leccion?: LessonDetails;
  error?: string;
};

type ItineraryContent = {
  id: string;
  titulo: string;
  tipo: string;
};

type ItineraryResponse = {
  modulos?: Array<{
    contenidos?: ItineraryContent[];
  }>;
  error?: string;
};

const params = new URLSearchParams(window.location.search);
const preview = params.get("preview") === "1";
const courseId = params.get("curso");
const contentId = params.get("contenido");

const loading = document.querySelector<HTMLElement>("#lesson-loading")!;
const errorPanel = document.querySelector<HTMLElement>("#lesson-error")!;
const errorTitle = document.querySelector<HTMLHeadingElement>("#lesson-error-title")!;
const errorMessage = document.querySelector<HTMLParagraphElement>("#lesson-error-message")!;
const loginLink = document.querySelector<HTMLAnchorElement>("#lesson-login-link")!;
const errorBack = document.querySelector<HTMLAnchorElement>("#lesson-error-back")!;
const content = document.querySelector<HTMLElement>("#lesson-content")!;
const eyebrow = document.querySelector<HTMLParagraphElement>("#lesson-eyebrow")!;
const title = document.querySelector<HTMLHeadingElement>("#lesson-title")!;
const duration = document.querySelector<HTMLParagraphElement>("#lesson-duration")!;
const back = document.querySelector<HTMLAnchorElement>("#lesson-back")!;
const mediaStatus = document.querySelector<HTMLElement>("#lesson-media-status")!;
const progressStatus = document.querySelector<HTMLParagraphElement>("#lesson-progress-status")!;
const player = document.querySelector<HTMLDivElement>("#lesson-player")!;
const video = document.querySelector<HTMLVideoElement>("#lesson-video")!;
const navigation = document.querySelector<HTMLElement>("#lesson-navigation")!;
const previous = document.querySelector<HTMLAnchorElement>("#lesson-previous")!;
const previousTitle = document.querySelector<HTMLSpanElement>("#lesson-previous-title")!;
const next = document.querySelector<HTMLAnchorElement>("#lesson-next")!;
const nextTitle = document.querySelector<HTMLSpanElement>("#lesson-next-title")!;
const navigationStatus = document.querySelector<HTMLParagraphElement>("#lesson-navigation-status")!;
const transcriptLanguage = document.querySelector<HTMLSpanElement>("#lesson-transcript-language")!;
const transcriptEmpty = document.querySelector<HTMLParagraphElement>("#lesson-transcript-empty")!;
const transcriptHint = document.querySelector<HTMLParagraphElement>("#lesson-transcript-hint")!;
const transcriptPanel = document.querySelector<HTMLDivElement>("#lesson-transcript-panel")!;
const transcriptText = document.querySelector<HTMLDivElement>("#lesson-transcript-text")!;
const videoTestEntry = document.querySelector<HTMLElement>("#video-test-entry")!;
const videoTestLink = document.querySelector<HTMLAnchorElement>("#video-test-link")!;

let transcriptFragments: TranscriptFragment[] = [];
let activeTranscriptIndex: number | null = null;
let currentVideoSource: string | null = null;
let progressToken: string | null = null;
let savedProgressSecond = 0;
let lastProgressSent = 0;
let resumeApplied = false;

const DEMO_LESSON: LessonDetails = {
  contenidoId: "preview",
  titulo: "Hablar con la IA: tu primer prompt",
  moduloTitulo: "Ciberseguridad",
  videoUrl: "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4",
  duracionSegundos: null,
  progreso: null,
  transcripcion: {
    idioma: "es",
    fragmentos: [],
    texto: [
      "Un prompt es la instrucción que le das a una herramienta de inteligencia artificial. Cuanto más claro sea lo que necesitas, más útil podrá ser la respuesta.",
      "Empieza por definir el objetivo. Después, añade el contexto necesario: quién utilizará el resultado, qué situación quieres resolver y qué formato te vendría mejor.",
      "Por ejemplo, en lugar de pedir «escribe un correo», explica a quién va dirigido, qué quieres comunicar y qué tono debería tener. Esos detalles ayudan a obtener una respuesta más útil.",
      "También puedes indicar límites, incluir un ejemplo del resultado esperado y revisar la respuesta antes de utilizarla. Si no responde a tu objetivo, añade información o formula la petición de otra manera.",
      "No hace falta escribir una instrucción perfecta a la primera. Prueba, observa el resultado y concreta qué cambiarías. Así conviertes una petición general en una indicación clara y práctica.",
    ].join("\n\n"),
  },
};

function setError(message: string, options: { expired?: boolean; title?: string } = {}): void {
  loading.hidden = true;
  content.hidden = true;
  errorPanel.hidden = false;
  errorTitle.textContent = options.title ?? "No se pudo cargar la lección";
  errorMessage.textContent = message;
  loginLink.hidden = !options.expired;
  if (options.expired) {
    errorBack.href = courseId ? itineraryUrl(courseId) : "/cursos.html";
    errorBack.textContent = "Volver al itinerario";
  }
}

function itineraryUrl(id: string): string {
  const url = new URL("/curso.html", window.location.origin);
  url.searchParams.set("id", id);
  url.searchParams.set("vista", "itinerary");
  return `${url.pathname}${url.search}`;
}

function lessonUrl(course: string, contentId: string): string {
  const url = new URL("/leccion.html", window.location.origin);
  url.searchParams.set("curso", course);
  url.searchParams.set("contenido", contentId);
  return `${url.pathname}${url.search}`;
}

function durationLabel(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  return remainingSeconds === 0
    ? `${minutes} min`
    : `${minutes}:${String(remainingSeconds).padStart(2, "0")} min`;
}

function renderTranscript(transcript: LessonTranscript | null): void {
  transcriptText.replaceChildren();
  transcriptFragments = transcript?.fragmentos ?? [];
  activeTranscriptIndex = null;
  const hasTimedFragments = transcriptFragments.length > 0;
  transcriptPanel.classList.toggle("lesson-transcript__panel--timed", hasTimedFragments);
  transcriptPanel.tabIndex = hasTimedFragments ? 0 : -1;
  transcriptHint.hidden = !hasTimedFragments;

  if (!transcript || (!hasTimedFragments && !transcript.texto.trim())) {
    transcriptEmpty.hidden = false;
    transcriptLanguage.hidden = true;
    updateActiveTranscript();
    return;
  }

  transcriptEmpty.hidden = true;
  transcriptLanguage.textContent = transcript.idioma.toUpperCase();
  transcriptLanguage.hidden = !transcript.idioma;

  if (!hasTimedFragments) {
    transcriptText.textContent = transcript.texto;
    updateActiveTranscript();
    return;
  }

  for (const [index, fragment] of transcriptFragments.entries()) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "lesson-transcript__fragment";
    row.dataset.fragmentIndex = String(index);
    row.disabled = !video.src;

    const timestamp = document.createElement("span");
    timestamp.className = "lesson-transcript__timestamp";
    timestamp.textContent = formatTranscriptTimestamp(fragment.tiempoInicio);

    const text = document.createElement("span");
    text.className = "lesson-transcript__fragment-copy";
    text.textContent = fragment.texto;

    row.append(timestamp, text);
    transcriptText.append(row);
  }
  updateActiveTranscript();
}

function updateActiveTranscript(): void {
  const nextActiveIndex = getActiveTranscriptIndex(transcriptFragments, video.currentTime);

  if (nextActiveIndex === activeTranscriptIndex) return;
  activeTranscriptIndex = nextActiveIndex;

  const rows = transcriptText.querySelectorAll<HTMLButtonElement>(".lesson-transcript__fragment");
  rows.forEach((row, index) => {
    if (index === nextActiveIndex) {
      row.setAttribute("aria-current", "time");
    } else {
      row.removeAttribute("aria-current");
    }
  });

  if (nextActiveIndex === null) return;
  const activeRow = rows[nextActiveIndex];
  if (!activeRow) return;

  const panelBounds = transcriptPanel.getBoundingClientRect();
  const rowBounds = activeRow.getBoundingClientRect();
  if (rowBounds.top < panelBounds.top) {
    transcriptPanel.scrollTop -= panelBounds.top - rowBounds.top;
  } else if (rowBounds.bottom > panelBounds.bottom) {
    transcriptPanel.scrollTop += rowBounds.bottom - panelBounds.bottom;
  }
}

function renderLesson(lesson: LessonDetails, lessonNumber?: number): void {
  loading.hidden = true;
  errorPanel.hidden = true;
  content.hidden = false;
  eyebrow.textContent = lessonNumber
    ? `LECCIÓN ${String(lessonNumber).padStart(2, "0")} · ${lesson.moduloTitulo}`
    : `LECCIÓN · ${lesson.moduloTitulo}`;
  title.textContent = lesson.titulo;
  if (lesson.duracionSegundos !== null && lesson.duracionSegundos > 0) {
    duration.textContent = durationLabel(lesson.duracionSegundos);
    duration.hidden = false;
  } else {
    duration.hidden = true;
  }
  back.href = courseId ? itineraryUrl(courseId) : "/cursos.html";
  currentVideoSource = null;
  savedProgressSecond = Math.max(0, Math.floor(lesson.progreso?.ultimoSegundoVisto ?? 0));
  lastProgressSent = savedProgressSecond;
  resumeApplied = savedProgressSecond <= 0;
  setProgressStatus(savedProgressSecond > 0
    ? `Tu avance está guardado · ${formatVideoTime(savedProgressSecond)}`
    : "", savedProgressSecond > 0);
  videoTestEntry.hidden = !lesson.videoUrl;
  if (courseId && lesson.contenidoId !== "preview") {
    const testUrl = new URL("/test.html", window.location.origin);
    testUrl.searchParams.set("curso", courseId);
    testUrl.searchParams.set("contenido", lesson.contenidoId);
    videoTestLink.href = `${testUrl.pathname}${testUrl.search}`;
  } else {
    videoTestLink.href = "/test.html?preview=1";
  }

  if (lesson.videoUrl) {
    try {
      const videoUrl = new URL(lesson.videoUrl, window.location.origin);
      if (videoUrl.protocol !== "http:" && videoUrl.protocol !== "https:") {
        throw new Error("URL de vídeo no permitida");
      }
      currentVideoSource = videoUrl.href;
      video.src = currentVideoSource;
      player.hidden = false;
      mediaStatus.hidden = true;
      video.load();
    } catch {
      showUnavailableVideo("La dirección del vídeo no es válida.", false);
    }
  } else {
    showUnavailableVideo("El vídeo de esta lección todavía no está disponible.");
  }

  renderTranscript(lesson.transcripcion);
}

transcriptText.addEventListener("click", (event) => {
  if (!(event.target instanceof Element)) return;
  const row = event.target.closest<HTMLButtonElement>("[data-fragment-index]");
  if (!row) return;

  const index = Number(row.dataset.fragmentIndex);
  const fragment = transcriptFragments[index];
  if (!Number.isInteger(index) || !fragment) return;

  video.currentTime = fragment.tiempoInicio;
  updateActiveTranscript();
});

function showUnavailableVideo(message: string, retryable = Boolean(currentVideoSource)): void {
  const savedAt = savedProgressSecond;
  video.removeAttribute("src");
  player.hidden = true;
  transcriptText.querySelectorAll<HTMLButtonElement>(".lesson-transcript__fragment")
    .forEach((row) => {
      row.disabled = true;
    });
  const copy = document.createElement("p");
  copy.textContent = savedAt > 0
    ? `${message} Tu avance quedó guardado hasta ${formatVideoTime(savedAt)}.`
    : `${message} Puedes volver al itinerario cuando quieras.`;
  const actions = document.createElement("div");
  actions.className = "lesson-media-status__actions";
  if (retryable && currentVideoSource) {
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "button button--primary";
    retry.textContent = "Reintentar";
    retry.addEventListener("click", () => {
      mediaStatus.hidden = true;
      player.hidden = false;
      resumeApplied = false;
      video.src = currentVideoSource!;
      video.load();
    });
    actions.append(retry);
  }
  if (courseId) {
    const itinerary = document.createElement("a");
    itinerary.className = "button button--secondary";
    itinerary.href = itineraryUrl(courseId);
    itinerary.textContent = "Volver al itinerario";
    actions.append(itinerary);
  }
  mediaStatus.replaceChildren(copy, actions);
  mediaStatus.hidden = false;
}

function formatVideoTime(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

function setProgressStatus(message: string, saved = false): void {
  progressStatus.textContent = message;
  progressStatus.hidden = !message;
  progressStatus.classList.toggle("is-saved", saved);
}

async function saveVideoProgress(keepalive = false): Promise<void> {
  if (preview || !courseId || !contentId || !progressToken || !Number.isFinite(video.currentTime)) return;
  const second = Math.max(0, Math.floor(video.currentTime));
  if (second === 0 || second === lastProgressSent) return;
  lastProgressSent = second;
  try {
    const response = await fetch(
      `/api/courses/${encodeURIComponent(courseId)}/lessons/${encodeURIComponent(contentId)}/progress`,
      {
        method: "PUT",
        headers: { Authorization: `Bearer ${progressToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ segundo: second }),
        ...(keepalive ? { keepalive: true } : {}),
      },
    );
    if (!response.ok) throw new Error("avance");
    const result = await response.json().catch(() => ({})) as { ultimoSegundoVisto?: number };
    savedProgressSecond = Number.isInteger(result.ultimoSegundoVisto) ? result.ultimoSegundoVisto! : second;
    setProgressStatus(`Tu avance está guardado · ${formatVideoTime(savedProgressSecond)}`, true);
  } catch {
    lastProgressSent = Math.min(lastProgressSent, savedProgressSecond);
    setProgressStatus(savedProgressSecond > 0
      ? `Sin conexión. Tu último avance guardado es ${formatVideoTime(savedProgressSecond)}.`
      : "Sin conexión. El avance se guardará cuando vuelva la conexión.");
  }
}

function setNavigationStatus(message: string): void {
  navigation.hidden = false;
  navigationStatus.textContent = message;
  navigationStatus.hidden = false;
}

async function loadNavigation(token: string, lesson: LessonDetails): Promise<void> {
  if (!courseId || preview) return;

  const response = await fetch(`/api/courses/${encodeURIComponent(courseId)}/itinerary`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (response.status === 401) throw new SessionExpiredError();
  const result = await response.json().catch(() => ({})) as ItineraryResponse;
  if (!response.ok) throw new Error(result.error ?? "No se pudo cargar la navegación del itinerario.");

  const videos = (result.modulos ?? [])
    .flatMap((module) => module.contenidos ?? [])
    .filter((item) => item.tipo === "video");
  const currentIndex = videos.findIndex((item) => item.id === lesson.contenidoId);
  if (currentIndex < 0) {
    setNavigationStatus("No se encontraron otras lecciones en el itinerario.");
    return;
  }

  const previousLesson = videos[currentIndex - 1];
  const nextLesson = videos[currentIndex + 1];
  if (previousLesson) {
    previous.href = lessonUrl(courseId, previousLesson.id);
    previousTitle.textContent = previousLesson.titulo;
    previous.hidden = false;
  }
  if (nextLesson) {
    next.href = lessonUrl(courseId, nextLesson.id);
    nextTitle.textContent = nextLesson.titulo;
    next.hidden = false;
  }
  navigation.hidden = !previousLesson && !nextLesson;
}

class SessionExpiredError extends Error {}

async function loadRealLesson(): Promise<void> {
  if (!courseId || !contentId || !/^\d{1,19}$/.test(courseId) || !/^\d{1,19}$/.test(contentId)) {
    setError("Faltan los identificadores válidos del curso y la lección.", {
      title: "No se indicó una lección válida",
    });
    return;
  }

  let token: string | null;
  try {
    token = window.sessionStorage.getItem("480_access_token");
  } catch {
    setError("No se pudo acceder a la sesión. Inicia sesión de nuevo.", { expired: true });
    return;
  }
  if (!token) {
    setError("Necesitas iniciar sesión para ver esta lección.", { expired: true });
    return;
  }
  progressToken = token;

  let response: Response;
  try {
    response = await fetch(
      `/api/courses/${encodeURIComponent(courseId)}/lessons/${encodeURIComponent(contentId)}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
  } catch {
    setError("Comprueba la conexión con el servidor e inténtalo de nuevo.", {
      title: "No se pudo conectar",
    });
    return;
  }
  if (response.status === 401) {
    try {
      window.sessionStorage.removeItem("480_access_token");
    } catch {
      // La sesión queda inválida en el servidor aunque el almacenamiento local no esté disponible.
    }
    setError("Tu sesión ha caducado. Inicia sesión de nuevo para continuar.", { expired: true });
    return;
  }

  const result = await response.json().catch(() => ({})) as LessonResponse;
  if (response.status === 403) {
    setError("No tienes una matrícula autorizada para acceder a este curso.", {
      title: "Acceso no autorizado",
    });
    return;
  }
  if (response.status === 404) {
    setError(result.error ?? "No se encontró esta lección en el curso.", {
      title: "Lección no disponible",
    });
    return;
  }
  if (!response.ok) {
    setError(result.error ?? "El servidor no pudo cargar la lección.", {
      title: "Error del servidor",
    });
    return;
  }
  if (!result.leccion) {
    setError("El servidor devolvió datos de lección incompletos.", {
      title: "No se pudo cargar la lección",
    });
    return;
  }

  renderLesson(result.leccion);
  if (video.hasAttribute("src")) {
    initializeVideoQuiz({ video, courseId, contentId, token });
  }
  try {
    await loadNavigation(token, result.leccion);
  } catch (error) {
    if (error instanceof SessionExpiredError) {
      try {
        window.sessionStorage.removeItem("480_access_token");
      } catch {
        // La sesión queda inválida en el servidor aunque el almacenamiento local no esté disponible.
      }
      setError("Tu sesión ha caducado. Inicia sesión de nuevo para continuar.", { expired: true });
      return;
    }
    setNavigationStatus("No se pudo cargar la navegación entre lecciones.");
  }
}

video.addEventListener("loadedmetadata", () => {
  if (!resumeApplied && savedProgressSecond > 0 &&
      (!Number.isFinite(video.duration) || savedProgressSecond < video.duration - 2)) {
    video.currentTime = savedProgressSecond;
  }
  resumeApplied = true;
});
video.addEventListener("timeupdate", () => {
  updateActiveTranscript();
  if (Math.abs(Math.floor(video.currentTime) - lastProgressSent) >= 15) void saveVideoProgress();
});
video.addEventListener("pause", () => void saveVideoProgress());
video.addEventListener("seeked", () => void saveVideoProgress());
window.addEventListener("pagehide", () => void saveVideoProgress(true));
video.addEventListener("error", () => {
  void saveVideoProgress(true);
  showUnavailableVideo("La conexión va lenta o no se pudo cargar el vídeo.");
});

for (const eventName of [
  "loadedmetadata",
  "durationchange",
  "play",
  "pause",
  "seeking",
  "seeked",
  "ended",
]) {
  video.addEventListener(eventName, updateActiveTranscript);
}

// Poner el vídeo en un punto: lo pide el Tutor IA (enlace «minuto 37:00») o la URL (?t=2220).
function goToSecond(seconds: number, play: boolean): void {
  if (player.hidden || !Number.isFinite(seconds) || seconds < 0) return;
  const seek = () => {
    video.currentTime = Number.isFinite(video.duration) ? Math.min(seconds, video.duration) : seconds;
    updateActiveTranscript();
    if (play) void video.play().catch(() => undefined); // el navegador puede pedir un clic antes
    player.scrollIntoView({ behavior: "smooth", block: "center" });
  };
  if (video.readyState >= HTMLMediaElement.HAVE_METADATA) seek();
  else video.addEventListener("loadedmetadata", seek, { once: true });
}

document.addEventListener("tutor:ir-al-minuto", (event) => {
  goToSecond(Number((event as CustomEvent<{ segundos?: number }>).detail?.segundos), true);
});

const startAt = Number(params.get("t"));
if (params.has("t") && Number.isFinite(startAt)) {
  video.addEventListener("loadedmetadata", () => goToSecond(startAt, true), { once: true });
}

if (preview) {
  renderLesson(DEMO_LESSON, 5);
} else {
  void loadRealLesson();
}
