import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import express from "express";
import type { Pool } from "pg";
import { after, describe, test } from "node:test";
import { createCertificatesRouter } from "../../src/routes/certificados";
import { createCoursesRouter } from "../../src/routes/courses";
import { createToken } from "../../src/security/token";

const JWT_SECRET = "certificate-route-tests-use-a-secret-with-32-bytes";
const CODE = "A".repeat(43);
const certificate = {
  codigo_verificacion: CODE,
  alumno_nombre: "Ada Lovelace",
  curso_titulo: "Introducción a Python — CS50P (demo)",
  fecha_emision: "2026-11-30T12:00:00.000Z",
  fecha_caducidad: null as string | null,
  estado: "valido" as "valido" | "revocado",
};

function createDatabase(record: typeof certificate | null = certificate) {
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  const db = {
    query: async (sql: string, values: unknown[] = []) => {
      const statement = sql.trim();
      calls.push({ sql: statement, values });
      if (statement.includes("FROM academy.usuarios")) return { rows: [{ id: "21" }], rowCount: 1 };
      if (statement.includes("WHERE certificado.alumno_id = $1")) {
        return { rows: record ? [record] : [], rowCount: record ? 1 : 0 };
      }
      if (statement.includes("FROM academy.certificados")) {
        const found = record && values[0] === record.codigo_verificacion ? [record] : [];
        return { rows: found, rowCount: found.length };
      }
      throw new Error(`Consulta inesperada: ${statement}`);
    },
  } as unknown as Pool;
  return { db, calls };
}

async function startServer(db: Pool, courses = false) {
  const app = express();
  app.use(express.json());
  if (courses) app.use("/api/courses", createCoursesRouter({ db, jwtSecret: JWT_SECRET }));
  else app.use("/api/certificates", createCertificatesRouter({ db, publicOrigin: "https://academy.example" }));
  const server = createServer(app).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return { server, base: `http://127.0.0.1:${address.port}` };
}

async function stopServer(server: Server) {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}

describe("verificación de certificados", () => {
  const servers: Server[] = [];
  after(async () => Promise.all(servers.map(stopServer)));

  test("muestra la validez y los datos mínimos del certificado", async () => {
    const { db } = createDatabase();
    const { server, base } = await startServer(db);
    servers.push(server);
    const response = await fetch(`${base}/api/certificates/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ codigo: CODE, nombre: "  ÁDA   LOVELACE " }),
    });

    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), {
      valido: true,
      estado: "valido",
      emisor: "480 Academy",
      cursoTitulo: "Introducción a Python — CS50P (demo)",
      fechaEmision: "2026-11-30T12:00:00.000Z",
      fechaCaducidad: null,
    });
  });

  test("no revela si existe un certificado cuando el nombre no coincide", async () => {
    const { db } = createDatabase();
    const { server, base } = await startServer(db);
    servers.push(server);

    const mismatch = await fetch(`${base}/api/certificates/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ codigo: CODE, nombre: "Otra persona" }),
    });
    const unknown = await fetch(`${base}/api/certificates/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ codigo: "B".repeat(43), nombre: "Otra persona" }),
    });

    assert.equal(mismatch.status, 200);
    assert.equal(unknown.status, 200);
    assert.deepEqual(await mismatch.json(), { valido: false, estado: "no_coincide" });
    assert.deepEqual(await unknown.json(), { valido: false, estado: "no_coincide" });
  });

  test("marca como revocado un certificado cuyo código y nombre coinciden", async () => {
    const { db } = createDatabase({ ...certificate, estado: "revocado" });
    const { server, base } = await startServer(db);
    servers.push(server);
    const response = await fetch(`${base}/api/certificates/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ codigo: CODE, nombre: "Ada Lovelace" }),
    });

    assert.deepEqual(await response.json(), {
      valido: false,
      estado: "revocado",
      emisor: "480 Academy",
      cursoTitulo: "Introducción a Python — CS50P (demo)",
      fechaEmision: "2026-11-30T12:00:00.000Z",
      fechaCaducidad: null,
    });
  });

  test("genera el QR sin exponer si el código está registrado", async () => {
    const { db, calls } = createDatabase();
    const { server, base } = await startServer(db);
    servers.push(server);
    const response = await fetch(`${base}/api/certificates/qr/${CODE}.svg`);
    const svg = await response.text();

    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /image\/svg\+xml/);
    assert.match(svg, /^<svg/);
    const unknownCodeQr = await fetch(`${base}/api/certificates/qr/${"B".repeat(43)}.svg`);
    assert.equal(unknownCodeQr.status, 200);
    assert.equal(calls.length, 0);
  });

  test("el alumno puede recuperar solo el certificado de su propia cuenta", async () => {
    const { db } = createDatabase();
    const { server, base } = await startServer(db, true);
    servers.push(server);
    const response = await fetch(`${base}/api/courses/34/certificate`, {
      headers: { Authorization: `Bearer ${createToken("21", JWT_SECRET)}` },
    });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      codigo: CODE,
      alumnoNombre: "Ada Lovelace",
      cursoTitulo: "Introducción a Python — CS50P (demo)",
      fechaEmision: "2026-11-30T12:00:00.000Z",
      fechaCaducidad: null,
      caducado: false,
      estado: "valido",
    });
  });

  test("un certificado cuya fecha de caducidad ya ha pasado se verifica como caducado", async () => {
    const { db } = createDatabase({ ...certificate, fecha_caducidad: "2020-01-01T00:00:00.000Z" });
    const { server, base } = await startServer(db);
    servers.push(server);
    const response = await fetch(`${base}/api/certificates/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ codigo: CODE, nombre: "Ada Lovelace" }),
    });

    assert.deepEqual(await response.json(), {
      valido: false,
      estado: "caducado",
      emisor: "480 Academy",
      cursoTitulo: "Introducción a Python — CS50P (demo)",
      fechaEmision: "2026-11-30T12:00:00.000Z",
      fechaCaducidad: "2020-01-01T00:00:00.000Z",
    });
  });

  test("un certificado con caducidad futura sigue siendo válido y muestra su fecha", async () => {
    const { db } = createDatabase({ ...certificate, fecha_caducidad: "2999-01-01T00:00:00.000Z" });
    const { server, base } = await startServer(db);
    servers.push(server);
    const response = await fetch(`${base}/api/certificates/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ codigo: CODE, nombre: "Ada Lovelace" }),
    });

    const body = await response.json();
    assert.equal(body.valido, true);
    assert.equal(body.estado, "valido");
    assert.equal(body.fechaCaducidad, "2999-01-01T00:00:00.000Z");
  });

  test("revocado tiene prioridad sobre caducado", async () => {
    const { db } = createDatabase({ ...certificate, estado: "revocado", fecha_caducidad: "2020-01-01T00:00:00.000Z" });
    const { server, base } = await startServer(db);
    servers.push(server);
    const response = await fetch(`${base}/api/certificates/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ codigo: CODE, nombre: "Ada Lovelace" }),
    });

    assert.equal((await response.json()).estado, "revocado");
  });

  test("el alumno ve su certificado caducado, con la fecha y marcado como caducado", async () => {
    const { db } = createDatabase({ ...certificate, fecha_caducidad: "2020-01-01T00:00:00.000Z" });
    const { server, base } = await startServer(db, true);
    servers.push(server);
    const response = await fetch(`${base}/api/courses/34/certificate`, {
      headers: { Authorization: `Bearer ${createToken("21", JWT_SECRET)}` },
    });

    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.caducado, true);
    assert.equal(body.fechaCaducidad, "2020-01-01T00:00:00.000Z");
    assert.equal(body.estado, "valido");
  });
});
