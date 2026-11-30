/**
 * Voz local del Tutor IA (servicio `voz` en nuestro servidor: Piper + whisper.cpp).
 *
 * - grabarFrase(): graba el micrófono hasta que el alumno deja de hablar y devuelve
 *   un WAV de 16 kHz mono (el formato que espera whisper.cpp, sin ffmpeg).
 * - Locutor: lee el texto frase a frase con la voz en castellano de Piper.
 *
 * El audio solo viaja a nuestro servidor, que no lo guarda.
 */

const MUESTREO = 16_000;
// El nivel de entrada cambia mucho entre micrófonos y navegadores. Mantener el
// umbral bajo evita que una voz real se descarte por tener poca ganancia.
const UMBRAL_VOZ = 0.0007;
const UMBRAL_SENAL = 0.00008;
const SILENCIO_FINAL_MS = 2_000; // pausa tras hablar que da la frase por terminada
const ESPERA_MAXIMA_MS = 12_000; // da más tiempo para empezar a hablar
const DURACION_MAXIMA_MS = 30_000;

let contextoCompartido: AudioContext | null = null;

function obtenerContextoAudio(): AudioContext {
  const compatible = window as typeof window & { webkitAudioContext?: typeof AudioContext };
  const Constructor = window.AudioContext ?? compatible.webkitAudioContext;
  if (!Constructor) throw new DOMException("Web Audio no está disponible.", "NotSupportedError");
  if (!contextoCompartido || contextoCompartido.state === "closed") {
    contextoCompartido = new Constructor();
  }
  return contextoCompartido;
}

/** Activa Web Audio durante el gesto del usuario, antes de iniciar la llamada por voz. */
export function activarCapturaVoz(): void {
  try {
    const contexto = obtenerContextoAudio();
    if (contexto.state === "suspended") void contexto.resume().catch(() => undefined);
  } catch {
    // grabarFrase devolverá un error más claro cuando se intente captar audio.
  }
}

/** Convierte los errores habituales de captura en indicaciones útiles para el alumno. */
export function mensajeErrorMicrofono(error: unknown): string {
  const nombre = error instanceof DOMException ? error.name : "";
  if (nombre === "NotAllowedError" || nombre === "SecurityError") {
    return "El navegador o Windows ha bloqueado el micrófono. Permite su uso para este sitio y vuelve a intentarlo.";
  }
  if (nombre === "NotFoundError" || nombre === "DevicesNotFoundError") {
    return "No se encuentra un micrófono disponible. Conecta uno o selecciona otro dispositivo.";
  }
  if (nombre === "NotReadableError" || nombre === "TrackStartError") {
    return "No se puede acceder al micrófono. Comprueba que otra aplicación no lo esté usando.";
  }
  if (nombre === "NotSupportedError") {
    return "Este navegador no puede iniciar la captura de audio. Actualízalo o responde por escrito.";
  }
  return "No se pudo iniciar el micrófono. Comprueba el dispositivo y sus permisos, y vuelve a intentarlo.";
}

export type Grabacion = {
  /** WAV o null si el micrófono no entregó audio (o se canceló). */
  resultado: Promise<Blob | null>;
  /** Termina ya y devuelve lo grabado, aunque el detector no haya marcado voz. */
  parar(): void;
  /** Descarta la grabación. */
  cancelar(): void;
};

export type OpcionesGrabacion = {
  /** Se llama al detectar que empieza a hablar. */
  alHablar?: () => void;
  /** Volumen 0-1, para animar la mascota. */
  alVolumen?: (nivel: number) => void;
};

export async function grabarFrase(opciones: OpcionesGrabacion = {}): Promise<Grabacion> {
  // Crear y reactivar AudioContext antes de esperar getUserMedia mantiene el
  // gesto que exige Safari y otros navegadores con políticas de reproducción.
  const contexto = obtenerContextoAudio();
  if (contexto.state === "suspended") await contexto.resume();
  const flujo = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true },
  });
  const fuente = contexto.createMediaStreamSource(flujo);
  // ScriptProcessor está obsoleto pero funciona en todos los navegadores y basta aquí.
  const procesador = contexto.createScriptProcessor(4096, 1, 1);
  const trozos: Float32Array[] = [];
  const salidaSilenciosa = contexto.createGain();
  salidaSilenciosa.gain.value = 0;
  const inicio = performance.now();
  let haHablado = false;
  let haySenal = false;
  let ultimaVoz = 0;
  let terminado = false;
  let resolver!: (blob: Blob | null) => void;
  const resultado = new Promise<Blob | null>((r) => (resolver = r));

  function terminar(guardar: boolean, forzarAudio = false): void {
    if (terminado) return;
    terminado = true;
    procesador.disconnect();
    fuente.disconnect();
    salidaSilenciosa.disconnect();
    flujo.getTracks().forEach((pista) => pista.stop());
    const debeEnviar = guardar && trozos.length > 0 && (forzarAudio || haySenal);
    resolver(debeEnviar ? codificarWav(unir(trozos), contexto.sampleRate) : null);
  }

  procesador.onaudioprocess = (evento) => {
    if (terminado) return;
    const datos = evento.inputBuffer.getChannelData(0);
    trozos.push(new Float32Array(datos));
    let suma = 0;
    for (let i = 0; i < datos.length; i++) suma += datos[i] * datos[i];
    const nivel = Math.sqrt(suma / datos.length);
    opciones.alVolumen?.(Math.min(1, nivel * 12));
    if (nivel > UMBRAL_SENAL) haySenal = true;
    const ahora = performance.now();
    if (nivel > UMBRAL_VOZ) {
      if (!haHablado) opciones.alHablar?.();
      haHablado = true;
      ultimaVoz = ahora;
    }
    if (haHablado && ahora - ultimaVoz > SILENCIO_FINAL_MS) terminar(true);
    else if (!haHablado && ahora - inicio > ESPERA_MAXIMA_MS) terminar(haySenal);
    else if (ahora - inicio > DURACION_MAXIMA_MS) terminar(true);
  };
  fuente.connect(procesador);
  procesador.connect(salidaSilenciosa);
  salidaSilenciosa.connect(contexto.destination); // procesa el audio sin reproducir el micrófono

  return { resultado, parar: () => terminar(true, true), cancelar: () => terminar(false) };
}

function unir(trozos: Float32Array[]): Float32Array {
  const total = new Float32Array(trozos.reduce((n, t) => n + t.length, 0));
  let posicion = 0;
  for (const trozo of trozos) {
    total.set(trozo, posicion);
    posicion += trozo.length;
  }
  return total;
}

// Reduce a 16 kHz (media de cada tramo) y escribe un WAV PCM de 16 bits.
function codificarWav(muestras: Float32Array, muestreoOriginal: number): Blob {
  const factor = muestreoOriginal / MUESTREO;
  const longitud = Math.floor(muestras.length / factor);
  const pcm = new Int16Array(longitud);
  let pico = 0;
  for (const muestra of muestras) pico = Math.max(pico, Math.abs(muestra));
  // Sube la señal de voz lejana, con un límite para no disparar el ruido de fondo.
  const ganancia = pico > 0 ? Math.min(12, 0.7 / pico) : 1;
  for (let i = 0; i < longitud; i++) {
    const desde = Math.floor(i * factor);
    const hasta = Math.min(muestras.length, Math.floor((i + 1) * factor));
    let suma = 0;
    for (let j = desde; j < hasta; j++) suma += muestras[j];
    const valor = Math.max(-1, Math.min(1, (suma / Math.max(1, hasta - desde)) * ganancia));
    pcm[i] = valor < 0 ? valor * 0x8000 : valor * 0x7fff;
  }
  const cabecera = new DataView(new ArrayBuffer(44));
  const texto = (posicion: number, valor: string) =>
    [...valor].forEach((letra, i) => cabecera.setUint8(posicion + i, letra.charCodeAt(0)));
  texto(0, "RIFF");
  cabecera.setUint32(4, 36 + pcm.byteLength, true);
  texto(8, "WAVE");
  texto(12, "fmt ");
  cabecera.setUint32(16, 16, true);
  cabecera.setUint16(20, 1, true); // PCM
  cabecera.setUint16(22, 1, true); // mono
  cabecera.setUint32(24, MUESTREO, true);
  cabecera.setUint32(28, MUESTREO * 2, true);
  cabecera.setUint16(32, 2, true);
  cabecera.setUint16(34, 16, true);
  texto(36, "data");
  cabecera.setUint32(40, pcm.byteLength, true);
  return new Blob([cabecera, pcm], { type: "audio/wav" });
}

/** Divide el texto en frases cortas: el audio de la primera llega antes. */
export function dividirEnFrases(texto: string, maximo = 400): string[] {
  const frases = texto.match(/[^.!?;:]+[.!?;:]*/g) ?? [texto];
  const resultado: string[] = [];
  for (const frase of frases.map((f) => f.trim()).filter(Boolean)) {
    if (frase.length <= maximo) resultado.push(frase);
    else for (let i = 0; i < frase.length; i += maximo) resultado.push(frase.slice(i, i + maximo));
  }
  return resultado;
}

/**
 * Lee frases con la voz de Piper. Pide el audio de la siguiente mientras suena la actual.
 * `pedirAudio` devuelve el WAV de una frase (o lanza si el servicio falla).
 */
export type ColaVoz = {
  anadir(frase: string): void;
  cerrar(): Promise<boolean>;
};

export class Locutor {
  private reproductor = new Audio();
  private turno = 0;
  private despertarCola: (() => void) | null = null;

  constructor(private pedirAudio: (frase: string) => Promise<Blob>) {}

  /**
   * Devuelve true si se leyó entero; false si se interrumpió o falló.
   * `alEmpezar` se llama cuando empieza a sonar la primera frase (p. ej. para animar la mascota).
   */
  leer(frases: string[], alEmpezar?: () => void): Promise<boolean> {
    const cola = this.cola(alEmpezar);
    frases.forEach((frase) => cola.anadir(frase));
    return cola.cerrar();
  }

  /**
   * Lee frases según van llegando (p. ej. mientras el tutor escribe la respuesta).
   * Cada frase pide su audio al añadirla y suena en orden. `cerrar()` indica que no
   * llegarán más y devuelve true si se leyó todo; false si se interrumpió o falló.
   * `alEmpezar` se llama una vez, cuando empieza a sonar la primera frase.
   */
  cola(alEmpezar?: () => void): ColaVoz {
    const turno = ++this.turno;
    const audios: Promise<Blob>[] = [];
    let cerrada = false;
    let despertar: (() => void) | null = null;
    const avisar = () => {
      despertar?.();
      despertar = null;
    };

    const reproduccion = (async () => {
      try {
        for (let i = 0; ; i++) {
          while (i >= audios.length && !cerrada && turno === this.turno) {
            await new Promise<void>((resolver) => (despertar = resolver));
          }
          if (turno !== this.turno) return false;
          if (i >= audios.length) return true;
          const audio = await audios[i];
          if (turno !== this.turno) return false;
          const url = URL.createObjectURL(audio);
          if (i === 0) alEmpezar?.();
          try {
            await this.reproducir(url, turno);
          } finally {
            URL.revokeObjectURL(url);
          }
        }
      } catch {
        return false;
      }
    })();
    this.despertarCola = avisar;

    return {
      anadir: (frase) => {
        if (cerrada || turno !== this.turno) return;
        const audio = this.pedirAudio(frase);
        audio.catch(() => undefined); // el fallo se trata al reproducirla
        audios.push(audio);
        avisar();
      },
      cerrar: () => {
        cerrada = true;
        avisar();
        return reproduccion;
      },
    };
  }

  private reproducir(url: string, turno: number): Promise<void> {
    return new Promise((resolver, rechazar) => {
      const fin = () => {
        this.reproductor.onended = this.reproductor.onerror = this.reproductor.onpause = null;
        resolver();
      };
      this.reproductor.onended = fin;
      this.reproductor.onpause = () => turno !== this.turno && fin();
      this.reproductor.onerror = () => rechazar(new Error("audio"));
      this.reproductor.src = url;
      this.reproductor.play().catch(rechazar);
    });
  }

  callar(): void {
    this.turno++;
    this.reproductor.pause();
    this.despertarCola?.(); // una cola esperando frases termina ya
    this.despertarCola = null;
  }
}
