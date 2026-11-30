/**
 * Tutor IA flotante, en todas las pantallas con sesión iniciada.
 *
 * Cada página solo tiene que cargar este script. El botón «Tutor IA» abre una ventana
 * de chat fija abajo a la derecha (a pantalla completa en el móvil). El chat
 * (`tutor.ts`) se descarga la primera vez que se abre.
 *
 * Pasa al tutor el curso y la lección que conozca la página; si no conoce ninguno,
 * el servidor elige el módulo por el que va el alumno.
 */
import { crearMascota } from "./mascota.js";

const ES_ID = /^\d{1,19}$/;

function sesionIniciada(): boolean {
  try {
    return Boolean(window.sessionStorage.getItem("480_access_token"));
  } catch {
    return false;
  }
}

function contextoDeLaPagina(): { curso: string; contenido: string } {
  const params = new URLSearchParams(window.location.search);
  const pagina = document.body.dataset.page;
  const curso = (pagina === "curso" ? params.get("id") : params.get("curso")) ?? "";
  const contenido = (pagina === "leccion" ? params.get("contenido") : null) ?? "";
  return { curso: ES_ID.test(curso) ? curso : "", contenido: ES_ID.test(contenido) ? contenido : "" };
}

const ICONO_MIC =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-2.08A7 7 0 0 0 19 12h-2Z"/></svg>';
const ICONO_CERRAR =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18.3 5.7 12 12l6.3 6.3-1.4 1.4L10.6 13.4 4.3 19.7l-1.4-1.4L9.2 12 2.9 5.7l1.4-1.4 6.3 6.3 6.3-6.3z"/></svg>';

// Estructura fija de la ventana (sin datos del alumno: esos los pone tutor.ts con textContent).
const VENTANA = `
  <header class="tutor-top">
    <span id="tutor-top-mascota" class="tutor-top__mascota"></span>
    <div class="tutor-top__title">
      <h2 id="tutor-panel-title">Tutor IA</h2>
      <p id="tutor-module" class="tutor-top__module">Conectando…</p>
    </div>
    <button id="tutor-new" class="tutor-top__icon" type="button" aria-label="Nueva conversación" title="Nueva conversación" hidden>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5V2L8 6l4 4V7a5 5 0 1 1-5 5H5a7 7 0 1 0 7-7z"/></svg>
    </button>
    <button id="tutor-close" class="tutor-top__icon" type="button" aria-label="Cerrar el tutor" title="Cerrar">${ICONO_CERRAR}</button>
  </header>

  <div class="tutor-main">
    <section id="tutor-error" class="tutor-error" role="alert" hidden>
      <p id="tutor-error-message"></p>
      <a id="tutor-login" class="button button--primary" href="/index.html" hidden>Iniciar sesión</a>
    </section>
    <ol id="tutor-messages" class="tutor-messages" aria-live="polite" aria-label="Conversación con el tutor"></ol>
    <div id="tutor-suggestions" class="tutor-suggestions">
      <button type="button" class="tutor-chip">Dame un ejemplo práctico</button>
      <button type="button" class="tutor-chip">Ayúdame a repasar mis errores</button>
      <button type="button" class="tutor-chip">Explícame este vídeo de forma sencilla</button>
    </div>
  </div>

  <footer class="tutor-composer">
    <div id="tutor-voice-notice" class="tutor-voice-notice" role="dialog" aria-labelledby="tutor-voice-notice-text" hidden>
      <p id="tutor-voice-notice-text">
        Tu navegador transcribe la voz en sus servidores (Google en Chrome, Microsoft en Edge) antes
        de que la filtremos. No digas datos personales. ¿Quieres usar el micrófono?
      </p>
      <div class="tutor-voice-notice__actions">
        <button id="tutor-voice-cancel" type="button" class="button button--secondary">Ahora no</button>
        <button id="tutor-voice-accept" type="button" class="button button--primary">Usar micrófono</button>
      </div>
    </div>
    <form id="tutor-form" class="tutor-form">
      <label class="sr-only" for="tutor-input">Tu pregunta</label>
      <textarea id="tutor-input" class="tutor-form__input" rows="1" maxlength="1000"
        placeholder="Escribe tu duda…" autocomplete="off" disabled></textarea>
      <button id="tutor-mic" class="tutor-form__mic" type="button" aria-label="Dictar la pregunta" aria-pressed="false" hidden disabled>${ICONO_MIC}</button>
      <button id="tutor-send" class="tutor-form__send" type="submit" aria-label="Enviar pregunta" hidden disabled>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 11h11.17l-4.88-4.88L12.7 4.7 20 12l-7.3 7.3-1.41-1.41L16.17 13H5z"/></svg>
      </button>
      <button id="tutor-voice-mode" class="tutor-form__voz" type="button" aria-label="Modo conversación por voz" title="Modo conversación" hidden disabled>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10h2v4H3zm4-3h2v10H7zm4-4h2v18h-2zm4 4h2v10h-2zm4 3h2v4h-2z"/></svg>
      </button>
    </form>
    <div class="tutor-options">
      <label class="tutor-toggle"><input id="tutor-speak" type="checkbox" /> Leer las respuestas</label>
      <span class="tutor-disclaimer">Puede equivocarse. No compartas datos personales.</span>
    </div>
  </footer>

  <section id="tutor-call" class="tutor-call" role="dialog" aria-labelledby="tutor-call-title" hidden>
    <h3 id="tutor-call-title" class="sr-only">Conversación por voz con el tutor</h3>
    <p id="tutor-call-module" class="tutor-call__module"></p>
    <button id="tutor-call-mascota" class="tutor-call__mascota" type="button" aria-label="Tocar para hablar"></button>
    <p id="tutor-call-state" class="tutor-call__state" aria-live="polite">Toca para hablar</p>
    <p id="tutor-call-text" class="tutor-call__text" aria-live="polite"></p>
    <div class="tutor-call__controls">
      <button id="tutor-call-mute" class="tutor-call__button" type="button" aria-pressed="false" aria-label="Silenciar el micrófono">${ICONO_MIC}</button>
      <button id="tutor-call-end" class="tutor-call__button tutor-call__button--end" type="button" aria-label="Terminar la conversación por voz">${ICONO_CERRAR}</button>
    </div>
    <p class="tutor-call__hint">Toca la mascota para interrumpirla o para volver a hablar.</p>
  </section>
`;

function cargarEstilos(hojas: string[]): void {
  for (const hoja of hojas) {
    if (document.querySelector(`link[href="${hoja}"]`)) continue;
    const estilos = document.createElement("link");
    estilos.rel = "stylesheet";
    estilos.href = hoja;
    document.head.append(estilos);
  }
}

let panel: HTMLElement | null = null;
let boton: HTMLButtonElement | null = null;
const paginaTutor = document.body.dataset.page === "tutor";

function crearPanel(): HTMLElement {
  const { curso, contenido } = contextoDeLaPagina();
  const nuevo = document.createElement("section");
  nuevo.id = "tutor-panel";
  nuevo.className = "tutor-panel";
  nuevo.setAttribute("role", "dialog");
  nuevo.setAttribute("aria-labelledby", "tutor-panel-title");
  nuevo.dataset.curso = curso;
  nuevo.dataset.contenido = contenido;
  nuevo.dataset.pagina = document.body.dataset.page ?? "";
  if (paginaTutor) nuevo.classList.add("tutor-panel--page");
  nuevo.hidden = true;
  nuevo.innerHTML = VENTANA;
  const host = paginaTutor ? document.querySelector<HTMLElement>("#tutor-page-host") : null;
  host?.querySelector(".tutor-page-loading")?.remove();
  (host ?? document.body).append(nuevo);
  nuevo.querySelector("#tutor-close")!.addEventListener("click", () => {
    if (paginaTutor) window.location.assign("/cursos.html");
    else cerrar();
  });
  nuevo.addEventListener("tutor-pedir-cierre", () => cerrar()); // p. ej. para ver el vídeo en el móvil
  // El chat se descarga solo cuando hace falta.
  import("./tutor.js").catch(() => {
    const error = nuevo.querySelector<HTMLElement>("#tutor-error")!;
    nuevo.querySelector("#tutor-error-message")!.textContent = "No se pudo cargar el tutor. Recarga la página.";
    error.hidden = false;
  });
  return nuevo;
}

function abrir(): void {
  panel ??= crearPanel();
  panel.hidden = false;
  document.body.classList.add("tutor-abierto");
  boton?.setAttribute("aria-expanded", "true");
  panel.dispatchEvent(new Event("tutor-abierto"));
}

function cerrar(): void {
  if (!panel || panel.hidden) return;
  panel.dispatchEvent(new Event("tutor-cerrar")); // tutor.ts deja de escuchar y de hablar
  panel.hidden = true;
  document.body.classList.remove("tutor-abierto");
  boton?.setAttribute("aria-expanded", "false");
  boton?.focus();
}

function crearBoton(): void {
  if (!sesionIniciada()) {
    if (paginaTutor) window.location.replace("/index.html");
    return;
  }
  if (paginaTutor) {
    if (panel) return;
    cargarEstilos(["/mascota.css", "/tutor-boton.css", "/tutor.css"]);
    panel = crearPanel();
    abrir();
    return;
  }
  if (boton) return;
  cargarEstilos(["/mascota.css", "/tutor-boton.css", "/tutor.css"]);

  boton = document.createElement("button");
  boton.type = "button";
  boton.className = "tutor-fab";
  boton.setAttribute("aria-label", "Tutor IA");
  boton.setAttribute("aria-expanded", "false");
  boton.setAttribute("aria-controls", "tutor-panel");
  const texto = document.createElement("span");
  texto.textContent = "Tutor IA";
  boton.append(crearMascota("tutor-fab__mascota"), texto);
  boton.addEventListener("click", () => (panel && !panel.hidden ? cerrar() : abrir()));
  document.body.append(boton);
  document.body.classList.add("con-tutor-fab");
}

// Esc cierra la ventana (si no hay una conversación por voz abierta: esa se cierra antes).
document.addEventListener("keydown", (evento) => {
  if (evento.key !== "Escape" || !panel || panel.hidden) return;
  if (!panel.querySelector<HTMLElement>("#tutor-call")!.hidden) return;
  if (paginaTutor) {
    window.location.assign("/cursos.html");
    return;
  }
  cerrar();
});

// Si la página guarda la sesión más tarde (al iniciar sesión), también aparece.
crearBoton();
// Al llegar desde un enlace «minuto 37:00» del tutor, la ventana sigue abierta.
try {
  if (boton && window.sessionStorage.getItem("480_tutor_abrir")) {
    window.sessionStorage.removeItem("480_tutor_abrir");
    if (!window.matchMedia("(max-width: 520px)").matches) abrir(); // en el móvil taparía el vídeo
  }
} catch {
  /* sin almacenamiento: no se reabre */
}
window.addEventListener("pageshow", crearBoton);
document.addEventListener("visibilitychange", crearBoton);
