-- =====================================================================
-- 006_eslatma_nomlari — 005 dagi jadval nomlari (eslatmalar, eslatma_qabul) boshqa loyiha/jadval
-- bilan to'qnashishi mumkin edi: "CREATE TABLE IF NOT EXISTS" begona jadvalni "bor" deb o'tkazib yuboradi
-- va ilova "column turi does not exist" xatosini beradi. Endi noyob nomlar ishlatiladi:
--   eslatma_xabar        (oldingi eslatmalar)
--   eslatma_xabar_qabul  (oldingi eslatma_qabul)
-- Begona `eslatmalar` jadvaliga TEGILMAYDI.
-- =====================================================================
DO $$
DECLARE
  c record;
  mine_x boolean;
  mine_q boolean;
BEGIN
  mine_x := to_regclass('public.eslatmalar') IS NOT NULL AND EXISTS (
    SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'eslatmalar' AND column_name = 'auditoriya');
  mine_q := to_regclass('public.eslatma_qabul') IS NOT NULL AND EXISTS (
    SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'eslatma_qabul' AND column_name = 'keyingi_takror');

  IF to_regclass('public.eslatma_xabar') IS NULL THEN
    IF mine_x THEN
      -- 005 to'g'ri yaratilgan: nomini almashtiramiz (ma'lumot, FK va indekslar o'z holicha qoladi)
      ALTER TABLE eslatmalar RENAME TO eslatma_xabar;
      IF mine_q THEN ALTER TABLE eslatma_qabul RENAME TO eslatma_xabar_qabul; END IF;
      DROP INDEX IF EXISTS ix_eslatmalar_due;
      DROP INDEX IF EXISTS ix_eslatmalar_user;
      DROP INDEX IF EXISTS ix_eslatma_qabul_user;
      DROP INDEX IF EXISTS ix_eslatma_qabul_takror;
    ELSE
      -- Begona `eslatmalar` bor edi: 005 ning noto'g'ri bog'langan (bo'sh) izlarini tozalaymiz
      IF mine_q THEN DROP TABLE eslatma_qabul; END IF;
      FOR c IN SELECT conname FROM pg_constraint
                WHERE conrelid = 'public.bildirishnomalar'::regclass AND contype = 'f'
                  AND confrelid = to_regclass('public.eslatmalar')
      LOOP
        EXECUTE format('ALTER TABLE bildirishnomalar DROP CONSTRAINT %I', c.conname);
      END LOOP;
      UPDATE bildirishnomalar SET eslatma_id = NULL WHERE eslatma_id IS NOT NULL;
      DROP INDEX IF EXISTS ix_eslatmalar_due;
      DROP INDEX IF EXISTS ix_eslatmalar_user;
    END IF;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS eslatma_xabar (
  id             BIGSERIAL PRIMARY KEY,
  yaratuvchi_id  BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  turi           VARCHAR(10) NOT NULL DEFAULT 'oddiy' CHECK (turi IN ('oddiy', 'zarur', 'majburiy')),
  sarlavha       VARCHAR(200) NOT NULL,
  matn           TEXT NOT NULL DEFAULT '',
  yuborish_vaqti TIMESTAMPTZ NOT NULL,
  auditoriya     JSONB NOT NULL,
  holat          VARCHAR(12) NOT NULL DEFAULT 'rejalangan' CHECK (holat IN ('rejalangan', 'yuborildi', 'bekor', 'xato')),
  yuborilgan     TIMESTAMPTZ,
  qabul_soni     INTEGER NOT NULL DEFAULT 0,
  urinishlar     SMALLINT NOT NULL DEFAULT 0,
  xato           TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_exabar_due  ON eslatma_xabar (yuborish_vaqti) WHERE holat = 'rejalangan';
CREATE INDEX IF NOT EXISTS ix_exabar_user ON eslatma_xabar (yaratuvchi_id, yuborish_vaqti);

CREATE TABLE IF NOT EXISTS eslatma_xabar_qabul (
  id             BIGSERIAL PRIMARY KEY,
  eslatma_id     BIGINT NOT NULL REFERENCES eslatma_xabar(id) ON DELETE CASCADE,
  user_id        BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  yuborilgan     TIMESTAMPTZ NOT NULL DEFAULT now(),
  tasdiqlangan   TIMESTAMPTZ,
  takror         SMALLINT NOT NULL DEFAULT 0,
  keyingi_takror TIMESTAMPTZ,
  UNIQUE (eslatma_id, user_id)
);
CREATE INDEX IF NOT EXISTS ix_exq_user   ON eslatma_xabar_qabul (user_id, yuborilgan DESC);
CREATE INDEX IF NOT EXISTS ix_exq_takror ON eslatma_xabar_qabul (keyingi_takror) WHERE tasdiqlangan IS NULL AND keyingi_takror IS NOT NULL;

ALTER TABLE bildirishnomalar ADD COLUMN IF NOT EXISTS eslatma_id BIGINT;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.bildirishnomalar'::regclass AND contype = 'f'
                    AND confrelid = to_regclass('public.eslatma_xabar')) THEN
    ALTER TABLE bildirishnomalar ADD CONSTRAINT bildirishnomalar_eslatma_xabar_fk
      FOREIGN KEY (eslatma_id) REFERENCES eslatma_xabar(id) ON DELETE SET NULL;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS ix_bildirish_eslatma ON bildirishnomalar (eslatma_id) WHERE eslatma_id IS NOT NULL;
