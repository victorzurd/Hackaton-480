import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  formatTranscriptTimestamp,
  getActiveTranscriptIndex,
  type TranscriptFragment,
} from "../../web/transcript";

const fragments: TranscriptFragment[] = [
  { tiempoInicio: 10, tiempoFin: 30, texto: "Fragmento amplio." },
  { tiempoInicio: 15, tiempoFin: 20, texto: "Fragmento solapado." },
  { tiempoInicio: 30, tiempoFin: 35, texto: "Fragmento siguiente." },
];

describe("sincronización de fragmentos de transcripción", () => {
  test("selecciona el inicio más reciente cuando hay intervalos solapados", () => {
    assert.equal(getActiveTranscriptIndex(fragments, 17), 1);
  });

  test("no selecciona ningún fragmento fuera de sus límites", () => {
    assert.equal(getActiveTranscriptIndex(fragments, 9), null);
    assert.equal(getActiveTranscriptIndex(fragments, 20), 0);
    assert.equal(getActiveTranscriptIndex(fragments, 35), null);
  });

  test("prioriza el primer fragmento en el orden estable si comparten inicio", () => {
    const sameStart = [
      { tiempoInicio: 10, tiempoFin: 25, texto: "Primero." },
      { tiempoInicio: 10, tiempoFin: 20, texto: "Segundo." },
    ];
    assert.equal(getActiveTranscriptIndex(sameStart, 12), 0);
  });

  test("formatea timestamps en minutos y segundos", () => {
    assert.equal(formatTranscriptTimestamp(84), "01:24");
  });
});
