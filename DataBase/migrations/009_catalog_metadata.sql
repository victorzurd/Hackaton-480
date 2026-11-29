ALTER TABLE academy.cursos
    ADD COLUMN IF NOT EXISTS categoria VARCHAR(80),
    ADD COLUMN IF NOT EXISTS nivel VARCHAR(40),
    ADD COLUMN IF NOT EXISTS portada_url TEXT;

-- La ficha del curso de demostración también guarda sus metadatos en la base de datos.
UPDATE academy.cursos
SET categoria = COALESCE(categoria, 'Programación'),
    nivel = COALESCE(nivel, 'Inicial'),
    portada_url = COALESCE(portada_url, '/assets/programacion-python.jpg')
WHERE LOWER(titulo) LIKE '%python%';
