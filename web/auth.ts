import type { EstadoMascota } from "./mascota.js";
import { Locutor, activarCapturaVoz, dividirEnFrases, grabarFrase, mensajeErrorMicrofono, type Grabacion } from "./voz-local.js";
import { anadirClipsAlResultado } from "./reels-resultado.js";

type AuthResponse = {
  usuario: {
    nombreCompleto: string;
    correo: string;
  };
  token?: string;
  error?: string;
};

type Course = {
  id: string;
  titulo: string;
  descripcion: string | null;
  categoria?: string | null;
  nivel?: string | null;
  portadaUrl?: string | null;
  modulos: number;
  videos: number;
  estado?: "activo" | "finalizado";
  progreso?: number;
  evaluacionInicialCompletada?: boolean;
  cursoSuperado?: boolean;
};

type CourseListResponse = {
  cursos: Course[];
  error?: string;
};

type ItineraryContent = {
  id: string; titulo: string; tipo: string; url: string | null;
  duracionSegundos: number | null; orden: number; estado: string; porcentaje: number;
};
type ItineraryModule = {
  id: string; titulo: string; descripcion: string | null; orden: number;
  contenidos: ItineraryContent[];
  evaluaciones: Array<{ id: string; contenidoId: string | null; tipo: string; titulo: string; estado: string }>;
};
type ItineraryResponse = {
  curso: { id: string; titulo: string; descripcion: string | null } | null;
  modulos: ItineraryModule[];
  examenFinal?: { id: string | null; titulo: string | null; disponible: boolean; superado: boolean } | null;
  evaluacionInicialPendiente?: boolean;
  error?: string;
};
type InitialAssessmentQuestion = {
  id: string; enunciado: string; tipoInteraccion: string | null;
  moduloTitulo: string; contenidoTitulo: string;
  estimulo: { codigo?: string; nota?: string } | null;
  respuesta: string | null; canal: "texto" | "voz" | null;
};
type InitialAssessmentSession = {
  intentoId: string;
  evaluacion: { id: string; titulo: string; descripcion?: string | null; totalPreguntas?: number };
  preguntas: InitialAssessmentQuestion[];
};

type CourseTab = "available" | "enrolled";

type CoursePageView = "detail" | "assessment" | "itinerary";
type CourseOverviewModule = {
  id: string; titulo: string; descripcion: string | null; orden: number;
  totalContenidos: number; contenidosCompletados: number;
};
type CourseOverviewResponse = {
  curso: Course;
  diagnosticoInicialCompletado: boolean;
  examenFinalConfigurado: boolean;
  modulos: CourseOverviewModule[];
  error?: string;
};

const currentPage = document.body.dataset.page ?? "login";

function goToCourse(course: Course, view: CoursePageView): void {
  try {
    window.sessionStorage.setItem("480_selected_course", JSON.stringify(course));
  } catch {
    // El identificador también viaja en la URL; si no se puede guardar, el detalle se recupera desde el catálogo.
  }
  const url = new URL("/curso.html", window.location.origin);
  url.searchParams.set("id", course.id);
  url.searchParams.set("vista", view);
  window.location.assign(url);
}

function setInitialAssessmentCompleted(course: Course, completed: boolean): void {
  course.evaluacionInicialCompletada = completed;
  try {
    const stored = window.sessionStorage.getItem("480_selected_course");
    if (!stored) return;
    const selected = JSON.parse(stored) as Course;
    if (selected.id === course.id) {
      selected.evaluacionInicialCompletada = completed;
      window.sessionStorage.setItem("480_selected_course", JSON.stringify(selected));
    }
  } catch {
    // El estado del servidor sigue siendo la fuente de verdad si el almacenamiento no está disponible.
  }
}

const byId = <T extends HTMLElement>(id: string): T => {
  const element = document.getElementById(id);
  if (element) return element as T;
  const detached = detachedElements.get(id);
  if (detached) return detached as unknown as T;

  // El controlador es compartido; las vistas de otras rutas pueden no estar en este documento.
  const formIds = new Set(["login-form", "register-step-one", "register-step-two"]);
  const inputIds = new Set([
    "login-email", "login-password", "register-name", "register-email",
    "register-password", "register-age", "register-consent",
    "course-search",
  ]);
  const selectIds = new Set(["course-level"]);
  const buttonIds = new Set([
    "mode-login", "mode-register", "login-submit", "back-to-step-one",
    "register-submit", "logout-button", "itinerary-back", "assessment-exit",
    "assessment-view-itinerary", "assessment-retry", "assessment-previous", "assessment-next",
    "assessment-read-question", "assessment-write-toggle", "course-detail-back", "course-detail-action",
    "assessment-start-voice", "assessment-start-text", "assessment-start-final",
  ]);
  const tag = formIds.has(id) ? "form" : inputIds.has(id) ? "input" : selectIds.has(id) ? "select" : buttonIds.has(id) ? "button" : "div";
  const placeholder = document.createElement(tag);
  detachedElements.set(id, placeholder);
  return placeholder as unknown as T;
};

const detachedElements = new Map<string, HTMLElement>();

const loginModeButton = byId<HTMLButtonElement>("mode-login");
const registerModeButton = byId<HTMLButtonElement>("mode-register");
const loginView = byId<HTMLElement>("login-view");
const registerView = byId<HTMLElement>("register-view");
const successView = byId<HTMLElement>("success-view");
const authHeading = document.querySelector<HTMLElement>(".auth-heading");
const modeSwitch = document.querySelector<HTMLElement>(".mode-switch");
const authShell = document.querySelector<HTMLElement>(".auth-shell");
const authPanel = document.querySelector<HTMLElement>(".auth-panel");
const privacyNote = byId<HTMLElement>("privacy-note");
const authTitle = byId<HTMLHeadingElement>("auth-title");
const authDescription = byId<HTMLParagraphElement>("auth-description");
const stepOneForm = byId<HTMLFormElement>("register-step-one");
const stepTwoForm = byId<HTMLFormElement>("register-step-two");
const stepProgress = byId<HTMLDivElement>("step-progress");
const stepProgressFill = byId<HTMLSpanElement>("step-progress-fill");
const stepLabel = byId<HTMLSpanElement>("step-label");
const stepName = byId<HTMLSpanElement>("step-name");
const ageInput = byId<HTMLInputElement>("register-age");
const loginForm = byId<HTMLFormElement>("login-form");
const dashboardTitle = byId<HTMLHeadingElement>("dashboard-title");
const dashboardCopy = byId<HTMLParagraphElement>("dashboard-copy");
const courseSearch = byId<HTMLInputElement>("course-search");
const courseFilters = byId<HTMLElement>("course-filters");
const courseCategories = byId<HTMLDivElement>("course-categories");
const courseLevel = byId<HTMLSelectElement>("course-level");
const courseList = byId<HTMLDivElement>("course-list");
const courseStatus = byId<HTMLParagraphElement>("course-status");
const courseLoadingSkeleton = byId<HTMLElement>("course-loading-skeleton");
const coursePanel = byId<HTMLElement>("course-panel");
const courseSectionTitle = byId<HTMLHeadingElement>("course-section-title");
const courseSectionCopy = byId<HTMLParagraphElement>("course-section-copy");
const courseTabs = Array.from(
  document.querySelectorAll<HTMLButtonElement>("[data-course-tab]"),
);
const courseTabBar = courseTabs[0]?.parentElement as HTMLElement | undefined;
const itineraryView = byId<HTMLElement>("itinerary-view");
const courseDetailView = byId<HTMLElement>("course-detail-view");
const courseHeaderContext = byId<HTMLElement>("course-header-context");
const courseDetailTitle = byId<HTMLHeadingElement>("course-detail-title");
const courseDetailStatus = byId<HTMLParagraphElement>("course-detail-status");
const courseDetailBack = byId<HTMLButtonElement>("course-detail-back");
const courseDetailState = byId<HTMLElement>("course-detail-state");
const courseDetailDescription = byId<HTMLParagraphElement>("course-detail-description");
const courseDetailMeta = byId<HTMLParagraphElement>("course-detail-meta");
const courseDetailImage = byId<HTMLImageElement>("course-detail-image");
const courseDetailProgress = byId<HTMLElement>("course-detail-progress");
const courseDetailProgressLabel = byId<HTMLElement>("course-detail-progress-label");
const courseDetailProgressValue = byId<HTMLElement>("course-detail-progress-value");
const courseDetailProgressTrack = byId<HTMLDivElement>("course-detail-progress-track");
const courseDetailProgressFill = byId<HTMLSpanElement>("course-detail-progress-fill");
const courseDetailFinalStatus = byId<HTMLParagraphElement>("course-detail-final-status");
const courseDetailCertificate = byId<HTMLAnchorElement>("course-detail-certificate");
const courseDetailNextCopy = byId<HTMLParagraphElement>("course-detail-next-copy");
const courseDetailAction = byId<HTMLButtonElement>("course-detail-action");
const courseDetailModules = byId<HTMLOListElement>("course-detail-modules");
const courseDetailModuleCount = byId<HTMLElement>("course-detail-module-count");
const courseDetailModulesDisclosure = byId<HTMLDetailsElement>("course-detail-modules-disclosure");
const itineraryTitle = byId<HTMLHeadingElement>("itinerary-title");
const itineraryDescription = byId<HTMLParagraphElement>("itinerary-description");
const itinerarySummary = byId<HTMLDivElement>("itinerary-summary");
const itineraryStatus = byId<HTMLParagraphElement>("itinerary-status");
const itineraryTree = byId<HTMLDivElement>("itinerary-tree");
const itineraryCurrentPanel = byId<HTMLElement>("itinerary-current-panel");
const itineraryBack = byId<HTMLButtonElement>("itinerary-back");
const assessmentView = byId<HTMLElement>("assessment-view");
const assessmentActive = byId<HTMLElement>("assessment-active");
const assessmentCourseTitle = byId<HTMLElement>("assessment-course-title");
const assessmentQuestion = byId<HTMLDivElement>("assessment-question");
const assessmentMessage = byId<HTMLParagraphElement>("assessment-message");
const assessmentStepLabel = byId<HTMLElement>("assessment-step-label");
const assessmentStepPercent = byId<HTMLElement>("assessment-step-percent");
const assessmentProgressTrack = byId<HTMLDivElement>("assessment-progress-track");
const assessmentProgressFill = byId<HTMLSpanElement>("assessment-progress-fill");
const assessmentPrevious = byId<HTMLButtonElement>("assessment-previous");
const assessmentNext = byId<HTMLButtonElement>("assessment-next");
const assessmentComplete = byId<HTMLElement>("assessment-complete");
const assessmentCertificatePanel = byId<HTMLElement>("assessment-certificate-panel");
const assessmentCertificateLink = byId<HTMLAnchorElement>("assessment-certificate-link");
const assessmentResultCopy = byId<HTMLElement>("assessment-result-copy");
const assessmentOrderCopy = byId<HTMLElement>("assessment-order-copy");
const assessmentMasteredWrap = byId<HTMLElement>("assessment-mastered-wrap");
const assessmentMasteredList = byId<HTMLUListElement>("assessment-mastered-list");
const assessmentExit = byId<HTMLButtonElement>("assessment-exit");
const assessmentViewItinerary = byId<HTMLButtonElement>("assessment-view-itinerary");
const assessmentRetry = byId<HTMLButtonElement>("assessment-retry");
const assessmentIntroScreen = byId<HTMLElement>("assessment-intro-screen");
const assessmentIntroKicker = byId<HTMLElement>("assessment-intro-kicker");
const assessmentIntroTitle = byId<HTMLHeadingElement>("assessment-intro-title");
const assessmentIntroCopy = byId<HTMLElement>("assessment-intro-copy");
const assessmentIntroNote = byId<HTMLElement>("assessment-intro-note");
const assessmentIntroPrivacy = byId<HTMLElement>("assessment-intro-privacy");
const assessmentStartVoice = byId<HTMLButtonElement>("assessment-start-voice");
const assessmentStartText = byId<HTMLButtonElement>("assessment-start-text");
const assessmentStartFinal = byId<HTMLButtonElement>("assessment-start-final");
const assessmentHostMascot = byId<HTMLElement>("assessment-host-mascot");
const assessmentHostMessage = byId<HTMLElement>("assessment-host-message");
const assessmentHostState = byId<HTMLElement>("assessment-host-state");
const assessmentTranscript = byId<HTMLElement>("assessment-transcript");
const assessmentReadQuestion = byId<HTMLButtonElement>("assessment-read-question");
const assessmentCompleteMascot = byId<HTMLElement>("assessment-complete-mascot");
const assessmentCompleteMessage = byId<HTMLElement>("assessment-complete-message");
const assessmentResultRoute = byId<HTMLElement>("assessment-result-route");
const assessmentResultRouteSummary = byId<HTMLElement>("assessment-result-route-summary");
const assessmentResultRouteNext = byId<HTMLElement>("assessment-result-route-next");
const assessmentResultRouteModules = byId<HTMLOListElement>("assessment-result-route-modules");
const assessmentMascotFaces = [
  assessmentHostMascot.querySelector<HTMLImageElement>("img"),
  assessmentCompleteMascot.querySelector<HTMLImageElement>("img"),
];
assessmentReadQuestion.hidden = typeof Audio === "undefined";

function setAssessmentMascotState(state: EstadoMascota): void {
  const imageByState: Record<EstadoMascota, string> = {
    reposo: "tutor-reposo.png",
    escuchando: "tutor-escuchando.png",
    pensando: "tutor-pensando.png",
    hablando: "tutor-hablando.png",
  };
  for (const image of assessmentMascotFaces) {
    if (image) image.src = `/assets/${imageByState[state]}`;
  }
  assessmentHostState.textContent = ({
    reposo: "Te escucho cuando quieras responder",
    escuchando: "Te estoy escuchando…",
    pensando: activeAssessmentKind === "final" ? "Estoy revisando tus respuestas…" : "Estoy preparando tu recorrido…",
    hablando: "Te estoy haciendo la pregunta…",
  } satisfies Record<EstadoMascota, string>)[state];
}

const assessmentLocutor = new Locutor(async (frase) => {
  if (!accessToken) throw new Error("Sesión no disponible");
  const response = await fetch("/api/tutor/voz/hablar", {
    method: "POST",
    headers: { Authorization: "Bearer " + accessToken, "Content-Type": "application/json" },
    body: JSON.stringify({ texto: frase }),
  });
  if (!response.ok) throw new Error("voz " + response.status);
  return response.blob();
});
let assessmentVoiceServerAvailable: boolean | null = null;
let assessmentVoiceToken: string | null = null;
let assessmentSpeechTurn = 0;

function stopAssessmentSpeech(): void {
  assessmentSpeechTurn++;
  assessmentLocutor.callar();
  window.speechSynthesis?.cancel();
}

async function readAssessmentQuestion(): Promise<void> {
  const question = activeAssessment?.preguntas[activeAssessmentQuestionIndex];
  if (!question) return;
  const turn = ++assessmentSpeechTurn;
  assessmentLocutor.callar();
  window.speechSynthesis?.cancel();
  const text = question.contenidoTitulo + ". " + (question.estimulo?.codigo ? "Observa el ejemplo. " : "") + question.enunciado;
  if (accessToken && assessmentVoiceToken !== accessToken) {
    assessmentVoiceToken = accessToken;
    assessmentVoiceServerAvailable = null;
  }
  if (accessToken && assessmentVoiceServerAvailable === null) {
    try {
      const response = await fetch("/api/tutor/voz", { headers: { Authorization: "Bearer " + accessToken } });
      const payload = await response.json().catch(() => ({})) as { disponible?: boolean };
      if (turn !== assessmentSpeechTurn) return;
      assessmentVoiceServerAvailable = response.ok && payload.disponible === true;
    } catch {
      if (turn !== assessmentSpeechTurn) return;
      assessmentVoiceServerAvailable = false;
    }
  }
  if (turn !== assessmentSpeechTurn) return;
  if (!assessmentVoiceServerAvailable) {
    setAssessmentMascotState("reposo");
    assessmentHostMessage.textContent = "Ahora mismo no está disponible mi voz. Puedes leer la pregunta en pantalla.";
    return;
  }
  const completed = await assessmentLocutor.leer(dividirEnFrases(text), () => setAssessmentMascotState("hablando"));
  if (turn !== assessmentSpeechTurn) return;
  setAssessmentMascotState("reposo");
  if (!completed) assessmentHostMessage.textContent = "No he podido reproducir la pregunta. Puedes leerla en pantalla e intentarlo de nuevo.";
}

async function servicioDeVozDisponible(): Promise<boolean> {
  if (!accessToken) return false;
  if (assessmentVoiceToken !== accessToken) {
    assessmentVoiceToken = accessToken;
    assessmentVoiceServerAvailable = null;
  }
  if (assessmentVoiceServerAvailable !== null) return assessmentVoiceServerAvailable;
  try {
    const response = await fetch("/api/tutor/voz", {
      headers: { Authorization: "Bearer " + accessToken },
    });
    const payload = await response.json().catch(() => ({})) as { disponible?: boolean };
    assessmentVoiceServerAvailable = response.ok && payload.disponible === true;
  } catch {
    assessmentVoiceServerAvailable = false;
  }
  return assessmentVoiceServerAvailable;
}

assessmentReadQuestion.addEventListener("click", readAssessmentQuestion);

let accessToken: string | null = null;
let activeCourseTab: CourseTab = "available";
let courseSearchTimer: number | undefined;
let activeCourseRequest: AbortController | null = null;
let renderedCourseListKey = "";
const courseCache: Record<CourseTab, Course[] | null> = { available: null, enrolled: null };
let selectedCourseCategory = "";
let activeAssessmentCourse: Course | null = null;
let activeAssessment: InitialAssessmentSession | null = null;
let activeAssessmentKind: "inicial" | "final" = "inicial";
let assessmentInputPreference: "voz" | "texto" = "voz";
let activeAssessmentQuestionIndex = 0;
const pendingAssessmentAnswers = new Map<string, Promise<void>>();
let assessmentSaveTimer: number | undefined;
type VoiceRecognitionResult = ArrayLike<{ transcript: string }> & { isFinal?: boolean };
type VoiceRecognition = {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((event: { results: ArrayLike<VoiceRecognitionResult> }) => void) | null;
  onerror: ((event: { error?: string; message?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void; stop(): void;
};
type VoiceRecognitionConstructor = new () => VoiceRecognition;
let activeVoiceRecognition: VoiceRecognition | null = null;
let activeAssessmentRecording: Grabacion | null = null;
let assessmentRecordingStarting = false;
let stopAssessmentRecordingAfterStart = false;
let assessmentCaptureTurn = 0;

function showMessage(id: string, message: string): void {
  const element = byId<HTMLParagraphElement>(id);
  element.textContent = message;
  element.hidden = message.length === 0;
}

const fieldErrorPairs = [
  ["login-email", "login-email-error"],
  ["login-password", "login-password-error"],
  ["register-name", "register-name-error"],
  ["register-email", "register-email-error"],
  ["register-password", "register-password-error"],
  ["register-age", "register-age-error"],
  ["register-consent", "register-consent-error"],
] as const;

function setFieldError(inputId: string, errorId: string, message: string): void {
  const input = byId<HTMLInputElement>(inputId);
  const error = byId<HTMLElement>(errorId);
  input.setAttribute("aria-invalid", String(Boolean(message)));
  error.textContent = message;
  error.hidden = !message;
}

function clearFieldErrors(): void {
  for (const [inputId, errorId] of fieldErrorPairs) setFieldError(inputId, errorId, "");
}

function clearMessages(): void {
  for (const id of [
    "login-message",
    "register-step-one-message",
    "register-step-two-message",
  ]) {
    showMessage(id, "");
  }
  clearFieldErrors();
}

function setMode(mode: "login" | "register"): void {
  successView.hidden = true;
  authHeading?.removeAttribute("hidden");
  modeSwitch?.removeAttribute("hidden");
  privacyNote.hidden = false;
  authShell?.classList.remove("auth-shell--dashboard");
  authPanel?.classList.remove("auth-panel--dashboard");
  authShell?.classList.toggle("auth-shell--register", mode === "register");
  loginView.hidden = mode !== "login";
  registerView.hidden = mode !== "register";
  loginModeButton.classList.toggle("is-active", mode === "login");
  registerModeButton.classList.toggle("is-active", mode === "register");
  loginModeButton.setAttribute("aria-pressed", String(mode === "login"));
  registerModeButton.setAttribute("aria-pressed", String(mode === "register"));
  loginModeButton.disabled = false;
  registerModeButton.disabled = false;
  authTitle.textContent = mode === "login" ? "Vuelve a conectar." : "Crea tu cuenta";
  authDescription.textContent =
    mode === "login"
      ? "Inicia sesión para continuar tu itinerario."
      : "Solo necesitamos unos datos para empezar.";
  clearMessages();
}

function setRegistrationStep(step: 1 | 2): void {
  stepOneForm.hidden = step !== 1;
  stepTwoForm.hidden = step !== 2;
  if (authShell?.classList.contains("auth-shell--register")) {
    authTitle.textContent = step === 1 ? "Crea tu cuenta" : "Completa tu perfil";
    authDescription.textContent =
      step === 1
        ? "Solo necesitamos unos datos para empezar."
        : "Indica tu edad y revisa cómo se usarán tus datos para adaptar el itinerario.";
  }
  stepLabel.textContent = `Paso ${step} de 2`;
  stepName.textContent = step === 1 ? "Tus datos" : "Edad y privacidad";
  stepProgress.setAttribute("aria-label", `Paso ${step} de 2`);
  stepProgress.setAttribute("aria-valuenow", String(step));
  stepProgress.classList.toggle("is-complete", step === 2);
  clearMessages();
  const focusTarget = step === 1 ? "register-name" : "register-age";
  window.setTimeout(() => byId<HTMLInputElement>(focusTarget).focus(), 0);
}

async function postAuth(path: "login" | "register", payload: unknown): Promise<AuthResponse> {
  const response = await fetch(`/api/auth/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const result = (await response.json().catch(() => ({}))) as Partial<AuthResponse>;
  if (!response.ok) {
    throw new Error(result.error ?? "No se pudo completar la solicitud. Inténtalo de nuevo.");
  }
  return result as AuthResponse;
}

function saveSession(token: string): void {
  try {
    window.sessionStorage.setItem("480_access_token", token);
  } catch {
    // La autenticación termina correctamente aunque el navegador bloquee el almacenamiento de sesión.
  }
}

function expireSession(): void {
  try {
    window.sessionStorage.removeItem("480_access_token");
  } catch {
    // La sesión también se borra de la memoria de esta página.
  }
  accessToken = null;
  if (currentPage !== "login") {
    window.location.replace("/index.html?sesion=expirada");
    return;
  }
  setMode("login");
  showMessage("login-message", "Tu sesión ha caducado. Inicia sesión de nuevo.");
}

function showSuccess(result: AuthResponse, created: boolean): void {
  accessToken = result.token ?? accessToken;
  if (result.token) saveSession(result.token);
  if (currentPage === "login") {
    window.location.replace("/cursos.html");
    return;
  }
  loginView.hidden = true;
  registerView.hidden = true;
  successView.hidden = false;
  authHeading?.setAttribute("hidden", "true");
  modeSwitch?.setAttribute("hidden", "true");
  privacyNote.hidden = true;
  authShell?.classList.add("auth-shell--dashboard");
  authPanel?.classList.add("auth-panel--dashboard");
  loginModeButton.setAttribute("aria-pressed", "false");
  registerModeButton.setAttribute("aria-pressed", "false");
  loginModeButton.classList.remove("is-active");
  registerModeButton.classList.remove("is-active");
  loginModeButton.disabled = true;
  registerModeButton.disabled = true;
  authTitle.textContent = created ? "Cuenta creada" : "Sesión iniciada";
  authDescription.textContent = "";
  dashboardTitle.textContent = "Elige tu próximo aprendizaje";
  dashboardTitle.tabIndex = -1;
  dashboardCopy.textContent = created
    ? "Tu cuenta está lista. Elige un curso para empezar."
    : "Explora el catálogo y continúa tu aprendizaje a tu ritmo.";
  activeCourseTab = "available";
  if (currentPage !== "curso") courseSearch.value = "";
  selectCourseTab("available", false);
  if (currentPage === "cursos") {
    void loadCourses();
    void updateDashboardSummary();
  }
  if (currentPage === "curso") void restoreSelectedCourse();
  dashboardTitle.focus();
}

function selectCourseTab(tab: CourseTab, reload = true): void {
  activeCourseTab = tab;
  for (const button of courseTabs) {
    const selected = button.dataset.courseTab === tab;
    button.classList.toggle("is-active", selected);
    button.setAttribute("aria-selected", String(selected));
    button.tabIndex = selected ? 0 : -1;
  }

  const enrolled = tab === "enrolled";
  courseFilters.hidden = enrolled;
  coursePanel.setAttribute("aria-labelledby", enrolled ? "tab-enrolled" : "tab-available");
  courseSectionTitle.textContent = enrolled
    ? "Sigue con lo que estás aprendiendo."
    : "Encuentra tu próximo curso.";
  courseSectionCopy.textContent = enrolled
    ? "Filtra tus cursos por título o descripción."
    : "Busca en el catálogo por título o descripción.";
  courseSearch.placeholder = enrolled ? "Buscar mis cursos" : "Buscar cursos";
  courseSearch.setAttribute(
    "aria-label",
    enrolled ? "Filtrar mis cursos por título o descripción" : "Filtrar cursos por título o descripción",
  );

  if (reload) void loadCourses();
}

function setCourseStatus(message: string, isError = false): void {
  courseStatus.textContent = message;
  courseStatus.setAttribute("role", isError ? "alert" : "status");
}

function renderEmptyState(query: string): void {
  const empty = document.createElement("div");
  empty.className = "course-empty";
  const title = document.createElement("h4");
  const copy = document.createElement("p");

  if (query) {
    title.textContent = "No encontramos cursos.";
    copy.textContent = `Prueba otra búsqueda para «${query}».`;
  } else if (selectedCourseCategory || courseLevel.value) {
    title.textContent = "No hay cursos con estos filtros.";
    copy.textContent = "Prueba otra categoría o nivel, o limpia los filtros para ver todo el catálogo.";
    const clear = document.createElement("button");
    clear.type = "button";
    clear.className = "text-button course-empty__action";
    clear.textContent = "Limpiar filtros";
    clear.addEventListener("click", () => {
      selectedCourseCategory = "";
      courseLevel.value = "";
      courseSearch.value = "";
      void loadCourses();
    });
    empty.append(title, copy, clear);
    courseList.append(empty);
    return;
  } else if (activeCourseTab === "enrolled") {
    title.textContent = "Aún no tienes cursos inscritos.";
    copy.textContent = "Explora el catálogo y encontrarás aquí los cursos que elijas.";
    const explore = document.createElement("button");
    explore.type = "button";
    explore.className = "text-button course-empty__action";
    explore.textContent = "Ver cursos disponibles";
    explore.addEventListener("click", () => selectCourseTab("available"));
    empty.append(title, copy, explore);
    courseList.append(empty);
    return;
  } else {
    title.textContent = "Aún no hay cursos disponibles.";
    copy.textContent = "El catálogo está vacío en este momento; no hay cursos ocultos.";
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "button button--primary course-empty__retry";
    retry.textContent = "Volver a intentarlo";
    retry.addEventListener("click", () => {
      courseCache.available = null;
      void loadCourses();
    });
    empty.append(title, copy, retry);
    courseList.append(empty);
    return;
  }

  empty.append(title, copy);
  courseList.append(empty);
}

function renderCourse(course: Course): HTMLElement {
  const card = document.createElement("article");
  card.className = "course-card";

  const cover = document.createElement("div");
  cover.className = "course-card__cover";
  if (course.portadaUrl && course.portadaUrl.startsWith("/") && !course.portadaUrl.startsWith("//")) {
    const image = document.createElement("img");
    image.src = course.portadaUrl;
    image.alt = "";
    image.loading = "lazy";
    cover.append(image);
  } else {
    cover.classList.add("course-card__cover--empty");
    cover.setAttribute("aria-hidden", "true");
  }

  const top = document.createElement("div");
  top.className = "course-card__top";
  const badge = document.createElement("span");
  badge.className = "course-badge";
  badge.textContent = course.categoria || (activeCourseTab === "enrolled"
    ? course.estado === "finalizado" ? "Finalizado" : "En curso"
    : "Disponible");
  top.append(badge);

  const title = document.createElement("h4");
  title.className = "course-card__title";
  title.textContent = course.titulo;
  const description = document.createElement("p");
  description.className = "course-card__description";
  description.textContent = course.descripcion ?? "";
  description.hidden = !course.descripcion;

  const meta = document.createElement("p");
  meta.className = "course-card__meta";
  meta.textContent = [
    course.nivel,
    `${course.modulos} ${course.modulos === 1 ? "módulo" : "módulos"}`,
    course.videos ? `${course.videos} ${course.videos === 1 ? "vídeo" : "vídeos"}` : "",
  ].filter(Boolean).join(" · ");

  const details = document.createElement("div");
  details.className = "course-card__details";
  details.append(top, title, description, meta);
  const completedCourse = activeCourseTab === "enrolled" && (course.cursoSuperado === true || course.estado === "finalizado");
  if (completedCourse) {
    const completed = document.createElement("p");
    completed.className = "course-completed";
    completed.setAttribute("role", "status");
    completed.textContent = "✓ Curso completo";
    details.append(completed);
  } else if (activeCourseTab === "enrolled") {
    const percent = Math.max(0, Math.min(100, course.progreso ?? 0));
    const progress = document.createElement("div");
    progress.className = "course-progress";
    const progressHeading = document.createElement("div");
    progressHeading.className = "course-progress__heading";
    const progressLabel = document.createElement("span");
    progressLabel.textContent = "Tu progreso";
    const progressValue = document.createElement("span");
    progressValue.textContent = `${percent}%`;
    progressHeading.append(progressLabel, progressValue);
    const track = document.createElement("div");
    track.className = "course-progress__track";
    track.setAttribute("role", "progressbar");
    track.setAttribute("aria-label", `Progreso en ${course.titulo}`);
    track.setAttribute("aria-valuemin", "0");
    track.setAttribute("aria-valuemax", "100");
    track.setAttribute("aria-valuenow", String(percent));
    const fill = document.createElement("span");
    fill.style.width = `${percent}%`;
    track.append(fill);
    progress.append(progressHeading, track);
    details.append(progress);
  }
  if (activeCourseTab === "enrolled") {
    const open = document.createElement("button");
    open.type = "button";
    open.className = "button button--primary course-card__action";
    open.textContent = "Ver curso";
    open.setAttribute("aria-label", `Ver el curso ${course.titulo}`);
    open.addEventListener("click", () => goToCourse(course, "detail"));
    details.append(open);
  } else {
    const enroll = document.createElement("button");
    enroll.type = "button";
    enroll.className = "button button--primary course-card__action";
    enroll.textContent = "Ver curso";
    enroll.setAttribute("aria-label", `Ver el curso ${course.titulo}`);
    enroll.addEventListener("click", () => goToCourse(course, "detail"));
    details.append(enroll);
  }
  card.append(cover, details);
  return card;
}

function formatDuration(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return "";
  const minutes = Math.max(1, Math.round(seconds / 60));
  return `${minutes} min`;
}

function contentStateLabel(state: string): string {
  if (state === "completado" || state === "saltado") return "Completado";
  if (state === "en_curso") return "En curso";
  return "Pendiente";
}

function renderAssessmentQuestion(): void {
  if (!activeAssessment) return;
  assessmentCaptureTurn++;
  const question = activeAssessment.preguntas[activeAssessmentQuestionIndex];
  const total = activeAssessment.preguntas.length;
  const current = activeAssessmentQuestionIndex + 1;
  const percent = Math.round((current / total) * 100);
  assessmentStepLabel.textContent = `Pregunta ${current} de ${total}`;
  assessmentStepPercent.textContent = `${percent}%`;
  assessmentProgressTrack.setAttribute("aria-valuenow", String(percent));
  assessmentProgressFill.style.width = `${percent}%`;
  assessmentQuestion.replaceChildren();
  assessmentMessage.textContent = "";
  assessmentMessage.setAttribute("role", "status");
  stopAssessmentSpeech();
  setAssessmentMascotState("reposo");
  assessmentHostMessage.textContent = activeAssessmentKind === "final"
    ? `${question.contenidoTitulo}. Cuéntame con tus palabras: ${question.enunciado}`
    : question.enunciado;
  const transcriptCopy = assessmentTranscript.querySelector("p");
  if (transcriptCopy) transcriptCopy.textContent = question.enunciado;
  assessmentTranscript.hidden = false;
  assessmentReadQuestion.disabled = false;
  assessmentRetry.hidden = true;

  if (activeVoiceRecognition) {
    activeVoiceRecognition.stop();
    activeVoiceRecognition = null;
    setAssessmentMascotState("reposo");
  }
  activeAssessmentRecording?.cancelar();
  activeAssessmentRecording = null;
  assessmentRecordingStarting = false;
  stopAssessmentRecordingAfterStart = false;
  const card = document.createElement("article");
  card.className = "assessment-question__card";
  const context = document.createElement("div");
  context.className = "assessment-question__context";
  const moduleLabel = document.createElement("span");
  moduleLabel.textContent = question.moduloTitulo;
  const contentLabel = document.createElement("span");
  contentLabel.textContent = question.contenidoTitulo;
  context.append(moduleLabel, contentLabel);
  const promptLabel = document.createElement("p");
  promptLabel.className = "assessment-question__eyebrow";
  promptLabel.textContent = question.estimulo?.codigo ? "EJEMPLO PARA CONVERSAR" : "RESPONDE CON TUS PALABRAS";
  card.append(context);

  if (question.estimulo?.codigo) {
    card.append(promptLabel);
    const code = document.createElement("pre");
    code.className = "assessment-stimulus";
    const codeText = document.createElement("code");
    codeText.textContent = question.estimulo.codigo;
    code.append(codeText);
    card.append(code);
    if (question.estimulo.nota) {
      const note = document.createElement("p");
      note.className = "assessment-stimulus__note";
      note.textContent = question.estimulo.nota;
      card.append(note);
    }
  }

  const responseLabel = document.createElement("label");
  responseLabel.className = "assessment-response__label";
  responseLabel.htmlFor = `assessment-answer-${question.id}`;
  responseLabel.textContent = "Tu respuesta escrita";
  const textarea = document.createElement("textarea");
  textarea.id = responseLabel.htmlFor;
  textarea.className = "assessment-response";
  textarea.rows = 4;
  textarea.maxLength = 4000;
  textarea.inputMode = "text";
  textarea.enterKeyHint = "done";
  textarea.placeholder = "Explica lo que sabes. No hace falta que uses palabras técnicas.";
  textarea.value = question.respuesta ?? "";
  textarea.hidden = true;
  responseLabel.hidden = true;
  textarea.setAttribute("aria-describedby", "assessment-voice-help");
  textarea.addEventListener("input", () => {
    question.respuesta = textarea.value;
    question.canal = "texto";
    scheduleAssessmentAnswerSave(question);
  });
  const responseActions = document.createElement("div");
  responseActions.className = "assessment-response__actions";
  const voiceButton = document.createElement("button");
  voiceButton.type = "button";
  voiceButton.className = "button button--primary assessment-voice-button";
  const voiceIcon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  voiceIcon.setAttribute("viewBox", "0 0 24 24");
  voiceIcon.setAttribute("aria-hidden", "true");
  voiceIcon.setAttribute("focusable", "false");
  const voicePath = document.createElementNS("http://www.w3.org/2000/svg", "path");
  voicePath.setAttribute("d", "M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0M12 17v4m-4 0h8");
  voiceIcon.append(voicePath);
  const voiceButtonText = document.createElement("span");
  voiceButtonText.textContent = "Responder hablando";
  voiceButton.append(voiceIcon, voiceButtonText);
  const voiceHelp = document.createElement("p");
  voiceHelp.id = "assessment-voice-help";
  voiceHelp.className = "assessment-voice-help";
  voiceHelp.textContent = "La voz se transcribe en el servicio local cuando está disponible; si no, puede usar el dictado del navegador. Revisa el texto antes de enviarlo.";
  const speechWindow = window as unknown as {
    SpeechRecognition?: VoiceRecognitionConstructor;
    webkitSpeechRecognition?: VoiceRecognitionConstructor;
  };
  const hasBrowserDictation = Boolean(speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition) && window.isSecureContext;
  const hasMicrophoneCapture = Boolean(navigator.mediaDevices?.getUserMedia) && window.isSecureContext;
  if (!hasBrowserDictation && !hasMicrophoneCapture) {
    voiceButtonText.textContent = "Responder con el teclado";
    voiceHelp.textContent = window.isSecureContext
      ? "Este navegador no puede acceder al micrófono. Puedes escribir o usar el micrófono del teclado."
      : "Para usar el micrófono, abre el curso con HTTPS o desde localhost. También puedes responder por escrito.";
  }
  const writeToggle = document.createElement("button");
  writeToggle.type = "button";
  writeToggle.id = "assessment-write-toggle";
  writeToggle.className = "assessment-write-toggle";
  writeToggle.textContent = "Prefiero escribir";
  writeToggle.setAttribute("aria-controls", textarea.id);
  writeToggle.setAttribute("aria-expanded", "false");
  const setWrittenMode = (visible: boolean): void => {
    textarea.hidden = !visible;
    responseLabel.hidden = !visible;
    writeToggle.textContent = visible ? "Ocultar escritura" : "Prefiero escribir";
    writeToggle.setAttribute("aria-expanded", String(visible));
    if (visible) textarea.focus();
    else writeToggle.focus();
  };
  writeToggle.addEventListener("click", () => setWrittenMode(textarea.hidden));
  voiceButton.addEventListener("click", () => {
    if (hasBrowserDictation || hasMicrophoneCapture) {
      startAssessmentVoiceResponse(question, textarea, voiceButton, () => setWrittenMode(true));
      return;
    }
    setWrittenMode(true);
    textarea.focus();
    assessmentHostState.textContent = "Campo de respuesta abierto";
    assessmentMessage.textContent = "Puedes escribir o dictar con el micrófono del teclado.";
    assessmentMessage.setAttribute("role", "status");
  });
  responseActions.append(voiceButton, writeToggle);
  card.append(responseActions, voiceHelp, responseLabel, textarea);
  assessmentQuestion.append(card);
  if (activeAssessmentKind === "inicial" && assessmentInputPreference === "texto") {
    setWrittenMode(true);
  }
  assessmentPrevious.disabled = activeAssessmentQuestionIndex === 0;
  assessmentNext.disabled = false;
  assessmentNext.removeAttribute("aria-busy");
  assessmentNext.textContent = current === total ? (activeAssessmentKind === "final" ? "Finalizar examen" : "Preparar mi itinerario") : "Siguiente";
  window.scrollTo(0, 0);
  window.setTimeout(() => assessmentReadQuestion.focus({ preventScroll: true }), 0);
}

function focusAssessmentCompletion(): void {
  const title = byId<HTMLHeadingElement>("assessment-complete-title");
  title.tabIndex = -1;
  title.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

function scheduleAssessmentAnswerSave(question: InitialAssessmentQuestion): void {
  if (assessmentSaveTimer !== undefined) window.clearTimeout(assessmentSaveTimer);
  assessmentSaveTimer = window.setTimeout(() => {
    const text = question.respuesta ?? "";
    const save = saveAssessmentAnswer(question, text, question.canal ?? "texto");
    void save.catch(() => undefined);
  }, 700);
}

function saveAssessmentAnswer(
  question: InitialAssessmentQuestion,
  respuesta: string,
  canal: "texto" | "voz",
): Promise<void> {
  if (!activeAssessment || !activeAssessmentCourse) return Promise.reject(new Error("No hay un examen activo."));
  const previous = pendingAssessmentAnswers.get(question.id);
  const save = Promise.resolve(previous).catch(() => undefined).then(async () => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 20_000);
    let response: Response;
    try {
      const endpoint = activeAssessmentKind === "final" ? "final-assessment/answer" : "initial-assessment/answer";
      response = await fetch(`/api/courses/${encodeURIComponent(activeAssessmentCourse!.id)}/${endpoint}`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ intentoId: activeAssessment!.intentoId, preguntaId: question.id, respuesta, canal }),
        signal: controller.signal,
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        throw new Error("El guardado está tardando demasiado. Comprueba tu conexión y vuelve a intentarlo.");
      }
      throw new Error("No se pudo conectar con el curso. Comprueba tu conexión y vuelve a intentarlo.");
    } finally {
      window.clearTimeout(timeout);
    }
    const result = (await response.json().catch(() => ({}))) as { error?: string };
    if (response.status === 401) { expireSession(); throw new Error("Tu sesión ha caducado."); }
    if (!response.ok) throw new Error(result.error ?? "No se pudo guardar la respuesta.");
    assessmentMessage.textContent = respuesta.trim() ? "Respuesta guardada." : "Respuesta borrada.";
    assessmentMessage.setAttribute("role", "status");
  }).catch((error: unknown) => {
    assessmentMessage.textContent = error instanceof Error ? error.message : "No se pudo guardar la respuesta.";
    assessmentMessage.setAttribute("role", "alert");
    throw error;
  });
  void save.catch(() => undefined);
  pendingAssessmentAnswers.set(question.id, save);
  return save;
}

function setAssessmentVoiceButtonLabel(button: HTMLButtonElement, label: string): void {
  let icon = button.querySelector("svg");
  if (!icon) {
    icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("aria-hidden", "true");
    icon.setAttribute("focusable", "false");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0M12 17v4m-4 0h8");
    icon.append(path);
  }
  const text = document.createElement("span");
  text.textContent = label;
  button.replaceChildren(icon, text);
}

function startAssessmentVoiceResponse(
  question: InitialAssessmentQuestion,
  textarea: HTMLTextAreaElement,
  button: HTMLButtonElement,
  openWrittenMode: () => void,
): void {
  if (activeAssessmentRecording) {
    activeAssessmentRecording.parar();
    setAssessmentVoiceButtonLabel(button, "Transcribiendo…");
    assessmentMessage.textContent = "Procesando tu respuesta…";
    assessmentMessage.setAttribute("role", "status");
    return;
  }
  if (assessmentRecordingStarting) {
    stopAssessmentRecordingAfterStart = true;
    assessmentMessage.textContent = "Deteniendo la captura…";
    assessmentMessage.setAttribute("role", "status");
    return;
  }
  if (activeVoiceRecognition) {
    activeVoiceRecognition.stop();
    activeVoiceRecognition = null;
    setAssessmentMascotState("reposo");
    setAssessmentVoiceButtonLabel(button, "Responder hablando");
    assessmentMessage.textContent = "Dictado detenido. Revisa la respuesta o continúa por escrito.";
    assessmentMessage.setAttribute("role", "status");
    openWrittenMode();
    return;
  }
  const speechWindow = window as unknown as {
    SpeechRecognition?: VoiceRecognitionConstructor;
    webkitSpeechRecognition?: VoiceRecognitionConstructor;
  };
  const Recognition = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
  if (!window.isSecureContext) {
    openWrittenMode();
    assessmentMessage.textContent = "Para usar el micrófono, abre el curso desde una conexión segura (HTTPS) o desde localhost. También puedes responder por escrito.";
    assessmentMessage.setAttribute("role", "alert");
    return;
  }

  if (!navigator.mediaDevices?.getUserMedia) {
    if (Recognition) {
      iniciarDictadoDelNavegador(Recognition, question, textarea, button, openWrittenMode);
      return;
    }
    openWrittenMode();
    assessmentMessage.textContent = "Este navegador no puede acceder al micrófono. Puedes responder por escrito.";
    assessmentMessage.setAttribute("role", "alert");
    return;
  }

  // Crear/reactivar AudioContext antes de las llamadas de red conserva el gesto
  // del botón, necesario en Safari y en navegadores móviles.
  activarCapturaVoz();
  assessmentRecordingStarting = true;
  stopAssessmentRecordingAfterStart = false;
  setAssessmentMascotState("escuchando");
  setAssessmentVoiceButtonLabel(button, "Preparando micrófono…");
  assessmentMessage.textContent = "Preparando el micrófono…";
  assessmentMessage.setAttribute("role", "status");
  const turn = ++assessmentCaptureTurn;
  void grabarYTranscribirRespuesta(question, textarea, button, openWrittenMode, Recognition, turn);
}

async function grabarYTranscribirRespuesta(
  question: InitialAssessmentQuestion,
  textarea: HTMLTextAreaElement,
  button: HTMLButtonElement,
  openWrittenMode: () => void,
  Recognition: VoiceRecognitionConstructor | undefined,
  turn: number,
): Promise<void> {
  try {
    if (!(await servicioDeVozDisponible())) {
      if (turn !== assessmentCaptureTurn) return;
      assessmentRecordingStarting = false;
      if (stopAssessmentRecordingAfterStart) return;
      setAssessmentMascotState("reposo");
      if (Recognition) {
        assessmentMessage.textContent = "El servicio local no está disponible. Usaré el dictado del navegador.";
        assessmentMessage.setAttribute("role", "status");
        iniciarDictadoDelNavegador(Recognition, question, textarea, button, openWrittenMode);
      } else {
        setAssessmentVoiceButtonLabel(button, "Responder hablando");
        assessmentMessage.textContent = "El servicio de voz no está disponible. Puedes responder por escrito.";
        assessmentMessage.setAttribute("role", "alert");
        openWrittenMode();
      }
      return;
    }

    const recording = await grabarFrase();
    if (turn !== assessmentCaptureTurn) {
      recording.cancelar();
      return;
    }
    activeAssessmentRecording = recording;
    assessmentRecordingStarting = false;
    setAssessmentVoiceButtonLabel(button, "Escuchando… · Terminar");
    assessmentMessage.textContent = "Te escucho. Cuando termines, revisa el texto antes de continuar.";
    assessmentMessage.setAttribute("role", "status");
    if (stopAssessmentRecordingAfterStart) recording.parar();
    stopAssessmentRecordingAfterStart = false;
    const audio = await recording.resultado;
    if (turn !== assessmentCaptureTurn) return;
    activeAssessmentRecording = null;
    setAssessmentMascotState("pensando");
    if (!audio) {
      setAssessmentVoiceButtonLabel(button, "Responder hablando");
      setAssessmentMascotState("reposo");
      assessmentMessage.textContent = "No llega señal de audio del micrófono. Comprueba el nivel de entrada del dispositivo y vuelve a intentarlo.";
      assessmentMessage.setAttribute("role", "alert");
      return;
    }

    setAssessmentVoiceButtonLabel(button, "Transcribiendo…");
    const response = await fetch("/api/tutor/voz/escuchar", {
      method: "POST",
      headers: { Authorization: "Bearer " + accessToken, "Content-Type": "audio/wav" },
      body: audio,
      signal: AbortSignal.timeout(30_000),
    });
    const payload = await response.json().catch(() => ({})) as { texto?: unknown; error?: string };
    if (turn !== assessmentCaptureTurn) return;
    if (response.status === 401) {
      expireSession();
      return;
    }
    if (!response.ok || typeof payload.texto !== "string") {
      throw new Error(payload.error ?? "No se pudo transcribir el audio.");
    }
    const transcript = payload.texto.trim();
    if (!transcript) {
      setAssessmentVoiceButtonLabel(button, "Responder hablando");
      setAssessmentMascotState("reposo");
      assessmentMessage.textContent = "No he entendido la respuesta. Acerca el micrófono y vuelve a intentarlo.";
      assessmentMessage.setAttribute("role", "alert");
      return;
    }
    const existing = textarea.value.trim();
    textarea.value = [existing, transcript].filter(Boolean).join(" ");
    question.respuesta = textarea.value;
    question.canal = "voz";
    openWrittenMode();
    scheduleAssessmentAnswerSave(question);
    setAssessmentVoiceButtonLabel(button, "Responder hablando");
    setAssessmentMascotState("reposo");
    assessmentHostState.textContent = "Respuesta recibida; revísala antes de continuar";
    assessmentMessage.textContent = "Respuesta transcrita en el servicio local. Revísala antes de continuar.";
    assessmentMessage.setAttribute("role", "status");
  } catch (error) {
    if (turn !== assessmentCaptureTurn) return;
    activeAssessmentRecording?.cancelar();
    activeAssessmentRecording = null;
    setAssessmentMascotState("reposo");
    setAssessmentVoiceButtonLabel(button, "Responder hablando");
    assessmentMessage.textContent = error instanceof DOMException
      ? mensajeErrorMicrofono(error)
      : error instanceof Error
        ? error.message
        : "No se pudo transcribir la voz. Puedes responder por escrito.";
    assessmentMessage.setAttribute("role", "alert");
    openWrittenMode();
  } finally {
    if (turn === assessmentCaptureTurn) {
      assessmentRecordingStarting = false;
      stopAssessmentRecordingAfterStart = false;
    }
  }
}

function iniciarDictadoDelNavegador(
  Recognition: VoiceRecognitionConstructor,
  question: InitialAssessmentQuestion,
  textarea: HTMLTextAreaElement,
  button: HTMLButtonElement,
  openWrittenMode: () => void,
): void {

  const recognition = new Recognition();
  setAssessmentMascotState("escuchando");
  recognition.lang = "es-ES";
  // Una sola intervención mejora la compatibilidad con navegadores móviles.
  recognition.continuous = false;
  recognition.interimResults = false;
  activeVoiceRecognition = recognition;
  let transcriptReceived = false;
  let recognitionError = false;
  setAssessmentVoiceButtonLabel(button, "Escuchando… · Terminar");
  assessmentMessage.textContent = "Te escucho. Cuando termines, revisa el texto antes de continuar.";
  assessmentMessage.setAttribute("role", "status");
  recognition.onresult = (event) => {
    const transcript = Array.from(event.results)
      .filter((result) => result.isFinal !== false)
      .map((result) => result[0]?.transcript ?? "")
      .join(" ")
      .trim();
    if (!transcript) return;
    transcriptReceived = true;
    const existing = textarea.value.trim();
    textarea.value = [existing, transcript].filter(Boolean).join(" ");
    question.respuesta = textarea.value;
    question.canal = "voz";
    openWrittenMode();
    scheduleAssessmentAnswerSave(question);
    assessmentHostState.textContent = "Respuesta recibida; revísala antes de continuar";
    assessmentMessage.textContent = "Respuesta transcrita. Revísala antes de continuar.";
    assessmentMessage.setAttribute("role", "status");
  };
  recognition.onerror = (event) => {
    recognitionError = true;
    activeVoiceRecognition = null;
    setAssessmentMascotState("reposo");
    setAssessmentVoiceButtonLabel(button, "Responder hablando");
    const messages: Record<string, string> = {
      "not-allowed": "El navegador no ha permitido usar el micrófono. Permite el acceso al micrófono para este sitio y vuelve a intentarlo.",
      "service-not-allowed": "Este navegador o dispositivo no ofrece el servicio de dictado. Puedes responder por escrito.",
      "audio-capture": "No se encuentra un micrófono disponible. Comprueba el micrófono y sus permisos, o responde por escrito.",
      network: "El servicio de dictado no ha podido conectarse. Comprueba la conexión a Internet y vuelve a intentarlo, o responde por escrito.",
      "no-speech": "El dictado del navegador no detectó voz. Comprueba el nivel de entrada del micrófono y vuelve a intentarlo.",
      "language-not-supported": "El dictado en español no está disponible en este navegador. Puedes responder por escrito.",
    };
    if (event.error === "aborted") {
      assessmentMessage.textContent = "Dictado detenido. Puedes volver a intentarlo o responder por escrito.";
      assessmentMessage.setAttribute("role", "status");
      return;
    }
    assessmentMessage.textContent = messages[event.error ?? ""] ??
      "No se pudo transcribir la voz. Revisa los permisos del micrófono o responde por escrito.";
    assessmentMessage.setAttribute("role", "alert");
    openWrittenMode();
  };
  recognition.onend = () => {
    if (activeVoiceRecognition === recognition) activeVoiceRecognition = null;
    setAssessmentMascotState("reposo");
    setAssessmentVoiceButtonLabel(button, "Responder hablando");
    if (!transcriptReceived && !recognitionError) {
      assessmentMessage.textContent = "No se ha recibido ninguna respuesta de voz. Inténtalo de nuevo o responde por escrito.";
      assessmentMessage.setAttribute("role", "status");
    }
  };
  try {
    recognition.start();
  } catch (error) {
    const name = error instanceof DOMException ? error.name : "";
    activeVoiceRecognition = null;
    setAssessmentVoiceButtonLabel(button, "Responder hablando");
    assessmentMessage.textContent = name === "NotAllowedError"
      ? "El navegador no ha permitido usar el micrófono. Revisa los permisos de este sitio o responde por escrito."
      : "No se pudo iniciar el dictado en este dispositivo. Puedes volver a intentarlo o responder por escrito.";
    assessmentMessage.setAttribute("role", "alert");
    openWrittenMode();
  }
}

async function openInitialAssessment(course: Course): Promise<void> {
  activeAssessmentKind = "inicial";
  stopAssessmentSpeech();
  assessmentCertificatePanel.hidden = true;
  if (!accessToken) return;
  activeAssessmentCourse = course;
  courseHeaderContext.textContent = course.titulo;
  window.scrollTo(0, 0);
  activeAssessment = null;
  byId<HTMLElement>("assessment-kicker").textContent = "ANTES DE EMPEZAR";
  byId<HTMLElement>("assessment-view").setAttribute("aria-labelledby", "assessment-intro-title");
  assessmentIntroTitle.textContent = "Diagnóstico inicial";
  assessmentIntroKicker.textContent = "ANTES DE EMPEZAR";
  assessmentIntroCopy.textContent = "Conversaremos brevemente para conocer tu nivel y preparar un recorrido de aprendizaje a tu medida.";
  assessmentIntroNote.innerHTML = '<span aria-hidden="true">ⓘ</span> No es una nota y no afecta al resultado final.';
  assessmentIntroPrivacy.textContent = "La voz se transcribe en el servicio local si está disponible; si no, puede procesarla el navegador. Podrás revisar y editar cada respuesta antes de continuar.";
  assessmentStartVoice.hidden = false;
  assessmentStartText.hidden = false;
  assessmentStartFinal.hidden = true;
  assessmentInputPreference = "voz";
  assessmentOrderCopy.hidden = false;
  assessmentViewItinerary.textContent = "Ver mi itinerario";
  byId<HTMLElement>("assessment-final-feedback").hidden = true;
  byId<HTMLElement>("assessment-complete-kicker").textContent = "ITINERARIO PREPARADO";
  pendingAssessmentAnswers.clear();
  if (courseTabBar) courseTabBar.hidden = true;
  coursePanel.hidden = true;
  courseDetailView.hidden = true;
  itineraryView.hidden = true;
  assessmentView.hidden = false;
  assessmentIntroScreen.hidden = false;
  assessmentActive.hidden = true;
  assessmentComplete.hidden = true;
  assessmentResultRoute.hidden = true;
  assessmentResultRouteModules.replaceChildren();
  assessmentCourseTitle.textContent = course.titulo;
  assessmentQuestion.replaceChildren();
  assessmentMessage.textContent = "";
  assessmentMessage.removeAttribute("role");
  assessmentRetry.hidden = true;
  assessmentNext.disabled = true;
  assessmentPrevious.disabled = true;
  assessmentStartVoice.disabled = false;
  assessmentStartText.disabled = false;
  assessmentStartFinal.disabled = false;
  setAssessmentMascotState("reposo");
}

async function startInitialAssessment(): Promise<void> {
  const course = activeAssessmentCourse;
  if (!course || !accessToken) return;
  assessmentIntroScreen.hidden = true;
  assessmentActive.hidden = false;
  assessmentComplete.hidden = true;
  byId<HTMLElement>("assessment-view").setAttribute("aria-labelledby", "assessment-title");
  byId<HTMLElement>("assessment-kicker").textContent = "EVALUACIÓN INICIAL";
  byId<HTMLHeadingElement>("assessment-title").textContent = "Conversemos para conocerte mejor.";
  byId<HTMLElement>("assessment-intro").textContent = "Responde con tus palabras. Puedes contestar hablando o escribir; el diagnóstico no es una nota.";
  assessmentQuestion.replaceChildren();
  assessmentTranscript.hidden = true;
  assessmentMessage.textContent = "Cargando las preguntas de este curso…";
  assessmentMessage.setAttribute("role", "status");
  assessmentRetry.hidden = true;
  assessmentNext.disabled = true;
  assessmentPrevious.disabled = true;
  assessmentStartVoice.disabled = true;
  assessmentStartText.disabled = true;
  setAssessmentMascotState("pensando");
  assessmentHostMessage.textContent = "Estoy preparando las preguntas de este curso. Enseguida empezamos.";
  try {
    const response = await fetch(`/api/courses/${encodeURIComponent(course.id)}/initial-assessment/start`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const result = (await response.json().catch(() => ({}))) as InitialAssessmentSession & { error?: string; yaCompletada?: boolean };
    if (response.status === 401) { expireSession(); return; }
    if (response.status === 409 && result.yaCompletada) {
      course.evaluacionInicialCompletada = true;
      await closeAssessment();
      await openItinerary(course);
      return;
    }
    if (!response.ok) throw new Error(result.error ?? "No se pudo cargar el examen inicial.");
    activeAssessment = result;
    activeAssessmentQuestionIndex = 0;
    assessmentMessage.textContent = "";
    assessmentMessage.removeAttribute("role");
    assessmentHostMessage.textContent = "Iremos paso a paso; tus respuestas me ayudarán a encontrar el mejor punto de partida.";
    assessmentNext.disabled = false;
    renderAssessmentQuestion();
  } catch (error) {
    setAssessmentMascotState("reposo");
    assessmentHostMessage.textContent = "No he podido cargar las preguntas. Puedes intentarlo de nuevo en un momento.";
    assessmentMessage.textContent = error instanceof Error ? error.message : "No se pudo cargar el examen inicial.";
    assessmentMessage.setAttribute("role", "alert");
    assessmentRetry.hidden = false;
    assessmentNext.disabled = true;
  } finally {
    assessmentStartVoice.disabled = false;
    assessmentStartText.disabled = false;
  }
}

async function openFinalAssessment(course: Course): Promise<void> {
  if (!accessToken) return;
  assessmentCertificatePanel.hidden = true;
  assessmentCertificateLink.removeAttribute("href");
  activeAssessmentCourse = course;
  courseHeaderContext.textContent = course.titulo;
  window.scrollTo(0, 0);
  activeAssessmentKind = "final";
  activeAssessment = null;
  activeAssessmentQuestionIndex = 0;
  pendingAssessmentAnswers.clear();
  stopAssessmentSpeech();
  if (courseTabBar) courseTabBar.hidden = true;
  coursePanel.hidden = true;
  courseDetailView.hidden = true;
  itineraryView.hidden = true;
  assessmentView.hidden = false;
  assessmentIntroScreen.hidden = false;
  assessmentActive.hidden = true;
  assessmentComplete.hidden = true;
  assessmentResultRoute.hidden = true;
  byId<HTMLElement>("assessment-view").setAttribute("aria-labelledby", "assessment-intro-title");
  assessmentIntroKicker.textContent = "ÚLTIMO PASO";
  assessmentIntroTitle.textContent = "Cuéntame lo que has aprendido.";
  assessmentIntroCopy.textContent = "Responde a unas preguntas abiertas sobre tu recorrido. Puedes contestar hablando o escribir.";
  assessmentIntroNote.innerHTML = '<span aria-hidden="true">ⓘ</span> Necesitas al menos un 70% para superar el curso.';
  assessmentIntroPrivacy.textContent = "Revisa cada respuesta transcrita antes de continuar. Puedes dejar en blanco lo que no sepas.";
  assessmentStartVoice.hidden = true;
  assessmentStartText.hidden = true;
  assessmentStartFinal.hidden = false;
  assessmentStartFinal.disabled = false;
  assessmentStartFinal.parentElement?.setAttribute("aria-label", "Empezar la evaluación final");
  assessmentCourseTitle.textContent = course.titulo;
  assessmentQuestion.replaceChildren();
  assessmentMessage.textContent = "";
  assessmentMessage.removeAttribute("role");
  assessmentRetry.hidden = true;
  assessmentNext.disabled = true;
  assessmentPrevious.disabled = true;
  setAssessmentMascotState("reposo");
}

async function startFinalAssessment(): Promise<void> {
  const course = activeAssessmentCourse;
  if (!course || !accessToken) return;
  assessmentIntroScreen.hidden = true;
  assessmentActive.hidden = false;
  assessmentComplete.hidden = true;
  byId<HTMLElement>("assessment-view").setAttribute("aria-labelledby", "assessment-title");
  byId<HTMLElement>("assessment-kicker").textContent = "EVALUACIÓN FINAL";
  byId<HTMLHeadingElement>("assessment-title").textContent = "Cuéntame lo que has aprendido.";
  byId<HTMLElement>("assessment-intro").textContent = "Responde hablando o por escrito. Para superar el curso necesitas al menos un 70%.";
  assessmentCourseTitle.textContent = course.titulo;
  assessmentQuestion.replaceChildren();
  assessmentMessage.textContent = "Preparando la evaluación final…";
  assessmentMessage.setAttribute("role", "status");
  assessmentRetry.hidden = true;
  assessmentNext.disabled = true;
  assessmentPrevious.disabled = true;
  assessmentStartFinal.disabled = true;
  setAssessmentMascotState("pensando");
  assessmentHostMessage.textContent = "Voy a preparar unas preguntas abiertas sobre lo que has aprendido.";
  try {
    const response = await fetch(`/api/courses/${encodeURIComponent(course.id)}/final-assessment/start`, {
      method: "POST", headers: { Authorization: `Bearer ${accessToken}` },
    });
    const result = (await response.json().catch(() => ({}))) as InitialAssessmentSession & { error?: string; yaSuperado?: boolean };
    if (response.status === 401) { expireSession(); return; }
    if (response.status === 409 && result.yaSuperado) {
      course.estado = "finalizado";
      await openItinerary(course);
      return;
    }
    if (!response.ok) throw new Error(result.error ?? "No se pudo cargar el examen final.");
    activeAssessment = result;
    assessmentMessage.textContent = "";
    assessmentMessage.removeAttribute("role");
    assessmentHostMessage.textContent = "¡Enhorabuena por llegar hasta aquí! Vamos a repasar juntos lo que has aprendido.";
    assessmentNext.disabled = false;
    renderAssessmentQuestion();
  } catch (error) {
    setAssessmentMascotState("reposo");
    assessmentHostMessage.textContent = "No he podido preparar el examen final. Puedes volver al itinerario y probar de nuevo.";
    assessmentMessage.textContent = error instanceof Error ? error.message : "No se pudo cargar el examen final.";
    assessmentMessage.setAttribute("role", "alert");
    assessmentRetry.hidden = false;
    assessmentNext.disabled = true;
  } finally {
    assessmentStartFinal.disabled = false;
  }
}

async function renderAssessmentResultRoute(courseId: string): Promise<void> {
  assessmentResultRoute.hidden = true;
  assessmentResultRouteModules.replaceChildren();
  try {
    const response = await fetch(`/api/courses/${encodeURIComponent(courseId)}/itinerary`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (response.status === 401) { expireSession(); return; }
    if (!response.ok) return;
    const itinerary = (await response.json()) as ItineraryResponse;
    const modules = itinerary.modulos ?? [];
    if (modules.length === 0) return;
    const complete = modules.map((module) => {
      const steps = [...module.contenidos, ...module.evaluaciones];
      return steps.length > 0 && steps.every((step) => step.estado === "completado" || step.estado === "saltado");
    });
    const completedCount = complete.filter(Boolean).length;
    const nextIndex = complete.findIndex((isComplete) => !isComplete);
    assessmentResultRouteSummary.textContent = `${completedCount} de ${modules.length} módulos ya puedes consultar`;
    assessmentResultRouteNext.textContent = nextIndex >= 0
      ? `Siguiente módulo: ${modules[nextIndex].titulo}`
      : "Ya conoces todos los módulos. Puedes volver a consultar cualquier contenido.";
    modules.forEach((module, index) => {
      if (!complete[index]) return;
      const item = document.createElement("li");
      item.className = "assessment-result-route__module";
      const marker = document.createElement("span");
      marker.className = "assessment-result-route__marker";
      marker.setAttribute("aria-hidden", "true");
      marker.textContent = "✓";
      const title = document.createElement("span");
      title.textContent = module.titulo;
      item.append(marker, title);
      assessmentResultRouteModules.append(item);
    });
    assessmentResultRoute.hidden = false;
  } catch {
    // El resultado del diagnóstico ya está guardado; el itinerario se puede abrir desde el botón principal.
  }
}

async function advanceInitialAssessment(): Promise<void> {
  if (!activeAssessment || !activeAssessmentCourse) return;
  const question = activeAssessment.preguntas[activeAssessmentQuestionIndex];
  assessmentNext.disabled = true;
  assessmentPrevious.disabled = true;
  assessmentNext.setAttribute("aria-busy", "true");
  assessmentNext.textContent = "Guardando…";
  assessmentMessage.textContent = "Guardando tu respuesta…";
  assessmentMessage.setAttribute("role", "status");
  try {
    if (assessmentSaveTimer !== undefined) window.clearTimeout(assessmentSaveTimer);
    await saveAssessmentAnswer(question, question.respuesta ?? "", question.canal ?? "texto");
  } catch {
    assessmentNext.disabled = false;
    assessmentPrevious.disabled = activeAssessmentQuestionIndex === 0;
    assessmentNext.removeAttribute("aria-busy");
    assessmentNext.textContent = activeAssessmentQuestionIndex === activeAssessment.preguntas.length - 1
      ? activeAssessmentKind === "final" ? "Finalizar examen" : "Preparar mi itinerario"
      : "Siguiente";
    return;
  }
  assessmentNext.removeAttribute("aria-busy");
  if (activeAssessmentQuestionIndex < activeAssessment.preguntas.length - 1) {
    activeAssessmentQuestionIndex += 1;
    renderAssessmentQuestion();
    return;
  }

  if (activeAssessmentKind === "final") {
    await submitFinalAssessment();
    return;
  }
  assessmentMessage.textContent = "Preparando tu itinerario…";
  assessmentMessage.setAttribute("role", "status");
  assessmentHostMessage.textContent = "Gracias por contarme lo que sabes. Estoy preparando un recorrido que empiece por lo que más te ayudará.";
  setAssessmentMascotState("pensando");
  assessmentNext.setAttribute("aria-busy", "true");
  assessmentNext.textContent = "Preparando…";
  try {
    const response = await fetch(`/api/courses/${encodeURIComponent(activeAssessmentCourse.id)}/initial-assessment/submit`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ intentoId: activeAssessment.intentoId }),
    });
    const result = (await response.json().catch(() => ({}))) as {
      error?: string; yaCompletada?: boolean; contenidosDominados?: string[];
      modulosOrdenados?: Array<{ titulo: string; orden: number }>;
    };
    if (response.status === 401) { expireSession(); return; }
    if (response.status === 409 && result.yaCompletada) {
      setInitialAssessmentCompleted(activeAssessmentCourse, true);
      await openItinerary(activeAssessmentCourse);
      return;
    }
    if (!response.ok) throw new Error(result.error ?? "No se pudo finalizar el examen.");
    setInitialAssessmentCompleted(activeAssessmentCourse, true);
    const mastered = result.contenidosDominados ?? [];
    assessmentResultCopy.textContent = "Tu tutor IA ha analizado tus respuestas. El diagnóstico no es una nota y puedes consultar cualquier contenido aunque aparezca como completado.";
    assessmentOrderCopy.textContent = result.modulosOrdenados?.length
      ? `Empezarás por «${result.modulosOrdenados[0].titulo}», donde podrás reforzar más conceptos.`
      : "Tu recorrido ya está ordenado para ti.";
    assessmentMasteredList.replaceChildren();
    assessmentMasteredWrap.hidden = mastered.length === 0;
    for (const title of mastered) {
      const item = document.createElement("li");
      item.textContent = title;
      assessmentMasteredList.append(item);
    }
    assessmentActive.hidden = true;
    assessmentComplete.hidden = false;
    assessmentCompleteMessage.textContent = "¡Listo! Ya he analizado tus respuestas y he preparado tu recorrido.";
    await renderAssessmentResultRoute(activeAssessmentCourse.id);
    byId<HTMLElement>("assessment-view").setAttribute("aria-labelledby", "assessment-complete-title");
    setAssessmentMascotState("reposo");
    focusAssessmentCompletion();
  } catch (error) {
    setAssessmentMascotState("reposo");
    assessmentHostMessage.textContent = "Tus respuestas están guardadas. No he podido preparar el recorrido todavía; puedes volver a intentarlo.";
    assessmentMessage.textContent = error instanceof Error ? error.message : "No se pudo finalizar el examen.";
    assessmentMessage.setAttribute("role", "alert");
    assessmentNext.disabled = false;
    assessmentPrevious.disabled = false;
    assessmentNext.removeAttribute("aria-busy");
    assessmentNext.textContent = "Reintentar preparación";
  }
}

async function submitFinalAssessment(): Promise<void> {
  if (!activeAssessment || !activeAssessmentCourse) return;
  assessmentMessage.textContent = "Estoy revisando tus respuestas…";
  assessmentMessage.setAttribute("role", "status");
  assessmentHostMessage.textContent = "Gracias por explicármelo. Voy a revisar lo que has aprendido y te contaré cómo te ha ido.";
  setAssessmentMascotState("pensando");
  assessmentNext.disabled = true;
  assessmentPrevious.disabled = true;
  assessmentNext.setAttribute("aria-busy", "true");
  assessmentNext.textContent = "Revisando…";
  try {
    const response = await fetch(`/api/courses/${encodeURIComponent(activeAssessmentCourse.id)}/final-assessment/submit`, {
      method: "POST", headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ intentoId: activeAssessment.intentoId }),
    });
    const result = (await response.json().catch(() => ({}))) as {
      error?: string; aprobado?: boolean; puntuacion?: number; minimo?: number; temasAReforzar?: string[];
      certificado?: { codigo?: string } | null;
    };
    if (response.status === 401) { expireSession(); return; }
    if (!response.ok) throw new Error(result.error ?? "No se pudo revisar el examen final.");
    const passed = result.aprobado === true;
    const certificateCode = result.certificado?.codigo;
    assessmentCertificatePanel.hidden = !passed || !certificateCode;
    if (passed && certificateCode) {
      assessmentCertificateLink.href = `/certificado.html?curso=${encodeURIComponent(activeAssessmentCourse.id)}&codigo=${encodeURIComponent(certificateCode)}`;
    } else {
      assessmentCertificateLink.removeAttribute("href");
    }
    if (passed) activeAssessmentCourse.estado = "finalizado";
    assessmentActive.hidden = true;
    assessmentComplete.hidden = false;
    byId<HTMLElement>("assessment-complete-kicker").textContent = passed ? "CURSO SUPERADO" : "RESULTADO DEL EXAMEN";
    byId<HTMLElement>("assessment-view").setAttribute("aria-labelledby", "assessment-complete-title");
    byId<HTMLElement>("assessment-complete-mark").textContent = passed ? "✓" : "↻";
    byId<HTMLElement>("assessment-complete-title").textContent = passed ? "¡Curso superado!" : "Aún te queda un paso.";
    assessmentCompleteMessage.textContent = passed
      ? "¡Lo has conseguido! Has demostrado lo que aprendiste en el curso. Puedes seguir consultando todos los vídeos y materiales."
      : "Has terminado el examen. Te cuento qué conceptos conviene repasar antes de volver a intentarlo.";
    assessmentResultCopy.textContent = passed
      ? `Has obtenido un ${result.puntuacion}%. Ya puedes considerar el curso superado.`
      : `Has obtenido un ${result.puntuacion}%. Necesitas al menos un ${result.minimo ?? 70}% para superar el curso. Puedes repasar y volver a intentarlo.`;
    assessmentOrderCopy.hidden = true;
    const feedbackWrap = byId<HTMLElement>("assessment-final-feedback");
    const feedbackList = byId<HTMLElement>("assessment-final-feedback-list");
    feedbackList.replaceChildren();
    const missed = result.temasAReforzar ?? [];
    feedbackWrap.hidden = passed || !missed.length;
    for (const feedback of missed) {
      const separator = feedback.indexOf(":");
      const concept = separator < 0 ? feedback : feedback.slice(0, separator).trim();
      const explanation = separator < 0 ? "Conviene repasar este concepto antes de volver a intentarlo." : feedback.slice(separator + 1).trim();
      const card = document.createElement("article");
      card.className = "assessment-review__item";
      const title = document.createElement("h4");
      title.textContent = concept || "Concepto por repasar";
      const detail = document.createElement("p");
      detail.textContent = explanation;
      const saved = document.createElement("span");
      saved.className = "assessment-review__saved";
      saved.textContent = "Añadido a tu biblioteca de repaso";
      card.append(title, detail, saved);
      feedbackList.append(card);
    }
    if (!passed && missed.length && accessToken && activeAssessmentCourse) {
      // Cada concepto fallado lleva su clip; se abre en la ventana de la biblioteca de repaso.
      await anadirClipsAlResultado({
        tarjetas: feedbackList,
        cursoId: activeAssessmentCourse.id,
        token: accessToken,
        enlaceEn: feedbackWrap,
      });
    }
    assessmentMasteredWrap.hidden = true;
    assessmentViewItinerary.textContent = "Volver al itinerario";
    setAssessmentMascotState("reposo");
    focusAssessmentCompletion();
  } catch (error) {
    setAssessmentMascotState("reposo");
    assessmentHostMessage.textContent = "Tus respuestas siguen guardadas. No he podido revisarlas ahora; puedes volver a intentarlo.";
    assessmentMessage.textContent = error instanceof Error ? error.message : "No se pudo revisar el examen final.";
    assessmentMessage.setAttribute("role", "alert");
    assessmentNext.disabled = false;
    assessmentPrevious.disabled = false;
    assessmentNext.removeAttribute("aria-busy");
    assessmentNext.textContent = "Reintentar revisión";
  }
}

async function closeAssessment(): Promise<void> {
  stopAssessmentSpeech();
  if (activeAssessment && activeAssessmentCourse) {
    const question = activeAssessment.preguntas[activeAssessmentQuestionIndex];
    if (assessmentSaveTimer !== undefined) window.clearTimeout(assessmentSaveTimer);
    if (question) {
      try { await saveAssessmentAnswer(question, question.respuesta ?? "", question.canal ?? "texto"); } catch { return; }
    }
  }
  if (activeVoiceRecognition) {
    activeVoiceRecognition.stop();
    activeVoiceRecognition = null;
  }
  if (currentPage === "curso") {
    window.location.assign("/cursos.html");
    return;
  }
  assessmentView.hidden = true;
  if (courseTabBar) courseTabBar.hidden = false;
  coursePanel.hidden = false;
  selectCourseTab("enrolled", false);
  void loadCourses();
}

function renderItinerary(modules: ItineraryModule[], courseId: string, finalExam?: ItineraryResponse["examenFinal"]): void {
  itineraryTree.replaceChildren();
  const isModuleComplete = (module: ItineraryModule): boolean => {
    const steps = [...module.contenidos, ...module.evaluaciones];
    return steps.length > 0 && steps.every((item) => item.estado === "completado" || item.estado === "saltado");
  };
  const currentModuleIndex = modules.findIndex((module) =>
    [...module.contenidos, ...module.evaluaciones].some((item) => item.estado !== "completado" && item.estado !== "saltado"));
  for (const [moduleIndex, module] of modules.entries()) {
    const section = document.createElement("details");
    const moduleIsComplete = isModuleComplete(module);
    const moduleIsCurrent = moduleIndex === currentModuleIndex;
    section.className = `itinerary-module${moduleIsCurrent ? " is-current" : moduleIsComplete ? " is-complete" : ""}`;
    section.open = false;
    const summary = document.createElement("summary");
    summary.className = "itinerary-module__summary";
    const heading = document.createElement("div");
    heading.className = "itinerary-module__heading";
    const number = document.createElement("span");
    number.className = "itinerary-module__number";
    number.textContent = String(module.orden).padStart(2, "0");
    const titleGroup = document.createElement("div");
    const title = document.createElement("h4");
    title.textContent = module.titulo;
    const count = document.createElement("p");
    const moduleSteps = [
      ...module.contenidos,
      ...module.evaluaciones,
    ];
    const moduleDone = moduleSteps.filter((item) => item.estado === "completado" || item.estado === "saltado").length;
    count.textContent = `${moduleDone} de ${moduleSteps.length} pasos`;
    titleGroup.append(title, count);
    heading.append(number, titleGroup);
    const state = document.createElement("span");
    state.className = "itinerary-module__state";
    state.textContent = moduleIsComplete ? "Consultable" : moduleIsCurrent ? "En curso" : "Pendiente";
    const disclosure = document.createElement("span");
    disclosure.className = "itinerary-module__disclosure";
    disclosure.setAttribute("aria-hidden", "true");
    disclosure.textContent = "⌄";
    summary.append(heading, state, disclosure);
    section.append(summary);
    if (module.descripcion) {
      const description = document.createElement("p");
      description.className = "itinerary-module__description";
      description.textContent = module.descripcion;
      section.append(description);
    }
    if (module.contenidos.length === 0 && module.evaluaciones.length === 0) {
      const empty = document.createElement("p");
      empty.className = "itinerary-module__empty";
      empty.textContent = "Este módulo aún no tiene contenidos en tu itinerario.";
      section.append(empty);
    } else {
      const list = document.createElement("ol");
      list.className = "itinerary-lessons";
      const appendEvaluation = (evaluation: ItineraryModule["evaluaciones"][number]) => {
        const isDone = evaluation.estado === "completado";
        const row = document.createElement("li");
        row.className = `itinerary-lesson itinerary-lesson--test${isDone ? " is-complete" : evaluation.estado === "en_curso" ? " is-current" : ""}`;
        const marker = document.createElement("span");
        marker.className = "itinerary-lesson__marker";
        marker.setAttribute("aria-hidden", "true");
        marker.textContent = isDone ? "✓" : evaluation.estado === "en_curso" ? "▶" : "T";
        const body = document.createElement("div");
        body.className = "itinerary-lesson__body";
        const name = document.createElement("span");
        name.className = "itinerary-lesson__title";
        name.textContent = evaluation.titulo;
        const meta = document.createElement("p");
        meta.textContent = evaluation.tipo === "final" ? "Evaluación final" : "Test del contenido";
        body.append(name, meta);
        const state = document.createElement("span");
        state.className = "itinerary-lesson__state";
        state.textContent = contentStateLabel(evaluation.estado);
        row.append(marker, body, state);
        list.append(row);
      };
      for (const item of module.contenidos) {
        const isDone = item.estado === "completado" || item.estado === "saltado";
        const row = document.createElement("li");
        row.className = `itinerary-lesson${isDone ? " is-complete" : item.estado === "en_curso" ? " is-current" : ""}`;
        const marker = document.createElement("span");
        marker.className = "itinerary-lesson__marker";
        marker.setAttribute("aria-hidden", "true");
        marker.textContent = isDone ? "✓" : item.estado === "en_curso" ? "▶" : "";
        const body = document.createElement("div");
        body.className = "itinerary-lesson__body";
        let safeUrl: string | null = null;
        if (item.url) {
          try {
            const parsed = new URL(item.url, window.location.origin);
            if (parsed.protocol === "https:" || parsed.protocol === "http:") safeUrl = parsed.href;
          } catch { /* Una URL no válida se muestra como título sin enlace. */ }
        }
        const isVideoLesson = item.tipo === "video";
        const name = document.createElement(isVideoLesson || safeUrl ? "a" : "span");
        name.className = "itinerary-lesson__title";
        name.textContent = item.titulo;
        if (isVideoLesson && name instanceof HTMLAnchorElement) {
          const lessonUrl = new URL("/leccion.html", window.location.origin);
          lessonUrl.searchParams.set("curso", courseId);
          lessonUrl.searchParams.set("contenido", item.id);
          name.href = `${lessonUrl.pathname}${lessonUrl.search}`;
          name.setAttribute("aria-label", `Ver la lección ${item.titulo}`);
        } else if (safeUrl && name instanceof HTMLAnchorElement) {
          (name as HTMLAnchorElement).href = safeUrl;
          (name as HTMLAnchorElement).target = "_blank";
          (name as HTMLAnchorElement).rel = "noopener noreferrer";
          (name as HTMLAnchorElement).setAttribute("aria-label", `Abrir ${item.titulo} en una pestaña nueva`);
        }
        const meta = document.createElement("p");
        const typeLabel = item.tipo === "video_corto" ? "Vídeo corto" : item.tipo === "podcast" ? "Pódcast" : "Vídeo";
        const duration = formatDuration(item.duracionSegundos);
        meta.textContent = [typeLabel, duration].filter(Boolean).join(" · ");
        body.append(name, meta);
        const state = document.createElement("span");
        state.className = "itinerary-lesson__state";
        state.textContent = contentStateLabel(item.estado);
        row.append(marker, body, state);
        list.append(row);
        for (const evaluation of module.evaluaciones.filter((test) => test.contenidoId === item.id)) {
          appendEvaluation(evaluation);
        }
      }
      const placedEvaluationIds = new Set(module.contenidos.flatMap((item) =>
        module.evaluaciones.filter((test) => test.contenidoId === item.id).map((test) => test.id)));
      for (const evaluation of module.evaluaciones) {
        if (!placedEvaluationIds.has(evaluation.id)) appendEvaluation(evaluation);
      }
      section.append(list);
    }
    itineraryTree.append(section);
  }
  const completedModules = modules.filter(isModuleComplete).length;
  const percent = modules.length ? Math.round((completedModules / modules.length) * 100) : 0;
  itinerarySummary.replaceChildren();
  const value = document.createElement("strong");
  value.textContent = `${completedModules} de ${modules.length}`;
  const copy = document.createElement("span");
  copy.textContent = "módulos completados";
  const track = document.createElement("div");
  track.className = "itinerary-summary__track";
  track.setAttribute("role", "progressbar");
  track.setAttribute("aria-label", "Progreso total del itinerario");
  track.setAttribute("aria-valuemin", "0");
  track.setAttribute("aria-valuemax", "100");
  track.setAttribute("aria-valuenow", String(percent));
  const fill = document.createElement("span");
  fill.style.width = `${percent}%`;
  track.append(fill);
  itinerarySummary.append(value, copy, track);
  renderItineraryCurrentPanel(currentModuleIndex >= 0 ? modules[currentModuleIndex] : null, courseId, finalExam);
}

function renderItineraryCurrentPanel(
  module: ItineraryModule | null,
  courseId: string,
  finalExam?: ItineraryResponse["examenFinal"],
): void {
  itineraryCurrentPanel.replaceChildren();
  const panel = document.createElement("section");
  panel.className = "itinerary-current-card";
  const kicker = document.createElement("p");
  kicker.className = "section-kicker";
  const title = document.createElement("h4");
  const description = document.createElement("p");
  description.className = "itinerary-current-card__description";
  panel.append(kicker, title, description);

  if (module) {
    kicker.textContent = "MÓDULO ACTUAL";
    title.textContent = module.titulo;
    description.textContent = module.descripcion ?? "Continúa con los contenidos y actividades de este módulo.";
    const pendingTest = module.evaluaciones.find((item) => item.estado !== "completado" && item.contenidoId);
    const nextContent = module.contenidos.find((item) =>
      item.tipo === "video" && item.estado !== "completado" && item.estado !== "saltado") ??
      (pendingTest ? module.contenidos.find((item) => item.id === pendingTest.contenidoId) : undefined) ??
      module.contenidos.find((item) => item.tipo === "video");
    if (nextContent) {
      const lessonUrl = new URL("/leccion.html", window.location.origin);
      lessonUrl.searchParams.set("curso", courseId);
      lessonUrl.searchParams.set("contenido", nextContent.id);
      const action = document.createElement("a");
      action.className = "button button--primary itinerary-current-card__action";
      action.href = `${lessonUrl.pathname}${lessonUrl.search}`;
      action.textContent = `Continuar con ${module.titulo}`;
      panel.append(action);

      const lessonLink = document.createElement("a");
      lessonLink.className = "itinerary-current-item";
      lessonLink.href = `${lessonUrl.pathname}${lessonUrl.search}`;
      lessonLink.innerHTML = '<span class="itinerary-current-item__icon" aria-hidden="true">▶</span>';
      const lessonCopy = document.createElement("span");
      lessonCopy.textContent = `Vídeo: ${nextContent.titulo}`;
      const lessonArrow = document.createElement("span");
      lessonArrow.className = "itinerary-current-item__arrow";
      lessonArrow.setAttribute("aria-hidden", "true");
      lessonArrow.textContent = "›";
      lessonLink.append(lessonCopy, lessonArrow);
      panel.append(lessonLink);

      const relatedTest = module.evaluaciones.find((item) => item.contenidoId === nextContent.id);
      if (relatedTest) {
        const testUrl = new URL("/test.html", window.location.origin);
        testUrl.searchParams.set("curso", courseId);
        testUrl.searchParams.set("contenido", nextContent.id);
        const testLink = document.createElement("a");
        testLink.className = "itinerary-current-item";
        testLink.href = `${testUrl.pathname}${testUrl.search}`;
        testLink.innerHTML = '<span class="itinerary-current-item__icon itinerary-current-item__icon--test" aria-hidden="true">✓</span>';
        const testCopy = document.createElement("span");
        testCopy.textContent = relatedTest.titulo || "Test del vídeo · No oral";
        const testArrow = document.createElement("span");
        testArrow.className = "itinerary-current-item__arrow";
        testArrow.setAttribute("aria-hidden", "true");
        testArrow.textContent = "›";
        testLink.append(testCopy, testArrow);
        panel.append(testLink);
      }
    } else {
      const empty = document.createElement("p");
      empty.className = "itinerary-current-card__empty";
      empty.textContent = "Este módulo todavía no tiene un vídeo disponible.";
      panel.append(empty);
    }
  } else if (finalExam?.superado) {
    kicker.textContent = "RECORRIDO COMPLETADO";
    title.textContent = "Curso superado";
    description.textContent = "Has completado el itinerario y la evaluación final. Puedes seguir consultando los vídeos y repasos.";
  } else if (finalExam?.disponible) {
    kicker.textContent = "SIGUIENTE PASO";
    title.textContent = finalExam.titulo ?? "Evaluación oral final";
    description.textContent = "Has completado todos los módulos. Responde a las preguntas abiertas para demostrar lo aprendido.";
    const action = document.createElement("button");
    action.type = "button";
    action.className = "button button--primary itinerary-current-card__action";
    action.textContent = "Empezar evaluación oral final";
    action.addEventListener("click", () => { if (activeAssessmentCourse) void openFinalAssessment(activeAssessmentCourse); });
    panel.append(action);
  } else {
    kicker.textContent = "TU ITINERARIO";
    title.textContent = "Aún no hay un módulo actual";
    description.textContent = "Cuando haya contenidos disponibles, aparecerán aquí.";
  }
  itineraryCurrentPanel.append(panel);
}

type CourseDetailModuleRow = {
  id: string; titulo: string; completado: boolean; actual: boolean; estado: string;
};

function renderCourseDetailModuleRows(modules: CourseDetailModuleRow[]): number {
  courseDetailModules.replaceChildren();
  courseDetailModuleCount.textContent = `${modules.length} en total`;
  if (modules.length === 0) {
    const empty = document.createElement("li");
    empty.className = "course-detail-module-empty";
    empty.textContent = "Este curso aún no tiene módulos disponibles.";
    courseDetailModules.append(empty);
    return 0;
  }
  let completed = 0;
  for (const module of modules) {
    const row = document.createElement("li");
    row.className = `course-detail-module${module.completado ? " is-complete" : module.actual ? " is-current" : ""}`;
    const marker = document.createElement("span");
    marker.className = "course-detail-module__marker";
    marker.setAttribute("aria-hidden", "true");
    marker.textContent = module.completado ? "✓" : module.actual ? "▶" : "";
    const title = document.createElement("span");
    title.className = "course-detail-module__title";
    title.textContent = module.titulo;
    const state = document.createElement("span");
    state.className = "course-detail-module__state";
    state.textContent = module.estado;
    row.append(marker, title, state);
    courseDetailModules.append(row);
    if (module.completado) completed++;
  }
  return completed;
}

function setCourseDetailProgress(completed: number, total: number): void {
  const percent = total ? Math.round((completed / total) * 100) : 0;
  courseDetailProgressValue.textContent = `${completed} de ${total} módulos completados`;
  courseDetailProgressTrack.setAttribute("aria-valuenow", String(percent));
  courseDetailProgressFill.style.width = `${percent}%`;
}

function setCourseDetailAction(label: string, action: () => void): void {
  courseDetailAction.textContent = label;
  courseDetailAction.disabled = false;
  courseDetailAction.removeAttribute("aria-busy");
  courseDetailAction.onclick = action;
}

async function loadCourseCertificate(courseId: string): Promise<void> {
  if (!accessToken) return;
  try {
    const response = await fetch(`/api/courses/${encodeURIComponent(courseId)}/certificate`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (response.status === 401) { expireSession(); return; }
    if (!response.ok) return;
    const certificate = await response.json() as { codigo?: string; estado?: string };
    if (certificate.estado !== "valido" || typeof certificate.codigo !== "string") return;
    courseDetailCertificate.href = `/certificado.html?curso=${encodeURIComponent(courseId)}&codigo=${encodeURIComponent(certificate.codigo)}`;
    courseDetailCertificate.hidden = false;
  } catch {
    // El curso sigue siendo consultable si falla la carga opcional del certificado.
  }
}

async function openCourseDetail(course: Course): Promise<void> {
  if (!accessToken) return;
  activeAssessmentCourse = course;
  courseHeaderContext.textContent = course.titulo;
  window.scrollTo(0, 0);
  coursePanel.hidden = true;
  if (courseTabBar) courseTabBar.hidden = true;
  itineraryView.hidden = true;
  assessmentView.hidden = true;
  courseDetailView.hidden = false;
  courseDetailTitle.textContent = course.titulo;
  courseDetailDescription.textContent = course.descripcion ?? "";
  courseDetailDescription.hidden = !course.descripcion;
  courseDetailMeta.textContent = [
    course.nivel,
    `${course.modulos} ${course.modulos === 1 ? "módulo" : "módulos"}`,
    course.videos ? `${course.videos} ${course.videos === 1 ? "vídeo" : "vídeos"}` : "",
  ].filter(Boolean).join(" · ");
  courseDetailStatus.hidden = true;
  courseDetailStatus.removeAttribute("role");
  courseDetailProgress.hidden = true;
  courseDetailFinalStatus.hidden = true;
  courseDetailCertificate.hidden = true;
  courseDetailCertificate.removeAttribute("href");
  courseDetailNextCopy.textContent = "";
  courseDetailAction.textContent = "Cargando curso…";
  courseDetailAction.disabled = true;
  courseDetailAction.setAttribute("aria-busy", "true");
  courseDetailModulesDisclosure.open = window.matchMedia("(min-width: 781px)").matches;

  try {
    const response = await fetch(`/api/courses/${encodeURIComponent(course.id)}/overview`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const overview = (await response.json().catch(() => ({}))) as CourseOverviewResponse;
    if (response.status === 401) { expireSession(); return; }
    if (!response.ok) throw new Error(overview.error ?? "No se pudo cargar la información del curso.");

    Object.assign(course, overview.curso);
    course.evaluacionInicialCompletada = overview.diagnosticoInicialCompletado;
    courseDetailTitle.textContent = overview.curso.titulo;
    courseDetailDescription.textContent = overview.curso.descripcion ?? "";
    courseDetailDescription.hidden = !overview.curso.descripcion;
    courseDetailMeta.textContent = [
      overview.curso.nivel,
      `${overview.curso.modulos} ${overview.curso.modulos === 1 ? "módulo" : "módulos"}`,
      overview.curso.videos ? `${overview.curso.videos} ${overview.curso.videos === 1 ? "vídeo" : "vídeos"}` : "",
    ].filter(Boolean).join(" · ");
    const enrolled = overview.curso.estado === "activo" || overview.curso.estado === "finalizado";
    const initialRows = overview.modulos.map((module) => {
      const complete = module.totalContenidos > 0 && module.contenidosCompletados >= module.totalContenidos;
      return {
        id: module.id, titulo: module.titulo, completado: complete, actual: false,
        estado: !enrolled ? "Sin personalizar" : complete ? "Completado" : "Pendiente",
      };
    });
    renderCourseDetailModuleRows(initialRows);

    if (!enrolled) {
      courseDetailState.textContent = "Aún no has empezado";
      courseDetailState.className = "course-detail-state";
      courseDetailNextCopy.textContent = "Realiza una evaluación inicial única para conocer tu punto de partida. No es una calificación.";
      setCourseDetailAction("Empezar evaluación inicial", () => void enrollInCourse(course, courseDetailAction));
      return;
    }

    if (!overview.diagnosticoInicialCompletado) {
      courseDetailState.textContent = "Evaluación inicial pendiente";
      courseDetailState.className = "course-detail-state course-detail-state--pending";
      courseDetailNextCopy.textContent = "Completa la evaluación inicial para adaptar el orden de los módulos a lo que ya sabes. No es una calificación.";
      setCourseDetailAction("Continuar evaluación inicial", () => goToCourse(course, "assessment"));
      return;
    }

    const itineraryResponse = await fetch(`/api/courses/${encodeURIComponent(course.id)}/itinerary`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const itinerary = (await itineraryResponse.json().catch(() => ({}))) as ItineraryResponse;
    if (itineraryResponse.status === 401) { expireSession(); return; }
    if (!itineraryResponse.ok) throw new Error(itinerary.error ?? "No se pudo cargar el progreso del curso.");

    const firstPendingIndex = itinerary.modulos.findIndex((module) => {
      const steps = [...module.contenidos, ...module.evaluaciones];
      return steps.some((step) => step.estado !== "completado" && step.estado !== "saltado");
    });
    const moduleRows = itinerary.modulos.map((module, index) => {
      const steps = [...module.contenidos, ...module.evaluaciones];
      const complete = steps.length > 0 && steps.every((step) => step.estado === "completado" || step.estado === "saltado");
      const current = index === firstPendingIndex;
      return {
        id: module.id, titulo: module.titulo, completado: complete, actual: current,
        estado: complete ? "Completado" : current ? "En curso" : "Pendiente",
      };
    });
    const completedModules = renderCourseDetailModuleRows(moduleRows);
    const totalModules = itinerary.modulos.length;
    courseDetailProgress.hidden = false;
    courseDetailProgressLabel.textContent = "Progreso del curso";
    setCourseDetailProgress(completedModules, totalModules);

    if (itinerary.examenFinal?.superado || overview.curso.estado === "finalizado") {
      course.cursoSuperado = true;
      course.estado = "finalizado";
      courseDetailState.textContent = `Curso completado · ${completedModules} de ${totalModules} módulos`;
      courseDetailState.className = "course-detail-state course-detail-state--complete";
      courseDetailFinalStatus.textContent = "✓ Evaluación oral final: completada";
      courseDetailFinalStatus.hidden = false;
      await loadCourseCertificate(course.id);
      courseDetailNextCopy.textContent = "Has finalizado el curso. Revisa tu progreso y vuelve a los materiales cuando quieras.";
      setCourseDetailAction("Revisar mi progreso", () => void openItinerary(course));
      return;
    }

    if (overview.examenFinalConfigurado && itinerary.examenFinal?.id && itinerary.examenFinal.disponible) {
      courseDetailState.textContent = `${completedModules} de ${totalModules} módulos completados`;
      courseDetailState.className = "course-detail-state course-detail-state--complete";
      courseDetailFinalStatus.textContent = "Evaluación oral final pendiente";
      courseDetailFinalStatus.hidden = false;
      courseDetailNextCopy.textContent = "Has completado los módulos. Realiza la evaluación oral final para completar el curso.";
      setCourseDetailAction("Empezar evaluación oral final", () => void openFinalAssessment(course));
      return;
    }

    const currentModule = firstPendingIndex >= 0 ? itinerary.modulos[firstPendingIndex] : null;
    courseDetailState.textContent = `En curso · ${completedModules} de ${totalModules} módulos`;
    courseDetailState.className = "course-detail-state course-detail-state--active";
    courseDetailNextCopy.textContent = currentModule
      ? `Módulo actual: ${currentModule.titulo}. Continúa con el siguiente contenido de tu itinerario.`
      : "Sigue el itinerario para completar los vídeos y sus pruebas.";
    setCourseDetailAction(
      currentModule ? `Continuar en ${currentModule.titulo}` : "Continuar mi itinerario",
      () => void openItinerary(course),
    );
  } catch (error) {
    courseDetailStatus.textContent = error instanceof Error ? error.message : "No se pudo cargar el curso.";
    courseDetailStatus.setAttribute("role", "alert");
    courseDetailStatus.hidden = false;
    setCourseDetailAction("Volver a intentar", () => void openCourseDetail(course));
  }
}

async function openItinerary(course: Course): Promise<void> {
  if (!accessToken) return;
  window.scrollTo(0, 0);
  courseHeaderContext.textContent = course.titulo;
  if (courseTabBar) courseTabBar.hidden = true;
  coursePanel.hidden = true;
  courseDetailView.hidden = true;
  courseDetailView.hidden = true;
  assessmentView.hidden = true;
  itineraryView.hidden = false;
  itineraryTitle.textContent = `Tu itinerario de ${course.titulo}`;
  itineraryDescription.textContent = "El diagnóstico inicial ya está completado y no forma parte de este árbol.";
  const reviewLink = document.getElementById("itinerary-review-link") as HTMLAnchorElement | null;
  if (reviewLink) reviewLink.href = `/repaso.html?curso=${encodeURIComponent(course.id)}`;
  itineraryStatus.textContent = "Cargando tu itinerario…";
  itineraryStatus.setAttribute("role", "status");
  itineraryTree.replaceChildren();
  itineraryTree.setAttribute("aria-busy", "true");
  try {
    const response = await fetch(`/api/courses/${encodeURIComponent(course.id)}/itinerary`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const result = (await response.json().catch(() => ({}))) as ItineraryResponse;
    if (response.status === 401) { expireSession(); return; }
    if (response.status === 409 && result.evaluacionInicialPendiente) {
      setInitialAssessmentCompleted(course, false);
      await openInitialAssessment(course);
      return;
    }
    if (!response.ok) throw new Error(result.error ?? "No se pudo cargar tu itinerario.");
    setInitialAssessmentCompleted(course, true);
    if (result.examenFinal?.superado) course.estado = "finalizado";
    renderItinerary(result.modulos, course.id, result.examenFinal);
    itineraryStatus.textContent = result.modulos.length
      ? result.examenFinal?.superado
        ? "Curso superado. Tu acceso a vídeos y materiales sigue disponible."
        : "Avanza por los módulos y consulta qué tienes completado y qué te queda por hacer."
      : "Este curso todavía no tiene módulos disponibles.";
  } catch (error) {
    itineraryStatus.textContent = error instanceof Error ? error.message : "No se pudo cargar tu itinerario.";
    itineraryStatus.setAttribute("role", "alert");
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "text-button";
    retry.textContent = "Volver a intentar";
    retry.addEventListener("click", () => void openItinerary(course));
    itineraryTree.append(retry);
  } finally {
    itineraryTree.setAttribute("aria-busy", "false");
  }
}

function closeItinerary(): void {
  if (currentPage === "curso") {
    window.location.assign("/cursos.html");
    return;
  }
  itineraryView.hidden = true;
  if (courseTabBar) courseTabBar.hidden = false;
  coursePanel.hidden = false;
  selectCourseTab("enrolled", false);
  byId<HTMLButtonElement>("tab-enrolled").focus();
}

function renderCourseFilters(courses: Course[]): void {
  const categories = [...new Set(courses.map((course) => course.categoria?.trim()).filter((item): item is string => Boolean(item)))].sort((a, b) => a.localeCompare(b, "es"));
  if (selectedCourseCategory && !categories.includes(selectedCourseCategory)) selectedCourseCategory = "";
  courseCategories.replaceChildren();
  const options = ["", ...categories];
  for (const value of options) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "course-filter-chip";
    button.textContent = value || "Todos";
    button.setAttribute("aria-pressed", String(selectedCourseCategory === value));
    button.addEventListener("click", () => {
      selectedCourseCategory = value;
      void loadCourses();
    });
    courseCategories.append(button);
  }

  const levels = [...new Set(courses.map((course) => course.nivel?.trim()).filter((item): item is string => Boolean(item)))].sort((a, b) => a.localeCompare(b, "es"));
  const selectedLevel = levels.includes(courseLevel.value) ? courseLevel.value : "";
  courseLevel.replaceChildren();
  const allLevels = document.createElement("option");
  allLevels.value = "";
  allLevels.textContent = "Todos los niveles";
  courseLevel.append(allLevels);
  for (const value of levels) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = value;
    courseLevel.append(option);
  }
  courseLevel.value = selectedLevel;
  courseLevel.disabled = levels.length === 0;
}

async function updateDashboardSummary(): Promise<void> {
  if (!accessToken) return;
  try {
    const response = await fetch("/api/courses/enrolled", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (response.status === 401) { expireSession(); return; }
    if (!response.ok) return;
    const result = (await response.json()) as CourseListResponse;
    const active = result.cursos.filter((course) => course.estado === "activo").length;
    const completed = result.cursos.length - active;
    dashboardCopy.textContent = active
      ? `Tienes ${active} ${active === 1 ? "curso en marcha" : "cursos en marcha"}. Continúa donde lo dejaste.`
      : completed
        ? "Has completado tus cursos actuales. Elige otro curso o revisa tu progreso."
        : "Aún no tienes cursos en marcha. Elige uno para comenzar.";
    if (active > 0 && activeCourseTab === "available") selectCourseTab("enrolled");
  } catch {
    // El catálogo sigue siendo útil aunque no se pueda consultar el resumen de matrícula.
  }
}

async function loadCourses(notice = ""): Promise<void> {
  if (!accessToken) {
    setCourseStatus("No se ha podido validar la sesión. Inicia sesión de nuevo.", true);
    return;
  }

  activeCourseRequest?.abort();
  const controller = new AbortController();
  activeCourseRequest = controller;
  const search = courseSearch.value.trim().toLocaleLowerCase("es");
  const endpoint = activeCourseTab;
  const listKey = `${endpoint}\u0000${search}\u0000${selectedCourseCategory}\u0000${courseLevel.value}`;
  if (renderedCourseListKey !== listKey) courseList.replaceChildren();
  courseList.setAttribute("aria-busy", "true");
  courseLoadingSkeleton.hidden = Boolean(courseCache[endpoint]);
  if (!courseCache[endpoint]) setCourseStatus("Cargando cursos…");

  try {
    let courses = courseCache[endpoint];
    if (!courses) {
      const response = await fetch(`/api/courses/${endpoint}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: controller.signal,
      });
      const result = (await response.json().catch(() => ({}))) as CourseListResponse;
      if (controller.signal.aborted) return;
      if (response.status === 401) { expireSession(); return; }
      if (!response.ok) throw new Error(result.error ?? "No se pudieron cargar los cursos.");
      courses = result.cursos;
      courseCache[endpoint] = courses;
    }
    if (endpoint === "available") renderCourseFilters(courses);
    courseLoadingSkeleton.hidden = true;
    const visible = courses.filter((course) => {
      const text = `${course.titulo} ${course.descripcion ?? ""}`.toLocaleLowerCase("es");
      return (!search || text.includes(search)) &&
        (endpoint !== "available" || !selectedCourseCategory || course.categoria === selectedCourseCategory) &&
        (endpoint !== "available" || !courseLevel.value || course.nivel === courseLevel.value);
    });

    courseList.replaceChildren();
    renderedCourseListKey = listKey;
    if (visible.length === 0) {
      setCourseStatus("");
      renderEmptyState(courseSearch.value.trim());
      return;
    }

    for (const course of visible) courseList.append(renderCourse(course));
    const count = visible.length;
    const countLabel = activeCourseTab === "available"
      ? `${count} ${count === 1 ? "curso disponible" : "cursos disponibles"}.`
      : `${count} ${count === 1 ? "curso en tu lista" : "cursos en tu lista"}.`;
    setCourseStatus(notice || countLabel);
  } catch (error) {
    if (controller.signal.aborted) return;
    courseLoadingSkeleton.hidden = true;
    setCourseStatus(
      error instanceof Error ? error.message : "No se pudieron cargar los cursos.",
      true,
    );
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "text-button course-retry";
    retry.textContent = "Volver a intentar";
    retry.addEventListener("click", () => void loadCourses());
    courseList.replaceChildren(retry);
  } finally {
    if (!controller.signal.aborted) courseList.setAttribute("aria-busy", "false");
  }
}

async function restoreSelectedCourse(): Promise<void> {
  if (!accessToken) return;
  const courseId = new URLSearchParams(window.location.search).get("id");
  if (!courseId) {
    window.location.replace("/cursos.html");
    return;
  }

  let course: Course | null = null;
  try {
    const stored = window.sessionStorage.getItem("480_selected_course");
    if (stored) {
      const parsed = JSON.parse(stored) as Course;
      if (parsed.id === courseId) course = parsed;
    }
  } catch {
    // Si el almacenamiento no está disponible, se recupera el curso desde la API.
  }

  if (!course) {
    for (const endpoint of ["enrolled", "available"] as const) {
      try {
        const response = await fetch(`/api/courses/${endpoint}`, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (response.status === 401) { expireSession(); return; }
        if (!response.ok) continue;
        const result = (await response.json()) as CourseListResponse;
        courseCache[endpoint] = result.cursos;
        course = result.cursos.find((item) => item.id === courseId) ?? null;
        if (course) break;
      } catch {
        // Se prueba la otra lista para soportar un curso disponible que aún no tenga matrícula.
      }
    }
  }

  if (!course) {
    window.location.replace("/cursos.html");
    return;
  }

  activeAssessmentCourse = course;
  const view = new URLSearchParams(window.location.search).get("vista");
  if (view === "detail") {
    await openCourseDetail(course);
  } else if (view === "final") {
    await openFinalAssessment(course);
  } else if (view === "assessment") {
    await openInitialAssessment(course);
  } else {
    await openItinerary(course);
  }
}

async function enrollInCourse(course: Course, button: HTMLButtonElement): Promise<void> {
  if (!accessToken) return;
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  button.textContent = "Inscribiendo…";
  try {
    const response = await fetch(`/api/courses/${encodeURIComponent(course.id)}/enroll`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const result = (await response.json().catch(() => ({}))) as { error?: string };
    if (response.status === 401) {
      expireSession();
      return;
    }
    if (!response.ok) throw new Error(result.error ?? "No se pudo completar la inscripción.");
    courseCache.available = null;
    courseCache.enrolled = null;
    courseSearch.value = "";
    selectCourseTab("enrolled", false);
    course.estado = "activo";
    course.evaluacionInicialCompletada = false;
    goToCourse(course, "assessment");
  } catch (error) {
    const message = error instanceof Error ? error.message : "No se pudo completar la inscripción.";
    if (currentPage === "curso") {
      courseDetailStatus.textContent = message;
      courseDetailStatus.setAttribute("role", "alert");
      courseDetailStatus.hidden = false;
      setCourseDetailAction("Volver a intentar", () => void enrollInCourse(course, courseDetailAction));
    } else {
      setCourseStatus(message, true);
    }
    button.disabled = false;
    button.removeAttribute("aria-busy");
    if (currentPage !== "curso") button.textContent = "Inscribirme";
  }
}

function setLoading(button: HTMLButtonElement, isLoading: boolean, label: string): void {
  button.disabled = isLoading;
  button.setAttribute("aria-busy", String(isLoading));
  const text = button.querySelector<HTMLElement>("span:first-child");
  if (!text) return;
  if (!text.dataset.originalLabel) text.dataset.originalLabel = text.textContent ?? "";
  text.textContent = isLoading ? label : text.dataset.originalLabel ?? "";
}

async function restoreSession(): Promise<void> {
  let token: string | null = null;
  try {
    token = window.sessionStorage.getItem("480_access_token");
  } catch {
    if (currentPage !== "login") window.location.replace("/index.html");
    return;
  }
  if (!token) {
    if (currentPage !== "login") window.location.replace("/index.html");
    return;
  }

  try {
    const response = await fetch("/api/auth/me", {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) {
      if (response.status === 401) {
        window.sessionStorage.removeItem("480_access_token");
      }
      if (currentPage !== "login") window.location.replace("/index.html");
      return;
    }
    const result = (await response.json()) as Omit<AuthResponse, "token">;
    showSuccess({ ...result, token }, false);
  } catch {
    // La página de acceso mantiene el formulario disponible; las rutas privadas vuelven a acceso.
    if (currentPage !== "login") window.location.replace("/index.html");
  }
}

for (const button of document.querySelectorAll<HTMLButtonElement>("[data-password-toggle]")) {
  button.addEventListener("click", () => {
    const input = byId<HTMLInputElement>(button.dataset.passwordToggle ?? "");
    const showPassword = input.type === "password";
    input.type = showPassword ? "text" : "password";
    button.textContent = showPassword ? "Ocultar" : "Mostrar";
    button.setAttribute("aria-label", showPassword ? "Ocultar contraseña" : "Mostrar contraseña");
    button.setAttribute("aria-pressed", String(showPassword));
  });
}

loginModeButton.addEventListener("click", () => setMode("login"));
registerModeButton.addEventListener("click", () => {
  setMode("register");
  setRegistrationStep(1);
});
document.querySelectorAll<HTMLButtonElement>("[data-open-register]").forEach((button) => {
  button.addEventListener("click", () => {
    setMode("register");
    setRegistrationStep(1);
  });
});
document.querySelectorAll<HTMLButtonElement>("[data-open-login]").forEach((button) => {
  button.addEventListener("click", () => setMode("login"));
});

courseTabs.forEach((button, index) => {
  button.addEventListener("click", () => {
    selectCourseTab(button.dataset.courseTab === "enrolled" ? "enrolled" : "available");
  });
  button.addEventListener("keydown", (event: KeyboardEvent) => {
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % courseTabs.length;
    if (event.key === "ArrowLeft") nextIndex = (index - 1 + courseTabs.length) % courseTabs.length;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = courseTabs.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    const nextTab = courseTabs[nextIndex];
    nextTab.focus();
    selectCourseTab(nextTab.dataset.courseTab === "enrolled" ? "enrolled" : "available");
  });
});
itineraryBack.addEventListener("click", closeItinerary);
courseDetailBack.addEventListener("click", () => {
  if (currentPage === "curso") window.location.assign("/cursos.html");
});
assessmentExit.addEventListener("click", () => void closeAssessment());
assessmentStartVoice.addEventListener("click", () => {
  assessmentInputPreference = "voz";
  void startInitialAssessment();
});
assessmentStartText.addEventListener("click", () => {
  assessmentInputPreference = "texto";
  void startInitialAssessment();
});
assessmentStartFinal.addEventListener("click", () => void startFinalAssessment());
assessmentRetry.addEventListener("click", () => {
  if (!activeAssessmentCourse) return;
  if (activeAssessmentKind === "final") void startFinalAssessment();
  else void startInitialAssessment();
});
assessmentNext.addEventListener("click", () => void advanceInitialAssessment());
assessmentPrevious.addEventListener("click", async () => {
  if (!activeAssessment || activeAssessmentQuestionIndex === 0) return;
  const question = activeAssessment.preguntas[activeAssessmentQuestionIndex];
  assessmentPrevious.disabled = true;
  try {
    if (assessmentSaveTimer !== undefined) window.clearTimeout(assessmentSaveTimer);
    await saveAssessmentAnswer(question, question.respuesta ?? "", question.canal ?? "texto");
    activeAssessmentQuestionIndex -= 1;
    renderAssessmentQuestion();
  } catch {
    assessmentPrevious.disabled = false;
  }
});
assessmentViewItinerary.addEventListener("click", () => {
  if (activeAssessmentCourse) void openItinerary(activeAssessmentCourse);
});

courseSearch.addEventListener("input", () => {
  if (courseSearchTimer !== undefined) window.clearTimeout(courseSearchTimer);
  courseSearchTimer = window.setTimeout(() => void loadCourses(), 250);
});

courseLevel.addEventListener("change", () => void loadCourses());

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearMessages();
  const email = byId<HTMLInputElement>("login-email");
  const password = byId<HTMLInputElement>("login-password");
  const emailError = !email.value.trim()
    ? "Introduce tu correo electrónico."
    : !email.validity.valid ? "Revisa el formato del correo." : "";
  const passwordError = password.value ? "" : "Introduce tu contraseña.";
  setFieldError("login-email", "login-email-error", emailError);
  setFieldError("login-password", "login-password-error", passwordError);
  if (emailError || passwordError) {
    (emailError ? email : password).focus();
    return;
  }

  const button = byId<HTMLButtonElement>("login-submit");
  setLoading(button, true, "Entrando…");
  try {
    const result = await postAuth("login", {
      correo: email.value.trim(),
      contrasena: password.value,
    });
    showSuccess(result, false);
  } catch (error) {
    const message = error instanceof Error ? error.message : "No se pudo iniciar sesión. Inténtalo de nuevo.";
    showMessage("login-message", message);
    password.value = "";
    setFieldError("login-password", "login-password-error",
      message.toLocaleLowerCase("es").includes("incorrect")
        ? "Revisa tu correo y contraseña."
        : "Inténtalo de nuevo.");
    password.focus();
  } finally {
    setLoading(button, false, "Entrando…");
  }
});

stepOneForm.addEventListener("submit", (event) => {
  event.preventDefault();
  clearMessages();

  const nameInput = byId<HTMLInputElement>("register-name");
  const email = byId<HTMLInputElement>("register-email");
  const password = byId<HTMLInputElement>("register-password");
  const nameParts = nameInput.value.trim().replace(/\s+/g, " ").split(" ");
  const nameMessage = nameInput.value.trim().length < 2
    ? "Introduce tu nombre completo."
    : nameParts[0].length > 100 || nameParts.slice(1).join(" ").length > 150
      ? "Revisa la longitud del nombre."
      : "";
  const emailMessage = !email.value.trim()
    ? "Introduce tu correo electrónico."
    : !email.validity.valid ? "Revisa el formato del correo." : "";
  const passwordMessage = !password.value
    ? "Introduce tu contraseña."
    : password.value.length < 12 ? "Usa al menos 12 caracteres." : "";
  setFieldError("register-name", "register-name-error", nameMessage);
  setFieldError("register-email", "register-email-error", emailMessage);
  setFieldError("register-password", "register-password-error", passwordMessage);
  if (nameMessage || emailMessage || passwordMessage) {
    const target = nameMessage ? nameInput : emailMessage ? email : password;
    target.focus();
    return;
  }
  setRegistrationStep(2);
});

byId<HTMLInputElement>("register-name").addEventListener("input", (event) => {
  setFieldError("register-name", "register-name-error", "");
  showMessage("register-step-one-message", "");
});

byId<HTMLInputElement>("register-password").addEventListener("input", (event) => {
  setFieldError("register-password", "register-password-error", "");
  showMessage("register-step-one-message", "");
});

byId<HTMLInputElement>("register-email").addEventListener("input", () => {
  setFieldError("register-email", "register-email-error", "");
  showMessage("register-step-one-message", "");
});

byId<HTMLInputElement>("login-email").addEventListener("input", () => {
  setFieldError("login-email", "login-email-error", "");
  showMessage("login-message", "");
});
byId<HTMLInputElement>("login-password").addEventListener("input", () => {
  setFieldError("login-password", "login-password-error", "");
  showMessage("login-message", "");
});

byId<HTMLButtonElement>("back-to-step-one").addEventListener("click", () => {
  setRegistrationStep(1);
});


stepTwoForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearMessages();
  const age = ageInput.value.trim() === "" ? Number.NaN : Number(ageInput.value);
  const ageMessage = Number.isInteger(age) && age >= 0 && age <= 120 ? "" : "Introduce una edad entre 0 y 120.";
  const consentInput = byId<HTMLInputElement>("register-consent");
  const consentMessage = consentInput.checked ? "" : "Confirma que has leído cómo usamos tus datos para personalizar el aprendizaje.";
  setFieldError("register-age", "register-age-error", ageMessage);
  setFieldError("register-consent", "register-consent-error", consentMessage);
  if (ageMessage || consentMessage) {
    (ageMessage ? ageInput : consentInput).focus();
    return;
  }

  const button = byId<HTMLButtonElement>("register-submit");
  setLoading(button, true, "Creando cuenta…");
  try {
    const result = await postAuth("register", {
      nombreCompleto: byId<HTMLInputElement>("register-name").value.trim(),
      correo: byId<HTMLInputElement>("register-email").value.trim(),
      contrasena: byId<HTMLInputElement>("register-password").value,
      edad: age,
      consentimientoDatos: byId<HTMLInputElement>("register-consent").checked,
    });
    showSuccess(result, true);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "No se pudo crear la cuenta. Inténtalo de nuevo.";
    byId<HTMLInputElement>("register-password").value = "";
    if (message.toLocaleLowerCase("es").includes("correo")) {
      setRegistrationStep(1);
      showMessage("register-step-one-message", message);
      setFieldError("register-email", "register-email-error", "Revisa este correo o prueba con otro.");
      byId<HTMLInputElement>("register-email").focus();
    } else {
      if (message.toLocaleLowerCase("es").includes("edad")) {
        setFieldError("register-age", "register-age-error", message);
      } else if (message.toLocaleLowerCase("es").includes("consentimiento")) {
        setFieldError("register-consent", "register-consent-error", message);
      }
      showMessage("register-step-two-message", message);
    }
  } finally {
    setLoading(button, false, "Creando cuenta…");
  }
});

ageInput.addEventListener("input", () => {
  setFieldError("register-age", "register-age-error", "");
  showMessage("register-step-two-message", "");
});
byId<HTMLInputElement>("register-consent").addEventListener("change", () => {
  setFieldError("register-consent", "register-consent-error", "");
  showMessage("register-step-two-message", "");
});

byId<HTMLButtonElement>("logout-button").addEventListener("click", () => {
  activeCourseRequest?.abort();
  accessToken = null;
  try {
    window.sessionStorage.removeItem("480_access_token");
  } catch {
    // El estado visual vuelve a acceso aunque el almacenamiento no esté disponible.
  }
  window.location.assign("/index.html");
});

setMode(window.location.hash === "#registro" ? "register" : "login");
void restoreSession();

export {};
