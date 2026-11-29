import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  ajustarAlClip,
  contarReels,
  filtrarReels,
  formatearDuracion,
  formatearMinuto,
  leerFiltro,
  progresoDelClip,
  textoRepeticiones,
  urlItinerario,
  urlLeccion,
  urlRepaso,
  type Reel,
} from "../../web/repaso-datos";
import { claveConcepto, reelDeConcepto } from "../../web/reels-resultado";

function reel(id: string, revisada: boolean): Reel {
  return {
    id,
    concepto: `Concepto ${id}`,
    motivo: "Pregunta para repasar: «…»",
    recomendacion: "Explicación",
    vecesDetectado: 1,
    revisada,
    fechaCreacion: "2026-11-29T10:00:00.000Z",
    curso: { id: "1", titulo: "CS50P" },
    leccion: { id: "4", titulo: "Bucles", modulo: "Bucles", orden: 3 },
    clip: null,
  };
}

const reels = [reel("1", false), reel("2", true), reel("3", false)];

describe("filtros de la biblioteca", () => {
  test("leerFiltro acepta los tres estados y si no, muestra los pendientes", () => {
    assert.equal(leerFiltro("revisado"), "revisado");
    assert.equal(leerFiltro("todos"), "todos");
    assert.equal(leerFiltro(null), "pendiente");
    assert.equal(leerFiltro("<script>"), "pendiente");
  });

  test("filtrarReels separa pendientes y repasados", () => {
    assert.deepEqual(filtrarReels(reels, "pendiente").map((r) => r.id), ["1", "3"]);
    assert.deepEqual(filtrarReels(reels, "revisado").map((r) => r.id), ["2"]);
    assert.equal(filtrarReels(reels, "todos").length, 3);
  });

  test("contarReels cuenta cada estado", () => {
    assert.deepEqual(contarReels(reels), { pendiente: 2, revisado: 1, todos: 3 });
    assert.deepEqual(contarReels([]), { pendiente: 0, revisado: 0, todos: 0 });
  });
});

describe("textos", () => {
  test("formatearMinuto usa horas solo cuando hacen falta", () => {
    assert.equal(formatearMinuto(0), "0:00");
    assert.equal(formatearMinuto(245), "4:05");
    assert.equal(formatearMinuto(8613), "2:23:33");
    assert.equal(formatearMinuto(-3), "0:00");
  });

  test("formatearDuracion", () => {
    assert.equal(formatearDuracion(45), "45 s");
    assert.equal(formatearDuracion(60), "1 min");
    assert.equal(formatearDuracion(80), "1 min 20 s");
  });

  test("textoRepeticiones solo aparece si el fallo se ha repetido", () => {
    assert.equal(textoRepeticiones(1), null);
    assert.equal(textoRepeticiones(3), "Ha vuelto a aparecer 3 veces");
  });
});

describe("enlaces", () => {
  test("urlLeccion lleva al segundo del clip", () => {
    assert.equal(urlLeccion("1", "4", 2220.7), "/leccion.html?curso=1&contenido=4&t=2220");
    assert.equal(urlLeccion("1", "4"), "/leccion.html?curso=1&contenido=4");
    assert.equal(urlLeccion("1", "4", 0), "/leccion.html?curso=1&contenido=4");
  });

  test("urlItinerario y urlRepaso", () => {
    assert.equal(urlItinerario("7"), "/curso.html?id=7&vista=itinerary");
    assert.equal(urlRepaso("7"), "/repaso.html?curso=7");
    assert.equal(urlRepaso("7", "pendiente"), "/repaso.html?curso=7");
    assert.equal(urlRepaso("7", "todos"), "/repaso.html?curso=7&estado=todos");
  });
});

describe("reproducción del clip", () => {
  const clip = { inicio: 100, fin: 160 };

  test("progresoDelClip mide el avance dentro del tramo", () => {
    assert.deepEqual(progresoDelClip(100, clip), { transcurrido: 0, total: 60, porcentaje: 0, terminado: false });
    assert.deepEqual(progresoDelClip(130, clip), { transcurrido: 30, total: 60, porcentaje: 50, terminado: false });
    assert.deepEqual(progresoDelClip(160, clip), { transcurrido: 60, total: 60, porcentaje: 100, terminado: true });
    assert.equal(progresoDelClip(20, clip).transcurrido, 0);
  });

  test("ajustarAlClip devuelve el vídeo al tramo", () => {
    assert.equal(ajustarAlClip(50, clip), 100);
    assert.equal(ajustarAlClip(120, clip), 120);
    assert.equal(ajustarAlClip(900, clip), 160);
  });
});

describe("clips en el resultado de un test", () => {
  const conClip = (id: string, concepto: string, leccion: string): Reel => ({
    ...reel(id, false),
    concepto,
    leccion: { id: leccion, titulo: "Lección", modulo: null, orden: 1 },
    clip: { url: "v.mp4", inicio: 10, fin: 40, duracion: 30, inicioTexto: "00:10", urlFragmento: "v.mp4#t=10,40" },
  });

  test("claveConcepto ignora mayúsculas y espacios de más", () => {
    assert.equal(claveConcepto("  If  y ELIF "), "if y elif");
    assert.equal(claveConcepto(null), "");
  });

  test("reelDeConcepto prefiere el reel de la lección del test", () => {
    const reels = [conClip("1", "range", "2"), conClip("2", "range", "3"), { ...reel("3", false), concepto: "sin clip" }];
    assert.equal(reelDeConcepto(reels, "Range", "3")?.id, "2");
    assert.equal(reelDeConcepto(reels, "range")?.id, "1");
    assert.equal(reelDeConcepto(reels, "sin clip"), undefined);
    assert.equal(reelDeConcepto(reels, "otro"), undefined);
  });
});
