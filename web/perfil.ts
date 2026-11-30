type User = {
  nombreCompleto: string;
  correo: string;
  edad: number | null;
};

type Course = {
  id: string;
  titulo: string;
  descripcion: string | null;
  portadaUrl?: string | null;
  modulos: number;
  videos: number;
  estado?: "activo" | "finalizado";
  progreso?: number;
};

type CourseList = { cursos: Course[]; error?: string };
type CourseOverview = {
  diagnosticoInicialCompletado: boolean;
  modulos: Array<{ totalContenidos: number; contenidosCompletados: number }>;
};

const status = document.querySelector<HTMLParagraphElement>("#profile-status")!;
const courseList = document.querySelector<HTMLDivElement>("#profile-course-list")!;
const token = (() => {
  try { return window.sessionStorage.getItem("480_access_token"); }
  catch { return null; }
})();

function closeSession(): void {
  try { window.sessionStorage.removeItem("480_access_token"); }
  catch { /* Continúa al acceso aunque el almacenamiento no esté disponible. */ }
  window.location.assign("/index.html");
}

function setStatus(message: string, isError = false, retry = false): void {
  status.replaceChildren(document.createTextNode(message));
  status.hidden = !message;
  status.setAttribute("role", isError ? "alert" : "status");
  if (retry) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "text-button";
    button.textContent = "Intentar de nuevo";
    button.addEventListener("click", () => void loadProfile());
    status.append(" ", button);
  }
}

function safeCover(course: Course): string {
  const fallback = "/assets/tutor-reposo.png";
  if (!course.portadaUrl) return fallback;
  try {
    const url = new URL(course.portadaUrl, window.location.origin);
    return url.origin === window.location.origin && url.pathname.startsWith("/assets/")
      ? url.pathname
      : fallback;
  } catch {
    return fallback;
  }
}

function renderEmptyCourses(): void {
  const card = document.createElement("article");
  card.className = "profile-empty";
  const title = document.createElement("h3");
  title.textContent = "Aún no has empezado ningún curso";
  const copy = document.createElement("p");
  copy.textContent = "Explora el catálogo para encontrar un recorrido que encaje contigo.";
  const action = document.createElement("a");
  action.className = "button button--primary";
  action.href = "/cursos.html";
  action.textContent = "Ver cursos disponibles";
  card.append(title, copy, action);
  courseList.replaceChildren(card);
}

function renderCourse(course: Course, overview: CourseOverview | null): HTMLElement {
  const article = document.createElement("article");
  article.className = `profile-course${course.estado === "finalizado" ? " is-complete" : ""}`;
  const cover = document.createElement("img");
  cover.className = "profile-course__cover";
  cover.src = safeCover(course);
  cover.alt = "";
  cover.loading = "lazy";
  const content = document.createElement("div");
  content.className = "profile-course__content";
  const state = document.createElement("span");
  state.className = `profile-course__state${course.estado === "finalizado" ? " profile-course__state--complete" : ""}`;
  state.textContent = course.estado === "finalizado" ? "Curso superado" : "En curso";
  const title = document.createElement("h3");
  title.textContent = course.titulo;
  const description = document.createElement("p");
  description.className = "profile-course__description";
  description.textContent = course.descripcion ?? "Continúa con el itinerario personalizado de este curso.";
  const percent = course.estado === "finalizado" ? 100 : Math.max(0, Math.min(100, course.progreso ?? 0));
  const progressHeading = document.createElement("div");
  progressHeading.className = "profile-course__progress-heading";
  const progressText = document.createElement("strong");
  progressText.textContent = `${percent}%`;
  const progressLabel = document.createElement("span");
  if (overview) {
    const completedModules = overview.modulos.filter((module) =>
      module.totalContenidos > 0 && module.contenidosCompletados >= module.totalContenidos).length;
    progressLabel.textContent = `${completedModules} de ${overview.modulos.length} módulos completados`;
  } else {
    progressLabel.textContent = `${percent}% de los vídeos completados`;
  }
  progressHeading.append(progressText, progressLabel);
  const track = document.createElement("div");
  track.className = "profile-course__track";
  track.setAttribute("role", "progressbar");
  track.setAttribute("aria-label", `Progreso de ${course.titulo}`);
  track.setAttribute("aria-valuemin", "0");
  track.setAttribute("aria-valuemax", "100");
  track.setAttribute("aria-valuenow", String(percent));
  const fill = document.createElement("span");
  fill.style.width = `${percent}%`;
  track.append(fill);
  const action = document.createElement("a");
  action.className = "button button--primary profile-course__action";
  action.href = `/curso.html?id=${encodeURIComponent(course.id)}&vista=detail`;
  action.textContent = course.estado === "finalizado" ? "Revisar mi curso" : "Continuar aprendizaje";
  content.append(state, title, description, progressHeading, track, action);
  article.append(cover, content);
  return article;
}

async function loadProfile(): Promise<void> {
  if (!token) { window.location.replace("/index.html"); return; }
  setStatus("Cargando tu perfil…");
  courseList.setAttribute("aria-busy", "true");
  try {
    const headers = { Authorization: `Bearer ${token}` };
    const userResponse = await fetch("/api/auth/me", { headers });
    if (userResponse.status === 401) { closeSession(); return; }
    const userResult = await userResponse.json().catch(() => ({})) as { usuario?: User; error?: string };
    if (!userResponse.ok || !userResult.usuario) throw new Error(userResult.error ?? "No se pudo cargar tu cuenta.");
    const user = userResult.usuario;
    document.querySelector<HTMLElement>("#profile-name")!.textContent = user.nombreCompleto || "Tu perfil";
    document.querySelector<HTMLElement>("#profile-intro")!.textContent = "Consulta tu progreso y continúa aprendiendo a tu ritmo.";
    document.querySelector<HTMLElement>("#profile-email")!.textContent = user.correo;
    document.querySelector<HTMLElement>("#profile-age")!.textContent = user.edad === null ? "No indicada" : `${user.edad} años declarados`;

    const coursesResponse = await fetch("/api/courses/enrolled", { headers });
    if (coursesResponse.status === 401) { closeSession(); return; }
    const coursesResult = await coursesResponse.json().catch(() => ({})) as CourseList;
    if (!coursesResponse.ok) throw new Error(coursesResult.error ?? "No se pudieron cargar tus cursos.");
    const courses = coursesResult.cursos ?? [];
    document.querySelector<HTMLElement>("#profile-course-count")!.textContent = `${courses.length} ${courses.length === 1 ? "curso" : "cursos"}`;
    if (courses.length === 0) renderEmptyCourses();
    else {
      const overviews = await Promise.all(courses.map(async (course) => {
        try {
          const response = await fetch(`/api/courses/${encodeURIComponent(course.id)}/overview`, { headers });
          if (response.status === 401) { closeSession(); return null; }
          if (!response.ok) return null;
          return await response.json() as CourseOverview;
        } catch { return null; }
      }));
      courseList.replaceChildren(...courses.map((course, index) => renderCourse(course, overviews[index])));
    }
    setStatus("");
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "No se pudo cargar tu perfil.", true, true);
  } finally {
    courseList.setAttribute("aria-busy", "false");
  }
}

document.querySelector<HTMLButtonElement>("#profile-logout")?.addEventListener("click", closeSession);
void loadProfile();

export {};
