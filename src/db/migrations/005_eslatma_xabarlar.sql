-- =====================================================================
-- 005_eslatma_xabarlar — foydalanuvchi eslatmalari (kalendar/reminder) va admin xabarlari.
--  eslatmalar     : bitta eslatma yoki xabar (shaxsiy yoki auditoriyaga), 3 daraja: oddiy / zarur / majburiy
--  eslatma_qabul  : kimga yetkazilgani, tasdiqlagani va takrorlash holati
-- =====================================================================
CREATE TABLE IF NOT EXISTS eslatmalar (
  id             BIGSERIAL PRIMARY KEY,
  yaratuvchi_id  BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  turi           VARCHAR(10) NOT NULL DEFAULT 'oddiy' CHECK (turi IN ('oddiy', 'zarur', 'majburiy')),
  sarlavha       VARCHAR(200) NOT NULL,
  matn           TEXT NOT NULL DEFAULT '',
  yuborish_vaqti TIMESTAMPTZ NOT NULL,
  -- {"shaxsiy": true}  yoki  {"rollar": [...], "rektorat": bool, "fakultet": id, "guruh": "...", "kurs": n, "users": [id...]}
  auditoriya     JSONB NOT NULL,
  holat          VARCHAR(12) NOT NULL DEFAULT 'rejalangan' CHECK (holat IN ('rejalangan', 'yuborildi', 'bekor', 'xato')),
  yuborilgan     TIMESTAMPTZ,
  qabul_soni     INTEGER NOT NULL DEFAULT 0,
  urinishlar     SMALLINT NOT NULL DEFAULT 0,
  xato           TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_eslatmalar_due  ON eslatmalar (yuborish_vaqti) WHERE holat = 'rejalangan';
CREATE INDEX IF NOT EXISTS ix_eslatmalar_user ON eslatmalar (yaratuvchi_id, yuborish_vaqti);

CREATE TABLE IF NOT EXISTS eslatma_qabul (
  id             BIGSERIAL PRIMARY KEY,
  eslatma_id     BIGINT NOT NULL REFERENCES eslatmalar(id) ON DELETE CASCADE,
  user_id        BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  yuborilgan     TIMESTAMPTZ NOT NULL DEFAULT now(),
  tasdiqlangan   TIMESTAMPTZ,                 -- "Tushundim" / "Ko'rdim"
  takror         SMALLINT NOT NULL DEFAULT 0, -- necha marta qayta yuborilgan
  keyingi_takror TIMESTAMPTZ,                 -- NULL — takrorlash tugagan yoki kerak emas
  UNIQUE (eslatma_id, user_id)                -- bir kishiga bir eslatma bir marta yaratiladi (idempotentlik)
);
CREATE INDEX IF NOT EXISTS ix_eslatma_qabul_user   ON eslatma_qabul (user_id, yuborilgan DESC);
CREATE INDEX IF NOT EXISTS ix_eslatma_qabul_takror ON eslatma_qabul (keyingi_takror) WHERE tasdiqlangan IS NULL AND keyingi_takror IS NOT NULL;

ALTER TABLE bildirishnomalar ADD COLUMN IF NOT EXISTS eslatma_id BIGINT REFERENCES eslatmalar(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS ix_bildirish_eslatma ON bildirishnomalar (eslatma_id) WHERE eslatma_id IS NOT NULL;

-- Rektorat bo'limi turi (admin "Rektorat" bo'limi yaratib, rektor/xodimlarni biriktiradi; xabarlarda alohida auditoriya)
DO $$ DECLARE c record; BEGIN
  FOR c IN SELECT conname FROM pg_constraint
            WHERE conrelid = 'bolimlar'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%turi%'
  LOOP
    EXECUTE format('ALTER TABLE bolimlar DROP CONSTRAINT %I', c.conname);
  END LOOP;
  ALTER TABLE bolimlar ADD CONSTRAINT bolimlar_turi_check
    CHECK (turi IN ('fakultet', 'dekanat', 'kafedra', 'bolim', 'markaz', 'rektorat'));
END $$;
