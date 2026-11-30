# Voz del Tutor IA

El tutor habla y escucha en castellano con un servicio **local**: el contenedor `voz`.

| Pieza | Qué hace | Tamaño |
|---|---|---|
| [Piper](https://github.com/rhasspy/piper) (C++) | Lee las respuestas con la voz `es_ES-davefx-medium` | ~60 MB |
| [whisper.cpp](https://github.com/ggml-org/whisper.cpp) (C++) | Transcribe lo que dice el alumno (modelo `base-q5_1`) | ~60 MB |
| `voz/servidor.py` | Puente HTTP, solo con la librería estándar de Python | — |

La imagen ocupa unos **500 MB**. Los dos modelos de voz se quedan cargados en memoria (Piper como proceso fijo y `whisper-server`), así que usa unos **300 MB de RAM**.

## Cómo levantarlo

No hace falta nada más: forma parte de `docker compose`.

```powershell
docker compose up -d --build
```

La **primera vez tarda unos minutos**, porque compila whisper.cpp y descarga los modelos. Después se queda en la caché.

Comprueba que funciona con `docker compose ps`: `academy-voz` debe salir `healthy`.

> Docker Desktop guarda las imágenes en `C:`. Si vas justo de espacio, muévelo a otro disco: *Settings → Resources → Advanced → Disk image location*.

## Cómo funciona

```
Navegador ──WAV──▶ API /api/tutor/voz/escuchar ──▶ voz (whisper.cpp) ──▶ texto
Navegador ◀──WAV── API /api/tutor/voz/hablar   ◀── voz (Piper)       ◀── frase
```

- El navegador captura el audio sin cancelación de eco ni reducción de ruido, activa la ganancia automática y aplica una amplificación limitada a señales débiles. Detecta las pausas para terminar la grabación y envía el audio completo como WAV de 16 kHz.
- La respuesta se lee **frase a frase**. Mientras suena una frase se pide el audio de la siguiente.
- El servicio `voz` **no publica puertos**: solo lo usa la API. Las rutas exigen sesión de alumno y tienen límite por minuto.

## Privacidad

- **El audio no sale de nuestro servidor.** No se guarda ni se registra. Los archivos temporales se borran al momento.
- Lo transcrito llega al tutor como un mensaje escrito más y pasa los mismos filtros (email, DNI…).
- Con el servicio local **no se muestra el aviso de privacidad de voz**, porque ningún tercero procesa la voz.

## Si el servicio no está

La pantalla usa la voz del navegador, con la voz en castellano más natural que encuentre. En Edge, «Microsoft Álvaro/Elvira Natural» suena muy bien.

En ese caso, Chrome transcribe en servidores de Google. Si no llega a ellos (VPN, firewall, Brave), muestra el aviso «El navegador no consigue conectar con su servicio de voz».

## Pronunciación de palabras en inglés

Piper lee con reglas del castellano, y «Python» sonaría «pitón». Antes de leer, `voz/servidor.py` cambia cada palabra técnica por cómo se pronuncia: «Python» pasa a «páizon», «print» a «prínt» y «while» a «guáil». Se aplica al tutor y a los pódcast, y el texto que se ve en pantalla no cambia.

Para añadir una palabra, añádela al diccionario `PRONUNCIACION` escrita como se diría en castellano (la z suena como la z de España) y ejecuta `docker compose build voz`.

## Cambiar la voz o el modelo

Se cambian con argumentos de construcción en `voz/Dockerfile`:

| Argumento | Por defecto | Alternativas |
|---|---|---|
| `VOZ_PIPER` | `es_ES-davefx-medium` | `es_ES-sharvard-medium`, `es_ES-carlfm-x_low` ([todas](https://huggingface.co/rhasspy/piper-voices/tree/v1.0.0/es/es_ES)) |
| `MODELO_WHISPER` | `base-q5_1` (~60 MB) | `small-q5_1` (~190 MB): más preciso y más lento |

Después ejecuta `docker compose build voz`.

## Rendimiento medido (portátil, CPU)

| Operación | Tiempo |
|---|---|
| Arranque del servicio | ~1 s |
| Generar una frase | 0,2-0,3 s |
| Transcribir una pregunta corta | 1-1,6 s |
| Gemini, hasta la primera frase | 1-8 s: depende de Google y varía mucho |

## Código

- `voz/Dockerfile` y `voz/servidor.py`: el servicio.
- `src/routes/voz.ts`: puente en la API (`GET /api/tutor/voz`, `POST /hablar`, `POST /escuchar`). Sus tests están en `tests/routes/voz.test.ts`.
- `web/voz-local.ts`: grabación en WAV, detección de silencio y lectura frase a frase.
- `web/tutor.ts`: elige la voz local o la del navegador.
