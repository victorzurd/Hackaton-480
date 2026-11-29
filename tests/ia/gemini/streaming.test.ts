import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, mock, test } from "node:test";
import { consultarIAEnStreaming, ultimoFinDeFrase, type ConsultaIA } from "../../../src/ia/gemini";
import { llamarGeminiEnStreaming } from "../../../src/ia/gemini/cliente";

const CLAVE = "clave-de-prueba";
const alumna = { nombre: "Ana", apellidos: "García López" };

/** Respuesta SSE de Gemini: cada trozo de texto en un evento, partido en lecturas arbitrarias. */
export function sseGemini(trozos: string[], { lectura = 7, extra = {} as object } = {}) {
  const eventos = trozos
    .map((texto) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: texto }] } }], ...extra })}\r\n\r\n`)
    .join("");
  const bytes = new TextEncoder().encode(eventos);
  return new ReadableStream<Uint8Array>({
    start(control) {
      for (let i = 0; i < bytes.length; i += lectura) control.enqueue(bytes.slice(i, i + lectura));
      control.close();
    },
  });
}

function geminiFalso(trozos: string[], opcionesSse = {}) {
  const urls: string[] = [];
  const enviados: Array<Record<string, any>> = [];
  const fetchFalso = (async (url: string | URL | Request, init?: RequestInit) => {
    urls.push(String(url));
    enviados.push(JSON.parse(String(init?.body)));
    return new Response(sseGemini(trozos, opcionesSse), { headers: { "Content-Type": "text/event-stream" } });
  }) as typeof fetch;
  return { opciones: { fetch: fetchFalso, clave: CLAVE }, urls, enviados };
}

const consulta = (cambios: Partial<ConsultaIA> = {}): ConsultaIA => ({
  instrucciones: "Eres un tutor de Python.",
  mensajes: [{ rol: "usuario", texto: "Soy Ana, ¿qué es una tupla?" }],
  alumno: alumna,
  ...cambios,
});

let errorConsola: ReturnType<typeof mock.method>;
beforeEach(() => {
  errorConsola = mock.method(console, "error", () => {});
});
afterEach(() => errorConsola.mock.restore());

describe("llamarGeminiEnStreaming", () => {
  test("pide SSE y entrega cada trozo, aunque lleguen partidos", async () => {
    const { opciones, urls } = geminiFalso(["Una tupla ", "es inmutable. ", "Se escribe con paréntesis."], { lectura: 5 });
    const trozos: string[] = [];
    const resultado = await llamarGeminiEnStreaming(
      { instrucciones: "x", mensajes: [{ rol: "usuario", texto: "hola" }] },
      opciones,
      (t) => trozos.push(t),
    );
    assert.match(urls[0], /:streamGenerateContent\?alt=sse$/);
    assert.deepEqual(trozos, ["Una tupla ", "es inmutable. ", "Se escribe con paréntesis."]);
    assert.deepEqual(resultado, { ok: true, texto: "Una tupla es inmutable. Se escribe con paréntesis." });
  });

  test("respuesta bloqueada o vacía", async () => {
    const bloqueada = geminiFalso(["Algo"], { extra: { promptFeedback: { blockReason: "SAFETY" } } });
    const pedir = { instrucciones: "x", mensajes: [{ rol: "usuario" as const, texto: "hola" }] };
    assert.deepEqual(await llamarGeminiEnStreaming(pedir, bloqueada.opciones, () => {}), {
      ok: false,
      motivo: "respuesta_bloqueada",
    });
    assert.deepEqual(await llamarGeminiEnStreaming(pedir, geminiFalso([]).opciones, () => {}), {
      ok: false,
      motivo: "respuesta_vacia",
    });
  });
});

describe("ultimoFinDeFrase", () => {
  test("corta tras la puntuación seguida de espacio, nunca dentro de un email o número", () => {
    assert.equal(ultimoFinDeFrase("Hola. Qué tal"), 6);
    assert.equal(ultimoFinDeFrase("¿Sí? Vale! Fin"), 11);
    assert.equal(ultimoFinDeFrase("escribe a ana.garcia@gmail.com"), 0);
    assert.equal(ultimoFinDeFrase("vale 3.14 y"), 0);
    assert.equal(ultimoFinDeFrase("Sin final"), 0);
  });
});

describe("consultarIAEnStreaming", () => {
  test("entrega frases completas y filtradas, y la respuesta completa al final", async () => {
    const { opciones, enviados } = geminiFalso(["Hola Ana", ". Una tupla es inmu", "table. Pruébalo"]);
    const frases: string[] = [];
    const resultado = await consultarIAEnStreaming(consulta(), opciones, (f) => frases.push(f));

    assert.deepEqual(frases, ["Hola [NOMBRE]. ", "Una tupla es inmutable. ", "Pruébalo"]);
    assert.deepEqual(resultado, { ok: true, texto: "Hola [NOMBRE]. Una tupla es inmutable. Pruébalo" });
    assert.ok(!JSON.stringify(enviados[0]).includes("Ana"), "la ida también se filtra");
  });

  test("un email repartido entre trozos no se escapa sin filtrar", async () => {
    const { opciones } = geminiFalso(["Escribe a ana.gar", "cia@gmail", ".com si quieres. Adiós."]);
    const frases: string[] = [];
    await consultarIAEnStreaming(consulta(), opciones, (f) => frases.push(f));
    assert.deepEqual(frases, ["Escribe a [EMAIL] si quieres. ", "Adiós."]);
  });

  test("si Gemini falla no entrega nada y devuelve el motivo", async () => {
    const frases: string[] = [];
    const resultado = await consultarIAEnStreaming(consulta(), { clave: "" }, (f) => frases.push(f));
    assert.deepEqual(resultado, { ok: false, motivo: "sin_clave" });
    assert.equal(frases.length, 0);
  });
});
