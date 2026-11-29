"""
Servicio de voz local del Tutor IA. Solo lo usa la API (red interna de Docker).

  GET  /salud      -> {"estado": "ok"}
  POST /hablar     {"texto": "..."}   -> audio/wav (Piper, castellano)
  POST /escuchar   audio WAV          -> {"texto": "..."} (whisper.cpp)
  POST /podcast    {"lineas": [{"voz": 0|1, "texto": "..."}]} -> audio/mpeg
                   Pódcast a dos voces (0 = él, 1 = ella) con la voz sharvard. Cabecera X-Duracion.

Los dos modelos se cargan UNA vez al arrancar y se quedan en memoria:
- Piper corre como un proceso fijo que lee frases por stdin (--json-input).
- whisper.cpp corre como `whisper-server`, solo en 127.0.0.1 dentro del contenedor.
Así cada frase no paga la carga del modelo.

Solo usa la librería estándar: los modelos los ejecutan los programas en C++.
No guarda ni registra el audio ni el texto (los archivos temporales se borran al momento).
"""

import io
import json
import os
import re
import selectors
import shutil
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.request
import uuid
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PIPER = "/opt/piper/piper"
WHISPER_SERVER = "/usr/local/bin/whisper-server"
MODELO_VOZ = "/modelos/voz.onnx"
MODELO_PODCAST = "/modelos/podcast.onnx"  # dos hablantes: 0 hombre, 1 mujer
LAME = "/usr/bin/lame"
MODELO_WHISPER = "/modelos/whisper.bin"
HILOS = str(max(1, min(4, os.cpu_count() or 1)))
PUERTO_WHISPER = 8081
# Decodificación voraz y contexto de audio reducido (~15 s): transcribe el doble de rápido
# con la misma calidad en preguntas cortas. Por eso el audio se trocea en partes de 14 s.
AJUSTES_WHISPER = ["-bs", "1", "-bo", "1", "-ac", "768"]
SEGUNDOS_POR_TROZO = 14

MAX_TEXTO = 1000
MAX_AUDIO = 4 * 1024 * 1024  # WAV 16 kHz mono: ~2 min
TIEMPO_MAXIMO = 60
MAX_LINEAS_PODCAST = 150
MAX_TEXTO_PODCAST = 40_000  # ~12 min de audio
MAX_WAV_PODCAST = 80 * 1024 * 1024  # ~25 min de WAV a 24 kHz
PAUSA_ENTRE_TURNOS = 0.35  # segundos de silencio al cambiar de voz


# Pronunciación: Piper lee con reglas del castellano y «Python» sonaría «pitón».
# Antes de leer, cada palabra se cambia por cómo se dice (solo el audio; el texto no cambia).
# Para añadir una, escríbela como se pronunciaría en castellano (z = la z de España).
PRONUNCIACION = {
    "python": "páizon",
    "print": "prínt",
    "input": "ínput",
    "while": "guáil",
    "true": "trú",
    "false": "fóls",
    "none": "nán",
    "return": "ritérn",
    "range": "réinch",
    "string": "estrín",
    "strings": "estríns",
    "break": "bréik",
    "try": "trái",
    "except": "eksépt",
    "append": "apénd",
    "len": "len",
    "elif": "élif",
    "def": "def",
    "pytest": "páitest",
    "github": "guíjab",
    "vs code": "uve ese cóud",
}
_PALABRAS = re.compile(
    r"(?<![\w])(" + "|".join(sorted(map(re.escape, PRONUNCIACION), key=len, reverse=True)) + r")(?![\w])",
    re.IGNORECASE,
)


def pronunciar(texto: str) -> str:
    return _PALABRAS.sub(lambda m: PRONUNCIACION[m.group(1).lower()], texto)


class Piper:
    """Proceso de Piper siempre abierto: una línea JSON por frase, devuelve la ruta del WAV."""

    def __init__(self, modelo: str) -> None:
        self.modelo = modelo
        self.cerrojo = threading.Lock()  # una síntesis a la vez: no saturar la CPU
        self.proceso: subprocess.Popen | None = None

    def arrancar(self) -> None:
        self.proceso = subprocess.Popen(
            [
                PIPER, "--model", self.modelo, "--json-input", "--quiet",
                # Un poco más pausada que por defecto: suena más natural.
                "--length_scale", "1.05", "--noise_scale", "0.6", "--noise_w", "0.8",
                "--sentence_silence", "0.25",
            ],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
        )

    def sintetizar(self, texto: str, hablante: int | None = None) -> bytes:
        texto = pronunciar(texto)
        with self.cerrojo:
            if self.proceso is None or self.proceso.poll() is not None:
                self.arrancar()
            carpeta = tempfile.mkdtemp()
            salida = os.path.join(carpeta, "voz.wav")
            try:
                peticion = {"text": texto, "output_file": salida}
                if hablante is not None:
                    peticion["speaker_id"] = hablante
                linea = json.dumps(peticion, ensure_ascii=False) + "\n"
                self.proceso.stdin.write(linea.encode("utf-8"))
                self.proceso.stdin.flush()
                # Piper escribe la ruta del WAV en stdout cuando lo ha terminado.
                if not self.esperar_linea(TIEMPO_MAXIMO):
                    self.proceso.kill()  # colgado: se reinicia en la siguiente
                    raise TimeoutError("piper")
                with open(salida, "rb") as archivo:
                    return archivo.read()
            finally:
                shutil.rmtree(carpeta, ignore_errors=True)

    def esperar_linea(self, segundos: float) -> bool:
        selector = selectors.DefaultSelector()
        selector.register(self.proceso.stdout, selectors.EVENT_READ)
        try:
            if not selector.select(segundos):
                return False
            return bool(self.proceso.stdout.readline())
        finally:
            selector.close()


class Whisper:
    """whisper-server con el modelo cargado; solo escucha dentro del contenedor."""

    def __init__(self) -> None:
        self.cerrojo = threading.Lock()  # una transcripción a la vez
        self.proceso: subprocess.Popen | None = None

    def arrancar(self) -> None:
        self.proceso = subprocess.Popen(
            [
                WHISPER_SERVER, "-m", MODELO_WHISPER, "-l", "es", "-t", HILOS,
                "--host", "127.0.0.1", "--port", str(PUERTO_WHISPER), *AJUSTES_WHISPER,
            ],
            # Sin su salida: incluye lo transcrito, que pueden ser datos personales.
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        for _ in range(120):  # el modelo tarda un poco en cargar
            if self.listo():
                return
            time.sleep(0.25)

    def listo(self) -> bool:
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{PUERTO_WHISPER}/", timeout=1)
            return True
        except urllib.error.HTTPError:
            return True  # responde: está en marcha
        except OSError:
            return False

    def transcribir(self, audio: bytes) -> str:
        with self.cerrojo:
            if self.proceso is None or self.proceso.poll() is not None:
                self.arrancar()
            return " ".join(filter(None, (self.transcribir_trozo(trozo) for trozo in trocear(audio))))

    def transcribir_trozo(self, audio: bytes) -> str:
        limite = uuid.uuid4().hex
        campos = [
            ("response_format", b"json"),
            ("temperature", b"0.0"),
        ]
        partes = [
            f'--{limite}\r\nContent-Disposition: form-data; name="{nombre}"\r\n\r\n'.encode() + valor + b"\r\n"
            for nombre, valor in campos
        ]
        partes.append(
            f'--{limite}\r\nContent-Disposition: form-data; name="file"; filename="audio.wav"\r\n'
            "Content-Type: audio/wav\r\n\r\n".encode() + audio + b"\r\n"
        )
        cuerpo = b"".join(partes) + f"--{limite}--\r\n".encode()
        peticion = urllib.request.Request(
            f"http://127.0.0.1:{PUERTO_WHISPER}/inference",
            data=cuerpo,
            headers={"Content-Type": f"multipart/form-data; boundary={limite}"},
        )
        with urllib.request.urlopen(peticion, timeout=TIEMPO_MAXIMO) as respuesta:
            texto = json.loads(respuesta.read().decode("utf-8")).get("text", "")
        return " ".join(linea.strip() for linea in texto.splitlines() if linea.strip())


piper = Piper(MODELO_VOZ)
piper_podcast = Piper(MODELO_PODCAST)


def generar_podcast(lineas: list[dict]) -> tuple[bytes, int]:
    """Lee el guion con las dos voces, une los trozos con una pausa y lo pasa a MP3."""
    marcos: list[bytes] = []
    parametros = None
    for linea in lineas:
        wav = piper_podcast.sintetizar(" ".join(linea["texto"].split()), linea["voz"])
        with wave.open(io.BytesIO(wav)) as entrada:
            parametros = parametros or entrada.getparams()
            if marcos:
                marcos.append(b"\0" * int(parametros.framerate * PAUSA_ENTRE_TURNOS) * parametros.sampwidth)
            marcos.append(entrada.readframes(entrada.getnframes()))
    carpeta = tempfile.mkdtemp()
    try:
        entrada_wav = os.path.join(carpeta, "podcast.wav")
        salida_mp3 = os.path.join(carpeta, "podcast.mp3")
        with wave.open(entrada_wav, "wb") as escritura:
            escritura.setparams(parametros)
            for marco in marcos:
                escritura.writeframes(marco)
            duracion = round(escritura.getnframes() / parametros.framerate)
        return codificar_mp3(entrada_wav, salida_mp3), duracion
    finally:
        shutil.rmtree(carpeta, ignore_errors=True)


def codificar_mp3(entrada_wav: str, salida_mp3: str) -> bytes:
    # MP3 mono a 64 kbps: ~0,5 MB por minuto, suficiente para voz.
    subprocess.run([LAME, "--quiet", "-m", "m", "-b", "64", entrada_wav, salida_mp3],
                   check=True, timeout=300, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    with open(salida_mp3, "rb") as archivo:
        return archivo.read()


def wav_a_mp3(audio: bytes) -> tuple[bytes, int]:
    """Pasa a MP3 un WAV ya hecho (el pódcast con las voces de Gemini)."""
    with wave.open(io.BytesIO(audio)) as entrada:
        duracion = round(entrada.getnframes() / entrada.getframerate())
    carpeta = tempfile.mkdtemp()
    try:
        entrada_wav = os.path.join(carpeta, "podcast.wav")
        with open(entrada_wav, "wb") as archivo:
            archivo.write(audio)
        return codificar_mp3(entrada_wav, os.path.join(carpeta, "podcast.mp3")), duracion
    finally:
        shutil.rmtree(carpeta, ignore_errors=True)


def lineas_validas(datos) -> list[dict] | None:
    lineas = datos.get("lineas") if isinstance(datos, dict) else None
    if not isinstance(lineas, list) or not 0 < len(lineas) <= MAX_LINEAS_PODCAST:
        return None
    total = 0
    for linea in lineas:
        if not isinstance(linea, dict) or linea.get("voz") not in (0, 1):
            return None
        texto = linea.get("texto")
        if not isinstance(texto, str) or not texto.strip() or len(texto) > MAX_TEXTO:
            return None
        total += len(texto)
    return lineas if total <= MAX_TEXTO_PODCAST else None
whisper = Whisper()


def trocear(audio: bytes) -> list[bytes]:
    """Divide un WAV en trozos de SEGUNDOS_POR_TROZO (si no se puede leer, lo deja entero)."""
    try:
        with wave.open(io.BytesIO(audio)) as entrada:
            parametros = entrada.getparams()
            por_trozo = parametros.framerate * SEGUNDOS_POR_TROZO
            if parametros.nframes <= por_trozo:
                return [audio]
            trozos = []
            while marcos := entrada.readframes(por_trozo):
                salida = io.BytesIO()
                with wave.open(salida, "wb") as escritura:
                    escritura.setparams(parametros)
                    escritura.writeframes(marcos)
                trozos.append(salida.getvalue())
            return trozos
    except (wave.Error, EOFError):
        return [audio]


def es_wav(audio: bytes) -> bool:
    return len(audio) > 44 and audio[:4] == b"RIFF" and audio[8:12] == b"WAVE"


class Manejador(BaseHTTPRequestHandler):
    def log_message(self, *_):  # sin logs de peticiones: pueden ser datos personales
        pass

    def responder(self, codigo: int, cuerpo: bytes, tipo: str) -> None:
        self.send_response(codigo)
        self.send_header("Content-Type", tipo)
        self.send_header("Content-Length", str(len(cuerpo)))
        self.end_headers()
        self.wfile.write(cuerpo)

    def json(self, codigo: int, datos: dict) -> None:
        self.responder(codigo, json.dumps(datos, ensure_ascii=False).encode("utf-8"), "application/json")

    def leer_cuerpo(self, maximo: int) -> bytes | None:
        longitud = int(self.headers.get("Content-Length") or 0)
        if longitud <= 0 or longitud > maximo:
            return None
        return self.rfile.read(longitud)

    def do_GET(self):
        if self.path == "/salud":
            vivos = piper.proceso is not None and piper.proceso.poll() is None and whisper.listo()
            self.json(200 if vivos else 503, {"estado": "ok" if vivos else "arrancando"})
        else:
            self.json(404, {"error": "no_encontrado"})

    def do_POST(self):
        try:
            if self.path == "/hablar":
                cuerpo = self.leer_cuerpo(MAX_TEXTO * 4 + 100)
                texto = json.loads(cuerpo.decode("utf-8")).get("texto") if cuerpo else None
                if not isinstance(texto, str) or not texto.strip() or len(texto) > MAX_TEXTO:
                    self.json(400, {"error": "texto_no_valido"})
                    return
                # Una sola línea: Piper lee una frase por línea.
                self.responder(200, piper.sintetizar(" ".join(texto.split())), "audio/wav")
            elif self.path == "/escuchar":
                audio = self.leer_cuerpo(MAX_AUDIO)
                if audio is None or not es_wav(audio):
                    self.json(400, {"error": "audio_no_valido"})
                    return
                self.json(200, {"texto": whisper.transcribir(audio)})
            elif self.path == "/podcast":
                cuerpo = self.leer_cuerpo(MAX_TEXTO_PODCAST * 4 + 20_000)
                lineas = lineas_validas(json.loads(cuerpo.decode("utf-8"))) if cuerpo else None
                if lineas is None:
                    self.json(400, {"error": "guion_no_valido"})
                    return
                self.mp3(*generar_podcast(lineas))
            elif self.path == "/mp3":
                audio = self.leer_cuerpo(MAX_WAV_PODCAST)
                if audio is None or not es_wav(audio):
                    self.json(400, {"error": "audio_no_valido"})
                    return
                self.mp3(*wav_a_mp3(audio))
            else:
                self.json(404, {"error": "no_encontrado"})
        except Exception as error:  # nunca se registra el contenido
            print(f"Voz: error interno ({type(error).__name__})", flush=True)
            self.json(500, {"error": "error_interno"})

    def mp3(self, audio: bytes, duracion: int) -> None:
        self.send_response(200)
        self.send_header("Content-Type", "audio/mpeg")
        self.send_header("Content-Length", str(len(audio)))
        self.send_header("X-Duracion", str(duracion))
        self.end_headers()
        self.wfile.write(audio)


if __name__ == "__main__":
    piper.arrancar()
    piper_podcast.arrancar()
    whisper.arrancar()
    print("Servicio de voz escuchando en el puerto 5000 (modelos cargados).", flush=True)
    ThreadingHTTPServer(("0.0.0.0", 5000), Manejador).serve_forever()
