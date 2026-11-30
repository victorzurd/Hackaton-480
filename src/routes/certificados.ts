import { Router, type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import type { Pool } from "pg";
import { estaCaducado } from "../certificados/servicio";

const QRCode = require("qrcode") as {
  toString(
    value: string,
    options: { type: "svg"; errorCorrectionLevel: "H"; margin: number; width: number },
  ): Promise<string>;
};

type CertificateRow = {
  codigo_verificacion: string;
  alumno_nombre: string;
  curso_titulo: string;
  fecha_emision: Date | string;
  /** NULL si el certificado no caduca. */
  fecha_caducidad: Date | string | null;
  estado: "valido" | "revocado";
};


type CertificateDependencies = {
  db: Pool;
  publicOrigin?: string;
};

const isValidCode = (value: string) => /^[A-Za-z0-9_-]{43}$/.test(value);
const verifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Se han hecho demasiadas comprobaciones. Vuelve a intentarlo más tarde." },
});
const qrLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Se han generado demasiados códigos QR. Vuelve a intentarlo más tarde." },
});

function normalizeName(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase("es-ES");
}

export function createCertificatesRouter({ db, publicOrigin }: CertificateDependencies) {
  const router = Router();

  router.post("/verify", verifyLimiter, async (request: Request, response: Response) => {
    const body = request.body as { codigo?: unknown; nombre?: unknown };
    const code = body?.codigo;
    const name = body?.nombre;
    if (typeof code !== "string" || !isValidCode(code) ||
        typeof name !== "string" || name.trim().length < 1 || name.trim().length > 255) {
      response.status(400).json({ error: "Escribe un código y un nombre válidos." });
      return;
    }

    try {
      const result = await db.query<CertificateRow>(
        `SELECT codigo_verificacion, alumno_nombre, curso_titulo, fecha_emision, fecha_caducidad, estado
         FROM academy.certificados
         WHERE codigo_verificacion = $1`,
        [code],
      );
      const certificate = result.rows[0];
      response.setHeader("Cache-Control", "no-store");
      if (!certificate || normalizeName(certificate.alumno_nombre) !== normalizeName(name)) {
        response.json({ valido: false, estado: "no_coincide" });
        return;
      }
      // Revocado tiene prioridad; si no, un certificado válido pasa a «caducado» tras su fecha.
      const estado = certificate.estado === "valido" && estaCaducado(certificate.fecha_caducidad)
        ? "caducado"
        : certificate.estado;
      response.json({
        valido: estado === "valido",
        estado,
        emisor: "480 Academy",
        cursoTitulo: certificate.curso_titulo,
        fechaEmision: certificate.fecha_emision,
        fechaCaducidad: certificate.fecha_caducidad ?? null,
      });
    } catch (error) {
      console.error("Error al verificar el certificado:", error);
      response.status(500).json({ error: "No se pudo verificar el certificado." });
    }
  });

  router.get("/qr/:code.svg", qrLimiter, async (request: Request, response: Response) => {
    const code = request.params.code;
    if (!isValidCode(code)) {
      response.status(404).json({ error: "No se encontró ese certificado." });
      return;
    }

    try {
      const baseUrl = publicOrigin?.trim()
        ? new URL(publicOrigin.trim())
        : new URL(`${request.protocol}://${request.get("host")}`);
      const verifyUrl = new URL("/verificar.html", baseUrl);
      verifyUrl.searchParams.set("codigo", code);
      const svg = await QRCode.toString(verifyUrl.toString(), {
        type: "svg",
        errorCorrectionLevel: "H",
        margin: 2,
        width: 256,
      });
      response.setHeader("Content-Type", "image/svg+xml; charset=utf-8");
      response.setHeader("Cache-Control", "no-store");
      response.setHeader("X-Content-Type-Options", "nosniff");
      response.send(svg);
    } catch (error) {
      console.error("Error al generar el QR del certificado:", error);
      response.status(500).json({ error: "No se pudo generar el QR del certificado." });
    }
  });

  return router;
}
