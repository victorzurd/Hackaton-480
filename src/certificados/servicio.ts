import { randomInt } from "node:crypto";
import type { PoolClient } from "pg";

export type Certificado = {
  codigo_verificacion: string;
  alumno_nombre: string;
  curso_titulo: string;
  fecha_emision: Date | string;
  /** NULL si el certificado no caduca. */
  fecha_caducidad: Date | string | null;
  estado: "valido" | "revocado";
};

type CertificateDatabase = Pick<PoolClient, "query">;

/** Un certificado ha caducado si tiene fecha de caducidad y ya ha pasado. */
export function estaCaducado(fechaCaducidad: Date | string | null, ahora = new Date()): boolean {
  if (fechaCaducidad === null) return false;
  const fecha = new Date(fechaCaducidad);
  return !Number.isNaN(fecha.getTime()) && fecha.getTime() <= ahora.getTime();
}

const ALFABETO_CODIGO = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/**
 * Código de verificación: 43 caracteres aleatorios, solo letras y números (unos 256 bits).
 * Sin guiones ni guiones bajos, para que no se corte al copiarlo o seleccionarlo con doble clic.
 * Sigue cumpliendo la validación de la API (/^[A-Za-z0-9_-]{43}$/), así que los certificados
 * ya emitidos con el formato anterior siguen verificándose.
 */
export function generarCodigoVerificacion(): string {
  let codigo = "";
  for (let i = 0; i < 43; i++) codigo += ALFABETO_CODIGO[randomInt(ALFABETO_CODIGO.length)];
  return codigo;
}

/** Emite el certificado una sola vez y solo para una matrícula finalizada. */
export async function emitirCertificado(
  db: CertificateDatabase,
  alumnoId: string,
  cursoId: string,
): Promise<Certificado | null> {
  const existing = await db.query<Certificado>(
    `SELECT codigo_verificacion, alumno_nombre, curso_titulo, fecha_emision, fecha_caducidad, estado
     FROM academy.certificados
     WHERE alumno_id = $1 AND curso_id = $2`,
    [alumnoId, cursoId],
  );
  if (existing.rows[0]) return existing.rows[0];

  const code = generarCodigoVerificacion();
  const inserted = await db.query<Certificado>(
    `INSERT INTO academy.certificados
       (alumno_id, curso_id, codigo_verificacion, alumno_nombre, curso_titulo, fecha_caducidad)
     SELECT alumno.id, curso.id, $3,
            concat_ws(' ', NULLIF(btrim(alumno.nombre), ''), NULLIF(btrim(alumno.apellidos), '')),
            curso.titulo,
            -- Caduca a los meses que indique el curso; sin validez definida, no caduca.
            CASE WHEN curso.validez_certificado_meses IS NULL THEN NULL
                 ELSE CURRENT_TIMESTAMP + make_interval(months => curso.validez_certificado_meses) END
     FROM academy.usuarios alumno
     JOIN academy.cursos curso ON curso.id = $2
     JOIN academy.matriculas matricula
       ON matricula.alumno_id = alumno.id AND matricula.curso_id = curso.id
      AND matricula.estado = 'finalizado'
     WHERE alumno.id = $1
     ON CONFLICT (alumno_id, curso_id) DO NOTHING
     RETURNING codigo_verificacion, alumno_nombre, curso_titulo, fecha_emision, fecha_caducidad, estado`,
    [alumnoId, cursoId, code],
  );
  if (inserted.rows[0]) return inserted.rows[0];

  // Otra petición pudo emitir el certificado entre la primera lectura y el INSERT.
  const concurrent = await db.query<Certificado>(
    `SELECT codigo_verificacion, alumno_nombre, curso_titulo, fecha_emision, fecha_caducidad, estado
     FROM academy.certificados
     WHERE alumno_id = $1 AND curso_id = $2`,
    [alumnoId, cursoId],
  );
  return concurrent.rows[0] ?? null;
}
