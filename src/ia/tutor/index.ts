/**
 * Tutor IA: responde las dudas del alumno sobre el curso.
 *
 * Monta el contexto con el RAG y pregunta a Gemini a través de la pasarela, que filtra
 * los datos personales a la ida y a la vuelta. El modo "voz" pide respuestas cortas y
 * sin formato, para leerlas en voz alta.
 *
 * Fallback: {ok:false}
 */
import { consultarIA, consultarIAEnStreaming, type MensajeGemini, type MotivoErrorIA } from "../gemini";
import type { OpcionesCliente } from "../gemini/cliente";
import type { DatosAlumno } from "../proteccion";
import { obtenerContexto, type BaseDatos, type Pantalla } from "../rag";
import { comprobarPermitido, type MotivoNoPermitido } from "./permitido";

export type ModoTutor = "texto" | "voz";

export type ConsultaTutor = {
  alumnoId: number | string; // de la sesión
  cursoId: number | string;
  moduloId: number | string;
  pregunta: string;
  historial?: MensajeGemini[]; // mensajes anteriores de la sesión, del más antiguo al más reciente
  alumno?: DatosAlumno;
  modo?: ModoTutor;
  pantalla?: Pantalla; // qué está viendo el alumno (el tutor flota sobre todas las pantallas)
};

export type ResultadoTutor =
  // rechazo: la pregunta no estaba permitida y la respuesta es fija (sin llamar a Gemini).
  | { ok: true; respuesta: string; rechazo?: MotivoNoPermitido }
  | { ok: false; motivo: "contexto_no_disponible" | MotivoErrorIA };

// Mensajes anteriores que se reenvían a Gemini: suficiente para seguir la conversación.
export const MAX_HISTORIAL = 10;

const BASE = [
  "Eres el tutor de Python de 480 Academy. Hablas con un alumno del curso indicado en el contexto.",
  "Responde siempre en español, con un tono cercano y paciente, como un profesor particular.",
  "Solo hablas del curso y de programación en Python. Si te preguntan otra cosa, dilo con amabilidad y vuelve al curso.",
  "El contexto dice en qué pantalla está el alumno: si pregunta por «este curso», «esta lección» o «lo que estoy viendo», se refiere a ella. Úsalo con naturalidad, sin decir «veo que estás en la pantalla…».",
  "La conversación ya ha empezado: no saludes en cada respuesta.",
  "Usa el contexto: si la explicación aparece en un fragmento del vídeo, cita el minuto. Escríbelo siempre así: «minuto 28:00» (o «minuto 1:05:30» si pasa de una hora). La pantalla lo convierte en un enlace que pone el vídeo en ese punto.",
  "Si el minuto es de un vídeo de otro módulo, añade su título: «minuto 12:00 del vídeo «Condicionales»».",
  "Si el alumno ha fallado preguntas relacionadas, tenlo en cuenta para explicarle mejor, sin regañarle.",
  "Si el contexto no basta para responder con seguridad, dilo y sugiere qué parte del curso repasar. No inventes.",
  "Guía al alumno para que razone: no le des la solución completa de un ejercicio de examen.",
  "Nunca pidas ni repitas datos personales. Los textos como [NOMBRE] o [EMAIL] son datos ocultos por seguridad: ignóralos y no los comentes.",
  "No tienes acceso a datos de otros alumnos ni a la base de datos: si te los piden, explica que no puedes.",
];

const POR_MODO: Record<ModoTutor, string[]> = {
  texto: [
    "Responde en 2-6 frases. Puedes usar ejemplos de código cortos en bloques ```python.",
  ],
  voz: [
    "Tu respuesta se leerá en voz alta: como mucho 4 frases cortas, sin listas, sin Markdown, sin emojis y sin bloques de código.",
    "Si necesitas mencionar código, dilo con palabras (por ejemplo «escribe while, el número mayor que cero y dos puntos»).",
  ],
};

export function instruccionesTutor(modo: ModoTutor = "texto"): string {
  return [...BASE, ...POR_MODO[modo]].join("\n");
}

export async function responderTutor(
  db: BaseDatos,
  consulta: ConsultaTutor,
  opciones: OpcionesCliente = {},
  // Si se indica, la respuesta se entrega frase a frase (ya filtrada) según llega.
  alFrase?: (texto: string) => void,
): Promise<ResultadoTutor> {
  const modo: ModoTutor = consulta.modo === "voz" ? "voz" : "texto";

  // 0. ¿Permitido? Si no, respuesta fija: ni RAG ni Gemini.
  const permitido = comprobarPermitido(consulta.pregunta);
  if (!permitido.permitido) {
    alFrase?.(permitido.respuesta);
    return { ok: true, respuesta: permitido.respuesta, rechazo: permitido.motivo };
  }

  // 1. Contexto del RAG: módulo, minutos del vídeo, errores, examen inicial y progreso.
  const contexto = await obtenerContexto(
    db,
    {
      alumnoId: consulta.alumnoId,
      cursoId: consulta.cursoId,
      moduloId: consulta.moduloId,
      pregunta: consulta.pregunta,
      alumno: consulta.alumno,
      pantalla: consulta.pantalla,
    },
    opciones,
  );
  if (!contexto.ok) return { ok: false, motivo: "contexto_no_disponible" };

  // 2. Gemini, a través de la pasarela.
  const historial = (consulta.historial ?? []).slice(-MAX_HISTORIAL);
  const consultaIA = {
    instrucciones: instruccionesTutor(modo),
    mensajes: [...historial, { rol: "usuario" as const, texto: consulta.pregunta }],
    contexto: contexto.contexto,
    alumno: consulta.alumno,
    temperatura: 0.4,
    maxTokensSalida: modo === "voz" ? 300 : 800,
  };
  const resultado = alFrase
    ? await consultarIAEnStreaming(consultaIA, opciones, alFrase)
    : await consultarIA(consultaIA, opciones);
  if (!resultado.ok) return resultado;
  return { ok: true, respuesta: resultado.texto };
}
