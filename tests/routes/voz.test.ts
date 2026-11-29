import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import { afterEach, beforeEach, describe, mock, test } from "node:test";
import express from "express";
import type { Pool } from "pg";
import { MAX_CARACTERES_VOZ, createVozRouter } from "../../src/routes/voz";
import { createToken } from "../../src/security/token";

const JWT_SECRET = "voz-route-tests-use-a-secret-with-32-bytes";
const token = createToken("7", JWT_SECRET);

const db = {
  query: async () => ({ rows: [{ ok: 1 }], rowCount: 1 }),
} as unknown as Pool;

type Llamada = { url: string; init?: RequestInit };

// Simula el contenedor de voz.
function vozFalsa({ caida = false } = {}) {
  const llamadas: Llamada[] = [];
  const fetchVoz = (async (url: string | URL | Request, init?: RequestInit) => {
    llamadas.push({ url: String(url), init });
    if (caida) throw new TypeError("fetch failed");
    if (String(url).endsWith("/salud")) return new Response('{"estado":"ok"}');
    if (String(url).endsWith("/hablar")) return new Response(new Uint8Array([82, 73, 70, 70]), { headers: { "Content-Type": "audio/wav" } });
    return new Response(JSON.stringify({ texto: "¿Qué es un bucle?" }));
  }) as typeof fetch;
  return { fetchVoz, llamadas };
}

let servidor: Server;
let url: string;
let errorConsola: ReturnType<typeof mock.method>;

async function arrancar(fetchVoz: typeof fetch) {
  const app = express();
  app.use(express.json());
  app.use("/api/tutor/voz", createVozRouter({ db, jwtSecret: JWT_SECRET, vozUrl: "http://voz:5000", fetchVoz }));
  servidor = createServer(app).listen(0, "127.0.0.1");
  await once(servidor, "listening");
  const direccion = servidor.address();
  assert.ok(direccion && typeof direccion !== "string");
  url = `http://127.0.0.1:${direccion.port}/api/tutor/voz`;
}

const autorizacion = { Authorization: `Bearer ${token}` };

beforeEach(() => {
  errorConsola = mock.method(console, "error", () => {});
});
afterEach(async () => {
  errorConsola.mock.restore();
  await new Promise((resolver) => servidor.close(resolver));
});

describe("voz del tutor", () => {
  test("dice si el servicio está disponible", async () => {
    await arrancar(vozFalsa().fetchVoz);
    assert.deepEqual(await (await fetch(url, { headers: autorizacion })).json(), { disponible: true });
    await new Promise((resolver) => servidor.close(resolver));
    await arrancar(vozFalsa({ caida: true }).fetchVoz);
    assert.deepEqual(await (await fetch(url, { headers: autorizacion })).json(), { disponible: false });
  });

  test("hablar devuelve el audio del servicio", async () => {
    const { fetchVoz, llamadas } = vozFalsa();
    await arrancar(fetchVoz);
    const respuesta = await fetch(`${url}/hablar`, {
      method: "POST",
      headers: { ...autorizacion, "Content-Type": "application/json" },
      body: JSON.stringify({ texto: "  Un bucle repite código.  " }),
    });
    assert.equal(respuesta.status, 200);
    assert.equal(respuesta.headers.get("content-type"), "audio/wav");
    assert.equal((await respuesta.arrayBuffer()).byteLength, 4);
    assert.equal(llamadas[0].url, "http://voz:5000/hablar");
    assert.deepEqual(JSON.parse(String(llamadas[0].init?.body)), { texto: "Un bucle repite código." });
  });

  test("escuchar devuelve la transcripción", async () => {
    const { fetchVoz, llamadas } = vozFalsa();
    await arrancar(fetchVoz);
    const respuesta = await fetch(`${url}/escuchar`, {
      method: "POST",
      headers: { ...autorizacion, "Content-Type": "audio/webm" },
      body: new Uint8Array([1, 2, 3]),
    });
    assert.deepEqual(await respuesta.json(), { texto: "¿Qué es un bucle?" });
    assert.equal(llamadas[0].url, "http://voz:5000/escuchar");
  });

  for (const [caso, cuerpo] of [
    ["vacío", { texto: " " }],
    ["demasiado largo", { texto: "a".repeat(MAX_CARACTERES_VOZ + 1) }],
    ["sin texto", {}],
  ] as const) {
    test(`hablar rechaza un texto ${caso}`, async () => {
      const { fetchVoz, llamadas } = vozFalsa();
      await arrancar(fetchVoz);
      const respuesta = await fetch(`${url}/hablar`, {
        method: "POST",
        headers: { ...autorizacion, "Content-Type": "application/json" },
        body: JSON.stringify(cuerpo),
      });
      assert.equal(respuesta.status, 400);
      assert.equal(llamadas.length, 0);
    });
  }

  test("escuchar sin audio: 400", async () => {
    await arrancar(vozFalsa().fetchVoz);
    const respuesta = await fetch(`${url}/escuchar`, { method: "POST", headers: autorizacion });
    assert.equal(respuesta.status, 400);
  });

  test("si el servicio está caído: 503, sin datos en el log", async () => {
    await arrancar(vozFalsa({ caida: true }).fetchVoz);
    const respuesta = await fetch(`${url}/hablar`, {
      method: "POST",
      headers: { ...autorizacion, "Content-Type": "application/json" },
      body: JSON.stringify({ texto: "Mi correo es ana@gmail.com" }),
    });
    assert.equal(respuesta.status, 503);
    assert.ok(!JSON.stringify(errorConsola.mock.calls).includes("ana@gmail.com"));
  });

  test("sin sesión: 401", async () => {
    await arrancar(vozFalsa().fetchVoz);
    assert.equal((await fetch(url)).status, 401);
  });
});
