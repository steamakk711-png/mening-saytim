-- Xona turiga 'sinf' qo'shiladi; standart ish vaqti 08:30–18:00.
-- Faqat plagin o'z jadvalini o'zgartiradi (asosiy jadvallarga tegilmaydi).
ALTER TABLE xona_bron_resurslar DROP CONSTRAINT IF EXISTS xona_bron_resurslar_turi_check;
ALTER TABLE xona_bron_resurslar DROP CONSTRAINT IF EXISTS xona_bron_resurslar_turi_ck;
ALTER TABLE xona_bron_resurslar
  ADD CONSTRAINT xona_bron_resurslar_turi_ck CHECK (turi IN ('kompyuter','laboratoriya','maruza','sinf'));
ALTER TABLE xona_bron_resurslar ALTER COLUMN ish_boshlanish SET DEFAULT '08:30';
ALTER TABLE xona_bron_resurslar ALTER COLUMN ish_tugash SET DEFAULT '18:00';
