-- Iqtidorli talabalar: mustaqil plugin sxemasi. Asosiy jadvallar faqat FK/SELECT.
CREATE TABLE IF NOT EXISTS iqtidorli_talabalar_yutuqlar (
  id BIGSERIAL PRIMARY KEY,
  student_id BIGINT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  turi VARCHAR(20) NOT NULL CHECK (turi IN ('tadbir','olimpiada','sport','ilmiy','ijodiy','boshqa')),
  nomi VARCHAR(180) NOT NULL,
  tavsif TEXT,
  daraja VARCHAR(20) NOT NULL DEFAULT 'universitet' CHECK (daraja IN ('universitet','tuman','viloyat','respublika','xalqaro')),
  tashkilot VARCHAR(180),
  sana DATE NOT NULL,
  natija VARCHAR(120),
  dalil_url VARCHAR(500),
  status VARCHAR(20) NOT NULL DEFAULT 'kutilmoqda' CHECK (status IN ('kutilmoqda','tasdiqlandi','rad_etildi')),
  izoh TEXT,
  reviewed_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (length(trim(nomi)) > 0)
);
CREATE INDEX IF NOT EXISTS ix_iqtidorli_talabalar_student ON iqtidorli_talabalar_yutuqlar(student_id, sana DESC);
CREATE INDEX IF NOT EXISTS ix_iqtidorli_talabalar_status ON iqtidorli_talabalar_yutuqlar(status, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_iqtidorli_talabalar_turi ON iqtidorli_talabalar_yutuqlar(turi, sana DESC);
