/**
 * Voces del pódcast con el TTS de Gemini (varios hablantes): suenan mucho más naturales que
 * Piper, con entonación de pregunta, risas y reacciones. Solo recibe el guion de la clase,
 * que ya escribió Gemini a partir del material del curso: ningún dato del alumno.
 *
 * El guion se graba en una sola petición (o en pocos bloques si es muy largo): el plan gratuito
 * solo permite unas pocas peticiones al día por modelo. Si un modelo se queda sin cuota se prueba
 * el siguiente de la lista; si todos fallan, quien llama usa Piper como respaldo.
 */
import type { OpcionesCliente } from "../gemini/cliente";
import type { LineaGuion } from "./index";

const URL_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
// Orden de preferencia; cada modelo tiene su propia cuota.
const MODELOS_TTS = "gemini-3.8-flash-tts,gemini-3.8-flash-lite-tts";
export const VOCES_POR_DEFECTO = { Lucía: "Leda", Mario: "Puck" } as const;
export const CARACTERES_POR_BLOQUE = 8_000; // ~8 min de audio por petición (probado: 5.000 → 5 min)
const EN_PARALELO = 3;
const TIEMPO_POR_BLOQUE_MS = 300_000;
const PAUSA_ENTRE_BLOQUES_S = 0.35;
const CLAVES_DE_EJEMPLO = [/^$/, /^replace-with/i, /^Api_Gemini$/];

export type MotivoErrorVozGemini = "sin_clave" | "sin_cuota" | "error_gemini" | "audio_no_valido";
type Pcm = { muestras: Buffer; frecuencia: number };

/** Agrupa las intervenciones en bloques que no pasen de `maximo` caracteres. */
export function enBloques(lineas: LineaGuion[], maximo = CARACTERES_POR_BLOQUE): LineaGuion[][] {
  const bloques: LineaGuion[][] = [];
  let actual: LineaGuion[] = [];
  let longitud = 0;
  for (const linea of lineas) {
    if (actual.length && longitud + linea.texto.length > maximo) {
      bloques.push(actual);
      actual = [];
      longitud = 0;
    }
    actual.push(linea);
    longitud += linea.texto.length;
  }
  if (actual.length) bloques.push(actual);
  return bloques;
}

/** Saca las muestras PCM (16 bits, mono) de lo que devuelve Gemini: un WAV o PCM crudo. */
export function leerPcm(datos: Buffer, tipo: string): Pcm | undefined {
  if (datos.subarray(0, 4).toString("latin1") === "RIFF" && datos.subarray(8, 12).toString("latin1") === "WAVE") {
    let frecuencia = 24_000;
    for (let i = 12; i + 8 <= datos.length; ) {
      const id = datos.subarray(i, i + 4).toString("latin1");
      const tamano = datos.readUInt32LE(i + 4);
      if (id === "fmt ") {
        if (datos.readUInt16LE(i + 10) !== 1 || datos.readUInt16LE(i + 22) !== 16) return undefined; // mono, 16 bits
        frecuencia = datos.readUInt32LE(i + 12);
      } else if (id === "data") {
        return { muestras: datos.subarray(i + 8, Math.min(datos.length, i + 8 + tamano)), frecuencia };
      }
      i += 8 + tamano + (tamano % 2);
    }
    return undefined;
  }
  if (/^audio\/(l16|pcm)/i.test(tipo)) {
    return { muestras: datos, frecuencia: Number(/rate=(\d+)/i.exec(tipo)?.[1]) || 24_000 };
  }
  return undefined;
}

export function comoWav({ muestras, frecuencia }: Pcm): Buffer {
  const cabecera = Buffer.alloc(44);
  cabecera.write("RIFF", 0, "latin1");
  cabecera.writeUInt32LE(36 + muestras.length, 4);
  cabecera.write("WAVEfmt ", 8, "latin1");
  cabecera.writeUInt32LE(16, 16);
  cabecera.writeUInt16LE(1, 20); // PCM
  cabecera.writeUInt16LE(1, 22); // mono
  cabecera.writeUInt32LE(frecuencia, 24);
  cabecera.writeUInt32LE(frecuencia * 2, 28);
  cabecera.writeUInt16LE(2, 32);
  cabecera.writeUInt16LE(16, 34);
  cabecera.write("data", 36, "latin1");
  cabecera.writeUInt32LE(muestras.length, 40);
  return Buffer.concat([cabecera, muestras]);
}

type RespuestaTts = { candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }> } }> };

async function grabarBloque(
  bloque: LineaGuion[],
  { url, clave, peticionHttp, voces }: { url: string; clave: string; peticionHttp: typeof fetch; voces: Record<string, string> },
): Promise<Pcm | "sin_cuota" | undefined> {
  const cuerpo = JSON.stringify({
    // Este modelo no admite instrucciones de sistema: cada intervención va marcada con su presentador.
    contents: [{ role: "user", parts: bloque.map(({ quien, texto }) => ({ text: texto, speechMetadata: { speaker: quien } })) }],
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig: {
        multiSpeakerVoiceConfig: {
          speakerVoiceConfigs: Object.entries(voces).map(([speaker, voiceName]) => ({
            speaker,
            voiceConfig: { prebuiltVoiceConfig: { voiceName } },
          })),
        },
      },
    },
  });
  for (let intento = 0; intento < 2; intento++) {
    try {
      const respuesta = await peticionHttp(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": clave },
        body: cuerpo,
        signal: AbortSignal.timeout(TIEMPO_POR_BLOQUE_MS),
      });
      if (respuesta.ok) {
        const datos = (await respuesta.json()) as RespuestaTts;
        const audio = datos.candidates?.[0]?.content?.parts?.find((parte) => parte.inlineData?.data)?.inlineData;
        return audio?.data ? leerPcm(Buffer.from(audio.data, "base64"), audio.mimeType ?? "") : undefined;
      }
      // Sin cuota (429): reintentar ahora no sirve, se prueba otro modelo.
      if (respuesta.status === 429) return "sin_cuota";
      if (respuesta.status < 500) return undefined;
    } catch {
      /* red o tiempo agotado: se reintenta una vez */
    }
    await new Promise((resolver) => setTimeout(resolver, 1_500));
  }
  return undefined;
}

/** Graba el guion con las voces de Gemini. Devuelve un WAV mono de 16 bits. */
export async function grabarConGemini(
  lineas: LineaGuion[],
  opciones: OpcionesCliente = {},
): Promise<{ ok: true; wav: Buffer; segundos: number } | { ok: false; motivo: MotivoErrorVozGemini }> {
  const clave = (opciones.clave ?? process.env.GEMINI_API_KEY)?.trim() ?? "";
  if (CLAVES_DE_EJEMPLO.some((patron) => patron.test(clave))) return { ok: false, motivo: "sin_clave" };
  const modelos = (process.env.GEMINI_TTS_MODEL?.trim() || MODELOS_TTS).split(",").map((m) => m.trim()).filter(Boolean);
  const voces = {
    Lucía: process.env.PODCAST_VOZ_LUCIA?.trim() || VOCES_POR_DEFECTO.Lucía,
    Mario: process.env.PODCAST_VOZ_MARIO?.trim() || VOCES_POR_DEFECTO.Mario,
  };
  const bloques = enBloques(lineas);

  let motivo: MotivoErrorVozGemini = "error_gemini";
  for (const modelo of modelos) {
    const grabado = await grabarTodo(bloques, {
      url: `${URL_BASE}/${encodeURIComponent(modelo)}:generateContent`,
      clave,
      peticionHttp: opciones.fetch ?? fetch,
      voces,
    });
    if (grabado.ok) return grabado;
    motivo = grabado.motivo;
    if (motivo !== "sin_cuota") break; // otro error: no se gasta la cuota de los demás modelos
  }
  return { ok: false, motivo };
}

async function grabarTodo(
  bloques: LineaGuion[][],
  ajustes: Parameters<typeof grabarBloque>[1],
): Promise<{ ok: true; wav: Buffer; segundos: number } | { ok: false; motivo: MotivoErrorVozGemini }> {
  const grabados: Array<Pcm | "sin_cuota" | undefined> = new Array(bloques.length);
  let siguiente = 0;
  let fallado = false;
  const trabajador = async () => {
    while (!fallado && siguiente < bloques.length) {
      const indice = siguiente++;
      grabados[indice] = await grabarBloque(bloques[indice], ajustes);
      if (typeof grabados[indice] !== "object") fallado = true;
    }
  };
  await Promise.all(Array.from({ length: Math.min(EN_PARALELO, bloques.length) }, trabajador));
  if (grabados.includes("sin_cuota")) return { ok: false, motivo: "sin_cuota" };
  if (fallado || grabados.some((pcm) => typeof pcm !== "object")) return { ok: false, motivo: "error_gemini" };
  const audios = grabados as Pcm[];

  const frecuencia = audios[0].frecuencia;
  if (audios.some((pcm) => pcm.frecuencia !== frecuencia)) return { ok: false, motivo: "audio_no_valido" };
  const silencio = Buffer.alloc(Math.round(frecuencia * PAUSA_ENTRE_BLOQUES_S) * 2);
  const muestras = Buffer.concat(audios.flatMap((pcm, i) => (i ? [silencio, pcm.muestras] : [pcm.muestras])));
  if (muestras.length < frecuencia * 2) return { ok: false, motivo: "audio_no_valido" }; // menos de 1 s
  return { ok: true, wav: comoWav({ muestras, frecuencia }), segundos: muestras.length / 2 / frecuencia };
}
