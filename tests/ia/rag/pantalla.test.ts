import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, mock, test } from "node:test";
import type { BaseDatos } from "../../../src/ia/rag/bd";
import { describirPantalla, leerPantalla } from "../../../src/ia/rag/pantalla";

type Llamada = { texto: string; valores?: unknown[] };

function bdFalsa(filas: unknown[], { falla = false } = {}) {
  const llamadas: Llamada[] = [];
  const db: BaseDatos = {
    query: async (texto, valores) => {
      llamadas.push({ texto, valores });
      if (falla) throw Object.assign(new Error("no conecta"), { code: "08006" });
      return { rows: filas };
    },
  };
  return { db, llamadas };
}

let errorConsola: ReturnType<typeof mock.method>;
beforeEach(() => {
  errorConsola = mock.method(console, "error", () => {});
});
afterEach(() => errorConsola.mock.restore());

describe("leerPantalla", () => {
  test("acepta las pantallas conocidas", () => {
    assert.deepEqual(leerPantalla({ tipo: "cursos" }), { tipo: "cursos" });
    assert.deepEqual(leerPantalla({ tipo: "curso", cursoId: "1" }), { tipo: "curso", cursoId: "1" });
    assert.deepEqual(leerPantalla({ tipo: "leccion", cursoId: "1", contenidoId: "34" }), {
      tipo: "leccion",
      cursoId: "1",
      contenidoId: "34",
    });
  });

  for (const valor of [
    undefined,
    "cursos",
    { tipo: "perfil" },
    { tipo: "curso" },
    { tipo: "curso", cursoId: "1 OR 1=1" },
    { tipo: "leccion", cursoId: "1" },
    { tipo: "leccion", cursoId: "1", contenidoId: "-3" },
  ]) {
    test(`ignora ${JSON.stringify(valor)}`, () => assert.equal(leerPantalla(valor), undefined));
  }
});

describe("describirPantalla", () => {
  test("Mis cursos: lista los cursos del alumno con su avance", async () => {
    const { db, llamadas } = bdFalsa([
      { titulo: "Python desde cero", estado: "activo", total: "12", hechos: "5" },
      { titulo: "Git", estado: "finalizado", total: "4", hechos: "4" },
    ]);
    const texto = await describirPantalla(db, "7", { tipo: "cursos" });
    assert.match(texto!, /«Mis cursos»/);
    assert.match(texto!, /«Python desde cero»: 5 de 12 contenidos completados \(activo\)/);
    assert.match(texto!, /«Git»: 4 de 4/);
    assert.deepEqual(llamadas[0].valores, ["7"]);
    assert.match(llamadas[0].texto, /ma\.alumno_id = \$1/);
  });

  test("Mis cursos sin matrículas", async () => {
    const texto = await describirPantalla(bdFalsa([]).db, "7", { tipo: "cursos" });
    assert.match(texto!, /Aún no está matriculado/);
  });

  test("Un curso: sus módulos, solo si está matriculado", async () => {
    const { db, llamadas } = bdFalsa([
      { curso: "Python", orden: 1, modulo: "Funciones", total: "3", hechos: "3" },
      { curso: "Python", orden: 2, modulo: "Condicionales", total: "2", hechos: "0" },
    ]);
    const texto = await describirPantalla(db, "7", { tipo: "curso", cursoId: "1" });
    assert.match(texto!, /el curso «Python»/);
    assert.match(texto!, /Módulo 2, «Condicionales»: 0 de 2/);
    assert.deepEqual(llamadas[0].valores, ["7", "1"]);
    assert.equal(await describirPantalla(bdFalsa([]).db, "7", { tipo: "curso", cursoId: "99" }), undefined);
  });

  test("Una lección: qué vídeo ve y cómo va", async () => {
    const { db, llamadas } = bdFalsa([
      {
        curso: "Python",
        orden: 4,
        modulo: "Bibliotecas",
        contenido: "Lecture 4",
        tipo: "video",
        duracion_segundos: 6062,
        estado: "en_curso",
        porcentaje: "40.00",
      },
    ]);
    const texto = await describirPantalla(db, "7", { tipo: "leccion", cursoId: "1", contenidoId: "34" });
    assert.match(texto!, /el vídeo «Lecture 4» \(módulo 4, «Bibliotecas», del curso «Python»\)/);
    assert.match(texto!, /dura 1:41:02, estado: en curso, lleva un 40 %/);
    assert.deepEqual(llamadas[0].valores, ["7", "34", "1"]);
  });

  test("sin pantalla o con un alumno no válido no consulta nada", async () => {
    const { db, llamadas } = bdFalsa([]);
    assert.equal(await describirPantalla(db, "7", undefined), undefined);
    assert.equal(await describirPantalla(db, "abc", { tipo: "cursos" }), undefined);
    assert.equal(llamadas.length, 0);
  });

  test("si la BD falla se omite, sin datos en el log", async () => {
    const texto = await describirPantalla(bdFalsa([], { falla: true }).db, "7", { tipo: "cursos" });
    assert.equal(texto, undefined);
    assert.deepEqual(errorConsola.mock.calls.map((c) => c.arguments), [["RAG: pantalla no incluida (error_bd)."]]);
  });
});
