// elonlar.js — elonlar plagini klient skripti
document.addEventListener('DOMContentLoaded', () => {
  const katSelect = document.getElementById('field-kategoriya');
  const imtihonSec = document.getElementById('imtihon-section');

  if (katSelect && imtihonSec) {
    const updateVisibility = () => {
      if (katSelect.value === 'imtihon') {
        imtihonSec.style.display = 'block';
      } else {
        imtihonSec.style.display = 'none';
      }
    };

    katSelect.addEventListener('change', updateVisibility);
    updateVisibility();
  }
});
