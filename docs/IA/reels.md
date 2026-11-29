# Reels de repaso y Selector de repaso

Cuando el alumno falla una pregunta de un test de lección, se guarda un reel: el concepto, una recomendación y el tramo exacto del vídeo (máximo 60 s) que lo explica. Los reels forman una biblioteca persistente que el alumno consulta cuando quiere. Código en `src/reels/` y `src/routes/reels.ts`.

Responde a la historia de usuario HU-06, al agente «Selector de repaso» de [SPEC.md](../../SPEC.md#7-agentes-de-ia) y a la idea original del ciclo de repaso a partir de los errores.

```mermaid
flowchart LR
    a["Respuesta incorrecta"] --> b["crearReelDesdeRespuesta"]
    b --> c["Selector"]
    d[("fragmentos_transcripcion")] --> c
    c --> e[("recomendaciones_repaso")]
    e --> f["GET /api/reels"] --> g["Alumno"]
```

## Estado actual

| Pieza | Estado |
| --- | --- |
| Selector sin IA (búsqueda en subtítulos) | Hecho |
| Servicio que guarda el reel | Hecho |
| API de la biblioteca | Hecho, ver [auth-api.md](../auth-api.md#reels-de-repaso) |
| Llamada desde los tests de vídeo y el examen final | Hecho, al corregir (`src/routes/courses.ts` y `src/routes/examen-final.ts`) |
| Selector con Gemini | Pendiente de la integración de IA |
| Pantalla de la biblioteca de repaso | Hecha, ver [Pantalla de repaso](#pantalla-de-repaso) |
| Clip dentro del resultado del test y del examen final | Hecho (`web/reels-resultado.ts`) |

## Cómo llamarlo

Después de guardar una respuesta con `es_correcta = false`:

```ts
import { crearReelDesdeRespuesta } from "../reels/servicio";

const resultado = await crearReelDesdeRespuesta(db, alumnoId, respuestaId);
// { creado: true, reelId: "8", nuevo: true }
// { creado: false, motivo: "examen_inicial" }
```

| `motivo` | Cuándo |
| --- | --- |
| `no_encontrada` | La respuesta no existe o es de otro alumno |
| `no_es_un_fallo` | La respuesta es correcta o no está corregida |
| `examen_inicial` | Es del examen inicial: mide conocimientos previos, no genera reels |
| `sin_video` | La pregunta no tiene un vídeo asociado |

Si el alumno vuelve a fallar la misma pregunta, no se crea otro reel: suma `veces_detectado` y vuelve a quedar pendiente.

## Pantalla de repaso

`/repaso.html?curso=<id>` es la biblioteca de un curso. Se entra desde el botón «Repasar mis errores» de la cabecera del itinerario.

- Filtros **Pendientes**, **Repasados** y **Todos**, con su número. El filtro se guarda en la URL (`&estado=revisado|todos`).
- Cada reel muestra el concepto, la pregunta que lo originó, qué repasar, de qué lección sale y en qué minuto.
- **Ver el clip** abre una ventana que reproduce solo el tramo y se para al final. Si el alumno mueve la barra fuera del tramo, vuelve dentro. En el móvil ocupa toda la pantalla.
- **Abrir en la lección** lleva al reproductor completo en ese minuto (`leccion.html?...&t=<segundo>`).
- **Marcar como repasado** llama a `POST /api/reels/:id/revisado`. Se puede deshacer con «Volver a pendientes».
- Estados de carga, error con reintento, sesión caducada, curso sin matrícula y biblioteca vacía.
- En desarrollo (`npm run dev`), `/repaso.html?preview=1` muestra datos de demostración sin sesión.

| Archivo | Qué hace |
| --- | --- |
| `web/repaso.html`, `web/repaso.ts`, `web/repaso.css` | La página |
| `web/reel-player.ts`, `web/reel-player.css` | Ventana del clip, reutilizable desde otras pantallas |
| `web/repaso-datos.ts` | Cálculos sin DOM (filtros, tiempos, enlaces). Tests en `tests/web/repaso-datos.test.ts` |

En el resultado del test de un vídeo y del examen final, cada concepto fallado lleva un botón «Ver el clip» que abre la misma ventana, y debajo hay un enlace a la biblioteca. Lo hace `anadirClipsAlResultado` de `web/reels-resultado.ts`: busca el reel de cada tarjeta `.assessment-review__item` por su concepto (el `h4`).

Para enseñar un clip desde otra pantalla:

```ts
import { abrirClip } from "./reel-player.js"; // y enlazar /reel-player.css en el HTML

abrirClip({
  clip: reel.clip, // { url, inicio, fin } de GET /api/reels
  titulo: reel.concepto,
  detalle: "Bucles · desde 41:26 · 58 s",
  accion: { texto: "✓ Marcar como repasado", alPulsar: async () => true }, // opcional
});
```

## Cómo elige el tramo

De la fuente más fiable a la menos:

1. **`preguntas.tiempo_video`**, si quien creó la pregunta indicó el segundo exacto.
2. **Búsqueda en los subtítulos** del vídeo con las palabras de `configuracion.palabras_clave` y el `concepto` de la pregunta.
3. **Sin clip**: si no encuentra nada, el reel se guarda con la recomendación y la lección, pero sin tramo.

La búsqueda:

- Ignora mayúsculas y tildes, y solo cuenta palabras completas («range» no coincide con «arrange»).
- Prueba un tramo por cada fragmento que menciona el concepto, empezando 5 s antes para dar contexto y con un máximo de 60 s.
- Se queda con el tramo con **más menciones**, que es donde se explica el concepto, no con la primera aparición. En caso de empate, gana el primero.

No se recorta ni se genera vídeo: el reel guarda los segundos y el navegador reproduce ese tramo del vídeo original con `url#t=inicio,fin`.

## Palabras clave

Sirven cuando el vídeo y las preguntas están en idiomas distintos, como en la demo (subtítulos de CS50P en inglés y conceptos en español). Se guardan en cada pregunta:

```json
{ "palabras_clave": ["for loop", "loop"] }
```

Las escribe a mano quien prepara el curso, igual que el concepto y la explicación. Con vídeos en español suele bastar el propio concepto.

Las actividades de los tests por vídeo de la demo las reescribe la migración `005`, que sustituye su configuración entera. Por eso sus palabras clave están en `DataBase/migrations/007_palabras_clave_actividades.sql`, que se ejecuta después y solo añade `palabras_clave`. **Si cambias una actividad en la 005, revisa su lista en la 007**: sin palabras clave, el reel se guarda sin clip.

## Qué datos usa

| Dato | Origen |
| --- | --- |
| Enunciado, concepto, explicación, `tiempo_video`, palabras clave | `preguntas` |
| Subtítulos con sus segundos | `fragmentos_transcripcion` |
| Si la respuesta es correcta | `respuestas` |

La versión actual no envía nada a ningún servicio externo: todo se calcula en el servidor. Los textos que ve el alumno salen de la explicación escrita a mano en la pregunta, con un tono de aprendizaje («Pregunta para repasar»), no de castigo.

## Selector con Gemini (pendiente)

El SPEC prevé que Gemini Flash elija el fragmento cuando la búsqueda no basta. Condiciones para integrarlo:

- **Entrada:** enunciado, concepto y fragmentos de subtítulos del vídeo con sus segundos. Es contenido del curso: **ningún dato del alumno**.
- **Salida:** segundo de inicio, segundo de fin y título. El servidor valida que el tramo existe en el vídeo y dura como máximo 60 s antes de guardarlo.
- **Uso:** solo cuando el selector sin IA devuelve `null`, o una sola vez por pregunta, guardando el resultado en `tiempo_video` o en las palabras clave para no repetir la llamada con cada fallo.
- Si Gemini falla, el reel se guarda sin clip: el selector sin IA sigue siendo el plan B.

## Límites

- Si el concepto no aparece literalmente en los subtítulos y la pregunta no tiene `tiempo_video` ni palabras clave, el reel no tiene clip.
- Un concepto muy repetido a lo largo de un vídeo puede llevar a un tramo que lo menciona mucho pero no es la explicación principal.
- Los subtítulos no están en el repositorio: hay que importarlos (ver [LOCAL.md](../../LOCAL.md#subtítulos-para-los-reels)).
- Los fallos del examen inicial no generan reels.
