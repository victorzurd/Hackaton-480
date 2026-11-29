-- El examen final pertenece al curso y reúne preguntas de sus tests por vídeo.
ALTER TABLE academy.evaluaciones DROP CONSTRAINT IF EXISTS ck_evaluaciones_ubicacion;
ALTER TABLE academy.evaluaciones ADD CONSTRAINT ck_evaluaciones_ubicacion CHECK (
  (tipo = 'inicial' AND contenido_id IS NULL AND ((curso_id IS NOT NULL AND modulo_id IS NULL) OR (curso_id IS NULL AND modulo_id IS NOT NULL)))
  OR (tipo = 'intermedia' AND curso_id IS NULL AND modulo_id IS NOT NULL AND contenido_id IS NOT NULL)
  OR (tipo = 'final' AND ((contenido_id IS NULL AND ((curso_id IS NOT NULL AND modulo_id IS NULL) OR (curso_id IS NULL AND modulo_id IS NOT NULL)))
       OR (curso_id IS NULL AND modulo_id IS NOT NULL AND contenido_id IS NOT NULL)))
  -- Cuestionarios sincronizados con el vídeo (008): se ejecuta en cada arranque, con o sin ellos guardados.
  OR (tipo = 'cuestionario_video' AND curso_id IS NULL AND modulo_id IS NOT NULL AND contenido_id IS NOT NULL)
);
DROP INDEX IF EXISTS academy.uq_evaluacion_final;
CREATE UNIQUE INDEX IF NOT EXISTS uq_evaluacion_final_curso ON academy.evaluaciones(curso_id) WHERE tipo = 'final' AND curso_id IS NOT NULL;

INSERT INTO academy.evaluaciones (curso_id, tipo, titulo, descripcion)
SELECT curso.id, 'final', 'Examen final: ' || curso.titulo,
       'Conversación oral con el tutor IA sobre los contenidos del itinerario. Se supera con al menos un 70%.'
FROM academy.cursos curso
WHERE EXISTS (SELECT 1 FROM academy.contenidos c JOIN academy.modulos m ON m.id = c.modulo_id WHERE m.curso_id = curso.id AND c.disponible = TRUE)
ON CONFLICT DO NOTHING;

INSERT INTO academy.evaluacion_preguntas (evaluacion_id, pregunta_id, orden, origen)
SELECT final.id, ep.pregunta_id,
       (COALESCE((SELECT MAX(actual.orden) FROM academy.evaluacion_preguntas actual WHERE actual.evaluacion_id = final.id), 0)
        + ROW_NUMBER() OVER (PARTITION BY final.id ORDER BY modulo.orden, contenido.orden, ep.orden, ep.pregunta_id))::integer,
       'original'
FROM academy.evaluaciones final
JOIN academy.modulos modulo ON modulo.curso_id = final.curso_id
JOIN academy.contenidos contenido ON contenido.modulo_id = modulo.id AND contenido.disponible = TRUE
JOIN academy.evaluaciones intermedia ON intermedia.contenido_id = contenido.id AND intermedia.tipo = 'intermedia'
JOIN academy.evaluacion_preguntas ep ON ep.evaluacion_id = intermedia.id
WHERE final.tipo = 'final' AND final.curso_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM academy.evaluacion_preguntas ya WHERE ya.evaluacion_id = final.id AND ya.pregunta_id = ep.pregunta_id)
ON CONFLICT (evaluacion_id, pregunta_id) DO NOTHING;
