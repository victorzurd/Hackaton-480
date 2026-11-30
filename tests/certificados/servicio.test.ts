import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { PoolClient } from "pg";
import { emitirCertificado, estaCaducado } from "../../src/certificados/servicio";

function createDatabase(finalizada: boolean) {
  let stored: {
    codigo_verificacion: string;
    alumno_nombre: string;
    curso_titulo: string;
    fecha_emision: string;
    fecha_caducidad: string | null;
    estado: "valido";
  } | null = null;
  let inserts = 0;
  const db = {
    query: async <Row>(sql: string, values: unknown[] = []) => {
      const statement = sql.trim();
      if (statement.startsWith("SELECT codigo_verificacion") && statement.includes("FROM academy.certificados")) {
        return { rows: stored ? [stored as Row] : [], rowCount: stored ? 1 : 0 };
      }
      if (statement.startsWith("INSERT INTO academy.certificados")) {
        inserts += 1;
        if (!finalizada) return { rows: [], rowCount: 0 };
        stored = {
          codigo_verificacion: String(values[2]),
          alumno_nombre: "Ada Lovelace",
          curso_titulo: "Introducción a Python — CS50P (demo)",
          fecha_emision: "2026-11-30T12:00:00.000Z",
          fecha_caducidad: null,
          estado: "valido",
        };
        return { rows: [stored as Row], rowCount: 1 };
      }
      throw new Error(`Consulta inesperada: ${statement}`);
    },
  } as unknown as PoolClient;
  return { db, getInserts: () => inserts };
}

describe("emisión de certificados", () => {
  test("emite un código difícil de adivinar y reutiliza el mismo certificado", async () => {
    const { db, getInserts } = createDatabase(true);
    const first = await emitirCertificado(db, "12", "34");
    const second = await emitirCertificado(db, "12", "34");

    assert.ok(first);
    assert.match(first.codigo_verificacion, /^[A-Za-z0-9]{43}$/);
    assert.equal(second?.codigo_verificacion, first.codigo_verificacion);
    assert.equal(getInserts(), 1);
  });

  test("no emite un certificado si la matrícula no está finalizada", async () => {
    const { db, getInserts } = createDatabase(false);

    assert.equal(await emitirCertificado(db, "12", "34"), null);
    assert.equal(getInserts(), 1);
  });
});

describe("caducidad de certificados", () => {
  const ahora = new Date("2026-11-30T12:00:00.000Z");

  test("sin fecha de caducidad, nunca caduca", () => {
    assert.equal(estaCaducado(null, ahora), false);
  });

  test("caduca cuando la fecha ya ha pasado o es justo ahora", () => {
    assert.equal(estaCaducado("2026-11-29T12:00:00.000Z", ahora), true);
    assert.equal(estaCaducado(ahora, ahora), true);
    assert.equal(estaCaducado("2027-11-30T12:00:00.000Z", ahora), false);
  });

  test("al emitir, calcula la caducidad a partir de la validez del curso", async () => {
    const consultas: string[] = [];
    const db = {
      query: async (sql: string) => {
        consultas.push(sql);
        return { rows: [], rowCount: 0 };
      },
    } as unknown as PoolClient;
    await emitirCertificado(db, "12", "34");
    const insercion = consultas.find((sql) => sql.trim().startsWith("INSERT INTO academy.certificados"));
    assert.ok(insercion);
    assert.match(insercion, /fecha_caducidad/);
    assert.match(insercion, /validez_certificado_meses IS NULL THEN NULL/);
  });
});
