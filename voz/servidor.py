"""
Servicio de voz local del Tutor IA. Solo lo usa la API (red interna de Docker).

  GET  /salud      -> {"estado": "ok"}
  POST /hablar     {"texto": "..."}   -> audio/wav (Piper, castellano)
  POST /escuchar   audio WAV          -> {"texto": "..."} (whisper.cpp)

Solo usa la librería estándar: los modelos los ejecutan los programas en C++.
No guarda ni registra el audio ni el texto (los archivos temporales se borran al momento).
"""

import json
import os
import subprocess
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PIPER = "/opt/piper/piper"
WHISPER = "/usr/local/bin/whisper-cli"
MODELO_VOZ = "/modelos/voz.onnx"
MODELO_WHISPER = "/modelos/whisper.bin"
HILOS = str(max(1, min(4, os.cpu_count() or 1)))

MAX_TEXTO = 1000
MAX_AUDIO = 4 * 1024 * 1024  # WAV 16 kHz mono: ~2 min
TIEMPO_MAXIMO = 60

# Una síntesis y una transcripción a la vez: no saturar la CPU del portátil.
cerrojo_voz = threading.Lock()
cerrojo_transcripcion = threading.Lock()


def sintetizar(texto: str) -> bytes:
    with cerrojo_voz, tempfile.TemporaryDirectory() as carpeta:
        salida = os.path.join(carpeta, "voz.wav")
        subprocess.run(
            [
                PIPER, "--model", MODELO_VOZ, "--output_file", salida, "--quiet",
                # Un poco más pausada que por defecto: suena más natural.
                "--length_scale", "1.05", "--noise_scale", "0.6", "--noise_w", "0.8",
                "--sentence_silence", "0.25",
            ],
            input=texto.encode("utf-8"),
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=TIEMPO_MAXIMO,
            check=True,
        )
        with open(salida, "rb") as archivo:
            return archivo.read()


def transcribir(audio: bytes) -> str:
    with cerrojo_transcripcion, tempfile.TemporaryDirectory() as carpeta:
        entrada = os.path.join(carpeta, "entrada.wav")
        with open(entrada, "wb") as archivo:
            archivo.write(audio)
        resultado = subprocess.run(
            [WHISPER, "-m", MODELO_WHISPER, "-f", entrada, "-l", "es", "-t", HILOS, "-nt", "-np"],
            capture_output=True,
            timeout=TIEMPO_MAXIMO,
            check=True,
        )
        texto = resultado.stdout.decode("utf-8", errors="ignore")
        return " ".join(linea.strip() for linea in texto.splitlines() if linea.strip())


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
            self.json(200, {"estado": "ok"})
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
                self.responder(200, sintetizar(texto.strip()), "audio/wav")
            elif self.path == "/escuchar":
                audio = self.leer_cuerpo(MAX_AUDIO)
                if audio is None or not es_wav(audio):
                    self.json(400, {"error": "audio_no_valido"})
                    return
                self.json(200, {"texto": transcribir(audio)})
            else:
                self.json(404, {"error": "no_encontrado"})
        except Exception as error:  # nunca se registra el contenido
            print(f"Voz: error interno ({type(error).__name__})", flush=True)
            self.json(500, {"error": "error_interno"})


if __name__ == "__main__":
    print("Servicio de voz escuchando en el puerto 5000.", flush=True)
    ThreadingHTTPServer(("0.0.0.0", 5000), Manejador).serve_forever()
