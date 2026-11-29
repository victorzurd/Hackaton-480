ALTER TABLE academy.evaluaciones
    DROP CONSTRAINT IF EXISTS evaluaciones_tipo_check,
    DROP CONSTRAINT IF EXISTS ck_evaluaciones_tipo;

ALTER TABLE academy.evaluaciones
    ADD CONSTRAINT ck_evaluaciones_tipo
    CHECK (tipo IN ('inicial', 'intermedia', 'final', 'cuestionario_video'));

ALTER TABLE academy.evaluaciones
    DROP CONSTRAINT IF EXISTS ck_evaluaciones_ubicacion;

ALTER TABLE academy.evaluaciones
    ADD CONSTRAINT ck_evaluaciones_ubicacion CHECK (
        (tipo = 'inicial' AND contenido_id IS NULL AND
            ((curso_id IS NOT NULL AND modulo_id IS NULL) OR (curso_id IS NULL AND modulo_id IS NOT NULL)))
        OR
        (tipo IN ('intermedia', 'final', 'cuestionario_video') AND curso_id IS NULL AND modulo_id IS NOT NULL AND contenido_id IS NOT NULL)
    );

CREATE UNIQUE INDEX IF NOT EXISTS uq_evaluacion_cuestionario_video
    ON academy.evaluaciones(contenido_id)
    WHERE tipo = 'cuestionario_video';

ALTER TABLE academy.preguntas
    ADD COLUMN IF NOT EXISTS tiempo_aparicion INTEGER;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'academy.preguntas'::regclass
          AND conname = 'ck_preguntas_tiempo_aparicion'
    ) THEN
        ALTER TABLE academy.preguntas
            ADD CONSTRAINT ck_preguntas_tiempo_aparicion
            CHECK (tiempo_aparicion IS NULL OR tiempo_aparicion >= 0);
    END IF;
END
$$;

ALTER TABLE academy.preguntas
    DROP CONSTRAINT IF EXISTS preguntas_tipo_interaccion_check,
    DROP CONSTRAINT IF EXISTS ck_preguntas_tipo_interaccion;

ALTER TABLE academy.preguntas
    ADD CONSTRAINT ck_preguntas_tipo_interaccion
    CHECK (
        tipo_interaccion IS NULL OR
        tipo_interaccion IN (
            'texto',
            'opcion_multiple',
            'verdadero_falso',
            'drag_drop',
            'asociacion',
            'flechas',
            'respuesta_oral',
            'ordenar',
            'completar_espacios'
        )
    );
