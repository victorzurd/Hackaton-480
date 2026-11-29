/**
 * «Escúchalo como pódcast» en la lección (HU-07): Lucía y Mario cuentan la clase en unos
 * minutos. Lo genera con IA el primer alumno que lo pide y queda guardado para todos.
 *
 * La lección solo tiene que cargar este script: crea la tarjeta debajo del vídeo.
 */

type EstadoPodcast =
  | { estado: "no_generado" | "error"; puedeGenerarse: boolean }
  | { estado: "generando" }
  | { estado: "disponible"; titulo: string; url: string; duracionSegundos: number | null }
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

let consulta: number | undefined;

function pintar(tarjeta: HTMLElement, datos: EstadoPodcast & { error?: string }): void {
  const cuerpo = tarjeta.querySelector<HTMLElement>(".lesson-podcast__body")!;
  window.clearTimeout(consulta);

  if (datos.estado === "sin_acceso" || (datos.estado === "no_generado" && !datos.puedeGenerarse)) {
    tarjeta.hidden = true; // sin sesión, sin matrícula o vídeo sin transcripción
    return;
  }
  tarjeta.hidden = false;
  tarjeta.dataset.estado = datos.estado;

  if (datos.estado === "disponible") {
    const nombre = document.createElement("p");
    nombre.className = "lesson-podcast__name";
    nombre.textContent = datos.titulo;
    const detalle = document.createElement("span");
    detalle.className = "lesson-podcast__duration";
    detalle.textContent = duracion(datos.duracionSegundos);
    nombre.append(" ", detalle);

    const audio = document.createElement("audio");
    audio.className = "lesson-podcast__audio";
    audio.controls = true;
    audio.preload = "none";
    audio.src = datos.url;
    // Vídeo y pódcast no suenan a la vez.
    const video = document.querySelector<HTMLVideoElement>("#lesson-video");
    audio.addEventListener("play", () => video?.pause());
    video?.addEventListener("play", () => audio.pause());

    let indice = 0;
    const velocidad = boton("Velocidad 1×", () => {
      indice = (indice + 1) % VELOCIDADES.length;
      audio.playbackRate = VELOCIDADES[indice];
      velocidad.textContent = `Velocidad ${String(VELOCIDADES[indice]).replace(".", ",")}×`;
    }, "lesson-podcast__speed");

    const controles = document.createElement("div");
    controles.className = "lesson-podcast__controls";
    controles.append(audio, velocidad);
    cuerpo.replaceChildren(nombre, controles);
    return;
  }

  if (datos.estado === "generando") {
    const progreso = document.createElement("p");
    progreso.className = "lesson-podcast__progress";
    const puntos = document.createElement("span");
    puntos.className = "lesson-podcast__spinner";
    puntos.setAttribute("aria-hidden", "true");
    progreso.append(puntos, "Creando el pódcast: escribiendo el guion y grabando las voces. Suele tardar menos de un minuto.");
    cuerpo.replaceChildren(progreso);
    consulta = window.setTimeout(() => void actualizar(tarjeta, "GET"), CADA_MS);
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
