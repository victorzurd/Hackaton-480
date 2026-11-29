/**
 * Citas de minutos en las respuestas del Tutor IA: «minuto 37:00» o
 * «minuto 12:00 del vídeo «Condicionales»». La pantalla las convierte en enlaces que
 * ponen el vídeo en ese punto. Sin DOM: se puede probar con node:test.
 */

export type VideoCurso = { contenidoId: string; titulo: string; modulo: string; actual: boolean };

export type Cita = {
  texto: string; // lo que se muestra como enlace
  inicio: number; // posición en el texto
  segundos: number;
  video?: string; // título del vídeo, si lo dice
};

// «minuto(s) 37:00», «37:00 del vídeo», «minuto 1:05:30 del vídeo «Bucles»». Una hora
// suelta («a las 10:30») no cuenta: hace falta «minuto» o «del vídeo».
const CITA =
  /(minutos?\s+)?\b(\d{1,2}:[0-5]\d(?::[0-5]\d)?)\b(\s+del\s+v[ií]deo(?:\s+(?:de\s+)?«([^»\n]{1,160})»)?)?/gi;

export function aSegundos(marca: string): number {
  return marca.split(":").reduce((total, parte) => total * 60 + Number(parte), 0);
}

export function buscarCitas(texto: string): Cita[] {
  const citas: Cita[] = [];
  for (const m of texto.matchAll(CITA)) {
    if (!m[1] && !m[3]) continue;
    citas.push({ texto: m[0], inicio: m.index ?? 0, segundos: aSegundos(m[2]), ...(m[4] ? { video: m[4].trim() } : {}) });
  }
  return citas;
}

const normalizar = (texto: string) =>
  texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

/** El vídeo citado: por su título (o el de su módulo); si no lo dice, el del módulo actual. */
export function elegirVideo(videos: VideoCurso[], titulo?: string): VideoCurso | undefined {
  if (titulo) {
    const buscado = normalizar(titulo);
    const encontrado = videos.find((v) => normalizar(v.titulo) === buscado || normalizar(v.modulo) === buscado);
    if (encontrado) return encontrado;
  }
  return videos.find((v) => v.actual) ?? (videos.length === 1 ? videos[0] : undefined);
}

/** Para leerlo en voz alta: «minuto 37:00» → «minuto 37», «1:05:30» → «1 hora, 5 minutos y 30 segundos». */
export function minutosParaLeer(texto: string): string {
  return texto.replace(/\b(\d{1,2}):([0-5]\d)(?::([0-5]\d))?\b/g, (_, a: string, b: string, c?: string) => {
    const [h, m, s] = c === undefined ? [0, Number(a), Number(b)] : [Number(a), Number(b), Number(c)];
    const partes = [
      h ? `${h} ${h === 1 ? "hora" : "horas"}` : "",
      h ? (m ? `${m} minutos` : "") : String(m),
      s ? `${s} segundos` : "",
    ].filter(Boolean);
    return partes.length > 1 ? `${partes.slice(0, -1).join(", ")} y ${partes.at(-1)}` : partes[0] ?? "0";
  });
}
