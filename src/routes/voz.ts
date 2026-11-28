/**
 * Voz del Tutor IA: puente entre el navegador y el servicio de voz local (contenedor `voz`).
 *
 * - GET  /api/tutor/voz            ¿Está disponible? Si no, el navegador usa su propia voz.
 * - POST /api/tutor/voz/hablar     { texto } → audio/wav con voz en castellano (Piper).
 * - POST /api/tutor/voz/escuchar   audio WAV → { texto } (whisper.cpp).
 *
 * Todo ocurre en nuestro servidor: el audio del alumno no sale de él, y no se guarda
 * ni se registra. La transcripción vuelve al navegador y llega al tutor como un mensaje
 * más (que se filtra en /mensajes).
 */
import express, { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { requerirAlumno } from "../security/sesion-alumno";

type VozDependencies = {
  db: Pool;
  jwtSecret: string;
  vozUrl?: string;
  fetchVoz?: typeof fetch; // para los tests: simular el servicio
};

export const MAX_CARACTERES_VOZ = 600; // una o dos frases por petición
export const MAX_BYTES_AUDIO = 3 * 1024 * 1024; // ~90 s de WAV a 16 kHz mono
const TIEMPO_SALUD_MS = 1_500;
const TIEMPO_VOZ_MS = 30_000;

function crearLimitador(maximo: number, ventanaMs = 60_000) {
  const envios = new Map<string, number[]>();
  return (clave: string): boolean => {
    const ahora = Date.now();
    const recientes = (envios.get(clave) ?? []).filter((momento) => ahora - momento < ventanaMs);
    if (recientes.length >= maximo) return false;
    recientes.push(ahora);
    envios.set(clave, recientes);
    return true;
  };
}

export function createVozRouter({
  db,
  jwtSecret,
  vozUrl = process.env.VOZ_URL ?? "http://voz:5000",
  fetchVoz = fetch,
}: VozDependencies) {
  const router = Router();
  const puedeHablar = crearLimitador(90); // frases por minuto
  const puedeEscuchar = crearLimitador(20); // grabaciones por minuto

  router.use(requerirAlumno(db, jwtSecret));

  router.get("/", async (_request: Request, response: Response) => {
    try {
      const salud = await fetchVoz(`${vozUrl}/salud`, { signal: AbortSignal.timeout(TIEMPO_SALUD_MS) });
      response.json({ disponible: salud.ok });
    } catch {
      response.json({ disponible: false });
    }
  });

  router.post("/hablar", async (request: Request, response: Response) => {
    const texto = (request.body ?? {}).texto;
    if (typeof texto !== "string" || !texto.trim() || texto.length > MAX_CARACTERES_VOZ) {
      response.status(400).json({ error: "El texto no es válido." });
      return;
    }
    if (!puedeHablar(response.locals.alumnoId)) {
      response.status(429).json({ error: "Demasiadas peticiones de voz." });
      return;
    }
    try {
      const audio = await fetchVoz(`${vozUrl}/hablar`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ texto: texto.trim() }),
        signal: AbortSignal.timeout(TIEMPO_VOZ_MS),
      });
      if (!audio.ok) throw new Error(`estado ${audio.status}`);
      response.setHeader("Content-Type", "audio/wav");
      response.setHeader("Cache-Control", "no-store");
      response.send(Buffer.from(await audio.arrayBuffer()));
    } catch {
      console.error("Voz: no se pudo generar el audio.");
      response.status(503).json({ error: "La voz no está disponible." });
    }
  });

  router.post(
    "/escuchar",
    express.raw({ type: ["audio/*", "application/octet-stream"], limit: MAX_BYTES_AUDIO }),
    async (request: Request, response: Response) => {
      const audio = request.body;
      if (!Buffer.isBuffer(audio) || audio.length === 0) {
        response.status(400).json({ error: "No llegó el audio." });
        return;
      }
      if (!puedeEscuchar(response.locals.alumnoId)) {
        response.status(429).json({ error: "Demasiadas grabaciones seguidas. Espera un momento." });
        return;
      }
      try {
        const resultado = await fetchVoz(`${vozUrl}/escuchar`, {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream" },
          body: new Uint8Array(audio),
          signal: AbortSignal.timeout(TIEMPO_VOZ_MS),
        });
        const datos = (await resultado.json()) as { texto?: unknown };
        if (!resultado.ok || typeof datos.texto !== "string") throw new Error(`estado ${resultado.status}`);
        response.json({ texto: datos.texto });
      } catch {
        console.error("Voz: no se pudo transcribir el audio.");
        response.status(503).json({ error: "No se pudo entender el audio." });
      }
    },
  );

  return router;
}
