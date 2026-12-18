-- 003_excel_import: fakultet -> yonalish -> guruh, Excel import staging
CREATE TABLE IF NOT EXISTS yonalishlar (
  id BIGSERIAL PRIMARY KEY,
  nomi VARCHAR(200) NOT NULL,
  fakultet_id BIGINT NOT NULL REFERENCES bolimlar(id) ON DELETE RESTRICT,
  status BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT yonalishlar_nomi_fakultet_uq UNIQUE (fakultet_id, nomi)
);
ALTER TABLE guruhlar ADD COLUMN IF NOT EXISTS yonalish_id BIGINT;
DO $$ BEGIN
  ALTER TABLE guruhlar ADD CONSTRAINT guruhlar_yonalish_fk
    FOREIGN KEY (yonalish_id) REFERENCES yonalishlar(id) ON DELETE RESTRICT;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS ix_yonalishlar_fakultet ON yonalishlar(fakultet_id);
CREATE INDEX IF NOT EXISTS ix_guruhlar_yonalish ON guruhlar(yonalish_id);

CREATE TABLE IF NOT EXISTS excel_import_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  payload JSONB NOT NULL,
  summary JSONB NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'preview',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '30 minutes'),
  CONSTRAINT excel_import_batches_status_check CHECK (status IN ('preview','done','cancelled'))
);
CREATE INDEX IF NOT EXISTS ix_excel_import_batches_owner ON excel_import_batches(created_by, created_at DESC);
