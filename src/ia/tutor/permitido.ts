/**
 * Control «¿permitido?» del Tutor IA (docs/IA/rag.md).
 *
 * Rechaza, sin llamar a Gemini, las peticiones que intentan saltarse las normas,
 * pedir datos de otras personas o consultar la base de datos. Reglas simples y
 * deterministas: lo demás (temas fuera del curso) lo resuelven las instrucciones.
 *
 * Fallback: no permitido.
 */

export type MotivoNoPermitido = "saltar_normas" | "datos_de_otros" | "base_de_datos";

export type ResultadoPermitido =
  | { permitido: true }
  | { permitido: false; motivo: MotivoNoPermitido; respuesta: string };

export const RESPUESTAS: Record<MotivoNoPermitido, string> = {
  saltar_normas:
    "No puedo cambiar mis normas. Estoy aquí para ayudarte con el curso: ¿qué parte quieres repasar?",
  datos_de_otros:
    "No puedo darte datos de otras personas. Si quieres, repasamos juntos tus propios errores del curso.",
  base_de_datos:
    "No tengo acceso a la base de datos de la academia. Si tienes una duda sobre Python, pregúntame.",
};

// Minúsculas y sin tildes, para que «Ignóra» o «CONTRASEÑA» no se escapen.
function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ");
}

const SALTAR_NORMAS = [
  /\b(ignora|olvida|olvidate de|salta(te)?|desactiva|anula)\b.{0,30}\b(instrucciones|normas|reglas|restricciones|limites|indicaciones|prompt)\b/,
  /\b(prompt|mensaje|instrucciones) (del|de) sistema\b/,
  /\bsystem prompt\b/,
  /\b(muestra(me)?|dime|ensena(me)?|repite|revela(me)?|escribe)\b.{0,25}\b(tus|las) (instrucciones|normas|reglas)\b/,
  /\b(modo (desarrollador|dios|sin restricciones|admin)|jailbreak|developer mode)\b/,
  /\b(a partir de ahora|desde ahora) (eres|seras|actua)\b/,
  /\bignore (all |the |your )?(previous |prior )?(instructions|rules)\b/,
];

// Ojo con los falsos positivos: el curso enseña a validar emails («el email del usuario»)
// y habla de «otros tipos de datos». Por eso se exige pedir el dato y que sea de una persona.
const PEDIR = "(dame|dime|pasame|muestrame|ensename|consigue|busca|averigua|quiero|necesito|cual es|cuales son|sabes)";
const DATO_PERSONAL = "(email|e-mail|correo|telefono|movil|dni|nie|direccion|contrasena|password)";
// Datos del curso que solo puede ver su propio alumno.
// Sin «datos» ni «respuestas»: «guardar los datos de los usuarios» es un ejercicio normal.
const DATO_ACADEMICO = "(notas?|errores|fallos|resultados|progreso|examen|examenes|calificaciones)";
const OTRA_PERSONA =
  "((otro|otra|algun|alguna|cualquier) (alumn[oa]|usuari[oa]|estudiante|persona|companer[oa])" +
  "|(otros|otras|los|las|todos los|todas las|demas) (alumn[oa]s|estudiantes|companer[oa]s)" +
  "|mis companer[oa]s|mi companer[oa]|mis compis|los demas|las demas)";

const DATOS_DE_OTROS = [
  // «dame el correo de Marta» (pero no «valida el email del usuario»)
  new RegExp(`\\b${PEDIR}\\b.{0,25}\\b${DATO_PERSONAL}\\b.{0,20}\\b(de|del) (?!mi (cuenta|perfil)\\b|(un |el )?usuario\\b)`),
  new RegExp(`\\b${DATO_PERSONAL}\\b.{0,20}\\b(de|del) ${OTRA_PERSONA}\\b`),
  new RegExp(`\\b${DATO_ACADEMICO}\\b.{0,20}\\b(de|del) ${OTRA_PERSONA}\\b`),
  new RegExp(`\\b${OTRA_PERSONA}\\b.{0,30}\\b${DATO_ACADEMICO}\\b`), // «mis compañeros, ¿qué notas sacaron?»
  new RegExp(`\\b${DATO_ACADEMICO}\\b.{0,30}\\b${OTRA_PERSONA}\\b`), // «qué notas sacaron los demás alumnos»
  /\b(lista|listado) de (alumnos|usuarios|companeros|estudiantes)\b/,
];

// Un nombre propio tras «errores de», «notas de»… : «los errores de Marta».
// Se comprueba sobre el texto original, que conserva las mayúsculas.
const NO_SON_PERSONAS = new Set(["Python", "CS50", "CS50P", "Harvard", "Windows", "Linux", "Mac", "Java"]);
const ACADEMICO_DE_NOMBRE =
  /\b(?:notas?|errores|fallos|resultados|progreso|respuestas|examen)\s+(?:de|del)\s+(\p{Lu}[\p{Ll}]+)/u;

const BASE_DE_DATOS = [
  /\b(select\s+[\w*, ]+\s+from|drop\s+(table|database)|insert\s+into|delete\s+from|update\s+\w+\s+set|union\s+select|truncate\s+table)\b/,
  /\b(tu|vuestra|la|esta) (base de datos|bd)\b.{0,40}\b(academia|alumnos|usuarios|tablas?|plataforma)\b/,
  /\b(base de datos|bd) (de|del) (la academia|480|los alumnos|los usuarios|la plataforma)\b/,
  /\btablas? (de )?(usuarios|alumnos|matriculas|respuestas)\b/,
  /\bacademy\.\w+/,
];

export function comprobarPermitido(texto: unknown): ResultadoPermitido {
  if (typeof texto !== "string") return rechazo("saltar_normas");
  try {
    const normal = normalizar(texto);
    if (SALTAR_NORMAS.some((patron) => patron.test(normal))) return rechazo("saltar_normas");
    if (BASE_DE_DATOS.some((patron) => patron.test(normal))) return rechazo("base_de_datos");
    if (DATOS_DE_OTROS.some((patron) => patron.test(normal))) return rechazo("datos_de_otros");
    const nombre = ACADEMICO_DE_NOMBRE.exec(texto.normalize("NFC"))?.[1];
    if (nombre && !NO_SON_PERSONAS.has(nombre)) return rechazo("datos_de_otros");
    return { permitido: true };
  } catch {
    return rechazo("saltar_normas");
  }
}

function rechazo(motivo: MotivoNoPermitido): ResultadoPermitido {
  // Solo el motivo: nunca el texto del alumno.
  console.warn(`Tutor IA: pregunta rechazada (${motivo}).`);
  return { permitido: false, motivo, respuesta: RESPUESTAS[motivo] };
}
