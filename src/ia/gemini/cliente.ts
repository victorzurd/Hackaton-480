const URL_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const MODELO_POR_DEFECTO = "gemini-3.5-flash-lite";
const TIEMPO_MAXIMO_MS = 30_000;

// Valores de ejemplo que no son una clave real.
const CLAVES_DE_EJEMPLO = [/^$/, /^replace-with/i, /^Api_Gemini$/];

export type MensajeGemini = {
  rol: "usuario" | "modelo";
  texto: string;
};

export type PeticionGemini = {
  instrucciones: string;
  mensajes: MensajeGemini[];
  temperatura?: number;
  maxTokensSalida?: number;
  // Si se indica, Gemini responde con JSON que sigue este esquema.
  esquemaJson?: object;
};

export type MotivoErrorGemini =
  | "sin_clave"
  | "tiempo_agotado"
  | "error_red"
  | "error_gemini"
  | "respuesta_bloqueada"
  | "respuesta_vacia";

export type ResultadoGemini =
  | { ok: true; texto: string }
  | { ok: false; motivo: MotivoErrorGemini; estado?: number };

// Para los tests: permiten simular Gemini sin llamar gogole
export type OpcionesCliente = {
  fetch?: typeof fetch;
  clave?: string;
  modelo?: string;
  tiempoMaximoMs?: number;
};

type RespuestaApi = {
  promptFeedback?: { blockReason?: string };
  candidates?: Array<{
    finishReason?: string;
    content?: { parts?: Array<{ text?: string }> };
  }>;
};

function claveValida(clave: string | undefined): clave is string {
  const limpia = clave?.trim() ?? "";
  return !CLAVES_DE_EJEMPLO.some((patron) => patron.test(limpia));
}

// Cuerpo de la petición a Gemini (igual con y sin streaming).
function cuerpoPeticion(peticion: PeticionGemini): string {
  return JSON.stringify({
    systemInstruction: { parts: [{ text: peticion.instrucciones }] },
    contents: peticion.mensajes.map((mensaje) => ({
      role: mensaje.rol === "usuario" ? "user" : "model",
      parts: [{ text: mensaje.texto }],
    })),
    generationConfig: {
      temperature: peticion.temperatura ?? 0.3,
      maxOutputTokens: peticion.maxTokensSalida ?? 1024,
      ...(peticion.esquemaJson && {
        responseMimeType: "application/json",
        responseJsonSchema: peticion.esquemaJson,
      }),
    },
  });
}

function motivoDeExcepcion(error: unknown): MotivoErrorGemini {
  const nombre = (error as { name?: string } | null)?.name;
  return nombre === "TimeoutError" || nombre === "AbortError" ? "tiempo_agotado" : "error_red";
}

function bloqueada(cuerpo: RespuestaApi): boolean {
  return Boolean(cuerpo.promptFeedback?.blockReason) || cuerpo.candidates?.[0]?.finishReason === "SAFETY";
}

function textoDe(cuerpo: RespuestaApi): string {
  return cuerpo.candidates?.[0]?.content?.parts?.map((parte) => parte.text ?? "").join("") ?? "";
}

type Preparada = { ok: true; url: string; init: RequestInit; peticionHttp: typeof fetch } | { ok: false; motivo: "sin_clave" };

function preparar(peticion: PeticionGemini, opciones: OpcionesCliente, metodo: string): Preparada {
  const clave = (opciones.clave ?? process.env.GEMINI_API_KEY)?.trim();
  if (!claveValida(clave)) return { ok: false, motivo: "sin_clave" };
  const modelo = opciones.modelo ?? (process.env.GEMINI_MODEL?.trim() || MODELO_POR_DEFECTO);
  return {
    ok: true,
    url: `${URL_BASE}/${encodeURIComponent(modelo)}:${metodo}`,
    peticionHttp: opciones.fetch ?? fetch,
    init: {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": clave },
      signal: AbortSignal.timeout(opciones.tiempoMaximoMs ?? TIEMPO_MAXIMO_MS),
      body: cuerpoPeticion(peticion),
    },
  };
}

export async function llamarGemini(
  peticion: PeticionGemini,
  opciones: OpcionesCliente = {},
): Promise<ResultadoGemini> {
  const preparada = preparar(peticion, opciones, "generateContent");
  if (!preparada.ok) return preparada;

  let respuesta: Response;
  try {
    respuesta = await preparada.peticionHttp(preparada.url, preparada.init);
  } catch (error) {
    return { ok: false, motivo: motivoDeExcepcion(error) };
  }

  if (!respuesta.ok) return { ok: false, motivo: "error_gemini", estado: respuesta.status };

  let cuerpo: RespuestaApi;
  try {
    cuerpo = (await respuesta.json()) as RespuestaApi;
  } catch {
    return { ok: false, motivo: "error_gemini", estado: respuesta.status };
  }

  if (bloqueada(cuerpo)) return { ok: false, motivo: "respuesta_bloqueada" };

  const texto = textoDe(cuerpo).trim();
  if (!texto) return { ok: false, motivo: "respuesta_vacia" };

  return { ok: true, texto };
}

/**
 * Igual que llamarGemini, pero Gemini envía la respuesta por partes (SSE) y `alTrozo`
 * recibe cada parte en cuanto llega. Al final devuelve el texto completo.
 * No filtra nada: usar solo a través de consultarIAEnStreaming (./index.ts).
 */
export async function llamarGeminiEnStreaming(
  peticion: PeticionGemini,
  opciones: OpcionesCliente,
  alTrozo: (texto: string) => void,
): Promise<ResultadoGemini> {
  const preparada = preparar(peticion, opciones, "streamGenerateContent?alt=sse");
  if (!preparada.ok) return preparada;

  let respuesta: Response;
  try {
    respuesta = await preparada.peticionHttp(preparada.url, preparada.init);
  } catch (error) {
    return { ok: false, motivo: motivoDeExcepcion(error) };
  }
  if (!respuesta.ok || !respuesta.body) return { ok: false, motivo: "error_gemini", estado: respuesta.status };

  // Cada evento SSE es una línea «data: {json}»; los eventos van separados por una línea en blanco.
  let texto = "";
  let pendiente = "";
  const decodificador = new TextDecoder();
  const procesar = (linea: string): boolean => {
    if (!linea.startsWith("data:")) return true;
    let cuerpo: RespuestaApi;
    try {
      cuerpo = JSON.parse(linea.slice(5)) as RespuestaApi;
    } catch {
      return true; // línea rota: se ignora
    }
    if (bloqueada(cuerpo)) return false;
    const trozo = textoDe(cuerpo);
    if (trozo) {
      texto += trozo;
      alTrozo(trozo);
    }
    return true;
  };

  try {
    for await (const datos of respuesta.body as unknown as AsyncIterable<Uint8Array>) {
      pendiente += decodificador.decode(datos, { stream: true });
      const lineas = pendiente.split(/\r?\n/);
      pendiente = lineas.pop() ?? "";
      for (const linea of lineas) {
        if (!procesar(linea)) return { ok: false, motivo: "respuesta_bloqueada" };
      }
    }
    if (!procesar(pendiente + decodificador.decode())) return { ok: false, motivo: "respuesta_bloqueada" };
  } catch (error) {
    return { ok: false, motivo: motivoDeExcepcion(error) };
  }

  texto = texto.trim();
  if (!texto) return { ok: false, motivo: "respuesta_vacia" };
  return { ok: true, texto };
}
