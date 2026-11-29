import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { aSegundos, buscarCitas, elegirVideo, minutosParaLeer, type VideoCurso } from "../../web/citas-video";

describe("buscarCitas", () => {
  test("encuentra «minuto MM:SS» y «H:MM:SS»", () => {
    assert.deepEqual(buscarCitas("Mira el minuto 37:00 y luego el minuto 1:05:30."), [
      { texto: "minuto 37:00", inicio: 8, segundos: 2220 },
      { texto: "minuto 1:05:30", inicio: 32, segundos: 3930 },
    ]);
  });

  test("con el título del vídeo", () => {
    const [cita] = buscarCitas("Repasa el minuto 12:00 del vídeo «Condicionales», ahí se explica.");
    assert.equal(cita.texto, "minuto 12:00 del vídeo «Condicionales»");
    assert.equal(cita.video, "Condicionales");
    assert.equal(cita.segundos, 720);
  });

  test("«28:00 del vídeo» también cuenta", () => {
    assert.equal(buscarCitas("se explica en el 28:00 del vídeo")[0].segundos, 1680);
  });

  test("una hora o un número sueltos no son citas", () => {
    assert.deepEqual(buscarCitas("Quedamos a las 10:30. El resultado es 3:2."), []);
  });
});

describe("elegirVideo", () => {
  const videos: VideoCurso[] = [
    { contenidoId: "31", titulo: "Lecture 1", modulo: "Condicionales", actual: false },
    { contenidoId: "33", titulo: "Bucles", modulo: "Bucles", actual: true },
  ];

  test("por título del vídeo o de su módulo, sin importar tildes ni mayúsculas", () => {
    assert.equal(elegirVideo(videos, "lecture 1")?.contenidoId, "31");
    assert.equal(elegirVideo(videos, "CONDICIONALES")?.contenidoId, "31");
  });

  test("sin título (o uno desconocido): el del módulo actual", () => {
    assert.equal(elegirVideo(videos)?.contenidoId, "33");
    assert.equal(elegirVideo(videos, "Otro")?.contenidoId, "33");
    assert.equal(elegirVideo([]), undefined);
  });
});

describe("minutosParaLeer", () => {
  test("lee los minutos como se dicen", () => {
    assert.equal(minutosParaLeer("en el minuto 37:00"), "en el minuto 37");
    assert.equal(minutosParaLeer("minuto 37:30"), "minuto 37 y 30 segundos");
    assert.equal(minutosParaLeer("minuto 1:05:30"), "minuto 1 hora, 5 minutos y 30 segundos");
  });

  test("aSegundos", () => {
    assert.equal(aSegundos("0:45"), 45);
    assert.equal(aSegundos("1:41:02"), 6062);
  });
});
