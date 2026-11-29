import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, mock, test } from "node:test";
import type { BaseDatos } from "../../../src/ia/rag/bd";
import {
  MAX_CARACTERES_LINEA,
  MIN_LINEAS,
  escribirGuion,
  generarPodcast,
  guionComoTexto,
  validarGuion,
} from "../../../src/ia/podcast";

type Llamada = { texto: string; valores?: unknown[] };

const lineas = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ quien: i % 2 ? "Mario" : "Lucía", texto: `Intervención ${i + 1}.` }));

function bdFalsa({ transcripcion = "Hoy vemos bucles. Un bucle while repite código." as string | null, falla = false } = {}) {
  const llamadas: Llamada[] = [];
  const db: BaseDatos = {
    query: async (texto, valores) => {
      llamadas.push({ texto, valores });
      if (falla) throw new Error("bd");
      if (texto.includes("FROM academy.contenidos c")) {
        return { rows: [{ titulo: "Bucles", modulo: "Bucles", curso: "CS50P", texto: transcripcion }] };
      }
      return { rows: [] };
    },
  };
  return { db, llamadas };
}

function geminiFalso(guion: unknown) {
  const enviados: Array<Record<string, any>> = [];
  const fetchFalso = (async (_url: string | URL | Request, init?: RequestInit) => {
    enviados.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(guion) }] } }] }));
  }) as typeof fetch;
  return { opciones: { fetch: fetchFalso, clave: "clave-de-prueba" }, enviados };
}

function vozFalsa({ falla = false } = {}) {
  const recibidos: Array<Record<string, any>> = [];
  const fetchVoz = (async (_url: string | URL | Request, init?: RequestInit) => {
    recibidos.push(JSON.parse(String(init?.body)));
    if (falla) return new Response("{}", { status: 500 });
    return new Response(new Uint8Array([0xff, 0xf3, 1, 2]), { headers: { "Content-Type": "audio/mpeg", "X-Duracion": "512" } });
  }) as typeof fetch;
  return { fetchVoz, recibidos };
}

let errorConsola: ReturnType<typeof mock.method>;
let carpeta: string;
beforeEach(async () => {
  errorConsola = mock.method(console, "error", () => {});
  carpeta = await mkdtemp(join(tmpdir(), "podcast-"));
});
afterEach(async () => {
  errorConsola.mock.restore();
  await rm(carpeta, { recursive: true, force: true });
});

describe("validarGuion", () => {
  test("acepta un guion bueno y descarta presentadores desconocidos", () => {
    const guion = validarGuion({ titulo: " Bucles sin miedo ", lineas: [...lineas(MIN_LINEAS), { quien: "Pepe", texto: "x" }] });
    assert.equal(guion?.titulo, "Bucles sin miedo");
    assert.equal(guion?.lineas.length, MIN_LINEAS);
  });

  test("parte las intervenciones demasiado largas", () => {
    const larga = "Esta frase explica algo importante. ".repeat(60);
    const guion = validarGuion({ titulo: "T", lineas: [...lineas(MIN_LINEAS), { quien: "Mario", texto: larga }] });
    assert.ok(guion!.lineas.length > MIN_LINEAS + 1);
    assert.ok(guion!.lineas.every((l) => l.texto.length <= MAX_CARACTERES_LINEA));
  });

  test("rechaza lo que no es un guion o es demasiado corto", () => {
    assert.equal(validarGuion(null), undefined);
    assert.equal(validarGuion({ titulo: "T", lineas: lineas(MIN_LINEAS - 1) }), undefined);
    assert.equal(validarGuion({ lineas: lineas(20) }), undefined);
  });

  test("guionComoTexto", () => {
    assert.equal(guionComoTexto({ titulo: "T", lineas: lineas(2) as any }), "Lucía: Intervención 1.\nMario: Intervención 2.");
  });
});

describe("escribirGuion", () => {
  test("manda la transcripción como contexto y pide JSON", async () => {
    const { db, llamadas } = bdFalsa();
    const { opciones, enviados } = geminiFalso({ titulo: "Bucles", lineas: lineas(12) });
    const resultado = await escribirGuion(db, "3", opciones);
    assert.ok(resultado.ok);
    assert.equal(resultado.guion.lineas.length, 12);
    assert.deepEqual(llamadas[0].valores, ["3"]);
    assert.match(enviados[0].systemInstruction.parts[0].text, /Un bucle while repite código/);
    assert.equal(enviados[0].generationConfig.responseMimeType, "application/json");
  });

  test("sin transcripción no llama a Gemini", async () => {
    const { opciones, enviados } = geminiFalso({});
    assert.deepEqual(await escribirGuion(bdFalsa({ transcripcion: null }).db, "3", opciones), {
      ok: false,
      motivo: "sin_transcripcion",
    });
    assert.equal(enviados.length, 0);
  });

  test("un guion no válido es un error", async () => {
    const resultado = await escribirGuion(bdFalsa().db, "3", geminiFalso({ titulo: "T", lineas: [] }).opciones);
    assert.deepEqual(resultado, { ok: false, motivo: "guion_no_valido" });
  });
});

describe("generarPodcast", () => {
  test("lee el guion con las dos voces, guarda el MP3 y lo marca disponible", async () => {
    const { db, llamadas } = bdFalsa();
    const { fetchVoz, recibidos } = vozFalsa();
    const resultado = await generarPodcast(db, { podcastId: "9", contenidoId: "3" }, {
      opcionesIA: geminiFalso({ titulo: "Bucles", lineas: lineas(10) }).opciones,
      vozUrl: "http://voz:5000",
      fetchVoz,
      carpeta,
    });
    assert.deepEqual(resultado, { ok: true });
    assert.deepEqual(recibidos[0].lineas.slice(0, 2), [
      { voz: 1, texto: "Intervención 1." }, // Lucía: voz de mujer
      { voz: 0, texto: "Intervención 2." }, // Mario: voz de hombre
    ]);
    assert.deepEqual([...(await readFile(join(carpeta, "9.mp3")))], [0xff, 0xf3, 1, 2]);
    const guardado = llamadas.find(({ texto }) => texto.includes("estado = 'disponible'"));
    assert.deepEqual(guardado?.valores?.slice(0, 1), ["9"]);
    assert.equal(guardado?.valores?.[3], "/podcasts/9.mp3");
    assert.equal(guardado?.valores?.[4], 512);
  });

  test("si la voz falla queda en error y no guarda archivo", async () => {
    const { db, llamadas } = bdFalsa();
    const resultado = await generarPodcast(db, { podcastId: "9", contenidoId: "3" }, {
      opcionesIA: geminiFalso({ titulo: "Bucles", lineas: lineas(10) }).opciones,
      fetchVoz: vozFalsa({ falla: true }).fetchVoz,
      carpeta,
    });
    assert.deepEqual(resultado, { ok: false, motivo: "voz_no_disponible" });
    assert.ok(llamadas.some(({ texto }) => texto.includes("estado = 'error'")));
    await assert.rejects(readFile(join(carpeta, "9.mp3")));
  });
});
