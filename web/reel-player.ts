/**
 * Reproductor de clips de repaso: una ventana que reproduce solo el tramo del vídeo
 * que explica el concepto (de `clip.inicio` a `clip.fin`) y se para al final.
 *
 * Se puede usar desde cualquier pantalla (biblioteca de repaso, resultado de un test):
 *
 *   import { abrirClip } from "./reel-player.js";
 *   abrirClip({ clip: reel.clip, titulo: reel.concepto, detalle: "Lección 3 · desde 12:34" });
 *
 * Necesita los estilos de reel-player.css.
 */
import { ajustarAlClip, formatearMinuto, progresoDelClip, type ClipReel } from "./repaso-datos.js";

export type AccionClip = {
  texto: string;
  /** Devuelve false si la acción falla y la ventana debe seguir abierta. */
  alPulsar: () => Promise<boolean> | boolean;
};

export type OpcionesClip = {
  clip: Pick<ClipReel, "url" | "inicio" | "fin">;
  titulo: string;
  detalle?: string;
  /** Botón principal opcional, por ejemplo «Marcar como repasado». */
  accion?: AccionClip;
  alCerrar?: () => void;
};

type Partes = {
  ventana: HTMLDialogElement;
  titulo: HTMLHeadingElement;
  detalle: HTMLParagraphElement;
  video: HTMLVideoElement;
  estado: HTMLParagraphElement;
  barra: HTMLDivElement;
  relleno: HTMLSpanElement;
  tiempo: HTMLSpanElement;
  repetir: HTMLButtonElement;
  accion: HTMLButtonElement;
  error: HTMLParagraphElement;
};

let partes: Partes | null = null;
let actual: OpcionesClip | null = null;
let origenDelFoco: HTMLElement | null = null;

function crear<K extends keyof HTMLElementTagNameMap>(etiqueta: K, clase: string): HTMLElementTagNameMap[K] {
  const elemento = document.createElement(etiqueta);
  elemento.className = clase;
  return elemento;
}

function montar(): Partes {
  const ventana = crear("dialog", "reel-player");
  ventana.setAttribute("aria-labelledby", "reel-player-title");

  const cabecera = crear("header", "reel-player__top");
  const textos = crear("div", "reel-player__heading");
  const kicker = crear("p", "section-kicker reel-player__kicker");
  kicker.textContent = "CLIP DE REPASO";
  const titulo = crear("h2", "reel-player__title");
  titulo.id = "reel-player-title";
  const detalle = crear("p", "reel-player__detail");
  textos.append(kicker, titulo, detalle);
  const cerrar = crear("button", "reel-player__close");
  cerrar.type = "button";
  cerrar.setAttribute("aria-label", "Cerrar el clip");
  cerrar.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18.3 5.7 12 12l6.3 6.3-1.4 1.4L10.6 13.4 4.3 19.7l-1.4-1.4L9.2 12 2.9 5.7l1.4-1.4 6.3 6.3 6.3-6.3z"/></svg>';
  cerrar.addEventListener("click", () => ventana.close());
  cabecera.append(textos, cerrar);

  const marco = crear("div", "reel-player__media");
  const video = crear("video", "reel-player__video");
  video.controls = true;
  video.playsInline = true;
  video.preload = "metadata";
  video.textContent = "Tu navegador no admite la reproducción de vídeo.";
  marco.append(video);

  const pie = crear("div", "reel-player__bottom");
  const progreso = crear("div", "reel-player__progress");
  const barra = crear("div", "reel-player__track");
  barra.setAttribute("role", "progressbar");
  barra.setAttribute("aria-label", "Avance del clip");
  barra.setAttribute("aria-valuemin", "0");
  barra.setAttribute("aria-valuemax", "100");
  const relleno = crear("span", "reel-player__fill");
  barra.append(relleno);
  const tiempo = crear("span", "reel-player__time");
  progreso.append(barra, tiempo);

  const estado = crear("p", "reel-player__state");
  estado.setAttribute("role", "status");
  estado.setAttribute("aria-live", "polite");

  const error = crear("p", "reel-player__error");
  error.setAttribute("role", "alert");
  error.hidden = true;

  const acciones = crear("div", "reel-player__actions");
  const repetir = crear("button", "button button--secondary reel-player__replay");
  repetir.type = "button";
  repetir.textContent = "↺ Repetir el clip";
  const accion = crear("button", "button button--primary reel-player__action");
  accion.type = "button";
  acciones.append(repetir, accion);

  pie.append(progreso, estado, error, acciones);
  ventana.append(cabecera, marco, pie);
  document.body.append(ventana);

  const p: Partes = { ventana, titulo, detalle, video, estado, barra, relleno, tiempo, repetir, accion, error };

  video.addEventListener("loadedmetadata", () => {
    if (!actual) return;
    // El fragmento #t=inicio,fin ya coloca el vídeo; esto cubre los navegadores que lo ignoran.
    if (video.currentTime < actual.clip.inicio || video.currentTime > actual.clip.fin) {
      video.currentTime = actual.clip.inicio;
    }
    actualizar(p);
  });
  video.addEventListener("timeupdate", () => {
    if (!actual) return;
    if (video.currentTime >= actual.clip.fin && !video.paused) {
      video.pause();
      video.currentTime = actual.clip.fin;
    }
    actualizar(p);
  });
  video.addEventListener("seeking", () => {
    if (!actual) return;
    const ajustado = ajustarAlClip(video.currentTime, actual.clip);
    if (Math.abs(ajustado - video.currentTime) > 0.25) video.currentTime = ajustado;
  });
  video.addEventListener("play", () => {
    if (!actual) return;
    // Volver a darle al play al final del clip empieza el clip otra vez.
    if (video.currentTime >= actual.clip.fin - 0.25) video.currentTime = actual.clip.inicio;
    p.estado.textContent = "";
  });
  video.addEventListener("pause", () => actualizar(p));
  video.addEventListener("error", () => {
    if (!actual) return;
    p.estado.textContent = "";
    p.error.hidden = false;
    p.error.textContent = "No se pudo reproducir el vídeo. Comprueba la conexión e inténtalo de nuevo.";
  });

  repetir.addEventListener("click", () => {
    if (!actual) return;
    video.currentTime = actual.clip.inicio;
    void video.play().catch(() => undefined);
  });

  accion.addEventListener("click", async () => {
    if (!actual?.accion) return;
    accion.disabled = true;
    accion.setAttribute("aria-busy", "true");
    p.error.hidden = true;
    try {
      const cerrarVentana = await actual.accion.alPulsar();
      if (cerrarVentana) ventana.close();
    } finally {
      accion.disabled = false;
      accion.removeAttribute("aria-busy");
    }
  });

  ventana.addEventListener("close", () => {
    video.pause();
    // Quitar la fuente corta la descarga del vídeo, que puede durar horas.
    video.removeAttribute("src");
    video.load();
    const alCerrar = actual?.alCerrar;
    actual = null;
    alCerrar?.();
    if (origenDelFoco?.isConnected) origenDelFoco.focus();
    origenDelFoco = null;
  });
  // Pulsar fuera de la ventana (en el fondo oscuro) también la cierra.
  ventana.addEventListener("click", (evento) => {
    if (evento.target === ventana) ventana.close();
  });

  return p;
}

function actualizar(p: Partes): void {
  if (!actual) return;
  const { transcurrido, total, porcentaje, terminado } = progresoDelClip(p.video.currentTime, actual.clip);
  p.relleno.style.width = `${porcentaje}%`;
  p.barra.setAttribute("aria-valuenow", String(porcentaje));
  p.barra.setAttribute("aria-valuetext", `${formatearMinuto(transcurrido)} de ${formatearMinuto(total)}`);
  p.tiempo.textContent = `${formatearMinuto(transcurrido)} / ${formatearMinuto(total)}`;
  if (terminado) p.estado.textContent = "Fin del clip. Puedes repetirlo o abrir la lección completa.";
}

/** Muestra el error dentro de la ventana, por ejemplo si falla la acción principal. */
export function mostrarErrorEnClip(mensaje: string): void {
  if (!partes) return;
  partes.error.hidden = false;
  partes.error.textContent = mensaje;
}

export function abrirClip(opciones: OpcionesClip): void {
  partes ??= montar();
  const p = partes;
  if (p.ventana.open) p.ventana.close();

  origenDelFoco = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  actual = opciones;
  p.titulo.textContent = opciones.titulo;
  p.detalle.textContent = opciones.detalle ?? "";
  p.detalle.hidden = !opciones.detalle;
  p.estado.textContent = "";
  p.error.hidden = true;
  p.accion.hidden = !opciones.accion;
  p.accion.textContent = opciones.accion?.texto ?? "";
  p.relleno.style.width = "0%";
  p.tiempo.textContent = `0:00 / ${formatearMinuto(opciones.clip.fin - opciones.clip.inicio)}`;

  // El fragmento de medios hace que el navegador cargue y empiece en el tramo.
  p.video.src = `${opciones.clip.url}#t=${opciones.clip.inicio},${opciones.clip.fin}`;
  p.ventana.showModal();
  void p.video.play().catch(() => {
    // Algunos navegadores piden un gesto antes de reproducir con sonido: basta con pulsar play.
    p.estado.textContent = "Pulsa play para ver el clip.";
  });
}
