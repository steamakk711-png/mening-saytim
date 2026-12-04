-- =====================================================================
-- 004_telegram — Telegram bot: foydalanuvchi ↔ chat ulanishi, suhbat holati,
-- login urinishlari. Eski role jadvallaridagi tg_user ustunlariga tegilmaydi.
-- =====================================================================

-- Bir foydalanuvchi — bitta Telegram chat (login+parol bilan ulanadi)
CREATE TABLE IF NOT EXISTS tg_ulanish (
  chat_id     BIGINT PRIMARY KEY,
  user_id     BIGINT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  tg_username VARCHAR(64),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Suhbat holati (login bosqichi, navbat olish ustasi, sabab kutish) — qayta ishga tushsa ham saqlanadi
CREATE TABLE IF NOT EXISTS tg_holat (
  chat_id    BIGINT PRIMARY KEY,
  holat      VARCHAR(30) NOT NULL DEFAULT 'bosh',
  data       JSONB NOT NULL DEFAULT '{}',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Botdagi muvaffaqiyatsiz login urinishlari (qo'pol kuch hujumidan himoya)
CREATE TABLE IF NOT EXISTS tg_login_urinish (
  id         BIGSERIAL PRIMARY KEY,
  chat_id    BIGINT NOT NULL,
  login      VARCHAR(100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_tg_urinish_chat  ON tg_login_urinish (chat_id, created_at);
CREATE INDEX IF NOT EXISTS ix_tg_urinish_login ON tg_login_urinish (lower(login), created_at);

-- Outbox: Telegram ulanmagan / eskirgan xabarlar uchun yangi holat "otkazildi"
DO $$ DECLARE c record; BEGIN
  FOR c IN SELECT conname FROM pg_constraint
            WHERE conrelid = 'bildirishnomalar'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%holat%'
  LOOP
    EXECUTE format('ALTER TABLE bildirishnomalar DROP CONSTRAINT %I', c.conname);
  END LOOP;
  ALTER TABLE bildirishnomalar ADD CONSTRAINT bildirishnomalar_holat_check
    CHECK (holat IN ('kutmoqda', 'yuborildi', 'xato', 'otkazildi'));
END $$;
