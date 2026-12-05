/* Uygulama kabuğu: sekmeler, ipucu baloncukları, klavye yönlendirme. */
(function (root) {
  'use strict';

  function switchTab(name) {
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
    document.querySelectorAll('.tabpane').forEach((p) => p.classList.toggle('active', p.id === 'tab-' + name));
    window.scrollTo({ top: 0 });
    if (name === 'lab') requestAnimationFrame(() => Lab.fullRender());
    if (name === 'game') Game.onShow();
    if (name === 'guide') requestAnimationFrame(() => Guide.onShow());
    if (name === 'shop' && root.Shop) Shop.onShow();
    if (name === 'num' && root.Numbers) Numbers.onShow();
    try { history.replaceState(null, '', '#' + name); } catch (_) { /* file:// */ }
  }

  function initTooltips() {
    const tip = document.getElementById('tooltip');
    document.addEventListener('mouseover', (e) => {
      const el = e.target.closest('[data-tip]');
      if (!el) return;
      tip.textContent = el.dataset.tip;
      tip.hidden = false;
      const r = el.getBoundingClientRect();
      const tw = Math.min(300, window.innerWidth - 20);
      let x = r.left + r.width / 2 - tw / 2;
      x = Math.max(10, Math.min(window.innerWidth - tw - 10, x));
      tip.style.maxWidth = tw + 'px';
      tip.style.left = x + 'px';
      tip.style.top = r.bottom + 8 + 'px';
    });
    document.addEventListener('mouseout', (e) => { if (e.target.closest('[data-tip]')) tip.hidden = true; });
  }

  function init() {
    document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => switchTab(t.dataset.tab)));
    initTooltips();
    document.querySelectorAll('#tab-guide [data-goto]').forEach((b) => b.addEventListener('click', () => {
      const g = b.dataset.goto;
      if (g === 'lab-n') { switchTab('lab'); setTimeout(() => { Lab.loadScenario('N'); Lab.openHardware(); }, 60); }
      else switchTab(g);
    }));
    Lab.init();
    Game.init();
    Guide.init();
    Tour.init();
    Race.init();
    if (root.Shop) Shop.init();
    if (root.Numbers) Numbers.init();
    window.addEventListener('keydown', (ev) => {
      const active = document.querySelector('.tabpane.active').id;
      const handled = active === 'tab-lab' ? Lab.onKey(ev) : active === 'tab-game' ? Game.onKey(ev) : false;
      if (handled) ev.preventDefault();
    });
    const start = (location.hash || '').replace('#', '');
    if (['lab', 'game', 'race', 'shop', 'num', 'guide'].includes(start)) switchTab(start);
  }

  root.App = { switchTab };
  document.addEventListener('DOMContentLoaded', init);
})(window);
