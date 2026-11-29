# Pódcast de los vídeos (HU-07)

Otra forma de estudiar: cada vídeo se puede escuchar como un pódcast en el que dos presentadores, **Lucía** y **Mario**, cuentan la clase en unos minutos.

```mermaid
flowchart LR
    a["Alumno: «Crear el pódcast»"] --> b["Transcripción del vídeo (es)"] --> c["Gemini: guion a dos voces"] --> d["Piper (local): MP3"] --> e["/podcasts/ID.mp3 + academy.podcasts"]
```

## Cómo funciona

- En la lección aparece la tarjeta **«Escúchalo como pódcast»**, debajo del vídeo.
- **El primer alumno que lo pide lo genera** y queda guardado para todos. Tarda unos 20-30 s.
- Mientras se genera, la tarjeta lo dice y comprueba el estado cada 4 s. Después muestra el reproductor, con velocidad 1×, 1,25×, 1,5× y 0,85×.
- El vídeo y el pódcast no suenan a la vez.

## Piezas

| Paso | Dónde | Detalle |
|---|---|---|
| Guion | `src/ia/podcast` (`escribirGuion`) | Gemini, por la pasarela, con la transcripción en español. Devuelve JSON `{ titulo, lineas: [{ quien, texto }] }` y se valida (8-150 intervenciones, ~12 min como máximo). |
| Voces | servicio `voz`, `POST /podcast` | Voz `es_ES-sharvard-medium` de Piper: un modelo con dos hablantes, mujer (Lucía) y hombre (Mario). Une los turnos con una pausa y lo pasa a MP3 de 64 kbps con `lame`. |
| Guardado | `generarPodcast` | MP3 en el volumen `podcasts` (se sirve en `/podcasts/ID.mp3`) y fila en `academy.podcasts`: guion, duración y estado. |
| API | `src/routes/podcasts.ts` | `GET` y `POST /api/podcasts/:contenidoId`. |
| Pantalla | `web/podcast.ts` y `podcast.css` | Cargado en `leccion.html`. |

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
- Las voces se generan en nuestro servidor, sin coste.
- Gemini se llama una vez por vídeo. Para los 10 de CS50P la SPEC lo estima en unos 0,15 $.

## Medido

- «Excepciones» (clase de 44 min): guion y audio en **21 s**, con un pódcast de **4,5 min**. Las clases largas dan pódcast más largos.
- Las voces se generan unas 12 veces más rápido que el tiempo real.
