# Bitácora – 480 Academy | Equipo B

Registro cronológico de la evolución del proyecto.

---

## 29-11-2026 – Streaming y pódcast del Tutor IA, cuestionarios sincronizados y examen final

**Responsables:** Víctor, Alex, Iker y Jordi  
**Área:** Frontend, Backend, IA, Base de datos y Documentación  
**Tipo:** Desarrollo e integración

### Objetivo

Completar el itinerario del alumno (test inicial, tests entre vídeos y examen final), mejorar el Tutor IA con voz en streaming y formato pódcast, incorporar la biblioteca de repaso con reels y los cuestionarios sincronizados con el vídeo, y ordenar las migraciones de la base de datos tras la integración de varias ramas.

### Trabajo realizado

**Víctor – Desarrollo**

- Finalización del test inicial: el análisis de las respuestas se conecta a `consultarIAJson` de la pasarela documentada en `docs/IA`; el contexto se filtra antes de enviarlo, la salida se protege y el servidor valida los tokens antes de aplicar el itinerario.
- Incorporación de la mascota del Tutor IA en cada pregunta del examen inicial, con lectura en voz alta y respuesta escrita o por dictado.
- Compilación correcta, 342 pruebas superadas y comprobados los recursos del examen en la API local.
- Desarrollo del examen final del curso: migración `006_examen_final_curso.sql`, evaluación en `evaluar-final.ts` y ruta `examen-final.ts`.
- Ajustes de `Database.sql`, de la migración del examen inicial y de la interfaz del curso (`curso.html`, `auth.ts`, estilos).

**Alex – IA, voz y pódcast**

- Tutor IA con respuesta en streaming y lectura frase a frase, y mejora del rendimiento de la voz (modelos cargados en memoria y transcripción más rápida).
- Citas del minuto del vídeo en las respuestas del Tutor IA (`citas-video.ts`), con enlace al instante de la lección.
- Generación con IA del pódcast de un vídeo a partir de su transcripción: servicio `src/ia/podcast`, ruta `podcasts.ts`, migración de pódcasts únicos y pruebas.
- Pódcast a dos voces en el servicio de voz local, con voces naturales de Gemini y Piper como respaldo, y cambio automático de modelo de voz cuando se acaba la cuota.
- Reproductor de pódcast en la lección, con portada, saltos de 15 segundos y control de velocidad.
- Documentación del streaming, del rendimiento de la voz y de los pódcast (`docs/IA/tutor-ia.md`, `voz-tutor.md`, `podcast.md`).

**Iker – Reels, backend y documentación**

- Biblioteca de repaso con los reels del curso: página `repaso`, reproductor de reels y carga de datos, con pruebas.
- Visualización del clip de repaso en el resultado de los tests y del examen final, y migración `007_palabras_clave_actividades.sql`.
- Corrección de `Locutor.leer` para volver a aceptar el aviso de inicio de la voz.
- Recuperación de las migraciones 004 a 007, perdidas en el merge de los pódcast.
- Integración de los cuestionarios de vídeo en `main` sin el nuevo ejecutor de migraciones y con migraciones compatibles.
- Actualización de `docs/IA/reels.md`.

**Jordi – Frontend, cuestionarios y bitácora**

- Cuestionarios sincronizados con el vídeo para CS50P: rutas `video-quizzes`, lógica `video-quiz.ts`, componente de interfaz en `web/video-quiz.ts`, estilos y pruebas.
- Banco de preguntas de los cuestionarios (`docs/fixtures/cuestionarios-video-cs50p.json`) y script de importación a la base de datos.
- Documentación de los cuestionarios y de su API (`docs/cuestionarios-video.md`, `docs/cuestionarios-video-api.md`).
- Desarrollo de un ejecutor de migraciones (`migration-runner.ts`) con pruebas, copias de seguridad de la base de datos y entorno de pruebas (`compose.test.yaml`).
- Reordenación de las migraciones (`004` a `008`) tras el conflicto de numeración con los pódcast, y actualización de la rama con `main`.

### Decisiones y planteamientos

- Renumerar las migraciones de los cuestionarios de vídeo como `008_cuestionarios_video.sql` para evitar la colisión con las migraciones `004` a `007`.
- Integrar los cuestionarios en `main` sin el nuevo ejecutor de migraciones, manteniendo el sistema de migraciones existente.
- Usar voces naturales de Gemini en los pódcast, con Piper como alternativa local.

### Integración y control de versiones

- Integración en `main` de las Pull Requests #37 (Tutor IA), #38 (voz en streaming), #39 (tests entre vídeos y examen final), #40 (cuestionarios de vídeo), #41 (reels en resultados), #42 (pódcast) y #43 (migraciones).

### Problemas o incidencias

- El merge de los pódcast eliminó las migraciones 004 a 007 de `migrate.ts`, y la migración de pódcasts coincidía en numeración con otras existentes. Se restauraron y se renumeraron.
- La integración de los cuestionarios con el nuevo ejecutor de migraciones generó conflictos con `main`; se integraron sin él.

### Próximos pasos

- Validar el arranque completo con `docker compose up` y la aplicación de las migraciones desde cero.
- Probar los flujos completos del alumno en vista móvil.
- Revisar la coherencia visual de las interfaces y preparar la presentación del proyecto.

---

## 28-11-2026 – Tutor IA con voz, transcripción sincronizada y tests interactivos entre vídeos

**Responsables:** Víctor, Alex, Iker y Jordi  
**Área:** Frontend, Backend, IA y Base de datos  
**Tipo:** Desarrollo e integración

### Objetivo

Completar el Tutor IA con chat y voz, sincronizar la transcripción con el vídeo, desarrollar los tests interactivos entre vídeos e integrar en `main` los reels y las transcripciones en español.

### Trabajo realizado

**Víctor – Desarrollo**

- Backend de los tests interactivos por vídeo: endpoints autenticados para consultar el test de un vídeo, iniciar o retomar un intento, guardar respuestas interactivas y finalizarlo.
- El servidor valida las respuestas, calcula el resultado, explica los errores, guarda recomendaciones y reels persistentes y marca el vídeo como completado.
- Migraciones idempotentes `004_tests_interactivos_video.sql` y `005_actividades_sin_opcion_multiple.sql`: actividades específicas de Python en lugar de opciones de test, sin exponer la solución.
- Interfaz de evaluación en la pantalla de lección: ejercicios de ordenar pasos y relacionar conceptos con sus funciones, con estados de carga, progreso, guardado, errores y resultado con explicaciones.
- Soporte de arrastre, toques y teclado, adaptación a móvil y respeto del movimiento reducido; se conservan el guardado y el reintento.
- Botón para abrir el test en una pestaña independiente sin cerrar el reproductor; la pestaña recupera la sesión del mismo origen para mantener la autenticación.
- Correcciones de repintado de las filas de ordenar y relacionar, del botón en escritorio y ventanas medianas, y de la consulta SQL de guardado (`ep.pregunta_id`).
- Cambios en las interfaces de inicio, catálogo y curso, con ajustes de estilos.
- Documentación de los endpoints, de las migraciones al arranque y del reproductor.

**Alex – IA y voz**

- API del Tutor IA con pruebas y rechazo de peticiones no permitidas (`permitido.ts`).
- Pantalla del Tutor IA con chat de texto y voz, evolucionada a una ventana de chat flotante accesible desde las lecciones y los cursos.
- Servicio de voz local en castellano (`voz/`, ruta `voz.ts`, integración en `compose.yaml`) y mascota animada con lectura en voz alta.
- Contexto de la pantalla en la que está el alumno para el RAG (`rag/pantalla.ts`).
- Importación automática de las transcripciones en español al levantar el entorno.
- Documentación del Tutor IA y de la voz (`docs/IA/tutor-ia.md`, `docs/IA/voz-tutor.md`).

**Iker – Backend y documentación**

- Integración en `main` de la API y el servicio de reels de repaso (PR #26) y de las transcripciones en español de las lecciones 0 a 9 (PR #32).

**Jordi – Frontend**

- Transcripción sincronizada en las lecciones: seguimiento de la transcripción con la reproducción del vídeo (`transcript.ts`, `leccion.ts`), estilos y endpoint en `courses.ts`.
- Pruebas de la transcripción y documentación en `docs/transcripciones.md`.

### Integración y control de versiones

- Integración en `main` de las Pull Requests #26 (reels), #32 (transcripciones en español), #33 (interfaces), #34 (Tutor IA) y #35 (transcripción sincronizada).
- Los tests entre vídeos quedan en la rama `feat-test-intermedios`, pendiente de integración.

### Problemas o incidencias

- En el primer intento Docker no estaba disponible; se volvió a ejecutar `npm run levantar` al resolver el error de compilación y la API arrancó con el proceso de migraciones.
- Error PostgreSQL `missing FROM-clause entry for table pregunta` al guardar respuestas; corregido en la consulta.
- La pulsación manual de guardar no pudo confirmarse desde la automatización de Chrome; queda pendiente la validación final desde la interfaz.
- `npm run build` y `npm run levantar` finalizaron correctamente. No se ejecutaron pruebas de los tests interactivos.

### Próximos pasos

- Validar el guardado de los tests interactivos desde la interfaz.
- Conectar el Tutor IA con el test inicial.
- Sincronizar los cuestionarios con el vídeo y añadir streaming a las respuestas del tutor.

---

## 27-11-2026 – Reproductor de lecciones y transcripciones en español

**Responsables:** Jordi, Iker y Víctor  
**Área:** Frontend, Backend, Contenido y Documentación  
**Tipo:** Desarrollo e integración

### Objetivo

Disponer de un reproductor de lecciones funcional y de las transcripciones en español de las clases de CS50P, como base para el RAG, los reels y la transcripción sincronizada.

### Trabajo realizado

**Jordi – Frontend**

- Desarrollo del reproductor de lecciones: página `leccion.html`, lógica en `leccion.ts` y estilos.
- Endpoint de la lección en `courses.ts`, ruta en el servidor y script de desarrollo `scripts/dev.mjs`.
- Pruebas de la ruta de lección (`courses-lesson.test.ts`).
- Documentación del reproductor en `docs/reproductor-lecciones.md` y actualización de `docs/auth-api.md`.

**Iker – Contenido y documentación**

- Preparación de la traducción manual de las transcripciones al español: script `traduccion_cs50p.ts`, lectura de subtítulos SRT, adaptación del importador y pruebas.
- Documentación del proceso en `docs/transcripciones.md`.
- Incorporación de las transcripciones en español (`.srt` y `.vtt`) de las lecciones 0 a 9 en `media/cs50p/`.

**Víctor – Integración**

- Revisión e integración en `main` del reproductor de lecciones.

### Integración y control de versiones

- Integración en `main` de la Pull Request #31 (reproductor de lecciones).
- Las transcripciones en español quedan en la rama `feat/transcripciones-es`, pendiente de integración.

### Problemas o incidencias

No se registran incidencias concretas durante esta fase.

### Próximos pasos

- Integrar las transcripciones en español y la API de reels.
- Desarrollar la API y la pantalla del Tutor IA.
- Sincronizar la transcripción con el vídeo.

---

## 26-11-2026 – Itinerario personalizado, pasarela de IA y reels de repaso

**Responsables:** Víctor, Alex, Iker y Jordi  
**Área:** Backend, IA, Frontend, Infraestructura y Documentación  
**Tipo:** Desarrollo e integración

### Objetivo

Desarrollar el test inicial y el itinerario personalizado, construir la pasarela segura de IA con el sistema RAG, avanzar en los reels de repaso y unificar el arranque del entorno local.

### Trabajo realizado

**Víctor – Desarrollo**

- Test inicial por curso y creación del itinerario personalizado: migraciones `002_itinerarios_personalizados.sql` y `003_examen_inicial_curso.sql`, rutas de curso en `courses.ts` y evaluación en `evaluar-inicial.ts`.
- Interfaz del árbol del curso y reorganización de las pantallas en catálogo (`cursos.html`) y curso (`curso.html`).
- Subida de `.env.example` con el modelo de IA que funciona.
- Ajustes de configuración (`.env.example`, `compose.yaml`) para el acceso desde el móvil con Caddy.
- Script para detectar automáticamente la IP del ordenador en `scripts/levantar.ps1`.
- Actualización de `SPEC.md`, `docs/auth-api.md` y `docs/decisiones.md`.

**Alex – IA e infraestructura**

- HTTPS local con Caddy (`Caddyfile`, `compose.yaml`) y documentación en `LOCAL.md`.
- Script de arranque del entorno (`scripts/levantar.ps1`) con carga automática de las transcripciones.
- Cliente de IA y pasarela segura a Gemini: paso por el servicio de protección de datos, límite de longitud configurable y respuestas en JSON, con pruebas y documentación (`docs/IA/pasarela-gemini.md`).
- Sistema RAG: búsqueda de fragmentos relevantes en la transcripción del módulo, consultas predefinidas del alumno y montaje del contexto del Tutor IA.
- Documentación del RAG en `docs/IA/rag.md`.

**Iker – Backend, reels y documentación**

- Selector y servicio de reels de repaso (`src/reels/`), con pruebas.
- API de la biblioteca de reels (`routes/reels.ts`) y gestión de la sesión del alumno.
- Palabras clave en inglés en las preguntas de las lecciones para localizar los reels.
- Documentación de los reels de repaso y de la importación de subtítulos (`docs/IA/reels.md`, `LOCAL.md`, `docs/auth-api.md`).

**Jordi – Diseño y bitácora**

- Actualización de la bitácora con las entradas del proyecto.
- Incorporación del logo oficial de 480 Academy (`web/assets/logo_480.svg`) a los recursos gráficos.

### Integración y control de versiones

- Integración en `main` de las Pull Requests #21 (bitácora), #22 (recursos gráficos), #23 (estado del curso e itinerario), #25 (certificado SSL), #28 (pasarela Gemini) y #30 (consultas del RAG).
- La rama `feat/reels-backend` queda pendiente de integración.

### Problemas o incidencias

- El acceso desde el móvil al entorno local con HTTPS requirió ajustes de configuración y la automatización de la IP del ordenador.

### Próximos pasos

- Desarrollar el reproductor de lecciones.
- Incorporar las transcripciones en español para el RAG y los reels.
- Construir la API y la pantalla del Tutor IA sobre el RAG.

---

## 25-11-2026 – Avances de desarrollo e integración del equipo

**Responsables:** Víctor, Alex, Iker y Jordi  
**Área:** Frontend, Backend, IA y Documentación  
**Tipo:** Desarrollo e integración

### Objetivo

Avanzar en la implementación de las funcionalidades principales de 480 Academy e integrar los primeros desarrollos y documentación en la rama principal del repositorio.

### Trabajo realizado

**Víctor – Desarrollo**

- Implementación de las interfaces de inicio de sesión y creación de cuentas.
- Adaptación de las pantallas de autenticación a dispositivos móviles mediante TypeScript.
- Incorporación de filtros para el nombre del alumno.
- Desarrollo del catálogo y selector de cursos.
- Subida de un curso de prueba.
- Creación de `CONTEXTO_IA.md`y `DIRECTRICES_DISENO_VISUAL_IA.md`para dar contexto a la IA y mantener cohesión con el proyecto.
- Envío del correo a 480 con el enlace de Github del proyecto y las diferentes fotos de la documentación rellenada durante la primera jornada presencial del Hackadō.

**Alex – IA y protección de datos**

- Desarrollo de un servicio de protección de datos para el tratamiento de información mediante IA.
- Implementación de mecanismos de seudonimización de sesiones.
- Incorporación de filtros para detectar y proteger nombres, correos electrónicos, teléfonos y documentos personales.
- Preparación de pruebas para el backend.
- Documentación de los mecanismos de protección de datos.
- Incorporación de capturas de los mockups a los flujos de alumnos.

**Jordi – Diseño, prototipado y bitácora**

- Incorporación de los archivos del prototipo generado mediante Figma Make al repositorio, como referencia visual y funcional para el equipo de desarrollo.
- Registro en la bitácora.

### Integración y control de versiones

- Integración en `main` de las Pull Requests correspondientes a los desarrollos de autenticación, protección de datos y selector de cursos.

### Problemas o incidencias

No se registran incidencias concretas durante esta fase.

### Próximos pasos

- Continuar el desarrollo e integración de las funcionalidades pendientes.
- Validar el funcionamiento del registro, inicio de sesión y selector de cursos.
- Revisar la integración del servicio de protección de datos con las funcionalidades de IA.
- Conectar las interfaces con la base de datos.
- Mantener actualizada la documentación técnica y funcional.

---

---

## 24-11-2026 – Conceptualización del prototipo y primeros desarrollos

**Responsables:** Víctor, Iker y Jordi  
**Área:** Diseño UX/UI, Frontend, Backend y Documentación  
**Tipo:** Diseño, planificación y desarrollo

### Objetivo

Definir la experiencia de usuario y las principales funcionalidades de 480 Academy, avanzar en el diseño del prototipo y establecer las primeras bases técnicas y documentales del proyecto.

### Trabajo realizado

**Jordi – Diseño UX/UI y prototipado**

- Exploración de Figma Make para la generación del prototipo mediante IA.
- Definición de la estructura inicial de pantallas y flujos de navegación.

**Víctor – Desarrollo**

- Incorporación de la estructura inicial de la base de datos `Database.sql`.
- Actualización de las historias de usuario y especificaciones funcionales en `SPEC.md`.
- Configuración de Github Projects, creación de tareas y asignación.
- Preparación del entorno de desarrollo mediante Docker y Docker Compose para facilitar la ejecución local del proyecto.

**Iker – Documentación**

- Creación de `CONTRIBUTING.md` con las primeras pautas de colaboración y contribución al repositorio.
- Creación de `docs/decisiones.md` para registrar las decisiones técnicas y organizativas del proyecto.

### Decisiones y planteamientos

- Se cambia SupaBase por PostgreSQL.
- Mantener una identidad visual coherente con Cuatroochenta.
- Establecer una documentación común para facilitar la colaboración y el seguimiento de los cambios.

### Integración y control de versiones

- Incorporación a `main` de los primeros cambios relacionados con la base de datos, las historias de usuario y la documentación de colaboración y decisiones técnicas.
- Sincronización de los cambios de la rama principal mediante Git.

### Revisión y validación

- El equipo revisa y aprueba la estructura de la Base de Datos.

### Coordinación y entorno de desarrollo

- Se acuerda avanzar con la containerización del proyecto mediante Docker.

### Problemas o incidencias

No se registran incidencias concretas durante esta fase.

### Próximos pasos

- Completar los mockups y las pantallas del prototipo.
- Validar los flujos de navegación.
- Continuar el desarrollo del backend y la estructura de datos.
- Concretar el comportamiento de las funcionalidades de IA y del formato pódcast.

---

---

## 23-11-2026 – Planteamiento inicial del proyecto

**Responsables:** Víctor, Alex, Iker y Jordi  
**Área:** General  
**Tipo:** Planificación y documentación

### Objetivo

Definir el planteamiento inicial de la aplicación web para participar en el Hackadō.

### Trabajo realizado

- Definición inicial del stack tecnológico.
- Definición de la propuesta de solución y sus principales funcionalidades.
- Organización del equipo y distribución inicial de responsabilidades.
- Creación del repositorio en GitHub.
- Diseño de los primeros wireframes.
- Planteamiento de la arquitectura de la aplicación.
- Identificación de las posibles herramientas de IA que se utilizarán.

### Decisiones tomadas

**1. Stack tecnológico**

Se propone una arquitectura monolítica con una aplicación web responsive:

- **Frontend:** HTML, CSS y TypeScript.
- **Backend:** Express (Node.js + TypeScript), incluyendo el sistema RAG.
- **Base de datos:** Supabase.
- **Entorno de ejecución:** Docker Compose en local.

**2. Propuesta funcional**

Partiendo de la problemática detectada en 480 Academy —la baja tasa de consumo de los vídeos formativos, la dificultad para interiorizar los conocimientos antes de los exámenes y la limitada disponibilidad de tutores para ofrecer apoyo individualizado—, se plantea una solución basada en los siguientes pilares:

- **Evaluación inicial personalizada:** test de nivel para identificar los conocimientos que el alumno ya domina y adaptar su itinerario formativo.
- **Evaluación continua:** incorporación de cuestionarios durante los contenidos formativos y al finalizar las lecciones.
- **Tutor de IA:** asistente capaz de resolver dudas, explicar conceptos y ayudar al alumno a comprender sus errores.
- **Formato pódcast:** alternativa de consumo de los contenidos mediante audio.

**3. Organización del equipo**

Se establecen WhatsApp y Discord como canales de comunicación y coordinación.

Distribución inicial de responsabilidades:

| Integrante | Responsabilidades                                                                                     |
| ---------- | ----------------------------------------------------------------------------------------------------- |
| Jordi      | Frontend, bitácora (BITACORA.md), interfaz de preguntas y cuestionarios, borrador de la presentación. |
| Alex       | Integración de IA y desarrollo del tutor de IA.                                                       |
| Víctor     | Backend, base de datos y cuestionario inicial.                                                        |
| Iker       | Backend, base de datos, sección de reels y documentación (CONTRIBUTING.md, docs/decisiones.md).       |

**4. Arquitectura**

Se plantea un servidor centralizado que concentre la lógica de negocio y gestione la comunicación entre los usuarios, la base de datos, los modelos de IA y los servicios externos.

**5. Inteligencia artificial**

Se contempla utilizar Google Gemini Flash como modelo de IA para las funcionalidades inteligentes de la aplicación.

### Problemas o incidencias

No se registran incidencias durante esta fase.

### Próximos pasos

- Desarrollar los mockups y definir el flujo de navegación del usuario.
- Ampliar la documentación técnica y funcional.
- Concretar las tecnologías y servicios de IA definitivos.
- Comenzar el desarrollo del prototipo.
