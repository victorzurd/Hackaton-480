/**
 * Clips de repaso en el resultado de un test o del examen final.
 *
 * Busca el reel de cada concepto fallado y añade a su tarjeta un botón que abre
 * el clip en la ventana de reel-player.ts (el mismo reproductor que la biblioteca).
 * La página que lo use debe enlazar /reel-player.css.
 *
 * Las tarjetas son elementos `.assessment-review__item` con el concepto en su `h4`.
 */
import { abrirClip, mostrarErrorEnClip } from "./reel-player.js";
import { formatearDuracion, formatearMinuto, urlRepaso, type Reel } from "./repaso-datos.js";

export type OpcionesClipsResultado = {
  /** Donde están las tarjetas de los conceptos fallados. */
  tarjetas: HTMLElement;
  cursoId: string;
  token: string;
  /** Si se indica, se prefieren los reels de esta lección (test de un vídeo). */
  contenidoId?: string | null;
  /** Donde poner el enlace a la biblioteca de repaso. Por defecto, tras las tarjetas. */
  enlaceEn?: HTMLElement;
};

const MARCA = "data-reels-resultado";

/** Normaliza el concepto para compararlo: sin espacios de más ni mayúsculas. */
export function claveConcepto(texto: string | null | undefined): string {
  return (texto ?? "").replace(/\s+/g, " ").trim().toLocaleLowerCase("es");
}

/** El reel que corresponde a un concepto; si hay varios, el de la lección del test. */
export function reelDeConcepto(reels: Reel[], concepto: string, contenidoId?: string | null): Reel | undefined {
  const clave = claveConcepto(concepto);
  const candidatos = reels.filter((reel) => reel.clip && claveConcepto(reel.concepto) === clave);
  return candidatos.find((reel) => contenidoId && reel.leccion?.id === contenidoId) ?? candidatos[0];
}

async function marcarRepasado(reel: Reel, token: string): Promise<boolean> {
  try {
    const respuesta = await fetch(`/api/reels/${encodeURIComponent(reel.id)}/revisado`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ revisada: true }),
    });
    return respuesta.ok;
  } catch {
    return false;
  }
}

function botonDelClip(reel: Reel, token: string): HTMLElement {
  const clip = reel.clip!;
  const grupo = document.createElement("div");
  grupo.className = "reel-result";
  grupo.setAttribute(MARCA, "");

  const boton = document.createElement("button");
  boton.type = "button";
  boton.className = "reel-result__button";
  boton.innerHTML = '<span class="reel-result__icon" aria-hidden="true">▶</span>';
  const texto = document.createElement("span");
  texto.textContent = `Ver el clip · ${formatearMinuto(clip.inicio)}`;
  boton.append(texto);
  boton.setAttribute(
    "aria-label",
    `Ver el clip de repaso de «${reel.concepto}», desde el minuto ${formatearMinuto(clip.inicio)}`,
  );

  const estado = document.createElement("span");
  estado.className = "reel-result__done";
  estado.textContent = "✓ Repasado";
  estado.hidden = !reel.revisada;

  boton.addEventListener("click", () => {
    const detalle = [reel.leccion?.titulo, formatearDuracion(clip.duracion)].filter(Boolean).join(" · ");
    abrirClip({
      clip,
      titulo: reel.concepto,
      detalle,
      accion: reel.revisada
        ? undefined
        : {
            texto: "✓ Marcar como repasado",
            alPulsar: async () => {
              const correcto = await marcarRepasado(reel, token);
              if (!correcto) {
                mostrarErrorEnClip("No se pudo guardar el cambio. Inténtalo de nuevo.");
                return false;
              }
              reel.revisada = true;
              estado.hidden = false;
              return true;
            },
          },
    });
  });

  grupo.append(boton, estado);
  return grupo;
}

/**
 * Añade los clips a las tarjetas y el enlace a la biblioteca. Si la API falla,
 * el resultado del test se queda como está: los clips son un extra.
 */
export async function anadirClipsAlResultado(opciones: OpcionesClipsResultado): Promise<void> {
  const { tarjetas, cursoId, token, contenidoId } = opciones;
  const destinoEnlace = opciones.enlaceEn ?? tarjetas;
  // Si el resultado se pinta otra vez, no se duplican los botones.
  for (const anterior of [...tarjetas.querySelectorAll(`[${MARCA}]`), ...destinoEnlace.querySelectorAll(`[${MARCA}]`)]) {
    anterior.remove();
  }

  let reels: Reel[] = [];
  try {
    const respuesta = await fetch(`/api/reels?estado=todos&curso=${encodeURIComponent(cursoId)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!respuesta.ok) return;
    reels = ((await respuesta.json()) as { reels?: Reel[] }).reels ?? [];
  } catch {
    return;
  }

  for (const tarjeta of tarjetas.querySelectorAll<HTMLElement>(".assessment-review__item")) {
    const reel = reelDeConcepto(reels, tarjeta.querySelector("h4")?.textContent ?? "", contenidoId);
    if (reel) tarjeta.append(botonDelClip(reel, token));
  }

  const enlace = document.createElement("a");
  enlace.className = "reel-result__library";
  enlace.setAttribute(MARCA, "");
  enlace.href = urlRepaso(cursoId);
  enlace.innerHTML = '<span aria-hidden="true">↺</span> ';
  enlace.append("Ver toda tu biblioteca de repaso");
  destinoEnlace.append(enlace);
}
