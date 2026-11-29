type QuizQuestionStatus = "pending" | "skipped" | "correct" | "incorrect";
type QuestionOrigin = "automatic" | "manual";

export type VideoQuizQuestion = {
  questionId: string;
  enunciado: string;
  tipoInteraccion: "opcion_multiple" | "verdadero_falso" | "asociacion" | "ordenar" | "completar_espacios";
  tiempoAparicion: number;
  tiempoVideo: number;
  concepto: string;
  configuracion: unknown;
  opciones: Array<{ value: string; text: string }>;
  status: QuizQuestionStatus;
  answer: unknown;
  explicacion?: string;
};

export type VideoQuizStartResult =
  | { status: "no_quiz"; contentId: string; evaluationId: null; attemptId: null; questions: [] }
  | { status: "empty"; contentId: string; evaluationId: string; attemptId: null; questions: [] }
  | { status: "ready"; contentId: string; evaluationId: string; attemptId: string; questions: VideoQuizQuestion[] };

type QuizFetchResponse = {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
};

export type VideoQuizFetcher = (
  url: string,
  init: { method: "POST"; headers: Record<string, string>; body?: string },
) => Promise<QuizFetchResponse>;

export interface VideoQuizMedia {
  currentTime: number;
  duration: number;
  paused: boolean;
  ended: boolean;
  seeking: boolean;
  pause(): void;
  play(): Promise<void>;
}

type ControllerCallbacks = {
  onActiveChange: (question: VideoQuizQuestion | null, origin: QuestionOrigin | null) => void;
  onPlaybackError: () => void;
  /** El alumno pulsó reproducir con preguntas abiertas: quedan pendientes para después. */
  onDeferredByPlay?: (questionIds: string[]) => void;
};

type IndexedQuestion = { question: VideoQuizQuestion; index: number };

export type MarkerPlacement = {
  questionId: string;
  index: number;
  anchorX: number;
  visualX: number;
  lane: number;
};

const QUESTION_STATUSES = new Set<QuizQuestionStatus>(["pending", "skipped", "correct", "incorrect"]);
const QUESTION_TYPES = new Set<VideoQuizQuestion["tipoInteraccion"]>([
  "opcion_multiple",
  "verdadero_falso",
  "asociacion",
  "ordenar",
  "completar_espacios",
]);
const TIMELINE_MARKER_WIDTH = 52;
const TIMELINE_MARKER_GAP = 8;
const TIMELINE_LANE_HEIGHT = 56;
const TIMELINE_BOTTOM_SPACE = 20;
const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readNonEmptyString(value: unknown, name: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`La respuesta del cuestionario no contiene ${name} válido.`);
  }
  return value;
}

function readTimestamp(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new Error(`La respuesta del cuestionario no contiene ${name} válido.`);
  }
  return value;
}

function parseQuestion(value: unknown): VideoQuizQuestion {
  if (!isRecord(value)) throw new Error("La respuesta del cuestionario contiene una pregunta no válida.");

  const interaction = value.tipoInteraccion;
  if (typeof interaction !== "string" || !QUESTION_TYPES.has(interaction as VideoQuizQuestion["tipoInteraccion"])) {
    throw new Error("La respuesta del cuestionario contiene un tipo de pregunta no válido.");
  }
  const status = value.status;
  if (typeof status !== "string" || !QUESTION_STATUSES.has(status as QuizQuestionStatus)) {
    throw new Error("La respuesta del cuestionario contiene un estado no válido.");
  }
  if (!Array.isArray(value.opciones)) {
    throw new Error("La respuesta del cuestionario contiene opciones no válidas.");
  }
  const opciones = value.opciones.map((option) => {
    if (!isRecord(option)) throw new Error("La respuesta del cuestionario contiene una opción no válida.");
    return {
      value: readNonEmptyString(option.value, "una opción"),
      text: readNonEmptyString(option.text, "el texto de una opción"),
    };
  });
  if (value.explicacion !== undefined && typeof value.explicacion !== "string") {
    throw new Error("La respuesta del cuestionario contiene una explicación no válida.");
  }

  return {
    questionId: readNonEmptyString(value.questionId, "el identificador de una pregunta"),
    enunciado: readNonEmptyString(value.enunciado, "el enunciado de una pregunta"),
    tipoInteraccion: interaction as VideoQuizQuestion["tipoInteraccion"],
    tiempoAparicion: readTimestamp(value.tiempoAparicion, "el timestamp de aparición"),
    tiempoVideo: readTimestamp(value.tiempoVideo, "el timestamp de explicación"),
    concepto: readNonEmptyString(value.concepto, "el concepto de una pregunta"),
    configuracion: value.configuracion,
    opciones,
    status: status as QuizQuestionStatus,
    answer: value.answer,
    ...(typeof value.explicacion === "string" ? { explicacion: value.explicacion } : {}),
  };
}

function parseStartResult(value: unknown): VideoQuizStartResult {
  if (!isRecord(value)) throw new Error("El servidor devolvió una respuesta de cuestionario no válida.");
  const status = value.status;
  const contentId = readNonEmptyString(value.contentId, "el contenido");

  if (status === "no_quiz") {
    if (value.evaluationId !== null || value.attemptId !== null || !Array.isArray(value.questions) ||
        value.questions.length !== 0) {
      throw new Error("El servidor devolvió un estado de cuestionario no válido.");
    }
    return { status, contentId, evaluationId: null, attemptId: null, questions: [] };
  }
  if (status === "empty") {
    if (!Array.isArray(value.questions) || value.questions.length !== 0 || value.attemptId !== null) {
      throw new Error("El servidor devolvió un estado de cuestionario no válido.");
    }
    return {
      status,
      contentId,
      evaluationId: readNonEmptyString(value.evaluationId, "la evaluación"),
      attemptId: null,
      questions: [],
    };
  }
  if (status !== "ready" || !Array.isArray(value.questions) || value.questions.length === 0) {
    throw new Error("El servidor devolvió un estado de cuestionario no válido.");
  }

  const questions = value.questions.map(parseQuestion);
  if (new Set(questions.map((question) => question.questionId)).size !== questions.length) {
    throw new Error("El cuestionario contiene identificadores de pregunta duplicados.");
  }
  return {
    status,
    contentId,
    evaluationId: readNonEmptyString(value.evaluationId, "la evaluación"),
    attemptId: readNonEmptyString(value.attemptId, "el intento"),
    questions,
  };
}

export async function requestVideoQuizStart(
  courseId: string,
  contentId: string,
  token: string,
  fetcher: VideoQuizFetcher = (url, init) => fetch(url, init),
): Promise<VideoQuizStartResult> {
  const url = `/api/courses/${encodeURIComponent(courseId)}/lessons/${encodeURIComponent(contentId)}/video-quizzes/start`;
  let response: QuizFetchResponse;
  try {
    response = await fetcher(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    throw new Error("No se pudo conectar con el servicio de cuestionarios. El vídeo sigue disponible.");
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error("No se pudo interpretar la respuesta del cuestionario.");
  }
  if (!response.ok) {
    const message = isRecord(payload) && typeof payload.error === "string"
      ? payload.error
      : "No se pudo cargar el cuestionario.";
    throw new Error(message);
  }
  return parseStartResult(payload);
}

type PublicItem = { id: string; texto: string };
type PublicBlank = { id: string; marcador: string };

export type VideoQuizAnswerFormModel =
  | { type: "choices"; options: Array<{ value: string; text: string }> }
  | { type: "matching"; left: PublicItem[]; right: PublicItem[] }
  | { type: "ordering"; items: PublicItem[] }
  | { type: "blanks"; plantilla: string; huecos: PublicBlank[] };

export type VideoQuizAnswer = Record<string, unknown>;

function readPublicItems(configuration: unknown, key: string): PublicItem[] {
  if (!isRecord(configuration) || !Array.isArray(configuration[key])) {
    throw new Error("La configuración de esta pregunta no es válida.");
  }
  const items = configuration[key].map((value: unknown) => {
    if (!isRecord(value) || typeof value.id !== "string" || !value.id ||
        typeof value.texto !== "string" || !value.texto.trim()) {
      throw new Error("La configuración de esta pregunta contiene elementos no válidos.");
    }
    return { id: value.id, texto: value.texto };
  });
  if (items.length < 2 || new Set(items.map(({ id }) => id)).size !== items.length) {
    throw new Error("La configuración de esta pregunta necesita identificadores únicos.");
  }
  return items;
}

export function videoQuizAnswerFormModel(question: VideoQuizQuestion): VideoQuizAnswerFormModel {
  switch (question.tipoInteraccion) {
    case "opcion_multiple":
      if (question.opciones.length < 2 ||
          question.opciones.some(({ value, text }) => !value || !text.trim()) ||
          new Set(question.opciones.map(({ value }) => value)).size !== question.opciones.length) {
        throw new Error("Las opciones de esta pregunta no son válidas.");
      }
      return { type: "choices", options: question.opciones };
    case "verdadero_falso":
      if (question.opciones.length !== 2 ||
          question.opciones.some(({ value, text }) => !value || !text.trim()) ||
          !question.opciones.some(({ value }) => value === "verdadero") ||
          !question.opciones.some(({ value }) => value === "falso")) {
        throw new Error("Las opciones de verdadero/falso no son válidas.");
      }
      return { type: "choices", options: question.opciones };
    case "asociacion": {
      const left = readPublicItems(question.configuracion, "elementosIzquierda");
      const right = readPublicItems(question.configuracion, "elementosDerecha");
      if (left.length !== right.length) {
        throw new Error("Las dos columnas de asociación deben tener la misma cantidad de elementos.");
      }
      return { type: "matching", left, right };
    }
    case "ordenar":
      return { type: "ordering", items: readPublicItems(question.configuracion, "elementos") };
    case "completar_espacios": {
      const configuration = question.configuracion;
      if (!isRecord(configuration) || typeof configuration.plantilla !== "string" ||
          !Array.isArray(configuration.huecos)) {
        throw new Error("La configuración para completar espacios no es válida.");
      }
      const huecos = configuration.huecos.map((value: unknown) => {
        if (!isRecord(value) || typeof value.id !== "string" || !value.id ||
            typeof value.marcador !== "string") {
          throw new Error("La configuración contiene un espacio no válido.");
        }
        return { id: value.id, marcador: value.marcador };
      });
      if (!huecos.length || new Set(huecos.map(({ id }) => id)).size !== huecos.length) {
        throw new Error("Los espacios necesitan identificadores únicos.");
      }
      return { type: "blanks", plantilla: configuration.plantilla, huecos };
    }
  }
}

function hasOnlyKeys(value: Record<string, unknown>, keys: string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

export function validateVideoQuizAnswer(
  question: VideoQuizQuestion,
  answer: unknown,
): string | null {
  if (!isRecord(answer)) return "La respuesta debe tener un formato válido.";
  let model: VideoQuizAnswerFormModel;
  try {
    model = videoQuizAnswerFormModel(question);
  } catch (error) {
    return error instanceof Error ? error.message : "La pregunta no está configurada correctamente.";
  }

  if (model.type === "choices") {
    return hasOnlyKeys(answer, ["valor"]) &&
      typeof answer.valor === "string" &&
      model.options.some(({ value }) => value === answer.valor)
      ? null
      : "Selecciona una de las opciones disponibles.";
  }

  if (model.type === "matching") {
    if (!hasOnlyKeys(answer, ["parejas"]) || !Array.isArray(answer.parejas) ||
        answer.parejas.length !== model.left.length) {
      return "Relaciona todos los elementos de ambas columnas.";
    }
    const pairs = answer.parejas;
    const leftIds = new Set(model.left.map(({ id }) => id));
    const rightIds = new Set(model.right.map(({ id }) => id));
    if (pairs.some((pair: unknown) => !isRecord(pair) ||
        !hasOnlyKeys(pair, ["izquierdaId", "derechaId"]) ||
        typeof pair.izquierdaId !== "string" || !leftIds.has(pair.izquierdaId) ||
        typeof pair.derechaId !== "string" || !rightIds.has(pair.derechaId)) ||
        new Set(pairs.map((pair: Record<string, unknown>) => pair.izquierdaId)).size !== pairs.length ||
        new Set(pairs.map((pair: Record<string, unknown>) => pair.derechaId)).size !== pairs.length) {
      return "Cada elemento debe aparecer exactamente en una relación válida.";
    }
    return null;
  }

  if (model.type === "ordering") {
    if (!hasOnlyKeys(answer, ["orden"]) || !Array.isArray(answer.orden) ||
        answer.orden.length !== model.items.length ||
        answer.orden.some((id: unknown) => typeof id !== "string") ||
        new Set(answer.orden).size !== model.items.length ||
        answer.orden.some((id: string) => !model.items.some((item) => item.id === id))) {
      return "El orden debe incluir cada elemento exactamente una vez.";
    }
    return null;
  }

  if (!hasOnlyKeys(answer, ["huecos"]) || !isRecord(answer.huecos)) {
    return "Completa todos los espacios de la pregunta.";
  }
  const submittedBlanks = answer.huecos;
  if (!hasOnlyKeys(submittedBlanks, model.huecos.map(({ id }) => id)) ||
      model.huecos.some(({ id }) => {
        const value = submittedBlanks[id];
        return typeof value !== "string" || !value.trim();
      })) {
    return "Completa todos los espacios de la pregunta.";
  }
  return null;
}

type VideoQuizMutationResult = {
  questionId: string;
  status: "correct" | "incorrect" | "skipped";
  explicacion?: string;
  tiempoVideo: number;
};

async function requestVideoQuizMutation(
  url: string,
  token: string,
  body: VideoQuizAnswer | undefined,
  expectedStatuses: VideoQuizMutationResult["status"][],
  fetcher: VideoQuizFetcher,
): Promise<VideoQuizMutationResult> {
  let response: QuizFetchResponse;
  try {
    response = await fetcher(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new Error("No se pudo conectar con el servicio de cuestionarios. Inténtalo de nuevo.");
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error("No se pudo interpretar la respuesta del cuestionario.");
  }
  if (!response.ok) {
    throw new Error(isRecord(payload) && typeof payload.error === "string"
      ? payload.error
      : "No se pudo procesar la respuesta.");
  }
  if (!isRecord(payload) || typeof payload.questionId !== "string" ||
      (payload.status !== "correct" && payload.status !== "incorrect" && payload.status !== "skipped") ||
      !expectedStatuses.includes(payload.status) ||
      typeof payload.tiempoVideo !== "number" || !Number.isInteger(payload.tiempoVideo) ||
      payload.tiempoVideo < 0 ||
      (payload.explicacion !== undefined && typeof payload.explicacion !== "string")) {
    throw new Error("El servidor devolvió un resultado de cuestionario no válido.");
  }
  return {
    questionId: payload.questionId,
    status: payload.status,
    tiempoVideo: payload.tiempoVideo,
    ...(typeof payload.explicacion === "string" ? { explicacion: payload.explicacion } : {}),
  };
}

function quizQuestionActionUrl(
  courseId: string,
  contentId: string,
  attemptId: string,
  questionId: string,
  action: "answer" | "skip",
): string {
  return `/api/courses/${encodeURIComponent(courseId)}/lessons/${encodeURIComponent(contentId)}` +
    `/video-quizzes/${encodeURIComponent(attemptId)}/questions/${encodeURIComponent(questionId)}/${action}`;
}

export function submitVideoQuizAnswer(
  courseId: string,
  contentId: string,
  attemptId: string,
  questionId: string,
  token: string,
  answer: VideoQuizAnswer,
  fetcher: VideoQuizFetcher = (url, init) => fetch(url, init),
): Promise<VideoQuizMutationResult> {
  return requestVideoQuizMutation(
    quizQuestionActionUrl(courseId, contentId, attemptId, questionId, "answer"),
    token,
    { answer },
    ["correct", "incorrect"],
    fetcher,
  );
}

export function skipVideoQuizQuestion(
  courseId: string,
  contentId: string,
  attemptId: string,
  questionId: string,
  token: string,
  fetcher: VideoQuizFetcher = (url, init) => fetch(url, init),
): Promise<VideoQuizMutationResult> {
  return requestVideoQuizMutation(
    quizQuestionActionUrl(courseId, contentId, attemptId, questionId, "skip"),
    token,
    undefined,
    ["skipped"],
    fetcher,
  );
}

export function summarizeVideoQuizQuestions(questions: readonly VideoQuizQuestion[]): string {
  const count = (status: QuizQuestionStatus) =>
    questions.filter((question) => question.status === status).length;
  const pending = count("pending");
  const skipped = count("skipped");
  const answered = count("correct") + count("incorrect");
  return `${questions.length} ${questions.length === 1 ? "pregunta" : "preguntas"} · ` +
    `${pending} ${pending === 1 ? "pendiente" : "pendientes"} · ` +
    `${answered} respondidas · ${skipped} saltadas`;
}

export class VideoQuizPanelState {
  private collapsed: boolean;

  constructor(private mobile: boolean) {
    this.collapsed = mobile;
  }

  get isCollapsed(): boolean {
    return this.collapsed;
  }

  get shouldShowPendingNotice(): boolean {
    return this.mobile && this.collapsed;
  }

  toggle(): boolean {
    this.collapsed = !this.collapsed;
    return this.collapsed;
  }

  setViewport(isMobile: boolean): boolean {
    if (this.mobile !== isMobile) {
      this.mobile = isMobile;
      this.collapsed = isMobile;
    }
    return this.collapsed;
  }
}

export class VideoQuizSubmissionGuard {
  private busy = false;

  get isBusy(): boolean {
    return this.busy;
  }

  tryStart(): boolean {
    if (this.busy) return false;
    this.busy = true;
    return true;
  }

  finish(): void {
    this.busy = false;
  }
}

function isFinitePositive(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

function finiteTime(value: number): number | null {
  return Number.isFinite(value) && value >= 0 ? value : null;
}

export function calculateMarkerPlacements(
  questions: readonly VideoQuizQuestion[],
  duration: number,
  width: number,
  markerWidth = TIMELINE_MARKER_WIDTH,
  gap = TIMELINE_MARKER_GAP,
): MarkerPlacement[] {
  if (!isFinitePositive(duration) || !isFinitePositive(width)) return [];

  const ordered = questions
    .map((question, index) => ({ question, index }))
    .filter(({ question }) => question.tiempoAparicion <= duration)
    .sort((left, right) =>
      left.question.tiempoAparicion - right.question.tiempoAparicion || left.index - right.index);
  const occupiedUntil: number[] = [];
  return ordered.map(({ question, index }) => {
    const anchorX = question.tiempoAparicion / duration * width;
    const markerLeft = Math.min(Math.max(0, anchorX - markerWidth / 2), Math.max(0, width - markerWidth));
    const visualX = markerLeft + markerWidth / 2;
    let lane = 0;
    while (occupiedUntil[lane] !== undefined && markerLeft < occupiedUntil[lane] + gap) lane += 1;
    occupiedUntil[lane] = markerLeft + markerWidth;
    return { questionId: question.questionId, index, anchorX, visualX, lane };
  });
}

export class VideoQuizPlaybackController {
  private questions: IndexedQuestion[] = [];
  private active: IndexedQuestion | null = null;
  private activeOrigin: QuestionOrigin | null = null;
  private automaticQueue: string[] = [];
  private manualQueue: string[] = [];
  private deferred = new Set<string>();
  private lastProcessedTime: number;
  private maxForwardTime: number;
  private seekCursor: number | null = null;
  private startedPlayback = false;
  private interruptionActive = false;
  private resumeAfterQuestions = false;

  constructor(
    private readonly media: VideoQuizMedia,
    private readonly callbacks: ControllerCallbacks,
  ) {
    this.lastProcessedTime = finiteTime(media.currentTime) ?? 0;
    this.maxForwardTime = this.lastProcessedTime;
  }

  get allQuestions(): VideoQuizQuestion[] {
    return this.questions.map(({ question }) => question);
  }

  get activeQuestion(): VideoQuizQuestion | null {
    return this.active?.question ?? null;
  }

  get activeQuestionOrigin(): QuestionOrigin | null {
    return this.activeOrigin;
  }

  get queuedAutomaticIds(): string[] {
    return [...this.automaticQueue];
  }

  get queuedManualIds(): string[] {
    return [...this.manualQueue];
  }

  get deferredIds(): string[] {
    return [...this.deferred];
  }

  setQuestions(questions: VideoQuizQuestion[]): void {
    this.questions = questions.map((question, index) => ({ question, index }));
    this.automaticQueue = [];
    this.manualQueue = [];
    this.deferred.clear();
    if (this.maxForwardTime > 0) this.enqueueBetween(0, this.maxForwardTime);
    if (this.startedPlayback) this.enqueueAtZero();
    this.drainQueues();
  }

  openMarker(questionId: string): void {
    const indexed = this.findQuestion(questionId);
    if (!indexed || this.active?.question.questionId === questionId || this.manualQueue.includes(questionId)) return;

    this.automaticQueue = this.automaticQueue.filter((queuedId) => queuedId !== questionId);
    this.manualQueue.push(questionId);
    this.drainQueues();
  }

  closeActive(): void {
    if (!this.active) return;
    if (this.active.question.status === "pending") {
      this.deferred.add(this.active.question.questionId);
    }
    this.active = null;
    this.activeOrigin = null;
    this.callbacks.onActiveChange(null, null);
    this.drainQueues();
  }

  updateQuestionStatus(questionId: string, status: QuizQuestionStatus): void {
    const indexed = this.findQuestion(questionId);
    if (indexed) indexed.question.status = status;
  }

  handlePlay(): void {
    if (this.active) {
      // Pulsar reproducir con una pregunta abierta la deja para después (como «Cerrar»)
      // y el vídeo sigue. Las preguntas pendientes se responden desde su marcador.
      // Así nunca se bloquea la reproducción (directrices: resolver al final las omitidas).
      const pospuestas = [
        this.active.question.questionId,
        ...this.automaticQueue,
        ...this.manualQueue,
      ].filter((questionId) => this.findQuestion(questionId)?.question.status === "pending");
      for (const questionId of this.automaticQueue) this.deferred.add(questionId);
      this.automaticQueue = [];
      this.manualQueue = [];
      // El vídeo ya se está reproduciendo: no hace falta reanudarlo al cerrar.
      this.resumeAfterQuestions = false;
      this.closeActive();
      if (pospuestas.length) this.callbacks.onDeferredByPlay?.(pospuestas);
      return;
    }
    if (this.startedPlayback) return;
    this.startedPlayback = true;
    this.enqueueAtZero();
    this.drainQueues();
  }

  handlePause(): void {
    if (this.active) return;
    this.handleTimeUpdate();
  }

  handleTimeUpdate(): void {
    if (this.seekCursor !== null || this.media.seeking) {
      if (this.seekCursor === null) this.seekCursor = this.lastProcessedTime;
      this.processSeekPosition();
      return;
    }
    this.processPlaybackPosition();
  }

  handleSeeking(): void {
    if (this.seekCursor === null) this.seekCursor = this.lastProcessedTime;
    this.processSeekPosition();
  }

  handleSeeked(): void {
    if (this.seekCursor === null) this.seekCursor = this.lastProcessedTime;
    this.processSeekPosition();
    this.seekCursor = null;
    this.lastProcessedTime = finiteTime(this.media.currentTime) ?? this.lastProcessedTime;
    this.drainQueues();
  }

  handleDurationChange(): void {
    const duration = this.media.duration;
    if (isFinitePositive(duration)) {
      this.automaticQueue = this.automaticQueue.filter((questionId) => {
        const indexed = this.findQuestion(questionId);
        return Boolean(indexed && indexed.question.tiempoAparicion < duration);
      });
      if (this.active && this.activeOrigin === "automatic" &&
          this.active.question.tiempoAparicion >= duration) {
        this.closeActive();
      }
    }
    this.drainQueues();
  }

  handleEnded(): void {
    const duration = this.media.duration;
    const endTime = isFinitePositive(duration) ? duration : finiteTime(this.media.currentTime);
    if (endTime !== null) {
      this.maxForwardTime = Math.max(this.maxForwardTime, endTime);
      this.startedPlayback = true;
      for (const indexed of this.questions) {
        const question = indexed.question;
        if (question.tiempoAparicion < endTime && this.isAutoEligible(question)) {
          this.enqueueAutomatic(question.questionId);
        }
      }
    }
    this.lastProcessedTime = finiteTime(this.media.currentTime) ?? this.lastProcessedTime;
    this.seekCursor = null;
    this.drainQueues();
  }

  private processPlaybackPosition(): void {
    const currentTime = finiteTime(this.media.currentTime);
    if (currentTime === null) return;
    if (currentTime > this.lastProcessedTime) {
      this.enqueueBetween(this.lastProcessedTime, currentTime);
      this.maxForwardTime = Math.max(this.maxForwardTime, currentTime);
    }
    this.lastProcessedTime = currentTime;
    this.drainQueues();
  }

  private processSeekPosition(): void {
    const currentTime = finiteTime(this.media.currentTime);
    if (currentTime === null || this.seekCursor === null) return;
    if (currentTime > this.seekCursor) {
      this.enqueueBetween(this.seekCursor, currentTime);
      this.maxForwardTime = Math.max(this.maxForwardTime, currentTime);
    }
    this.seekCursor = currentTime;
    this.lastProcessedTime = currentTime;
    this.drainQueues();
  }

  private enqueueBetween(start: number, end: number): void {
    if (end <= start) return;
    for (const { question } of this.questions) {
      if (question.tiempoAparicion > start && question.tiempoAparicion <= end &&
          this.isAutoEligible(question)) {
        this.enqueueAutomatic(question.questionId);
      }
    }
  }

  private enqueueAtZero(): void {
    for (const { question } of this.questions) {
      if (question.tiempoAparicion === 0 && this.isAutoEligible(question)) {
        this.enqueueAutomatic(question.questionId);
      }
    }
  }

  private isAutoEligible(question: VideoQuizQuestion): boolean {
    if (question.status !== "pending" || this.deferred.has(question.questionId)) return false;
    const duration = this.media.duration;
    return !isFinitePositive(duration) || question.tiempoAparicion < duration;
  }

  private enqueueAutomatic(questionId: string): void {
    if (this.active?.question.questionId === questionId ||
        this.automaticQueue.includes(questionId) ||
        this.manualQueue.includes(questionId) ||
        this.deferred.has(questionId)) return;
    const indexed = this.findQuestion(questionId);
    if (!indexed || !this.isAutoEligible(indexed.question)) return;
    this.automaticQueue.push(questionId);
    this.automaticQueue.sort((leftId, rightId) => {
      const left = this.findQuestion(leftId)!;
      const right = this.findQuestion(rightId)!;
      return left.question.tiempoAparicion - right.question.tiempoAparicion || left.index - right.index;
    });
  }

  private drainQueues(): void {
    if (this.active) return;

    while (this.manualQueue.length || this.automaticQueue.length) {
      const manualId = this.manualQueue.shift();
      const questionId = manualId ?? this.automaticQueue.shift()!;
      const indexed = this.findQuestion(questionId);
      if (!indexed) continue;
      if (manualId === undefined && !this.isAutoEligible(indexed.question)) continue;
      this.beginQuestion(indexed, manualId === undefined ? "automatic" : "manual");
      return;
    }

    this.finishInterruption();
  }

  private beginQuestion(indexed: IndexedQuestion, origin: QuestionOrigin): void {
    if (!this.interruptionActive) {
      this.interruptionActive = true;
      this.resumeAfterQuestions = !this.media.paused && !this.media.ended;
    }
    this.active = indexed;
    this.activeOrigin = origin;
    this.callbacks.onActiveChange(indexed.question, origin);
    if (!this.media.paused) this.media.pause();
  }

  private finishInterruption(): void {
    if (!this.interruptionActive) return;
    const shouldResume = this.resumeAfterQuestions && !this.media.ended;
    this.interruptionActive = false;
    this.resumeAfterQuestions = false;
    if (shouldResume) {
      void this.media.play().catch(() => this.callbacks.onPlaybackError());
    }
  }

  private findQuestion(questionId: string): IndexedQuestion | undefined {
    return this.questions.find(({ question }) => question.questionId === questionId);
  }
}

function statusLabel(status: QuizQuestionStatus): string {
  switch (status) {
    case "pending": return "Pendiente";
    case "skipped": return "Saltada";
    case "correct": return "Correcta";
    case "incorrect": return "Incorrecta";
  }
}

function statusSymbol(status: QuizQuestionStatus): string {
  switch (status) {
    case "pending": return "○";
    case "skipped": return "↻";
    case "correct": return "✓";
    case "incorrect": return "×";
  }
}

export function formatQuizTimestamp(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainingSeconds = total % 60;
  if (hours > 0) {
    return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`;
  }
  return `${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`;
}

function createMarkerButton(
  question: VideoQuizQuestion,
  index: number,
  onClick: (button: HTMLButtonElement) => void,
): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `video-quiz-marker video-quiz-marker--${question.status}`;
  button.dataset.questionId = question.questionId;
  button.setAttribute(
    "aria-label",
    `Pregunta ${index + 1}, ${formatQuizTimestamp(question.tiempoAparicion)}, estado ${statusLabel(question.status).toLowerCase()}`,
  );
  const symbol = document.createElement("span");
  symbol.className = "video-quiz-marker__symbol";
  symbol.setAttribute("aria-hidden", "true");
  symbol.textContent = statusSymbol(question.status);
  const number = document.createElement("span");
  number.className = "video-quiz-marker__number";
  number.setAttribute("aria-hidden", "true");
  number.textContent = String(index + 1);
  button.append(symbol, number);
  button.addEventListener("click", () => onClick(button));
  return button;
}

function createStatusLine(status: QuizQuestionStatus): HTMLParagraphElement {
  const line = document.createElement("p");
  line.className = `video-quiz-card__status video-quiz-card__status--${status}`;
  const symbol = document.createElement("span");
  symbol.setAttribute("aria-hidden", "true");
  symbol.textContent = statusSymbol(status);
  const label = document.createElement("span");
  label.textContent = statusLabel(status);
  line.append(symbol, label);
  return line;
}

export type VideoQuizElements = {
  root: HTMLElement;
  status: HTMLElement;
  summary: HTMLElement;
  toggle: HTMLButtonElement;
  toggleIcon: HTMLElement;
  panel: HTMLElement;
  pendingNotice: HTMLElement;
  pendingCopy: HTMLElement;
  openPendingButton: HTMLButtonElement;
  timeline: HTMLElement;
  svg: SVGSVGElement;
  list: HTMLOListElement;
  outOfRange: HTMLElement;
  outOfRangeList: HTMLOListElement;
  card: HTMLElement;
  cardNumber: HTMLElement;
  cardQuestion: HTMLElement;
  cardTimestamp: HTMLElement;
  cardStatus: HTMLElement;
  cardError: HTMLElement;
  cardForm: HTMLElement;
  cardFeedback: HTMLElement;
  closeButton: HTMLButtonElement;
  skipButton: HTMLButtonElement;
};

function requireQuizElements(): VideoQuizElements {
  const query = <T extends Element>(selector: string): T => {
    const element = document.querySelector<T>(selector);
    if (!element) throw new Error(`Falta el elemento de cuestionario ${selector}.`);
    return element;
  };
  return {
    root: query<HTMLElement>("#lesson-video-quiz"),
    status: query<HTMLElement>("#video-quiz-status"),
    summary: query<HTMLElement>("#video-quiz-summary"),
    toggle: query<HTMLButtonElement>("#video-quiz-toggle"),
    toggleIcon: query<HTMLElement>("#video-quiz-toggle-icon"),
    panel: query<HTMLElement>("#video-quiz-panel"),
    pendingNotice: query<HTMLElement>("#video-quiz-pending-notice"),
    pendingCopy: query<HTMLElement>("#video-quiz-pending-copy"),
    openPendingButton: query<HTMLButtonElement>("#video-quiz-open-pending"),
    timeline: query<HTMLElement>("#video-quiz-timeline"),
    svg: query<SVGSVGElement>("#video-quiz-svg"),
    list: query<HTMLOListElement>("#video-quiz-list"),
    outOfRange: query<HTMLElement>("#video-quiz-out-of-range"),
    outOfRangeList: query<HTMLOListElement>("#video-quiz-out-of-range-list"),
    card: query<HTMLElement>("#video-quiz-card"),
    cardNumber: query<HTMLElement>("#video-quiz-card-number"),
    cardQuestion: query<HTMLElement>("#video-quiz-card-question"),
    cardTimestamp: query<HTMLElement>("#video-quiz-card-timestamp"),
    cardStatus: query<HTMLElement>("#video-quiz-card-status"),
    cardError: query<HTMLElement>("#video-quiz-card-error"),
    cardForm: query<HTMLElement>("#video-quiz-card-form"),
    cardFeedback: query<HTMLElement>("#video-quiz-card-feedback"),
    closeButton: query<HTMLButtonElement>("#video-quiz-close"),
    skipButton: query<HTMLButtonElement>("#video-quiz-skip"),
  };
}

function addSvgLine(svg: SVGSVGElement, x1: number, y1: number, x2: number, y2: number, className: string): void {
  const line = document.createElementNS(SVG_NAMESPACE, "line");
  line.setAttribute("x1", String(x1));
  line.setAttribute("y1", String(y1));
  line.setAttribute("x2", String(x2));
  line.setAttribute("y2", String(y2));
  line.setAttribute("class", className);
  svg.append(line);
}

type VideoQuizAnswerFormView = {
  form: HTMLFormElement;
  getAnswer: () => VideoQuizAnswer;
};

function createAnswerForm(question: VideoQuizQuestion): VideoQuizAnswerFormView {
  const model = videoQuizAnswerFormModel(question);
  const form = document.createElement("form");
  form.className = "video-quiz-answer-form";

  if (model.type === "choices") {
    const fieldset = document.createElement("fieldset");
    const legend = document.createElement("legend");
    legend.textContent = question.tipoInteraccion === "verdadero_falso"
      ? "Elige verdadero o falso"
      : "Selecciona una opción";
    const options = document.createElement("div");
    options.className = "video-quiz-answer-options";
    for (const option of model.options) {
      const label = document.createElement("label");
      label.className = "video-quiz-answer-option";
      const input = document.createElement("input");
      input.type = "radio";
      input.name = "video-quiz-choice";
      input.value = option.value;
      input.required = true;
      const text = document.createElement("span");
      text.textContent = option.text;
      label.append(input, text);
      options.append(label);
    }
    fieldset.append(legend, options);
    form.append(fieldset);
    return {
      form,
      getAnswer: () => ({
        valor: form.querySelector<HTMLInputElement>('input[name="video-quiz-choice"]:checked')?.value ?? "",
      }),
    };
  }

  if (model.type === "matching") {
    const fieldset = document.createElement("fieldset");
    const legend = document.createElement("legend");
    legend.textContent = "Relaciona los elementos de ambas columnas";
    const list = document.createElement("ul");
    list.className = "video-quiz-match-list";
    for (const left of model.left) {
      const row = document.createElement("li");
      row.className = "video-quiz-match-row";
      const label = document.createElement("label");
      label.htmlFor = `video-quiz-match-${left.id}`;
      label.textContent = left.texto;
      const select = document.createElement("select");
      select.id = `video-quiz-match-${left.id}`;
      select.dataset.leftId = left.id;
      select.required = true;
      select.setAttribute("aria-label", `Relaciona: ${left.texto}`);
      const placeholder = document.createElement("option");
      placeholder.value = "";
      placeholder.textContent = "Selecciona un elemento";
      select.append(placeholder);
      for (const right of model.right) {
        const option = document.createElement("option");
        option.value = right.id;
        option.textContent = right.texto;
        select.append(option);
      }
      row.append(label, select);
      list.append(row);
    }
    fieldset.append(legend, list);
    form.append(fieldset);
    return {
      form,
      getAnswer: () => ({
        parejas: Array.from(form.querySelectorAll<HTMLSelectElement>("select[data-left-id]"), (select) => ({
          izquierdaId: select.dataset.leftId ?? "",
          derechaId: select.value,
        })),
      }),
    };
  }

  if (model.type === "ordering") {
    const fieldset = document.createElement("fieldset");
    const legend = document.createElement("legend");
    legend.textContent = "Ordena los elementos";
    const list = document.createElement("ol");
    list.className = "video-quiz-order-list";
    let order = model.items.map(({ id }) => id);
    const renderOrder = () => {
      list.replaceChildren();
      order.forEach((id, index) => {
        const item = model.items.find((candidate) => candidate.id === id);
        if (!item) return;
        const row = document.createElement("li");
        row.className = "video-quiz-order-row";
        const text = document.createElement("span");
        text.textContent = item.texto;
        const controls = document.createElement("span");
        controls.className = "video-quiz-order-controls";
        const up = document.createElement("button");
        up.type = "button";
        up.textContent = "↑";
        up.setAttribute("aria-label", `Subir: ${item.texto}`);
        up.dataset.orderItemId = item.id;
        up.disabled = index === 0;
        up.addEventListener("click", () => {
          [order[index - 1], order[index]] = [order[index], order[index - 1]];
          renderOrder();
          Array.from(list.querySelectorAll<HTMLButtonElement>("button"))
            .find((button) => button.dataset.orderItemId === item.id && !button.disabled)?.focus();
        });
        const down = document.createElement("button");
        down.type = "button";
        down.textContent = "↓";
        down.setAttribute("aria-label", `Bajar: ${item.texto}`);
        down.dataset.orderItemId = item.id;
        down.disabled = index === order.length - 1;
        down.addEventListener("click", () => {
          [order[index], order[index + 1]] = [order[index + 1], order[index]];
          renderOrder();
          Array.from(list.querySelectorAll<HTMLButtonElement>("button"))
            .find((button) => button.getAttribute("aria-label") === `Bajar: ${item.texto}`)?.focus();
        });
        controls.append(up, down);
        row.append(text, controls);
        list.append(row);
      });
    };
    renderOrder();
    fieldset.append(legend, list);
    form.append(fieldset);
    return { form, getAnswer: () => ({ orden: [...order] }) };
  }

  const fieldset = document.createElement("fieldset");
  const legend = document.createElement("legend");
  legend.textContent = "Completa los espacios";
  const template = document.createElement("p");
  template.className = "video-quiz-blank-template";
  let cursor = 0;
  const unplacedBlanks: PublicBlank[] = [];
  for (const blank of model.huecos) {
    const position = blank.marcador ? model.plantilla.indexOf(blank.marcador, cursor) : -1;
    if (position < 0) {
      unplacedBlanks.push(blank);
      continue;
    }
    template.append(document.createTextNode(model.plantilla.slice(cursor, position)));
    const input = document.createElement("input");
    input.type = "text";
    input.required = true;
    input.dataset.blankId = blank.id;
    input.setAttribute("aria-label", `Respuesta para ${blank.marcador || blank.id}`);
    template.append(input);
    cursor = position + blank.marcador.length;
  }
  template.append(document.createTextNode(model.plantilla.slice(cursor)));
  fieldset.append(legend, template);
  for (const blank of unplacedBlanks) {
    const label = document.createElement("label");
    label.className = "video-quiz-blank-label";
    label.textContent = blank.marcador || "Respuesta";
    const input = document.createElement("input");
    input.type = "text";
    input.required = true;
    input.dataset.blankId = blank.id;
    input.setAttribute("aria-label", `Respuesta para ${blank.marcador || blank.id}`);
    label.append(input);
    fieldset.append(label);
  }
  form.append(fieldset);
  return {
    form,
    getAnswer: () => ({
      huecos: Object.fromEntries(
        Array.from(form.querySelectorAll<HTMLInputElement>("input[data-blank-id]"), (input) => [
          input.dataset.blankId ?? "",
          input.value,
        ]),
      ),
    }),
  };
}

function renderManualQuestionList(
  list: HTMLOListElement,
  questions: VideoQuizQuestion[],
  controller: VideoQuizPlaybackController,
  rememberFocus: (button: HTMLButtonElement) => void,
  registerMarker: (questionId: string, button: HTMLButtonElement) => void,
): void {
  list.replaceChildren();
  for (const [index, question] of questions.entries()) {
    const item = document.createElement("li");
    const button = createMarkerButton(question, index, (clicked) => {
      rememberFocus(clicked);
      controller.openMarker(question.questionId);
    });
    const time = document.createElement("span");
    time.className = "video-quiz-list__timestamp";
    time.textContent = formatQuizTimestamp(question.tiempoAparicion);
    item.append(button, time);
    list.append(item);
    registerMarker(question.questionId, button);
  }
}

function renderQuestionMarkers(
  elements: VideoQuizElements,
  questions: VideoQuizQuestion[],
  duration: number,
  controller: VideoQuizPlaybackController,
  rememberFocus: (button: HTMLButtonElement) => void,
  registerMarker: (questionId: string, button: HTMLButtonElement) => void,
): void {
  elements.list.replaceChildren();
  elements.outOfRangeList.replaceChildren();
  elements.svg.replaceChildren();

  if (!isFinitePositive(duration)) {
    elements.timeline.hidden = true;
    elements.list.hidden = false;
    renderManualQuestionList(elements.list, questions, controller, rememberFocus, registerMarker);
    elements.outOfRange.hidden = true;
    return;
  }

  elements.timeline.hidden = false;
  const width = elements.timeline.clientWidth;
  if (!isFinitePositive(width)) {
    elements.timeline.hidden = true;
    elements.list.hidden = false;
    renderManualQuestionList(elements.list, questions, controller, rememberFocus, registerMarker);
    elements.outOfRange.hidden = true;
    return;
  }

  const inRange = questions.filter((question) => question.tiempoAparicion <= duration);
  const outOfRange = questions
    .map((question, index) => ({ question, index }))
    .filter(({ question }) => question.tiempoAparicion > duration);
  elements.list.hidden = true;
  elements.timeline.hidden = inRange.length === 0;
  if (inRange.length === 0) {
    elements.outOfRange.hidden = outOfRange.length === 0;
    for (const { question, index } of outOfRange) {
      const item = document.createElement("li");
      const button = createMarkerButton(question, index, (clicked) => {
        rememberFocus(clicked);
        controller.openMarker(question.questionId);
      });
      const label = document.createElement("span");
      label.className = "video-quiz-list__timestamp";
      label.textContent = `${formatQuizTimestamp(question.tiempoAparicion)} · Fuera de la duración del vídeo`;
      item.append(button, label);
      elements.outOfRangeList.append(item);
      registerMarker(question.questionId, button);
    }
    return;
  }
  const placements = calculateMarkerPlacements(questions, duration, width);
  const laneCount = placements.reduce((count, placement) => Math.max(count, placement.lane + 1), 0);
  const baseline = laneCount * TIMELINE_LANE_HEIGHT + TIMELINE_BOTTOM_SPACE;
  const height = baseline + 8;
  elements.svg.setAttribute("width", String(width));
  elements.svg.setAttribute("height", String(height));
  elements.svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  elements.svg.setAttribute("preserveAspectRatio", "none");
  elements.svg.setAttribute("role", "group");
  elements.svg.setAttribute("aria-label", "Marcadores de preguntas del vídeo");
  addSvgLine(elements.svg, 0, baseline, width, baseline, "video-quiz-track__rail");

  for (const placement of placements) {
    const question = questions[placement.index];
    const marker = createMarkerButton(question, placement.index, (clicked) => {
      rememberFocus(clicked);
      controller.openMarker(question.questionId);
    });
    addSvgLine(
      elements.svg,
      placement.anchorX,
      baseline,
      placement.visualX,
      placement.lane * TIMELINE_LANE_HEIGHT + 22,
      "video-quiz-track__connector",
    );
    const markerSlot = document.createElementNS(SVG_NAMESPACE, "foreignObject");
    markerSlot.setAttribute("x", String(placement.visualX - TIMELINE_MARKER_WIDTH / 2));
    markerSlot.setAttribute("y", String(placement.lane * TIMELINE_LANE_HEIGHT));
    markerSlot.setAttribute("width", String(TIMELINE_MARKER_WIDTH));
    markerSlot.setAttribute("height", "44");
    markerSlot.append(marker);
    elements.svg.append(markerSlot);
    registerMarker(question.questionId, marker);
  }

  elements.outOfRange.hidden = outOfRange.length === 0;
  for (const { question, index } of outOfRange) {
    const item = document.createElement("li");
    const button = createMarkerButton(question, index, (clicked) => {
      rememberFocus(clicked);
      controller.openMarker(question.questionId);
    });
    const label = document.createElement("span");
    label.className = "video-quiz-list__timestamp";
    label.textContent = `${formatQuizTimestamp(question.tiempoAparicion)} · Fuera de la duración del vídeo`;
    item.append(button, label);
    elements.outOfRangeList.append(item);
    registerMarker(question.questionId, button);
  }
}

export function initializeVideoQuiz(options: {
  video: HTMLVideoElement;
  courseId: string;
  contentId: string;
  token: string;
}): void {
  const elements = requireQuizElements();
  const markerButtons = new Map<string, HTMLButtonElement>();
  const panelState = new VideoQuizPanelState(window.matchMedia("(max-width: 780px)").matches);
  let focusReturn: HTMLElement = options.video;
  let questions: VideoQuizQuestion[] = [];
  let resizeFrame: number | null = null;
  let attemptId = "";
  const submissionGuard = new VideoQuizSubmissionGuard();
  let controller!: VideoQuizPlaybackController;
  let feedbackQuestion: VideoQuizQuestion | null = null;

  const renderMarkers = () => {
    const focusedQuestionId = focusReturn.dataset.questionId;
    markerButtons.clear();
    renderQuestionMarkers(
      elements,
      questions,
      options.video.duration,
      controller,
      (button) => { focusReturn = button; },
      (questionId, button) => markerButtons.set(questionId, button),
    );
    if (focusedQuestionId) focusReturn = markerButtons.get(focusedQuestionId) ?? options.video;
    else if (!focusReturn.isConnected) focusReturn = options.video;
  };

  const updateSummary = () => {
    elements.summary.textContent = summarizeVideoQuizQuestions(questions);
  };

  const updatePendingNotice = () => {
    const active = controller?.activeQuestion;
    const show = Boolean(active && panelState.shouldShowPendingNotice);
    elements.pendingNotice.hidden = !show;
    if (!active || !show) return;
    const index = questions.findIndex((question) => question.questionId === active.questionId);
    elements.pendingCopy.textContent = active.status === "pending"
      ? `Pregunta ${index + 1} pendiente. El vídeo está en pausa.`
      : `Pregunta ${index + 1}: resultado ${statusLabel(active.status).toLowerCase()}. El vídeo está en pausa.`;
    elements.openPendingButton.textContent = active.status === "pending"
      ? "Abrir pregunta"
      : "Abrir resultado";
  };

  const applyPanelState = (refreshMarkers: boolean) => {
    const collapsed = panelState.isCollapsed;
    elements.root.dataset.collapsed = String(collapsed);
    elements.toggle.setAttribute("aria-expanded", String(!collapsed));
    elements.toggleIcon.textContent = collapsed ? "+" : "−";
    elements.panel.hidden = collapsed;
    updatePendingNotice();
    if (refreshMarkers && !collapsed) renderMarkers();
    if (collapsed && controller?.activeQuestion) elements.toggle.focus();
  };

  const renderActiveCard = (question: VideoQuizQuestion, origin: QuestionOrigin | null) => {
    const index = questions.findIndex((item) => item.questionId === question.questionId);
    elements.cardNumber.textContent = `Pregunta ${index + 1}`;
    elements.cardQuestion.textContent = question.enunciado;
    elements.cardTimestamp.textContent = `Momento del vídeo: ${formatQuizTimestamp(question.tiempoAparicion)}`;
    elements.cardStatus.replaceChildren(createStatusLine(question.status));
    elements.cardError.textContent = "";
    elements.cardError.hidden = true;
    elements.cardForm.replaceChildren();
    elements.cardFeedback.replaceChildren();
    elements.card.dataset.origin = origin ?? "";
    elements.card.hidden = false;

    const canAnswer = question.status === "pending" || question.status === "skipped";
    elements.closeButton.textContent = canAnswer ? "Cerrar" : "Continuar vídeo";
    elements.closeButton.disabled = submissionGuard.isBusy;
    elements.skipButton.hidden = question.status !== "pending";
    elements.skipButton.disabled = submissionGuard.isBusy;

    if (canAnswer) {
      try {
        const formView = createAnswerForm(question);
        const submit = document.createElement("button");
        submit.className = "button button--primary";
        submit.type = "submit";
        submit.textContent = "Enviar respuesta";
        const actions = document.createElement("div");
        actions.className = "video-quiz-answer-actions";
        actions.append(submit);
        formView.form.append(actions);
        formView.form.addEventListener("submit", (event) => {
          event.preventDefault();
          if (submissionGuard.isBusy) return;
          const answer = formView.getAnswer();
          const validationError = validateVideoQuizAnswer(question, answer);
          if (validationError) {
            elements.cardError.textContent = validationError;
            elements.cardError.hidden = false;
            return;
          }
          void sendAnswer(question, answer, formView.form);
        });
        elements.cardForm.append(formView.form);
      } catch (error) {
        elements.cardError.textContent = error instanceof Error
          ? error.message
          : "No se pudo mostrar el formulario de respuesta.";
        elements.cardError.hidden = false;
      }
      return;
    }

    const feedback = document.createElement("p");
    feedback.className = "video-quiz-card__feedback";
    if (question.status === "skipped") {
      feedback.textContent = "Esta pregunta está saltada. Puedes responderla si lo deseas.";
      elements.cardFeedback.append(feedback);
      return;
    }
    feedback.textContent = question.status === "correct"
      ? "Tu respuesta es correcta."
      : "Tu respuesta es incorrecta.";
    elements.cardFeedback.append(feedback);
    if (question.explicacion) {
      const explanation = document.createElement("p");
      explanation.className = "video-quiz-card__feedback";
      explanation.textContent = `Explicación: ${question.explicacion}`;
      elements.cardFeedback.append(explanation);
    }
  };

  const setRequestBusy = (form: HTMLFormElement | null, busy: boolean) => {
    if (form) {
      form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>(
        "input, select, button",
      ).forEach((control) => { control.disabled = busy; });
    }
    elements.closeButton.disabled = busy;
    elements.skipButton.disabled = busy;
  };

  const reportCardError = (error: unknown) => {
    elements.cardError.textContent = error instanceof Error
      ? error.message
      : "No se pudo guardar la interacción. Inténtalo de nuevo.";
    elements.cardError.hidden = false;
  };

  const renderSavedResult = (
    question: VideoQuizQuestion,
    result: VideoQuizMutationResult,
    answer: VideoQuizAnswer | null,
  ) => {
    question.status = result.status;
    question.answer = answer;
    question.tiempoVideo = result.tiempoVideo;
    if (result.explicacion !== undefined) question.explicacion = result.explicacion;
    controller.updateQuestionStatus(question.questionId, result.status);
    updateSummary();
    renderMarkers();
    feedbackQuestion = question;
    renderActiveCard(question, controller.activeQuestionOrigin);
    elements.closeButton.textContent = "Cerrar resultado";
    if (result.status === "skipped") {
      elements.cardForm.replaceChildren();
      elements.cardFeedback.replaceChildren();
      const feedback = document.createElement("p");
      feedback.className = "video-quiz-card__feedback";
      feedback.textContent = "La pregunta se ha guardado como saltada y no cuenta como incorrecta.";
      elements.cardFeedback.append(feedback);
    }
    const resultLabel = result.status === "correct"
      ? "Respuesta correcta."
      : result.status === "incorrect"
        ? "Respuesta incorrecta."
        : "Pregunta guardada como saltada; no cuenta como incorrecta.";
    elements.status.textContent = result.explicacion
      ? `${resultLabel} ${result.explicacion}`
      : resultLabel;
    elements.status.hidden = false;
    controller.closeActive();
    if (feedbackQuestion) elements.closeButton.focus();
    updatePendingNotice();
  };

  const sendAnswer = async (
    question: VideoQuizQuestion,
    answer: VideoQuizAnswer,
    form: HTMLFormElement,
  ) => {
    if (!attemptId || !submissionGuard.tryStart()) return;
    setRequestBusy(form, true);
    elements.cardError.hidden = true;
    try {
      const result = await submitVideoQuizAnswer(
        options.courseId,
        options.contentId,
        attemptId,
        question.questionId,
        options.token,
        answer,
      );
      if (result.questionId !== question.questionId) {
        throw new Error("El servidor devolvió un resultado para otra pregunta.");
      }
      submissionGuard.finish();
      renderSavedResult(question, result, answer);
    } catch (error) {
      reportCardError(error);
      setRequestBusy(form, false);
    } finally {
      submissionGuard.finish();
    }
  };

  const sendSkip = async (question: VideoQuizQuestion) => {
    if (!attemptId || !submissionGuard.tryStart()) return;
    const form = elements.cardForm.querySelector<HTMLFormElement>("form");
    setRequestBusy(form, true);
    elements.cardError.hidden = true;
    try {
      const result = await skipVideoQuizQuestion(
        options.courseId,
        options.contentId,
        attemptId,
        question.questionId,
        options.token,
      );
      if (result.questionId !== question.questionId) {
        throw new Error("El servidor devolvió un resultado para otra pregunta.");
      }
      submissionGuard.finish();
      renderSavedResult(question, result, null);
    } catch (error) {
      reportCardError(error);
      setRequestBusy(form, false);
    } finally {
      submissionGuard.finish();
    }
  };

  controller = new VideoQuizPlaybackController(options.video, {
    onActiveChange: (question, origin) => {
      if (!question) {
        elements.pendingNotice.hidden = true;
        if (feedbackQuestion) {
          elements.card.hidden = false;
          elements.closeButton.textContent = "Cerrar resultado";
          return;
        }
        elements.card.hidden = true;
        focusReturn.focus();
        return;
      }
      feedbackQuestion = null;
      renderActiveCard(question, origin);
      updatePendingNotice();
      if (panelState.shouldShowPendingNotice) elements.openPendingButton.focus();
      else elements.card.focus();
    },
    onPlaybackError: () => {
      elements.status.textContent = "La pregunta se cerró, pero el vídeo no pudo reanudarse. Pulsa reproducir para continuar.";
      elements.status.hidden = false;
    },
    onDeferredByPlay: (questionIds) => {
      const numeros = questionIds
        .map((id) => questions.findIndex((question) => question.questionId === id) + 1)
        .filter((numero) => numero > 0);
      elements.status.textContent = numeros.length === 1
        ? `La pregunta ${numeros[0]} queda pendiente. Puedes responderla cuando quieras desde su marcador.`
        : `Las preguntas ${numeros.join(", ")} quedan pendientes. Puedes responderlas cuando quieras desde sus marcadores.`;
      elements.status.hidden = false;
      updatePendingNotice();
    },
  });

  const handlers: Array<[string, () => void]> = [
    ["loadedmetadata", () => { controller.handleDurationChange(); renderMarkers(); }],
    ["durationchange", () => { controller.handleDurationChange(); renderMarkers(); }],
    ["timeupdate", () => controller.handleTimeUpdate()],
    ["seeking", () => controller.handleSeeking()],
    ["seeked", () => { controller.handleSeeked(); renderMarkers(); }],
    ["play", () => controller.handlePlay()],
    ["pause", () => controller.handlePause()],
    ["ended", () => controller.handleEnded()],
  ];
  for (const [event, handler] of handlers) options.video.addEventListener(event, handler);

  elements.toggle.addEventListener("click", () => {
    panelState.toggle();
    applyPanelState(true);
    if (!panelState.isCollapsed && controller.activeQuestion) elements.card.focus();
  });

  elements.openPendingButton.addEventListener("click", () => {
    if (panelState.isCollapsed) panelState.toggle();
    applyPanelState(true);
    elements.card.focus();
  });

  elements.closeButton.addEventListener("click", () => {
    if (controller.activeQuestion) {
      controller.closeActive();
      if (!controller.activeQuestion && !feedbackQuestion) focusReturn.focus();
      return;
    }
    if (feedbackQuestion) {
      feedbackQuestion = null;
      elements.card.hidden = true;
      focusReturn.focus();
    }
  });

  elements.skipButton.addEventListener("click", () => {
    const question = controller.activeQuestion;
    if (question?.status === "pending") void sendSkip(question);
  });

  let previousMobileState = window.matchMedia("(max-width: 780px)").matches;
  const updateResponsivePanel = () => {
    const isMobile = window.matchMedia("(max-width: 780px)").matches;
    const wasCollapsed = panelState.isCollapsed;
    const collapsed = panelState.setViewport(isMobile);
    if (previousMobileState !== isMobile || wasCollapsed !== collapsed) {
      previousMobileState = isMobile;
      applyPanelState(true);
    }
  };
  applyPanelState(false);

  const scheduleMarkerRender = () => {
    if (resizeFrame !== null) window.cancelAnimationFrame(resizeFrame);
    resizeFrame = window.requestAnimationFrame(() => {
      resizeFrame = null;
      updateResponsivePanel();
      if (!elements.root.hidden) renderMarkers();
    });
  };
  window.addEventListener("resize", scheduleMarkerRender);

  void requestVideoQuizStart(options.courseId, options.contentId, options.token)
    .then((result) => {
      if (result.status !== "ready") {
        for (const [event, handler] of handlers) options.video.removeEventListener(event, handler);
        window.removeEventListener("resize", scheduleMarkerRender);
        elements.root.hidden = true;
        return;
      }
      questions = result.questions;
      attemptId = result.attemptId;
      elements.root.hidden = false;
      elements.status.hidden = true;
      updateSummary();
      renderMarkers();
      controller.setQuestions(questions);
    })
    .catch((error: unknown) => {
      for (const [event, handler] of handlers) options.video.removeEventListener(event, handler);
      window.removeEventListener("resize", scheduleMarkerRender);
      elements.root.hidden = false;
      elements.timeline.hidden = true;
      elements.list.hidden = true;
      elements.outOfRange.hidden = true;
      elements.status.textContent = error instanceof Error
        ? error.message
        : "No se pudo cargar el cuestionario. El vídeo sigue disponible.";
      elements.status.hidden = false;
    });
}
