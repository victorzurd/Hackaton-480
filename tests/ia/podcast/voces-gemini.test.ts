import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, mock, test } from "node:test";
import type { BaseDatos } from "../../../src/ia/rag/bd";
import { generarPodcast, type LineaGuion } from "../../../src/ia/podcast";
import { comoWav, enBloques, grabarConGemini, leerPcm } from "../../../src/ia/podcast/voces-gemini";

const linea = (quien: "Lucía" | "Mario", texto: string): LineaGuion => ({ quien, texto });
const lineas = (n: number) => Array.from({ length: n }, (_, i) => linea(i % 2 ? "Mario" : "Lucía", `Intervención ${i + 1}.`));

// Un segundo de audio a 24 kHz en el formato que devuelve Gemini.
const wavDePrueba = (segundos = 1, frecuencia = 24_000) =>
  comoWav({ muestras: Buffer.alloc(Math.round(segundos * frecuencia) * 2, 1), frecuencia });

function ttsFalso({ fallaEn = -1, estado = 200 } = {}) {
  const peticiones: Array<{ url: string; cuerpo: any }> = [];
  const fetchFalso = (async (url: string | URL | Request, init?: RequestInit) => {
    const cuerpo = JSON.parse(String(init?.body));
    peticiones.push({ url: String(url), cuerpo });
    if (String(url).includes("tts")) {
      if (peticiones.length - 1 === fallaEn) return new Response("{}", { status: estado });
      const data = wavDePrueba().toString("base64");
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/wav", data } }] } }] }));
    }
    // El guionista: un guion corto pero válido.
    const guion = { titulo: "Bucles", lineas: lineas(10) };
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(guion) }] } }] }));
  }) as typeof fetch;
  return { fetchFalso, peticiones };
}

let errorConsola: ReturnType<typeof mock.method>;
beforeEach(() => {
  errorConsola = mock.method(console, "error", () => {});
});
afterEach(() => {
  errorConsola.mock.restore();
  delete process.env.PODCAST_VOCES;
});

describe("voces de Gemini", () => {
  test("enBloques agrupa sin pasar del máximo y sin perder intervenciones", () => {
    const guion = [linea("Lucía", "a".repeat(600)), linea("Mario", "b".repeat(600)), linea("Lucía", "c".repeat(600)), linea("Mario", "d")];
    const bloques = enBloques(guion, 1_300);
    assert.deepEqual(bloques.map((b) => b.length), [2, 2]);
    assert.deepEqual(bloques.flat(), guion);
  });

  test("leerPcm entiende WAV y PCM crudo, y rechaza lo demás", () => {
    assert.equal(leerPcm(wavDePrueba(0.5), "audio/wav")?.muestras.length, 24_000);
    assert.equal(leerPcm(Buffer.alloc(10), "audio/L16;codec=pcm;rate=16000")?.frecuencia, 16_000);
    assert.equal(leerPcm(Buffer.from("hola"), "audio/mpeg"), undefined);
  });

  test("graba cada bloque con su presentador y une el audio", async () => {
    const { fetchFalso, peticiones } = ttsFalso();
    const guion = Array.from({ length: 6 }, (_, i) => linea(i % 2 ? "Mario" : "Lucía", "x".repeat(3_000)));
    const resultado = await grabarConGemini(guion, { fetch: fetchFalso, clave: "clave-de-prueba" });
    assert.ok(resultado.ok);
    assert.equal(peticiones.length, 3); // 6 × 3.000 caracteres → 3 bloques de 8.000 como máximo
    const partes = peticiones[0].cuerpo.contents[0].parts;
    assert.deepEqual(partes.map((p: any) => p.speechMetadata.speaker), ["Lucía", "Mario"]);
    const voces = peticiones[0].cuerpo.generationConfig.speechConfig.multiSpeakerVoiceConfig.speakerVoiceConfigs;
    assert.deepEqual(voces.map((v: any) => [v.speaker, v.voiceConfig.prebuiltVoiceConfig.voiceName]), [["Lucía", "Leda"], ["Mario", "Puck"]]);
    assert.ok(Math.abs(resultado.segundos - 3.7) < 0.01); // 3 × 1 s + 2 pausas de 0,35 s
    assert.equal(leerPcm(resultado.wav, "audio/wav")?.frecuencia, 24_000);
  });

  test("si un bloque falla, falla todo (y se reintenta solo lo que tiene sentido)", async () => {
    const { fetchFalso, peticiones } = ttsFalso({ fallaEn: 0, estado: 400 });
    const resultado = await grabarConGemini(lineas(4), { fetch: fetchFalso, clave: "clave-de-prueba" });
    assert.deepEqual(resultado, { ok: false, motivo: "error_gemini" });
    assert.equal(peticiones.length, 1); // un 400 no se reintenta
  });

  test("un guion normal es una sola petición", async () => {
    const { fetchFalso, peticiones } = ttsFalso();
    assert.ok((await grabarConGemini(lineas(60), { fetch: fetchFalso, clave: "clave-de-prueba" })).ok);
    assert.equal(peticiones.length, 1);
  });

  test("sin cuota en un modelo, prueba el siguiente; con otro error, no", async () => {
    const sinCuota = ttsFalso({ fallaEn: 0, estado: 429 });
    assert.ok((await grabarConGemini(lineas(4), { fetch: sinCuota.fetchFalso, clave: "clave-de-prueba" })).ok);
    const modelos = sinCuota.peticiones.map((p) => p.url.split("/models/")[1].split(":")[0]);
    assert.deepEqual(modelos, ["gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts"]);

    const roto = ttsFalso({ fallaEn: 0, estado: 400 });
    assert.equal((await grabarConGemini(lineas(4), { fetch: roto.fetchFalso, clave: "clave-de-prueba" })).ok, false);
    assert.equal(roto.peticiones.length, 1);
  });

  test("sin clave no llama a nadie", async () => {
    const { fetchFalso, peticiones } = ttsFalso();
    assert.deepEqual(await grabarConGemini(lineas(4), { fetch: fetchFalso, clave: "replace-with-key" }), { ok: false, motivo: "sin_clave" });
    assert.equal(peticiones.length, 0);
  });
});

describe("generarPodcast con las voces de Gemini", () => {
  let carpeta: string;
  beforeEach(async () => {
    carpeta = await mkdtemp(join(tmpdir(), "podcast-gemini-"));
  });
  afterEach(async () => {
    await rm(carpeta, { recursive: true, force: true });
  });

  const bd: BaseDatos = {
    query: async (texto) =>
      texto.includes("FROM academy.contenidos c")
        ? { rows: [{ titulo: "Bucles", modulo: "Bucles", curso: "CS50P", texto: "Un bucle repite código." }] }
        : { rows: [] },
  };

  function vozFalsa() {
    const rutas: string[] = [];
    const fetchVoz = (async (url: string | URL | Request) => {
      rutas.push(new URL(String(url)).pathname);
      return new Response(new Uint8Array([0xff, 0xf3]), { headers: { "X-Duracion": "300" } });
    }) as typeof fetch;
    return { fetchVoz, rutas };
  }

  test("usa Gemini y el servicio de voz solo lo pasa a MP3", async () => {
    const { fetchVoz, rutas } = vozFalsa();
    const resultado = await generarPodcast(bd, { podcastId: "5", contenidoId: "3" }, {
      opcionesIA: { fetch: ttsFalso().fetchFalso, clave: "clave-de-prueba" },
      vozUrl: "http://voz:5000",
      fetchVoz,
      carpeta,
    });
    assert.deepEqual(resultado, { ok: true });
    assert.deepEqual(rutas, ["/mp3"]);
    assert.deepEqual([...(await readFile(join(carpeta, "5.mp3")))], [0xff, 0xf3]);
  });

  test("si las voces de Gemini fallan, lo lee Piper", async () => {
    const { fetchVoz, rutas } = vozFalsa();
    const resultado = await generarPodcast(bd, { podcastId: "5", contenidoId: "3" }, {
      opcionesIA: { fetch: ttsFalso({ fallaEn: 1, estado: 403 }).fetchFalso, clave: "clave-de-prueba" },
      vozUrl: "http://voz:5000",
      fetchVoz,
      carpeta,
    });
    assert.deepEqual(resultado, { ok: true });
    assert.deepEqual(rutas, ["/podcast"]);
  });

  test("PODCAST_VOCES=piper no usa Gemini para las voces", async () => {
    process.env.PODCAST_VOCES = "piper";
    const { fetchVoz, rutas } = vozFalsa();
    const { fetchFalso, peticiones } = ttsFalso();
    await generarPodcast(bd, { podcastId: "5", contenidoId: "3" }, { opcionesIA: { fetch: fetchFalso, clave: "clave-de-prueba" }, fetchVoz, carpeta });
    assert.equal(peticiones.filter((p) => p.url.includes("tts")).length, 0);
    assert.deepEqual(rutas, ["/podcast"]);
  });
});
