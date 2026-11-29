import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  calculateMarkerPlacements,
  requestVideoQuizStart,
  skipVideoQuizQuestion,
  submitVideoQuizAnswer,
  summarizeVideoQuizQuestions,
  validateVideoQuizAnswer,
  videoQuizAnswerFormModel,
  VideoQuizPanelState,
  VideoQuizPlaybackController,
  VideoQuizSubmissionGuard,
  type VideoQuizFetcher,
  type VideoQuizMedia,
  type VideoQuizQuestion,
} from "../../web/video-quiz";

class FakeVideo implements VideoQuizMedia {
  currentTime = 0;
  duration = 100;
  paused = true;
  ended = false;
  seeking = false;

  pause(): void {
    this.paused = true;
  }

  play(): Promise<void> {
    this.paused = false;
    return Promise.resolve();
  }
}

function question(
  questionId: string,
  tiempoAparicion: number,
  status: VideoQuizQuestion["status"] = "pending",
): VideoQuizQuestion {
  return {
    questionId,
    enunciado: `Enunciado ${questionId}`,
    tipoInteraccion: "opcion_multiple",
    tiempoAparicion,
    tiempoVideo: Math.max(0, tiempoAparicion - 2),
    concepto: "Concepto",
    configuracion: null,
    opciones: [],
    status,
    answer: null,
  };
}

function interactiveQuestion(
  type: VideoQuizQuestion["tipoInteraccion"],
  configuration: unknown,
  options: VideoQuizQuestion["opciones"] = [],
): VideoQuizQuestion {
  return {
    ...question(type, 10),
    tipoInteraccion: type,
    configuracion: configuration,
    opciones: options,
  };
}

function createController(video = new FakeVideo()) {
  const controller = new VideoQuizPlaybackController(video, {
    onActiveChange: () => {},
    onPlaybackError: () => {},
  });
  return { controller, video };
}

function startPlayback(controller: VideoQuizPlaybackController, video: FakeVideo): void {
  video.paused = false;
  controller.handlePlay();
}

function updateTime(controller: VideoQuizPlaybackController, video: FakeVideo, time: number): void {
  video.currentTime = time;
  controller.handleTimeUpdate();
}

function activeQuestionId(controller: VideoQuizPlaybackController): string | null {
  return controller.activeQuestion?.questionId ?? null;
}

function seek(controller: VideoQuizPlaybackController, video: FakeVideo, time: number): void {
  video.seeking = true;
  video.currentTime = time;
  controller.handleSeeking();
  video.seeking = false;
  controller.handleSeeked();
  controller.handleTimeUpdate();
}

function jsonResponse(payload: unknown, ok = true, status = 200) {
  return { ok, status, json: async () => payload };
}

const startQuestion = {
  questionId: "501",
  enunciado: "¿Qué valor devuelve esta expresión?",
  tipoInteraccion: "opcion_multiple",
  tiempoAparicion: 12,
  tiempoVideo: 8,
  concepto: "Valores",
  configuracion: null,
  opciones: [{ value: "a", text: "Primera opción" }],
  status: "pending",
  answer: null,
};

describe("inicio del cuestionario de vídeo", () => {
  test("no_quiz y empty se aceptan como respuestas normales sin preguntas", async () => {
    const fetcher: VideoQuizFetcher = async () => jsonResponse({
      contentId: "34",
      evaluationId: null,
      attemptId: null,
      status: "no_quiz",
      questions: [],
    });
    const noQuiz = await requestVideoQuizStart("12", "34", "jwt", fetcher);
    assert.equal(noQuiz.status, "no_quiz");
    if (noQuiz.status === "no_quiz") assert.deepEqual(noQuiz.questions, []);

    const emptyFetcher: VideoQuizFetcher = async () => jsonResponse({
      contentId: "34",
      evaluationId: "50",
      attemptId: null,
      status: "empty",
      questions: [],
    });
    const empty = await requestVideoQuizStart("12", "34", "jwt", emptyFetcher);
    assert.equal(empty.status, "empty");
    if (empty.status === "empty") assert.equal(empty.attemptId, null);
  });

  test("usa el endpoint documentado y el JWT de la sesión", async () => {
    let receivedUrl = "";
    let receivedAuthorization = "";
    const fetcher: VideoQuizFetcher = async (url, init) => {
      receivedUrl = url;
      receivedAuthorization = init.headers.Authorization;
      return jsonResponse({
        contentId: "34",
        evaluationId: "50",
        attemptId: "100",
        status: "ready",
        questions: [startQuestion],
      });
    };
    const result = await requestVideoQuizStart("12", "34", "session-jwt", fetcher);
    assert.equal(receivedUrl, "/api/courses/12/lessons/34/video-quizzes/start");
    assert.equal(receivedAuthorization, "Bearer session-jwt");
    assert.equal(result.status, "ready");
    if (result.status === "ready") assert.equal(result.questions.length, 1);
  });

  test("expone errores de carga controlados sin convertirlos en una respuesta vacía", async () => {
    const fetcher: VideoQuizFetcher = async () =>
      jsonResponse({ error: "No se pudo cargar el cuestionario." }, false, 500);
    await assert.rejects(
      requestVideoQuizStart("12", "34", "jwt", fetcher),
      /No se pudo cargar el cuestionario/,
    );
  });

  test("normaliza el error de conexión sin bloquear la reproducción", async () => {
    const fetcher: VideoQuizFetcher = async () => {
      throw new TypeError("Failed to fetch");
    };
    await assert.rejects(
      requestVideoQuizStart("12", "34", "jwt", fetcher),
      /El vídeo sigue disponible/,
    );
  });
});

describe("formularios y respuestas de cuestionarios de vídeo", () => {
  const multipleChoice = interactiveQuestion("opcion_multiple", null, [
    { value: "a", text: "Primera" },
    { value: "b", text: "Segunda" },
  ]);
  const trueFalse = interactiveQuestion("verdadero_falso", null, [
    { value: "verdadero", text: "Verdadero" },
    { value: "falso", text: "Falso" },
  ]);
  const matching = interactiveQuestion("asociacion", {
    elementosIzquierda: [{ id: "l1", texto: "Uno" }, { id: "l2", texto: "Dos" }],
    elementosDerecha: [{ id: "r1", texto: "A" }, { id: "r2", texto: "B" }],
  });
  const ordering = interactiveQuestion("ordenar", {
    elementos: [{ id: "one", texto: "Primero" }, { id: "two", texto: "Segundo" }],
  });
  const blanks = interactiveQuestion("completar_espacios", {
    plantilla: "Saluda a ____",
    huecos: [{ id: "name", marcador: "____" }],
  });

  test("construye modelos de entrada con los datos públicos de los cinco tipos", () => {
    assert.deepEqual(videoQuizAnswerFormModel(multipleChoice), {
      type: "choices",
      options: multipleChoice.opciones,
    });
    assert.deepEqual(videoQuizAnswerFormModel(trueFalse), {
      type: "choices",
      options: trueFalse.opciones,
    });
    assert.deepEqual(videoQuizAnswerFormModel(matching), {
      type: "matching",
      left: [{ id: "l1", texto: "Uno" }, { id: "l2", texto: "Dos" }],
      right: [{ id: "r1", texto: "A" }, { id: "r2", texto: "B" }],
    });
    assert.deepEqual(videoQuizAnswerFormModel(ordering), {
      type: "ordering",
      items: [{ id: "one", texto: "Primero" }, { id: "two", texto: "Segundo" }],
    });
    assert.deepEqual(videoQuizAnswerFormModel(blanks), {
      type: "blanks",
      plantilla: "Saluda a ____",
      huecos: [{ id: "name", marcador: "____" }],
    });
  });

  test("valida las formas de respuesta y rechaza omisiones, IDs ajenos y duplicados", () => {
    assert.equal(validateVideoQuizAnswer(multipleChoice, { valor: "a" }), null);
    assert.match(validateVideoQuizAnswer(multipleChoice, { valor: "missing" }) ?? "", /opciones/);
    assert.equal(validateVideoQuizAnswer(trueFalse, { valor: "falso" }), null);
    assert.equal(validateVideoQuizAnswer(matching, {
      parejas: [
        { izquierdaId: "l1", derechaId: "r2" },
        { izquierdaId: "l2", derechaId: "r1" },
      ],
    }), null);
    assert.match(validateVideoQuizAnswer(matching, {
      parejas: [
        { izquierdaId: "l1", derechaId: "r1" },
        { izquierdaId: "l2", derechaId: "r1" },
      ],
    }) ?? "", /exactamente en una relación/);
    assert.equal(validateVideoQuizAnswer(ordering, { orden: ["two", "one"] }), null);
    assert.match(validateVideoQuizAnswer(ordering, { orden: ["one", "one"] }) ?? "", /exactamente una vez/);
    assert.equal(validateVideoQuizAnswer(blanks, { huecos: { name: "Ada" } }), null);
    assert.match(validateVideoQuizAnswer(blanks, { huecos: { name: "" } }) ?? "", /Completa/);
  });

  test("envía la respuesta en el contrato existente y obtiene solo el resultado evaluado", async () => {
    let receivedUrl = "";
    let receivedBody = "";
    const result = await submitVideoQuizAnswer(
      "12",
      "34",
      "100",
      "501",
      "jwt",
      { valor: "a" },
      async (url, init) => {
        receivedUrl = url;
        receivedBody = init.body ?? "";
        assert.equal(init.headers.Authorization, "Bearer jwt");
        assert.equal(init.headers["Content-Type"], "application/json");
        return jsonResponse({
          questionId: "501",
          status: "correct",
          explicacion: "Explicación posterior a la respuesta.",
          tiempoVideo: 8,
        });
      },
    );

    assert.equal(receivedUrl, "/api/courses/12/lessons/34/video-quizzes/100/questions/501/answer");
    assert.deepEqual(JSON.parse(receivedBody), { answer: { valor: "a" } });
    assert.deepEqual(result, {
      questionId: "501",
      status: "correct",
      explicacion: "Explicación posterior a la respuesta.",
      tiempoVideo: 8,
    });
  });

  test("registra skipped sin enviar una respuesta ficticia", async () => {
    let receivedUrl = "";
    const result = await skipVideoQuizQuestion(
      "12",
      "34",
      "100",
      "501",
      "jwt",
      async (url, init) => {
        receivedUrl = url;
        assert.equal(init.body, undefined);
        assert.equal(init.headers["Content-Type"], undefined);
        return jsonResponse({ questionId: "501", status: "skipped", tiempoVideo: 8 });
      },
    );
    assert.equal(receivedUrl, "/api/courses/12/lessons/34/video-quizzes/100/questions/501/skip");
    assert.equal(result.status, "skipped");
  });

  test("la banda informa cantidades y el panel se pliega solo al entrar en móvil", () => {
    const questions = [
      question("p", 1),
      question("s", 2, "skipped"),
      question("c", 3, "correct"),
      question("i", 4, "incorrect"),
    ];
    assert.equal(summarizeVideoQuizQuestions(questions), "4 preguntas · 1 pendiente · 2 respondidas · 1 saltadas");

    const mobile = new VideoQuizPanelState(true);
    assert.equal(mobile.isCollapsed, true);
    assert.equal(mobile.shouldShowPendingNotice, true);
    assert.equal(mobile.toggle(), false);
    assert.equal(mobile.shouldShowPendingNotice, false);
    assert.equal(mobile.toggle(), true);
    assert.equal(mobile.setViewport(false), false);
    assert.equal(mobile.isCollapsed, false);

    const desktop = new VideoQuizPanelState(false);
    assert.equal(desktop.isCollapsed, false);
    assert.equal(desktop.shouldShowPendingNotice, false);
  });

  test("bloquea un segundo envío mientras el primero sigue procesándose", () => {
    const guard = new VideoQuizSubmissionGuard();
    assert.equal(guard.tryStart(), true);
    assert.equal(guard.isBusy, true);
    assert.equal(guard.tryStart(), false);
    guard.finish();
    assert.equal(guard.isBusy, false);
    assert.equal(guard.tryStart(), true);
  });
});

describe("controlador de reproducción del cuestionario", () => {
  test("detecta una pregunta en timestamp cero al empezar a reproducir", () => {
    const { controller, video } = createController();
    controller.setQuestions([question("q0", 0)]);
    startPlayback(controller, video);
    assert.equal(controller.activeQuestion?.questionId, "q0");
    assert.equal(controller.activeQuestionOrigin, "automatic");
    assert.equal(video.paused, true);
  });

  test("una pregunta y varias preguntas se activan al cruzar el timestamp", () => {
    const { controller, video } = createController();
    controller.setQuestions([question("q1", 10), question("q2", 20)]);
    startPlayback(controller, video);
    updateTime(controller, video, 25);
    assert.equal(controller.activeQuestion?.questionId, "q1");
    assert.deepEqual(controller.queuedAutomaticIds, ["q2"]);
    controller.closeActive();
    assert.equal(controller.activeQuestion?.questionId, "q2");
    assert.equal(controller.activeQuestionOrigin, "automatic");
  });

  test("calcula carriles individuales para timestamps coincidentes y próximos", () => {
    const questions = [
      question("q5", 101),
      question("q1", 20),
      question("q2", 20),
      question("q3", 21),
      question("q4", 50),
    ];
    const placements = calculateMarkerPlacements(questions, 100, 320);
    assert.deepEqual(placements.map((placement) => placement.questionId), ["q1", "q2", "q3", "q4"]);
    assert.equal(placements[0].index, 1);
    assert.equal(new Set(placements.slice(0, 3).map((placement) => placement.lane)).size, 3);
    assert.equal(placements[0].anchorX, placements[1].anchorX);
    assert.equal(calculateMarkerPlacements(questions, Infinity, 320).length, 0);
  });

  test("timestamps coincidentes se presentan como preguntas separadas y conservan el orden recibido", () => {
    const { controller, video } = createController();
    controller.setQuestions([question("second-in-time", 10), question("first-in-time", 10)]);
    seek(controller, video, 10);
    assert.equal(activeQuestionId(controller), "second-in-time");
    assert.deepEqual(controller.queuedAutomaticIds, ["first-in-time"]);
    controller.closeActive();
    assert.equal(activeQuestionId(controller), "first-in-time");
  });

  test("una búsqueda hacia delante encola todos los pendientes en orden cronológico", () => {
    const { controller, video } = createController();
    controller.setQuestions([question("q3", 30), question("q1", 10), question("q2", 20)]);
    seek(controller, video, 35);
    assert.equal(controller.activeQuestion?.questionId, "q1");
    assert.deepEqual(controller.queuedAutomaticIds, ["q2", "q3"]);
    assert.equal(video.paused, true);
  });

  test("pause detecta un cruce final aunque no haya llegado timeupdate", () => {
    const { controller, video } = createController();
    controller.setQuestions([question("q1", 10)]);
    video.currentTime = 10;
    video.paused = true;
    controller.handlePause();
    assert.equal(controller.activeQuestion?.questionId, "q1");
    controller.closeActive();
    assert.equal(video.paused, true);
  });

  test("seeking, seeked y timeupdate no duplican preguntas", () => {
    const { controller, video } = createController();
    controller.setQuestions([question("q1", 10), question("q2", 20)]);
    video.seeking = true;
    video.currentTime = 25;
    controller.handleSeeking();
    video.currentTime = 22;
    controller.handleTimeUpdate();
    video.currentTime = 25;
    controller.handleSeeking();
    video.seeking = false;
    controller.handleSeeked();
    controller.handleTimeUpdate();
    assert.equal(controller.activeQuestion?.questionId, "q1");
    assert.deepEqual(controller.queuedAutomaticIds, ["q2"]);
  });

  test("retroceder y volver a avanzar no repite preguntas pospuestas", () => {
    const { controller, video } = createController();
    controller.setQuestions([question("q1", 10), question("q2", 20)]);
    startPlayback(controller, video);
    updateTime(controller, video, 12);
    controller.closeActive();
    assert.deepEqual(controller.deferredIds, ["q1"]);
    seek(controller, video, 0);
    seek(controller, video, 25);
    assert.equal(controller.activeQuestion?.questionId, "q2");
    assert.deepEqual(controller.queuedAutomaticIds, []);
  });

  test("cerrar una pendiente no persiste un salto y su marcador permite abrirla", () => {
    const { controller, video } = createController();
    controller.setQuestions([question("q1", 10)]);
    startPlayback(controller, video);
    updateTime(controller, video, 10);
    controller.closeActive();
    assert.equal(controller.allQuestions[0].status, "pending");
    assert.deepEqual(controller.deferredIds, ["q1"]);
    controller.openMarker("q1");
    assert.equal(controller.activeQuestion?.questionId, "q1");
    assert.equal(controller.activeQuestionOrigin, "manual");
  });

  test("solo pending interrumpe automáticamente; skipped y resultados siguen accesibles manualmente", () => {
    const { controller, video } = createController();
    controller.setQuestions([
      question("pending", 10),
      question("skipped", 20, "skipped"),
      question("correct", 30, "correct"),
      question("incorrect", 40, "incorrect"),
    ]);
    startPlayback(controller, video);
    updateTime(controller, video, 50);
    assert.equal(controller.activeQuestion?.questionId, "pending");
    assert.deepEqual(controller.queuedAutomaticIds, []);
    controller.closeActive();
    assert.equal(activeQuestionId(controller), null);

    controller.openMarker("skipped");
    assert.equal(controller.activeQuestion?.questionId, "skipped");
    controller.openMarker("correct");
    controller.openMarker("incorrect");
    assert.deepEqual(controller.queuedManualIds, ["correct", "incorrect"]);
    controller.closeActive();
    assert.equal(controller.activeQuestion?.questionId, "correct");
    controller.closeActive();
    assert.equal(controller.activeQuestion?.questionId, "incorrect");
  });

  test("los marcadores manuales esperan a la pregunta activa y tienen prioridad sobre la cola automática", () => {
    const { controller, video } = createController();
    controller.setQuestions([question("q1", 10), question("q2", 20), question("q3", 30)]);
    startPlayback(controller, video);
    updateTime(controller, video, 25);
    assert.equal(controller.activeQuestion?.questionId, "q1");
    controller.openMarker("q3");
    assert.deepEqual(controller.queuedManualIds, ["q3"]);
    assert.deepEqual(controller.queuedAutomaticIds, ["q2"]);
    controller.closeActive();
    assert.equal(controller.activeQuestion?.questionId, "q3");
    controller.closeActive();
    assert.equal(controller.activeQuestion?.questionId, "q2");
  });

  test("excluye del autoplay timestamps fuera de duración y el instante final", () => {
    const { controller, video } = createController();
    video.duration = 30;
    controller.setQuestions([question("before", 10), question("at-end", 30), question("after", 31)]);
    startPlayback(controller, video);
    updateTime(controller, video, 30);
    assert.equal(controller.activeQuestion?.questionId, "before");
    assert.deepEqual(controller.queuedAutomaticIds, []);
    controller.closeActive();
    assert.equal(activeQuestionId(controller), null);
    controller.openMarker("at-end");
    assert.equal(controller.activeQuestion?.questionId, "at-end");
    controller.closeActive();
    controller.openMarker("after");
    assert.equal(controller.activeQuestion?.questionId, "after");
  });

  test("reanuda tras vaciar las colas solo si se estaba reproduciendo antes", () => {
    const playing = createController();
    playing.controller.setQuestions([question("q1", 5)]);
    startPlayback(playing.controller, playing.video);
    updateTime(playing.controller, playing.video, 6);
    assert.equal(playing.video.paused, true);
    playing.controller.closeActive();
    assert.equal(playing.video.paused, false);

    const paused = createController();
    paused.controller.setQuestions([question("q1", 5)]);
    paused.controller.openMarker("q1");
    assert.equal(paused.video.paused, true);
    paused.controller.closeActive();
    assert.equal(paused.video.paused, true);
  });

  test("reproducir con una pregunta abierta la deja pendiente para después y no bloquea el vídeo", () => {
    const pospuestas: string[][] = [];
    const video = new FakeVideo();
    const controller = new VideoQuizPlaybackController(video, {
      onActiveChange: () => {},
      onPlaybackError: () => {},
      onDeferredByPlay: (ids) => pospuestas.push(ids),
    });
    controller.setQuestions([question("q1", 5), question("q2", 6)]);
    startPlayback(controller, video);
    updateTime(controller, video, 7);
    assert.equal(controller.activeQuestion?.questionId, "q1");
    assert.equal(video.paused, true);

    // El alumno pulsa reproducir sin responder.
    startPlayback(controller, video);
    assert.equal(video.paused, false);
    assert.equal(controller.activeQuestion, null);
    assert.deepEqual(controller.queuedAutomaticIds, []);
    assert.deepEqual([...controller.deferredIds].sort(), ["q1", "q2"]);
    assert.deepEqual(pospuestas, [["q1", "q2"]]);

    // No vuelven a interrumpir solas, pero se pueden abrir desde el marcador.
    updateTime(controller, video, 8);
    assert.equal(controller.activeQuestion, null);
    controller.openMarker("q1");
    assert.equal(activeQuestionId(controller), "q1");
  });

  test("al responder o saltar libera la pausa previa sin convertir el estado en deferred", () => {
    const playing = createController();
    playing.controller.setQuestions([question("answered", 5)]);
    startPlayback(playing.controller, playing.video);
    updateTime(playing.controller, playing.video, 6);
    playing.controller.updateQuestionStatus("answered", "correct");
    playing.controller.closeActive();
    assert.equal(playing.video.paused, false);
    assert.deepEqual(playing.controller.deferredIds, []);

    const paused = createController();
    paused.controller.setQuestions([question("skipped", 5)]);
    paused.controller.openMarker("skipped");
    paused.controller.updateQuestionStatus("skipped", "skipped");
    paused.controller.closeActive();
    assert.equal(paused.video.paused, true);
    assert.deepEqual(paused.controller.deferredIds, []);
  });

  test("una pregunta resuelta no vuelve a interrumpir al retroceder y avanzar", () => {
    const { controller, video } = createController();
    controller.setQuestions([question("q1", 10)]);
    startPlayback(controller, video);
    updateTime(controller, video, 10);
    controller.updateQuestionStatus("q1", "correct");
    controller.closeActive();
    seek(controller, video, 0);
    seek(controller, video, 20);
    assert.equal(controller.activeQuestion, null);
    assert.deepEqual(controller.deferredIds, []);
  });

  test("ended procesa preguntas anteriores al final, no el timestamp final ni los posteriores", () => {
    const { controller, video } = createController();
    video.duration = 30;
    controller.setQuestions([question("q1", 10), question("q2", 20), question("at-end", 30), question("late", 31)]);
    video.currentTime = 30;
    video.ended = true;
    controller.handleEnded();
    assert.equal(controller.activeQuestion?.questionId, "q1");
    assert.deepEqual(controller.queuedAutomaticIds, ["q2"]);
    controller.closeActive();
    assert.equal(controller.activeQuestion?.questionId, "q2");
    controller.closeActive();
    assert.equal(controller.activeQuestion, null);
    assert.equal(video.paused, true);
  });

  test("conserva los cruces de ended aunque la respuesta de start llegue después", () => {
    const { controller, video } = createController();
    video.duration = 30;
    video.currentTime = 30;
    video.ended = true;
    controller.handleEnded();
    controller.setQuestions([question("q1", 10), question("q2", 30)]);
    assert.equal(controller.activeQuestion?.questionId, "q1");
    assert.deepEqual(controller.queuedAutomaticIds, []);
    controller.closeActive();
    assert.equal(controller.activeQuestion, null);
    assert.equal(video.paused, true);
  });

  test("no inventa duración y detecta cruces mientras la duración es desconocida", () => {
    const { controller, video } = createController();
    video.duration = Number.NaN;
    controller.setQuestions([question("q1", 10), question("q2", 1000)]);
    startPlayback(controller, video);
    updateTime(controller, video, 10);
    assert.equal(controller.activeQuestion?.questionId, "q1");
  });
});
