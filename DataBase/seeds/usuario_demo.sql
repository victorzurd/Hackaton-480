-- Alumna de demostración con el curso CS50P superado y su certificado.
--
-- Sirve para enseñar en la demo el final del recorrido (curso superado, diploma y
-- verificación pública) sin tener que hacer todo el curso en directo. Los datos son
-- ficticios. Las credenciales están en LOCAL.md («Usuaria de demostración»).
--
-- Se ejecuta en cada arranque, al final de las migraciones, y no duplica nada:
-- si la cuenta ya existe, solo completa lo que le falte.

INSERT INTO academy.usuarios
    (nombre, apellidos, email, password_hash, edad, consentimiento_datos,
     fecha_consentimiento_datos, bolsa_trabajo, rol)
VALUES
    ('Ana', 'Demo', 'demo@480academy.test',
     'scrypt$32768$8$1$CcYEKbIlTX1UTe5yb2PYJA$UsERyGhpUfPT73si0LNAk0NMZC6CIk2vETSpZZePHuzULFphsGJHYJ_i-_YZYa6rX9KWIjEIzozwdaCfbhl44Q',
     21, TRUE, CURRENT_TIMESTAMP, FALSE, 'alumno')
ON CONFLICT (email) DO NOTHING;

-- Matrícula finalizada: es lo que marca el curso como superado.
INSERT INTO academy.matriculas (alumno_id, curso_id, fecha_matricula, estado)
SELECT alumna.id, curso.id, CURRENT_TIMESTAMP - INTERVAL '21 days', 'finalizado'
FROM academy.usuarios alumna, academy.cursos curso
WHERE alumna.email = 'demo@480academy.test'
  AND curso.titulo = 'Introducción a Python — CS50P (demo)'
ON CONFLICT (alumno_id, curso_id) DO UPDATE SET estado = 'finalizado';

-- Examen inicial, tests de cada vídeo y examen final, completados.
INSERT INTO academy.intentos_evaluacion
    (alumno_id, evaluacion_id, numero_intento, estado, puntuacion, fecha_inicio, fecha_fin)
SELECT alumna.id, evaluacion.id, 1, 'completado',
       CASE evaluacion.tipo WHEN 'final' THEN 90 WHEN 'intermedia' THEN 100 ELSE NULL END,
       CURRENT_TIMESTAMP - INTERVAL '20 days', CURRENT_TIMESTAMP - INTERVAL '20 days'
FROM academy.usuarios alumna
JOIN academy.cursos curso ON curso.titulo = 'Introducción a Python — CS50P (demo)'
JOIN academy.evaluaciones evaluacion ON evaluacion.tipo IN ('inicial', 'intermedia', 'final')
LEFT JOIN academy.modulos modulo ON modulo.id = evaluacion.modulo_id
WHERE alumna.email = 'demo@480academy.test'
  AND (evaluacion.curso_id = curso.id OR modulo.curso_id = curso.id)
  AND NOT EXISTS (
    SELECT 1 FROM academy.intentos_evaluacion ya
    WHERE ya.alumno_id = alumna.id AND ya.evaluacion_id = evaluacion.id
  );

-- Itinerario: un bloque por módulo con sus vídeos completados.
INSERT INTO academy.itinerarios (alumno_id, modulo_id, orden_personalizado, fecha_generacion)
SELECT alumna.id, modulo.id, modulo.orden, CURRENT_TIMESTAMP - INTERVAL '20 days'
FROM academy.usuarios alumna
JOIN academy.cursos curso ON curso.titulo = 'Introducción a Python — CS50P (demo)'
JOIN academy.modulos modulo ON modulo.curso_id = curso.id
WHERE alumna.email = 'demo@480academy.test'
ON CONFLICT (alumno_id, modulo_id) DO NOTHING;

INSERT INTO academy.itinerario_contenidos (itinerario_id, contenido_id, modulo_id, orden, estado, motivo)
SELECT itinerario.id, contenido.id, contenido.modulo_id, contenido.orden, 'completado', 'completado'
FROM academy.usuarios alumna
JOIN academy.itinerarios itinerario ON itinerario.alumno_id = alumna.id
JOIN academy.contenidos contenido
  ON contenido.modulo_id = itinerario.modulo_id AND contenido.tipo = 'video' AND contenido.disponible
WHERE alumna.email = 'demo@480academy.test'
ON CONFLICT (itinerario_id, contenido_id) DO NOTHING;

-- Todos los vídeos vistos.
INSERT INTO academy.progreso_contenido
    (alumno_id, contenido_id, estado, porcentaje, ultimo_segundo_visto,
     fecha_inicio, fecha_actualizacion, fecha_completado)
SELECT alumna.id, contenido.id, 'completado', 100, contenido.duracion_segundos,
       CURRENT_TIMESTAMP - INTERVAL '20 days', CURRENT_TIMESTAMP - INTERVAL '2 days',
       CURRENT_TIMESTAMP - INTERVAL '2 days'
FROM academy.usuarios alumna
JOIN academy.cursos curso ON curso.titulo = 'Introducción a Python — CS50P (demo)'
JOIN academy.modulos modulo ON modulo.curso_id = curso.id
JOIN academy.contenidos contenido
  ON contenido.modulo_id = modulo.id AND contenido.tipo = 'video' AND contenido.disponible
WHERE alumna.email = 'demo@480academy.test'
ON CONFLICT (alumno_id, contenido_id) DO NOTHING;

-- Certificado con un código fijo (solo letras y números), para poder enseñar la
-- verificación pública. Si la alumna ya tenía certificado con otro código, se cambia.
INSERT INTO academy.certificados
    (alumno_id, curso_id, codigo_verificacion, alumno_nombre, curso_titulo, fecha_emision, estado)
SELECT alumna.id, curso.id,
       'HUenP3zpUj1iafQZ23NVUVHSV8R5XhdMA4mPGiR1pj7',
       'Ana Demo', curso.titulo, CURRENT_TIMESTAMP - INTERVAL '1 day', 'valido'
FROM academy.usuarios alumna, academy.cursos curso
WHERE alumna.email = 'demo@480academy.test'
  AND curso.titulo = 'Introducción a Python — CS50P (demo)'
ON CONFLICT (alumno_id, curso_id) DO UPDATE
SET codigo_verificacion = EXCLUDED.codigo_verificacion
WHERE academy.certificados.codigo_verificacion <> EXCLUDED.codigo_verificacion;
