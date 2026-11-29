# API de cuestionarios sincronizados con vídeo

Las rutas requieren un JWT de alumno y una matrícula activa o finalizada en el curso. El alumno se obtiene exclusivamente del token.

Base de las rutas:

```text
/api/courses/:courseId/lessons/:contentId/video-quizzes
```

## Iniciar o recuperar un intento

```http
POST /start
```

La llamada es idempotente por alumno y evaluación: mientras el intento siga en curso, las llamadas posteriores devuelven el mismo `attemptId` y el estado actual de sus preguntas. Cuando hay preguntas, la respuesta usa `status: "ready"`:

```json
{
  "contentId": "34",
  "evaluationId": "50",
  "attemptId": "100",
  "status": "ready",
  "questions": [
    {
      "questionId": "501",
      "enunciado": "¿Qué valor devuelve esta expresión?",
      "tipoInteraccion": "opcion_multiple",
      "tiempoAparicion": 12,
      "tiempoVideo": 8,
      "concepto": "Valores",
      "configuracion": null,
      "opciones": [
        { "value": "a", "text": "Primera opción" },
        { "value": "b", "text": "Segunda opción" }
      ],
      "status": "pending",
      "answer": null
    }
  ]
}
```

La lectura no incluye `respuesta_correcta` ni `opciones_pregunta.es_correcta`. Tampoco incluye explicaciones para preguntas `pending` o `skipped`.

Si el contenido no tiene una evaluación de vídeo, `POST /start` responde `200` sin crear un intento:

```json
{
  "contentId": "34",
  "evaluationId": null,
  "attemptId": null,
  "status": "no_quiz",
  "questions": []
}
```

Si existe la evaluación pero no tiene preguntas activas asociadas, responde `200` con `status: "empty"`, el `evaluationId` y `attemptId: null`; tampoco crea un intento. Un contenido que no existe, no es un vídeo o no pertenece al curso indicado sigue respondiendo `404`.

## Contestar y saltar

```http
POST /:attemptId/questions/:questionId/answer
Content-Type: application/json

{ "answer": { "valor": "a" } }
```

La respuesta se valida y corrige en el servidor. El resultado contiene el estado (`correct` o `incorrect`), la explicación y el timestamp de explicación. La explicación solo se devuelve después de una respuesta válida, tanto si resulta correcta como incorrecta; saltar una pregunta no la revela.

```http
POST /:attemptId/questions/:questionId/skip
```

Un salto se almacena como `respondida = false`, `es_correcta = NULL` y campos de respuesta vacíos. Repetir el salto es idempotente; un salto nunca se califica como incorrecto. Una pregunta saltada puede contestarse después. Una pregunta ya contestada no puede convertirse en saltada (responde `409`), pero sí admite otra respuesta que actualiza el único resultado guardado.

Formatos enviados dentro de `answer`:

| Tipo | Forma |
| --- | --- |
| `opcion_multiple`, `verdadero_falso` | `{ "valor": "<valor de opción>" }` |
| `asociacion` | `{ "parejas": [{ "izquierdaId": "<id>", "derechaId": "<id>" }] }` |
| `ordenar` | `{ "orden": ["<id>", "..."] }` |
| `completar_espacios` | `{ "huecos": { "<id>": "<texto>" } }` |

Las asociaciones y los órdenes deben incluir exactamente los IDs definidos en la pregunta. Completar espacios compara el texto tras normalizar a Unicode NFC, quitar espacios iniciales/finales, colapsar espacios consecutivos y convertir a minúsculas según la configuración regional española. Se conservan acentos y puntuación.

## Consultar resultados

```http
GET /results
```

Devuelve el resultado actual de cada pregunta respondida, sin la respuesta correcta:

```json
{
  "contentId": "34",
  "evaluationId": "50",
  "results": [
    {
      "contentId": "34",
      "evaluationId": "50",
      "questionId": "501",
      "status": "incorrect",
      "concept": "Valores",
      "tiempoAparicion": 12,
      "tiempoVideo": 8,
      "answer": { "valor": "b" }
    }
  ]
}
```

Los estados de resultados son `correct`, `incorrect` y `skipped`. Un alumno puede tener como máximo un intento en curso por evaluación; las respuestas posteriores actualizan el único resultado de cada pregunta, sin guardar historial de reintentos.

Las pruebas de concurrencia del router simulan el bloqueo por intento en memoria; no sustituyen una prueba de integración con los bloqueos reales de PostgreSQL.
