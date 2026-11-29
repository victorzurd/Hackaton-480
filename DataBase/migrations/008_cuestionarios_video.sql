-- Restores synchronized video quizzes after 006 while retaining all final-exam locations.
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
            ((curso_id IS NOT NULL AND modulo_id IS NULL)
             OR (curso_id IS NULL AND modulo_id IS NOT NULL)))
        OR
        (tipo = 'intermedia' AND curso_id IS NULL
            AND modulo_id IS NOT NULL AND contenido_id IS NOT NULL)
        OR
        (tipo = 'final' AND (
            (contenido_id IS NULL AND
                ((curso_id IS NOT NULL AND modulo_id IS NULL)
                 OR (curso_id IS NULL AND modulo_id IS NOT NULL)))
            OR (curso_id IS NULL AND modulo_id IS NOT NULL
                AND contenido_id IS NOT NULL)
        ))
        OR
        (tipo = 'cuestionario_video' AND curso_id IS NULL
            AND modulo_id IS NOT NULL AND contenido_id IS NOT NULL)
    );

ALTER TABLE academy.preguntas
    ADD COLUMN IF NOT EXISTS tiempo_aparicion INTEGER;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'academy'
          AND table_name = 'preguntas'
          AND column_name = 'tiempo_aparicion'
          AND udt_name = 'int4'
          AND is_nullable = 'YES'
    ) THEN
        RAISE EXCEPTION 'academy.preguntas.tiempo_aparicion tiene una definicion incompatible.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM academy.evaluaciones
        WHERE tipo = 'cuestionario_video'
        GROUP BY contenido_id
        HAVING contenido_id IS NULL OR count(*) > 1
    ) THEN
        RAISE EXCEPTION 'Hay cuestionarios de video sin contenido o duplicados por contenido.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM academy.evaluaciones
        WHERE tipo = 'final' AND curso_id IS NOT NULL
        GROUP BY curso_id
        HAVING count(*) > 1
    ) THEN
        RAISE EXCEPTION 'Hay varios examenes finales asociados al mismo curso.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM academy.preguntas
        WHERE tiempo_aparicion < 0
    ) THEN
        RAISE EXCEPTION 'Hay preguntas con tiempo_aparicion negativo.';
    END IF;
END
$$;

ALTER TABLE academy.preguntas
    DROP CONSTRAINT IF EXISTS preguntas_tiempo_aparicion_check,
    DROP CONSTRAINT IF EXISTS ck_preguntas_tiempo_aparicion;

ALTER TABLE academy.preguntas
    ADD CONSTRAINT ck_preguntas_tiempo_aparicion
    CHECK (tiempo_aparicion IS NULL OR tiempo_aparicion >= 0);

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

DO $$
DECLARE
    existing_index RECORD;
    existing_columns TEXT[];
    existing_predicate TEXT;
BEGIN
    SELECT index_class.relname AS index_name,
           table_class.relname AS table_name,
           table_namespace.nspname AS table_schema,
           access_method.amname AS access_method,
           index_row.indisunique AS is_unique,
           index_row.indisvalid AS is_valid,
           index_row.indisready AS is_ready,
           index_row.indnatts = index_row.indnkeyatts AS has_no_included_columns,
           index_row.indrelid,
           index_row.indexrelid
    INTO existing_index
    FROM pg_index index_row
    JOIN pg_class index_class ON index_class.oid = index_row.indexrelid
    JOIN pg_class table_class ON table_class.oid = index_row.indrelid
    JOIN pg_namespace index_namespace ON index_namespace.oid = index_class.relnamespace
    JOIN pg_namespace table_namespace ON table_namespace.oid = table_class.relnamespace
    JOIN pg_am access_method ON access_method.oid = index_class.relam
    WHERE index_namespace.nspname = 'academy'
      AND index_class.relname = 'uq_evaluacion_cuestionario_video';

    IF FOUND THEN
        SELECT array_agg(attribute.attname::text ORDER BY key.ordinal)
        INTO existing_columns
        FROM pg_index index_row
        CROSS JOIN LATERAL unnest(index_row.indkey) WITH ORDINALITY AS key(attnum, ordinal)
        JOIN pg_attribute attribute
          ON attribute.attrelid = index_row.indrelid
         AND attribute.attnum = key.attnum
        WHERE index_row.indexrelid = existing_index.indexrelid
          AND key.ordinal <= index_row.indnkeyatts;

        SELECT regexp_replace(
                   regexp_replace(
                       lower(pg_get_expr(index_row.indpred, index_row.indrelid)),
                       '::(character varying|text)', '', 'g'
                   ),
                   '\s+', '', 'g'
               )
        INTO existing_predicate
        FROM pg_index index_row
        WHERE index_row.indexrelid = existing_index.indexrelid;

        IF existing_index.table_name <> 'evaluaciones'
           OR existing_index.table_schema <> 'academy'
           OR existing_index.access_method <> 'btree'
           OR NOT existing_index.is_unique
           OR NOT existing_index.is_valid
           OR NOT existing_index.is_ready
           OR NOT existing_index.has_no_included_columns
           OR existing_columns IS DISTINCT FROM ARRAY['contenido_id']::TEXT[]
           OR existing_predicate IS DISTINCT FROM '((tipo)=''cuestionario_video'')' THEN
            RAISE EXCEPTION 'uq_evaluacion_cuestionario_video existe con una definicion incompatible.';
        END IF;
    ELSE
        EXECUTE 'CREATE UNIQUE INDEX uq_evaluacion_cuestionario_video
                 ON academy.evaluaciones(contenido_id)
                 WHERE tipo = ''cuestionario_video''';
    END IF;

    SELECT index_class.relname AS index_name,
           table_class.relname AS table_name,
           table_namespace.nspname AS table_schema,
           access_method.amname AS access_method,
           index_row.indisunique AS is_unique,
           index_row.indisvalid AS is_valid,
           index_row.indisready AS is_ready,
           index_row.indnatts = index_row.indnkeyatts AS has_no_included_columns,
           index_row.indrelid,
           index_row.indexrelid
    INTO existing_index
    FROM pg_index index_row
    JOIN pg_class index_class ON index_class.oid = index_row.indexrelid
    JOIN pg_class table_class ON table_class.oid = index_row.indrelid
    JOIN pg_namespace index_namespace ON index_namespace.oid = index_class.relnamespace
    JOIN pg_namespace table_namespace ON table_namespace.oid = table_class.relnamespace
    JOIN pg_am access_method ON access_method.oid = index_class.relam
    WHERE index_namespace.nspname = 'academy'
      AND index_class.relname = 'uq_evaluacion_final_curso';

    IF FOUND THEN
        SELECT array_agg(attribute.attname::text ORDER BY key.ordinal)
        INTO existing_columns
        FROM pg_index index_row
        CROSS JOIN LATERAL unnest(index_row.indkey) WITH ORDINALITY AS key(attnum, ordinal)
        JOIN pg_attribute attribute
          ON attribute.attrelid = index_row.indrelid
         AND attribute.attnum = key.attnum
        WHERE index_row.indexrelid = existing_index.indexrelid
          AND key.ordinal <= index_row.indnkeyatts;

        SELECT regexp_replace(
                   regexp_replace(
                       lower(pg_get_expr(index_row.indpred, index_row.indrelid)),
                       '::(character varying|text)', '', 'g'
                   ),
                   '\s+', '', 'g'
               )
        INTO existing_predicate
        FROM pg_index index_row
        WHERE index_row.indexrelid = existing_index.indexrelid;

        IF existing_index.table_name <> 'evaluaciones'
           OR existing_index.table_schema <> 'academy'
           OR existing_index.access_method <> 'btree'
           OR NOT existing_index.is_unique
           OR NOT existing_index.is_valid
           OR NOT existing_index.is_ready
           OR NOT existing_index.has_no_included_columns
           OR existing_columns IS DISTINCT FROM ARRAY['curso_id']::TEXT[]
           OR existing_predicate IS DISTINCT FROM '(((tipo)=''final'')and(curso_idisnotnull))' THEN
            RAISE EXCEPTION 'uq_evaluacion_final_curso existe con una definicion incompatible.';
        END IF;
    ELSE
        EXECUTE 'CREATE UNIQUE INDEX uq_evaluacion_final_curso
                 ON academy.evaluaciones(curso_id)
                 WHERE tipo = ''final'' AND curso_id IS NOT NULL';
    END IF;
END
$$;
