import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, mock, test } from "node:test";
import express from "express";
import type { Pool } from "pg";
import { MAX_GENERACIONES_POR_HORA, createPodcastsRouter } from "../../src/routes/podcasts";
import { createToken } from "../../src/security/token";

const JWT_SECRET = "podcasts-route-tests-use-a-secret-with-32-bytes";
const token = createToken("7", JWT_SECRET);

type Estado = {
  contenido?: { titulo: string; tipo: string; con_transcripcion: boolean };
  podcast?: { id: string; titulo: string; url_audio: string | null; duracion_segundos: number | null; estado: string };
};

function bdFalsa(estado: Estado) {
  const llamadas: Array<{ sql: string; values: unknown[] }> = [];
  const db = {
    query: async (sql: string, values: unknown[] = []) => {
      llamadas.push({ sql, values });
      const filas = (rows: unknown[]) => ({ rows, rowCount: rows.length });
      if (sql.includes("WHERE id = $1 AND activo = TRUE")) return filas([{ ok: 1 }]);
      if (sql.includes("con_transcripcion")) return filas(estado.contenido ? [estado.contenido] : []);
      if (sql.includes("LEFT JOIN academy.transcripciones t")) {
        return filas([{ titulo: "Bucles", modulo: "Bucles", curso: "CS50P", texto: "Un bucle repite código." }]);
      }
      if (sql.includes("FROM academy.podcasts WHERE")) return filas(estado.podcast ? [estado.podcast] : []);
      if (sql.includes("INSERT INTO academy.podcasts")) {
        estado.podcast = { id: "9", titulo: "x", url_audio: null, duracion_segundos: null, estado: "generando" };
        return filas([{ id: "9" }]);
      }
      return filas([]);
    },
  } as unknown as Pool;
  return { db, llamadas };
}

const video = { titulo: "Bucles", tipo: "video", con_transcripcion: true };

let servidor: Server;
let url: string;
let carpeta: string;
let errorConsola: ReturnType<typeof mock.method>;
// La generación en segundo plano (Gemini simulado) espera a que el test abra la puerta.
let abrirPuerta: () => void = () => {};
const fetchLento = (async () => {
  await new Promise<void>((resolver) => {
    const anterior = abrirPuerta;
    abrirPuerta = () => {
      anterior();
      resolver();
    };
  });
  return new Response("{}", { status: 500 });
}) as typeof fetch;
const terminarGeneraciones = async () => {
  abrirPuerta();
  abrirPuerta = () => {};
  await new Promise((r) => setTimeout(r, 20));
};

async function arrancar(db: Pool) {
  const app = express();
  app.use(express.json());
  app.use(
    "/api/podcasts",
    createPodcastsRouter({ db, jwtSecret: JWT_SECRET, opcionesIA: { fetch: fetchLento, clave: "c" }, fetchVoz: fetchLento, carpeta }),
  );
  servidor = createServer(app).listen(0, "127.0.0.1");
  await once(servidor, "listening");
  const direccion = servidor.address();
  assert.ok(direccion && typeof direccion !== "string");
  url = `http://127.0.0.1:${direccion.port}/api/podcasts`;
}

async function pedir(ruta: string, metodo = "GET", conToken = true) {
  const respuesta = await fetch(`${url}${ruta}`, {
    method: metodo,
    headers: conToken ? { Authorization: `Bearer ${token}` } : {},
  });
  return { estado: respuesta.status, cuerpo: await respuesta.json() };
}

beforeEach(async () => {
  errorConsola = mock.method(console, "error", () => {});
  carpeta = await mkdtemp(join(tmpdir(), "podcasts-ruta-"));
});
afterEach(async () => {
  await terminarGeneraciones();
  errorConsola.mock.restore();
  await new Promise((resolver) => servidor.close(resolver));
  await rm(carpeta, { recursive: true, force: true });
});

describe("pódcast de un vídeo", () => {
  test("sin generar: lo dice y si se puede generar", async () => {
    await arrancar(bdFalsa({ contenido: video }).db);
    assert.deepEqual(await pedir("/3"), { estado: 200, cuerpo: { estado: "no_generado", puedeGenerarse: true } });
  });

  test("disponible: devuelve el audio", async () => {
    const podcast = { id: "9", titulo: "Bucles sin miedo", url_audio: "/podcasts/9.mp3", duracion_segundos: 540, estado: "disponible" };
    await arrancar(bdFalsa({ contenido: video, podcast }).db);
    assert.deepEqual((await pedir("/3")).cuerpo, {
      estado: "disponible",
      titulo: "Bucles sin miedo",
      url: "/podcasts/9.mp3",
      duracionSegundos: 540,
    });
    // Pedirlo otra vez no lo regenera.
    assert.equal((await pedir("/3", "POST")).estado, 200);
  });

  test("POST lo genera en segundo plano (202) y una segunda petición no lo repite", async () => {
    const { db, llamadas } = bdFalsa({ contenido: video });
    await arrancar(db);
    assert.deepEqual(await pedir("/3", "POST"), { estado: 202, cuerpo: { estado: "generando" } });
    assert.deepEqual(await pedir("/3", "POST"), { estado: 202, cuerpo: { estado: "generando" } });
    assert.deepEqual((await pedir("/3")).cuerpo, { estado: "generando" });
    assert.equal(llamadas.filter(({ sql }) => sql.includes("INSERT INTO academy.podcasts")).length, 1);
  });

  test("«generando» de un proceso anterior cuenta como error y se puede reintentar", async () => {
    const podcast = { id: "9", titulo: "x", url_audio: null, duracion_segundos: null, estado: "generando" };
    await arrancar(bdFalsa({ contenido: video, podcast }).db);
    assert.deepEqual((await pedir("/3")).cuerpo, { estado: "error", puedeGenerarse: true });
    assert.equal((await pedir("/3", "POST")).estado, 202);
  });

  test("sin transcripción: 409", async () => {
    await arrancar(bdFalsa({ contenido: { ...video, con_transcripcion: false } }).db);
    assert.equal((await pedir("/3", "POST")).estado, 409);
  });

  test("solo vídeos, de cursos del alumno, con id válido y con sesión", async () => {
    await arrancar(bdFalsa({ contenido: { ...video, tipo: "podcast" } }).db);
    assert.equal((await pedir("/3")).estado, 400);
    assert.equal((await pedir("/abc")).estado, 400);
    assert.equal((await pedir("/3", "GET", false)).estado, 401);
    await new Promise((resolver) => servidor.close(resolver));
    await arrancar(bdFalsa({}).db);
    assert.equal((await pedir("/3")).estado, 404);
  });

  test(`429 tras ${MAX_GENERACIONES_POR_HORA} generaciones en una hora`, async () => {
    const estado: Estado = { contenido: video };
    await arrancar(bdFalsa(estado).db);
    for (let i = 0; i < MAX_GENERACIONES_POR_HORA; i++) {
      await terminarGeneraciones(); // que acabe la anterior
      estado.podcast = { id: "9", titulo: "x", url_audio: null, duracion_segundos: null, estado: "error" };
      assert.equal((await pedir("/3", "POST")).estado, 202);
    }
    await terminarGeneraciones();
    estado.podcast = { id: "9", titulo: "x", url_audio: null, duracion_segundos: null, estado: "error" };
    assert.equal((await pedir("/3", "POST")).estado, 429);
  });
});
