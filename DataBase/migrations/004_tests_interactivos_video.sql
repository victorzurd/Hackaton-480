-- Convierte los tests intermedios de la demo en actividades de arrastrar y unir.
-- Los identificadores de respuesta siguen siendo opacos; el texto visible
-- procede de las opciones que ya estaban cargadas en el seed.
-- Los vínculos originales de repaso se conservan sin cambios.
UPDATE academy.preguntas pregunta
SET tipo_interaccion = CASE WHEN ep.orden % 2 = 0 THEN 'asociacion' ELSE 'drag_drop' END,
    configuracion = COALESCE(pregunta.configuracion, '{}'::jsonb) || jsonb_build_object(
      'modo', CASE WHEN ep.orden % 2 = 0 THEN 'unir_parejas' ELSE 'clasificar' END,
      'instruccion', CASE WHEN ep.orden % 2 = 0
        THEN 'Une el concepto con la respuesta que resuelve la actividad.'
        ELSE 'Arrastra la respuesta que resuelve la actividad a la zona de respuesta.' END,
      'zonaDestino', jsonb_build_object('id', 'respuesta', 'texto', 'Respuesta'),
      'origen', jsonb_build_object('id', 'concepto', 'texto', COALESCE(pregunta.concepto, 'Concepto')),
      'elementos', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('id', opcion.valor, 'texto', opcion.texto)
                         ORDER BY opcion.orden)
        FROM academy.opciones_pregunta opcion
        WHERE opcion.pregunta_id = pregunta.id
      ), '[]'::jsonb)
    ),
    respuesta_correcta = CASE WHEN ep.orden % 2 = 0
      THEN jsonb_build_object('asociaciones', jsonb_build_object('concepto', pregunta.respuesta_correcta->>'valor'))
      ELSE jsonb_build_object('elemento', pregunta.respuesta_correcta->>'valor') END
FROM academy.evaluacion_preguntas ep
JOIN academy.evaluaciones evaluacion ON evaluacion.id = ep.evaluacion_id
WHERE ep.pregunta_id = pregunta.id
  AND ep.origen <> 'original'
  AND evaluacion.tipo = 'intermedia'
  AND pregunta.tipo_interaccion IN ('opcion_multiple', 'drag_drop')
  AND pregunta.respuesta_correcta ? 'valor'
  AND EXISTS (
    SELECT 1
    FROM academy.modulos modulo
    JOIN academy.cursos curso ON curso.id = modulo.curso_id
    WHERE modulo.id = pregunta.modulo_id
      AND curso.titulo = 'Introducción a Python — CS50P (demo)'
  );

