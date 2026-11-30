-- Caducidad de los certificados.
--
-- Cada curso indica cuántos meses es válido su certificado (`validez_certificado_meses`).
-- Si es NULL, el certificado no caduca (es el caso del curso CS50P de la demo).
-- Al emitir un certificado se calcula y guarda su `fecha_caducidad` (NULL si no caduca);
-- la verificación pública lo muestra como «caducado» cuando esa fecha ha pasado.
--
-- Se ejecuta en cada arranque: todo es idempotente.

ALTER TABLE academy.cursos
    ADD COLUMN IF NOT EXISTS validez_certificado_meses INTEGER;

ALTER TABLE academy.certificados
    ADD COLUMN IF NOT EXISTS fecha_caducidad TIMESTAMPTZ;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'academy.cursos'::regclass AND conname = 'ck_cursos_validez_certificado'
    ) THEN
        ALTER TABLE academy.cursos
            ADD CONSTRAINT ck_cursos_validez_certificado
            CHECK (validez_certificado_meses IS NULL OR validez_certificado_meses > 0);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'academy.certificados'::regclass AND conname = 'ck_certificados_caducidad'
    ) THEN
        ALTER TABLE academy.certificados
            ADD CONSTRAINT ck_certificados_caducidad
            CHECK (fecha_caducidad IS NULL OR fecha_caducidad > fecha_emision);
    END IF;
END
$$;
