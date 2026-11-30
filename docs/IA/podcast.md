# Pódcast de los vídeos (HU-07)

Otra forma de estudiar: cada vídeo se puede escuchar como un pódcast en el que dos presentadores, **Lucía** y **Mario**, cuentan la clase en unos minutos.

```mermaid
flowchart LR
    a["Alumno: «Crear el pódcast»"] --> b["Transcripción del vídeo (es)"] --> c["Gemini: guion a dos voces"] --> d["Gemini TTS: Lucía y Mario"] --> f["voz: MP3"] --> e["/podcasts/ID.mp3 + academy.podcasts"]
    c -. "si falla" .-> p["Piper (local)"] --> e
```

## Cómo funciona

- En la lección aparece la tarjeta **«Escúchalo como pódcast»**, debajo del vídeo.
- **El primer alumno que lo pide lo genera** y queda guardado para todos. Tarda alrededor de un minuto.
- Mientras se genera, la tarjeta lo dice y comprueba el estado cada 4 s. Después muestra el reproductor, con velocidad 1×, 1,25×, 1,5× y 0,85×.
- El vídeo y el pódcast no suenan a la vez.

## Piezas

| Paso | Dónde | Detalle |
|---|---|---|
| Guion | `src/ia/podcast` (`escribirGuion`) | Gemini, por la pasarela, con la transcripción en español. Devuelve JSON `{ titulo, lineas: [{ quien, texto }] }` y se valida (8-150 intervenciones, ~12 min como máximo). |
| Voces | `src/ia/podcast/voces-gemini.ts` | **TTS de Gemini con dos hablantes** (Lucía = `Leda`, Mario = `Puck`). El guion entero va en **una sola petición** (los muy largos, en bloques de ~8 min). Si `gemini-3.8-flash-tts` no tiene cuota, se usa `gemini-3.8-flash-lite-tts`. Suena natural: entona las preguntas, ríe y reacciona. |
| MP3 | servicio `voz`, `POST /mp3` | Pasa el WAV a MP3 mono de 64 kbps con `lame`. |
| Respaldo | servicio `voz`, `POST /podcast` | Si Gemini falla, Piper (`es_ES-sharvard-medium`, dos hablantes) lee el guion en local. |
| Guardado | `generarPodcast` | MP3 en el volumen `podcasts` (se sirve en `/podcasts/ID.mp3`) y fila en `academy.podcasts`: guion, duración y estado. |
| API | `src/routes/podcasts.ts` | `GET` y `POST /api/podcasts/:contenidoId`. |
| Pantalla | `web/podcast.ts` y `podcast.css` | Cargado en `leccion.html`. |

## Pódcast de demostración

En el producto, los pódcast de un curso se generarían al crearlo. Con los límites de la API (unos 10 pódcast al día con voces de Gemini, y saturaciones puntuales con HTTP 503) no se pueden generar todos, así que el repo incluye uno ya hecho, el de **Condicionales**:

- El audio está en `media/podcasts/condicionales.mp3` y se sirve en `/media/podcasts/condicionales.mp3`.
- La migración `010_podcast_demo_condicionales.sql` lo registra como disponible en cada arranque. Así lo tiene cualquiera que levante el proyecto, sin llamar a Gemini.
- Si esa lección ya tiene un pódcast disponible en tu base de datos (por ejemplo, generado en tu equipo), lo respeta. Si no tiene, o se quedó en error, pone el de la demo.

## API (con sesión de alumno)

| Método | Ruta | Respuesta |
|---|---|---|
| GET | `/api/podcasts/:contenidoId` | `{ estado: "no_generado" \| "generando" \| "disponible" \| "error", … }`. Si está disponible, también `titulo`, `url` y `duracionSegundos`. |
| POST | `/api/podcasts/:contenidoId` | 202 `{ estado: "generando" }`, o 200 si ya existe |

- Solo vídeos con transcripción de cursos en los que el alumno está matriculado. Si no tiene transcripción, devuelve 409.
- **Un pódcast por vídeo** (migración `004_podcasts_unicos.sql`). Si dos alumnos lo piden a la vez, se genera una sola vez.
- Como máximo 3 generaciones por alumno y hora.
- Si se reinicia el servidor a medias, el estado «generando» pasa a contar como error y se puede reintentar.

## Privacidad y coste

- Gemini **solo recibe la transcripción de la clase**: ni nombre ni datos del alumno. Aun así pasa por el filtro de la pasarela, con un límite de contexto propio para el material del curso (`limiteContexto`, hasta 200.000 caracteres).
- Las voces de Gemini **solo reciben el guion** (ya escrito a partir de la clase). Con `PODCAST_VOCES=piper` todo se lee en local, sin enviar nada.
- Todo se genera una vez por vídeo y se comparte. Un pódcast de ~7 min son unos 10.000 tokens de audio.

## Medido

- «Excepciones» (clase de 44 min) con las voces de Gemini: **54 s** en total, con un pódcast de **6 min 43 s**.
- Con Piper (respaldo): 21 s para 4,5 min, pero suena robótico.

## Configuración (`.env`)

| Variable | Por defecto | Para qué |
|---|---|---|
| `PODCAST_VOCES` | `gemini` | `piper` para usar solo la voz local |
| `GEMINI_TTS_MODEL` | `gemini-3.8-flash-tts,gemini-3.8-flash-lite-tts` | Modelos de voz, en orden: si uno no tiene cuota se prueba el siguiente |
| `PODCAST_VOZ_LUCIA` / `PODCAST_VOZ_MARIO` | `Leda` / `Puck` | Voces de Gemini (otras: Aoede, Kore, Charon, Achird…) |

**Cuota:** en el plan gratuito, cada modelo de voz permite **10 peticiones al día** (normalmente un pódcast = 1 petición). Si se acaban, el pódcast sale con Piper. Para más, hay que activar la facturación de la clave en Google AI Studio.

Para rehacer los pódcast ya generados con otras voces, borra las filas de `academy.podcasts` y los MP3 del volumen `podcasts`.
