# Cuestionarios sincronizados con vídeo

## Alcance

Cada contenido de vídeo puede tener una evaluación independiente de tipo
`cuestionario_video`. No se reutilizan las evaluaciones intermedias ni finales:
el importador independiente crea la evaluación vinculada al contenido y guarda
sus preguntas en `evaluacion_preguntas`. La migración 008 prepara el esquema,
pero no importa el fixture. Las preguntas conservan sus opciones, configuración,
respuesta correcta, explicación, concepto y tiempos.

El contrato de las rutas, los formatos exactos de respuesta y los estados
persistidos están en [`cuestionarios-video-api.md`](cuestionarios-video-api.md).
La pantalla y la navegación del vídeo se describen en
[`reproductor-lecciones.md`](reproductor-lecciones.md).

## Arquitectura

- `DataBase/migrations/008_cuestionarios_video.sql` permite el tipo de
  evaluación `cuestionario_video`, exige asociarlo a un contenido y añade
  `preguntas.tiempo_aparicion` y sus restricciones. También restaura la rama
  de ubicación de cuestionarios después de 006 sin eliminar la ubicación de los
  exámenes finales por curso. `tiempo_video` ya forma parte del modelo.
- `src/routes/video-quizzes.ts` implementa las rutas autenticadas bajo
  `/api/courses/:courseId/lessons/:contentId/video-quizzes`. Comprueba la
  matrícula, devuelve preguntas sin la respuesta correcta y valida/corrige las
  respuestas en el servidor.
- `src/quiz/video-quiz.ts` contiene validación y corrección de los cinco tipos
  de interacción.
- `web/leccion.ts` inicializa el cuestionario al cargar una lección real con
  vídeo. `web/video-quiz.ts` gestiona la banda de marcadores, la tarjeta de
  pregunta, los envíos y la interacción responsive; `web/styles.css` contiene
  su presentación.

El cuestionario admite estos tipos:

| Tipo | Interacción |
| --- | --- |
| `opcion_multiple` | Seleccionar una opción. |
| `verdadero_falso` | Seleccionar verdadero o falso. |
| `asociacion` | Emparejar elementos de las dos columnas. |
| `ordenar` | Ordenar elementos. |
| `completar_espacios` | Completar los campos de una plantilla. |

El navegador recibe las opciones y configuración públicas, pero no la respuesta
correcta ni las marcas de opción correcta. El servidor solo devuelve la
explicación después de una respuesta válida.

## Reproductor, marcadores y estado

Al alcanzar una pregunta pendiente, el reproductor se pausa y la tarjeta permite
responder o saltar. Si la reproducción estaba activa antes de la interrupción,
continúa tras una operación correcta; si ya estaba pausada, permanece pausada.
Cerrar la tarjeta no registra una respuesta ni un salto. Las preguntas ya
presentadas en la sesión no vuelven a interrumpir automáticamente al retroceder;
los marcadores permiten abrir manualmente preguntas pendientes. Al buscar hacia
delante, las preguntas se procesan en orden temporal y no se marcan como
saltadas por cruzar sus posiciones.

Las respuestas se guardan en la ruta `answer` con estado `correct` o
`incorrect`. El botón **Saltar pregunta** usa la ruta `skip`: el resultado se
guarda como `skipped`, sin respuesta ficticia y sin contarlo como incorrecto.
Una pregunta saltada puede contestarse más tarde. El contrato completo y sus
reglas están en [`cuestionarios-video-api.md`](cuestionarios-video-api.md).

En móvil, el panel empieza plegado y expone el recuento/estado y un aviso cuando
hay una pregunta pendiente. Se puede abrir mediante el control accesible del
panel; mantenerlo plegado no reanuda el vídeo ni descarta la pregunta.

## Fixture e importador

El fixture de demostración es
[`fixtures/cuestionarios-video-cs50p.json`](fixtures/cuestionarios-video-cs50p.json):
contiene diez referencias `lecture-0` a `lecture-9` y cinco preguntas por
vídeo, una de cada tipo de interacción.

El importador valida el fixture y resuelve las lecciones existentes del curso
CS50P mediante su referencia, título y URL de vídeo. También comprueba que las
evaluaciones y preguntas existentes coincidan exactamente por posición. Una
pregunta coincidente se omite; una diferencia en la misma posición, preguntas
adicionales o asociaciones incompatibles producen un conflicto explícito. No
reutiliza evaluaciones intermedias/finales ni sobrescribe o elimina preguntas.

La simulación es el modo predeterminado:

```powershell
npm run importar:cuestionarios-video
```

Consulta el estado dentro de una transacción PostgreSQL `READ ONLY`, presenta
vídeos, evaluaciones que crearía, preguntas nuevas/coincidentes, conflictos y
totales, y termina sin escrituras. Requiere que la base de datos configurada sea
accesible.

Solo el modo explícito realiza cambios:

```powershell
npm run importar:cuestionarios-video -- --apply
```

La importación se ejecuta en una única transacción con bloqueo asesor. Si falla
una validación o inserción, se revierte la operación completa. El esquema no
guarda un `fixtureId`; por ello, la idempotencia se verifica comparando los
datos completos de cada pregunta, sus opciones y su posición.

## Historial de migraciones y entorno local

`src/db/migrate.ts` declara la secuencia explícita; no ordena automáticamente
los nombres de archivo. `src/db/migration-runner.ts` mantiene
`academy.schema_migrations`, verifica checksums y usa un bloqueo asesor dentro
de una transacción. Ejecuta 001–003, después el seed y luego 004–008. En una
instalación nueva requiere que `Database.sql` haya creado el esquema y que sus
tablas estén vacías; registra cada paso solo después de aplicarlo. Los pasos
registrados con el mismo checksum se omiten en ejecuciones posteriores.

Las migraciones 004–005 limitan sus transformaciones al curso demo de CS50P y
excluyen los vínculos de preguntas con origen `original`, para no reescribir ni
eliminar las dos preguntas originales de repaso por vídeo. La migración 006
solo agrega preguntas a los exámenes finales que ella misma crea; no modifica
las preguntas de exámenes finales que ya existían. La migración 007 solo agrega
las palabras clave de reels que falten, sin sustituir una configuración
personalizada.

Un historial parcial y válido se reanuda en el siguiente paso. Si el historial
incluye el ID histórico `004_cuestionarios_video`, el runner valida su checksum,
no vuelve a ejecutar ese SQL antiguo y aun así ejecuta `008_cuestionarios_video`
después de 006 y 007. Una base poblada sin historial se rechaza para revisión
manual: no se intenta inferir qué transformaciones se ejecutaron. El migrador
no importa el fixture de cuestionarios; esa operación sigue siendo
independiente. Los detalles operativos están en
[`../LOCAL.md`](../LOCAL.md).

Para acceder desde la aplicación:

1. Arranca el entorno local siguiendo [`../LOCAL.md`](../LOCAL.md). El inicio de
   la API Docker ejecuta `npm run migrate` antes de `npm start`; en desarrollo
   fuera de Docker, ejecuta `npm run migrate` antes de `npm run dev`.
2. Inicia sesión con una cuenta de alumno activa que tenga matrícula activa o
   finalizada en el curso.
3. Abre el curso **Introducción a Python — CS50P (demo)**, entra en su
   itinerario y selecciona un contenido de vídeo. La URL normal tiene la forma
   `/leccion.html?curso=<courseId>&contenido=<contentId>`.
4. Comprueba los marcadores sobre el reproductor, el formulario al alcanzar o
   abrir una pregunta y el comportamiento responsive en una ventana estrecha.

El preview de desarrollo (`/leccion.html?preview=1`) sirve para revisar la
presentación del reproductor, pero no carga cuestionarios: no consulta la API.
Para probar respuestas se necesita una sesión autenticada y una lección real.

## Desarrollo y límites sensibles

Ejecuta la suite y la compilación con:

```powershell
npm test
npm run build
git diff --check
```

Las pruebas usan dobles/mocks; no requieren importar fixture ni escribir en una
base PostgreSQL local real.

Al continuar el desarrollo, conserva separadas las evaluaciones de vídeo y las
evaluaciones intermedias/finales. No cambies la sincronización de
transcripciones en `web/transcript.ts`, el flujo del Tutor IA ni las preguntas
existentes como parte de una modificación del reproductor. La CSP no necesita
`unsafe-inline`; los marcadores se presentan sin añadir estilos inline.
