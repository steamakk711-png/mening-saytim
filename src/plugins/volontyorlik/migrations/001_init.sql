CREATE TABLE IF NOT EXISTS volontyorlik_tadbirlar (
  id BIGSERIAL PRIMARY KEY,
  nomi VARCHAR(180) NOT NULL,
  tavsif TEXT NOT NULL DEFAULT '',
  turi VARCHAR(40) NOT NULL DEFAULT 'boshqa',
  sana DATE NOT NULL,
  boshlanish TIME NOT NULL,
  tugash TIME NOT NULL,
  manzil VARCHAR(240) NOT NULL,
  limit_soni INTEGER NOT NULL CHECK (limit_soni BETWEEN 1 AND 10000),
  bron_muddati TIMESTAMPTZ NOT NULL,
  fakultet_id BIGINT REFERENCES bolimlar(id) ON DELETE RESTRICT,
  yaratuvchi_id BIGINT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  status VARCHAR(20) NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','published','closed','cancelled','completed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (tugash > boshlanish)
);

CREATE TABLE IF NOT EXISTS volontyorlik_bronlar (
  id BIGSERIAL PRIMARY KEY,
  tadbir_id BIGINT NOT NULL REFERENCES volontyorlik_tadbirlar(id) ON DELETE RESTRICT,
  student_id BIGINT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active','cancelled')),
  bron_vaqti TIMESTAMPTZ NOT NULL DEFAULT now(),
  bekor_qilingan_vaqt TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_volontyorlik_bronlar_active
  ON volontyorlik_bronlar(tadbir_id, student_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS ix_volontyorlik_tadbirlar_status_sana
  ON volontyorlik_tadbirlar(status, sana);
CREATE INDEX IF NOT EXISTS ix_volontyorlik_tadbirlar_fakultet
  ON volontyorlik_tadbirlar(fakultet_id);
CREATE INDEX IF NOT EXISTS ix_volontyorlik_bronlar_tadbir
  ON volontyorlik_bronlar(tadbir_id, status);
CREATE INDEX IF NOT EXISTS ix_volontyorlik_bronlar_student
  ON volontyorlik_bronlar(student_id, bron_vaqti DESC);
