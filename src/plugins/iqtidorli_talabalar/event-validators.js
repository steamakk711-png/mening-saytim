const { z } = require('zod');

const eventSchema = z.object({
  nomi: z.string().trim().min(3).max(180),
  turi: z.enum(['olimpiada','tanlov','sport','ilmiy','ijodiy','seminar','boshqa']),
  tavsif: z.string().trim().max(3000).optional().default(''),
  sana: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((v) => {
    const d = new Date(`${v}T00:00:00.000Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, 'Sana noto‘g‘ri'),
  boshlanish_vaqti: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  manzil: z.string().trim().min(3).max(250),
  tashkilotchi: z.string().trim().max(180).optional().default(''),
  fakultet_ids: z.array(z.coerce.number().int().positive()).min(1, 'Kamida bitta fakultet tanlang'),
  guruh_kodlari: z.string().trim().max(500).optional().default(''),
  kalit_sozlar: z.string().trim().max(500).optional().default(''),
});

module.exports = { eventSchema };
