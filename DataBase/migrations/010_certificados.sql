CREATE TABLE IF NOT EXISTS academy.certificados (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    alumno_id BIGINT NOT NULL REFERENCES academy.usuarios(id) ON DELETE CASCADE,
    curso_id BIGINT NOT NULL REFERENCES academy.cursos(id) ON DELETE CASCADE,
    codigo_verificacion VARCHAR(64) NOT NULL UNIQUE,
    alumno_nombre VARCHAR(255) NOT NULL,
    curso_titulo VARCHAR(200) NOT NULL,
    fecha_emision TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    estado VARCHAR(16) NOT NULL DEFAULT 'valido'
        CHECK (estado IN ('valido', 'revocado')),
    UNIQUE (alumno_id, curso_id)
);
