/* ==========================================================================
 * ROVER ATÖLYESİ — parçaları seç/sürükle, rover'ı kur, test pistinde dene.
 * Tüm test sonuçları gerçek hesaptır (HW.sweep, HW.solve); yalnızca süre
 * kaba bir çevrim modelinden tahmin edilir (HW.CYCLES).
 * ========================================================================== */
(function (root) {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const money = (p) => (p >= 1000 ? '$' + p.toLocaleString('tr-TR') : '$' + p);
  const GRADE_VAL = { A: 4, B: 3, C: 2, D: 1, F: 0 };
  const GRADES = ['F', 'D', 'C', 'B', 'A'];
  const GRADE_COL = { A: '#4ade80', B: '#a3e635', C: '#fbbf24', D: '#fb923c', F: '#ff4d6d' };
  const SLOT_NAMES = { board: 'Beyin', encoder: 'Gözler', arm: 'Kol', solver: 'Yazılım' };
  const SLOT_HINT = { board: 'işlemci kartı', encoder: 'eklem encoder\'ları', arm: 'robot kolu', solver: 'IK yöntemi' };

  const PRESETS = [
    { id: 'student', name: 'Öğrenci rover\'ı', sub: 'Uno · 10 bit · PINV-g', b: { board: 'uno', encoder: 'e10', arm: 'std', solver: 'pinv_c' } },
    { id: 'cheap', name: 'Aşırı ucuz', sub: 'ESP32 · 12 bit · PINV-g', b: { board: 'esp32', encoder: 'e12', arm: 'std', solver: 'pinv_c' } },
    { id: 'industry', name: 'Endüstri', sub: 'STM32F4 · 14 bit · DLS', b: { board: 'f4', encoder: 'e14', arm: 'std', solver: 'dls01' } },
    { id: 'mars', name: 'Mars görevi', sub: 'RAD750 · 19 bit · DLS', b: { board: 'rad750', encoder: 'e19', arm: 'std', solver: 'dls01' } },
  ];

  const CHALLENGES = [
    { id: 'student', icon: '🎒', name: 'Öğrenci bütçesi', desc: 'Toplam ≤ $50 · 1 mm görevlerde ≥ %95 başarı · hiç NaN yok',
      ok: (R) => R.price <= 50 && R.tol === 1e-3 && R.s2.rate >= 95 && R.nan === 0 },
    { id: 'surgeon', icon: '🔬', name: 'Hassas cerrah', desc: '0.1 mm hassasiyetle (projedeki tol) ≥ %95 gerçek başarı',
      ok: (R) => R.tol === 1e-4 && R.s2.rate >= 95 },
    { id: 'realtime', icon: '⏱️', name: '1 kHz kontrol', desc: 'En kötü durum (90. yüzdelik iterasyon) 1 ms içine sığsın',
      ok: (R) => R.s3.worstFits },
    { id: 'f32', icon: '🛡️', name: 'float32 kahramanı', desc: 'float32 ile tekillik tünelinden tek bir %1 hata bile olmadan geç',
      ok: (R) => R.fmt === 'f32' && R.s1.grade === 'A' },
    { id: 'mars', icon: '🚀', name: 'Mars\'a hazır', desc: 'Radyasyona dayanıklı kart + üç testte de en az B',
      ok: (R) => R.boardObj.radHard && ['s1', 's2', 's3'].every((k) => GRADE_VAL[R[k].grade] >= 3) },
    { id: 'nan', icon: '💥', name: 'NaN avcısı', desc: 'Kötü örnek ödülü: motorlara bir NaN komutu gönderen rover kur',
      ok: (R) => R.nan > 0 || R.s1.nan },
  ];

  const S = {
    build: { board: null, encoder: null, arm: null, solver: null }, fmt: null,
    shelf: 'board', tol: 1e-3, running: false, fast: false, result: null,
    anims: {}, sparks: [], boot: { t0: 0, text: '' }, dragging: null, hoverSlot: null, toast: null,
  };
  const ready = () => S.build.board && S.build.encoder && S.build.arm && S.build.solver;
  const boardObj = () => HW.board(S.build.board);
  const armObj = () => HW.arm(S.build.arm || 'std');
  const encObj = () => HW.encoder(S.build.encoder);
  const solverObj = () => HW.solver(S.build.solver);
  const price = () => (S.build.board ? boardObj().price : 0) + (S.build.encoder ? encObj().price * 3 : 0) + (S.build.arm ? armObj().price : 0);
  const buildName = () => (ready() ? `${boardObj().name} · ${HW.FORMATS[S.fmt].name} · ${encObj().name} · ${solverObj().short}` : '—');

  // ------------------------------------------------------------------------
  // Raf (parça kataloğu)
  // ------------------------------------------------------------------------
  function partList(cat) {
    if (cat === 'board') return HW.BOARDS.map((b) => ({ cat, id: b.id, name: b.name, sub: `${b.chip} · ${b.mhz} MHz`, price: b.price, color: b.color,
      tags: [b.fpu === 'none' ? 'FPU yok' : `${HW.FORMATS[b.fpu].name} FPU`, b.radHard ? 'radyasyon ☢' : null].filter(Boolean), note: b.note, use: b.use }));
    if (cat === 'encoder') return HW.ENCODERS.map((e) => ({ cat, id: e.id, name: `${e.name} encoder`, sub: e.note, price: e.price * 3, color: '#7fa8ff',
      tags: [Number.isFinite(e.bits) ? `çentik ${(360 / 2 ** e.bits).toPrecision(2)}°` : 'teorik'], note: e.id === 'ideal' ? e.note : 'Her eklemde bir tane (×3). Bir tur kaç parçaya bölünürse açı o kadar ince ölçülür.' }));
    if (cat === 'arm') return HW.ARMS.map((a) => ({ cat, id: a.id, name: a.name, sub: a.note, price: a.price, color: '#d8d2c8', tags: [`L = ${a.L.join(' / ')}`], note: '' }));
    return HW.SOLVERS.map((s) => ({ cat, id: s.id, name: s.name, sub: s.note, price: 0, color: s.method === 'pinv' ? '#ff7a4d' : s.method === 'sv' ? '#ffd166' : '#27c4a8',
      tags: [`${HW.opsPerIter(s.id).total} işlem/adım`], note: '' }));
  }

  function partIcon(p) {
    if (p.cat === 'board') return `<svg viewBox="0 0 44 32"><rect x="2" y="3" width="40" height="26" rx="3" fill="${p.color}" opacity=".9"/><rect x="15" y="9" width="14" height="14" rx="1.5" fill="#111"/>${[0, 1, 2, 3].map((i) => `<rect x="${17 + i * 3}" y="6" width="1.2" height="3" fill="#ddd"/><rect x="${17 + i * 3}" y="23" width="1.2" height="3" fill="#ddd"/>`).join('')}<circle cx="7" cy="8" r="1.6" fill="#7CFC9A"/></svg>`;
    if (p.cat === 'encoder') { const n = p.id === 'ideal' ? 0 : { e10: 8, e12: 12, e14: 18, e16: 26, e19: 40 }[p.id]; return `<svg viewBox="0 0 44 32"><circle cx="22" cy="16" r="13" fill="#1a2236" stroke="#7fa8ff" stroke-width="2"/>${Array.from({ length: n }, (_, i) => { const a = (i / n) * 2 * Math.PI; return `<line x1="${22 + 9 * Math.cos(a)}" y1="${16 + 9 * Math.sin(a)}" x2="${22 + 13 * Math.cos(a)}" y2="${16 + 13 * Math.sin(a)}" stroke="#cfe0ff" stroke-width="1"/>`; }).join('')}<circle cx="22" cy="16" r="3" fill="#7fa8ff"/>${p.id === 'ideal' ? '<text x="22" y="20" font-size="9" text-anchor="middle" fill="#cfe0ff">∞</text>' : ''}</svg>`; }
    if (p.cat === 'arm') return `<svg viewBox="0 0 44 32"><path d="M6 28 L16 12 L${p.id === 'long' ? 40 : 32} 9" stroke="#d8d2c8" stroke-width="4" fill="none" stroke-linecap="round"/><circle cx="6" cy="28" r="3" fill="#d98c2b"/><circle cx="16" cy="12" r="2.6" fill="#d98c2b"/></svg>`;
    return `<svg viewBox="0 0 44 32"><rect x="3" y="4" width="38" height="24" rx="4" fill="#0c1a14" stroke="${p.color}" stroke-width="1.5"/><text x="8" y="14" font-size="7" fill="${p.color}" font-family="monospace">&gt;_</text><text x="8" y="23" font-size="6.5" fill="${p.color}" font-family="monospace">${esc(HW.solver(p.id).short)}</text></svg>`;
  }

  function renderShelf() {
    document.querySelectorAll('#shopShelfTabs button').forEach((b) => b.classList.toggle('active', b.dataset.cat === S.shelf));
    $('shopShelf').innerHTML = partList(S.shelf).map((p) => {
      const on = S.build[p.cat] === p.id;
      return `<div class="part ${on ? 'on' : ''}" draggable="true" data-cat="${p.cat}" data-id="${p.id}" style="--pc:${p.color}">
        <div class="part-ic">${partIcon(p)}</div>
        <div class="part-tx"><div class="part-nm">${esc(p.name)}</div><div class="part-sub">${esc(p.sub)}</div>
          <div class="part-tags">${p.tags.map((t) => `<span>${esc(t)}</span>`).join('')}${p.price ? `<span class="pr">${money(p.price)}</span>` : '<span class="pr">ücretsiz</span>'}</div>
          ${p.note ? `<div class="part-note">${esc(p.note)}</div>` : ''}</div>
        <button class="btn small ${on ? 'ghost' : ''}" data-install="1">${on ? 'Takılı ✓' : 'Tak'}</button></div>`;
    }).join('');
  }

  // ------------------------------------------------------------------------
  // Montaj
  // ------------------------------------------------------------------------
  function install(cat, id, fromDrop = false) {
    if (S.running) return;
    S.build[cat] = id;
    if (cat === 'board') S.fmt = boardObj().formats[0];
    S.anims[cat] = performance.now();
    if (cat === 'solver') S.boot = { t0: performance.now(), text: `> boot ${HW.solver(id).short}…  ok` };
    const sl = slotRect(cat);
    if (sl) for (let i = 0; i < 22; i++) S.sparks.push({ x: sl.cx, y: sl.cy, vx: (Math.random() - 0.5) * 260, vy: -Math.random() * 220 - 30, life: 0.6 + Math.random() * 0.5, t: 0, c: cat === 'board' ? boardObj().color : '#ffd166' });
    S.toast = { text: `+ ${partList(cat).find((p) => p.id === id).name} takıldı${fromDrop ? ' 🔧' : ''}`, t0: performance.now() };
    S.result = null; $('shopReport').hidden = true; resetTrack();
    renderShelf(); renderSheet(); renderSlotsBar();
    save();
  }
  function uninstall(cat) { if (S.running) return; S.build[cat] = null; if (cat === 'board') S.fmt = null; S.result = null; $('shopReport').hidden = true; resetTrack(); renderShelf(); renderSheet(); renderSlotsBar(); save(); }

  function renderSlotsBar() {
    $('shopSlots').innerHTML = Object.keys(SLOT_NAMES).map((cat) => {
      const id = S.build[cat];
      const p = id ? partList(cat).find((x) => x.id === id) : null;
      return `<div class="slot-chip ${p ? 'full' : ''}" data-cat="${cat}"><span class="sk">${SLOT_NAMES[cat]}</span>${p ? `<b>${esc(p.name)}</b><button class="sx" data-remove="${cat}" title="Çıkar">✕</button>` : `<i>${SLOT_HINT[cat]} bekleniyor</i>`}</div>`;
    }).join('');
    $('shopRun').disabled = !ready() || S.running;
    $('shopRunHint').textContent = ready() ? 'Hazır! Rover test pistine çıkabilir.' : `Eksik: ${Object.keys(SLOT_NAMES).filter((c) => !S.build[c]).map((c) => SLOT_NAMES[c]).join(', ')}`;
  }

  // ------------------------------------------------------------------------
  // Teknik kart (kâğıt üstünde tahminler)
  // ------------------------------------------------------------------------
  function paper() {
    if (!S.build.board) return null;
    const b = boardObj(), f = HW.FORMATS[S.fmt], sid = S.build.solver || 'dls01';
    const ops = HW.opsPerIter(sid), cyc = HW.cyclesPerIter(ops, b, S.fmt), us = cyc / b.mhz;
    const L = armObj().L, Lsum = L[0] + L[1] + L[2];
    const enc = S.build.encoder ? encObj() : null, q = enc ? HW.tickOf(enc.bits) : 0;
    const tipSensor = q * Lsum / 2;         // en kötü durumda uçtaki belirsizlik (birim = m)
    const tipRound = f.u * Lsum * 4;        // kaba: birkaç yuvarlama
    const safety = { pinv_c: 12, pinv_s: 50, dls001: 62, sv: 78, dls01: 92 }[sid] * (S.fmt === 'f16' ? 0.6 : 1);
    return { b, f, ops, cyc, us, mode: HW.execMode(b, S.fmt), enc, q, tipSensor, tipRound, safety, Lsum };
  }
  const meterRow = (label, val, txt, tip) => `<div class="meter" ${tip ? `data-tip="${esc(tip)}"` : ''}><div class="mh"><span>${label}</span><b>${txt}</b></div><div class="mt"><i style="width:${Math.max(3, Math.min(100, val))}%;background:${val > 70 ? 'var(--ok)' : val > 40 ? 'var(--warn)' : 'var(--danger)'}"></i></div></div>`;
  const lg = (x, lo, hi) => (100 * (Math.log10(x) - Math.log10(lo))) / (Math.log10(hi) - Math.log10(lo));

  function renderSheet() {
    const P = paper();
    $('shopPrice').textContent = money(price());
    if (!P) { $('shopSheet').innerHTML = `<div class="sheet-empty">Önce bir <b>işlemci kartı</b> tak. Kart, robotun beynidir: hesapları o yapar ve sayıları hangi hassasiyetle tuttuğunu o belirler.</div>`; return; }
    const fmtBtns = P.b.formats.map((id) => {
      const m = HW.execMode(P.b, id);
      return `<button data-fmt="${id}" class="${S.fmt === id ? 'active' : ''}">${HW.FORMATS[id].name}<small>${m === 'hw' || m === 'hw64' ? 'donanım' : m === 'f16cv' ? 'dönüşümlü' : 'yazılım · yavaş'}</small></button>`;
    }).join('');
    const sens = P.enc ? (Number.isFinite(P.enc.bits) ? 100 - lg(P.tipSensor * 1000, 0.002, 20) : 100) : 0;
    $('shopSheet').innerHTML = `
      <div class="sheet-board" style="--pc:${P.b.color}"><div class="sb-nm">${esc(P.b.name)}</div><div class="sb-chip">${esc(P.b.chip)} · ${P.b.mhz} MHz${P.b.radHard ? ' · ☢ radyasyona dayanıklı' : ''}</div><div class="sb-use">${esc(P.b.use)}</div></div>
      <div class="field-lbl">Sayı formatı <span class="tip" data-tip="Kartın hesapları hangi hassasiyetle yapacağı. FPU'nun bildiği format 'donanım' ile hızlı; bilmediği format 'yazılım' ile yavaş hesaplanır.">?</span></div>
      <div class="fmt-seg" id="shopFmt">${fmtBtns}</div>
      <div class="sheet-eps"><span>ε = ${F.sci(P.f.eps, 2)}</span><span>≈ ${P.f.digits} basamak</span><span>${HW.CYCLES[P.mode].label}</span></div>
      <h4 class="sheet-h">Kâğıt üstünde <span class="muted">(tahmin · gerçeği test söyler)</span></h4>
      ${meterRow('Sayı hassasiyeti', { f64: 100, f32: 66, f16: 18 }[S.fmt], `${P.f.name} · ~${P.f.digits} basamak`, 'Formatın birim yuvarlaması u = ε/2. float64 ≈ 10⁻¹⁶, float32 ≈ 6·10⁻⁸, float16 ≈ 5·10⁻⁴.')}
      ${meterRow('Sensör hassasiyeti', P.enc ? sens : 0, P.enc ? (Number.isFinite(P.enc.bits) ? `uçta ±${F.sci(P.tipSensor * 1000, 2)} mm` : 'ideal') : 'encoder yok', 'Encoder çentiğinin yarısı × kol boyu: kolun ucunun nerede olduğunu en fazla bu kadar yanlış bilebiliriz.')}
      ${meterRow('Hız', 100 - lg(P.us, 0.5, 5000), `${F.sci(P.us, 2)} µs/adım`, 'Kaba çevrim modeli: işlem sayısı × işlem başına çevrim ÷ saat hızı. Gerçek süre kartta ölçülür.')}
      ${meterRow('Tekillik güvenliği', S.build.solver ? P.safety : 0, S.build.solver ? solverObj().short : 'yazılım yok', 'Yöntemin hatayı ne kadar büyüttüğü: PINV-g κ², PINV-SVD κ, DLS en fazla 1/(2λ).')}
      <div class="sheet-say">${sayText(P)}</div>
      <div class="sheet-power"><span>⚡ ${P.b.mw >= 1000 ? (P.b.mw / 1000).toFixed(1) + ' W' : P.b.mw + ' mW'}</span><span>💲 ${money(price())}</span><span class="muted">fiyatlar temsilidir</span></div>`;
  }

  function sayText(P) {
    const parts = [];
    parts.push(P.b.fpu === 'none' ? `Bu kartta FPU yok: her ondalıklı işlem yazılımla, yavaş yapılır.` : `Kartın FPU'su ${HW.FORMATS[P.b.fpu].name} sayıları donanımla hesaplar.`);
    if (P.mode === 'soft') parts.push(`<b>${P.f.name}</b> bu FPU'da yok, yazılımla taklit ediliyor (yavaş ama hassas).`);
    if (S.fmt === 'f16') parts.push('float16 yalnızca ~3 basamak tutar: kolun ucu milimetre altına inemez.');
    if (P.enc && Number.isFinite(P.enc.bits)) parts.push(`Encoder bir turu ${(2 ** P.enc.bits).toLocaleString('tr-TR')} parçaya bölüyor.`);
    if (S.build.solver === 'pinv_c') parts.push('<b>PINV (gömülü)</b> en ucuz yazılım ama tekillik yakınında hatayı <b>iki kez</b> büyütür (κ²).');
    if (S.build.solver === 'dls01') parts.push('<b>DLS λ = 0.1</b> aynı fiyata "ses sınırlayıcı" ekler: büyütme en fazla 1/(2λ) = 5.');
    return parts.join(' ');
  }

  // ------------------------------------------------------------------------
  // Montaj alanı (kanvas)
  // ------------------------------------------------------------------------
  const cv = () => $('shopBay');
  let W = 0, H = 0, dpr = 1, U = 1, OX = 0, OY = 0;
  function fit() {
    const c = cv(); dpr = window.devicePixelRatio || 1;
    W = c.clientWidth; H = c.clientHeight;
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    U = Math.min(W / 8.2, H / 5.1); OX = W * 0.36; OY = H * 0.86;
  }
  const P = (x, y) => [OX + x * U, OY - y * U];   // dünya → ekran (zemin y = 0)
  const ARM_POSE = [1.05, -0.55, -0.6];
  const armBase = () => [0.95, 1.32];

  function slotRect(cat) {
    if (!W) return null;
    if (cat === 'board') { const [x, y] = P(-1.2, 1.44); return { x, y, w: 1.6 * U, h: 0.54 * U, cx: x + 0.8 * U, cy: y + 0.27 * U }; }
    if (cat === 'solver') { const [x, y] = P(-2.05, 2.35); return { x, y, w: 1.0 * U, h: 0.58 * U, cx: x + 0.5 * U, cy: y + 0.29 * U }; }
    if (cat === 'arm') { const [x, y] = P(0.5, 3.6); return { x, y, w: 2.9 * U, h: 2.25 * U, cx: x + 1.45 * U, cy: y + 1.1 * U }; }
    const pts = jointScreen(); return { x: pts[1][0] - 20, y: pts[1][1] - 20, w: 40, h: 40, cx: pts[1][0], cy: pts[1][1], joints: pts.slice(0, 3) };
  }
  function jointScreen() {
    const L = S.build.arm ? armObj().L : [1.0, 0.8, 0.6];
    const sc = 0.95, [bx, by] = armBase();
    return IK.jointPoints(ARM_POSE, L.map((l) => l * sc)).map(([x, y]) => P(bx + x, by + y));
  }
  function slotAt(px, py) {
    for (const cat of ['encoder', 'board', 'solver', 'arm']) {
      const r = slotRect(cat); if (!r) continue;
      if (cat === 'encoder') { if (r.joints.some(([x, y]) => Math.hypot(px - x, py - y) < 26)) return cat; continue; }
      if (px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h) return cat;
    }
    return null;
  }

  const easeBack = (t) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * (t - 1) ** 3 + c1 * (t - 1) ** 2; };
  function animK(cat, now) { const t0 = S.anims[cat]; if (!t0) return 1; return Math.max(0, Math.min(1, (now - t0) / 650)); }

  function draw(now) {
    const c = cv(); if (!c || !c.clientWidth) return;
    fit();
    const x = c.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, W, H);
    // Mavi kopya (blueprint) zemin
    const g = x.createRadialGradient(W * 0.5, H * 0.4, 20, W * 0.5, H * 0.5, W * 0.7);
    g.addColorStop(0, '#0f1c33'); g.addColorStop(1, '#070b14'); x.fillStyle = g; x.fillRect(0, 0, W, H);
    x.strokeStyle = 'rgba(120,170,255,.07)'; x.lineWidth = 1;
    for (let i = 0; i < W; i += 24) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i, H); x.stroke(); }
    for (let j = 0; j < H; j += 24) { x.beginPath(); x.moveTo(0, j); x.lineTo(W, j); x.stroke(); }
    x.fillStyle = 'rgba(150,190,255,.35)'; x.font = '600 11px ui-monospace, Menlo, monospace'; x.textAlign = 'left';
    x.fillText('MONTAJ ALANI · MAT353-R1', 14, 20);
    x.fillText(ready() ? 'DURUM: HAZIR ✓' : 'DURUM: MONTAJ', 14, 36);
    // Zemin
    const [g0x, g0y] = P(-4, 0), [g1x] = P(6, 0);
    x.strokeStyle = 'rgba(150,190,255,.25)'; x.setLineDash([8, 6]); x.beginPath(); x.moveTo(g0x, g0y); x.lineTo(g1x, g0y); x.stroke(); x.setLineDash([]);

    drawChassis(x, now);
    drawBoard(x, now);
    drawScreen(x, now);
    drawArm(x, now);
    drawEncoders(x, now);
    drawSparks(x);
    if (S.dragging) {
      const r = slotRect(S.dragging);
      if (r) {
        x.save(); x.strokeStyle = S.hoverSlot === S.dragging ? '#4ade80' : '#ffd166'; x.lineWidth = 2.5; x.setLineDash([6, 5]);
        x.shadowColor = x.strokeStyle; x.shadowBlur = 14;
        if (S.dragging === 'encoder') r.joints.forEach(([jx, jy]) => { x.beginPath(); x.arc(jx, jy, 22, 0, Math.PI * 2); x.stroke(); });
        else { x.beginPath(); x.roundRect ? x.roundRect(r.x - 4, r.y - 4, r.w + 8, r.h + 8, 10) : x.rect(r.x - 4, r.y - 4, r.w + 8, r.h + 8); x.stroke(); }
        x.restore();
        x.fillStyle = '#ffd166'; x.font = '700 13px ui-sans-serif, system-ui, sans-serif'; x.textAlign = 'center';
        x.fillText(`Buraya bırak: ${SLOT_NAMES[S.dragging]}`, r.cx, r.y - 14);
      }
    }
    if (S.toast && now - S.toast.t0 < 1800) {
      x.globalAlpha = Math.min(1, (1800 - (now - S.toast.t0)) / 400);
      x.font = '700 14px ui-sans-serif, system-ui, sans-serif';
      const w2 = x.measureText(S.toast.text).width + 30;
      x.fillStyle = 'rgba(74,222,128,.15)'; roundRect(x, W - w2 - 16, 14, w2, 30, 15); x.fill();
      x.fillStyle = '#4ade80'; x.textAlign = 'left'; x.fillText(S.toast.text, W - w2 - 1, 34); x.globalAlpha = 1;
    }
  }

  function drawChassis(x, now) {
    const bob = Math.sin(now / 600) * 0.012;
    // Tekerlekler
    for (const wx of [-1.5, -0.2, 1.1]) {
      const [cx, cy] = P(wx, 0.34);
      x.fillStyle = '#16161b'; x.beginPath(); x.arc(cx, cy, 0.34 * U, 0, Math.PI * 2); x.fill();
      x.strokeStyle = '#3a3a44'; x.lineWidth = 3; x.stroke();
      x.strokeStyle = '#5a5a66'; x.lineWidth = 2;
      for (let k = 0; k < 6; k++) { const a = now / 900 + (k * Math.PI) / 3; x.beginPath(); x.moveTo(cx, cy); x.lineTo(cx + Math.cos(a) * 0.28 * U, cy + Math.sin(a) * 0.28 * U); x.stroke(); }
      const [jx, jy] = P(wx * 0.6, 0.78 + bob); x.strokeStyle = '#4a4a55'; x.lineWidth = 4; x.beginPath(); x.moveTo(cx, cy); x.lineTo(jx, jy); x.stroke();
    }
    // Gövde
    const [bx, by] = P(-2.2, 1.55 + bob), bw = 3.7 * U, bh = 0.8 * U;
    const gr = x.createLinearGradient(0, by, 0, by + bh); gr.addColorStop(0, '#e9e4dc'); gr.addColorStop(1, '#9d958a');
    x.fillStyle = gr; roundRect(x, bx, by, bw, bh, 10); x.fill();
    x.fillStyle = '#d98c2b'; x.fillRect(bx + 10, by + bh - 10, bw - 20, 4);
    // Elektronik penceresi (kartın yuvası)
    const r = slotRect('board');
    x.fillStyle = '#0b0f18'; roundRect(x, r.x - 6, r.y - 6, r.w + 12, r.h + 12, 8); x.fill();
    if (!S.build.board) dashed(x, r, 'BEYİN · işlemci kartı');
    // Direk + ekran
    const [m0x, m0y] = P(-1.55, 2.32 + bob), [m1x, m1y] = P(-1.55, 1.55 + bob);
    x.strokeStyle = '#cfc8bd'; x.lineWidth = 5; x.beginPath(); x.moveTo(m0x, m0y); x.lineTo(m1x, m1y); x.stroke();
    // Kol tabanı
    const [ax, ay] = P(...armBase());
    x.fillStyle = '#5b544b'; roundRect(x, ax - 0.25 * U, ay - 0.05 * U, 0.5 * U, 0.28 * U, 5); x.fill();
  }

  function dashed(x, r, label) {
    x.save(); x.strokeStyle = 'rgba(255,209,102,.55)'; x.setLineDash([5, 5]); x.lineWidth = 1.5;
    roundRect(x, r.x, r.y, r.w, r.h, 7); x.stroke(); x.setLineDash([]);
    x.fillStyle = 'rgba(255,209,102,.75)'; x.font = '600 11.5px ui-sans-serif, system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(label, r.cx, r.cy); x.restore(); x.textBaseline = 'alphabetic';
  }

  function drawBoard(x, now) {
    if (!S.build.board) return;
    const b = boardObj(), r = slotRect('board'), k = animK('board', now), e = easeBack(k);
    const dy = (1 - e) * -140;
    x.save(); x.globalAlpha = Math.min(1, k * 2);
    x.translate(r.cx, r.cy + dy); x.scale(0.8 + 0.2 * e, 0.8 + 0.2 * e);
    x.fillStyle = b.color; roundRect(x, -r.w / 2, -r.h / 2, r.w, r.h, 5); x.fill();
    x.strokeStyle = 'rgba(255,255,255,.25)'; x.lineWidth = 1; for (let i = 1; i < 6; i++) { x.beginPath(); x.moveTo(-r.w / 2 + 6, -r.h / 2 + i * r.h / 6); x.lineTo(-r.w / 2 + r.w * 0.3, -r.h / 2 + i * r.h / 6); x.stroke(); }
    x.fillStyle = '#111'; roundRect(x, -r.h * 0.38, -r.h * 0.38, r.h * 0.76, r.h * 0.76, 3); x.fill();
    x.fillStyle = '#ddd'; x.font = `700 ${Math.max(9, r.h * 0.2)}px ui-monospace, Menlo, monospace`; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(HW.FORMATS[S.fmt].name.replace('float', 'f'), 0, 0);
    x.fillStyle = '#fff'; x.font = `700 ${Math.max(10, r.h * 0.24)}px ui-sans-serif, system-ui`; x.textAlign = 'right'; x.fillText(b.name, r.w / 2 - 6, -r.h / 2 + 12);
    const blink = Math.sin(now / (S.running ? 90 : 400)) > 0;
    x.fillStyle = blink ? '#7CFC9A' : '#1f4d2b'; x.beginPath(); x.arc(-r.w / 2 + 9, r.h / 2 - 9, 3.5, 0, Math.PI * 2); x.fill();
    if (b.radHard) { x.fillStyle = '#ffd166'; x.font = '700 12px ui-sans-serif, system-ui, sans-serif'; x.textAlign = 'left'; x.fillText('☢', -r.w / 2 + 16, r.h / 2 - 8); }
    x.restore(); x.textBaseline = 'alphabetic';
  }

  function drawScreen(x, now) {
    const r = slotRect('solver');
    x.fillStyle = '#e9e4dc'; roundRect(x, r.x - 6, r.y - 6, r.w + 12, r.h + 12, 8); x.fill();
    x.fillStyle = '#0a1410'; roundRect(x, r.x, r.y, r.w, r.h, 5); x.fill();
    if (!S.build.solver) { dashed(x, r, 'YAZILIM'); return; }
    const s = solverObj(), col = s.method === 'pinv' ? '#ff9a6d' : s.method === 'sv' ? '#ffd166' : '#5fe0c7';
    const n = Math.floor((now - S.boot.t0) / 35);
    x.fillStyle = col; x.font = `600 ${Math.max(9, r.h * 0.2)}px ui-monospace, Menlo, monospace`; x.textAlign = 'left';
    const t1 = S.boot.text.slice(0, n);
    x.fillText(t1.split('  ')[0], r.x + 6, r.y + r.h * 0.38);
    if (n > S.boot.text.length) { x.fillText(S.running ? 'çalışıyor▮' : (Math.sin(now / 300) > 0 ? 'hazır ▮' : 'hazır'), r.x + 6, r.y + r.h * 0.78); }
  }

  function drawArm(x, now) {
    const pts = jointScreen();
    if (!S.build.arm) {
      x.save(); x.strokeStyle = 'rgba(255,209,102,.5)'; x.setLineDash([7, 6]); x.lineWidth = 2;
      x.beginPath(); pts.forEach(([px, py], i) => (i ? x.lineTo(px, py) : x.moveTo(px, py))); x.stroke();
      x.fillStyle = 'rgba(255,209,102,.75)'; x.font = '600 11.5px ui-sans-serif, system-ui, sans-serif'; x.textAlign = 'center';
      x.fillText('KOL', pts[2][0], pts[2][1] - 18); x.restore(); return;
    }
    const k = animK('arm', now), e = easeBack(k);
    const wig = S.running ? Math.sin(now / 160) * 0.08 : Math.sin(now / 900) * 0.03;
    const L = armObj().L.map((l) => l * 0.95), [bx, by] = armBase();
    const th = [ARM_POSE[0] + wig, ARM_POSE[1] - wig, ARM_POSE[2] + wig * 0.5];
    const p2 = IK.jointPoints(th, L.map((l) => l * (0.3 + 0.7 * e))).map(([px, py]) => P(bx + px, by + py));
    x.lineCap = 'round';
    const widths = [12, 10, 8];
    for (let i = 0; i < 3; i++) {
      x.strokeStyle = 'rgba(0,0,0,.35)'; x.lineWidth = widths[i] + 4; x.beginPath(); x.moveTo(p2[i][0] + 3, p2[i][1] + 4); x.lineTo(p2[i + 1][0] + 3, p2[i + 1][1] + 4); x.stroke();
      x.strokeStyle = S.build.arm === 'long' && i === 2 ? '#9fe3c7' : '#d8d2c8'; x.lineWidth = widths[i]; x.beginPath(); x.moveTo(...p2[i]); x.lineTo(...p2[i + 1]); x.stroke();
      x.strokeStyle = 'rgba(255,255,255,.5)'; x.lineWidth = 2; x.beginPath(); x.moveTo(...p2[i]); x.lineTo(...p2[i + 1]); x.stroke();
    }
    const [ex, ey] = p2[3], a = -(th[0] + th[1] + th[2]);
    x.strokeStyle = '#bfb7ab'; x.lineWidth = 3.5;
    for (const sg of [1, -1]) { const a1 = a + sg * 0.5; x.beginPath(); x.moveTo(ex, ey); x.lineTo(ex + Math.cos(a1) * 14, ey + Math.sin(a1) * 14); x.stroke(); }
    S._armPts = p2;
  }

  function drawEncoders(x, now) {
    const pts = S._armPts && S.build.arm ? S._armPts : jointScreen();
    const k = animK('encoder', now), e = easeBack(k);
    for (let i = 0; i < 3; i++) {
      const [jx, jy] = pts[i];
      if (!S.build.encoder) {
        x.save(); x.strokeStyle = 'rgba(255,209,102,.55)'; x.setLineDash([4, 4]); x.lineWidth = 1.5; x.beginPath(); x.arc(jx, jy, 15, 0, Math.PI * 2); x.stroke(); x.restore();
        x.fillStyle = '#d98c2b'; x.beginPath(); x.arc(jx, jy, 6, 0, Math.PI * 2); x.fill();
        if (i === 1) { x.fillStyle = 'rgba(255,209,102,.75)'; x.font = '600 11.5px ui-sans-serif, system-ui, sans-serif'; x.textAlign = 'center'; x.fillText('GÖZLER · encoder', jx, jy + 32); }
        continue;
      }
      const enc = encObj(), n = Number.isFinite(enc.bits) ? Math.min(64, 2 ** (enc.bits - 6)) : 0;
      const R = 15 * (0.4 + 0.6 * e);
      x.fillStyle = '#16203a'; x.beginPath(); x.arc(jx, jy, R, 0, Math.PI * 2); x.fill();
      x.strokeStyle = '#7fa8ff'; x.lineWidth = 2; x.stroke();
      x.strokeStyle = 'rgba(207,224,255,.8)'; x.lineWidth = 1;
      const rot = now / (S.running ? 300 : 2000);
      for (let t = 0; t < n; t++) { const a = rot + (t / n) * Math.PI * 2; x.beginPath(); x.moveTo(jx + Math.cos(a) * R * 0.62, jy + Math.sin(a) * R * 0.62); x.lineTo(jx + Math.cos(a) * R * 0.95, jy + Math.sin(a) * R * 0.95); x.stroke(); }
      if (!n) { x.fillStyle = '#cfe0ff'; x.font = '700 11px ui-sans-serif, system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('∞', jx, jy); x.textBaseline = 'alphabetic'; }
      x.fillStyle = '#d98c2b'; x.beginPath(); x.arc(jx, jy, 4.5, 0, Math.PI * 2); x.fill();
    }
  }

  function drawSparks(x) {
    for (const s of S.sparks) { x.globalAlpha = Math.max(0, 1 - s.t / s.life); x.fillStyle = s.c; x.beginPath(); x.arc(s.x, s.y, 2.4, 0, Math.PI * 2); x.fill(); }
    x.globalAlpha = 1;
  }
  let lastT = 0;
  function loop(now) {
    const dt = Math.min(0.05, (now - (lastT || now)) / 1000); lastT = now;
    for (const s of S.sparks) { s.t += dt; s.vy += 500 * dt; s.x += s.vx * dt; s.y += s.vy * dt; }
    S.sparks = S.sparks.filter((s) => s.t < s.life);
    if (document.getElementById('tab-shop').classList.contains('active')) draw(now);
    requestAnimationFrame(loop);
  }
  function roundRect(x, a, b, w, h, r) { x.beginPath(); x.moveTo(a + r, b); x.arcTo(a + w, b, a + w, b + h, r); x.arcTo(a + w, b + h, a, b + h, r); x.arcTo(a, b + h, a, b, r); x.arcTo(a, b, a + w, b, r); x.closePath(); }

  // ------------------------------------------------------------------------
  // Test pisti
  // ------------------------------------------------------------------------
  const sleep = (ms) => new Promise((r) => setTimeout(r, S.fast ? Math.min(ms, 15) : ms));
  function resetTrack() {
    for (const k of ['1', '2', '3']) { $('st' + k + 'Res').innerHTML = '<span class="muted">bekliyor</span>'; $('st' + k).classList.remove('done', 'live'); }
    $('st2Grid').innerHTML = Array.from({ length: 60 }, (_, i) => `<i class="dot" data-i="${i}"></i>`).join('');
    $('st3Bar').innerHTML = ''; $('st3Txt').textContent = '';
    drawTunnel(null);
  }

  const gradeBadge = (g) => `<span class="grade" style="--g:${GRADE_COL[g]}">${g}</span>`;

  // 1 · Tekillik tüneli
  let tunnel = null;
  function drawTunnel(rows, shown = 0, pulse = 0) {
    tunnel = rows ? { rows, shown, pulse } : tunnel && rows === undefined ? tunnel : null;
    const c = $('st1Cv'); if (!c || !c.clientWidth) return;
    const d = window.devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight;
    if (c.width !== Math.round(w * d)) { c.width = Math.round(w * d); c.height = Math.round(h * d); }
    const x = c.getContext('2d'); x.setTransform(d, 0, 0, d, 0, 0); x.clearRect(0, 0, w, h);
    const T = tunnel;
    // Sol: kol (δ'ya göre düzleşiyor)
    const aw = Math.min(w * 0.34, 210), L = S.build.arm ? armObj().L : [1, 0.8, 0.6], sc = aw / (L[0] + L[1] + L[2]) * 0.92;
    const cur = T && T.shown > 0 ? T.rows[Math.min(T.shown, T.rows.length) - 1] : null;
    const dl = cur ? Math.max(cur.delta, 0.0) : 0.35;
    const pts = IK.jointPoints([0.18, dl * 6, dl * 6], L).map(([a, b]) => [14 + a * sc, h * 0.62 - b * sc]);
    x.lineCap = 'round'; x.strokeStyle = '#d8d2c8'; x.lineWidth = 7; x.beginPath(); pts.forEach(([a, b], i) => (i ? x.lineTo(a, b) : x.moveTo(a, b))); x.stroke();
    x.fillStyle = '#d98c2b'; pts.slice(0, 3).forEach(([a, b]) => { x.beginPath(); x.arc(a, b, 4.5, 0, Math.PI * 2); x.fill(); });
    x.fillStyle = '#a1a1a8'; x.font = '12px ui-sans-serif, system-ui, sans-serif'; x.textAlign = 'left';
    x.fillText(cur ? `bükülme δ = ${cur.deg < 0.01 ? cur.deg.toExponential(1) : cur.deg.toPrecision(2)}°` : 'kol düzleşecek →', 14, h - 14);
    if (cur && (cur.nan || cur.err > 1e-2)) { x.fillStyle = cur.nan ? '#c084fc' : '#ff4d6d'; x.font = '800 15px ui-sans-serif, system-ui, sans-serif'; x.fillText(cur.nan ? '💥 NaN!' : '⚠ %' + (cur.err * 100).toFixed(0) + ' hata', 14, 22); }
    // Sağ: çubuklar
    const x0 = aw + 40, x1 = w - 12, y0 = 14, y1 = h - 34;
    const ly = (v) => { const lv = Math.log10(Math.max(1e-9, Math.min(10, v))); return y1 - ((lv + 9) / 10) * (y1 - y0); };
    x.strokeStyle = 'rgba(255,255,255,.07)'; x.fillStyle = '#8e8e96'; x.font = '10.5px ui-sans-serif, system-ui, sans-serif'; x.textAlign = 'right';
    for (const e of [-8, -6, -4, -2, 0]) { const yy = ly(10 ** e); x.beginPath(); x.moveTo(x0, yy); x.lineTo(x1, yy); x.stroke(); x.fillText({ '-8': '10⁻⁸', '-6': '10⁻⁶', '-4': '10⁻⁴', '-2': '%1', '0': '%100' }[e], x0 - 4, yy + 3); }
    x.strokeStyle = 'rgba(255,77,109,.7)'; x.setLineDash([5, 4]); x.beginPath(); x.moveTo(x0, ly(1e-2)); x.lineTo(x1, ly(1e-2)); x.stroke(); x.setLineDash([]);
    const n = HW.DELTAS.length, bw = (x1 - x0) / n;
    HW.DELTAS.forEach((dd, i) => { x.fillStyle = '#8e8e96'; x.textAlign = 'center'; if (i % 2 === 0) x.fillText(`${(dd * 180 / Math.PI).toPrecision(1)}°`, x0 + bw * (i + 0.5), h - 18); });
    x.fillStyle = '#8e8e96'; x.textAlign = 'center'; x.fillText('← bükük          kolun bükülmesi          düz →', (x0 + x1) / 2, h - 4);
    if (!T) return;
    T.rows.slice(0, T.shown).forEach((r, i) => {
      const bx = x0 + bw * i + 3, top = r.nan ? y0 : ly(r.err);
      x.fillStyle = r.nan ? '#c084fc' : r.err > 1e-2 ? '#ff4d6d' : r.err > 1e-4 ? '#fbbf24' : '#4ade80';
      const grow = i === T.shown - 1 ? Math.min(1, T.pulse) : 1;
      x.fillRect(bx, y1 - (y1 - top) * grow, bw - 6, (y1 - top) * grow);
      if (r.nan) { x.fillStyle = '#fff'; x.font = '700 10px ui-sans-serif, system-ui, sans-serif'; x.fillText('NaN', bx + (bw - 6) / 2, y0 + 12); }
    });
  }

  async function station1(cfg) {
    $('st1').classList.add('live');
    const rows = HW.sweep(cfg, HW.DELTAS, 25);
    for (let i = 1; i <= rows.length; i++) {
      const t0 = performance.now();
      while (true) { const p = (performance.now() - t0) / (S.fast ? 20 : 260); drawTunnel(rows, i, p); if (p >= 1) break; await new Promise((r) => setTimeout(r, 16)); }   // rAF arka planda durur; zamanlayıcı durmaz
      await sleep(40);
    }
    const firstBad = rows.findIndex((r) => r.nan || r.err > 1e-2);
    const nan = rows.some((r) => r.nan);
    // Suçlu kim? Aynı tüneli ideal sensörle de çalıştır: hata yine çıkıyorsa sayı formatı/yöntem, çıkmıyorsa sensör.
    const ideal = Number.isFinite(cfg.encoderBits) ? HW.sweep({ ...cfg, encoderBits: Infinity }, HW.DELTAS, 1) : rows;
    const idealBad = ideal.findIndex((r) => r.nan || r.err > 1e-2);
    const cause = firstBad < 0 ? null : idealBad < 0 || (ideal[idealBad].delta < rows[firstBad].delta / 3) ? 'sensor' : 'numeric';
    const badDelta = firstBad < 0 ? 0 : rows[firstBad].delta;
    const grade = firstBad < 0 ? 'A' : badDelta < 1.5e-4 ? 'B' : badDelta < 1.5e-3 ? 'C' : badDelta < 1.5e-2 ? 'D' : 'F';
    const safeDeg = firstBad <= 0 ? null : rows[firstBad - 1].deg;
    $('st1Res').innerHTML = `${gradeBadge(grade)}<div>${firstBad < 0 ? 'Kol dümdüz olana kadar hata hep %1\'in altında kaldı.' : `Hata <b>${(rows[firstBad].deg).toPrecision(2)}°</b> bükülmede %1'i aştı${nan ? ', sonra <b class="nanw">NaN</b> üretti' : ''}. Güvenli bölge: ${safeDeg ? `<b>≥ ${safeDeg.toPrecision(2)}°</b>` : 'yok'}. <span class="cause">${cause === 'sensor' ? '🔎 Suçlu: <b>sensör</b> (ideal encoder\'la ' + (idealBad < 0 ? 'hiç hata yok' : ideal[idealBad].deg.toPrecision(2) + '°\'ye kadar sağlam') + ')' : '🔎 Suçlu: <b>sayı formatı + yöntem</b> (ideal encoder\'la da bozuluyor)'}</span>`}</div>`;
    $('st1').classList.replace('live', 'done');
    return { rows, grade, nan, firstBad, badDeg: firstBad < 0 ? null : rows[firstBad].deg, cause };
  }

  // 2 · 60 görev
  async function station2(cfg) {
    $('st2').classList.add('live');
    const sv = solverObj(), L = armObj().L;
    const probs = HW.problems(30, 2026, L);
    const dots = $('st2Grid').children, out = [];
    for (let i = 0; i < probs.length; i++) {
      const p = probs[i];
      const r = HW.solve(sv.method, p.th0, p.target, L, { fmt: cfg.fmt, impl: sv.impl, damping: sv.lam, encoderBits: cfg.encoderBits, tol: S.tol });
      const st = r.terminationReason === 'nan_command' ? 'nan' : r.success ? 'ok' : r.sensorStop ? 'sensor' : 'fail';
      out.push({ ...r, group: p.group, st });
      dots[i].className = 'dot ' + st; dots[i].title = `${p.group === 'near' ? 'yakın tekil' : 'normal'} · ${st === 'ok' ? '✓' : st === 'nan' ? 'NaN' : st === 'sensor' ? 'sensöre göre vardı' : 'ulaşamadı'} · gerçek hata ${F.sci(r.finalError, 2)}`;
      if (i % 3 === 2) await sleep(26);
    }
    const ok = out.filter((r) => r.st === 'ok').length, nan = out.filter((r) => r.st === 'nan').length, sen = out.filter((r) => r.st === 'sensor').length;
    const rate = (100 * ok) / out.length;
    const finals = out.filter((r) => r.st !== 'nan').map((r) => r.finalError).sort((a, b) => a - b);
    const medErr = finals.length ? finals[Math.floor(finals.length / 2)] : Infinity;
    const its = out.filter((r) => r.group === 'near' && r.st !== 'nan').map((r) => r.iterations).sort((a, b) => a - b);
    const med = its.length ? its[Math.floor(its.length / 2)] : 150, p90 = its.length ? its[Math.floor(its.length * 0.9)] : 150;
    let grade = rate >= 98 ? 'A' : rate >= 90 ? 'B' : rate >= 75 ? 'C' : rate >= 50 ? 'D' : 'F';
    if (nan && GRADE_VAL[grade] > 2) grade = 'C';
    $('st2Res').innerHTML = `${gradeBadge(grade)}<div><b>${ok}/60</b> görev gerçekten başarılı${sen ? ` · <b class="senw">${sen}</b> kez "vardım" sandı` : ''}${nan ? ` · <b class="nanw">${nan} NaN</b>` : ''}. Kolun ucu hedefe ortanca <b>${F.sci(medErr * 1000, 2)} mm</b> uzakta durdu.</div>`;
    $('st2').classList.replace('live', 'done');
    return { grade, rate, ok, nan, sen, medErr, med, p90 };
  }

  // 3 · Gerçek zaman
  async function station3(cfg, s2) {
    $('st3').classList.add('live');
    const b = boardObj(), ops = HW.opsPerIter(S.build.solver), cyc = HW.cyclesPerIter(ops, b, cfg.fmt), us = cyc / b.mhz;
    const perMs = 1000 / us;
    const bar = $('st3Bar'); bar.innerHTML = '';
    const show = Math.min(60, Math.floor(perMs));
    for (let i = 0; i < Math.max(1, show); i++) {
      const el = document.createElement('i'); el.style.width = `${Math.min(100, (us / 1000) * 100)}%`;
      if (i >= s2.med) el.className = 'extra'; bar.appendChild(el);
      await sleep(Math.max(8, 300 / Math.max(1, show)));
    }
    if (perMs < 1) { const el = document.createElement('i'); el.className = 'over'; el.style.width = '100%'; bar.appendChild(el); }
    const medFits = perMs >= s2.med, worstFits = perMs >= s2.p90, oneFits = perMs >= 1;
    const grade = worstFits ? 'A' : medFits ? 'B' : perMs >= 5 ? 'C' : oneFits ? 'D' : 'F';
    $('st3Txt').innerHTML = `1 ms'lik bütçe · her blok bir IK adımı (${F.sci(us, 2)} µs)`;
    $('st3Res').innerHTML = `${gradeBadge(grade)}<div>1 ms'ye <b>${perMs >= 100 ? Math.round(perMs) : perMs.toFixed(1)}</b> adım sığıyor. Sıfırdan çözüm ortanca <b>${s2.med}</b>, zor durumda <b>${s2.p90}</b> adım istiyor. ${worstFits ? 'Her durumda zamanında ✓' : medFits ? 'Çoğu durumda zamanında.' : oneFits ? 'Ancak takip modunda (her ms\'de 1–3 adım) yetişir.' : '<b class="nanw">1 adım bile sığmıyor</b> — döngüyü yavaşlatmak gerekir.'}</div>`;
    $('st3').classList.replace('live', 'done');
    return { grade, us, perMs, medFits, worstFits, ops, cyc, mode: HW.execMode(b, cfg.fmt) };
  }

  async function runTests() {
    if (!ready() || S.running) return;
    S.running = true; S.fast = $('shopFast').checked; renderSlotsBar(); resetTrack();
    $('shopReport').hidden = true;
    $('shopTrack').scrollIntoView({ behavior: 'smooth', block: 'start' });
    const cfg = { fmt: S.fmt, encoderBits: encObj().bits, solver: S.build.solver, L: armObj().L };
    await sleep(350);
    const s1 = await station1(cfg); await sleep(250);
    const s2 = await station2(cfg); await sleep(250);
    const s3 = await station3(cfg, s2);
    const R = { s1, s2, s3, tol: S.tol, fmt: S.fmt, price: price(), boardObj: boardObj(), build: { ...S.build }, nan: s2.nan, name: buildName() };
    const avg = (GRADE_VAL[s1.grade] + GRADE_VAL[s2.grade] + GRADE_VAL[s3.grade]) / 3;
    R.grade = GRADES[Math.round(avg)];
    if ((s1.nan || s2.nan) && GRADE_VAL[R.grade] > 2) R.grade = 'C';
    S.result = R; S.running = false; renderSlotsBar();
    renderReport(R);
  }

  // ------------------------------------------------------------------------
  // Karne
  // ------------------------------------------------------------------------
  function mentor(R) {
    const out = [], b = R.boardObj, sv = HW.solver(R.build.solver), enc = HW.encoder(R.build.encoder), f = HW.FORMATS[R.fmt];
    const L = HW.arm(R.build.arm).L, Ls = L[0] + L[1] + L[2];
    if (R.s1.nan || R.nan) out.push(['💥', `<b>NaN üretildi.</b> ${sv.impl === 'closed' && sv.method === 'pinv' ? `PINV (gömülü) ac − b² determinantını hesaplıyor; kol düzleşince bu iki sayı neredeyse eşit olur ve ${f.name}'de fark tam 0'a yuvarlanır. 0'a bölmek = NaN = motora anlamsız komut. <b>DLS'ye geç</b>: aynı ${HW.opsPerIter('dls01').total} işlem, ama λ² determinantı sıfırdan uzak tutar.` : 'Sayı formatı bu hesap için çok kaba.'}`]);
    else if (R.s1.cause === 'sensor') out.push(['🔎', `Tekillik tünelinde hatanın kaynağı <b>sensör</b>: ideal encoder'la ${sv.name} sorunsuz. Tekillik yakınında yöntem her küçük ölçüm hatasını ${sv.method === 'pinv' ? '1/σ ile (sınırsız)' : 'en fazla 1/(2λ) ile'} büyütüyor. Daha ince encoder ya da daha büyük λ çözüm olur.`]);
    else if (sv.method === 'pinv' && R.s1.grade !== 'A') out.push(['⚠️', `PINV tekillik yakınında hatayı ${sv.impl === 'closed' ? 'κ² ile (iki kez)' : 'κ ile'} büyütüyor: kol <b>${R.s1.badDeg ? R.s1.badDeg.toPrecision(2) + '°' : '—'}</b> bükülmede %1'i aştı. DLS bu büyütmeyi en fazla 1/(2λ) ile sınırlar.`]);
    if (R.fmt === 'f16') out.push(['📏', `float16 yalnızca ~3 basamak tutar (ε ≈ ${F.sci(f.eps, 2)}). Kol ${Ls.toFixed(1)} m olunca uçta ≈ ${F.sci(f.u * Ls * 1000, 2)} mm'lik "cetvel aralığı" kalıyor; ${R.tol === 1e-4 ? '0.1 mm' : '1 mm'} hedefi bu yüzden zor.`]);
    if (Number.isFinite(enc.bits)) {
      const tip = (HW.tickOf(enc.bits) * Ls) / 2;
      if (tip > R.tol) {
        const need = Math.ceil(Math.log2((Math.PI * Ls) / R.tol));
        out.push(['👁️', `Encoder bir çentikte ${(360 / 2 ** enc.bits).toPrecision(2)}° görüyor; kolun ucunda bu ±${F.sci(tip * 1000, 2)} mm belirsizlik demek. Görev ${R.tol === 1e-4 ? '0.1' : '1'} mm istiyor: en az <b>${need} bit</b> encoder gerekir. ${R.s2.sen ? `Rover ${R.s2.sen} kez sensöre bakıp "vardım" dedi ama gerçekte varmamıştı.` : ''}`]);
      } else out.push(['👁️', `Encoder yeterince ince: uçta ±${F.sci(tip * 1000, 2)} mm belirsizlik, görevin istediği ${R.tol * 1000} mm'den küçük.`]);
    } else out.push(['🧪', 'İdeal encoder gerçekte yok. Gerçek bir sensör seçince sonuçların nasıl değiştiğine bak — genelde asıl hata sensörden gelir.']);
    if (R.s3.mode === 'soft') out.push(['🐢', `${f.name} bu kartın FPU'sunda yok, yazılımla yapılıyor: bir adım ${F.sci(R.s3.us, 2)} µs. Hassas ama yavaş.`]);
    if (R.s3.mode === 'avr') out.push(['🐢', `Arduino Uno'da FPU yok: bir IK adımı yaklaşık ${F.sci(R.s3.us / 1000, 2)} ms. 1 kHz döngü için ${R.s3.perMs < 1 ? 'yetmiyor; 100 Hz gibi daha yavaş bir döngü gerekir' : 'zar zor yetiyor'}.`]);
    if (b.radHard) out.push(['☢️', `RAD750 ${money(b.price)} — dünyada bu kadar pahalı olmasının sebebi radyasyona dayanıklılık. Uzayda yüksek enerjili parçacıklar bellekteki bitleri çevirebilir; bu kart buna karşı tasarlandı.`]);
    if (!out.some((o) => o[0] === '💥') && sv.method !== 'pinv' && R.fmt !== 'f16' && GRADE_VAL[R.s1.grade] >= 3) out.push(['✅', `${sv.name} ve ${f.name} birlikte sağlam bir ikili: tekillik yakınında bile hata sınırlı kaldı.`]);
    if (R.price <= 50 && R.grade <= 'B') out.push(['💡', `Bu rover yalnızca ${money(R.price)}. Ucuz donanımda doğru yöntem (DLS) pahalı donanımdan daha çok işe yarıyor.`]);
    return out;
  }

  function renderReport(R) {
    const el = $('shopReport'); el.hidden = false;
    const earned = loadBadges(); const fresh = [];
    for (const ch of CHALLENGES) if (ch.ok(R) && !earned.includes(ch.id)) { earned.push(ch.id); fresh.push(ch.id); }
    saveBadges(earned); renderChallenges();
    el.innerHTML = `
      <div class="rep-head">
        <div class="rep-grade" style="--g:${GRADE_COL[R.grade]}">${R.grade}</div>
        <div><div class="kicker">Karne</div><h2>${esc(R.name)}</h2><p class="muted">${money(R.price)} · görev hassasiyeti ${R.tol === 1e-4 ? '0.1 mm (projedeki tol)' : '1 mm'}</p></div>
        <div class="rep-actions"><button class="btn small" id="shopSave">💾 Garaja kaydet</button><button class="btn small ghost" id="shopAgain">Testleri tekrarla</button></div>
      </div>
      <div class="rep-grid">
        <div class="rep-k"><span>1 · Tekillik tüneli</span>${gradeBadge(R.s1.grade)}<p>${R.s1.firstBad < 0 ? 'Hiç %1 hata yok' : `${R.s1.badDeg.toPrecision(2)}°'de bozuldu${R.s1.nan ? ' · NaN' : ''}`}</p></div>
        <div class="rep-k"><span>2 · 60 görev</span>${gradeBadge(R.s2.grade)}<p>%${R.s2.rate.toFixed(0)} başarı${R.s2.nan ? ` · ${R.s2.nan} NaN` : ''}</p></div>
        <div class="rep-k"><span>3 · Gerçek zaman</span>${gradeBadge(R.s3.grade)}<p>${F.sci(R.s3.us, 2)} µs/adım · ${R.s3.ops.total} işlem</p></div>
      </div>
      <h3 class="rep-h">Ustanın yorumu</h3>
      <ul class="mentor">${mentor(R).map(([i, t]) => `<li><span>${i}</span><div>${t}</div></li>`).join('')}</ul>
      ${fresh.length ? `<div class="rep-badges">${fresh.map((id) => { const c = CHALLENGES.find((x) => x.id === id); return `<div class="new-badge"><span>${c.icon}</span><b>Yeni rozet: ${esc(c.name)}</b></div>`; }).join('')}</div>` : ''}
      <p class="rep-note muted">Testler gerçek hesaptır: her işlem seçilen formatta yuvarlanır, açılar encoder'dan okunur (Colab Aşama 5F ile aynı yöntem). Süre ise kaba bir çevrim modelinden tahmindir.</p>`;
    $('shopSave').onclick = () => { saveBuild(R); $('shopSave').textContent = 'Kaydedildi ✓'; $('shopSave').disabled = true; };
    $('shopAgain').onclick = runTests;
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // ------------------------------------------------------------------------
  // Görevler (rozetler) ve garaj
  // ------------------------------------------------------------------------
  const store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (_) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* yoksay */ } } };
  const loadBadges = () => store.get('shop-badges', []);
  const saveBadges = (b) => store.set('shop-badges', b);
  function renderChallenges() {
    const got = loadBadges();
    $('shopChallenges').innerHTML = CHALLENGES.map((c) => `<div class="chal ${got.includes(c.id) ? 'got' : ''}"><span class="ci">${c.icon}</span><div><b>${esc(c.name)}</b><p>${esc(c.desc)}</p></div>${got.includes(c.id) ? '<i>✓</i>' : ''}</div>`).join('');
    $('shopBadgeCount').textContent = `${got.length}/${CHALLENGES.length}`;
  }
  function saveBuild(R) {
    const g = store.get('shop-garage', []);
    g.unshift({ name: R.name, build: R.build, fmt: R.fmt, tol: R.tol, grade: R.grade, price: R.price, rate: R.s2.rate, nan: R.s2.nan + (R.s1.nan ? 1 : 0), us: R.s3.us, t: Date.now() });
    store.set('shop-garage', g.slice(0, 12)); renderGarage();
  }
  function renderGarage() {
    const g = store.get('shop-garage', []);
    if (!g.length) { $('shopGarage').innerHTML = '<p class="muted">Henüz kayıtlı rover yok. Test ettiğin rover\'ı karneden garaja kaydedebilirsin; sonra burada yan yana karşılaştırırsın.</p>'; return; }
    const best = Math.min(...g.map((x) => (GRADE_VAL[x.grade] >= 3 ? x.price : Infinity)));
    $('shopGarage').innerHTML = `<table class="gar-table"><tr><th>Rover</th><th>Not</th><th>Fiyat</th><th>Başarı</th><th>NaN</th><th>Adım süresi</th><th>Hassasiyet</th><th></th></tr>
      ${g.map((x, i) => `<tr><td>${esc(x.name)}${x.price === best ? ' <span class="best-tag">en ucuz B+</span>' : ''}</td><td>${gradeBadge(x.grade)}</td><td class="num">${money(x.price)}</td><td class="num">%${x.rate.toFixed(0)}</td><td class="num ${x.nan ? 'nanw' : ''}">${x.nan}</td><td class="num">${F.sci(x.us, 2)} µs</td><td class="num">${x.tol === 1e-4 ? '0.1 mm' : '1 mm'}</td>
      <td><button class="btn small ghost" data-load="${i}">Yükle</button> <button class="btn small ghost" data-del="${i}">Sil</button></td></tr>`).join('')}</table>`;
  }
  function loadBuild(b, fmt, tol) {
    S.build = { ...b }; S.fmt = fmt || HW.board(b.board).formats[0]; if (tol) setTol(tol);
    for (const c of Object.keys(SLOT_NAMES)) S.anims[c] = performance.now() + Math.random() * 300;
    S.boot = { t0: performance.now(), text: `> boot ${HW.solver(b.solver).short}…  ok` };
    S.result = null; $('shopReport').hidden = true; resetTrack(); renderShelf(); renderSheet(); renderSlotsBar(); save();
  }
  function setTol(t) { S.tol = t; document.querySelectorAll('#shopTol button').forEach((b) => b.classList.toggle('active', +b.dataset.tol === t)); }
  function save() { store.set('shop-current', { build: S.build, fmt: S.fmt, tol: S.tol }); }

  // ------------------------------------------------------------------------
  function init() {
    if (!$('tab-shop')) return;
    $('shopPresets').innerHTML = PRESETS.map((p) => `<button class="preset" data-preset="${p.id}"><b>${esc(p.name)}</b><span>${esc(p.sub)}</span></button>`).join('');
    $('shopPresets').addEventListener('click', (ev) => { const b = ev.target.closest('[data-preset]'); if (b) { const p = PRESETS.find((x) => x.id === b.dataset.preset); loadBuild(p.b); } });
    $('shopShelfTabs').addEventListener('click', (ev) => { const b = ev.target.closest('[data-cat]'); if (b) { S.shelf = b.dataset.cat; renderShelf(); } });
    $('shopShelf').addEventListener('click', (ev) => { const card = ev.target.closest('.part'); if (card && ev.target.closest('[data-install]')) install(card.dataset.cat, card.dataset.id); });
    $('shopShelf').addEventListener('dragstart', (ev) => {
      const card = ev.target.closest('.part'); if (!card) return;
      S.dragging = card.dataset.cat; ev.dataTransfer.setData('text/plain', `${card.dataset.cat}:${card.dataset.id}`); ev.dataTransfer.effectAllowed = 'copy';
      card.classList.add('dragging');
    });
    $('shopShelf').addEventListener('dragend', (ev) => { S.dragging = null; S.hoverSlot = null; const c = ev.target.closest('.part'); if (c) c.classList.remove('dragging'); });
    const bay = $('shopBay');
    bay.addEventListener('dragover', (ev) => { ev.preventDefault(); const r = bay.getBoundingClientRect(); S.hoverSlot = slotAt(ev.clientX - r.left, ev.clientY - r.top); });
    bay.addEventListener('dragleave', () => { S.hoverSlot = null; });
    bay.addEventListener('drop', (ev) => {
      ev.preventDefault(); const [cat, id] = (ev.dataTransfer.getData('text/plain') || '').split(':');
      S.dragging = null; S.hoverSlot = null; if (cat && id) install(cat, id, true);
    });
    bay.addEventListener('mousemove', (ev) => { const r = bay.getBoundingClientRect(); const s = slotAt(ev.clientX - r.left, ev.clientY - r.top); bay.style.cursor = s ? 'pointer' : 'default'; bay.title = s ? `${SLOT_NAMES[s]}: rafta göster` : ''; });
    bay.addEventListener('click', (ev) => { const r = bay.getBoundingClientRect(); const s = slotAt(ev.clientX - r.left, ev.clientY - r.top); if (s) { S.shelf = s; renderShelf(); $('shopShelf').scrollTop = 0; } });
    $('shopSlots').addEventListener('click', (ev) => { const b = ev.target.closest('[data-remove]'); if (b) { uninstall(b.dataset.remove); return; } const c = ev.target.closest('.slot-chip'); if (c) { S.shelf = c.dataset.cat; renderShelf(); } });
    $('shopSheet').addEventListener('click', (ev) => { const b = ev.target.closest('[data-fmt]'); if (b && !S.running) { S.fmt = b.dataset.fmt; S.anims.board = performance.now(); S.result = null; $('shopReport').hidden = true; resetTrack(); renderSheet(); save(); } });
    $('shopTol').addEventListener('click', (ev) => { const b = ev.target.closest('[data-tol]'); if (b && !S.running) { setTol(+b.dataset.tol); resetTrack(); save(); } });
    $('shopRun').addEventListener('click', runTests);
    $('shopGarage').addEventListener('click', (ev) => {
      const g = store.get('shop-garage', []);
      const l = ev.target.closest('[data-load]'), d = ev.target.closest('[data-del]');
      if (l) { const x = g[+l.dataset.load]; loadBuild(x.build, x.fmt, x.tol); $('tab-shop').scrollIntoView({ behavior: 'smooth' }); }
      if (d) { g.splice(+d.dataset.del, 1); store.set('shop-garage', g); renderGarage(); }
    });
    $('shopReset').addEventListener('click', () => { if (S.running) return; S.build = { board: null, encoder: null, arm: null, solver: null }; S.fmt = null; S.result = null; $('shopReport').hidden = true; resetTrack(); renderShelf(); renderSheet(); renderSlotsBar(); save(); });
    const cur = store.get('shop-current', null);
    if (cur && cur.build) { S.build = cur.build; S.fmt = cur.fmt; if (cur.tol) S.tol = cur.tol; }
    setTol(S.tol);
    renderShelf(); renderSheet(); renderSlotsBar(); renderChallenges(); renderGarage(); resetTrack();
    new ResizeObserver(() => drawTunnel(undefined)).observe($('st1Cv'));
    requestAnimationFrame(loop);
  }
  function onShow() { requestAnimationFrame(() => drawTunnel(undefined)); }

  root.Shop = { init, onShow, loadBuild };
})(window);
