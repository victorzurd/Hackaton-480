-- Pódcast de demostración de la lección «Condicionales» del curso CS50P.
--
-- En el producto, los pódcast de un curso se generarían al crearlo. Con los límites de la
-- API de Gemini no se pueden generar todos, así que para la demo se incluye uno ya hecho:
-- el MP3 está en media/podcasts/condicionales.mp3 (se sirve en /media/...) y aquí se
-- registra como disponible, para que cualquiera lo tenga en su base de datos al arrancar.
--
-- Se ejecuta en cada arranque. Si esa lección ya tiene un pódcast disponible (por ejemplo,
-- generado con IA en ese equipo), lo respeta; si no tiene o se quedó en error, pone este.
INSERT INTO academy.podcasts
    (contenido_origen_id, titulo, guion, url_audio, duracion_segundos, estado, fecha_generacion)
SELECT contenido.id,
       'Dominando los condicionales en Python',
       NULL,
       '/media/podcasts/condicionales.mp3',
       278,
       'disponible',
       CURRENT_TIMESTAMP
FROM academy.contenidos contenido
JOIN academy.modulos modulo ON modulo.id = contenido.modulo_id
JOIN academy.cursos curso ON curso.id = modulo.curso_id
WHERE curso.titulo = 'Introducción a Python — CS50P (demo)'
  AND contenido.titulo = 'Condicionales'
  AND contenido.tipo = 'video'
ON CONFLICT (contenido_origen_id) DO UPDATE
SET titulo = EXCLUDED.titulo,
    guion = EXCLUDED.guion,
    url_audio = EXCLUDED.url_audio,
    duracion_segundos = EXCLUDED.duracion_segundos,
    estado = EXCLUDED.estado,
    fecha_generacion = EXCLUDED.fecha_generacion
WHERE academy.podcasts.estado <> 'disponible';
