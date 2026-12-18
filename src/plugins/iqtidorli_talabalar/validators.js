const { z } = require('zod');

const TYPES = ['tadbir', 'olimpiada', 'sport', 'ilmiy', 'ijodiy', 'boshqa'];
const LEVELS = ['universitet', 'tuman', 'viloyat', 'respublika', 'xalqaro'];
const STATUSES = ['kutilmoqda', 'tasdiqlandi', 'rad_etildi'];
const achievementSchema = z.object({
  turi: z.enum(TYPES),
  nomi: z.string().trim().min(3, 'Nomi kamida 3 ta belgidan iborat bo‘lsin').max(180),
  tavsif: z.string().trim().max(3000).optional().default(''),
  daraja: z.enum(LEVELS),
  tashkilot: z.string().trim().max(180).optional().default(''),
  sana: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Sana YYYY-MM-DD formatida bo‘lsin').refine((v) => { const d = new Date(`${v}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v; }, 'Sana kalendar bo‘yicha to‘g‘ri bo‘lsin'),
  natija: z.string().trim().max(120).optional().default(''),
  dalil_url: z.string().trim().max(500).optional().default('').refine((v) => !v || (/^https:\/\//i.test(v) || /^\/[^/]/.test(v)), 'Dalil havolasi HTTPS yoki ichki yo‘l bo‘lishi kerak'),
});
const reviewSchema = z.object({ status: z.enum(['tasdiqlandi', 'rad_etildi']), izoh: z.string().trim().max(1000).optional().default('') });

module.exports = { TYPES, LEVELS, STATUSES, achievementSchema, reviewSchema };
