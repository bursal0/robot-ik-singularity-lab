/* Laboratuvar için rehberli tur: ekranın her bölümünü sırayla vurgular. */
(function (root) {
  'use strict';
  const STEPS = [
    { sel: '#scenBar', title: 'Bir senaryo seç', text: 'Her senaryo hazır bir deney: normal hedef, tekilliğe yakın kol, tam tekil kol, erişilemeyen ve sınırdaki hedef. Turdan sonra B\'yi (tekilliğe yakın) dene: farkın en net görüldüğü senaryo.' },
    { sel: '#insight', title: 'Önce özeti oku', text: 'Bu şerit deneyin sonucunu tek cümleyle söyler. Sağdaki kutular üç ölçütte hangi yöntemin daha iyi olduğunu gösterir: hız, en büyük ham adım ve toplam eklem hareketi.' },
    { sel: '.arm-pair', title: 'Aynı problem, iki yöntem', text: 'Solda pseudoinverse, sağda DLS. Aynı başlangıçtan aynı hedefe gidiyorlar. Mavi elips kolun hareket kabiliyeti, kesikli hayalet kol ise kırpılmamış ham adım. Çizim alanına tıklayarak veya sürükleyerek hedefi değiştirebilirsin.' },
    { sel: '.playbar', title: 'Zamanı kontrol et', text: 'Oynat, durdur veya ← → tuşlarıyla iterasyon iterasyon ilerle. Diğer tüm paneller seçili iterasyona göre güncellenir.' },
    { sel: '#micro', title: 'Matematik Mikroskobu', text: 'Seçili iterasyonda ne olduğunu önce sade dille anlatır. Altındaki açılır adımlarda e, J, tekil değerler, yön yön kazanç ve kırpma hesapları gerçek sayılarla görünür. Üstten Pinv veya DLS seçebilirsin.' },
    { sel: '#controls', title: 'Parametrelerle oyna', text: 'Hedefi, başlangıç açılarını, λ\'yı, adım sınırını ve toleransı değiştir. Her değişiklikte iki yöntem anında yeniden çözülür. Görünüm katmanlarını buradan açıp kapatabilirsin.' },
    { sel: '#analysis', title: 'Analiz', text: 'Her sekme tek bir soruyu büyük bir grafikle cevaplar. Sağdaki "Şu an ne görüyoruz?" kutusu grafiği senin yerine yorumlar. "Tüm grafikler" sekmesi dördünü birden gösterir; tablo ise tüm ölçümleri karşılaştırır.' },
  ];
  let i = 0, hole, card;

  function place() {
    const s = STEPS[i];
    const el = document.querySelector(s.sel);
    if (!el) return end();
    el.scrollIntoView({ block: 'center', behavior: 'instant' in document.documentElement.style ? 'instant' : 'auto' });
    requestAnimationFrame(() => {
      const r = el.getBoundingClientRect(), pad = 6;
      const top = Math.max(4, r.top - pad), h = Math.min(window.innerHeight - 8, r.height + 2 * pad);
      Object.assign(hole.style, { left: r.left - pad + 'px', top: top + 'px', width: r.width + 2 * pad + 'px', height: h + 'px' });
      card.innerHTML = `<div class="tc-step">${i + 1} / ${STEPS.length}</div><h4>${s.title}</h4><p>${s.text}</p>
        <div class="tc-btns"><button class="btn small ghost" data-a="end">Kapat</button>
        ${i ? '<button class="btn small" data-a="prev">Geri</button>' : ''}
        <button class="btn small primary" data-a="next">${i === STEPS.length - 1 ? 'Bitir' : 'İleri'}</button></div>`;
      const cw = 340, ch = card.offsetHeight || 200;
      let x, y;
      if (r.right + cw + 24 < window.innerWidth) { x = r.right + 16; y = Math.min(Math.max(12, r.top), window.innerHeight - ch - 12); }
      else if (r.left - cw - 24 > 0) { x = r.left - cw - 16; y = Math.min(Math.max(12, r.top), window.innerHeight - ch - 12); }
      else { x = Math.min(Math.max(12, r.left), window.innerWidth - cw - 12); y = r.bottom + ch + 24 < window.innerHeight ? r.bottom + 14 : Math.max(12, r.top - ch - 14); }
      Object.assign(card.style, { left: x + 'px', top: y + 'px' });
    });
  }

  function start() {
    if (hole) end();
    App.switchTab('lab');
    i = 0;
    hole = document.createElement('div'); hole.className = 'tour-hole';
    card = document.createElement('div'); card.className = 'tour-card';
    document.body.append(hole, card);
    card.addEventListener('click', (e) => {
      const a = e.target.dataset.a;
      if (a === 'next') { if (i < STEPS.length - 1) { i++; place(); } else end(); }
      if (a === 'prev') { i--; place(); }
      if (a === 'end') end();
    });
    window.addEventListener('resize', place);
    document.addEventListener('keydown', key, true);
    setTimeout(place, 50);
  }
  function key(e) {
    if (e.key === 'Escape') { end(); e.stopPropagation(); }
    if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); if (i < STEPS.length - 1) { i++; place(); } else end(); }
    if (e.key === 'ArrowLeft' && i > 0) { e.preventDefault(); e.stopPropagation(); i--; place(); }
  }
  function end() {
    hole && hole.remove(); card && card.remove(); hole = card = null;
    window.removeEventListener('resize', place);
    document.removeEventListener('keydown', key, true);
    try { localStorage.setItem('robotIkLab.tourSeen', '1'); } catch (_) { /* */ }
  }

  function init() {
    document.getElementById('btnTour').addEventListener('click', start);
    let seen = false; try { seen = !!localStorage.getItem('robotIkLab.tourSeen'); } catch (_) { /* */ }
    if (!seen && !location.hash.replace('#', '').match(/game|guide/)) setTimeout(start, 600);
  }
  root.Tour = { init, start, end };
})(window);
