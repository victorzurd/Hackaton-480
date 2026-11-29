/**
 * Mascota del Tutor IA (la del mockup): una tarjeta blanca inclinada cuya cara es el
 * «8» tumbado (los ojos) y una raya (la boca).
 *
 * Estados: reposo (parpadea), escuchando, pensando y hablando. Estilos en /mascota.css.
 */

export type EstadoMascota = "reposo" | "escuchando" | "pensando" | "hablando";

const SVG = "http://www.w3.org/2000/svg";

function nodo(tipo: string, atributos: Record<string, string>): SVGElement {
  const elemento = document.createElementNS(SVG, tipo);
  for (const [nombre, valor] of Object.entries(atributos)) elemento.setAttribute(nombre, valor);
  return elemento;
}

export function crearMascota(clase = ""): SVGSVGElement {
  const svg = nodo("svg", {
    viewBox: "0 0 64 64",
    class: `mascota mascota--reposo ${clase}`.trim(),
    "aria-hidden": "true",
    focusable: "false",
  }) as SVGSVGElement;

  const cuerpo = nodo("g", { class: "mascota__cuerpo" });
  cuerpo.append(nodo("rect", { class: "mascota__tarjeta", x: "8", y: "8", width: "48", height: "48", rx: "11" }));

  const ojos = nodo("g", { class: "mascota__ojos" });
  ojos.append(
    nodo("circle", { class: "mascota__ojo", cx: "25", cy: "28", r: "6.5" }),
    nodo("circle", { class: "mascota__ojo", cx: "39", cy: "28", r: "6.5" }),
  );
  const boca = nodo("rect", { class: "mascota__boca", x: "25", y: "41", width: "14", height: "4.5", rx: "2.25" });

  cuerpo.append(ojos, boca);
  svg.append(cuerpo);
  return svg;
}

export function cambiarEstado(mascota: Element | null, estado: EstadoMascota): void {
  if (!mascota) return;
  for (const posible of ["reposo", "escuchando", "pensando", "hablando"]) {
    mascota.classList.toggle(`mascota--${posible}`, posible === estado);
  }
}
