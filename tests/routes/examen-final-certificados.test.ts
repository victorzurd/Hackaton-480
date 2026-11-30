import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import express from "express";
import type { Pool, PoolClient } from "pg";
import { after, describe, test } from "node:test";
import { createFinalAssessmentRouter } from "../../src/routes/examen-final";
import type { RespuestaExamenFinal } from "../../src/ia/itinerario/evaluar-final";

function createDatabase() {
  const queries: string[] = [];
  const certificate: { code: string }[] = [];
  const question: RespuestaExamenFinal & { respuesta_id: string } = {
    preguntaId: "501",
    contenidoTitulo: "Funciones",
    pregunta: "¿Qué hace una función?",
    concepto: "Funciones",
    respuestaEsperada: "Agrupa una operación reutilizable.",
    explicacion: "Las funciones permiten reutilizar código.",
    respuestaAlumno: "Agrupa una operación reutilizable.",
    respuesta_id: "801",
  };

  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      const statement = sql.trim();
      queries.push(statement);
      if (["BEGIN", "COMMIT", "ROLLBACK"].includes(statement)) return { rows: [], rowCount: 0 };
      if (statement.includes("FROM academy.intentos_evaluacion WHERE id = $1 AND alumno_id = $2 FOR UPDATE")) {
        return { rows: [{ estado: "en_curso" }], rowCount: 1 };
      }
      if (statement.startsWith("UPDATE academy.matriculas")) return { rows: [{ alumno_id: "21" }], rowCount: 1 };
      if (statement.startsWith("SELECT codigo_verificacion") && statement.includes("FROM academy.certificados")) {
        return { rows: [], rowCount: 0 };
      }
      if (statement.startsWith("INSERT INTO academy.certificados")) {
        const created = {
          codigo_verificacion: String(values[2]),
          alumno_nombre: "Ada Lovelace",
          curso_titulo: "Introducción a Python",
          fecha_emision: "2026-11-30T12:00:00.000Z",
          estado: "valido",
        };
        certificate.push({ code: created.codigo_verificacion });
        return { rows: [created], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    release: () => undefined,
  } as unknown as PoolClient;

  const db = {
    query: async (sql: string) => {
      const statement = sql.trim();
      queries.push(statement);
      if (statement.includes("FROM academy.intentos_evaluacion i JOIN academy.evaluaciones e")) {
        return { rows: [{ evaluacion_id: "99", estado: "en_curso", puntuacion: null }], rowCount: 1 };
      }
      if (statement.includes("FROM academy.evaluacion_preguntas ep JOIN academy.preguntas p")) {
        return { rows: [question], rowCount: 1 };
      }
      throw new Error(`Consulta inesperada: ${statement}`);
    },
    connect: async () => client,
  } as unknown as Pool;
  return { db, queries, certificate };
}

async function startServer(db: Pool, correct: boolean) {
  const app = express();
  app.use(express.json());
  app.use(
    "/api/courses/:courseId/final-assessment",
    (_request, response, next) => { response.locals.alumnoId = "21"; next(); },
    createFinalAssessmentRouter(db, async (answers) => answers.map((answer) => ({
      preguntaId: answer.preguntaId,
      correcta: correct,
      feedback: correct ? "Correcto" : "Repasa este concepto.",
    }))),
  );
  const server = createServer(app).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return { server, url: `http://127.0.0.1:${address.port}/api/courses/34/final-assessment/submit` };
}

async function stopServer(server: Server) {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}

describe("emisión al aprobar el examen final", () => {
  const servers: Server[] = [];
  after(async () => Promise.all(servers.map(stopServer)));

  test("emite el certificado al cerrar la matrícula en la misma transacción", async () => {
    const { db, queries, certificate } = createDatabase();
    const { server, url } = await startServer(db, true);
    servers.push(server);
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ intentoId: "100" }),
    });
    const result = await response.json() as { aprobado: boolean; certificado: { codigo: string } | null };

    assert.equal(response.status, 200);
    assert.equal(result.aprobado, true);
    assert.equal(result.certificado?.codigo, certificate[0]?.code);
    const finalized = queries.findIndex((query) => query.startsWith("UPDATE academy.matriculas"));
    const issued = queries.findIndex((query) => query.startsWith("INSERT INTO academy.certificados"));
    const committed = queries.findIndex((query) => query === "COMMIT");
    assert.ok(finalized >= 0 && issued > finalized && committed > issued);
  });

  test("no emite certificado si el examen no alcanza el mínimo", async () => {
    const { db, certificate } = createDatabase();
    const { server, url } = await startServer(db, false);
    servers.push(server);
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ intentoId: "100" }),
    });
    const result = await response.json() as { aprobado: boolean; certificado: null };

    assert.equal(response.status, 200);
    assert.equal(result.aprobado, false);
    assert.equal(result.certificado, null);
    assert.equal(certificate.length, 0);
  });
});
