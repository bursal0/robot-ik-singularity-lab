/* ==========================================================================
 * MARS GÖREVİ — Laboratuvardaki aynı kol ve aynı çözücülerle örnek toplama oyunu.
 * Her deneme gerçek IK.solve çağrısıdır; puanlama gerçek ölçümlere dayanır:
 *   iterasyon sayısı (zaman), toplam eklem hareketi (enerji), en büyük ham komut (motor şoku).
 * ========================================================================== */
(function (root) {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const L_BASE = IK.DEFAULT_LENGTHS;
  const L_EXT = [1.0, 0.8, 1.1];   // uzatma modülü: son parça 0.6 → 1.1 (erişim 2.9)
  const BASE_H = 0.98;     // kol tabanının yerden yüksekliği
  const BASE_DX = 0.35;    // kol tabanının rover merkezine göre konumu
  const WORLD_W = 42;
  const SHOCK = 10;        // rad: bu ham komutun üstü "motor şoku"
  const STOW = [120, -150, 120].map(IK.rad);
  const LAMS = [0.01, 0.05, 0.1, 0.5, 1.0];
  const STEPS = [0.1, 0.2, 0.4, 0.8, Infinity];
  const COST = { iter: 1, motion: 4, shock: 30, fail: 25, optimal: 40, good: 10, nan: 40 };
  const BOARD_COST = 80;   // STM32F4 (float32) → STM32H7 (float64) yükseltmesi
  const BATT = { motion: 0.6, iter: 0.04, drive: 0.8 };
  const TYPES = {
    basalt: { name: 'Bazalt', value: 100, r: 0.17 },
    hematite: { name: 'Hematit küresi', value: 150, r: 0.13 },
    crystal: { name: 'Buz kristali', value: 250, r: 0.15, fragile: true },
    meteorite: { name: 'Meteorit parçası', value: 300, r: 0.12, tol: 1e-6 },
  };
  const EXT_COST = 150, REPAIR_BATT = 12, TWIN_BATT = 3, JAM_AFTER = 3;
  const RECORD_KEY = 'robotIkLab.records.v1';

  const wrap = (a) => { let x = (a + Math.PI) % (2 * Math.PI); if (x < 0) x += 2 * Math.PI; return x - Math.PI; };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const fmtStep = (s) => (Number.isFinite(s) ? String(s) : '∞');
  const cfgLabel = (c) => ({ pinv: 'Pseudoinverse', sv: 'Uyarlanır', lm: 'LM' }[c.method] || `DLS λ=${c.lam}`);
  // Seçilebilir tüm çözücüler: pinv, 5 sabit λ'lı DLS ve λ'yı kendisi seçen iki uyarlanır yöntem
  const SOLVERS = () => [{ method: 'pinv', lam: null }, ...LAMS.map((l) => ({ method: 'dls', lam: l })), { method: 'sv', lam: null }, { method: 'lm', lam: null }];

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const G = {
    seed: 1, rover: { x: 2.5, vx: 0, wheel: 0 }, cam: 2.5,
    theta: STOW.slice(), battery: 100, score: 0, combo: 1,
    samples: [], selected: -1, hover: -1,
    method: 'dls', lam: 0.5, step: 0.2, hints: true,
    state: 'idle', anim: null, particles: [], shake: 0, keys: {},
    scenery: null, over: false, attempts: 0, optimalCount: 0,
    board: 'f4',
    mode: 'normal', nextMode: 'normal', jammed: false, jamDone: false, pendingJam: false, extender: false, preview: null, lastR: null,
  };
  const lens = () => (G.extender ? L_EXT : L_BASE);
  const lockOpt = () => (G.jammed ? [2] : undefined);
  /** Rover'ın kontrol kartı. STM32H7 (float64): projedeki çözücüler birebir (IK.solve).
   *  STM32F4 (float32): her işlem float32'ye yuvarlanır, PINV gömülü kapalı formla (Jᵀ(JJᵀ)⁻¹) hesaplanır. */
  function solveG(method, start, target, opts) {
    if (G.board === 'h7') return IK.solve(method, start, target, lens(), opts);
    return HW.solve(method, start, target, lens(), { ...opts, fmt: 'f32', impl: 'closed' });
  }
  /** Kilit durumunu hesaba katan Jacobian (kilitli eklemin sütunu sıfır). */
  function jac(th) { const J = IK.jacobian(th, lens()); if (G.jammed) { J[0][2] = 0; J[1][2] = 0; } return J; }
  /** Erişim bilgisi. Eklem 3 kilitliyse son iki parça rijit tek bir parça (Lₑ) gibi davranır. */
  function reachOf(target) {
    const Ls = lens();
    if (!G.jammed) return IK.reachInfo(target, Ls);
    const Le = Math.sqrt(Ls[1] ** 2 + Ls[2] ** 2 + 2 * Ls[1] * Ls[2] * Math.cos(G.theta[2]));
    const r = IK.norm2(target), rMax = Ls[0] + Le, rMin = Math.abs(Ls[0] - Le);
    return { r, rMax, rMin, ratio: r / rMax, Le, reachable: r <= rMax && r >= rMin, minPossibleError: r > rMax ? r - rMax : r < rMin ? rMin - r : 0 };
  }
  const reachMax = () => (G.jammed ? reachOf([1, 0]).rMax : lens().reduce((a, b) => a + b, 0));
  let cv, ctx, W = 0, H = 0, S = 90, groundY = 0, lastT = performance.now();

  // ------------------------------------------------------------------------
  // Görev üretimi
  // ------------------------------------------------------------------------
  function newMission(seed, mode) {
    G.seed = seed ?? (1 + Math.floor(Math.random() * 9999));
    G.mode = mode || G.nextMode;
    const rnd = mulberry32(G.seed);
    const kinds = G.mode === 'hard'
      ? ['basalt', 'meteorite', 'meteorite', 'hematite', 'hematite', 'hematite', 'crystal', 'crystal', 'trap']
      : ['basalt', 'basalt', 'basalt', 'hematite', 'hematite', 'hematite', 'crystal', 'crystal', 'trap'];
    for (let i = kinds.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [kinds[i], kinds[j]] = [kinds[j], kinds[i]]; }
    G.samples = kinds.map((kind, i) => {
      const x = 5 + i * 4.0 + (rnd() - 0.5) * 1.4;
      let type = kind, trap = false, h;
      if (kind === 'trap') { type = 'crystal'; trap = true; h = 3.55 + rnd() * 0.15; }
      else if (kind === 'meteorite') h = rnd() < 0.5 ? 0 : 0.5 + rnd() * 1.1;
      else if (kind === 'basalt') h = rnd() < 0.6 ? 0 : 0.8 + rnd() * 0.6;
      else if (kind === 'hematite') h = 1.2 + rnd() * 1.0;
      else h = 2.6 + rnd() * 0.45;
      const T = TYPES[type];
      return { x, h, y: h + T.r, type, trap, status: 'present', pillarW: h > 0 ? (trap ? 0.7 : 0.9 + rnd() * 0.5) : 0, shape: Array.from({ length: 8 }, () => 0.75 + rnd() * 0.35) };
    });
    // Manzara
    const far = [], near = [], pebbles = [];
    for (let x = -10; x < 90; x += 1.6) far.push([x, 1.4 + rnd() * 1.8]);
    for (let x = -10; x < 90; x += 1.1) near.push([x, 0.5 + rnd() * 0.9]);
    for (let i = 0; i < 160; i++) pebbles.push([rnd() * WORLD_W, rnd() * 0.5, 0.02 + rnd() * 0.05]);
    G.scenery = { far, near, pebbles };
    Object.assign(G, { rover: { x: 2.5, vx: 0, wheel: 0 }, cam: 2.5, theta: STOW.slice(), battery: G.mode === 'hard' ? 75 : 100, score: 0, combo: 1,
      selected: -1, hover: -1, state: 'idle', anim: null, particles: [], shake: 0, over: false, attempts: 0, optimalCount: 0,
      jammed: false, jamDone: false, pendingJam: false, extender: false, preview: null, lastR: null, board: 'f4' });
    $('gResult').hidden = true;
    $('gExplainModal').hidden = true;
    updateHud(); updateConsole(); renderRecords();
  }

  // ------------------------------------------------------------------------
  // Puanlama
  // ------------------------------------------------------------------------
  function evaluate(r, sample) {
    const st = IK.motionStats(r);
    const T = TYPES[sample.type];
    const shock = st.maxRawStep > SHOCK;
    const success = r.success;
    const broken = success && !!T.fragile && shock;
    const base = success && !broken ? T.value : 0;
    const cIter = r.iterations * COST.iter;
    const cMotion = st.totalJointMotion * COST.motion;
    const cShock = shock && !broken ? COST.shock : 0;
    const nan = r.terminationReason === 'nan_command';
    const cFail = success ? 0 : nan ? COST.nan : COST.fail;
    return { success, broken, shock, nan, iters: r.iterations, motion: st.totalJointMotion, maxRaw: st.maxRawStep,
      clipped: st.clippedSteps, finalErr: r.finalError, base, cIter, cMotion, cShock, cFail,
      total: base - cIter - cMotion - cShock - cFail };
  }

  function alternatives(start, target, sample) {
    const out = [];
    for (const step of STEPS) {
      const configs = SOLVERS();
      for (const c of configs) {
        const r = solveG(c.method, start, target, { maxStep: step, damping: c.lam ?? undefined, tol: TYPES[sample.type].tol, locked: lockOpt() });
        out.push({ ...c, step, ev: evaluate(r, sample) });
      }
    }
    out.sort((a, b) => b.ev.total - a.ev.total);
    return out;
  }

  // ------------------------------------------------------------------------
  // Deneme (kolu uzat)
  // ------------------------------------------------------------------------
  function baseWorld() { return [G.rover.x + BASE_DX, BASE_H]; }
  function targetRel(s) { const [bx, by] = baseWorld(); return [s.x - bx, s.y - by]; }

  function attempt() {
    if (G.state !== 'idle' || G.selected < 0 || G.over) return;
    const s = G.samples[G.selected];
    const start = G.theta.slice();
    const target = targetRel(s);
    const cfg = { method: G.method, lam: G.method === 'dls' ? G.lam : null, step: G.step };
    let r = solveG(cfg.method, start, target, { maxStep: cfg.step, damping: cfg.lam ?? undefined, tol: TYPES[s.type].tol, locked: lockOpt() });

    // Batarya bu deneme sırasında biterse hareket o iterasyonda kesilir
    let batt = G.battery, cut = -1;
    for (let k = 0; k < r.appliedStepHistory.length; k++) {
      batt -= BATT.iter + BATT.motion * r.appliedStepHistory[k];
      if (batt <= 0) { cut = k; break; }
    }
    let batteryOut = false;
    if (cut >= 0) {
      batteryOut = true;
      const hist = r.thetaHistory.slice(0, cut + 2);
      const lastTh = hist[hist.length - 1];
      const p = IK.fk(lastTh, lens());
      r = { ...r, thetaHistory: hist, errorHistory: r.errorHistory.slice(0, cut + 2),
        rawStepHistory: r.rawStepHistory.slice(0, cut + 1), appliedStepHistory: r.appliedStepHistory.slice(0, cut + 1),
        iterations: cut + 1, theta: lastTh, finalError: IK.norm2([target[0] - p[0], target[1] - p[1]]), success: false, terminationReason: 'battery' };
    }
    const ev = evaluate(r, s);
    const battUse = r.appliedStepHistory.reduce((a, x) => a + BATT.motion * x + BATT.iter, 0);
    const alts = alternatives(start, target, s);
    const S0 = IK.svd(jac(start));
    const sigma0 = S0.s2;
    const reach = reachOf(target);
    const ctx = { jammed: G.jammed, extender: G.extender, lens: lens().slice(), tol: TYPES[s.type].tol || 1e-4, S0, board: G.board };
    G.attempts++;

    G.anim = {
      phase: 'reach', r, hist: r.thetaHistory, n: r.thetaHistory.length - 1, t: 0,
      rate: Math.max(8, (r.thetaHistory.length - 1) / 3.2), shockShown: new Set(), phaseT: 0,
      info: { cfg, ev, alts, sigma0, reach, start, target, sample: s, battUse, batteryOut, ctx },
    };
    G.state = 'anim';
    updateConsole();
  }

  function finishAttempt() {
    const A = G.anim, I = A.info, ev = I.ev, s = I.sample;
    G.theta = A.r.theta.map(wrap);
    G.battery = Math.max(0, G.battery - I.battUse);

    // Seçim değerlendirmesi
    const best = I.alts[0];
    const rank = 1 + I.alts.filter((a) => a.ev.total > ev.total + 1e-9).length;
    let verdict, bonus = 0;
    if (I.reach.reachable === false) { verdict = 'trap'; G.combo = 1; }
    else if (ev.total >= best.ev.total - 2) { verdict = 'best'; bonus = COST.optimal * G.combo; G.combo = Math.min(5, G.combo + 1); G.optimalCount++; }
    else if (ev.total >= best.ev.total - Math.max(15, 0.15 * Math.abs(best.ev.total))) { verdict = 'good'; bonus = COST.good; G.combo = 1; }
    else { verdict = 'weak'; G.combo = 1; }
    const mult = !G.hints && ev.total > 0 ? 1.2 : 1;
    const gained = Math.round(ev.total * mult + bonus);
    G.score += gained;

    if (ev.nan) { G.shake = 0.5; G.battery = Math.max(0, G.battery - 2); toast('💥 NaN komutu! Kontrolcü yeniden başlatıldı (−2% batarya)', 2600); }
    if (ev.success && !ev.broken) s.status = 'collected';
    if (ev.broken) s.status = 'broken';
    if (s.status !== 'present') G.selected = -1;
    if (G.mode === 'hard' && !G.jamDone && G.samples.filter((x) => x.status === 'collected').length >= JAM_AFTER) { G.pendingJam = true; G.jamDone = true; }

    const mine = I.alts.find((a) => a.method === I.cfg.method && a.lam === I.cfg.lam && a.step === I.cfg.step);
    G.lastR = { ...I, rank, verdict, bonus, mult, gained, best, mine };
    showResult(G.lastR);
    G.state = 'result';
    updateHud(); updateConsole();
  }

  // ------------------------------------------------------------------------
  // Sonuç kartı
  // ------------------------------------------------------------------------
  function showResult(R) {
    const ev = R.ev, s = R.sample, T = TYPES[s.type];
    let title;
    if (ev.nan) title = '💥 NaN! Kontrolcü çöktü';
    else if (ev.broken) title = `💥 ${T.name} kırıldı`;
    else if (ev.success) title = `✓ ${T.name} toplandı`;
    else if (R.batteryOut) title = '🔋 Batarya hareket sırasında bitti';
    else title = '✗ Hedefe ulaşılamadı';
    const neg = (v) => (v > 0 ? `<span class="neg">−${Math.round(v)}</span>` : '0');
    const verdictHtml = {
      best: `<div class="verdict best">Optimal seçim! ${R.alts.length} seçenek içinde ${R.rank}. sıradasın. Bonus +${R.bonus}${G.combo > 2 ? ` · seri ×${G.combo - 1}` : ''}</div>`,
      good: `<div class="verdict good">İyi seçim: ${R.alts.length} seçenek içinde ${R.rank}. sıradasın (+${R.bonus}). En iyiye yakındın.</div>`,
      weak: `<div class="verdict weak">Daha iyisi vardı: ${R.alts.length} seçenek içinde ${R.rank}. sıradasın.</div>`,
      trap: '<div class="verdict weak">Bu hedef erişim dışındaydı: hiçbir yöntem ulaşamazdı.</div>',
    }[R.verdict];

    const top = R.alts.slice(0, 4);
    const mine = R.mine;
    const rows = [...top];
    if (mine && !top.includes(mine)) rows.push(mine);
    const altRows = rows.map((a) => `<tr class="${a === mine ? 'me' : ''}"><td>${a === mine ? '▸ ' : ''}${cfgLabel(a)}</td><td>${fmtStep(a.step)}</td>
      <td>${a.ev.nan ? '💥NaN' : a.ev.broken ? '💥' : a.ev.success ? '✓' : '✗'}${a.ev.shock && !a.ev.broken ? '⚡' : ''}</td><td>${a.ev.iters}</td><td>${a.ev.motion.toFixed(1)}</td><td>${Math.round(a.ev.total)}</td></tr>`).join('');

    $('gResult').innerHTML = `
      <h3>${title}</h3>
      <div class="sub">${R.ctx.board === 'h7' ? 'STM32H7 · float64' : 'STM32F4 · float32'} · ${cfgLabel(R.cfg)} · max_step ${fmtStep(R.cfg.step)} · başlangıç σ<sub>min</sub> = ${F.sci(R.sigma0, 2)} · hedef r = ${R.reach.r.toFixed(2)}</div>
      <div class="rc-grid">
        <div><span class="k">iterasyon</span><span class="v">${ev.iters}</span></div>
        <div><span class="k">eklem hareketi</span><span class="v">${ev.motion.toFixed(2)} rad</span></div>
        <div><span class="k">en büyük ham komut</span><span class="v" style="color:${ev.shock ? 'var(--danger)' : 'inherit'}">${F.sci(ev.maxRaw, 3)}</span></div>
        <div><span class="k">kırpılan adım</span><span class="v">${ev.clipped}</span></div>
        <div><span class="k">son hata</span><span class="v">${F.sci(ev.finalErr, 2)}</span></div>
        <div><span class="k">batarya</span><span class="v">−${R.battUse.toFixed(1)}%</span></div>
      </div>
      <table class="score-lines">
        <tr><td>Örnek değeri</td><td>${ev.base ? `<span class="pos">+${ev.base}</span>` : '0'}</td></tr>
        <tr><td>Zaman (${ev.iters} iterasyon × ${COST.iter})</td><td>${neg(ev.cIter)}</td></tr>
        <tr><td>Enerji (${ev.motion.toFixed(2)} rad × ${COST.motion})</td><td>${neg(ev.cMotion)}</td></tr>
        ${ev.cShock ? `<tr><td>Motor şoku (ham komut &gt; ${SHOCK} rad)</td><td>${neg(ev.cShock)}</td></tr>` : ''}
        ${ev.cFail ? `<tr><td>${ev.nan ? 'Kontrolcü çöktü (NaN komutu)' : 'Başarısız deneme'}</td><td>${neg(ev.cFail)}</td></tr>` : ''}
        ${R.mult !== 1 ? '<tr><td>Uzman modu (ipuçları kapalı)</td><td class="pos">×1.2</td></tr>' : ''}
        ${R.bonus ? `<tr><td>Akıllı seçim bonusu</td><td class="pos">+${R.bonus}</td></tr>` : ''}
        <tr class="total"><td>Bu deneme</td><td class="${R.gained >= 0 ? 'pos' : 'neg'}">${R.gained >= 0 ? '+' : '−'}${Math.abs(R.gained)}</td></tr>
      </table>
      ${verdictHtml}
      <table class="alt-table"><tr><th>yöntem</th><th>max_step</th><th>sonuç</th><th>it.</th><th>rad</th><th>puan</th></tr>${altRows}</table>
      <div class="why">${explain(R, mine)}</div>
      <button class="btn accent big" id="gExplain">🧠 Mantıksal açıkla: neden bu sonuç?</button>
      <div class="rc-btns">${R.ctx.jammed || R.ctx.extender ? '' : '<button class="btn" id="gToLab">Laboratuvarda incele</button>'}<button class="btn primary" id="gContinue">Devam</button></div>`;
    $('gResult').hidden = false;
    $('gContinue').onclick = closeResult;
    $('gExplain').onclick = () => openExplain(deepExplain(R));
    if ($('gToLab')) $('gToLab').onclick = () => {
      Lab.loadProblem({ theta0: R.start, target: R.target, damping: R.cfg.lam || 0.1, maxStep: R.cfg.step, method: R.cfg.method, tol: R.ctx.tol,
        hw: R.ctx.board === 'h7' ? { board: 'h7', fmt: 'f64', impl: 'svd', enc: 'ideal' } : { board: 'f4', fmt: 'f32', impl: 'closed', enc: 'ideal' },
        note: `Mars görevinden: ${T.name}, ${cfgLabel(R.cfg)}, max_step ${fmtStep(R.cfg.step)}. Hedef ve başlangıç pozu oyundakiyle aynı.` });
      App.switchTab('lab');
    };
  }

  function explain(R, mine) {
    const ev = R.ev, best = R.best, out = [];
    if (!R.reach.reachable) {
      out.push(`Hedef kol tabanından r = ${R.reach.r.toFixed(2)} uzaklıkta, erişim ise ${R.reach.rMax.toFixed(2)}. <b>Hiçbir yöntem ulaşamazdı.</b> En iyi karar hiç denememekti; kesikli erişim çemberine bak.`);
      out.push(ev.motion > 5 ? `Kol ${ev.iters} iterasyon boyunca boşuna ${ev.motion.toFixed(1)} rad döndü.`: 'Kol en azından sakin kaldı ve az enerji harcadı (büyük λ ve küçük max_step).');
      return out.join(' ');
    }
    if (ev.nan) out.push(`<b>💥 NaN.</b> STM32F4 float32 hesap yapıyor ve PINV'i en ucuz yoldan, Jᵀ(JJᵀ)⁻¹ kapalı formülüyle çözüyor. Kol neredeyse düzken det = ac − b² float32'de tam 0'a yuvarlandı; 0'a bölme NaN üretti ve motorlara "sayı değil" komutu gitti. Aynı kartta DLS bunu yaşamaz (det ≥ λ²σ₁²). Ya DLS seç ya da kartı STM32H7'ye yükselt.`);
    if (R.sigma0 < 0.05) out.push(`Başlangıçta kol <b>neredeyse düzdü</b> (σ<sub>min</sub> = ${F.sci(R.sigma0, 2)}).`);
    else out.push(`Başlangıçta kol bükük ve sağlıklıydı (σ<sub>min</sub> = ${F.sci(R.sigma0, 2)}).`);
    if (ev.shock) out.push(`${cfgLabel(R.cfg)} ham komutu <b>${F.sci(ev.maxRaw, 3)} rad</b>'a çıkardı: zayıf yöndeki küçük hata 1/σ ile büyütüldü. Sonuç motor şoku${ev.broken ? ' ve <b>kırılan kristal</b>' : ''}.`);
    if (!ev.success && !R.batteryOut) out.push(`${ev.iters} iterasyonda tol'a inilemedi${R.cfg.lam >= 0.5 ? ': λ çok büyük, adımlar fazla sönümlendi' : ''}.`);
    if (!Number.isFinite(R.cfg.step) && best && ev.motion > 2.5 * best.ev.motion) out.push(`Adım sınırı olmadığı için kol ${ev.motion.toFixed(1)} rad döndü (en iyi seçenek ${best.ev.motion.toFixed(1)} rad).`);
    if (R.cfg.method === 'dls' && R.cfg.lam >= 0.5 && R.sigma0 >= 0.05 && best && ev.iters > best.ev.iters * 1.8) out.push(`Kol sağlıklıyken λ = ${R.cfg.lam} gereksiz sönümleme yaptı. ${ev.iters} iterasyon sürdü, en iyi seçenek ${best.ev.iters} iterasyonda bitirdi.`);
    if (R.verdict === 'best') out.push('Bu durumda doğru ödünleşimi seçtin. 👏');
    else if (best) out.push(`En iyi seçenek: <b>${cfgLabel(best)}, max_step ${fmtStep(best.step)}</b> → ${Math.round(best.ev.total)} puan (${best.ev.iters} it., ${best.ev.motion.toFixed(1)} rad${best.ev.shock ? ', şoklu' : ''}).`);
    return out.join(' ');
  }


  // ------------------------------------------------------------------------
  // Mantıksal açıklama penceresi
  // ------------------------------------------------------------------------
  function openExplain(html) {
    $('gExplainBody').innerHTML = html;
    $('gExplainModal').hidden = false;
    $('gExplainModal').querySelector('.modal-card').scrollTop = 0;
  }
  function closeExplain() { $('gExplainModal').hidden = true; }

  const pct = (x) => `%${(100 * x).toFixed(x < 0.1 ? 1 : 0)}`;
  const n1 = (x) => (Math.abs(x) >= 100 ? x.toFixed(0) : Math.abs(x) >= 10 ? x.toFixed(1) : x.toFixed(2));

  /** Bir denemenin neden öyle sonuçlandığını ve en iyi seçeneğin neden en iyi olduğunu uzun uzun anlatır. */
  function deepExplain(R) {
    const best = R.best, mine = R.mine, ev = R.ev, S0 = R.ctx.S0, T = TYPES[R.sample.type];
    const tol = R.ctx.tol, unreachable = !R.reach.reachable;
    const near = S0.s2 < 0.05, tight = tol < 1e-5;
    const e0 = IK.norm2(R.target.map((v, i) => v - IK.fk(R.start, R.ctx.lens)[i]));
    const p0 = IK.fk(R.start, R.ctx.lens);
    const e = [R.target[0] - p0[0], R.target[1] - p0[1]];
    const c2 = Math.abs(S0.u2[0] * e[0] + S0.u2[1] * e[1]);
    const totalOf = (a) => Math.round(a.ev.total);
    const label = (a) => `${cfgLabel(a)}, max_step ${fmtStep(a.step)}`;
    const H = [];

    H.push(`<h2>🧠 Mantıksal açıklama</h2>
      <p class="lead">Bu açıklama tahmin değil. Aynı başlangıç pozu ve aynı hedef için <b>${R.alts.length} yöntem/parametre birleşimi gerçekten çözüldü</b> (kontrol kartı: ${R.ctx.board === 'h7' ? 'STM32H7, float64' : 'STM32F4, float32 — her işlem float32\'ye yuvarlandı'}) ve aynı kurallarla puanlandı. Aşağıda kazananın neden kazandığını adım adım görüyorsun.</p>`);

    // 1. Teşhis
    let key;
    if (unreachable) key = `<b>Hedef erişim dışında.</b> r = ${R.reach.r.toFixed(3)}, ama kol ${R.reach.rMin.toFixed(2)} ile ${R.reach.rMax.toFixed(2)} arasına ulaşabiliyor. Sıfır hata matematiksel olarak imkânsız.`;
    else if (near) key = `<b>Kol tekilliğe yakın başlıyor.</b> σ<sub>min</sub> = ${F.sci(S0.s2, 3)} çok küçük: bu problemi belirleyen şey kararlılık.`;
    else if (tight) key = `<b>Çok hassas tolerans isteniyor</b> (tol = 10⁻⁶). Kol sağlıklı, ama son yaklaşmada yakınsama hızı belirleyici.`;
    else key = `<b>Kol sağlıklı ve hedef erişimde.</b> Tekillik tehlikesi yok, yani belirleyici olan hız ve enerji.`;
    H.push(`<h3><span class="num">1</span>Durum teşhisi</h3>
      <table><tr><th>Ölçüm</th><th>Değer</th><th>Ne anlama geliyor?</th></tr>
        <tr><td>Başlangıç açıları θ₀</td><td>[${F.degs(R.start)}]</td><td style="font-family:var(--sans)">Kolun denemeye başladığı poz</td></tr>
        <tr><td>Tekil değerler σ₁ / σ₂</td><td>${F.sci(S0.s1, 3)} / ${F.sci(S0.s2, 3)}</td><td style="font-family:var(--sans)">${near ? 'σ₂ çok küçük: bir yönde neredeyse hareket edemiyor' : 'İki yönde de hareket kabiliyeti var'}</td></tr>
        <tr><td>Koşul sayısı κ</td><td>${S0.cond === Infinity ? '∞' : F.sci(S0.cond, 3)}</td><td style="font-family:var(--sans)">${S0.cond > 100 ? 'Kötü koşullu: küçük hata, büyük açı değişimine dönüşür' : 'İyi koşullu'}</td></tr>
        <tr><td>Hedef uzaklığı r</td><td>${R.reach.r.toFixed(3)} (erişim ${R.reach.rMin.toFixed(2)}–${R.reach.rMax.toFixed(2)})</td><td style="font-family:var(--sans)">${unreachable ? 'Erişim dışında' : R.reach.ratio > 0.92 ? 'Sınıra yakın: kol sonunda neredeyse düzleşecek' : 'Rahat erişimde'}</td></tr>
        <tr><td>Başlangıç hatası ‖e₀‖</td><td>${F.sci(e0, 3)}</td><td style="font-family:var(--sans)">Kapatılması gereken mesafe</td></tr>
        <tr><td>Örnek</td><td>${T.name}</td><td style="font-family:var(--sans)">${T.fragile ? 'Kırılgan: ham komut &gt; 10 rad ise kırılır' : T.tol ? 'Hassas: tol = 10⁻⁶' : 'Dayanıklı'}</td></tr>
        ${R.ctx.jammed ? '<tr><td>Arıza</td><td>3. eklem kilitli</td><td style="font-family:var(--sans)">Kol 2 eklemli gibi çalışıyor</td></tr>' : ''}
        ${R.ctx.extender ? '<tr><td>Donanım</td><td>Uzatma modülü</td><td style="font-family:var(--sans)">L₃ = 1.1, erişim 2.9</td></tr>' : ''}
      </table>
      <div class="callout">${key}</div>`);

    // 2. Kazanan ve puan hesabı
    const b = best.ev;
    H.push(`<h3><span class="num">2</span>Kazanan seçenek: ${label(best)}</h3>
      <div class="eq">Puan = örnek değeri − iterasyon × ${COST.iter} − hareket × ${COST.motion} − şok − başarısızlık<br>
      ${b.base} − ${b.iters} − ${n1(b.motion)} × ${COST.motion}${b.cShock ? ` − ${COST.shock}` : ''}${b.cFail ? ` − ${COST.fail}` : ''} = <b>${totalOf(best)}</b></div>
      <p>${b.success ? `<b>${b.iters} iterasyonda</b> hedefe ${F.sci(b.finalErr, 2)} hata ile ulaştı. Eklemleri toplam <b>${n1(b.motion)} rad</b> döndürdü, en büyük ham komutu <b>${F.sci(b.maxRaw, 3)} rad</b> oldu${b.shock ? ' (şok eşiğinin üstünde)' : ' (şok eşiğinin altında)'}.`
        : `Bu seçenek de başarısız oldu, ama en az enerjiyi harcadığı için en az puan kaybettiren seçenek buydu: ${n1(b.motion)} rad hareket.`}</p>`);

    // 3. Matematik: kazanç ve yakınsama hızı
    // Uyarlanır yöntemlerin ilk iterasyonda seçeceği λ₀ (IK.ADAPTIVE varsayılanlarıyla)
    const AD = IK.ADAPTIVE;
    const lam0 = (m) => (m === 'sv' ? (S0.s2 >= AD.eps ? 0 : AD.lamMax * Math.sqrt(1 - (S0.s2 / AD.eps) ** 2)) : Math.sqrt(0.5 * e0 * e0 + AD.b));
    const lamRows = SOLVERS().map((c0) => {
      const c = { m: c0.method, lam: c0.method === 'sv' || c0.method === 'lm' ? lam0(c0.method) : c0.lam, adaptive: c0.method === 'sv' || c0.method === 'lm' };
      const undamped = c.m === 'pinv' || (c.adaptive && c.lam === 0);
      const g = (sv) => (undamped ? (sv > 1e-15 * S0.s1 ? 1 / sv : 0) : sv / (sv * sv + c.lam * c.lam));
      const frac = (sv) => (undamped ? (sv > 1e-15 * S0.s1 ? 1 : 0) : (sv * sv) / (sv * sv + c.lam * c.lam));
      const alt = R.alts.find((a) => a.method === c.m && a.lam === c0.lam && a.step === best.step);
      return { c, g1: g(S0.s1), g2: g(S0.s2), f1: frac(S0.s1), f2: frac(S0.s2), alt };
    });
    const rowName = (c) => (c.m === 'pinv' ? 'Pseudoinverse' : c.m === 'dls' ? 'DLS λ=' + c.lam : `${c.m === 'sv' ? 'Uyarlanır' : 'LM'} <span style="color:var(--muted)">(λ₀ = ${F.short(c.lam)})</span>`);
    const maxAbs = Math.max(...lamRows.map((r) => Math.abs(r.alt.ev.total)), 1);
    let theory;
    if (unreachable) {
      theory = `<p>Hedef erişilemez olduğunda çözücüler hatayı sıfırlayamaz ve 150 iterasyon boyunca "olabildiğince yaklaşmaya" çalışır. Kol hedefe doğru gerildikçe <b>düzleşir, yani tekilleşir</b>. σ₂ küçüldükçe pseudoinverse'in 1/σ₂ kazancı büyür ve kol hedef doğrultusunda ileri geri salınır. Her salınım enerji harcar.</p>
        <p>DLS'de ise kazanç en fazla <b>1/(2λ)</b> olabilir. Büyük λ (0.5–1) kolun tekillikte "sakin" durmasını sağlar. Bu yüzden başarısız denemeler arasında en az zararlı olanlar büyük λ'lı DLS'ler oldu.</p>`;
    } else if (near) {
      theory = `<p>Hata vektörü, J'nin iki tekil yönüne ayrışır. Zayıf yöndeki bileşen u₂ᵀe = ${F.sci(c2, 3)} ve bu yönün kazancı yönteme göre değişir:</p>
        <div class="eq">pinv: Δθ₂ = (u₂ᵀe) / σ₂ = ${F.sci(c2, 3)} / ${F.sci(S0.s2, 3)} ≈ <b>${S0.s2 > 1e-15 * S0.s1 ? F.sci(c2 / S0.s2, 3) : '0 (yön atlanır)'} rad</b><br>
        DLS: Δθ₂ = σ₂/(σ₂² + λ²) · (u₂ᵀe) ≤ (u₂ᵀe) / (2λ)</div>
        <p>Pseudoinverse, kolun zaten hareket edemediği yönde hatayı kapatmak için <b>dev bir açı değişimi</b> ister. max_step bu komutu kırpsa bile komutun kendisi motor şokunun sebebidir (${SHOCK} rad eşiği). DLS'nin sönümlemesi kazancı sınırlar: λ büyüdükçe zayıf yöndeki komut küçülür.</p>`;
    } else {
      theory = `<p>Kol sağlıklıyken iki yöntem de doğru yöne gider. Fark, <b>her adımda hatanın ne kadarını düzelttikleri</b>dir. Doğrusal modelde DLS, i. yöndeki hatanın yalnızca σᵢ²/(σᵢ² + λ²) kadarını düzeltir. Pseudoinverse (Newton tipi) ise tamamını düzeltir:</p>
        <div class="eq">çözüme yakın: ‖e<sub>k+1</sub>‖ ≈ ρ · ‖e<sub>k</sub>‖, &nbsp; ρ = λ² / (σ<sub>min</sub>² + λ²)</div>
        <p>Yani DLS çözüme yakınken <b>doğrusal</b> hızla, Newton tipi yöntem ise <b>karesel</b> hızla yakınsar. λ büyüdükçe ρ büyür ve iterasyon sayısı artar.${tight ? ` Hassas örnekte bu fark büyür: hatayı 10⁻⁶'ya indirmek için yaklaşık log(10⁻⁶/‖e‖)/log ρ adım gerekir. ρ 1'e yaklaştıkça bu sayı patlar.` : ''}${best.method === 'pinv' || best.method === 'dls' ? ' Burada tekillik riski olmadığı için sönümlemenin getirdiği güvenliğe ihtiyaç yok; o yüzden küçük λ ya da pinv kazanır.' : ' Burada tekillik riski yok; ama sabit λ\'nın aksine λ\'yı değiştiren bir yöntem hem enerjiden hem hızdan ödün vermeyebilir (aşağıya bak).'}</p>`;
    }
    if (best.method === 'sv') theory += `<p><b>Kazanan uyarlanır sönümleme.</b> Bu yöntem λ'yı her iterasyonda kendisi seçer: σ<sub>min</sub> ≥ ε = ${AD.eps} iken λ = 0 (saf pseudoinverse, en hızlı), σ<sub>min</sub> &lt; ε olunca λ² = λ<sub>max</sub>²(1 − (σ<sub>min</sub>/ε)²) ile sönümleme yumuşakça devreye girer. Böylece tek bir sabit λ'nın ikilemi (tekillikte yetersiz / sağlıklı pozda yavaş) ortadan kalkar.</p>`;
    if (best.method === 'lm') theory += `<p><b>Kazanan Levenberg–Marquardt.</b> λ² = ½‖e‖² + b: hata büyükken (λ₀ = ${F.short(lam0('lm'))}) adımlar temkinli ve kısa, hedefe yaklaştıkça λ² → b = ${AD.b} olur ve yöntem λ = √b olan bir DLS gibi, çok küçük bir oranla doğrusal yakınsar. Kol hiçbir zaman büyük ham komut üretmez, son yaklaşmada da belirgin hız kaybetmez.</p>`;
    H.push(`<h3><span class="num">3</span>Neden bu yöntem? Matematik</h3>${theory}
      <table><tr><th>Yöntem</th><th>σ₂ yönü kazancı</th><th>adım başına düzeltme (σ₁ / σ₂)</th><th>it.</th><th>maks. ham</th><th>puan</th><th style="width:22%"></th></tr>
      ${lamRows.map((r) => `<tr class="${r.alt === best ? 'best' : r.alt === mine ? 'me' : ''}"><td>${rowName(r.c)}</td>
        <td>${r.g2 ? F.sci(r.g2, 3) : '0'}</td><td>${pct(r.f1)} / ${pct(r.f2)}</td><td>${r.alt.ev.success ? r.alt.ev.iters : '✗ ' + r.alt.ev.iters}</td>
        <td style="color:${r.alt.ev.shock ? 'var(--danger)' : 'inherit'}">${F.sci(r.alt.ev.maxRaw, 3)}</td><td>${totalOf(r.alt)}</td>
        <td><div class="bar ${r.alt.ev.total < 0 ? 'neg' : ''}" style="width:${Math.max(2, (100 * Math.abs(r.alt.ev.total)) / maxAbs)}%"></div></td></tr>`).join('')}
      </table><p style="font-size:13px;color:var(--muted)">Tablo kazananın max_step değeriyle (${fmtStep(best.step)}) çözülmüş ${lamRows.length} yöntemi gösterir. Uyarlanır ve LM'de λ her iterasyonda değişir; tablodaki kazançlar ilk iterasyonun λ₀ değeriyle hesaplandı. Yeşil satır kazanan${mine && mine !== best ? ', mavi satır senin seçimin' : ''}.</p>`);

    // 4. max_step
    const stepRows = STEPS.map((st) => R.alts.find((a) => a.method === best.method && a.lam === best.lam && a.step === st));
    const fastest = stepRows.reduce((a, x) => (x.ev.success && (!a || x.ev.iters < a.ev.iters) ? x : a), null);
    const leanest = stepRows.reduce((a, x) => (!a || x.ev.motion < a.ev.motion ? x : a), null);
    H.push(`<h3><span class="num">4</span>Adım sınırı (max_step) seçimi</h3>
      <p>max_step, bir iterasyonda eklemlerin toplam ne kadar dönebileceğini sınırlar. Küçük sınır güvenli ama yavaştır: daha çok iterasyon, zaman cezası. Büyük ya da sınırsız adım hızlıdır, ama ham komut olduğu gibi uygulandığından kol hedefi aşabilir ve gereksiz yere çok döner: enerji cezası. Kazanan yöntem (${cfgLabel(best)}) için beş seçenek:</p>
      <table><tr><th>max_step</th><th>iterasyon</th><th>toplam hareket (rad)</th><th>kırpılan adım</th><th>puan</th></tr>
      ${stepRows.map((a) => `<tr class="${a === best ? 'best' : a === mine ? 'me' : ''}"><td>${fmtStep(a.step)}</td><td>${a.ev.success ? a.ev.iters : '✗ ' + a.ev.iters}</td><td>${n1(a.ev.motion)}</td><td>${a.ev.clipped}</td><td>${totalOf(a)}</td></tr>`).join('')}
      </table>
      <p>${fastest ? `En az iterasyon <b>max_step ${fmtStep(fastest.step)}</b> ile (${fastest.ev.iters}), en az hareket <b>max_step ${fmtStep(leanest.step)}</b> ile (${n1(leanest.ev.motion)} rad). ` : ''}Puan, zaman (1/iterasyon) ile enerjinin (4/rad) dengesidir: kazanan <b>${fmtStep(best.step)}</b> bu dengeyi en iyi kurdu.</p>`);

    // 5. Senin seçiminle farkı
    if (mine) {
      if (mine === best || Math.abs(mine.ev.total - best.ev.total) <= 2) {
        H.push(`<h3><span class="num">5</span>Senin seçimin</h3><div class="callout good">Seçimin (${label(mine)}) en iyi seçenekle aynı puanı aldı. Bu durumun ödünleşimini doğru okudun. 👏</div>`);
      } else {
        const m = mine.ev;
        const parts = [
          ['Örnek değeri', m.base - b.base], ['Zaman (iterasyon)', -(m.cIter - b.cIter)], ['Enerji (hareket × 4)', -(m.cMotion - b.cMotion)],
          ['Motor şoku', -(m.cShock - b.cShock)], ['Başarısızlık', -(m.cFail - b.cFail)],
        ].filter(([, v]) => Math.abs(v) > 0.5);
        const worst = parts.reduce((a, x) => (x[1] < a[1] ? x : a), ['', 0]);
        H.push(`<h3><span class="num">5</span>Senin seçimin ile farkı</h3>
          <p>Senin seçimin <b>${label(mine)}</b> → ${totalOf(mine)} puan, ${R.alts.length} seçenek içinde ${R.rank}. sıra. Kazananla arandaki <b>${Math.round(b.total - m.total)} puan</b> fark şuradan geliyor:</p>
          <table><tr><th>Kalem</th><th>sana göre fark</th></tr>${parts.map(([k, v]) => `<tr><td>${k}</td><td style="color:${v < 0 ? 'var(--danger)' : 'var(--ok)'}">${v > 0 ? '+' : ''}${Math.round(v)}</td></tr>`).join('')}</table>
          <div class="callout bad">Farkın en büyük kaynağı: <b>${worst[0] || '—'}</b>.
          ${m.shock && !b.shock ? ` Senin seçimin ham komutu ${F.sci(m.maxRaw, 3)} rad'a çıkardı (eşik ${SHOCK}).` : ''}
          ${m.iters > 1.5 * b.iters ? ` Senin seçimin ${m.iters} iterasyon sürdü, kazanan ${b.iters}.` : ''}
          ${m.motion > 1.5 * b.motion ? ` Senin seçimin ${n1(m.motion)} rad döndü, kazanan ${n1(b.motion)}.` : ''}</div>`);
      }
    }

    // 6. Kural
    let rule;
    if (unreachable) rule = 'Uzanmadan önce erişimi kontrol et: r, kolun erişim aralığının dışındaysa hiçbir yöntem işe yaramaz. Ya yaklaş, ya 🧪 dijital ikizle önceden dene, ya da 🦾 uzatma modülünü al. Mecbur kalırsan büyük λ ile kolun sakin kalmasını sağla.';
    else if (near) rule = 'Kol düzse (σ_min küçük) sönümleme şart: DLS λ ≈ 0.5 ya da LM ham komutu sınırlar. Alternatif: önce kolu katla, sonra hızlı bir yöntem kullan.';
    else if (tight) rule = 'Hassas hedefte büyük λ son yaklaşmayı yavaşlatır (ρ = λ²/(σ²+λ²)). Kol sağlıklıysa pinv ya da küçük λ seç.';
    else rule = 'Kol sağlıklıysa sönümlemeye gerek yok: pinv ya da küçük λ en hızlısıdır. max_step\'i, hem iterasyonu hem gereksiz dönüşü düşük tutacak orta bir değerde seç.';
    if (best.method === 'lm') rule += ' Bu denemede LM kazandı: hata büyükken büyük λ kolu kısa ve verimli adımlara zorladı (az enerji), hata küçülünce λ → √b ile hızlandı (az iterasyon).';
    if (best.method === 'sv') rule += ' Bu denemede uyarlanır sönümleme kazandı: sağlıklı bölgede pinv kadar hızlı, tekilliğe yaklaşınca DLS kadar güvenli.';
    H.push(`<h3><span class="num">6</span>Akılda kalacak kural</h3><div class="callout good">${rule}</div>`);
    return H.join('');
  }

  /** Eklem kilitlenmesi olayının açıklaması. */
  function jamExplain() {
    const Ls = lens(), phi = G.theta[2];
    const Le = Math.sqrt(Ls[1] ** 2 + Ls[2] ** 2 + 2 * Ls[1] * Ls[2] * Math.cos(phi));
    const beta = Math.atan2(Ls[2] * Math.sin(phi), Ls[1] + Ls[2] * Math.cos(phi));
    const S = IK.svd(jac(G.theta));
    return `<h2>⚠️ 3. eklem kilitlendi!</h2>
      <p class="lead">Toz, bileğin motoruna girdi: θ₃ artık <b>${IK.deg(phi).toFixed(1)}°</b>'de sabit. Çözücüler bundan sonra yalnızca θ₁ ve θ₂'yi kullanabilir.</p>
      <h3><span class="num">1</span>Matematikte ne değişti?</h3>
      <p>Kilitli eklemin Jacobian sütunu sıfırlanır: J = [ j₁ j₂ 0 ]. Kolun serbestlik derecesi 3'ten 2'ye iner. Son iki parça artık rijit tek bir parça gibidir:</p>
      <div class="eq">Lₑ = √(L₂² + L₃² + 2L₂L₃ cos θ₃) = <b>${Le.toFixed(3)}</b>, &nbsp; β = ${IK.deg(beta).toFixed(1)}°</div>
      <p>Bu, proje rehberindeki <b>2 eklemli kola</b> dönüşmek demektir. 2R kolun Jacobian determinantı:</p>
      <div class="eq">det J = L₁ · Lₑ · sin(θ₂ + β)</div>
      <p>θ₂ + β = 0° veya 180° olduğunda (yani ilk parça ile rijit parça aynı doğrultudayken) det J = 0 olur ve kol <b>tekilleşir</b>. Artık "fazladan" bir eklem tekilliği telafi edemez. Bu yüzden düz pozlar çok daha sık ve tehlikeli.</p>
      <h3><span class="num">2</span>Çalışma alanı değişti</h3>
      <p>Kol artık bir halka içine ulaşabilir: <b>${Math.abs(Ls[0] - Le).toFixed(2)} ≤ r ≤ ${(Ls[0] + Le).toFixed(2)}</b>. İç çemberin içindeki ve dış çemberin dışındaki hedefler erişilemez. Şu an σ<sub>min</sub> = ${F.sci(S.s2, 3)}.</p>
      <h3><span class="num">3</span>Ne yapabilirsin?</h3>
      <ul><li><b>🔧 Tamir et</b> (−${REPAIR_BATT}% batarya): kol yeniden 3 eklemli olur.</li>
        <li><b>Kilitle devam et</b>: DLS'nin sönümlemesi şimdi daha da önemli, çünkü tekilliği aşmanın tek yolu sönümleme.</li>
        <li>Danışman ve dijital ikiz, kilitli kolu hesaba katar: önizleme 2 eklemli çözücüyle yapılır.</li></ul>`;
  }

  function closeResult() {
    $('gResult').hidden = true;
    G.state = 'idle';
    if (G.pendingJam) {
      G.pendingJam = false; G.jammed = true; G.shake = 0.5;
      toast('⚠️ 3. eklem kilitlendi!', 2200);
      openExplain(jamExplain());
      updateHud();
    }
    checkEnd();
    updateConsole();
  }

  function checkEnd() {
    if (G.over) return;
    const remaining = G.samples.filter((s) => s.status === 'present' && !s.trap).length;
    if (G.battery <= 0 || remaining === 0) endMission(G.battery <= 0 ? 'battery' : 'done');
  }

  function endMission(reason) {
    G.over = true; G.state = 'over';
    const collected = G.samples.filter((s) => s.status === 'collected').length;
    const reachableTotal = G.samples.filter((s) => !s.trap || s.status === 'collected').length;
    const battBonus = Math.round(G.battery * 2);
    const allBonus = collected === reachableTotal ? 150 : 0;
    const final = Math.round(G.score + battBonus + allBonus);
    const recs = loadRecords();
    const prevBest = recs.length ? recs[0].score : -Infinity;
    recs.push({ score: final, seed: G.seed, mode: G.mode, collected, total: reachableTotal, optimal: G.optimalCount, attempts: G.attempts, date: new Date().toLocaleDateString('tr-TR') });
    recs.sort((a, b) => b.score - a.score);
    saveRecords(recs.slice(0, 8));
    const trap = G.samples.find((s) => s.trap);
    $('gResult').innerHTML = `
      <h3>${reason === 'battery' ? '🔋 Batarya bitti, görev sona erdi' : '🏁 Görev tamamlandı'}</h3>
      <div class="sub">Görev #${G.seed} · ${G.attempts} deneme · ${G.optimalCount} optimal seçim</div>
      <table class="score-lines">
        <tr><td>Görev puanı</td><td>${Math.round(G.score)}</td></tr>
        <tr><td>Kalan batarya (${G.battery.toFixed(0)}% × 2)</td><td class="pos">+${battBonus}</td></tr>
        ${allBonus ? '<tr><td>Tüm erişilebilir örnekler toplandı</td><td class="pos">+150</td></tr>' : ''}
        <tr class="total"><td>Toplam</td><td>${final}</td></tr>
      </table>
      ${final > prevBest ? '<div class="verdict best">🏆 Yeni rekor!</div>' : `<div class="verdict good">Rekor: ${prevBest}</div>`}
      <div class="why">Toplanan: <b>${collected} / ${reachableTotal}</b> erişilebilir örnek.
        ${trap && trap.status === 'collected' ? '🏅 <b>Zirvedeki tuzak kristali bile topladın!</b> Uzatma modülü erişimi 2.9\'a çıkardı.' : trap ? `Zirvedeki kristal kol tabanından en az ${(trap.y - BASE_H).toFixed(2)} birim yukarıdaydı (standart erişim 2.4): <b>tuzaktı</b>. Yalnızca uzatma modülüyle ulaşılabilirdi.` : ''}
        <br><br><b>Öğrenilenler:</b> Kol bükükken hızlı yöntemler (pinv, küçük λ) en iyisidir. Kol düzken DLS'nin sönümlemesi motor şokunu önler. Erişilemeyen hedefe uzanmak yalnızca enerji yakar.</div>
      <div class="rc-btns"><button class="btn" id="gReplay">Aynı görevi tekrar oyna</button><button class="btn primary" id="gNext">Yeni görev</button></div>`;
    $('gResult').hidden = false;
    $('gReplay').onclick = () => newMission(G.seed, G.mode);
    $('gNext').onclick = () => newMission();
    renderRecords(); updateHud(); updateConsole();
  }


  /** Mevcut ayarların anahtarı: değişirse önizleme geçersiz olur. */
  function previewKey() {
    return [G.selected, G.rover.x.toFixed(4), G.method, G.lam, G.step, G.theta.map((v) => v.toFixed(6)).join(','), G.jammed, G.extender].join('|');
  }
  /** Dijital ikiz: seçili ayarlarla kolu SANAL olarak çalıştırır (gerçek hareket yok). */
  function twin() {
    if (G.over || G.state !== 'idle') return;
    if (G.selected < 0) { toast('Önce bir örnek seç'); return; }
    const s = G.samples[G.selected];
    const cfg = { method: G.method, lam: G.method === 'dls' ? G.lam : null, step: G.step };
    const r = solveG(cfg.method, G.theta.slice(), targetRel(s), { maxStep: cfg.step, damping: cfg.lam ?? undefined, tol: TYPES[s.type].tol, locked: lockOpt() });
    G.battery = Math.max(0, G.battery - TWIN_BATT);
    G.preview = { key: previewKey(), r, ev: evaluate(r, s), cfg, born: performance.now() };
    toast('🧪 Dijital ikiz: kesikli hayaletler kolun izleyeceği yolu gösteriyor', 2400);
    updateHud(); updateAdvisor(); checkEnd();
  }
  const previewValid = () => G.preview && G.preview.key === previewKey();

  function buyBoard() {
    if (G.board === 'h7' || G.over || G.state !== 'idle') return;
    if (G.score < BOARD_COST) { toast(`STM32H7 kartı için ${BOARD_COST} puan gerekli`); return; }
    G.score -= BOARD_COST; G.board = 'h7'; G.preview = null;
    toast('🧠 Kontrol kartı yükseltildi: STM32H7 · float64 FPU', 2400);
    updateHud(); updateConsole();
  }
  function buyExtender() {
    if (G.extender || G.over || G.state !== 'idle') return;
    if (G.score < EXT_COST) { toast(`Uzatma modülü için ${EXT_COST} puan gerekli`); return; }
    G.score -= EXT_COST; G.extender = true;
    toast('🦾 Uzatma modülü takıldı: erişim 2.4 → 2.9', 2400);
    updateHud(); updateConsole();
  }
  function repair() {
    if (!G.jammed || G.over || G.state !== 'idle') return;
    G.battery = Math.max(0, G.battery - REPAIR_BATT); G.jammed = false;
    toast('🔧 3. eklem onarıldı', 2000);
    updateHud(); updateConsole(); checkEnd();
  }

  function stow() {
    if (G.state !== 'idle' || G.over) return;
    const from = G.theta.slice();
    const delta = STOW.map((v, i) => (G.jammed && i === 2 ? 0 : wrap(v - from[i])));
    const dist = Math.hypot(...delta);
    if (dist < 0.05) { toast('Kol zaten katlı'); return; }
    const battUse = dist * BATT.motion;
    const cost = Math.round(dist * COST.motion);
    G.anim = { phase: 'stow', from, delta, t: 0, dur: 0.9, dist, battUse, cost };
    G.state = 'anim';
    updateConsole();
  }

  // ------------------------------------------------------------------------
  // Arayüz güncellemeleri
  // ------------------------------------------------------------------------
  function updateHud() {
    $('gScore').textContent = Math.round(G.score);
    const recs = loadRecords();
    $('gBest').textContent = recs.length ? recs[0].score : 0;
    $('gCombo').textContent = '×' + G.combo;
    $('gBatt').textContent = G.battery.toFixed(0) + '%';
    $('gBattFill').style.width = clamp(G.battery, 0, 100) + '%';
    $('gBattFill').classList.toggle('low', G.battery < 25);
    const col = G.samples.filter((s) => s.status === 'collected').length;
    $('gSamples').textContent = `${col} / ${G.samples.length}`;
    $('gSeed').textContent = '#' + G.seed;
    $('gStatus').innerHTML = [G.mode === 'hard' ? '<span class="status-tag hard">ZOR MOD</span>' : '',
      G.jammed ? '<span class="status-tag jam">⚠ 3. eklem kilitli</span>' : '',
      G.extender ? '<span class="status-tag ext">🦾 uzatma modülü</span>' : '',
      `<span class="status-tag board ${G.board}" data-tip="${G.board === 'h7' ? 'STM32H7: float64 FPU, projedeki hesapla birebir aynı' : 'STM32F4: float32 FPU. Her işlem ~7 basamakla yuvarlanır; PINV gömülü kapalı formla hesaplanır, kol düzken NaN riski var.'}">🧠 ${G.board === 'h7' ? 'STM32H7 · float64' : 'STM32F4 · float32'}</span>`].join('');
    document.querySelectorAll('#gMode button').forEach((b) => b.classList.toggle('active', b.dataset.mode === G.nextMode));
  }

  function updateConsole() {
    document.querySelectorAll('#gMethod button').forEach((b) => b.classList.toggle('active', b.dataset.m === G.method));
    $('gLamRow').classList.toggle('disabled', G.method !== 'dls');
    $('gLamRow').querySelectorAll('.chip').forEach((c) => c.classList.toggle('active', +c.dataset.v === G.lam));
    $('gStepRow').querySelectorAll('.chip').forEach((c) => c.classList.toggle('active', (c.dataset.v === 'inf' ? Infinity : +c.dataset.v) === G.step));
    $('gGo').disabled = !(G.state === 'idle' && G.selected >= 0 && !G.over);
    $('gStow').disabled = G.state !== 'idle' || G.over;
    $('gTwin').disabled = G.state !== 'idle' || G.over || G.selected < 0;
    $('gExtend').disabled = G.extender || G.over || G.state !== 'idle';
    $('gExtend').classList.toggle('owned', G.extender);
    $('gExtend').innerHTML = G.extender ? '🦾 Uzatma modülü <span class="cost">takılı ✓</span>' : `🦾 Uzatma modülü <span class="cost">${EXT_COST} puan</span>`;
    $('gBoard').disabled = G.board === 'h7' || G.over || G.state !== 'idle';
    $('gBoard').classList.toggle('owned', G.board === 'h7');
    $('gBoard').innerHTML = G.board === 'h7' ? '🧠 STM32H7 · float64 <span class="cost">takılı ✓</span>' : `🧠 STM32F4 → STM32H7 <span class="cost">${BOARD_COST} puan</span>`;
    $('gRepair').hidden = !G.jammed;
    $('gRepair').disabled = G.state !== 'idle' || G.over;
    $('gGo').textContent = G.selected >= 0 ? `Kolu uzat → ${TYPES[G.samples[G.selected].type].name}` : 'Önce bir örnek seç';

    const box = $('gTargetInfo');
    if (G.selected < 0) { box.innerHTML = 'Bir taşa tıkla. Rover\'ı ◀ ▶ (veya A / D) ile sürebilirsin.'; }
    else {
      const s = G.samples[G.selected], T = TYPES[s.type];
      const ri = reachOf(targetRel(s));
      box.innerHTML = `<div class="nm">${T.name} · ${T.value} puan${T.fragile ? ' · <span style="color:var(--warn)">kırılgan</span>' : ''}</div>
        uzaklık r = <b>${ri.r.toFixed(2)}</b> / ${ri.rMax.toFixed(2)} (%${(ri.ratio * 100).toFixed(0)})${T.tol ? ' · tol = 10⁻⁶' : ''}<br>
        <span style="color:${!ri.reachable ? 'var(--danger)' : ri.ratio > 0.92 ? 'var(--warn)' : 'var(--ok)'}">${!ri.reachable ? 'Erişim dışında' : ri.ratio > 0.92 ? 'Erişim sınırına yakın' : 'Erişilebilir'}</span>`;
    }
    updateAdvisor();
  }

  function updateAdvisor() {
    const body = $('gAdvisorBody');
    const S = IK.svd(jac(G.theta));
    const lines = [];
    const armState = S.s2 < 0.05 ? ['⚠️', `Kol <b>neredeyse düz</b> (σ<sub>min</sub> = ${F.sci(S.s2, 2)}).`] : ['🦾', `Kol bükük ve sağlıklı (σ<sub>min</sub> = ${F.sci(S.s2, 2)}).`];
    lines.push(armState);
    if (G.selected >= 0) {
      const s = G.samples[G.selected];
      const ri = reachOf(targetRel(s));
      if (G.hints) {
        if (G.jammed) lines.push(['🔩', `3. eklem kilitli: kol 2 eklemli gibi (Lₑ = ${ri.Le.toFixed(2)}). det J = L₁·Lₑ·sin(θ₂ + açı) sıfıra yaklaşırsa tekil. Erişim ${ri.rMin.toFixed(2)} – ${ri.rMax.toFixed(2)} arası.`]);
        if (TYPES[s.type].tol) lines.push(['🎯', 'Hassas örnek (tol = 10⁻⁶): büyük λ son yaklaşmada her adımda hatanın ancak küçük bir kısmını düzeltir, iterasyon sayısı patlar.']);
        if (!ri.reachable) lines.push(['⛔', `Hedef erişim dışında (r = ${ri.r.toFixed(2)}, erişim ${ri.rMin.toFixed(2)}–${ri.rMax.toFixed(2)}). Hiçbir yöntem ulaşamaz. Yaklaşmayı dene; olmuyorsa bu taşı bırak.`]);
        else if (ri.ratio > 0.92) lines.push(['📏', 'Hedef sınıra çok yakın: kol neredeyse düzleşerek ulaşacak ve bir sonraki deneme düz koldan başlayacak.']);
        if (S.s2 < 0.05) lines.push(['💡', 'Düz koldan pseudoinverse ve küçük λ dev ham komutlar üretir (motor şoku). DLS λ ≥ 0.5 seç ya da önce kolu katla.']);
        if (S.s2 < 0.01 && G.board === 'f4') lines.push(['💥', `Kart <b>STM32F4 (float32)</b> ve kol neredeyse düz: gömülü PINV'deki det = ac − b² 0'a yuvarlanıp <b>NaN</b> üretebilir (−${COST.nan} puan). DLS bu kartta güvenli.`]);
        else lines.push(['💡', 'Kol sağlıklıyken pseudoinverse veya küçük λ hızlıdır. Büyük λ (0.5–1) gereksiz yere yavaşlatır.']);
        lines.push(['🧭', 'λ seçemiyor musun? <b>Uyarlanır</b> λ\'yı kolun tekilliğine göre, <b>LM</b> ise hataya göre her iterasyonda kendisi seçer.']);
        if (TYPES[s.type].fragile) lines.push(['💎', `Kırılgan örnek: ham komut ${SHOCK} rad'ı aşarsa kırılır.`]);
        lines.push(['⚙️', 'max_step büyüdükçe iterasyon azalır, ama sınırsız adım kolu gereksiz yere çok döndürebilir.']);
      } else {
        lines.push(['🎓', 'Uzman modu: ipuçları kapalı, olumlu puanlar ×1.2.']);
      }
    } else if (!G.hints) lines.push(['🎓', 'Uzman modu: ipuçları kapalı, olumlu puanlar ×1.2.']);
    if (previewValid()) {
      const ev = G.preview.ev;
      lines.unshift(['🧪', `<b>Dijital ikiz tahmini</b> (${cfgLabel(G.preview.cfg)}, max_step ${fmtStep(G.preview.cfg.step)}): ${ev.success ? `✓ ${ev.iters} iterasyon` : '✗ ulaşamaz'} · ${ev.motion.toFixed(1)} rad hareket · en büyük ham komut ${F.sci(ev.maxRaw, 3)}${ev.shock ? ' <span style="color:var(--danger)">⚡ şok!</span>' : ''} · puan ≈ ${Math.round(ev.total)}`]);
    } else if (G.selected >= 0 && G.preview) lines.unshift(['🧪', '<span class="muted">Ayarlar değişti: dijital ikiz önizlemesi geçersiz.</span>']);
    body.innerHTML = lines.map(([ic, t]) => `<div class="adv-line"><span class="ic">${ic}</span><span>${t}</span></div>`).join('');
  }

  function loadRecords() { try { return JSON.parse(localStorage.getItem(RECORD_KEY)) || []; } catch (_) { return []; } }
  function saveRecords(r) { try { localStorage.setItem(RECORD_KEY, JSON.stringify(r)); } catch (_) { /* yoksay */ } }
  function renderRecords() {
    const recs = loadRecords();
    $('gRecords').innerHTML = recs.length
      ? `<table class="rec-table"><tr><th>#</th><th>puan</th><th>mod</th><th>görev</th><th>örnek</th><th>optimal seçim</th><th>tarih</th></tr>
        ${recs.map((r, i) => `<tr><td>${i + 1}</td><td>${r.score}</td><td>${r.mode === 'hard' ? 'Zor' : 'Normal'}</td><td>#${r.seed}</td><td>${r.collected}/${r.total}</td><td>${r.optimal}/${r.attempts}</td><td>${r.date}</td></tr>`).join('')}</table>`
      : '<span class="muted">Henüz tamamlanmış görev yok. İlk rekoru sen kır!</span>';
  }

  let toastTimer = 0;
  function toast(msg, ms = 1800) {
    const t = $('gToast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), ms);
  }

  // ------------------------------------------------------------------------
  // Güncelleme döngüsü
  // ------------------------------------------------------------------------
  function update(dt) {
    // Sürüş
    const dir = (G.keys.right ? 1 : 0) - (G.keys.left ? 1 : 0);
    const canDrive = (G.state === 'idle') && !G.over;
    const vTarget = canDrive ? dir * 2.6 : 0;
    G.rover.vx += (vTarget - G.rover.vx) * Math.min(1, dt * 8);
    if (Math.abs(G.rover.vx) > 0.01) {
      const nx = clamp(G.rover.x + G.rover.vx * dt, 1.4, WORLD_W - 1.4);
      const dx = Math.abs(nx - G.rover.x);
      G.rover.wheel += (nx - G.rover.x) / 0.17;
      G.rover.x = nx;
      G.battery = Math.max(0, G.battery - dx * BATT.drive);
      if (dx > 0.001 && Math.random() < 0.6) spawnDust();
      if (dx > 0) { updateHud(); updateConsole(); }
      if (G.battery <= 0 && !G.over) { G.rover.vx = 0; endMission('battery'); }
    }
    G.cam += (clamp(G.rover.x, W / (2 * S), WORLD_W - W / (2 * S)) - G.cam) * Math.min(1, dt * 5);

    // Animasyonlar
    const A = G.anim;
    if (A && A.phase === 'reach') {
      A.t = Math.min(A.n, A.t + dt * A.rate);
      const k = Math.min(Math.floor(A.t), A.r.rawStepHistory.length - 1);
      if (k >= 0 && A.r.rawStepHistory[k] > SHOCK && !A.shockShown.has(k)) {
        A.shockShown.add(k);
        if (A.shockShown.size === 1) toast(`⚡ MOTOR ŞOKU! Ham komut ${F.short(A.r.rawStepHistory[k])} rad`, 1500);
        G.shake = Math.min(0.5, G.shake + 0.25);
        const tip = tipWorld(displayTheta());
        for (let i = 0; i < 10; i++) spawn(tip[0], tip[1], '#ffd166', 3, 0.5);
      }
      if (A.t >= A.n) {
        const ev = A.info.ev;
        if (ev.success) {
          A.phase = 'grab'; A.phaseT = 0;
          if (ev.broken) {
            const s = A.info.sample;
            for (let i = 0; i < 26; i++) spawn(s.x, s.y, i % 2 ? '#b9f0ff' : '#ffffff', 4, 0.9);
            toast('💥 Sarsıntı kristali kırdı!', 1800);
          }
        } else { A.phase = 'failwait'; A.phaseT = 0; toast(A.info.batteryOut ? '🔋 Batarya bitti' : '✗ Hedefe ulaşılamadı', 1600); }
      }
    } else if (A && A.phase === 'grab') {
      A.phaseT += dt;
      if (A.phaseT > 0.35) {
        if (A.info.ev.broken) { finishAttempt(); G.anim = null; }
        else { A.phase = 'carry'; A.phaseT = 0; }
      }
    } else if (A && A.phase === 'carry') {
      A.phaseT += dt;
      if (A.phaseT > 0.75) {
        const [bx, by] = binWorld();
        for (let i = 0; i < 18; i++) spawn(bx, by, '#ffd166', 2.5, 0.7);
        toast(`✓ ${TYPES[A.info.sample.type].name} toplandı`, 1300);
        finishAttempt(); G.anim = null;
      }
    } else if (A && A.phase === 'failwait') {
      A.phaseT += dt;
      if (A.phaseT > 0.5) { finishAttempt(); G.anim = null; }
    } else if (A && A.phase === 'stow') {
      A.t += dt;
      if (A.t >= A.dur) {
        G.theta = G.anim.from.map((v, i) => v + G.anim.delta[i]);
        G.battery = Math.max(0, G.battery - A.battUse);
        G.score -= A.cost;
        toast(`Kol katlandı: −${A.cost} puan, −${A.battUse.toFixed(1)}% batarya`);
        G.anim = null; G.state = 'idle';
        updateHud(); updateConsole(); checkEnd();
      }
    }

    // Parçacıklar
    for (const p of G.particles) { p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy -= p.g * dt; }
    G.particles = G.particles.filter((p) => p.life > 0);
    G.shake = Math.max(0, G.shake - dt);
  }

  function spawn(x, y, color, speed, life) {
    const a = Math.random() * Math.PI * 2, v = speed * (0.3 + Math.random());
    G.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v + 1, g: 6, life, max: life, color, size: 2 + Math.random() * 2.5 });
  }
  function spawnDust() {
    const x = G.rover.x + (Math.random() - 0.5) * 1.6;
    G.particles.push({ x, y: 0.05, vx: -G.rover.vx * 0.3 + (Math.random() - 0.5), vy: 0.4 + Math.random() * 0.6, g: 0.6, life: 0.9, max: 0.9, color: 'rgba(210,140,100,.6)', size: 3 + Math.random() * 4 });
  }

  function displayTheta() {
    const A = G.anim;
    if (A && A.phase === 'reach') {
      const i = Math.floor(A.t), f = A.t - i;
      if (i >= A.n) return A.hist[A.n];
      return A.hist[i].map((v, j) => v + (A.hist[i + 1][j] - v) * f);
    }
    if (A && (A.phase === 'grab' || A.phase === 'carry' || A.phase === 'failwait')) return A.hist[A.n];
    if (A && A.phase === 'stow') {
      const u = A.t / A.dur, e = u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2;
      return A.from.map((v, i) => v + A.delta[i] * e);
    }
    return G.theta;
  }
  function tipWorld(th) { const p = IK.fk(th, lens()); const [bx, by] = baseWorld(); return [bx + p[0], by + p[1]]; }
  function binWorld() { return [G.rover.x - 0.55, 0.92]; }

  // ------------------------------------------------------------------------
  // Çizim
  // ------------------------------------------------------------------------
  const toS = (x, y) => [(x - G.cam) * S + W / 2, groundY - y * S];

  function resize() {
    const dpr = window.devicePixelRatio || 1;
    W = cv.clientWidth; H = cv.clientHeight;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    groundY = H - 62;
    S = (groundY - 18) / 4.6;
  }

  function draw() {
    if (!W) return;
    const c = ctx;
    c.save();
    if (G.shake > 0) c.translate((Math.random() - 0.5) * G.shake * 22, (Math.random() - 0.5) * G.shake * 22);
    drawSky(c);
    drawGround(c);
    for (let i = 0; i < G.samples.length; i++) drawPillar(c, G.samples[i]);
    for (let i = 0; i < G.samples.length; i++) drawSample(c, G.samples[i], i);
    drawReach(c);
    drawTwin(c);
    drawRover(c);
    drawArm(c, displayTheta());
    drawCarried(c);
    drawParticles(c);
    c.restore();
    drawAnimHud(c);
    if (G.selected >= 0 || G.hover >= 0) drawLabel(c);
  }

  function drawSky(c) {
    const g = c.createLinearGradient(0, 0, 0, groundY);
    g.addColorStop(0, '#2a1612'); g.addColorStop(0.55, '#7b3a24'); g.addColorStop(1, '#c97a4f');
    c.fillStyle = g; c.fillRect(-30, -30, W + 60, groundY + 30);
    // Güneş (Mars'ta gün batımı mavimsidir)
    const [sx, sy] = [W * 0.78 - G.cam * 4, groundY * 0.28];
    const sg = c.createRadialGradient(sx, sy, 2, sx, sy, 60);
    sg.addColorStop(0, 'rgba(230,240,255,.95)'); sg.addColorStop(0.15, 'rgba(180,205,240,.55)'); sg.addColorStop(1, 'rgba(180,205,240,0)');
    c.fillStyle = sg; c.beginPath(); c.arc(sx, sy, 60, 0, Math.PI * 2); c.fill();
    // Uzak dağlar (paralaks)
    layer(c, G.scenery.far, 0.25, '#5e2a1b', 1.0);
    layer(c, G.scenery.near, 0.55, '#7e3720', 1.0);
  }
  function layer(c, pts, par, color, sc) {
    c.fillStyle = color; c.beginPath();
    c.moveTo(-30, groundY);
    for (const [x, h] of pts) {
      const sx = (x - G.cam * par) * S * 0.9 + W / 2 - 300;
      c.lineTo(sx, groundY - h * S * 0.55 * sc);
    }
    c.lineTo(W + 30, groundY); c.closePath(); c.fill();
  }

  function drawGround(c) {
    const g = c.createLinearGradient(0, groundY, 0, H);
    g.addColorStop(0, '#a04a2a'); g.addColorStop(1, '#4a1f12');
    c.fillStyle = g; c.fillRect(-30, groundY, W + 60, H - groundY + 30);
    c.fillStyle = 'rgba(255,190,150,.12)'; c.fillRect(-30, groundY, W + 60, 2);
    c.fillStyle = 'rgba(60,20,10,.55)';
    for (const [x, d, r] of G.scenery.pebbles) {
      const [px, py] = toS(x, -d * 0.9);
      if (px < -20 || px > W + 20) continue;
      c.beginPath(); c.ellipse(px, py + 3, r * S, r * S * 0.5, 0, 0, Math.PI * 2); c.fill();
    }
  }

  function drawPillar(c, s) {
    if (!s.h) return;
    const w = s.pillarW;
    const [x0, yb] = toS(s.x - w / 2, 0), [x1] = toS(s.x + w / 2, 0);
    const [, yt] = toS(0, s.h);
    if (x1 < -50 || x0 > W + 50) return;
    const inset = (x1 - x0) * 0.12;
    const g = c.createLinearGradient(x0, 0, x1, 0);
    g.addColorStop(0, '#5a2615'); g.addColorStop(0.5, '#7d3820'); g.addColorStop(1, '#4e2113');
    c.fillStyle = g;
    c.beginPath(); c.moveTo(x0 - inset * 0.6, yb); c.lineTo(x0 + inset, yt + 4); c.lineTo(x1 - inset, yt); c.lineTo(x1 + inset * 0.6, yb); c.closePath(); c.fill();
    c.strokeStyle = 'rgba(30,10,5,.35)'; c.lineWidth = 1;
    for (let yy = yt + 14; yy < yb; yy += 13) { c.beginPath(); c.moveTo(x0 + inset * 0.5, yy); c.lineTo(x1 - inset * 0.5, yy + 2); c.stroke(); }
    c.fillStyle = 'rgba(255,200,160,.18)'; c.fillRect(x0 + inset, yt, x1 - x0 - 2 * inset, 3);
  }

  function drawSample(c, s, i) {
    if (s.status !== 'present') return;
    if (G.anim && G.anim.info && G.anim.info.sample === s && (G.anim.phase === 'carry' || (G.anim.phase === 'grab' && G.anim.info.ev.broken))) return;
    const T = TYPES[s.type];
    const [x, y] = toS(s.x, s.y);
    if (x < -40 || x > W + 40) return;
    const r = T.r * S;
    const t = performance.now() / 1000;
    if (i === G.selected) {
      c.strokeStyle = `rgba(255,209,102,${0.6 + 0.4 * Math.sin(t * 5)})`; c.lineWidth = 2;
      c.beginPath(); c.arc(x, y, r + 9 + 2 * Math.sin(t * 5), 0, Math.PI * 2); c.stroke();
    } else if (i === G.hover) {
      c.strokeStyle = 'rgba(255,255,255,.5)'; c.lineWidth = 1.5;
      c.beginPath(); c.arc(x, y, r + 7, 0, Math.PI * 2); c.stroke();
    }
    if (s.type === 'basalt') {
      c.fillStyle = '#4b3b35';
      c.beginPath();
      s.shape.forEach((k, j) => { const a = (j / 8) * Math.PI * 2; const px = x + Math.cos(a) * r * k * 1.15, py = y + Math.sin(a) * r * k * 0.85; j ? c.lineTo(px, py) : c.moveTo(px, py); });
      c.closePath(); c.fill();
      c.fillStyle = 'rgba(255,220,200,.15)'; c.beginPath(); c.ellipse(x - r * 0.3, y - r * 0.35, r * 0.45, r * 0.22, -0.4, 0, Math.PI * 2); c.fill();
    } else if (s.type === 'meteorite') {
      const g = c.createRadialGradient(x - r * 0.4, y - r * 0.4, 1, x, y, r * 1.1);
      g.addColorStop(0, '#e6e9ee'); g.addColorStop(0.35, '#8b929c'); g.addColorStop(1, '#2c2f35');
      c.fillStyle = g; c.beginPath();
      s.shape.forEach((k, j) => { const a = (j / 8) * Math.PI * 2; const px = x + Math.cos(a) * r * (0.85 + k * 0.2), py = y + Math.sin(a) * r * (0.85 + k * 0.2); j ? c.lineTo(px, py) : c.moveTo(px, py); });
      c.closePath(); c.fill();
      c.fillStyle = 'rgba(20,20,25,.45)';
      for (const [dx, dy, rr] of [[0.3, 0.2, 0.22], [-0.25, 0.35, 0.16], [0.1, -0.3, 0.13]]) { c.beginPath(); c.arc(x + dx * r, y + dy * r, rr * r, 0, Math.PI * 2); c.fill(); }
      c.strokeStyle = `rgba(255,190,120,${0.35 + 0.25 * Math.sin(t * 3)})`; c.lineWidth = 1.2;
      c.beginPath(); c.arc(x, y, r * 1.6, 0, Math.PI * 2); c.stroke();
    } else if (s.type === 'hematite') {
      const g = c.createRadialGradient(x - r * 0.35, y - r * 0.35, 1, x, y, r);
      g.addColorStop(0, '#a9c4ef'); g.addColorStop(0.4, '#4a6fa8'); g.addColorStop(1, '#1d2d4a');
      c.fillStyle = g; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
    } else {
      const glow = c.createRadialGradient(x, y, 1, x, y, r * 3);
      glow.addColorStop(0, 'rgba(190,240,255,.55)'); glow.addColorStop(1, 'rgba(190,240,255,0)');
      c.fillStyle = glow; c.beginPath(); c.arc(x, y, r * 3, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#c9f4ff'; c.strokeStyle = '#ffffff'; c.lineWidth = 1;
      for (const [dx, hh, ww] of [[-0.45, 1.1, 0.45], [0.35, 0.9, 0.4], [0, 1.45, 0.5]]) {
        c.beginPath();
        c.moveTo(x + dx * r - ww * r, y + r * 0.7); c.lineTo(x + dx * r - ww * r * 0.7, y + r * 0.7 - hh * r);
        c.lineTo(x + dx * r, y + r * 0.7 - hh * r * 1.35); c.lineTo(x + dx * r + ww * r * 0.7, y + r * 0.7 - hh * r);
        c.lineTo(x + dx * r + ww * r, y + r * 0.7); c.closePath(); c.fill(); c.stroke();
      }
    }
  }

  /** Dijital ikiz önizlemesi: kolun izleyeceği pozları hayalet olarak çizer. */
  function drawTwin(c) {
    if (!previewValid() || G.state !== 'idle') return;
    const P = G.preview, hist = P.r.thetaHistory, Ls = lens();
    const [bx, by] = baseWorld();
    const fade = Math.min(1, (performance.now() - P.born) / 400);
    const n = hist.length, stepI = Math.max(1, Math.floor(n / 12));
    const shock = P.ev.shock;
    c.save(); c.lineCap = 'round'; c.lineJoin = 'round';
    for (let i = 0; i < n; i += stepI) {
      const pts = IK.jointPoints(hist[i], Ls).map(([x, y]) => toS(bx + x, by + y));
      const a = (0.12 + 0.5 * (i / n)) * fade;
      c.strokeStyle = shock ? `rgba(255,120,140,${a})` : `rgba(140,200,255,${a})`; c.lineWidth = 3; c.setLineDash([6, 5]);
      c.beginPath(); pts.forEach(([x, y], j) => (j ? c.lineTo(x, y) : c.moveTo(x, y))); c.stroke();
    }
    c.setLineDash([]);
    c.strokeStyle = `rgba(255,209,102,${0.85 * fade})`; c.lineWidth = 2;
    c.beginPath();
    hist.forEach((th, i) => { const p = IK.fk(th, Ls); const [x, y] = toS(bx + p[0], by + p[1]); i ? c.lineTo(x, y) : c.moveTo(x, y); });
    c.stroke();
    const last = IK.fk(hist[n - 1], Ls), [lx, ly] = toS(bx + last[0], by + last[1]);
    c.fillStyle = P.ev.success ? '#4ade80' : '#ff4d6d';
    c.beginPath(); c.arc(lx, ly, 5, 0, Math.PI * 2); c.fill();
    c.restore();
  }

  function drawReach(c) {
    const [bx, by] = toS(...baseWorld());
    let col = 'rgba(255,240,220,.35)';
    if (G.selected >= 0) {
      const ri = reachOf(targetRel(G.samples[G.selected]));
      col = !ri.reachable ? 'rgba(255,77,109,.8)' : ri.ratio > 0.92 ? 'rgba(251,191,36,.85)' : 'rgba(74,222,128,.75)';
      const [tx, ty] = toS(G.samples[G.selected].x, G.samples[G.selected].y);
      c.setLineDash([3, 5]); c.strokeStyle = col; c.lineWidth = 1.2;
      c.beginPath(); c.moveTo(bx, by); c.lineTo(tx, ty); c.stroke();
    }
    c.setLineDash([8, 7]); c.strokeStyle = col; c.lineWidth = 1.6;
    c.beginPath(); c.arc(bx, by, reachMax() * S, Math.PI, 2 * Math.PI); c.stroke();
    c.setLineDash([]);
  }

  function drawRover(c) {
    const x = G.rover.x;
    // Tekerlekler ve süspansiyon
    const wheels = [-0.68, 0, 0.68];
    c.strokeStyle = '#2b2b30'; c.lineWidth = 4; c.lineCap = 'round';
    const [jx, jy] = toS(x, 0.42);
    for (const w of wheels) { const [wx, wy] = toS(x + w, 0.17); c.beginPath(); c.moveTo(jx, jy); c.lineTo(wx, wy); c.stroke(); }
    for (const w of wheels) {
      const [wx, wy] = toS(x + w, 0.17);
      c.fillStyle = '#1d1d22'; c.beginPath(); c.arc(wx, wy, 0.17 * S, 0, Math.PI * 2); c.fill();
      c.strokeStyle = '#55555e'; c.lineWidth = 2;
      for (let k = 0; k < 4; k++) {
        const a = G.rover.wheel + (k * Math.PI) / 2;
        c.beginPath(); c.moveTo(wx, wy); c.lineTo(wx + Math.cos(a) * 0.14 * S, wy + Math.sin(a) * 0.14 * S); c.stroke();
      }
    }
    // Gövde
    const [bx0, by0] = toS(x - 0.85, 0.85), bw = 1.7 * S, bh = 0.45 * S;
    const g = c.createLinearGradient(0, by0, 0, by0 + bh);
    g.addColorStop(0, '#e9e4dc'); g.addColorStop(1, '#a9a196');
    c.fillStyle = g; roundRect(c, bx0, by0, bw, bh, 6); c.fill();
    c.fillStyle = '#d98c2b'; c.fillRect(bx0 + 6, by0 + bh - 9, bw - 12, 4);
    // Örnek kutusu
    const [kx, ky] = toS(x - 0.75, 0.98);
    c.fillStyle = '#6b6258'; roundRect(c, kx, ky, 0.4 * S, 0.14 * S, 3); c.fill();
    const col = G.samples.filter((s) => s.status === 'collected').length;
    c.fillStyle = '#ffd166'; c.font = '700 11px ui-sans-serif, system-ui'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(col, kx + 0.2 * S, ky + 0.07 * S);
    // Güneş paneli
    const [px, py] = toS(x - 0.3, 0.98);
    c.fillStyle = '#1f2f55'; roundRect(c, px, py, 0.95 * S, 0.1 * S, 2); c.fill();
    c.strokeStyle = 'rgba(140,170,230,.5)'; c.lineWidth = 1;
    for (let k = 1; k < 6; k++) { c.beginPath(); c.moveTo(px + (k * 0.95 * S) / 6, py); c.lineTo(px + (k * 0.95 * S) / 6, py + 0.1 * S); c.stroke(); }
    // Direk ve kamera
    const [m0x, m0y] = toS(x - 0.6, 0.85), [m1x, m1y] = toS(x - 0.6, 1.55);
    c.strokeStyle = '#cfc8bd'; c.lineWidth = 4; c.beginPath(); c.moveTo(m0x, m0y); c.lineTo(m1x, m1y); c.stroke();
    c.fillStyle = '#e9e4dc'; roundRect(c, m1x - 12, m1y - 9, 24, 13, 3); c.fill();
    c.fillStyle = '#16202e'; c.beginPath(); c.arc(m1x + 6, m1y - 2.5, 3, 0, Math.PI * 2); c.fill();
    c.beginPath(); c.arc(m1x - 3, m1y - 2.5, 3, 0, Math.PI * 2); c.fill();
  }

  function drawArm(c, th) {
    const [bx, by] = baseWorld();
    const pts = IK.jointPoints(th, lens()).map(([px, py]) => toS(bx + px, by + py));
    c.lineCap = 'round'; c.lineJoin = 'round';
    c.strokeStyle = 'rgba(0,0,0,.3)'; c.lineWidth = 12;
    c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x + 3, y + 4) : c.moveTo(x + 3, y + 4))); c.stroke();
    const widths = [10, 8, 6.5];
    for (let i = 0; i < 3; i++) {
      c.strokeStyle = i === 2 && G.extender ? '#9fe3c7' : '#d8d2c8'; c.lineWidth = widths[i];
      c.beginPath(); c.moveTo(...pts[i]); c.lineTo(...pts[i + 1]); c.stroke();
      c.strokeStyle = 'rgba(255,255,255,.55)'; c.lineWidth = 2;
      c.beginPath(); c.moveTo(...pts[i]); c.lineTo(...pts[i + 1]); c.stroke();
    }
    for (let i = 0; i < 3; i++) {
      const jam = G.jammed && i === 2;
      c.fillStyle = jam ? (Math.sin(performance.now() / 120) > 0 ? '#ff4d6d' : '#7a1f2e') : '#d98c2b';
      c.strokeStyle = '#3b2a1a'; c.lineWidth = 2;
      c.beginPath(); c.arc(pts[i][0], pts[i][1], i === 0 ? 8 : jam ? 8 : 6.5, 0, Math.PI * 2); c.fill(); c.stroke();
      if (jam && Math.random() < 0.08) {
        const [bxw, byw] = baseWorld(), jp = IK.jointPoints(th, lens())[2];
        spawn(bxw + jp[0], byw + jp[1], '#ffd166', 1.5, 0.4);
      }
    }
    // Tutucu
    const a = th[0] + th[1] + th[2];
    const [ex, ey] = pts[3];
    let open = 0.55;
    const A = G.anim;
    if (A && (A.phase === 'grab')) open = 0.55 - 0.42 * Math.min(1, A.phaseT / 0.3);
    if (A && A.phase === 'carry') open = 0.13;
    c.strokeStyle = '#bfb7ab'; c.lineWidth = 3.2;
    for (const sgn of [1, -1]) {
      const a1 = -(a + sgn * open);
      c.beginPath(); c.moveTo(ex, ey);
      const mx = ex + Math.cos(a1) * 11, my = ey + Math.sin(a1) * 11;
      c.lineTo(mx, my);
      c.lineTo(mx + Math.cos(-a) * 7, my + Math.sin(-a) * 7);
      c.stroke();
    }
  }

  function drawCarried(c) {
    const A = G.anim;
    if (!A || A.phase !== 'carry') return;
    const s = A.info.sample, T = TYPES[s.type];
    const [tx, ty] = tipWorld(displayTheta());
    const [bx, by] = binWorld();
    const u = Math.min(1, A.phaseT / 0.7);
    const x = tx + (bx - tx) * u, y = ty + (by - ty) * u + Math.sin(u * Math.PI) * 0.8;
    const [px, py] = toS(x, y);
    c.fillStyle = s.type === 'crystal' ? '#c9f4ff' : s.type === 'hematite' ? '#4a6fa8' : s.type === 'meteorite' ? '#8b929c' : '#4b3b35';
    c.beginPath(); c.arc(px, py, T.r * S * (1 - 0.4 * u), 0, Math.PI * 2); c.fill();
  }

  function drawParticles(c) {
    for (const p of G.particles) {
      const [x, y] = toS(p.x, p.y);
      c.globalAlpha = Math.max(0, p.life / p.max);
      c.fillStyle = p.color; c.beginPath(); c.arc(x, y, p.size, 0, Math.PI * 2); c.fill();
    }
    c.globalAlpha = 1;
  }

  function drawAnimHud(c) {
    const A = G.anim;
    if (!A || A.phase === 'stow' || !A.r) return;
    const k = Math.min(Math.floor(A.t), A.n);
    const err = A.r.errorHistory[Math.min(k, A.r.errorHistory.length - 1)];
    const raw = A.r.rawStepHistory[Math.min(k, A.r.rawStepHistory.length - 1)] ?? 0;
    const x = 16, y = 16, w = 270, h = 92;
    c.fillStyle = 'rgba(10,8,8,.72)'; roundRect(c, x, y, w, h, 10); c.fill();
    c.font = '600 12.5px ui-sans-serif, system-ui'; c.fillStyle = A.info.cfg.method === 'pinv' ? '#ff9a73' : '#4fe0c4';
    c.textAlign = 'left'; c.textBaseline = 'top';
    c.fillText(`${cfgLabel(A.info.cfg)} · max_step ${fmtStep(A.info.cfg.step)}`, x + 12, y + 10);
    c.font = '12px ui-monospace, Menlo, monospace'; c.fillStyle = '#e7edf6';
    c.fillText(`k = ${k} / ${A.n}    ‖e‖ = ${F.short(err)}`, x + 12, y + 30);
    // ham komut çubuğu (log)
    const bx = x + 12, bw = w - 24, byy = y + 62;
    const X = (v) => bx + ((Math.log10(Math.max(v, 1e-3)) + 3) / 6) * bw;
    c.fillStyle = 'rgba(255,255,255,.12)'; c.fillRect(bx, byy, bw, 7);
    c.fillStyle = raw > SHOCK ? '#ff4d6d' : '#ffd166'; c.fillRect(bx, byy, Math.max(2, Math.min(bw, X(raw) - bx)), 7);
    c.fillStyle = '#ff4d6d'; c.fillRect(X(SHOCK) - 1, byy - 4, 2, 15);
    c.fillStyle = '#9aa6bb'; c.font = '10.5px ui-monospace, Menlo, monospace';
    c.fillText(`ham komut ${F.short(raw)} rad   (şok eşiği ${SHOCK})`, bx, byy - 15);
  }

  function drawLabel(c) {
    const i = G.hover >= 0 ? G.hover : G.selected;
    const s = G.samples[i];
    if (!s || s.status !== 'present') return;
    const T = TYPES[s.type];
    const [x, y] = toS(s.x, s.y);
    const txt = `${T.name} · ${T.value}${T.fragile ? ' · kırılgan' : ''}${T.tol ? ' · hassas' : ''}`;
    c.font = '600 12px ui-sans-serif, system-ui';
    const w = c.measureText(txt).width + 16;
    c.fillStyle = 'rgba(10,8,8,.75)'; roundRect(c, x - w / 2, y - T.r * S - 36, w, 22, 6); c.fill();
    c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(txt, x, y - T.r * S - 25);
  }

  // ------------------------------------------------------------------------
  function pickSample(ev) {
    const r = cv.getBoundingClientRect();
    const px = ev.clientX - r.left, py = ev.clientY - r.top;
    let best = -1, bd = Infinity;
    G.samples.forEach((s, i) => {
      if (s.status !== 'present') return;
      const [x, y] = toS(s.x, s.y);
      const d = Math.hypot(px - x, py - y);
      if (d < TYPES[s.type].r * S + 22 && d < bd) { bd = d; best = i; }
    });
    return best;
  }

  function loop(now) {
    const dt = Math.max(0, Math.min(0.05, (now - lastT) / 1000));
    lastT = now;
    if ($('tab-game').classList.contains('active')) {
      if (cv.clientWidth !== W || cv.clientHeight !== H) resize();
      update(dt);
      draw();
    }
    requestAnimationFrame(loop);
  }

  function init() {
    cv = $('gameCanvas'); ctx = cv.getContext('2d');
    // Seçim çipleri
    $('gLamRow').insertAdjacentHTML('beforeend', LAMS.map((l) => `<button class="chip" data-v="${l}">${l}</button>`).join(''));
    $('gStepRow').insertAdjacentHTML('beforeend', STEPS.map((s) => `<button class="chip" data-v="${Number.isFinite(s) ? s : 'inf'}">${fmtStep(s)}</button>`).join(''));
    $('gLamRow').addEventListener('click', (e) => { const b = e.target.closest('.chip'); if (b) { G.lam = +b.dataset.v; updateConsole(); } });
    $('gStepRow').addEventListener('click', (e) => { const b = e.target.closest('.chip'); if (b) { G.step = b.dataset.v === 'inf' ? Infinity : +b.dataset.v; updateConsole(); } });
    $('gMethod').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { G.method = b.dataset.m; updateConsole(); } });
    $('gGo').addEventListener('click', attempt);
    $('gStow').addEventListener('click', stow);
    $('gHints').addEventListener('change', () => { G.hints = $('gHints').checked; updateAdvisor(); });
    $('gNew').addEventListener('click', () => newMission());
    $('gTwin').addEventListener('click', twin);
    $('gExtend').addEventListener('click', buyExtender);
    $('gBoard').addEventListener('click', buyBoard);
    $('gRepair').addEventListener('click', repair);
    $('gExplainClose').addEventListener('click', closeExplain);
    $('gExplainClose2').addEventListener('click', closeExplain);
    $('gExplainModal').addEventListener('click', (e) => { if (e.target.id === 'gExplainModal') closeExplain(); });
    $('gMode').addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      G.nextMode = b.dataset.mode;
      if (G.attempts === 0 || G.over) newMission(undefined, G.nextMode);
      else toast(`"Yeni görev" ile ${G.nextMode === 'hard' ? 'zor' : 'normal'} modda başlar`, 2200);
      updateHud();
    });
    $('gHelp').addEventListener('click', () => { $('gHelpModal').hidden = false; });
    $('gHelpClose').addEventListener('click', () => { $('gHelpModal').hidden = true; try { localStorage.setItem('robotIkLab.helpSeen', '1'); } catch (_) { /* */ } });

    cv.addEventListener('pointermove', (e) => { G.hover = pickSample(e); cv.style.cursor = G.hover >= 0 ? 'pointer' : 'default'; });
    cv.addEventListener('pointerleave', () => { G.hover = -1; });
    cv.addEventListener('pointerdown', (e) => {
      if (G.state === 'anim') return;
      const i = pickSample(e);
      if (i >= 0) { G.selected = i; updateConsole(); }
    });
    const hold = (id, key) => {
      const b = $(id);
      b.addEventListener('pointerdown', () => { G.keys[key] = true; });
      for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(ev, () => { G.keys[key] = false; });
    };
    hold('gLeft', 'left'); hold('gRight', 'right');
    window.addEventListener('keyup', (e) => {
      if (['KeyA', 'ArrowLeft'].includes(e.code)) G.keys.left = false;
      if (['KeyD', 'ArrowRight'].includes(e.code)) G.keys.right = false;
    });

    newMission();
    requestAnimationFrame(loop);
  }

  function onKey(ev) {
    if (ev.target.matches('input, select, textarea')) return false;
    if (!$('gExplainModal').hidden) { if (['Escape', 'Enter'].includes(ev.key)) { closeExplain(); return true; } return false; }
    if (ev.code === 'KeyT') { twin(); return true; }
    if (['KeyA', 'ArrowLeft'].includes(ev.code)) { G.keys.left = true; return true; }
    if (['KeyD', 'ArrowRight'].includes(ev.code)) { G.keys.right = true; return true; }
    if (ev.code === 'Enter' || ev.code === 'Space') {
      if (!$('gResult').hidden && G.state === 'result') { closeResult(); return true; }
      if (!$('gGo').disabled) { attempt(); return true; }
    }
    return false;
  }

  function onShow() {
    let seen = false; try { seen = !!localStorage.getItem('robotIkLab.helpSeen'); } catch (_) { /* */ }
    if (!seen) $('gHelpModal').hidden = false;
  }

  // Test/hata ayıklama için iç durum (yalnızca okuma amaçlı)
  root.Game = { init, onKey, onShow, _G: G, _evaluate: evaluate, _alternatives: alternatives, _newMission: newMission,
    _tick: (dt, n = 1) => { for (let i = 0; i < n; i++) update(dt); draw(); } };
})(window);
