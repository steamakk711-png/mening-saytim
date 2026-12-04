// Bildirishnomalar (T-10). Xabar tranzaksiya ichida `bildirishnomalar` jadvaliga yoziladi:
//  - ilova ichida /bildirishnomalar sahifasida va navbatdagi qo'ng'iroqda ko'rinadi;
//  - holat='kutmoqda' qatori Telegram ishchisi (telegram/outbox.js) uchun outbox bo'lib turadi.
// Tashqi kanal ishlamasa ham bron/holat o'zgarishi saqlanadi.
async function notify(client, userId, matn, { sarlavha = null, turi = 'tizim', havola = null, eslatmaId = null } = {}) {
  await client.query(
    'INSERT INTO bildirishnomalar (user_id, matn, sarlavha, turi, havola, eslatma_id) VALUES ($1, $2, $3, $4, $5, $6)',
    [userId, matn, sarlavha, turi, havola, eslatmaId],
  );
}

module.exports = { notify };
