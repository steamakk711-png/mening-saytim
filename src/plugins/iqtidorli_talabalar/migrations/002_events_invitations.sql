-- Tadbirlar va shaxsiy takliflar. Asosiy jadvallar o'zgartirilmaydi.
CREATE TABLE IF NOT EXISTS iqtidorli_talabalar_tadbirlar (
  id BIGSERIAL PRIMARY KEY,
  nomi VARCHAR(180) NOT NULL CHECK (length(trim(nomi)) > 0),
  turi VARCHAR(30) NOT NULL CHECK (turi IN ('olimpiada','tanlov','sport','ilmiy','ijodiy','seminar','boshqa')),
  tavsif TEXT,
  sana DATE NOT NULL,
  boshlanish_vaqti TIME NOT NULL,
  manzil VARCHAR(250) NOT NULL CHECK (length(trim(manzil)) > 0),
  tashkilotchi VARCHAR(180),
  fakultet_ids BIGINT[] NOT NULL DEFAULT '{}',
  guruh_kodlari TEXT[] NOT NULL DEFAULT '{}',
  kalit_sozlar TEXT[] NOT NULL DEFAULT '{}',
  holat VARCHAR(20) NOT NULL DEFAULT 'faol' CHECK (holat IN ('faol','bekor_qilindi','yakunlandi')),
  created_by BIGINT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE iqtidorli_talabalar_tadbirlar ADD COLUMN IF NOT EXISTS guruh_kodlari TEXT[] NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS ix_iqtidorli_tadbir_sana ON iqtidorli_talabalar_tadbirlar(sana, holat);

CREATE TABLE IF NOT EXISTS iqtidorli_talabalar_takliflar (
  id BIGSERIAL PRIMARY KEY,
  tadbir_id BIGINT NOT NULL REFERENCES iqtidorli_talabalar_tadbirlar(id) ON DELETE CASCADE,
  student_id BIGINT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  tavsiya_turi VARCHAR(20) NOT NULL CHECK (tavsiya_turi IN ('fakultet','iqtidor')),
  tavsiya_izohi VARCHAR(300),
  javob VARCHAR(20) NOT NULL DEFAULT 'kutilmoqda' CHECK (javob IN ('kutilmoqda','qabul_qildi','rad etdi')),
  javob_vaqti TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(tadbir_id, student_id)
);
CREATE INDEX IF NOT EXISTS ix_iqtidorli_taklif_student ON iqtidorli_talabalar_takliflar(student_id, javob, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_iqtidorli_taklif_event ON iqtidorli_talabalar_takliflar(tadbir_id, javob);
