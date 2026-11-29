/**
 * «Escúchalo como pódcast» en la lección (HU-07): Lucía y Mario cuentan la clase en unos
 * minutos. Lo genera con IA el primer alumno que lo pide y queda guardado para todos.
 *
 * La lección solo tiene que cargar este script: crea la tarjeta debajo del vídeo.
 */

type EstadoPodcast =
  | { estado: "no_generado" | "error"; puedeGenerarse: boolean }
  | { estado: "generando" }
  | {
      estado: "disponible"; titulo: string; url: string; duracionSegundos: number | null;
      guion: string | null; portadaUrl: string | null;
    }
  | { estado: "sin_acceso" };

const ES_ID = /^[1-9]\d{0,18}$/;
const CADA_MS = 4_000; // consulta mientras se genera
const VELOCIDADES = [1, 1.25, 1.5, 0.85];

const params = new URLSearchParams(window.location.search);
const contenidoId = params.get("contenido") ?? "";

function token(): string | null {
  try {
    return window.sessionStorage.getItem("480_access_token");
  } catch {
    return null;
  }
}

async function pedir(metodo: "GET" | "POST"): Promise<EstadoPodcast & { error?: string }> {
  const respuesta = await fetch(`/api/podcasts/${encodeURIComponent(contenidoId)}`, {
    method: metodo,
    headers: { Authorization: `Bearer ${token()}` },
  });
  const datos = (await respuesta.json().catch(() => ({}))) as EstadoPodcast & { error?: string };
  if (respuesta.status === 401 || respuesta.status === 404 || respuesta.status === 400) return { estado: "sin_acceso" };
  if (!respuesta.ok && respuesta.status !== 202) return { estado: "error", puedeGenerarse: respuesta.status !== 409, error: datos.error };
  return datos;
}

function duracion(segundos: number | null): string {
  if (!segundos) return "";
  const minutos = Math.round(segundos / 60);
  return minutos < 1 ? "menos de un minuto" : `${minutos} min`;
}

function icono(): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const trazo = document.createElementNS("http://www.w3.org/2000/svg", "path");
  trazo.setAttribute(
    "d",
    "M12 3a9 9 0 0 0-9 9v6a3 3 0 0 0 3 3h2v-8H5v-1a7 7 0 0 1 14 0v1h-3v8h2a3 3 0 0 0 3-3v-6a9 9 0 0 0-9-9z",
  );
  svg.append(trazo);
  return svg;
}

function crearTarjeta(): HTMLElement | null {
  const media = document.querySelector(".lesson-media");
  if (!media || document.querySelector(".lesson-podcast")) return null;
  if (!document.querySelector('link[href="/podcast.css"]')) {
    const estilos = document.createElement("link");
    estilos.rel = "stylesheet";
    estilos.href = "/podcast.css";
    document.head.append(estilos);
  }
  const tarjeta = document.createElement("section");
  tarjeta.className = "lesson-podcast";
  tarjeta.setAttribute("aria-labelledby", "lesson-podcast-title");
  tarjeta.hidden = true;

  const cabecera = document.createElement("div");
  cabecera.className = "lesson-podcast__header";
  const marca = document.createElement("span");
  marca.className = "lesson-podcast__icon";
  marca.append(icono());
  const textos = document.createElement("div");
  const titulo = document.createElement("h2");
  titulo.id = "lesson-podcast-title";
  titulo.textContent = "Escúchalo como pódcast";
  const subtitulo = document.createElement("p");
  subtitulo.className = "lesson-podcast__subtitle";
  subtitulo.textContent = "Lucía y Mario te cuentan esta clase en unos minutos. Ideal para repasar caminando o en el transporte.";
  textos.append(titulo, subtitulo);
  cabecera.append(marca, textos);

  const cuerpo = document.createElement("div");
  cuerpo.className = "lesson-podcast__body";
  cuerpo.setAttribute("aria-live", "polite");

  const aviso = document.createElement("p");
  aviso.className = "lesson-podcast__note";
  aviso.textContent = "Generado con IA a partir de la transcripción de la clase. Puede contener errores.";

  tarjeta.append(cabecera, cuerpo, aviso);
  media.after(tarjeta);
  return tarjeta;
}

function boton(texto: string, alPulsar: () => void, clase = "button button--primary"): HTMLButtonElement {
  const elemento = document.createElement("button");
  elemento.type = "button";
  elemento.className = clase;
  elemento.textContent = texto;
  elemento.addEventListener("click", alPulsar);
  return elemento;
}

// ---------- Reproductor ----------

const ICONOS = {
  reproducir: "M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z",
  pausa: "M7 5h3.5v14H7zM13.5 5H17v14h-3.5z",
  atras: "M12 5V2L7 6.5 12 11V7.5a5.5 5.5 0 1 1-5.5 5.5H4a8 8 0 1 0 8-8z",
  descargar: "M11 4h2v8.6l3.3-3.3 1.4 1.4-5.7 5.7-5.7-5.7 1.4-1.4 3.3 3.3zM5 18h14v2H5z",
};
const SALTO = 15; // segundos

function svg(trazo: string, clase = ""): SVGSVGElement {
  const elemento = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  elemento.setAttribute("viewBox", "0 0 24 24");
  elemento.setAttribute("aria-hidden", "true");
  if (clase) elemento.setAttribute("class", clase);
  const camino = document.createElementNS("http://www.w3.org/2000/svg", "path");
  camino.setAttribute("d", trazo);
  elemento.append(camino);
  return elemento;
}

function reloj(segundos: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(segundos) ? segundos : 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function guardado(clave: string, valor?: number): number {
  try {
    if (valor === undefined) return Number(window.localStorage.getItem(clave)) || 0;
    if (valor > 0) window.localStorage.setItem(clave, String(Math.floor(valor)));
    else window.localStorage.removeItem(clave);
  } catch {
    /* sin almacenamiento: no se recuerda la posición */
  }
  return 0;
}

function elemento<K extends keyof HTMLElementTagNameMap>(etiqueta: K, clase: string, texto = ""): HTMLElementTagNameMap[K] {
  const nodo = document.createElement(etiqueta);
  nodo.className = clase;
  if (texto) nodo.textContent = texto;
  return nodo;
}

function portadaSegura(url: string | null): string {
  const fallback = "/assets/podcast-python.jpg";
  if (!url) return fallback;
  try {
    const parsed = new URL(url, window.location.origin);
    return parsed.origin === window.location.origin && parsed.pathname.startsWith("/assets/")
      ? `${parsed.pathname}${parsed.search}`
      : fallback;
  } catch {
    return fallback;
  }
}

function reproductor(datos: {
  titulo: string; url: string; duracionSegundos: number | null;
  guion: string | null; portadaUrl: string | null;
}): HTMLElement {
  const audio = new Audio();
  audio.preload = "metadata";
  audio.src = datos.url;
  const clavePosicion = `480_podcast_posicion_${datos.url}`;
  let total = datos.duracionSegundos ?? 0;

  const caja = elemento("div", "podcast-player");

  // Portada: los dos presentadores y el título.
  const portada = elemento("div", "podcast-player__cover");
  const imagenPortada = elemento("img", "podcast-player__cover-image");
  imagenPortada.src = portadaSegura(datos.portadaUrl);
  imagenPortada.alt = "";
  imagenPortada.setAttribute("aria-hidden", "true");
  const presentadores = elemento("div", "podcast-player__hosts");
  for (const [inicial, nombre] of [["L", "Lucía"], ["M", "Mario"]]) {
    const avatar = elemento("span", `podcast-player__avatar podcast-player__avatar--${inicial.toLowerCase()}`, inicial);
    avatar.title = nombre;
    presentadores.append(avatar);
  }
  const ondas = elemento("span", "podcast-player__bars");
  ondas.setAttribute("aria-hidden", "true");
  for (let i = 0; i < 4; i++) ondas.append(document.createElement("i"));
  const info = elemento("div", "podcast-player__info");
  info.append(
    elemento("p", "podcast-player__kicker", "Pódcast de la clase"),
    elemento("p", "podcast-player__title", datos.titulo),
    elemento("p", "podcast-player__meta", `Con Lucía y Mario${total ? ` · ${duracion(total)}` : ""}`),
  );
  portada.append(imagenPortada, presentadores, info, ondas);

  // Barra de progreso.
  const barra = elemento("input", "podcast-player__seek");
  barra.type = "range";
  barra.min = "0";
  barra.step = "1";
  barra.max = String(Math.max(1, Math.round(total)));
  barra.value = "0";
  barra.setAttribute("aria-label", "Posición del pódcast");
  const actual = elemento("span", "", "0:00");
  const restante = elemento("span", "", total ? `-${reloj(total)}` : "");
  const tiempos = elemento("div", "podcast-player__times");
  tiempos.append(actual, restante);

  // Controles.
  const atras = elemento("button", "podcast-player__skip");
  atras.type = "button";
  atras.setAttribute("aria-label", `Retroceder ${SALTO} segundos`);
  atras.append(svg(ICONOS.atras), elemento("span", "podcast-player__skip-label", String(SALTO)));
  const adelante = elemento("button", "podcast-player__skip podcast-player__skip--forward");
  adelante.type = "button";
  adelante.setAttribute("aria-label", `Avanzar ${SALTO} segundos`);
  adelante.append(svg(ICONOS.atras), elemento("span", "podcast-player__skip-label", String(SALTO)));
  const play = elemento("button", "podcast-player__play");
  play.type = "button";
  const iconoPlay = svg(ICONOS.reproducir);
  play.append(iconoPlay);

  let indice = 0;
  const velocidad = elemento("button", "podcast-player__chip", "1×");
  velocidad.type = "button";
  velocidad.setAttribute("aria-label", "Velocidad de reproducción: 1×");
  const descargar = elemento("a", "podcast-player__chip podcast-player__chip--icon");
  descargar.href = datos.url;
  descargar.download = `${datos.titulo}.mp3`;
  descargar.setAttribute("aria-label", "Descargar el pódcast");
  descargar.title = "Descargar";
  descargar.append(svg(ICONOS.descargar));

  const centro = elemento("div", "podcast-player__transport");
  centro.append(atras, play, adelante);
  const controles = elemento("div", "podcast-player__controls");
  controles.append(velocidad, centro, descargar);

  caja.append(portada, barra, tiempos, controles);
  if (datos.guion?.trim()) {
    const transcripcion = elemento("details", "podcast-transcript");
    const encabezado = elemento("summary", "", "Transcripción del pódcast");
    const texto = elemento("div", "podcast-transcript__body");
    for (const linea of datos.guion.split(/\r?\n/).map((item) => item.trim()).filter(Boolean)) {
      const parrafo = elemento("p", "podcast-transcript__line");
      const separador = linea.indexOf(":");
      if (separador > 0 && separador < 30) {
        const presentador = elemento("strong", "podcast-transcript__speaker", linea.slice(0, separador));
        parrafo.append(presentador, document.createTextNode(` ${linea.slice(separador + 1).trim()}`));
      } else {
        parrafo.textContent = linea;
      }
      texto.append(parrafo);
    }
    transcripcion.append(encabezado, texto);
    caja.append(transcripcion);
  }

  // --- Comportamiento ---
  const pintarTiempo = () => {
    const t = audio.currentTime;
    barra.value = String(Math.round(t));
    caja.style.setProperty("--progreso", `${total ? Math.min(100, (t / total) * 100) : 0}%`);
    actual.textContent = reloj(t);
    restante.textContent = total ? `-${reloj(total - t)}` : "";
  };
  const pintarEstado = () => {
    const sonando = !audio.paused;
    caja.dataset.sonando = String(sonando);
    iconoPlay.querySelector("path")!.setAttribute("d", sonando ? ICONOS.pausa : ICONOS.reproducir);
    play.setAttribute("aria-label", sonando ? "Pausar el pódcast" : "Reproducir el pódcast");
  };
  const saltar = (segundos: number) => {
    audio.currentTime = Math.min(Math.max(0, audio.currentTime + segundos), total || audio.duration || 0);
    pintarTiempo();
  };

  play.addEventListener("click", () => (audio.paused ? void audio.play().catch(() => {}) : audio.pause()));
  atras.addEventListener("click", () => saltar(-SALTO));
  adelante.addEventListener("click", () => saltar(SALTO));
  barra.addEventListener("input", () => {
    audio.currentTime = Number(barra.value);
    pintarTiempo();
  });
  velocidad.addEventListener("click", () => {
    indice = (indice + 1) % VELOCIDADES.length;
    audio.playbackRate = VELOCIDADES[indice];
    const texto = `${String(VELOCIDADES[indice]).replace(".", ",")}×`;
    velocidad.textContent = texto;
    velocidad.setAttribute("aria-label", `Velocidad de reproducción: ${texto}`);
  });

  audio.addEventListener("loadedmetadata", () => {
    if (Number.isFinite(audio.duration) && audio.duration > 0) total = audio.duration;
    barra.max = String(Math.max(1, Math.round(total)));
    // Sigue por donde lo dejaste (salvo que estuvieras al final).
    const posicion = guardado(clavePosicion);
    if (posicion > 5 && posicion < total - 10) audio.currentTime = posicion;
    pintarTiempo();
  });
  let ultimoGuardado = 0;
  audio.addEventListener("timeupdate", () => {
    pintarTiempo();
    if (Math.abs(audio.currentTime - ultimoGuardado) >= 5) {
      ultimoGuardado = audio.currentTime;
      guardado(clavePosicion, audio.currentTime);
    }
  });
  audio.addEventListener("ended", () => {
    guardado(clavePosicion, 0);
    audio.currentTime = 0;
    pintarTiempo();
  });
  audio.addEventListener("play", pintarEstado);
  audio.addEventListener("pause", pintarEstado);

  // Vídeo y pódcast no suenan a la vez.
  const video = document.querySelector<HTMLVideoElement>("#lesson-video");
  audio.addEventListener("play", () => video?.pause());
  video?.addEventListener("play", () => audio.pause());

  // Controles en la pantalla de bloqueo del móvil y en los auriculares.
  if ("mediaSession" in navigator) {
    audio.addEventListener("play", () => {
      navigator.mediaSession.metadata = new MediaMetadata({ title: datos.titulo, artist: "Lucía y Mario", album: "480 Academy" });
      navigator.mediaSession.setActionHandler("play", () => void audio.play());
      navigator.mediaSession.setActionHandler("pause", () => audio.pause());
      navigator.mediaSession.setActionHandler("seekbackward", () => saltar(-SALTO));
      navigator.mediaSession.setActionHandler("seekforward", () => saltar(SALTO));
    });
  }

  pintarEstado();
  pintarTiempo();
  return caja;
}

let consulta: number | undefined;

function pintar(tarjeta: HTMLElement, datos: EstadoPodcast & { error?: string }): void {
  const cuerpo = tarjeta.querySelector<HTMLElement>(".lesson-podcast__body")!;
  window.clearTimeout(consulta);

  if (datos.estado === "sin_acceso") {
    tarjeta.hidden = true; // sin sesión o sin matrícula
    return;
  }
  tarjeta.hidden = false;
  tarjeta.dataset.estado = datos.estado;

  if (datos.estado === "disponible") {
    cuerpo.replaceChildren(reproductor(datos));
    return;
  }

  if (datos.estado === "generando") {
    const progreso = document.createElement("p");
    progreso.className = "lesson-podcast__progress";
    const puntos = document.createElement("span");
    puntos.className = "lesson-podcast__spinner";
    puntos.setAttribute("aria-hidden", "true");
    progreso.append(puntos, "Creando el pódcast: escribiendo el guion y grabando las voces. Suele tardar alrededor de un minuto.");
    cuerpo.replaceChildren(progreso);
    consulta = window.setTimeout(() => void actualizar(tarjeta, "GET"), CADA_MS);
    return;
  }

  if (datos.estado === "no_generado" && !datos.puedeGenerarse) {
    const aviso = document.createElement("p");
    aviso.className = "lesson-podcast__unavailable";
    aviso.setAttribute("role", "status");
    aviso.textContent = "Este vídeo todavía no tiene una transcripción disponible para preparar una versión de audio. Puedes seguir con la lección en vídeo.";
    cuerpo.replaceChildren(aviso);
    return;
  }

  // no_generado o error
  const partes: HTMLElement[] = [];
  if (datos.estado === "error") {
    const fallo = document.createElement("p");
    fallo.className = "lesson-podcast__error";
    fallo.textContent = datos.error ?? "No se pudo crear el pódcast. Puedes intentarlo otra vez.";
    partes.push(fallo);
  }
  if (datos.puedeGenerarse) {
    partes.push(boton(datos.estado === "error" ? "Intentarlo otra vez" : "Crear el pódcast", () => void actualizar(tarjeta, "POST")));
  }
  cuerpo.replaceChildren(...partes);
}

async function actualizar(tarjeta: HTMLElement, metodo: "GET" | "POST"): Promise<void> {
  tarjeta.querySelector<HTMLButtonElement>(".lesson-podcast__body button")?.setAttribute("disabled", "");
  try {
    pintar(tarjeta, await pedir(metodo));
  } catch {
    pintar(tarjeta, { estado: "error", puedeGenerarse: true, error: "No hay conexión. Revisa tu red." });
  }
}

if (ES_ID.test(contenidoId) && params.get("preview") !== "1" && token()) {
  const tarjeta = crearTarjeta();
  if (tarjeta) void actualizar(tarjeta, "GET");
}
