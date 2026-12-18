-- =====================================================================
-- 001_init.sql — Dekanat App: elonlar plagini jadvallari
-- Modul: elonlar (Universitet yangiliklari, Imtihon sanalari, Dekanat xabarlari, Muhim ogohlantirishlar)
-- =====================================================================

CREATE TABLE IF NOT EXISTS elonlar_xabarlar (
  id              BIGSERIAL PRIMARY KEY,
  sarlavha        VARCHAR(200) NOT NULL,
  qisqa_mazmun    TEXT,
  toliq_matn      TEXT NOT NULL,
  kategoriya      VARCHAR(20) NOT NULL CHECK (kategoriya IN ('yangilik', 'imtihon', 'dekanat', 'muhim')),
  daraja          VARCHAR(20) NOT NULL DEFAULT 'oddiy' CHECK (daraja IN ('oddiy', 'muhim', 'shoshilinch')),
  fakultet_id     BIGINT REFERENCES bolimlar(id) ON DELETE SET NULL,
  guruh_id        BIGINT REFERENCES guruhlar(id) ON DELETE SET NULL,
  kurs            SMALLINT CHECK (kurs BETWEEN 1 AND 6),
  muallif_id      BIGINT NOT NULL REFERENCES users(id),
  is_pinned       BOOLEAN NOT NULL DEFAULT FALSE,
  amal_muddati    DATE,
  status          BOOLEAN NOT NULL DEFAULT TRUE,
  korishlar_soni  INTEGER NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS elonlar_imtihonlar (
  id               BIGSERIAL PRIMARY KEY,
  elon_id          BIGINT NOT NULL REFERENCES elonlar_xabarlar(id) ON DELETE CASCADE,
  fan_nomi         VARCHAR(150) NOT NULL,
  nazorat_turi     VARCHAR(50) NOT NULL DEFAULT 'yakuniy' CHECK (nazorat_turi IN ('oraliq', 'yakuniy', 'qayta')),
  imtihon_sanasi   DATE NOT NULL,
  boshlanish_vaqti TIME NOT NULL,
  tugash_vaqti     TIME,
  bino_xona        VARCHAR(50) NOT NULL,
  masul_xodim_id   BIGINT REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS elonlar_oqilganlar (
  user_id       BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  elon_id       BIGINT NOT NULL REFERENCES elonlar_xabarlar(id) ON DELETE CASCADE,
  oqilgan_vaqt  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, elon_id)
);

CREATE INDEX IF NOT EXISTS ix_elonlar_xabarlar_kategoriya ON elonlar_xabarlar (kategoriya);
CREATE INDEX IF NOT EXISTS ix_elonlar_xabarlar_fakultet ON elonlar_xabarlar (fakultet_id);
CREATE INDEX IF NOT EXISTS ix_elonlar_xabarlar_guruh ON elonlar_xabarlar (guruh_id);
CREATE INDEX IF NOT EXISTS ix_elonlar_xabarlar_status_created ON elonlar_xabarlar (status, is_pinned DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_elonlar_imtihonlar_elon ON elonlar_imtihonlar (elon_id);
CREATE INDEX IF NOT EXISTS ix_elonlar_imtihonlar_sana ON elonlar_imtihonlar (imtihon_sanasi);
CREATE INDEX IF NOT EXISTS ix_elonlar_oqilganlar_user ON elonlar_oqilganlar (user_id);
