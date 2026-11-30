import { randomBytes } from "node:crypto";
import type { PoolClient } from "pg";

export type Certificado = {
  codigo_verificacion: string;
  alumno_nombre: string;
  curso_titulo: string;
  fecha_emision: Date | string;
  estado: "valido" | "revocado";
};

type CertificateDatabase = Pick<PoolClient, "query">;

/** Emite el certificado una sola vez y solo para una matrícula finalizada. */
export async function emitirCertificado(
  db: CertificateDatabase,
  alumnoId: string,
  cursoId: string,
): Promise<Certificado | null> {
  const existing = await db.query<Certificado>(
    `SELECT codigo_verificacion, alumno_nombre, curso_titulo, fecha_emision, estado
     FROM academy.certificados
     WHERE alumno_id = $1 AND curso_id = $2`,
    [alumnoId, cursoId],
  );
  if (existing.rows[0]) return existing.rows[0];

  const code = randomBytes(32).toString("base64url");
  const inserted = await db.query<Certificado>(
    `INSERT INTO academy.certificados
       (alumno_id, curso_id, codigo_verificacion, alumno_nombre, curso_titulo)
     SELECT alumno.id, curso.id, $3,
            concat_ws(' ', NULLIF(btrim(alumno.nombre), ''), NULLIF(btrim(alumno.apellidos), '')),
            curso.titulo
     FROM academy.usuarios alumno
     JOIN academy.cursos curso ON curso.id = $2
     JOIN academy.matriculas matricula
       ON matricula.alumno_id = alumno.id AND matricula.curso_id = curso.id
      AND matricula.estado = 'finalizado'
     WHERE alumno.id = $1
     ON CONFLICT (alumno_id, curso_id) DO NOTHING
     RETURNING codigo_verificacion, alumno_nombre, curso_titulo, fecha_emision, estado`,
    [alumnoId, cursoId, code],
  );
  if (inserted.rows[0]) return inserted.rows[0];

  // Otra petición pudo emitir el certificado entre la primera lectura y el INSERT.
  const concurrent = await db.query<Certificado>(
    `SELECT codigo_verificacion, alumno_nombre, curso_titulo, fecha_emision, estado
     FROM academy.certificados
     WHERE alumno_id = $1 AND curso_id = $2`,
    [alumnoId, cursoId],
  );
  return concurrent.rows[0] ?? null;
}
