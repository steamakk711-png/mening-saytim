-- =====================================================================
-- 003_eslatmalar — ilova ichidagi bildirishnomalar va rejalashtirilgan eslatmalar.
-- Mavjud `bildirishnomalar` jadvali (002 outbox) takror yaratilmaydi: u kengaytiriladi,
-- shu sababli avvalgi barcha notify() chaqiruvlari ham ilova ichida ko'rinadi.
-- =====================================================================

ALTER TABLE bildirishnomalar ADD COLUMN IF NOT EXISTS sarlavha     VARCHAR(200);
ALTER TABLE bildirishnomalar ADD COLUMN IF NOT EXISTS turi         VARCHAR(30) NOT NULL DEFAULT 'tizim';
ALTER TABLE bildirishnomalar ADD COLUMN IF NOT EXISTS oqilgan      BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE bildirishnomalar ADD COLUMN IF NOT EXISTS oqilgan_vaqt TIMESTAMPTZ;
ALTER TABLE bildirishnomalar ADD COLUMN IF NOT EXISTS havola       VARCHAR(200);

-- Migratsiyagacha yozilgan eski outbox xabarlari foydalanuvchiga hech qachon ko'rsatilmagan:
-- ularni "o'qilgan" qilamiz, aks holda birinchi kirishda eski xabarlar ko'chkisi chiqadi.
UPDATE bildirishnomalar SET oqilgan = TRUE, oqilgan_vaqt = now() WHERE NOT oqilgan;

CREATE INDEX IF NOT EXISTS ix_bildirish_user  ON bildirishnomalar (user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS ix_bildirish_unread ON bildirishnomalar (user_id) WHERE NOT oqilgan;

-- Rejalashtirilgan eslatmalar. Xotirada emas, shu jadvalda saqlanadi — Render qayta
-- ishga tushsa ham yo'qolmaydi. dedupe_key UNIQUE: bir xil eslatma ikki marta yaratilmaydi.
CREATE TABLE IF NOT EXISTS reminder_jobs (
  id             BIGSERIAL PRIMARY KEY,
  turi           VARCHAR(30) NOT NULL CHECK (turi IN ('navbat_oldin', 'navbat_kutish')),
  bogliq_jadval  VARCHAR(30) NOT NULL DEFAULT 'navbatlar',
  bogliq_id      BIGINT      NOT NULL,
  user_id        BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  oldin_daq      INTEGER,                                   -- navbat_oldin: boshlanishdan necha daqiqa oldin
  yuborish_vaqti TIMESTAMPTZ NOT NULL,
  holat          VARCHAR(12) NOT NULL DEFAULT 'kutmoqda'
                 CHECK (holat IN ('kutmoqda', 'yuborildi', 'bekor', 'xato')),
  urinishlar     SMALLINT    NOT NULL DEFAULT 0,
  yuborilgan     TIMESTAMPTZ,
  xato           TEXT,                                      -- xato yoki bekor qilish sababi
  dedupe_key     VARCHAR(120) NOT NULL UNIQUE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_reminder_due    ON reminder_jobs (yuborish_vaqti) WHERE holat = 'kutmoqda';
CREATE INDEX IF NOT EXISTS ix_reminder_bogliq ON reminder_jobs (bogliq_jadval, bogliq_id);
CREATE INDEX IF NOT EXISTS ix_reminder_tarix  ON reminder_jobs (created_at DESC, id DESC);

-- Eslatma sozlamalari (admin /admin/sozlamalar)
INSERT INTO sozlamalar (kalit, qiymat) VALUES
  ('eslatma_yoqilgan',   'true'),     -- umumiy kalit
  ('eslatma_navbat',     'true'),     -- navbatdan oldingi eslatmalar
  ('eslatma_kutish',     'true'),     -- ko'rib chiqilmagan navbat: xodimga eslatma
  ('eslatma_oldin_soat', '[24, 1]'),  -- navbatdan necha soat oldin
  ('eslatma_kutish_soat', '24')       -- "kutilmoqda" holatida necha soatdan keyin
ON CONFLICT (kalit) DO NOTHING;
