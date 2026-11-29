-- Palabras clave para encontrar el tramo del vídeo de cada actividad (reels de repaso).
--
-- La migración 005 sustituye la configuración de las actividades de los tests por
-- vídeo, y con ello las `palabras_clave` del seed. Sin ellas, el selector de reels
-- solo busca el concepto en español tal cual y casi nunca lo encuentra en los
-- subtítulos, así que los reels de los tests y del examen final se quedaban sin clip.
--
-- Se ejecuta después de la 005 en cada arranque y solo añade la clave
-- `palabras_clave`; el resto de la configuración queda como está.
-- Palabras en inglés (subtítulos originales) y algunas en español (traducción).
-- Ver docs/IA/reels.md, «Palabras clave».
WITH palabras(modulo, orden, lista) AS (
  VALUES
  ('Funciones y variables', 1, '["define a function", "call a function", "calling a function", "def"]'::jsonb),
  ('Funciones y variables', 2, '["parameter", "parameters", "argument", "arguments", "return value"]'::jsonb),
  ('Condicionales', 1, '["elif", "else", "if statement"]'::jsonb),
  ('Condicionales', 2, '["elif", "equals equals", "comparison operator", "comparison"]'::jsonb),
  ('Bucles', 1, '["for loop", "iterate", "iteration"]'::jsonb),
  ('Bucles', 2, '["break", "continue", "range"]'::jsonb),
  ('Excepciones', 1, '["try", "except", "valueerror"]'::jsonb),
  ('Excepciones', 2, '["raise", "except", "exception", "exceptions"]'::jsonb),
  ('Bibliotecas', 1, '["import", "pip install", "library", "libraries"]'::jsonb),
  ('Bibliotecas', 2, '["pip", "pypi", "package", "packages", "json"]'::jsonb),
  ('Pruebas unitarias', 1, '["pytest", "unit test", "unit tests"]'::jsonb),
  ('Pruebas unitarias', 2, '["assert", "assertionerror", "pytest"]'::jsonb),
  ('Lectura y escritura de archivos', 1, '["with open", "open", "read", "context manager"]'::jsonb),
  ('Lectura y escritura de archivos', 2, '["csv", "with open", "mode"]'::jsonb),
  ('Expresiones regulares', 1, '["fullmatch", "digit", "digits", "pattern"]'::jsonb),
  ('Expresiones regulares', 2, '["re.search", "re.sub", "re.fullmatch", "fullmatch"]'::jsonb),
  ('Programación orientada a objetos', 1, '["class", "instance", "object", "objects"]'::jsonb),
  ('Programación orientada a objetos', 2, '["self", "__init__", "dunder init", "method", "methods"]'::jsonb),
  ('Conceptos adicionales', 1, '["list comprehension", "list comprehensions", "comprehension", "comprensión de listas"]'::jsonb),
  ('Conceptos adicionales', 2, '["args", "kwargs", "yield", "generator", "generators"]'::jsonb)
)
UPDATE academy.preguntas pregunta
SET configuracion = COALESCE(pregunta.configuracion, '{}'::jsonb) || jsonb_build_object('palabras_clave', palabras.lista)
FROM academy.evaluacion_preguntas ep
JOIN academy.evaluaciones evaluacion ON evaluacion.id = ep.evaluacion_id AND evaluacion.tipo = 'intermedia'
JOIN academy.preguntas objetivo ON objetivo.id = ep.pregunta_id
JOIN academy.modulos modulo ON modulo.id = objetivo.modulo_id
JOIN academy.cursos curso ON curso.id = modulo.curso_id
  AND curso.titulo = 'Introducción a Python — CS50P (demo)'
JOIN palabras ON palabras.modulo = modulo.titulo AND palabras.orden = ep.orden
WHERE pregunta.id = objetivo.id
  AND pregunta.configuracion->'palabras_clave' IS NULL;
