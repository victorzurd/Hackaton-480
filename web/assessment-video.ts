type AssessmentQuestion = {
  id: string;
  enunciado: string;
  concepto: string | null;
  explicacion: string | null;
  tipoInteraccion: "drag_drop" | "asociacion";
  configuracion: {
    modo?: string;
    instruccion?: string;
    elementos?: Array<{ id: string; texto: string }>;
    origenes?: Array<{ id: string; texto: string }>;
    destinos?: Array<{ id: string; texto: string }>;
  };
  respondida: boolean;
  respuesta: Record<string, unknown> | null;
};

type AssessmentPayload = {
  evaluacion?: { id: string; titulo: string };
  intento?: { id: string; estado: string } | null;
  preguntas?: AssessmentQuestion[];
  error?: string;
};

type Submission = {
  completado?: boolean;
  puntuacion?: number;
  correctas?: number;
  total?: number;
  resultado?: Array<{
    preguntaId: string;
    correcta: boolean;
    concepto: string | null;
    explicacion: string | null;
  }>;
  error?: string;
};

type StoredReel = {
  concepto: string;
  leccion: { id: string } | null;
  clip: { urlFragmento: string; inicio: number } | null;
};

const courseId = new URLSearchParams(location.search).get("curso");
const contentId = new URLSearchParams(location.search).get("contenido");
const preview = new URLSearchParams(location.search).get("preview") === "1";
function requiredElement<T extends HTMLElement>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`Falta el elemento de interfaz ${selector}.`);
  return element;
}

const section = requiredElement<HTMLElement>("#video-assessment");
const activity = requiredElement<HTMLElement>("#assessment-activity");
const resultPanel = requiredElement<HTMLElement>("#assessment-result");
const errorPanel = requiredElement<HTMLElement>("#assessment-error");
const backButton = requiredElement<HTMLAnchorElement>("#assessment-back");
const stepLabel = requiredElement<HTMLElement>("#assessment-step");
const progress = requiredElement<HTMLElement>(".assessment-progress");
const progressFill = requiredElement<HTMLElement>("#assessment-progress-fill");
const modeLabel = requiredElement<HTMLElement>("#assessment-mode");
const questionHeading = requiredElement<HTMLElement>("#assessment-question");
const instruction = requiredElement<HTMLElement>("#assessment-instruction");
const board = requiredElement<HTMLElement>("#assessment-board");
const feedback = requiredElement<HTMLElement>("#assessment-feedback");
const checkButton = requiredElement<HTMLButtonElement>("#assessment-check");
const nextButton = requiredElement<HTMLButtonElement>("#assessment-next");
const resultTitle = requiredElement<HTMLElement>("#assessment-result-title");
const resultSummary = requiredElement<HTMLElement>("#assessment-result-summary");
const reviewPanel = requiredElement<HTMLElement>("#assessment-review");
const resultBackLink = requiredElement<HTMLAnchorElement>("#assessment-video-link");
const testTitle = requiredElement<HTMLElement>("#assessment-title");
const testDescription = requiredElement<HTMLElement>("#assessment-description");

{
  let questions: AssessmentQuestion[] = [];
  let answerState = new Map<string, Record<string, unknown>>();
  let currentIndex = 0;
  let attemptId: string | null = null;
  let currentAnswer: Record<string, unknown> | null = null;
  let selectedSourceId: string | null = null;
  let draggedItemId: string | null = null;
  let previewMode = false;
  let previewAnswers = new Map<string, Record<string, unknown>>();

  const previewQuestions: AssessmentQuestion[] = [
    {
      id: "demo-order", enunciado: "Ordena los pasos para ejecutar una función que saluda a Ana.",
      concepto: "Llamada de función", explicacion: "Primero se define la función, después se llama con Ana y por último se muestra el valor devuelto.",
      tipoInteraccion: "drag_drop", configuracion: { modo: "ordenar", instruccion: "Reordena los pasos. Usa las flechas o arrastra cada bloque.", elementos: [
        { id: "paso-3", texto: "Mostrar el valor que devuelve la función" },
        { id: "paso-1", texto: "Definir greet(name)" },
        { id: "paso-2", texto: "Llamar a greet('Ana')" },
      ] }, respondida: false, respuesta: null,
    },
    {
      id: "demo-match", enunciado: "Relaciona cada palabra clave con su función.",
      concepto: "Funciones de Python", explicacion: "def crea una función, return devuelve un valor y print lo muestra en pantalla.",
      tipoInteraccion: "asociacion", configuracion: { modo: "asociar", instruccion: "Toca un concepto y después la descripción que le corresponde.",
        origenes: [{ id: "def", texto: "def" }, { id: "return", texto: "return" }, { id: "print", texto: "print" }],
        destinos: [
          { id: "muestra", texto: "Muestra un valor en pantalla" },
          { id: "crea", texto: "Define una función" },
          { id: "devuelve", texto: "Entrega un valor a quien llamó la función" },
        ] }, respondida: false, respuesta: null,
    },
  ];

  function token(): string | null {
    try {
      const saved = sessionStorage.getItem("480_access_token");
      if (saved) return saved;
      // El test se abre en una pestaña del mismo origen. Si el navegador no
      // copia sessionStorage al abrirla, recupera la sesión desde el opener.
      const opener = window.opener;
      if (opener && opener.location.origin === window.location.origin) {
        const inherited = opener.sessionStorage.getItem("480_access_token");
        if (inherited) {
          sessionStorage.setItem("480_access_token", inherited);
          return inherited;
        }
      }
    } catch { return null; }
    return null;
  }

  function showError(message: string): void {
    errorPanel.textContent = message;
    errorPanel.hidden = false;
  }

  function openActivity(): void {
    resultPanel.hidden = true;
    errorPanel.hidden = true;
    activity.hidden = false;
    section.scrollIntoView({ behavior: "smooth", block: "start" });
    renderQuestion();
  }

  function updateProgress(): void {
    const answered = answerState.size;
    const value = questions.length ? Math.round(answered * 100 / questions.length) : 0;
    progress.setAttribute("aria-valuenow", String(value));
    progressFill.style.width = `${value}%`;
  }

  function renderQuestion(): void {
    const question = questions[currentIndex];
    if (!question) { void finishAssessment(); return; }
    currentAnswer = answerState.get(question.id) ?? question.respuesta ?? null;
    selectedSourceId = null;
    stepLabel.textContent = `Actividad ${currentIndex + 1} de ${questions.length}`;
    const value = Math.round(currentIndex * 100 / questions.length);
    progress.setAttribute("aria-valuenow", String(value));
    progressFill.style.width = `${value}%`;
    modeLabel.textContent = question.configuracion.modo === "ordenar" ? "ORDENAR PASOS" : "RELACIONAR CONCEPTOS";
    questionHeading.textContent = question.enunciado;
    instruction.textContent = question.configuracion?.instruccion ?? "Resuelve la actividad con los elementos de la lección.";
    board.replaceChildren();
    feedback.hidden = true;
    checkButton.hidden = false;
    nextButton.hidden = true;
    if (question.configuracion.modo === "ordenar") renderSequence(question);
    else renderMatches(question);
    checkButton.disabled = !isAnswerComplete(question, currentAnswer);
    updateProgress();
  }

  function renderSequence(question: AssessmentQuestion): void {
    board.replaceChildren();
    const items = question.configuracion.elementos ?? [];
    const savedOrder = currentAnswer?.orden;
    const order = Array.isArray(savedOrder) && savedOrder.every((id) => typeof id === "string")
      ? savedOrder as string[]
      : items.map((item) => item.id);
    const list = document.createElement("div");
    list.className = "sequence-list";
    list.setAttribute("role", "list");
    for (const [index, itemId] of order.entries()) {
      const item = items.find((candidate) => candidate.id === itemId);
      if (!item) continue;
      const card = document.createElement("div");
      card.className = "sequence-card";
      card.draggable = true;
      card.tabIndex = 0;
      card.setAttribute("role", "listitem");
      card.setAttribute("aria-label", `Paso ${index + 1}: ${item.texto}. Usa las flechas para cambiar su posición.`);
      card.addEventListener("dragstart", (event) => {
        draggedItemId = itemId;
        event.dataTransfer?.setData("text/plain", itemId);
        if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
      });
      card.addEventListener("dragover", (event) => { event.preventDefault(); card.classList.add("is-over"); });
      card.addEventListener("dragleave", () => card.classList.remove("is-over"));
      card.addEventListener("drop", (event) => {
        event.preventDefault();
        card.classList.remove("is-over");
        const fromId = event.dataTransfer?.getData("text/plain") || draggedItemId;
        if (fromId && fromId !== itemId) moveSequenceItem(order, fromId, itemId);
      });
      card.addEventListener("keydown", (event) => {
        if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
          event.preventDefault();
          const target = order[index + (event.key === "ArrowUp" ? -1 : 1)];
          if (target) moveSequenceItem(order, itemId, target);
        }
      });
      const number = document.createElement("span");
      number.className = "sequence-card__number";
      number.textContent = String(index + 1);
      const text = document.createElement("span");
      text.className = "sequence-card__text";
      text.textContent = item.texto;
      const controls = document.createElement("span");
      controls.className = "sequence-card__controls";
      for (const [direction, label, disabled] of [
        ["up", "Subir", index === 0], ["down", "Bajar", index === order.length - 1],
      ] as const) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "sequence-card__move";
        button.setAttribute("aria-label", `${label} el paso ${index + 1}`);
        button.disabled = disabled;
        button.textContent = direction === "up" ? "↑" : "↓";
        button.addEventListener("click", () => {
          const adjacent = order[index + (direction === "up" ? -1 : 1)];
          if (adjacent) moveSequenceItem(order, itemId, adjacent);
        });
        controls.append(button);
      }
      card.append(number, text, controls);
      list.append(card);
    }
    board.append(list);
  }

  function moveSequenceItem(order: string[], fromId: string, toId: string): void {
    const nextOrder = [...order];
    const from = nextOrder.indexOf(fromId);
    const to = nextOrder.indexOf(toId);
    if (from < 0 || to < 0) return;
    nextOrder.splice(from, 1);
    nextOrder.splice(to, 0, fromId);
    currentAnswer = { orden: nextOrder };
    checkButton.disabled = false;
    feedback.hidden = true;
    renderSequence(questions[currentIndex]);
  }

  function renderMatches(question: AssessmentQuestion): void {
    board.replaceChildren();
    const sources = question.configuracion.origenes ?? [];
    const targets = question.configuracion.destinos ?? [];
    const matching = (currentAnswer?.asociaciones && typeof currentAnswer.asociaciones === "object")
      ? { ...(currentAnswer.asociaciones as Record<string, string>) }
      : {};
    const layout = document.createElement("div");
    layout.className = "match-layout";
    const sourceColumn = document.createElement("div");
    sourceColumn.className = "match-column";
    sourceColumn.setAttribute("aria-label", "Conceptos por relacionar");
    const targetColumn = document.createElement("div");
    targetColumn.className = "match-column match-column--targets";
    targetColumn.setAttribute("aria-label", "Funciones disponibles");
    const sourceLabel = document.createElement("h3");
    sourceLabel.className = "match-column__title";
    sourceLabel.textContent = "Concepto";
    const targetLabel = document.createElement("h3");
    targetLabel.className = "match-column__title";
    targetLabel.textContent = "Función";
    sourceColumn.append(sourceLabel);
    targetColumn.append(targetLabel);
    for (const source of sources) {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "match-source";
      row.setAttribute("aria-pressed", String(selectedSourceId === source.id));
      row.classList.toggle("is-selected", selectedSourceId === source.id);
      row.textContent = source.texto;
      row.addEventListener("click", () => {
        selectedSourceId = selectedSourceId === source.id ? null : source.id;
        renderMatches(question);
      });
      row.addEventListener("dragover", (event) => { event.preventDefault(); row.classList.add("is-over"); });
      row.addEventListener("dragleave", () => row.classList.remove("is-over"));
      row.addEventListener("drop", (event) => {
        event.preventDefault();
        row.classList.remove("is-over");
        const targetId = event.dataTransfer?.getData("text/plain");
        if (targetId && targets.some((target) => target.id === targetId)) setMatch(source.id, targetId);
      });
      const matched = targets.find((target) => target.id === matching[source.id]);
      const pair = document.createElement("span");
      pair.className = "match-source__pair";
      pair.textContent = matched ? `↔ ${matched.texto}` : "Elige su función";
      row.append(pair);
      sourceColumn.append(row);
    }
    for (const target of targets) {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "match-target-card";
      row.textContent = target.texto;
      row.draggable = true;
      row.addEventListener("click", () => {
        if (selectedSourceId) setMatch(selectedSourceId, target.id);
        else {
          feedback.textContent = "Primero toca el concepto que quieres relacionar.";
          feedback.className = "assessment-feedback";
          feedback.hidden = false;
        }
      });
      row.addEventListener("dragstart", (event) => {
        event.dataTransfer?.setData("text/plain", target.id);
        if (event.dataTransfer) event.dataTransfer.effectAllowed = "link";
      });
      targetColumn.append(row);
    }
    layout.append(sourceColumn, targetColumn);
    board.append(layout);

    function setMatch(sourceId: string, targetId: string): void {
      for (const key of Object.keys(matching)) if (matching[key] === targetId) delete matching[key];
      matching[sourceId] = targetId;
      currentAnswer = { asociaciones: matching };
      selectedSourceId = null;
      feedback.hidden = true;
      checkButton.disabled = !isAnswerComplete(question, currentAnswer);
      renderMatches(question);
    }
  }

  function isAnswerComplete(question: AssessmentQuestion, answer: Record<string, unknown> | null): boolean {
    if (!answer) return false;
    if (question.configuracion.modo === "ordenar") {
      const order = answer.orden;
      return Array.isArray(order) && order.length === (question.configuracion.elementos?.length ?? 0);
    }
    const matches = answer.asociaciones;
    return Boolean(matches && typeof matches === "object" &&
      Object.keys(matches).length === (question.configuracion.origenes?.length ?? 0));
  }

  async function saveAnswer(): Promise<void> {
    const question = questions[currentIndex];
    const answer = currentAnswer;
    if (!question || !answer || !isAnswerComplete(question, answer)) return;
    checkButton.disabled = true;
    checkButton.textContent = "Guardando…";
    try {
      if (!previewMode) {
        const accessToken = token();
        if (!accessToken || !attemptId) throw new Error("Tu sesión ha caducado. Inicia sesión de nuevo para continuar.");
        const response = await fetch(`/api/courses/${encodeURIComponent(courseId!)}/lessons/${encodeURIComponent(contentId!)}/assessment/answer`, {
          method: "PUT", headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({ intentoId: attemptId, preguntaId: question.id, respuesta: answer }),
        });
        const payload = await response.json().catch(() => ({})) as { error?: string };
        if (!response.ok) throw new Error(payload.error ?? "No se pudo guardar la respuesta.");
      } else {
        previewAnswers.set(question.id, answer);
      }
      answerState.set(question.id, answer);
      updateProgress();
      feedback.textContent = "Actividad guardada. Al terminar verás qué conceptos puedes reforzar.";
      feedback.className = "assessment-feedback assessment-feedback--saved";
      feedback.hidden = false;
      checkButton.hidden = true;
      nextButton.hidden = false;
      nextButton.focus();
    } catch (error) {
      feedback.textContent = error instanceof Error ? error.message : "No se pudo guardar la respuesta.";
      feedback.className = "assessment-feedback assessment-feedback--error";
      feedback.hidden = false;
      checkButton.disabled = false;
    } finally {
      checkButton.textContent = "Guardar respuesta";
    }
  }

  function continueQuestion(): void {
    if (currentIndex < questions.length - 1) {
      currentIndex += 1;
      renderQuestion();
      questionHeading.focus?.();
      return;
    }
    const unanswered = questions.findIndex((question) => !answerState.has(question.id));
    if (unanswered >= 0) {
      currentIndex = unanswered;
      renderQuestion();
      feedback.textContent = "Te quedan actividades por responder. Las que dejes pendientes se revisarán antes de cerrar el test.";
      feedback.className = "assessment-feedback";
      feedback.hidden = false;
      return;
    }
    void finishAssessment();
  }

  async function startAssessment(): Promise<void> {
    if (preview) {
      previewMode = true;
      questions = previewQuestions;
      answerState = new Map(questions.filter((question) => question.respondida && question.respuesta)
        .map((question) => [question.id, question.respuesta!]));
      currentIndex = 0;
      testTitle.textContent = "Test de demostración";
      backButton.href = "/leccion.html?preview=1";
      resultBackLink.href = "/leccion.html?preview=1";
      openActivity();
      return;
    }
    if (!courseId || !contentId || !/^\d{1,19}$/.test(courseId) || !/^\d{1,19}$/.test(contentId)) {
      showError("No se indicó un curso y un vídeo válidos para cargar este test.");
      return;
    }
    const accessToken = token();
    if (!accessToken) { showError("Tu sesión ha caducado. Inicia sesión para hacer el test."); return; }
    testDescription.textContent = "Cargando las actividades de este vídeo…";
    try {
      const base = `/api/courses/${encodeURIComponent(courseId)}/lessons/${encodeURIComponent(contentId)}/assessment`;
      const detailsResponse = await fetch(base, { headers: { Authorization: `Bearer ${accessToken}` } });
      const details = await detailsResponse.json().catch(() => ({})) as AssessmentPayload;
      if (!detailsResponse.ok) throw new Error(details.error ?? "No se pudo cargar el test.");
      if (!details.preguntas?.length) throw new Error("Este vídeo todavía no tiene actividades preparadas.");
      if (details.evaluacion?.titulo) testTitle.textContent = details.evaluacion.titulo;
      testDescription.textContent = "Ordena pasos y relaciona conceptos para comprobar lo que has aprendido.";
      const retryAfterCompletion = details.intento?.estado === "completado";
      const startResponse = await fetch(`${base}/start`, { method: "POST", headers: { Authorization: `Bearer ${accessToken}` } });
      const attempt = await startResponse.json().catch(() => ({})) as { intentoId?: string; error?: string };
      if (!startResponse.ok || !attempt.intentoId) throw new Error(attempt.error ?? "No se pudo iniciar el test.");
      attemptId = attempt.intentoId;
      questions = details.preguntas.map((question) => retryAfterCompletion
        ? { ...question, respondida: false, respuesta: null }
        : question);
      answerState = new Map(questions.filter((question) => question.respondida && question.respuesta)
        .map((question) => [question.id, question.respuesta!]));
      currentIndex = questions.findIndex((question) => !answerState.has(question.id));
      if (currentIndex < 0) currentIndex = 0;
      previewMode = false;
      const lesson = new URL("/leccion.html", window.location.origin);
      lesson.searchParams.set("curso", courseId);
      lesson.searchParams.set("contenido", contentId);
      backButton.href = `${lesson.pathname}${lesson.search}`;
      resultBackLink.href = `${lesson.pathname}${lesson.search}`;
      openActivity();
    } catch (error) {
      showError(error instanceof Error ? error.message : "No se pudo iniciar el test.");
    }
  }

  async function finishAssessment(): Promise<void> {
    if (!previewMode && (!attemptId || !courseId || !contentId)) return;
    checkButton.disabled = true;
    nextButton.disabled = true;
    nextButton.textContent = "Preparando resultado…";
    let submitted: Submission;
    try {
      if (previewMode) {
        const correctas = previewQuestions.filter((question) => {
          const answer = previewAnswers.get(question.id);
          if (question.configuracion.modo === "ordenar") {
            return JSON.stringify(answer?.orden) === JSON.stringify(["paso-1", "paso-2", "paso-3"]);
          }
          const matches = answer?.asociaciones as Record<string, string> | undefined;
          return matches?.def === "crea" && matches.return === "devuelve" && matches.print === "muestra";
        }).length;
        submitted = {
          completado: true, correctas, total: previewQuestions.length,
          puntuacion: Math.round(100 * correctas / previewQuestions.length),
          resultado: previewQuestions.map((question) => ({
            preguntaId: question.id,
            correcta: question.configuracion.modo === "ordenar"
              ? JSON.stringify(previewAnswers.get(question.id)?.orden) === JSON.stringify(["paso-1", "paso-2", "paso-3"])
              : (() => {
                  const matches = previewAnswers.get(question.id)?.asociaciones as Record<string, string> | undefined;
                  return matches?.def === "crea" && matches.return === "devuelve" && matches.print === "muestra";
                })(),
            concepto: question.concepto, explicacion: question.explicacion,
          })),
        };
      } else {
        const accessToken = token();
        if (!accessToken) throw new Error("Tu sesión ha caducado. Inicia sesión de nuevo para continuar.");
        const response = await fetch(`/api/courses/${encodeURIComponent(courseId!)}/lessons/${encodeURIComponent(contentId!)}/assessment/submit`, {
          method: "POST", headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({ intentoId: attemptId }),
        });
        submitted = await response.json().catch(() => ({})) as Submission;
        if (!response.ok) throw new Error(submitted.error ?? "No se pudo finalizar el test.");
      }
      renderResult(submitted);
    } catch (error) {
      showError(error instanceof Error ? error.message : "No se pudo finalizar el test.");
      nextButton.disabled = false;
      nextButton.textContent = "Siguiente actividad →";
    }
  }

  async function renderResult(submission: Submission): Promise<void> {
    activity.hidden = true;
    resultPanel.hidden = false;
    resultTitle.textContent = submission.puntuacion === 100
      ? "¡Has completado todas las actividades!"
      : "Ya sabes qué puedes reforzar";
    resultSummary.textContent = `Has resuelto ${submission.correctas ?? 0} de ${submission.total ?? questions.length} actividades correctamente. Esta nota corresponde solo al test del vídeo.`;
    reviewPanel.replaceChildren();
    const misses = (submission.resultado ?? []).filter((item) => !item.correcta);
    if (!misses.length) {
      const message = document.createElement("p");
      message.className = "assessment-review__empty";
      message.textContent = "No tienes conceptos pendientes de repaso en este test.";
      reviewPanel.append(message);
    } else {
      const heading = document.createElement("h3");
      heading.textContent = "Repasa estos conceptos";
      reviewPanel.append(heading);
      for (const miss of misses) {
        const card = document.createElement("article");
        card.className = "assessment-review__item";
        const title = document.createElement("h4");
        title.textContent = miss.concepto ?? "Concepto de la lección";
        const explanation = document.createElement("p");
        explanation.textContent = miss.explicacion ?? "Vuelve a revisar esta parte del vídeo y prueba de nuevo.";
        const saved = document.createElement("span");
        saved.className = "assessment-review__saved";
        saved.textContent = "Añadido a tu biblioteca de repaso";
        card.append(title, explanation, saved);
        reviewPanel.append(card);
      }
    }
    const accessToken = token();
    if (!previewMode && accessToken && courseId && contentId && misses.length) {
      try {
        const response = await fetch(`/api/reels?curso=${encodeURIComponent(courseId)}`, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        const payload = await response.json().catch(() => ({})) as { reels?: StoredReel[] };
        const reels = (payload.reels ?? []).filter((reel) => reel.leccion?.id === contentId && reel.clip);
        const cards = reviewPanel.querySelectorAll<HTMLElement>(".assessment-review__item");
        for (const card of cards) {
          const concept = card.querySelector("h4")?.textContent;
          const reel = reels.find((item) => item.concepto === concept);
          if (!reel?.clip) continue;
          const link = document.createElement("a");
          link.className = "assessment-review__clip";
          link.href = reel.clip.urlFragmento;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          link.textContent = `Ver fragmento de repaso · ${formatTime(reel.clip.inicio)}`;
          card.append(link);
        }
      } catch { /* El resultado permanece disponible aunque la biblioteca tarde en cargar. */ }
    }
    nextButton.disabled = false;
    nextButton.textContent = "Siguiente actividad →";
    resultPanel.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function formatTime(seconds: number): string {
    const minutes = Math.floor(seconds / 60);
    return `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
  }

  checkButton.addEventListener("click", () => { void saveAnswer(); });
  nextButton.addEventListener("click", continueQuestion);
  if (courseId && contentId && !preview) {
    const lesson = new URL("/leccion.html", window.location.origin);
    lesson.searchParams.set("curso", courseId);
    lesson.searchParams.set("contenido", contentId);
    backButton.href = `${lesson.pathname}${lesson.search}`;
    resultBackLink.href = `${lesson.pathname}${lesson.search}`;
  }
  void startAssessment();
}
