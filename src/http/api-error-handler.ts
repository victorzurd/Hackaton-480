import type { ErrorRequestHandler } from "express";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export const apiErrorHandler: ErrorRequestHandler = (error, _request, response, _next) => {
  if (isRecord(error) && error.type === "entity.parse.failed") {
    response.status(400).json({ error: "El cuerpo JSON no es válido." });
    return;
  }

  console.error("Error no controlado:", error);
  response.status(500).json({ error: "Ha ocurrido un error interno." });
};
