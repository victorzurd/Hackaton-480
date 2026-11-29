-- Un pódcast por vídeo: lo genera el primer alumno que lo pide y lo comparten todos.
CREATE UNIQUE INDEX IF NOT EXISTS uq_podcasts_contenido_origen
ON academy.podcasts(contenido_origen_id);
