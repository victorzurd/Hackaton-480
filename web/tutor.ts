/**
 * Pantalla del Tutor IA: chat por texto y por voz.
 *
 * La voz se procesa en el navegador: reconocimiento de voz → texto → API (modo "voz"),
 * y la respuesta se lee con la síntesis de voz del sistema. Al servidor solo llega texto.
 */
export {}; // módulo: sus variables no chocan con las de otras páginas

// --- Tipos mínimos del reconocimiento de voz (no están en la librería DOM de TypeScript) ---
type ResultadoVoz = { isFinal: boolean; 0: { transcript: string } };
type EventoVoz = { resultIndex: number; results: ArrayLike<ResultadoVoz> };
type ErrorVoz = { error: string };
interface Reconocedor {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  processLocally?: boolean;
  onresult: ((evento: EventoVoz) => void) | null;
  onerror: ((evento: ErrorVoz) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type ClaseReconocedor = {
  new (): Reconocedor;
  available?: (opciones: { langs: string[]; processLocally: boolean }) => Promise<string>;
};

type Mensaje = { emisor: "alumno" | "asistente"; mensaje: string };
type Respuesta<T> = T & { error?: string };

const CLAVE_TOKEN = "480_access_token";
const IDIOMA = "es-ES";

const params = new URLSearchParams(window.location.search);
const cursoId = params.get("curso");
const contenidoId = params.get("contenido");

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const volver = $<HTMLAnchorElement>("#tutor-back");
const moduloTexto = $<HTMLParagraphElement>("#tutor-module");
const botonNueva = $<HTMLButtonElement>("#tutor-new");
const panelError = $<HTMLElement>("#tutor-error");
const mensajeError = $<HTMLParagraphElement>("#tutor-error-message");
const enlaceLogin = $<HTMLAnchorElement>("#tutor-login");
const lista = $<HTMLOListElement>("#tutor-messages");
const sugerencias = $<HTMLDivElement>("#tutor-suggestions");
const formulario = $<HTMLFormElement>("#tutor-form");
const entrada = $<HTMLTextAreaElement>("#tutor-input");
const botonMic = $<HTMLButtonElement>("#tutor-mic");
const botonEnviar = $<HTMLButtonElement>("#tutor-send");
const avisoVoz = $<HTMLDivElement>("#tutor-voice-notice");
const aceptarVoz = $<HTMLButtonElement>("#tutor-voice-accept");
const cancelarVoz = $<HTMLButtonElement>("#tutor-voice-cancel");
const etiquetaConversacion = $<HTMLLabelElement>("#tutor-conversation-label");
const casillaConversacion = $<HTMLInputElement>("#tutor-conversation");
const casillaLeer = $<HTMLInputElement>("#tutor-speak");

let token: string | null = null;
let sesionId: string | null = null;
let enviando = false;

// --- Almacenamiento del navegador: puede fallar (modo privado), nunca es imprescindible ---
function leer(clave: string, almacen: Storage | undefined = window.sessionStorage): string | null {
  try {
    return almacen?.getItem(clave) ?? null;
  } catch {
    return null;
  }
}
function guardar(clave: string, valor: string | null, almacen: Storage | undefined = window.sessionStorage): void {
  try {
    if (valor === null) almacen?.removeItem(clave);
    else almacen?.setItem(clave, valor);
  } catch {
    /* sin almacenamiento: no pasa nada */
  }
}
const claveSesion = () => `480_tutor_sesion_${cursoId}_${contenidoId}`;

// --- Utilidades de interfaz ---
function mostrarError(texto: string, { login = false } = {}): void {
  mensajeError.textContent = texto;
  enlaceLogin.hidden = !login;
  panelError.hidden = false;
}

function habilitar(activo: boolean): void {
  entrada.disabled = !activo;
  botonEnviar.disabled = !activo;
  botonMic.disabled = !activo;
  sugerencias.querySelectorAll("button").forEach((boton) => (boton.disabled = !activo));
}

// Texto seguro con formato mínimo: bloques ```código```, `código` y saltos de línea.
function pintarTexto(contenedor: HTMLElement, texto: string): void {
  const partes = texto.split(/```(?:[\w-]+)?\n?([\s\S]*?)```/g);
  partes.forEach((parte, indice) => {
    if (indice % 2 === 1) {
      const pre = document.createElement("pre");
      const code = document.createElement("code");
      code.textContent = parte.replace(/\n$/, "");
      pre.append(code);
      contenedor.append(pre);
      return;
    }
    for (const parrafo of parte.split(/\n{2,}/)) {
      if (!parrafo.trim()) continue;
      const p = document.createElement("p");
      parrafo.split(/(`[^`\n]+`)/g).forEach((trozo) => {
        if (/^`[^`]+`$/.test(trozo)) {
          const code = document.createElement("code");
          code.textContent = trozo.slice(1, -1);
          p.append(code);
        } else {
          trozo.split("\n").forEach((linea, i) => {
            if (i) p.append(document.createElement("br"));
            p.append(linea.replace(/\*\*(.+?)\*\*/g, "$1"));
          });
        }
      });
      contenedor.append(p);
    }
  });
}

function anadirMensaje(emisor: Mensaje["emisor"] | "error", texto: string, opciones: { rechazada?: boolean } = {}): HTMLLIElement {
  const elemento = document.createElement("li");
  elemento.className = `tutor-message tutor-message--${emisor}${opciones.rechazada ? " tutor-message--rechazada" : ""}`;
  if (emisor !== "alumno") {
    const avatar = document.createElement("span");
    avatar.className = "tutor-message__avatar";
    avatar.setAttribute("aria-hidden", "true");
    avatar.textContent = emisor === "error" ? "!" : "480";
    elemento.append(avatar);
  }
  const burbuja = document.createElement("div");
  burbuja.className = "tutor-message__bubble";
  const etiqueta = document.createElement("span");
  etiqueta.className = "sr-only";
  etiqueta.textContent = emisor === "alumno" ? "Tú: " : emisor === "error" ? "Aviso: " : "Tutor: ";
  burbuja.append(etiqueta);
  pintarTexto(burbuja, texto);
  if (emisor === "asistente" && "speechSynthesis" in window) {
    const escuchar = document.createElement("button");
    escuchar.type = "button";
    escuchar.className = "tutor-message__listen";
    escuchar.textContent = "🔊 Escuchar";
    escuchar.addEventListener("click", () => hablar(texto));
    burbuja.append(escuchar);
  }
  elemento.append(burbuja);
  lista.append(elemento);
  elemento.scrollIntoView({ behavior: "smooth", block: "end" });
  return elemento;
}

function saludar(modulo: string): void {
  anadirMensaje(
    "asistente",
    `¡Hola! Soy tu tutor de aprendizaje para «${modulo}». Puedo explicarte un concepto, darte ejemplos o repasar contigo lo que has fallado. ¿Por dónde empezamos?`,
  );
}

// --- API ---
async function api<T>(ruta: string, cuerpo?: unknown): Promise<{ estado: number; datos: Respuesta<T> }> {
  const respuesta = await fetch(`/api/tutor${ruta}`, {
    method: cuerpo === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${token}`, ...(cuerpo === undefined ? {} : { "Content-Type": "application/json" }) },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
  const datos = (await respuesta.json().catch(() => ({}))) as Respuesta<T>;
  if (respuesta.status === 401) {
    guardar(CLAVE_TOKEN, null);
    mostrarError("Tu sesión ha caducado. Vuelve a iniciar sesión.", { login: true });
    habilitar(false);
  }
  return { estado: respuesta.status, datos };
}

async function abrirSesion(): Promise<void> {
  const { estado, datos } = await api<{ sesionId: string; modulo: string }>("/sesiones", { cursoId, contenidoId });
  if (estado !== 201) {
    if (estado !== 401) mostrarError(datos.error ?? "No se pudo conectar con el tutor.");
    return;
  }
  sesionId = datos.sesionId;
  guardar(claveSesion(), sesionId);
  moduloTexto.textContent = datos.modulo;
  lista.replaceChildren();
  saludar(datos.modulo);
  sugerencias.hidden = false;
  botonNueva.hidden = false;
  habilitar(true);
}

// Recupera la conversación de esta lección si sigue abierta; si no, abre una nueva.
async function iniciar(): Promise<void> {
  const guardada = leer(claveSesion());
  if (guardada) {
    const { estado, datos } = await api<{ estado: string; modulo: string; mensajes: Mensaje[] }>(
      `/sesiones/${encodeURIComponent(guardada)}/mensajes`,
    );
    if (estado === 401) return;
    if (estado === 200 && datos.estado === "activa") {
      sesionId = guardada;
      moduloTexto.textContent = datos.modulo;
      saludar(datos.modulo);
      datos.mensajes.forEach((m) => anadirMensaje(m.emisor, m.mensaje));
      sugerencias.hidden = datos.mensajes.length > 0;
      botonNueva.hidden = false;
      habilitar(true);
      return;
    }
  }
  await abrirSesion();
}

async function enviar(texto: string, modo: "texto" | "voz"): Promise<void> {
  const limpio = texto.trim();
  if (!limpio || !sesionId || enviando) return;
  enviando = true;
  habilitar(false);
  sugerencias.hidden = true;
  entrada.value = "";
  ajustarAltura();

  const propio = anadirMensaje("alumno", limpio);
  const escribiendo = anadirMensaje("asistente", "Pensando…");
  escribiendo.classList.add("tutor-message--pensando");

  try {
    const { estado, datos } = await api<{ pregunta: string; respuesta: string; rechazada?: boolean }>(
      `/sesiones/${encodeURIComponent(sesionId)}/mensajes`,
      { texto: limpio, modo },
    );
    escribiendo.remove();
    if (estado === 200) {
      // Se muestra la pregunta tal como se guardó (con los datos personales ocultos).
      if (datos.pregunta !== limpio) {
        const burbuja = propio.querySelector<HTMLElement>(".tutor-message__bubble")!;
        burbuja.replaceChildren();
        pintarTexto(burbuja, datos.pregunta);
      }
      anadirMensaje("asistente", datos.respuesta, { rechazada: datos.rechazada });
      if (modo === "voz" || casillaLeer.checked) hablar(datos.respuesta, modo === "voz");
    } else if (estado === 409) {
      anadirMensaje("error", "Esta conversación se cerró. Empezamos una nueva.");
      await abrirSesion();
    } else if (estado !== 401) {
      anadirMensaje("error", datos.error ?? "No se pudo enviar tu pregunta.");
    }
  } catch {
    escribiendo.remove();
    anadirMensaje("error", "No hay conexión. Revisa tu red e inténtalo de nuevo.");
  } finally {
    enviando = false;
    if (sesionId && panelError.hidden) habilitar(true);
    if (modo === "texto") entrada.focus();
  }
}

// --- Voz: salida ---
// Quita el formato que no tiene sentido leído en voz alta.
function textoParaLeer(texto: string): string {
  return texto
    .replace(/```[\s\S]*?```/g, " (te dejo el código en el chat) ")
    .replace(/[`*_#>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function hablar(texto: string, seguirEscuchando = false): void {
  if (!("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const frase = new SpeechSynthesisUtterance(textoParaLeer(texto));
  frase.lang = IDIOMA;
  const voz = window.speechSynthesis.getVoices().find((v) => v.lang.replace("_", "-").startsWith("es"));
  if (voz) frase.voice = voz;
  frase.rate = 1.05;
  frase.onend = () => {
    if (seguirEscuchando && casillaConversacion.checked) escuchar();
  };
  window.speechSynthesis.speak(frase);
}

// --- Voz: entrada ---
const Reconocimiento = ((window as unknown as Record<string, unknown>).SpeechRecognition ??
  (window as unknown as Record<string, unknown>).webkitSpeechRecognition) as ClaseReconocedor | undefined;
let reconocedor: Reconocedor | null = null;
let escuchando = false;
let local = false; // el navegador reconoce la voz en el propio dispositivo
const CLAVE_AVISO = "480_tutor_aviso_voz";

async function prepararVoz(): Promise<void> {
  if (!Reconocimiento) return; // Firefox, por ejemplo: solo texto
  botonMic.hidden = false;
  etiquetaConversacion.hidden = false;
  try {
    const disponibilidad = await Reconocimiento.available?.({ langs: [IDIOMA], processLocally: true });
    local = disponibilidad === "available";
  } catch {
    local = false;
  }
}

function escuchar(): void {
  if (!Reconocimiento || escuchando || enviando || !sesionId) return;
  if (!local && leer(CLAVE_AVISO, window.localStorage) !== "aceptado") {
    avisoVoz.hidden = false;
    aceptarVoz.focus();
    return;
  }
  window.speechSynthesis?.cancel();

  reconocedor = new Reconocimiento();
  reconocedor.lang = IDIOMA;
  reconocedor.interimResults = true;
  reconocedor.continuous = false;
  if (local) reconocedor.processLocally = true;

  let final = "";
  reconocedor.onresult = (evento) => {
    let provisional = "";
    for (let i = evento.resultIndex; i < evento.results.length; i++) {
      const resultado = evento.results[i];
      if (resultado.isFinal) final += resultado[0].transcript;
      else provisional += resultado[0].transcript;
    }
    entrada.value = (final + provisional).trim();
    ajustarAltura();
  };
  reconocedor.onerror = (evento) => {
    if (evento.error === "not-allowed" || evento.error === "service-not-allowed") {
      anadirMensaje("error", "No tengo permiso para usar el micrófono. Puedes activarlo en el candado de la barra de direcciones.");
      casillaConversacion.checked = false;
    } else if (evento.error !== "no-speech" && evento.error !== "aborted") {
      anadirMensaje("error", "No te he entendido bien. Prueba otra vez o escribe tu pregunta.");
    }
  };
  reconocedor.onend = () => {
    escuchando = false;
    botonMic.classList.remove("tutor-form__mic--activo");
    botonMic.setAttribute("aria-pressed", "false");
    botonMic.setAttribute("aria-label", "Hablar con el tutor");
    if (final.trim()) void enviar(final, "voz");
  };

  escuchando = true;
  botonMic.classList.add("tutor-form__mic--activo");
  botonMic.setAttribute("aria-pressed", "true");
  botonMic.setAttribute("aria-label", "Dejar de escuchar");
  entrada.value = "";
  entrada.placeholder = "Te escucho…";
  try {
    reconocedor.start();
  } catch {
    escuchando = false;
  }
}

// --- Eventos ---
function ajustarAltura(): void {
  entrada.style.height = "auto";
  entrada.style.height = `${Math.min(entrada.scrollHeight, 140)}px`;
}

formulario.addEventListener("submit", (evento) => {
  evento.preventDefault();
  void enviar(entrada.value, "texto");
});
entrada.addEventListener("input", ajustarAltura);
entrada.addEventListener("keydown", (evento) => {
  if (evento.key === "Enter" && !evento.shiftKey) {
    evento.preventDefault();
    formulario.requestSubmit();
  }
});
sugerencias.addEventListener("click", (evento) => {
  const boton = (evento.target as HTMLElement).closest("button");
  if (boton?.textContent) void enviar(boton.textContent, "texto");
});
botonMic.addEventListener("click", () => {
  if (escuchando) reconocedor?.stop();
  else escuchar();
});
aceptarVoz.addEventListener("click", () => {
  guardar(CLAVE_AVISO, "aceptado", window.localStorage);
  avisoVoz.hidden = true;
  escuchar();
});
cancelarVoz.addEventListener("click", () => {
  avisoVoz.hidden = true;
  casillaConversacion.checked = false;
  entrada.focus();
});
casillaConversacion.addEventListener("change", () => {
  if (casillaConversacion.checked) {
    casillaLeer.checked = true;
    escuchar();
  }
});
botonNueva.addEventListener("click", async () => {
  if (!sesionId || enviando) return;
  window.speechSynthesis?.cancel();
  await api(`/sesiones/${encodeURIComponent(sesionId)}/cerrar`, {}).catch(() => undefined);
  guardar(claveSesion(), null);
  await abrirSesion();
});
window.addEventListener("pagehide", () => window.speechSynthesis?.cancel());

// --- Arranque ---
if (cursoId && contenidoId && /^\d{1,19}$/.test(cursoId) && /^\d{1,19}$/.test(contenidoId)) {
  volver.href = `/leccion.html?curso=${encodeURIComponent(cursoId)}&contenido=${encodeURIComponent(contenidoId)}`;
}
token = leer(CLAVE_TOKEN);
if (!token) {
  moduloTexto.textContent = "Sin sesión";
  mostrarError("Inicia sesión para hablar con tu tutor.", { login: true });
} else if (!cursoId || !contenidoId || !/^\d{1,19}$/.test(cursoId) || !/^\d{1,19}$/.test(contenidoId)) {
  moduloTexto.textContent = "Sin lección";
  mostrarError("Abre el tutor desde una lección de tu curso.");
} else {
  void prepararVoz();
  iniciar().catch(() => mostrarError("No se pudo conectar con el tutor. Inténtalo de nuevo."));
}
