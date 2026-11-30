/**
 * Chat del Tutor IA (ventana flotante): texto y voz, con la mascota del mockup.
 * La ventana la crea `tutor-boton.ts`, que carga este módulo la primera vez que se abre.
 *
 * - Dictado: el micrófono escribe la pregunta.
 * - Modo conversación (como ChatGPT): la mascota ocupa la ventana; escucha, responde
 *   en voz alta y vuelve a escuchar.
 *
 * La voz la procesa nuestro servicio local (Piper + whisper.cpp, ver docs/IA/voz-tutor.md);
 * si no está, la del navegador. El nombre del alumno solo se usa aquí, en pantalla:
 * nunca se envía a la IA.
 */
import { buscarCitas, elegirVideo, minutosParaLeer, type VideoCurso } from "./citas-video.js";
import { cambiarEstado, crearMascota, type EstadoMascota } from "./mascota.js";
import { Locutor, activarCapturaVoz, dividirEnFrases, grabarFrase, mensajeErrorMicrofono, type Grabacion } from "./voz-local.js";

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
const CLAVE_AVISO = "480_tutor_aviso_voz";
const IDIOMA = "es-ES";

// Los dos son opcionales: sin ellos, el servidor elige el módulo por el que va el alumno.
// tutor-boton.ts los deja en la ventana según la página en la que está el alumno.
const panel = document.querySelector<HTMLElement>("#tutor-panel")!;
const idOpcional = (valor: string | undefined) => (valor && /^\d{1,19}$/.test(valor) ? valor : null);
const cursoId = idOpcional(panel.dataset.curso);
const contenidoId = idOpcional(panel.dataset.contenido);

// Pantalla en la que está el alumno: el servidor busca qué ve en ella (sus cursos, el
// curso, la lección) para que el tutor entienda «este curso» o «lo que estoy viendo».
const pagina = panel.dataset.pagina;
const pantalla =
  pagina === "cursos"
    ? { tipo: "cursos" }
    : pagina === "curso" && cursoId
      ? { tipo: "curso", cursoId }
      : pagina === "leccion" && cursoId && contenidoId
        ? { tipo: "leccion", cursoId, contenidoId }
        : undefined;

const SUGERENCIAS: Record<string, string[]> = {
  cursos: ["¿Por qué curso sigo?", "¿Cuánto me queda?", "Ayúdame a repasar mis errores"],
  curso: ["¿Qué módulo me toca ahora?", "Resúmeme este curso", "Ayúdame a repasar mis errores"],
};

const $ = <T extends HTMLElement>(selector: string) => panel.querySelector<T>(selector)!;
const cuerpo = $<HTMLDivElement>(".tutor-main");
for (const [i, texto] of (SUGERENCIAS[pagina ?? ""] ?? []).entries()) {
  const chip = panel.querySelectorAll<HTMLButtonElement>(".tutor-chip")[i];
  if (chip) chip.textContent = texto;
}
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
const botonModoVoz = $<HTMLButtonElement>("#tutor-voice-mode");
const avisoVoz = $<HTMLDivElement>("#tutor-voice-notice");
const aceptarVoz = $<HTMLButtonElement>("#tutor-voice-accept");
const cancelarVoz = $<HTMLButtonElement>("#tutor-voice-cancel");
const casillaLeer = $<HTMLInputElement>("#tutor-speak");
const llamada = $<HTMLElement>("#tutor-call");
const llamadaModulo = $<HTMLParagraphElement>("#tutor-call-module");
const llamadaMascota = $<HTMLButtonElement>("#tutor-call-mascota");
const llamadaEstado = $<HTMLParagraphElement>("#tutor-call-state");
const llamadaTexto = $<HTMLParagraphElement>("#tutor-call-text");
const llamadaSilencio = $<HTMLButtonElement>("#tutor-call-mute");
const llamadaFin = $<HTMLButtonElement>("#tutor-call-end");

// Mascotas: cabecera y modo conversación.
const mascotaCabecera = crearMascota();
$<HTMLSpanElement>("#tutor-top-mascota").append(mascotaCabecera);
const mascotaGrande = crearMascota("mascota--grande");
llamadaMascota.append(mascotaGrande);

let token: string | null = null;
let sesionId: string | null = null;
let nombre = ""; // nombre de pila del alumno, solo para la pantalla
let modulo = "";
let cursoSesion: string | null = null; // curso de la sesión (aunque la página no lo diga)
let videos: VideoCurso[] = []; // vídeos del curso, para los enlaces «minuto 37:00»
let enviando = false;
// Modo conversación
let enLlamada = false;
let silenciado = false;
let intentosSinVoz = 0;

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
const claveSesion = () => `480_tutor_sesion_${cursoId ?? "auto"}_${contenidoId ?? "auto"}`;

// La IA ve «[NOMBRE]» en lugar del nombre. En pantalla se muestra el nombre real.
function personalizar(texto: string): string {
  return texto.replace(/\[NOMBRE\]/g, nombre || "");
}

// --- Estado de la interfaz ---
function estado(nuevo: EstadoMascota, texto?: string): void {
  cambiarEstado(mascotaCabecera, nuevo);
  cambiarEstado(mascotaGrande, nuevo);
  if (texto !== undefined) llamadaEstado.textContent = texto;
}

function mostrarError(texto: string, { login = false } = {}): void {
  mensajeError.textContent = texto;
  enlaceLogin.hidden = !login;
  panelError.hidden = false;
}

function habilitar(activo: boolean): void {
  entrada.disabled = !activo;
  botonEnviar.disabled = !activo;
  botonMic.disabled = !activo;
  botonModoVoz.disabled = !activo;
  sugerencias.querySelectorAll("button").forEach((boton) => (boton.disabled = !activo));
}

// Como en ChatGPT: con texto se ve «enviar»; vacío, el botón del modo conversación.
// Sin reconocimiento de voz (Firefox), «enviar» se ve siempre.
function actualizarBotones(): void {
  const hayTexto = entrada.value.trim().length > 0;
  const hayVoz = Boolean(botonModoVoz.dataset.disponible);
  botonEnviar.hidden = hayVoz && !hayTexto;
  botonModoVoz.hidden = !hayVoz || hayTexto;
}

// Texto seguro con formato mínimo: bloques ```código```, `código` y saltos de línea.
// Añade texto convirtiendo «minuto 37:00» en un botón que pone el vídeo en ese punto.
function anadirConCitas(destino: HTMLElement, texto: string): void {
  let posicion = 0;
  for (const cita of buscarCitas(texto)) {
    const video = elegirVideo(videos, cita.video);
    if (!video) continue;
    destino.append(texto.slice(posicion, cita.inicio));
    const enlace = document.createElement("button");
    enlace.type = "button";
    enlace.className = "tutor-cita";
    enlace.dataset.contenido = video.contenidoId;
    enlace.dataset.segundos = String(cita.segundos);
    enlace.title = `Ver «${video.titulo}» en ese punto`;
    enlace.textContent = cita.texto;
    destino.append(enlace);
    posicion = cita.inicio + cita.texto.length;
  }
  destino.append(texto.slice(posicion));
}

function pintarTexto(contenedor: HTMLElement, texto: string, conCitas = false): void {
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
            const limpia = linea.replace(/\*\*(.+?)\*\*/g, "$1");
            if (conCitas) anadirConCitas(p, limpia);
            else p.append(limpia);
          });
        }
      });
      contenedor.append(p);
    }
  });
}

function iconoAltavoz(): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const trazo = document.createElementNS("http://www.w3.org/2000/svg", "path");
  trazo.setAttribute("d", "M4 9h4l5-4v14l-5-4H4V9zm12.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z");
  svg.append(trazo);
  return svg;
}

function anadirMensaje(emisor: Mensaje["emisor"] | "error", texto: string, opciones: { rechazada?: boolean } = {}): HTMLLIElement {
  const elemento = document.createElement("li");
  elemento.className = `tutor-message tutor-message--${emisor}${opciones.rechazada ? " tutor-message--rechazada" : ""}`;
  if (emisor !== "alumno") {
    const avatar = document.createElement("span");
    avatar.className = "tutor-message__avatar";
    if (emisor === "error") avatar.textContent = "!";
    else avatar.append(crearMascota());
    elemento.append(avatar);
  }
  const burbuja = document.createElement("div");
  burbuja.className = "tutor-message__bubble";
  const etiqueta = document.createElement("span");
  etiqueta.className = "sr-only";
  etiqueta.textContent = emisor === "alumno" ? "Tú: " : emisor === "error" ? "Aviso: " : "Tutor: ";
  burbuja.append(etiqueta);
  const visible = emisor === "asistente" ? personalizar(texto) : texto;
  pintarTexto(burbuja, visible, emisor === "asistente");
  if (emisor === "asistente" && "speechSynthesis" in window) {
    const escuchar = document.createElement("button");
    escuchar.type = "button";
    escuchar.className = "tutor-message__listen";
    escuchar.append(iconoAltavoz(), "Escuchar");
    escuchar.addEventListener("click", () => hablar(visible));
    burbuja.append(escuchar);
  }
  elemento.append(burbuja);
  lista.append(elemento);
  cuerpo.scrollTo({ top: cuerpo.scrollHeight, behavior: "smooth" });
  return elemento;
}

function saludar(): void {
  const hola = nombre ? `¡Hola, ${nombre}!` : "¡Hola!";
  anadirMensaje(
    "asistente",
    `${hola} Soy tu tutor de aprendizaje para «${modulo}». Puedo explicarte un concepto, darte ejemplos o repasar contigo lo que has fallado. ¿Por dónde empezamos?`,
  );
}

function ponerModulo(titulo: string): void {
  modulo = titulo;
  moduloTexto.textContent = titulo;
  llamadaModulo.textContent = titulo;
}

// --- API ---
async function api<T>(ruta: string, cuerpo?: unknown): Promise<{ estado: number; datos: Respuesta<T> }> {
  const respuesta = await fetch(ruta.startsWith("/api/") ? ruta : `/api/tutor${ruta}`, {
    method: cuerpo === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${token}`, ...(cuerpo === undefined ? {} : { "Content-Type": "application/json" }) },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
  const datos = (await respuesta.json().catch(() => ({}))) as Respuesta<T>;
  if (respuesta.status === 401) {
    guardar(CLAVE_TOKEN, null);
    cerrarLlamada();
    mostrarError("Tu sesión ha caducado. Vuelve a iniciar sesión.", { login: true });
    habilitar(false);
  }
  return { estado: respuesta.status, datos };
}

// Solo el nombre de pila, para el saludo. No sale del navegador.
async function cargarNombre(): Promise<void> {
  try {
    const { estado: codigo, datos } = await api<{ usuario?: { nombreCompleto?: string } }>("/api/auth/me");
    if (codigo === 200) nombre = datos.usuario?.nombreCompleto?.trim().split(/\s+/)[0] ?? "";
  } catch {
    nombre = "";
  }
}

async function abrirSesion(): Promise<void> {
  const { estado: codigo, datos } = await api<{ sesionId: string; modulo: string; cursoId: string; videos?: VideoCurso[] }>("/sesiones", {
    ...(cursoId ? { cursoId } : {}),
    ...(contenidoId ? { contenidoId } : {}),
  });
  if (codigo !== 201) {
    if (codigo !== 401) mostrarError(datos.error ?? "No se pudo conectar con el tutor.");
    return;
  }
  sesionId = datos.sesionId;
  cursoSesion = datos.cursoId;
  videos = datos.videos ?? [];
  guardar(claveSesion(), sesionId);
  ponerModulo(datos.modulo);
  lista.replaceChildren();
  saludar();
  sugerencias.hidden = false;
  botonNueva.hidden = false;
  habilitar(true);
}

// Recupera la conversación si sigue abierta; si no, abre una nueva.
async function iniciar(): Promise<void> {
  await cargarNombre();
  const guardada = leer(claveSesion());
  if (guardada) {
    const { estado: codigo, datos } = await api<{
      estado: string;
      modulo: string;
      cursoId: string;
      videos?: VideoCurso[];
      mensajes: Mensaje[];
    }>(
      `/sesiones/${encodeURIComponent(guardada)}/mensajes`,
    );
    if (codigo === 401) return;
    if (codigo === 200 && datos.estado === "activa") {
      sesionId = guardada;
      cursoSesion = datos.cursoId;
      videos = datos.videos ?? [];
      ponerModulo(datos.modulo);
      saludar();
      datos.mensajes.forEach((m) => anadirMensaje(m.emisor, m.mensaje));
      sugerencias.hidden = datos.mensajes.length > 0;
      botonNueva.hidden = false;
      habilitar(true);
      return;
    }
  }
  await abrirSesion();
}

// Devuelve la respuesta (ya personalizada) o null si no la hay.
type FinRespuesta = { pregunta: string; respuesta: string; rechazada?: boolean };

// Lee la respuesta en streaming (NDJSON): una línea { trozo } por frase y al final { fin } o { error }.
async function leerLineas(cuerpoRespuesta: ReadableStream<Uint8Array>, alLinea: (datos: Record<string, unknown>) => void): Promise<void> {
  const lector = cuerpoRespuesta.getReader();
  const decodificador = new TextDecoder();
  let pendiente = "";
  for (;;) {
    const { done, value } = await lector.read();
    pendiente += decodificador.decode(value, { stream: !done });
    const lineas = pendiente.split("\n");
    pendiente = done ? "" : (lineas.pop() ?? "");
    for (const linea of lineas) if (linea.trim()) alLinea(JSON.parse(linea));
    if (done) return;
  }
}

// Envía la pregunta. La respuesta se va escribiendo en el bocadillo según llega, y cada
// trozo se pasa a `alTrozo` (para leerlo en voz alta sin esperar al final).
async function enviar(texto: string, modo: "texto" | "voz", alTrozo?: (texto: string) => void): Promise<string | null> {
  const limpio = texto.trim();
  if (!limpio || !sesionId || enviando) return null;
  enviando = true;
  habilitar(false);
  sugerencias.hidden = true;
  entrada.value = "";
  ajustarAltura();
  estado("pensando", "Pensando…");

  const propio = anadirMensaje("alumno", limpio);
  const escribiendo = anadirMensaje("asistente", "Pensando…");
  escribiendo.classList.add("tutor-message--pensando");
  const burbujaProvisional = escribiendo.querySelector<HTMLElement>(".tutor-message__bubble")!;

  try {
    const respuesta = await fetch(`/api/tutor/sesiones/${encodeURIComponent(sesionId)}/mensajes`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ texto: limpio, modo, streaming: true, ...(pantalla ? { pantalla } : {}) }),
    });

    let fin: FinRespuesta | null = null;
    let error: string | undefined;
    if (respuesta.ok && respuesta.body && (respuesta.headers.get("content-type") ?? "").includes("ndjson")) {
      let escrito = "";
      await leerLineas(respuesta.body, (linea) => {
        if (typeof linea.trozo === "string") {
          escrito += linea.trozo;
          escribiendo.classList.remove("tutor-message--pensando");
          burbujaProvisional.replaceChildren();
          pintarTexto(burbujaProvisional, personalizar(escrito), true);
          cuerpo.scrollTo({ top: cuerpo.scrollHeight });
          alTrozo?.(personalizar(linea.trozo));
        } else if (linea.fin === true) {
          fin = linea as unknown as FinRespuesta;
        } else if (typeof linea.error === "string") {
          error = linea.error;
        }
      });
    } else {
      const datos = (await respuesta.json().catch(() => ({}))) as { error?: string };
      error = datos.error;
      if (respuesta.status === 401) {
        guardar(CLAVE_TOKEN, null);
        cerrarLlamada();
        mostrarError("Tu sesión ha caducado. Vuelve a iniciar sesión.", { login: true });
        habilitar(false);
      }
    }
    escribiendo.remove();

    const final = fin as FinRespuesta | null;
    if (final) {
      // Se muestra la pregunta tal como se guardó (con los datos personales ocultos).
      if (final.pregunta !== limpio) {
        const burbuja = propio.querySelector<HTMLElement>(".tutor-message__bubble")!;
        burbuja.replaceChildren();
        pintarTexto(burbuja, final.pregunta);
      }
      anadirMensaje("asistente", final.respuesta, { rechazada: final.rechazada });
      return personalizar(final.respuesta);
    }
    if (respuesta.status === 409) {
      anadirMensaje("error", "Esta conversación se cerró. Empezamos una nueva.");
      await abrirSesion();
    } else if (respuesta.status !== 401) {
      anadirMensaje("error", error ?? "No se pudo enviar tu pregunta.");
    }
    return null;
  } catch {
    escribiendo.remove();
    anadirMensaje("error", "No hay conexión. Revisa tu red e inténtalo de nuevo.");
    return null;
  } finally {
    enviando = false;
    if (sesionId && panelError.hidden) habilitar(true);
    actualizarBotones();
    if (!enLlamada) estado("reposo");
  }
}

async function enviarEscrito(texto: string): Promise<void> {
  const respuesta = await enviar(texto, "texto");
  if (respuesta && casillaLeer.checked) hablar(respuesta);
  if (!enLlamada) entrada.focus();
}

// --- Voz ---
// Con el servicio de voz local (Piper + whisper.cpp, en nuestro servidor) se usa ese:
// suena natural y no depende de Google. Si no está, se usa la voz del navegador.
let vozServidor = false;
const puedeGrabar = Boolean(navigator.mediaDevices?.getUserMedia) && "AudioContext" in window;
const usaGrabadora = () => vozServidor && puedeGrabar;
let pendienteTrasAviso: (() => void) | null = null;

// Quita el formato que no tiene sentido leído en voz alta.
function textoParaLeer(texto: string): string {
  return texto
    .replace(/```[\s\S]*?```/g, " Te dejo el código en el chat. ")
    .replace(/[`*_#>«»]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// «minuto 37:00» se lee «minuto 37».
const textoParaLeerConMinutos = (texto: string) => minutosParaLeer(textoParaLeer(texto));

const locutor = new Locutor(async (frase) => {
  const respuesta = await fetch("/api/tutor/voz/hablar", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ texto: frase }),
  });
  if (!respuesta.ok) throw new Error(`voz ${respuesta.status}`);
  return respuesta.blob();
});

// Voz del navegador (respaldo): la más natural en castellano que haya.
let vozEspanola: SpeechSynthesisVoice | undefined;
function elegirVoz(): void {
  const voces = (window.speechSynthesis?.getVoices() ?? []).filter((v) => v.lang.toLowerCase().startsWith("es"));
  const puntos = (v: SpeechSynthesisVoice) =>
    (/natural|online|neural/i.test(v.name) ? 4 : 0) + (/google/i.test(v.name) ? 2 : 0) + (v.lang.replace("_", "-") === IDIOMA ? 1 : 0);
  vozEspanola = voces.sort((a, b) => puntos(b) - puntos(a))[0];
}
if ("speechSynthesis" in window) {
  elegirVoz();
  window.speechSynthesis.addEventListener?.("voiceschanged", elegirVoz);
}

function hablarConNavegador(frases: string[], alTerminar: () => void): void {
  if (!("speechSynthesis" in window)) {
    alTerminar();
    return;
  }
  // Frase a frase: Chrome corta las locuciones muy largas.
  frases.forEach((frase, indice) => {
    const locucion = new SpeechSynthesisUtterance(frase);
    locucion.lang = IDIOMA;
    if (vozEspanola) locucion.voice = vozEspanola;
    if (indice === frases.length - 1) locucion.onend = locucion.onerror = () => alTerminar();
    window.speechSynthesis.speak(locucion);
  });
}

let turnoHabla = 0;

type VozPorPartes = { anadir(texto: string): void; terminar(): void };

// Lee en voz alta un texto que llega por partes (la respuesta según la escribe el tutor):
// cada frase suena en cuanto llega. Avisa al terminar (no si se interrumpe).
function hablarPorPartes(alTerminar?: () => void): VozPorPartes {
  callar();
  const turno = ++turnoHabla;
  const frases: string[] = [];
  let pendiente = ""; // final de un trozo que aún no es una frase completa
  const cola = vozServidor ? locutor.cola() : null;
  const fin = () => {
    if (turno !== turnoHabla) return;
    estado("reposo", enLlamada ? "Toca para hablar" : undefined);
    alTerminar?.();
  };
  const decir = (nuevas: string[]) => {
    for (const frase of nuevas) {
      if (!frases.length) estado("hablando", "Hablando…");
      frases.push(frase);
      cola?.anadir(frase);
    }
  };
  return {
    anadir(texto) {
      if (turno !== turnoHabla) return;
      pendiente += texto;
      const corte = pendiente.search(/[.!?;:]\s*$/) >= 0 ? pendiente.length : 0;
      if (corte) {
        decir(dividirEnFrases(textoParaLeerConMinutos(pendiente)));
        pendiente = "";
      }
    },
    terminar() {
      if (turno !== turnoHabla) return;
      if (pendiente.trim()) decir(dividirEnFrases(textoParaLeerConMinutos(pendiente)));
      if (!frases.length) {
        alTerminar?.();
        return;
      }
      // Sin voz local, la del navegador lee todo al final.
      if (!cola) {
        hablarConNavegador(frases, fin);
        return;
      }
      void cola.cerrar().then((completo) => {
        if (turno !== turnoHabla) return; // interrumpido
        if (completo) fin();
        else {
          console.warn("Tutor IA: la voz local ha fallado; se usa la del navegador.");
          hablarConNavegador(frases, fin);
        }
      });
    },
  };
}

// Lee el texto en voz alta y avisa al terminar (no si se interrumpe).
function hablar(texto: string, alTerminar?: () => void): void {
  const voz = hablarPorPartes(alTerminar);
  voz.anadir(texto);
  voz.terminar();
}

function callar(): void {
  turnoHabla++;
  locutor.callar();
  window.speechSynthesis?.cancel();
}

// --- Escuchar ---
const Reconocimiento = ((window as unknown as Record<string, unknown>).SpeechRecognition ??
  (window as unknown as Record<string, unknown>).webkitSpeechRecognition) as ClaseReconocedor | undefined;
let reconocedor: Reconocedor | null = null;
let grabacion: Grabacion | null = null;
let escuchando = false;
let local = false; // el navegador reconoce la voz en el propio dispositivo

async function prepararVoz(): Promise<void> {
  try {
    const { estado: codigo, datos } = await api<{ disponible?: boolean }>("/voz");
    vozServidor = codigo === 200 && datos.disponible === true;
  } catch {
    vozServidor = false;
  }
  if (!usaGrabadora() && !Reconocimiento) return; // sin forma de escuchar: solo texto
  botonMic.hidden = false;
  botonModoVoz.dataset.disponible = "1";
  actualizarBotones();
  if (usaGrabadora() || !Reconocimiento) return;
  try {
    const disponibilidad = await Reconocimiento.available?.({ langs: [IDIOMA], processLocally: true });
    local = disponibilidad === "available";
  } catch {
    local = false;
  }
}

// El aviso de privacidad solo hace falta si la voz la procesa un tercero (Google).
function conPermisoDeVoz(accion: () => void): void {
  if (usaGrabadora() || local || leer(CLAVE_AVISO, window.localStorage) === "aceptado") {
    accion();
    return;
  }
  pendienteTrasAviso = accion;
  avisoVoz.hidden = false;
  aceptarVoz.focus();
}

function errorDeMicrofono(mensaje = "No puedo usar el micrófono. Revisa el permiso del sitio y el dispositivo seleccionado."): void {
  cerrarLlamada();
  anadirMensaje("error", mensaje);
}

// Escucha una frase. Devuelve lo que se ha dicho (vacío si nada).
function escucharFrase(alEscribir: (texto: string) => void): Promise<string> {
  if (escuchando) return Promise.resolve("");
  callar();
  return usaGrabadora() ? escucharConServidor(alEscribir) : escucharConNavegador(alEscribir);
}

async function escucharConServidor(alEscribir: (texto: string) => void): Promise<string> {
  escuchando = true;
  try {
    try {
      grabacion = await grabarFrase();
    } catch (error) {
      errorDeMicrofono(mensajeErrorMicrofono(error));
      return "";
    }
    const audio = await grabacion.resultado;
    grabacion = null;
    if (!audio) {
      anadirMensaje("error", "No llega señal de audio del micrófono. Comprueba el nivel de entrada del dispositivo y vuelve a intentarlo.");
      return "";
    }
    estado("pensando", "Transcribiendo…");
    const respuesta = await fetch("/api/tutor/voz/escuchar", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "audio/wav" },
      body: audio,
    });
    const datos = (await respuesta.json().catch(() => ({}))) as { texto?: string };
    if (!respuesta.ok || typeof datos.texto !== "string") {
      anadirMensaje("error", "No he podido entenderte. Inténtalo otra vez o escribe tu pregunta.");
      return "";
    }
    const texto = datos.texto.trim();
    if (texto) alEscribir(texto);
    return texto;
  } catch {
    anadirMensaje("error", "No hay conexión con el servidor. Revisa tu red.");
    return "";
  } finally {
    grabacion = null;
    escuchando = false;
  }
}

function escucharConNavegador(alEscribir: (texto: string) => void): Promise<string> {
  return new Promise((resolver) => {
    if (!Reconocimiento) {
      resolver("");
      return;
    }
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
      alEscribir((final + provisional).trim());
    };
    reconocedor.onerror = (evento) => {
      escuchando = false;
      if (evento.error === "not-allowed" || evento.error === "service-not-allowed") {
        errorDeMicrofono();
      } else if (evento.error === "audio-capture") {
        errorDeMicrofono("El navegador no encuentra una entrada de micrófono. Revisa el dispositivo seleccionado en los ajustes del sitio.");
      } else if (evento.error === "network") {
        // El reconocimiento de Chrome se hace en servidores de Google.
        anadirMensaje("error", "El navegador no consigue conectar con su servicio de voz. Puedes escribir tu pregunta.");
      } else if (evento.error === "no-speech") {
        anadirMensaje("error", "El dictado del navegador no detectó voz. Comprueba el nivel de entrada del micrófono y vuelve a intentarlo.");
      } else {
        anadirMensaje("error", "El navegador no pudo transcribir la voz. Puedes escribir tu pregunta.");
      }
    };
    reconocedor.onend = () => {
      escuchando = false;
      reconocedor = null;
      resolver(final.trim());
    };
    escuchando = true;
    try {
      reconocedor.start();
    } catch {
      escuchando = false;
      resolver("");
    }
  });
}

// Termina de escuchar y procesa lo dicho.
function pararEscucha(): void {
  grabacion?.parar();
  reconocedor?.stop();
}

// Deja de escuchar y descarta lo dicho.
function cancelarEscucha(): void {
  grabacion?.cancelar();
  reconocedor?.abort();
}

// Dictado: el micrófono del chat escribe la pregunta y la envía.
async function dictar(): Promise<void> {
  if (escuchando) {
    pararEscucha();
    return;
  }
  botonMic.classList.add("tutor-form__mic--activo");
  botonMic.setAttribute("aria-pressed", "true");
  entrada.placeholder = "Te escucho…";
  estado("escuchando");
  const dicho = await escucharFrase((texto) => {
    entrada.value = texto;
    ajustarAltura();
  });
  botonMic.classList.remove("tutor-form__mic--activo");
  botonMic.setAttribute("aria-pressed", "false");
  entrada.placeholder = "¿Puedes explicarme qué es…?";
  estado("reposo");
  if (dicho) {
    const voz = hablarPorPartes();
    const respuesta = await enviar(dicho, "voz", (trozo) => voz.anadir(trozo));
    if (respuesta) voz.terminar();
    else callar();
  }
}

// --- Modo conversación (pantalla completa, como ChatGPT) ---

async function turnoDeEscucha(): Promise<void> {
  if (!enLlamada || silenciado || escuchando || enviando) return;
  estado("escuchando", "Te escucho…");
  llamadaTexto.textContent = "";
  const dicho = await escucharFrase((texto) => (llamadaTexto.textContent = texto));
  if (!enLlamada) return;

  if (!dicho) {
    // Silencio: lo intenta un par de veces y después espera a que toque la mascota.
    intentosSinVoz++;
    if (intentosSinVoz < 3 && !silenciado) void turnoDeEscucha();
    else estado("reposo", silenciado ? "Micrófono silenciado" : "Toca para hablar");
    return;
  }
  intentosSinVoz = 0;
  llamadaTexto.textContent = dicho;
  // La respuesta suena frase a frase según la escribe el tutor.
  const voz = hablarPorPartes(() => {
    if (enLlamada && !silenciado) void turnoDeEscucha();
  });
  let escrito = "";
  const respuesta = await enviar(dicho, "voz", (trozo) => {
    escrito += trozo;
    llamadaTexto.textContent = escrito;
    voz.anadir(trozo);
  });
  if (!enLlamada) return;
  if (!respuesta) {
    callar();
    estado("reposo", "No he podido responder. Toca para intentarlo otra vez.");
    return;
  }
  llamadaTexto.textContent = respuesta;
  voz.terminar();
}

function abrirLlamada(): void {
  if (!sesionId) return;
  conPermisoDeVoz(() => {
    // Despierta Web Audio mientras aún está activo el gesto del botón.
    activarCapturaVoz();
    enLlamada = true;
    silenciado = false;
    intentosSinVoz = 0;
    llamadaSilencio.setAttribute("aria-pressed", "false");
    llamadaSilencio.classList.remove("tutor-call__button--activo");
    llamada.hidden = false;
    panel.classList.add("tutor-panel--llamada");
    const hola = nombre ? `Hola, ${nombre}.` : "Hola.";
    const saludo = `${hola} ¿Qué quieres repasar de ${modulo}?`;
    llamadaTexto.textContent = saludo;
    hablar(saludo, () => void turnoDeEscucha());
  });
}

function cerrarLlamada(): void {
  if (!enLlamada) return;
  enLlamada = false;
  cancelarEscucha();
  callar();
  llamada.hidden = true;
  panel.classList.remove("tutor-panel--llamada");
  estado("reposo");
  if (!panel.hidden) botonModoVoz.focus();
}

// --- Eventos ---
function ajustarAltura(): void {
  entrada.style.height = "auto";
  entrada.style.height = `${Math.min(entrada.scrollHeight, 140)}px`;
  actualizarBotones();
}

formulario.addEventListener("submit", (evento) => {
  evento.preventDefault();
  void enviarEscrito(entrada.value);
});
entrada.addEventListener("input", ajustarAltura);
entrada.addEventListener("keydown", (evento) => {
  if (evento.key === "Enter" && !evento.shiftKey) {
    evento.preventDefault();
    if (entrada.value.trim()) formulario.requestSubmit();
  }
});
sugerencias.addEventListener("click", (evento) => {
  const boton = (evento.target as HTMLElement).closest("button");
  if (boton?.textContent) void enviarEscrito(boton.textContent);
});
botonMic.addEventListener("click", () => conPermisoDeVoz(() => void dictar()));
botonModoVoz.addEventListener("click", abrirLlamada);

aceptarVoz.addEventListener("click", () => {
  guardar(CLAVE_AVISO, "aceptado", window.localStorage);
  avisoVoz.hidden = true;
  const accion = pendienteTrasAviso;
  pendienteTrasAviso = null;
  accion?.();
});
cancelarVoz.addEventListener("click", () => {
  avisoVoz.hidden = true;
  pendienteTrasAviso = null;
  entrada.focus();
});

// En la llamada: tocar la mascota interrumpe al tutor o vuelve a escuchar.
llamadaMascota.addEventListener("click", () => {
  if (!enLlamada || enviando) return;
  if (escuchando) {
    pararEscucha();
    return;
  }
  callar();
  silenciado = false;
  llamadaSilencio.setAttribute("aria-pressed", "false");
  llamadaSilencio.classList.remove("tutor-call__button--activo");
  intentosSinVoz = 0;
  void turnoDeEscucha();
});
llamadaSilencio.addEventListener("click", () => {
  silenciado = !silenciado;
  llamadaSilencio.setAttribute("aria-pressed", String(silenciado));
  llamadaSilencio.setAttribute("aria-label", silenciado ? "Activar el micrófono" : "Silenciar el micrófono");
  llamadaSilencio.classList.toggle("tutor-call__button--activo", silenciado);
  if (silenciado) {
    cancelarEscucha();
    estado("reposo", "Micrófono silenciado");
  } else {
    intentosSinVoz = 0;
    void turnoDeEscucha();
  }
});
llamadaFin.addEventListener("click", cerrarLlamada);
document.addEventListener("keydown", (evento) => {
  if (evento.key === "Escape" && enLlamada) cerrarLlamada();
});

botonNueva.addEventListener("click", async () => {
  if (!sesionId || enviando) return;
  callar();
  await api(`/sesiones/${encodeURIComponent(sesionId)}/cerrar`, {}).catch(() => undefined);
  guardar(claveSesion(), null);
  await abrirSesion();
});
// Al cerrar la ventana (o salir de la página) deja de escuchar y de hablar.
function pararVoz(): void {
  cerrarLlamada();
  cancelarEscucha();
  callar();
  estado("reposo");
}
panel.addEventListener("tutor-cerrar", pararVoz);
window.addEventListener("pagehide", pararVoz);
// Clic en «minuto 37:00»: si ese vídeo ya está en pantalla, salta a ese punto;
// si no, abre su lección en ese minuto (y el tutor sigue abierto allí).
const MOVIL = window.matchMedia("(max-width: 520px)");
lista.addEventListener("click", (evento) => {
  const cita = (evento.target as Element | null)?.closest<HTMLButtonElement>(".tutor-cita");
  if (!cita) return;
  const contenido = cita.dataset.contenido ?? "";
  const segundos = Number(cita.dataset.segundos) || 0;
  if (panel.dataset.pagina === "leccion" && contenido === contenidoId) {
    document.dispatchEvent(new CustomEvent("tutor:ir-al-minuto", { detail: { segundos } }));
    if (MOVIL.matches) panel.dispatchEvent(new Event("tutor-pedir-cierre")); // que se vea el vídeo
    return;
  }
  const curso = cursoSesion ?? cursoId;
  if (!curso) return;
  // Si es el vídeo del módulo de esta conversación, se sigue con ella en la lección.
  if (sesionId && videos.find((v) => v.contenidoId === contenido)?.actual) {
    guardar(`480_tutor_sesion_${curso}_${contenido}`, sesionId);
  }
  guardar("480_tutor_abrir", "1");
  const destino = new URLSearchParams({ curso, contenido, t: String(segundos) });
  window.location.assign(`/leccion.html?${destino}`);
});

panel.addEventListener("tutor-abierto", () => {
  if (!entrada.disabled) entrada.focus();
});

// --- Arranque ---
actualizarBotones();
token = leer(CLAVE_TOKEN);
if (!token) {
  moduloTexto.textContent = "Sin sesión";
  mostrarError("Inicia sesión para hablar con tu tutor.", { login: true });
} else {
  void prepararVoz();
  iniciar().catch(() => mostrarError("No se pudo conectar con el tutor. Inténtalo de nuevo."));
}
