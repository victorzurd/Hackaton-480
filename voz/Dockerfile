# Servicio de voz del Tutor IA, 100 % local y ligero (~300 MB):
# - Piper (C++): lee las respuestas con una voz en castellano (es-ES).
# - whisper.cpp (C++, whisper-server): transcribe lo que dice el alumno.
# Los dos modelos se cargan al arrancar y se quedan en memoria (ver servidor.py).
# - servidor.py: puente HTTP mínimo, solo con la librería estándar de Python.
# Los modelos se descargan al construir la imagen (una sola vez).

# --- 1. Compilar whisper.cpp (solo se copia el programa final) ---
FROM debian:bookworm-slim AS whisper
RUN apt-get update \
 && apt-get install -y --no-install-recommends build-essential cmake git ca-certificates \
 && rm -rf /var/lib/apt/lists/*
ARG WHISPER_CPP=v1.7.5
RUN git clone --depth 1 --branch ${WHISPER_CPP} https://github.com/ggml-org/whisper.cpp /src
WORKDIR /src
# Sin optimizar para esta CPU concreta: la imagen funciona en los portátiles de todo el equipo.
RUN cmake -B build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF \
      -DGGML_NATIVE=OFF -DGGML_AVX=ON -DGGML_AVX2=ON -DGGML_FMA=ON -DGGML_F16C=ON \
      -DGGML_OPENMP=OFF -DWHISPER_BUILD_TESTS=OFF \
 && cmake --build build -j --config Release --target whisper-server \
 && strip build/bin/whisper-server

# --- 2. Descargar Piper y los modelos ---
FROM debian:bookworm-slim AS modelos
RUN apt-get update \
 && apt-get install -y --no-install-recommends curl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
ARG PIPER=2023.11.14-2
# Voz en castellano. Otras: es_ES-sharvard-medium, es_ES-carlfm-x_low…
ARG VOZ_PIPER=es_ES-davefx-medium
# Voz de los pódcast: un modelo con dos hablantes (0 hombre, 1 mujer).
ARG VOZ_PODCAST=es_ES-sharvard-medium
# Modelo de transcripción. Más preciso y pesado: small-q5_1 (~190 MB).
ARG MODELO_WHISPER=base-q5_1
RUN curl -fsSL "https://github.com/rhasspy/piper/releases/download/${PIPER}/piper_linux_x86_64.tar.gz" | tar xz -C /opt
RUN mkdir /modelos \
 && set -- $(echo "${VOZ_PIPER}" | tr '-' ' ') \
 && base="https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/${1%%_*}/$1/$2/$3/${VOZ_PIPER}" \
 && curl -fsSLo /modelos/voz.onnx "${base}.onnx" \
 && curl -fsSLo /modelos/voz.onnx.json "${base}.onnx.json" \
 && set -- $(echo "${VOZ_PODCAST}" | tr '-' ' ') \
 && base="https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/${1%%_*}/$1/$2/$3/${VOZ_PODCAST}" \
 && curl -fsSLo /modelos/podcast.onnx "${base}.onnx" \
 && curl -fsSLo /modelos/podcast.onnx.json "${base}.onnx.json" \
 && curl -fsSLo /modelos/whisper.bin "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-${MODELO_WHISPER}.bin"

# --- 3. Imagen final ---
FROM python:3.11-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
# lame: pasa los pódcast a MP3 (pequeño, sin ffmpeg).
RUN apt-get update \
 && apt-get install -y --no-install-recommends lame \
 && rm -rf /var/lib/apt/lists/*
COPY --from=whisper /src/build/bin/whisper-server /usr/local/bin/whisper-server
COPY --from=modelos /opt/piper /opt/piper
COPY --from=modelos /modelos /modelos
WORKDIR /app
COPY servidor.py ./

# Sin privilegios: el servicio solo lee los modelos y usa /tmp.
RUN useradd --system --no-create-home voz
USER voz

EXPOSE 5000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:5000/salud', timeout=4)"
CMD ["python", "servidor.py"]
