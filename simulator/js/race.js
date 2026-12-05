/* ==========================================================================
 * ROVER YARIŞI — İki otonom rover aynı haritada, kendi algoritmalarıyla
 * tüm örnekleri toplar. Kazanan: en düşük toplam maliyet (süre + enerji).
 *
 * Fizik/maliyet modeli (eğitsel soyutlama):
 *   - Her IK iterasyonu: T_ITER kontrol süresi + ‖Δθ_uyg‖ / OMEGA hareket süresi
 *   - Eklem enerjisi: E_JOINT × Σ‖Δθ_uyg‖   (kolu çok döndüren hızlı ama pahalı)
 *   - Sürüş: mesafe / hız süresi, mesafe × birim enerji (turbo: 2 kat hız, 2 kat enerji)
 *   - Motor şoku (ham komut > 10 rad): SHOCK_T saniye kalibrasyon
 *   - Kaçırılan örnek: MISS_COST maliyet
 * Her uzanma gerçek IK.solve çağrısıdır (laboratuvardaki aynı çözücü).
 * ========================================================================== */
(function (root) {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const L = IK.DEFAULT_LENGTHS;
  const R_MAX = L[0] + L[1] + L[2];
  const BASE_H = 0.98, BASE_DX = 0.35, WORLD_W = 44;
  const STOW = [120, -150, 120].map(IK.rad);
  const M = { T_ITER: 0.06, OMEGA: 2.5, E_JOINT: 1.0, SHOCK: 10, SHOCK_T: 1.5, GRAB_T: 0.5, MISS_COST: 20, REBOOT_T: 2.0,
    drive: { eco: { v: 1.4, e: 0.5 }, turbo: { v: 2.8, e: 1.0 } } };
  const LAMS = [0.01, 0.05, 0.1, 0.5, 1.0];
  const STEPS = [0.1, 0.2, 0.4, 0.8, Infinity];
  const COLORS = { A: '#ff7a4d', B: '#27c4a8' };
  const fmtStep = (s) => (Number.isFinite(s) ? String(s) : '∞');
  const wrap = (a) => { let x = (a + Math.PI) % (2 * Math.PI); if (x < 0) x += 2 * Math.PI; return x - Math.PI; };
  const methodLabel = (c) => ({ pinv: 'Pseudoinverse', sv: 'Uyarlanır', lm: 'LM' }[c.method] || `DLS λ=${c.lam}`);

  const PRESETS = {
    agresif: { method: 'pinv', lam: 0.1, step: Infinity, park: 'edge', stow: false, drive: 'turbo', board: 'f64' },
    dengeli: { method: 'dls', lam: 0.1, step: 0.4, park: 'near', stow: false, drive: 'eco', board: 'f64' },
    temkinli: { method: 'dls', lam: 0.5, step: 0.2, park: 'near', stow: true, drive: 'eco', board: 'f64' },
    ucuz: { method: 'pinv', lam: 0.1, step: Infinity, park: 'edge', stow: false, drive: 'turbo', board: 'f32' },
  };
  const PRESET_NAMES = { agresif: 'Hızlı ve agresif', dengeli: 'Dengeli', temkinli: 'Temkinli', ucuz: 'Ucuz kart + PINV' };
  const boardLabel = (c) => (c.board === 'f32' ? 'STM32F4 · float32' : 'STM32H7 · float64');

  const S = {
    seed: 1, rocks: [],
    cfg: { A: { ...PRESETS.agresif }, B: { ...PRESETS.temkinli } },
    plans: null, T: 0, speed: 2, paused: false, phase: 'setup', scenery: null,
  };

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ------------------------------------------------------------------------
  // Harita
  // ------------------------------------------------------------------------
  function newMap(seed) {
    S.seed = seed ?? (1 + Math.floor(Math.random() * 9999));
    const rnd = mulberry32(S.seed);
    const kinds = ['ground', 'ground', 'mid', 'mid', 'high', 'high', 'ground', 'trap'];
    for (let i = kinds.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [kinds[i], kinds[j]] = [kinds[j], kinds[i]]; }
    S.rocks = kinds.map((k, i) => {
      const x = 5 + i * 4.6 + (rnd() - 0.5) * 1.2;
      const h = k === 'ground' ? 0 : k === 'mid' ? 0.9 + rnd() * 0.9 : k === 'high' ? 2.55 + rnd() * 0.45 : 3.6 + rnd() * 0.2;
      const type = k === 'high' || k === 'trap' ? 'crystal' : k === 'mid' ? 'hematite' : 'basalt';
      const r = type === 'crystal' ? 0.15 : type === 'hematite' ? 0.13 : 0.17;
      return { i, x, h, y: h + r, r, type, trap: k === 'trap', pillarW: h > 0 ? 0.8 + rnd() * 0.4 : 0 };
    });
    const far = [], near = [];
    for (let x = -10; x < 90; x += 1.6) far.push([x, 1.4 + rnd() * 1.8]);
    for (let x = -10; x < 90; x += 1.1) near.push([x, 0.5 + rnd() * 0.9]);
    S.scenery = { far, near };
    const el = $('raceSeed'); if (el) el.textContent = '#' + S.seed;
    renderMapInfo();
  }

  // ------------------------------------------------------------------------
  // Planlayıcı: bir rover'ın tüm yarışını önceden, deterministik olarak çözer
  // ------------------------------------------------------------------------
  function plan(cfg) {
    const drv = M.drive[cfg.drive];
    let x = 2.5, theta = STOW.slice(), t = 0, E = 0;
    const ev = [];   // zaman çizelgesi olayları
    const perRock = [];
    const tot = { drive: 0, driveE: 0, arm: 0, armE: 0, stow: 0, stowE: 0, shock: 0, shocks: 0, crash: 0, crashes: 0, iters: 0, motion: 0, dist: 0, missed: 0, collected: 0 };
    const push = (e) => { e.t0 = t; e.E0 = E; ev.push(e); t += e.dur; E += e.dE; e.t1 = t; e.E1 = E; };

    const rocks = S.rocks.slice().sort((a, b) => a.x - b.x);
    for (const rock of rocks) {
      const dy = rock.y - BASE_H;
      // Bu taşa herhangi bir konumdan erişilebilir mi? (dikey mesafe erişimi aşıyorsa hayır)
      if (Math.abs(dy) > R_MAX * 0.995) {
        perRock.push({ rock, skipped: true });   // erişilemez: atlamak doğru karar, ceza yok
        push({ type: 'skip', dur: 0.4, dE: 0, rock, x });
        continue;
      }
      // Park noktası: kol tabanı ile taş arasındaki yatay mesafe
      const dxEdge = Math.sqrt(Math.max(0, (R_MAX * 0.97) ** 2 - dy * dy));
      let dxWant;
      if (cfg.park === 'edge') dxWant = dxEdge;                      // az sür, sınırda dur
      else dxWant = Math.min(dxEdge, Math.sqrt(Math.max(0.09, (R_MAX * 0.62) ** 2 - dy * dy))); // rahat erişim
      const base = x + BASE_DX;
      let newBase = base;
      const need = rock.x - base;
      if (cfg.park === 'edge') { if (Math.abs(need) > dxWant) newBase = rock.x - Math.sign(need) * dxWant; }
      else newBase = rock.x - Math.sign(need || 1) * dxWant;
      const nx = Math.min(WORLD_W - 1.4, Math.max(1.4, newBase - BASE_DX));
      const dist = Math.abs(nx - x);
      if (dist > 1e-6) {
        const dur = dist / drv.v, dE = dist * drv.e;
        push({ type: 'drive', dur, dE, x0: x, x1: nx });
        tot.drive += dur; tot.driveE += dE; tot.dist += dist;
        x = nx;
      }
      // Uzanma: gerçek IK çözümü
      const target = [rock.x - (x + BASE_DX), rock.y - BASE_H];
      // sv / lm: λ her iterasyonda yöntemin kendisi tarafından seçilir (ε = 0.1, λ_max = 0.5, b = 10⁻³)
      // Kontrol kartı: float64 (STM32H7) → projedeki çözücü; float32 (STM32F4) → her işlem float32, PINV gömülü kapalı form
      const ro = { maxStep: cfg.step, damping: cfg.method === 'dls' ? cfg.lam : undefined };
      const r = cfg.board === 'f32' ? HW.solve(cfg.method, theta, target, L, { ...ro, fmt: 'f32', impl: 'closed' }) : IK.solve(cfg.method, theta, target, L, ro);
      const nan = r.terminationReason === 'nan_command';
      const iterT = r.appliedStepHistory.map((a) => M.T_ITER + a / M.OMEGA);
      const motion = r.appliedStepHistory.reduce((s, a) => s + a, 0);
      const maxRaw = r.rawStepHistory.length ? Math.max(...r.rawStepHistory) : 0;
      const shock = maxRaw > M.SHOCK;
      const armT = iterT.reduce((s, a) => s + a, 0), armE = motion * M.E_JOINT;
      const cum = [0]; iterT.forEach((d) => cum.push(cum[cum.length - 1] + d));
      push({ type: 'reach', dur: armT, dE: armE, x, hist: r.thetaHistory, cum, raw: r.rawStepHistory, rock, success: r.success });
      tot.arm += armT; tot.armE += armE; tot.iters += r.iterations; tot.motion += motion;
      if (shock) { push({ type: 'shock', dur: M.SHOCK_T, dE: 0, x, theta: r.theta, rock }); tot.shock += M.SHOCK_T; tot.shocks++; }
      if (nan) { push({ type: 'crash', dur: M.REBOOT_T, dE: 0, x, theta: r.theta, rock }); tot.crash += M.REBOOT_T; tot.crashes++; }
      theta = r.theta.map(wrap);
      if (r.success) {
        push({ type: 'grab', dur: M.GRAB_T, dE: 0, x, theta, rock });
        tot.collected++;
      } else { tot.missed++; push({ type: 'fail', dur: 0.6, dE: 0, x, theta, rock }); }
      perRock.push({ rock, success: r.success, iters: r.iterations, motion, maxRaw, shock, nan, time: armT + (shock ? M.SHOCK_T : 0) + (nan ? M.REBOOT_T : 0), energy: armE, driveDist: dist });
      // İsteğe bağlı: her toplamadan sonra kolu katla
      if (cfg.stow) {
        const delta = STOW.map((v, i) => wrap(v - theta[i]));
        const d = Math.hypot(...delta);
        if (d > 0.05) {
          const dur = M.T_ITER + d / M.OMEGA, dE = d * M.E_JOINT;
          push({ type: 'stow', dur, dE, x, from: theta.slice(), delta });
          tot.stow += dur; tot.stowE += dE; tot.motion += d;
          theta = STOW.slice();
        }
      }
    }
    push({ type: 'done', dur: 0, dE: 0, x, theta });
    const cost = t + E + tot.missed * M.MISS_COST;
    return { cfg, ev, perRock, tot, time: t, energy: E, cost, end: t };
  }

  /** Belirli bir simülasyon zamanında rover'ın durumu. */
  function stateAt(P, T) {
    const ev = P.ev;
    let e = ev[ev.length - 1];
    for (const x of ev) if (T < x.t1 || x.type === 'done') { e = x; break; }
    const u = e.dur > 0 ? Math.min(1, Math.max(0, (T - e.t0) / e.dur)) : 1;
    const st = { x: e.x ?? 0, theta: e.theta, event: e, u, E: e.E0 + (e.E1 - e.E0) * u, t: Math.min(T, P.end), k: null, raw: null };
    if (e.type === 'drive') { const s = u * u * (3 - 2 * u); st.x = e.x0 + (e.x1 - e.x0) * s; st.theta = prevTheta(P, e); }
    else if (e.type === 'reach') {
      const tt = T - e.t0;
      let k = 0; while (k < e.cum.length - 2 && tt >= e.cum[k + 1]) k++;
      const span = e.cum[k + 1] - e.cum[k] || 1;
      const f = Math.min(1, Math.max(0, (tt - e.cum[k]) / span));
      const H = e.hist;
      if (k + 1 < H.length) st.theta = H[k].map((v, j) => v + (H[k + 1][j] - v) * f);
      else st.theta = H[H.length - 1];
      if (T >= e.t1) st.theta = H[H.length - 1];
      st.k = k; st.raw = e.raw[k];
      // Enerji iterasyon içinde doğrusal değil; yaklaşık olarak süreyle orantılı gösterilir
    } else if (e.type === 'stow') {
      const s = u * u * (3 - 2 * u); st.theta = e.from.map((v, i) => v + e.delta[i] * s);
    } else if (!st.theta) st.theta = prevTheta(P, e);
    // Toplanan taşlar
    st.collected = new Set();
    for (const x of ev) { if (x.t1 > T) break; if (x.type === 'grab') st.collected.add(x.rock.i); }
    st.missed = new Set();
    for (const x of ev) { if (x.t1 > T) break; if (x.type === 'fail') st.missed.add(x.rock.i); }
    st.done = T >= P.end;
    return st;
  }
  function prevTheta(P, e) {
    const idx = P.ev.indexOf(e);
    for (let i = idx - 1; i >= 0; i--) {
      const x = P.ev[i];
      if (x.type === 'reach') return x.hist[x.hist.length - 1];
      if (x.type === 'stow') return x.from.map((v, j) => v + x.delta[j]);
      if (x.theta) return x.theta;
    }
    return STOW;
  }

  // ------------------------------------------------------------------------
  // Kurulum arayüzü
  // ------------------------------------------------------------------------
  function seg(name, opts, val) {
    return `<div class="rseg" data-k="${name}">${opts.map(([v, l]) => `<button data-v="${v}" class="${String(v) === String(val) ? 'active' : ''}">${l}</button>`).join('')}</div>`;
  }
  function renderCfg(id) {
    const c = S.cfg[id];
    const el = $('cfg' + id);
    el.innerHTML = `
      <div class="rc-head"><span class="rc-dot"></span><div><div class="rc-name">Rover ${id}</div><div class="rc-sub">${methodLabel(c)} · max_step ${fmtStep(c.step)} · ${boardLabel(c)}</div></div></div>
      <div class="rc-presets">${Object.keys(PRESETS).map((k) => `<button data-preset="${k}">${PRESET_NAMES[k]}</button>`).join('')}</div>
      <div class="rc-row"><label>Çözücü <span class="tip" data-tip="Kolun ters kinematiğini hangi yöntemin çözeceği. Pseudoinverse hızlı ama tekillikte sert; DLS sabit λ ile sönümlü. Uyarlanır: λ yalnızca σ_min < 0.1 iken devreye girer. LM: λ² = ½‖e‖² + 0.001, hata küçüldükçe hızlanır.">?</span></label>${seg('method', [['pinv', 'Pseudoinverse'], ['dls', 'DLS'], ['sv', 'Uyarlanır'], ['lm', 'LM']], c.method)}</div>
      <div class="rc-row ${c.method === 'dls' ? '' : 'off'}"><label>Sönümleme λ</label>${seg('lam', LAMS.map((l) => [l, l]), c.lam)}</div>
      <div class="rc-row"><label>max_step <span class="tip" data-tip="Bir iterasyonda eklemlerin toplam en fazla ne kadar döneceği. Büyük: az iterasyon, hızlı; ama kol gereksiz çok dönebilir ve enerji harcar.">?</span></label>${seg('step', STEPS.map((s) => [Number.isFinite(s) ? s : 'inf', fmtStep(s)]), Number.isFinite(c.step) ? c.step : 'inf')}</div>
      <div class="rc-row"><label>Park stratejisi <span class="tip" data-tip="Sınırda dur: taşa erişebildiği ilk noktada durur; az sürer ama kol neredeyse düz (tekil) çalışır. Rahat yaklaş: daha çok sürer ama kol bükük ve sağlıklı kalır.">?</span></label>${seg('park', [['near', 'Rahat yaklaş'], ['edge', 'Sınırda dur']], c.park)}</div>
      <div class="rc-row"><label>Kol katlama <span class="tip" data-tip="Her toplamadan sonra kolu güvenli katlı poza getirir. Ekstra hareket maliyeti var, ama bir sonraki uzanma tekil pozdan başlamaz.">?</span></label>${seg('stow', [['false', 'Katlama'], ['true', 'Her seferinde katla']], String(c.stow))}</div>
      <div class="rc-row"><label>Sürüş <span class="tip" data-tip="Turbo: 2 kat hızlı ama birim mesafe başına 2 kat enerji.">?</span></label>${seg('drive', [['eco', 'Eko'], ['turbo', 'Turbo']], c.drive)}</div>
      <div class="rc-row"><label>Kontrol kartı <span class="tip" data-tip="Hesapları yapan işlemci. STM32H7: float64, projedeki hesabın aynısı. STM32F4: float32 (~7 basamak); PINV en ucuz yoldan, 2×2 kapalı formülle hesaplanır ve kol düzken det = ac − b² sıfıra yuvarlanıp NaN üretebilir: kontrolcü 2 s yeniden başlar ve o örnek kaçar.">?</span></label>${seg('board', [['f64', 'STM32H7 · float64'], ['f32', 'STM32F4 · float32']], c.board || 'f64')}</div>`;
  }
  function onCfgClick(id, ev) {
    const p = ev.target.closest('[data-preset]');
    if (p) { S.cfg[id] = { ...PRESETS[p.dataset.preset] }; renderCfg(id); return; }
    const b = ev.target.closest('.rseg button'); if (!b) return;
    const k = b.parentElement.dataset.k, v = b.dataset.v;
    const c = S.cfg[id];
    if (k === 'method') c.method = v;
    else if (k === 'lam') c.lam = +v;
    else if (k === 'step') c.step = v === 'inf' ? Infinity : +v;
    else if (k === 'park') c.park = v;
    else if (k === 'stow') c.stow = v === 'true';
    else if (k === 'drive') c.drive = v;
    else if (k === 'board') c.board = v;
    renderCfg(id);
  }
  function renderMapInfo() {
    const el = $('raceMapInfo'); if (!el) return;
    const n = S.rocks.filter((r) => !r.trap).length;
    el.textContent = `${n} erişilebilir örnek · 1 erişilemez zirve · harita uzunluğu ${WORLD_W} m`;
  }

  // ------------------------------------------------------------------------
  // Yarış akışı
  // ------------------------------------------------------------------------
  function start() {
    S.plans = { A: plan(S.cfg.A), B: plan(S.cfg.B) };
    S.T = 0; S.paused = false; S.phase = 'run';
    $('raceSetup').hidden = true; $('raceResult').hidden = true; $('raceRun').hidden = false;
    $('raceTagA').textContent = `${methodLabel(S.cfg.A)} · ${fmtStep(S.cfg.A.step)}`;
    $('raceTagB').textContent = `${methodLabel(S.cfg.B)} · ${fmtStep(S.cfg.B.step)}`;
    syncSpeed();
    lastT = performance.now();
  }
  function back() { S.phase = 'setup'; $('raceRun').hidden = true; $('raceResult').hidden = true; $('raceSetup').hidden = false; }
  function finish() {
    S.phase = 'result';
    S.T = Math.max(S.plans.A.end, S.plans.B.end);
    drawAll();
    renderResult();
    $('raceResult').hidden = false;
    requestAnimationFrame(() => $('raceResult').scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }
  function syncSpeed() {
    document.querySelectorAll('#raceSpeed button').forEach((b) => b.classList.toggle('active', +b.dataset.v === S.speed));
    $('racePause').textContent = S.paused ? 'Devam' : 'Duraklat';
  }

  // ------------------------------------------------------------------------
  // Çizim
  // ------------------------------------------------------------------------
  const lanes = {};
  function setupLane(id) {
    const cv = $('raceCv' + id);
    lanes[id] = { cv, ctx: cv.getContext('2d'), W: 0, H: 0, S: 60, gy: 0, cam: 2.5 };
  }
  function fit(l) {
    const dpr = window.devicePixelRatio || 1;
    const W = l.cv.clientWidth, H = l.cv.clientHeight;
    if (l.cv.width !== Math.round(W * dpr) || l.cv.height !== Math.round(H * dpr)) { l.cv.width = Math.round(W * dpr); l.cv.height = Math.round(H * dpr); }
    l.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    l.W = W; l.H = H; l.gy = H - 34; l.S = (l.gy - 14) / 4.4;
  }
  function drawLane(id) {
    const l = lanes[id]; if (!l.cv.clientWidth) return;
    fit(l);
    const P = S.plans[id], st = stateAt(P, S.T), c = l.ctx, W = l.W, H = l.H, Sc = l.S;
    const camT = Math.min(Math.max(st.x, W / (2 * Sc)), WORLD_W - W / (2 * Sc));
    l.cam += (camT - l.cam) * 0.15;
    const toS = (x, y) => [(x - l.cam) * Sc + W / 2, l.gy - y * Sc];
    // gökyüzü
    const g = c.createLinearGradient(0, 0, 0, l.gy);
    g.addColorStop(0, '#24130f'); g.addColorStop(0.6, '#6e3321'); g.addColorStop(1, '#b86a44');
    c.fillStyle = g; c.fillRect(0, 0, W, l.gy);
    for (const [pts, par, col] of [[S.scenery.far, 0.25, '#4f2418'], [S.scenery.near, 0.55, '#6c2f1c']]) {
      c.fillStyle = col; c.beginPath(); c.moveTo(0, l.gy);
      for (const [x, h] of pts) c.lineTo((x - l.cam * par) * Sc * 0.9 + W / 2 - 300, l.gy - h * Sc * 0.5);
      c.lineTo(W, l.gy); c.closePath(); c.fill();
    }
    const gg = c.createLinearGradient(0, l.gy, 0, H);
    gg.addColorStop(0, '#8f4226'); gg.addColorStop(1, '#3f1a0f');
    c.fillStyle = gg; c.fillRect(0, l.gy, W, H - l.gy);
    // bitiş çizgisi
    const [fx] = toS(WORLD_W - 1.4, 0);
    // sütunlar ve taşlar
    for (const r of S.rocks) {
      if (r.h > 0) {
        const [x0, yb] = toS(r.x - r.pillarW / 2, 0), [x1] = toS(r.x + r.pillarW / 2, 0), [, yt] = toS(0, r.h);
        const pg = c.createLinearGradient(x0, 0, x1, 0);
        pg.addColorStop(0, '#4f2213'); pg.addColorStop(0.5, '#73331d'); pg.addColorStop(1, '#461d10');
        c.fillStyle = pg; c.beginPath(); c.moveTo(x0, yb); c.lineTo(x0 + (x1 - x0) * 0.1, yt); c.lineTo(x1 - (x1 - x0) * 0.1, yt); c.lineTo(x1, yb); c.closePath(); c.fill();
      }
      if (st.collected.has(r.i)) continue;
      const [x, y] = toS(r.x, r.y), rr = r.r * Sc;
      if (st.missed.has(r.i)) c.globalAlpha = 0.35;
      if (r.type === 'crystal') { c.fillStyle = '#c9f4ff'; c.beginPath(); c.moveTo(x, y - rr * 1.5); c.lineTo(x + rr, y + rr * 0.6); c.lineTo(x - rr, y + rr * 0.6); c.closePath(); c.fill(); }
      else { c.fillStyle = r.type === 'hematite' ? '#4a6fa8' : '#4b3b35'; c.beginPath(); c.arc(x, y, rr, 0, Math.PI * 2); c.fill(); }
      c.globalAlpha = 1;
    }
    // rover
    const x = st.x;
    for (const w of [-0.6, 0, 0.6]) { const [wx, wy] = toS(x + w, 0.16); c.fillStyle = '#1b1b20'; c.beginPath(); c.arc(wx, wy, 0.16 * Sc, 0, Math.PI * 2); c.fill(); }
    const [bx0, by0] = toS(x - 0.8, 0.82);
    c.fillStyle = '#e4ded5'; roundRect(c, bx0, by0, 1.6 * Sc, 0.42 * Sc, 6); c.fill();
    c.fillStyle = COLORS[id]; c.fillRect(bx0 + 6, by0 + 0.42 * Sc - 8, 1.6 * Sc - 12, 4);
    c.fillStyle = '#111'; c.font = '700 13px -apple-system, system-ui'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(id, bx0 + 0.3 * Sc, by0 + 0.2 * Sc);
    // kol
    const base = [x + BASE_DX, BASE_H];
    const pts = IK.jointPoints(st.theta, L).map(([px, py]) => toS(base[0] + px, base[1] + py));
    c.lineCap = 'round'; c.lineJoin = 'round';
    [9, 7, 5.5].forEach((w, i) => { c.strokeStyle = '#ddd6cb'; c.lineWidth = w; c.beginPath(); c.moveTo(...pts[i]); c.lineTo(...pts[i + 1]); c.stroke(); });
    for (let i = 0; i < 3; i++) { c.fillStyle = COLORS[id]; c.beginPath(); c.arc(pts[i][0], pts[i][1], i ? 5.5 : 7, 0, Math.PI * 2); c.fill(); }
    c.fillStyle = '#fff'; c.beginPath(); c.arc(pts[3][0], pts[3][1], 3.5, 0, Math.PI * 2); c.fill();
    // şok efekti
    if (st.event.type === 'shock') {
      c.fillStyle = `rgba(255,77,109,${0.25 * (1 - st.u)})`; c.fillRect(0, 0, W, H);
    }
    if (st.event.type === 'crash') {
      c.fillStyle = `rgba(192,132,252,${0.3 * (1 - st.u)})`; c.fillRect(0, 0, W, H);
      const [tx, ty] = pts[3]; c.fillStyle = '#c084fc'; c.font = '800 16px -apple-system, system-ui'; c.textAlign = 'center'; c.textBaseline = 'bottom';
      c.fillText('💥 NaN', tx, ty - 10);
    }
    // HUD
    const P2 = S.plans[id];
    const cost = st.t + st.E + st.missed.size * M.MISS_COST;
    const total = S.rocks.filter((r) => !r.trap).length;
    const action = { drive: 'Sürüyor', reach: `Uzanıyor · k = ${st.k ?? 0}${st.raw > M.SHOCK ? ' · ham komut ' + F.short(st.raw) : ''}`, shock: '⚡ Motor şoku, kalibrasyon', crash: '💥 NaN! Kontrolcü yeniden başlıyor', grab: 'Örnek alındı', fail: '✗ Ulaşamadı', stow: 'Kolu katlıyor', skip: 'Erişilemez, atlanıyor', done: '🏁 Bitti' }[st.event.type];
    c.fillStyle = 'rgba(8,8,10,.62)'; roundRect(c, 12, 12, 300, 62, 12); c.fill();
    c.textAlign = 'left'; c.textBaseline = 'top';
    c.fillStyle = COLORS[id]; c.font = '650 13px -apple-system, system-ui';
    c.fillText(`Rover ${id} · ${action}`, 24, 20);
    c.fillStyle = '#e8e8ed'; c.font = '13px ui-monospace, Menlo, monospace';
    c.fillText(`süre ${st.t.toFixed(1)} s   enerji ${st.E.toFixed(1)}   maliyet ${cost.toFixed(1)}`, 24, 42);
    c.textAlign = 'right'; c.font = '650 13px -apple-system, system-ui'; c.fillStyle = '#e8e8ed';
    c.fillText(`${st.collected.size} / ${total} örnek`, 300, 20);
    // ilerleme çubuğu
    const prog = Math.min(1, S.T / P2.end);
    c.fillStyle = 'rgba(255,255,255,.12)'; roundRect(c, 12, H - 14, W - 24, 4, 2); c.fill();
    c.fillStyle = COLORS[id]; roundRect(c, 12, H - 14, Math.max(4, (W - 24) * prog), 4, 2); c.fill();
    if (st.done) {
      c.fillStyle = 'rgba(8,8,10,.55)'; roundRect(c, W - 170, 12, 158, 34, 10); c.fill();
      c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = '650 13px -apple-system, system-ui';
      c.fillText(`🏁 ${P2.end.toFixed(1)} s'de bitti`, W - 91, 29);
    }
  }
  function drawAll() { drawLane('A'); drawLane('B'); updateProgress(); }

  function updateProgress() {
    const A = S.plans.A, B = S.plans.B;
    const costNow = (P) => { const st = stateAt(P, S.T); return st.t + st.E + st.missed.size * M.MISS_COST; };
    const ca = costNow(A), cb = costNow(B);
    const lead = Math.abs(ca - cb) < 0.05 ? 'Başa baş' : ca < cb ? 'Rover A önde' : 'Rover B önde';
    $('raceClock').textContent = `t = ${S.T.toFixed(1)} s`;
    $('raceLead').textContent = `${lead} · anlık maliyet A ${ca.toFixed(1)} / B ${cb.toFixed(1)}`;
  }

  // ------------------------------------------------------------------------
  // Sonuç ekranı
  // ------------------------------------------------------------------------
  let costChart = null;
  function renderResult() {
    const A = S.plans.A, B = S.plans.B;
    const win = Math.abs(A.cost - B.cost) < 1e-9 ? null : A.cost < B.cost ? 'A' : 'B';
    const W_ = win ? S.plans[win] : A, Lz = win ? S.plans[win === 'A' ? 'B' : 'A'] : B;
    const total = S.rocks.filter((r) => !r.trap).length;
    const metric = (label, a, b, fmt, lower = true, unit = '') => {
      const aw = lower ? a < b - 1e-9 : a > b + 1e-9, bw = lower ? b < a - 1e-9 : b > a + 1e-9;
      const mx = Math.max(Math.abs(a), Math.abs(b), 1e-9);
      return `<div class="rm"><div class="rm-k">${label}</div>
        <div class="rm-v"><span class="a ${aw ? 'win' : ''}">${fmt(a)}${unit}</span><span class="b ${bw ? 'win' : ''}">${fmt(b)}${unit}</span></div>
        <div class="rm-bars"><i class="a" style="width:${(100 * Math.abs(a)) / mx}%"></i><i class="b" style="width:${(100 * Math.abs(b)) / mx}%"></i></div></div>`;
    };
    const f1 = (v) => v.toFixed(1), f0 = (v) => String(Math.round(v));
    const why = whyText(win, A, B);
    $('raceResult').innerHTML = `
      <div class="rr-hero">
        <div class="rr-kicker">Yarış sonucu · harita #${S.seed}</div>
        <h2>${win ? `<span style="color:${COLORS[win]}">Rover ${win}</span> kazandı` : 'Berabere'}</h2>
        <p>${win ? `Toplam maliyet <b>${W_.cost.toFixed(1)}</b> ile, rakibinden <b>${(Lz.cost - W_.cost).toFixed(1)}</b> (%${(((Lz.cost - W_.cost) / Lz.cost) * 100).toFixed(0)}) daha verimli.` : 'İki rover da aynı maliyetle bitirdi.'}</p>
      </div>
      <div class="rr-cfgs">
        ${['A', 'B'].map((id) => { const c = S.cfg[id]; return `<div class="rr-cfg ${id.toLowerCase()} ${win === id ? 'winner' : ''}"><b>Rover ${id}</b>
          <span>${methodLabel(c)}</span><span>max_step ${fmtStep(c.step)}</span><span>${boardLabel(c)}</span><span>${c.park === 'edge' ? 'Sınırda dur' : 'Rahat yaklaş'}</span><span>${c.stow ? 'Katlar' : 'Katlamaz'}</span><span>${c.drive === 'turbo' ? 'Turbo' : 'Eko'}</span></div>`; }).join('')}
      </div>
      <div class="rr-grid">
        ${metric('Toplam maliyet', A.cost, B.cost, f1)}
        ${metric('Süre', A.time, B.time, f1, true, ' s')}
        ${metric('Enerji', A.energy, B.energy, f1)}
        ${metric('Toplanan örnek', A.tot.collected, B.tot.collected, (v) => `${v}/${total}`, false)}
        ${metric('IK iterasyonu', A.tot.iters, B.tot.iters, f0)}
        ${metric('Eklem hareketi (rad)', A.tot.motion, B.tot.motion, f1)}
        ${metric('Sürüş mesafesi (m)', A.tot.dist, B.tot.dist, f1)}
        ${A.tot.crashes + B.tot.crashes ? metric('Şok + NaN çökmesi', A.tot.shocks + A.tot.crashes, B.tot.shocks + B.tot.crashes, f0) : metric('Motor şoku', A.tot.shocks, B.tot.shocks, f0)}
      </div>
      <div class="rr-two">
        <div class="rr-panel"><h3>Maliyet zaman içinde</h3><canvas id="raceCostChart"></canvas><p class="muted">Eğim ne kadar dikse rover o anda o kadar pahalı çalışıyor. Ani sıçramalar büyük eklem hareketi ya da motor şoku demek.</p></div>
        <div class="rr-panel"><h3>Maliyet dökümü</h3>${breakdown(A, B)}</div>
      </div>
      <div class="rr-panel"><h3>Neden ${win ? 'Rover ' + win : 'berabere'}?</h3><div class="rr-why">${why}</div></div>
      <div class="rr-panel"><h3>Örnek örnek karşılaştırma</h3>${rockTable(A, B)}</div>
      <div class="rr-opt"><div><b>Bu haritada daha iyisi mümkün müydü?</b><span class="muted"> 240 stratejinin hepsi aynı haritada simüle edilir.</span></div><button class="btn accent" id="raceOptimal">✨ En optimal stratejiyi gör</button></div>
      <div class="rr-actions"><button class="btn" id="raceReplay">Tekrar izle</button><button class="btn" id="raceSwap">Ayarları değiştir</button><button class="btn primary" id="raceAgain">Yeni haritada yarış</button></div>`;
    $('raceOptimal').onclick = showOptimal;
    $('raceReplay').onclick = () => { $('raceResult').hidden = true; S.T = 0; S.phase = 'run'; S.paused = false; syncSpeed(); window.scrollTo({ top: 0, behavior: 'smooth' }); };
    $('raceSwap').onclick = () => { back(); window.scrollTo({ top: 0, behavior: 'smooth' }); };
    $('raceAgain').onclick = () => { newMap(); start(); window.scrollTo({ top: 0, behavior: 'smooth' }); };

    costChart = new LineChart($('raceCostChart'), { xLabel: 'süre (s)', xInt: false });
    const series = (P) => {
      const pts = []; const end = P.end, n = 160;
      for (let i = 0; i <= n; i++) { const T = (end * i) / n; const st = stateAt(P, T); pts.push([T, st.t + st.E + st.missed.size * M.MISS_COST]); }
      return pts;
    };
    costChart.setData({ series: [
      { name: 'Rover A', color: COLORS.A, points: series(A), markers: false },
      { name: 'Rover B', color: COLORS.B, points: series(B), markers: false },
    ] });
  }

  function breakdown(A, B) {
    const rows = [
      ['Sürüş süresi', 'drive', 's'], ['Kol süresi (IK)', 'arm', 's'], ['Katlama süresi', 'stow', 's'], ['Şok kalibrasyonu', 'shock', 's'], ['NaN yeniden başlatma', 'crash', 's'],
      ['Sürüş enerjisi', 'driveE', ''], ['Eklem enerjisi', 'armE', ''], ['Katlama enerjisi', 'stowE', ''],
    ];
    const missRow = ['Kaçırılan örnek cezası', A.tot.missed * M.MISS_COST, B.tot.missed * M.MISS_COST];
    const mx = Math.max(...rows.map(([, k]) => Math.max(A.tot[k], B.tot[k])), missRow[1], missRow[2], 1e-9);
    const row = (name, a, b, u) => `<tr><td>${name}</td><td class="num">${a.toFixed(1)}${u}</td><td><div class="bb"><i class="a" style="width:${(100 * a) / mx}%"></i></div></td>
      <td class="num">${b.toFixed(1)}${u}</td><td><div class="bb"><i class="b" style="width:${(100 * b) / mx}%"></i></div></td></tr>`;
    return `<table class="rr-table"><tr><th>Kalem</th><th colspan="2" class="a">Rover A</th><th colspan="2" class="b">Rover B</th></tr>
      ${rows.map(([n, k, u]) => row(n, A.tot[k], B.tot[k], u ? ' ' + u : '')).join('')}
      ${row(missRow[0], missRow[1], missRow[2], '')}
      <tr class="sum"><td>Toplam maliyet</td><td class="num" colspan="2">${A.cost.toFixed(1)}</td><td class="num" colspan="2">${B.cost.toFixed(1)}</td></tr></table>
      <p class="muted">Maliyet = süre (s) + enerji + kaçırılan örnek × ${M.MISS_COST}. Her iterasyon ${M.T_ITER} s kontrol süresi + ‖Δθ‖/${M.OMEGA} s hareket süresi alır; eklem enerjisi = Σ‖Δθ‖.</p>`;
  }

  function rockTable(A, B) {
    const rows = S.rocks.slice().sort((a, b) => a.x - b.x).map((r, idx) => {
      const a = A.perRock.find((p) => p.rock.i === r.i), b = B.perRock.find((p) => p.rock.i === r.i);
      const cell = (p) => (!p ? '—' : p.skipped ? '<span class="muted">atlandı (erişilemez)</span>'
        : p.nan ? `<span class="neg">💥 NaN</span> · ${p.iters} it · ${p.time.toFixed(1)} s`
        : `${p.success ? '✓' : '✗'} ${p.iters} it · ${p.motion.toFixed(1)} rad · ${p.time.toFixed(1)} s${p.shock ? ' · <span class="neg">⚡ şok</span>' : ''}`);
      const kind = r.trap ? 'Zirve (erişilemez)' : r.h === 0 ? 'Zemin' : r.h > 2.4 ? 'Yüksek sütun' : 'Orta sütun';
      return `<tr><td>${idx + 1}</td><td>${kind}<span class="muted"> · yükseklik ${(r.y - BASE_H).toFixed(2)}</span></td><td class="num">${cell(a)}</td><td class="num">${cell(b)}</td></tr>`;
    }).join('');
    return `<table class="rr-table"><tr><th>#</th><th>Örnek</th><th class="a">Rover A</th><th class="b">Rover B</th></tr>${rows}</table>`;
  }

  function whyText(win, A, B) {
    if (!win) return 'İki rover aynı toplam maliyetle bitirdi.';
    const Wp = S.plans[win], Lp = S.plans[win === 'A' ? 'B' : 'A'], Lid = win === 'A' ? 'B' : 'A';
    const items = [
      ['sürüş', Lp.tot.drive + Lp.tot.driveE - Wp.tot.drive - Wp.tot.driveE],
      ['kol hareketi (IK süresi + eklem enerjisi)', Lp.tot.arm + Lp.tot.armE - Wp.tot.arm - Wp.tot.armE],
      ['kol katlama', Lp.tot.stow + Lp.tot.stowE - Wp.tot.stow - Wp.tot.stowE],
      ['motor şoku', Lp.tot.shock - Wp.tot.shock],
      ['NaN çökmesi (yeniden başlatma)', Lp.tot.crash - Wp.tot.crash],
      ['kaçırılan örnekler', (Lp.tot.missed - Wp.tot.missed) * M.MISS_COST],
    ].sort((a, b) => b[1] - a[1]);
    const out = [];
    out.push(`Fark en çok <b>${items[0][0]}</b> kaleminden geldi: Rover ${Lid} bu kalemde <b>${items[0][1].toFixed(1)}</b> daha fazla maliyet ödedi.`);
    if (items[1][1] > 1) out.push(`İkinci büyük fark: <b>${items[1][0]}</b> (${items[1][1].toFixed(1)}).`);
    const cl = S.cfg[Lid], cw = S.cfg[win];
    if (Lp.tot.shocks > Wp.tot.shocks) out.push(`Rover ${Lid} ${Lp.tot.shocks} kez motor şoku yaşadı. ${cl.method === 'pinv' ? 'Pseudoinverse, kol düzken 1/σ kazancıyla dev ham komutlar üretir' : cl.method === 'sv' ? 'Uyarlanır yöntemde σ_min ≥ 0.1 iken λ = 0 olduğu için tekilliğe yaklaşırken adımlar yine büyüdü' : cl.method === 'lm' ? 'LM, hata küçükken λ² ≈ b = 0.001 olduğundan neredeyse sönümsüz kaldı' : `λ = ${cl.lam} tekil pozlarda yeterli sönümleme sağlamadı`}${cl.park === 'edge' ? '. "Sınırda dur" stratejisi kolu sık sık düz (tekil) pozlarda çalıştırdı' : ''}.`);
    if (Lp.tot.crashes > Wp.tot.crashes) out.push(`Rover ${Lid} ${Lp.tot.crashes} kez <b>NaN</b> üretti. STM32F4 float32 ile hesap yapıyor ve PINV'i Jᵀ(JJᵀ)⁻¹ kapalı formülüyle çözüyor; kol neredeyse düzken det = ac − b² float32'de 0'a yuvarlandı. Her çöküş 2 s yeniden başlatma ve kaçan bir örnek demek. Aynı kartta DLS bu hatayı yapmaz.`);
    if (Lp.tot.motion > 1.5 * Wp.tot.motion) out.push(`Rover ${Lid}'${Lid === 'A' ? 'nın' : 'nin'} eklemleri toplam ${Lp.tot.motion.toFixed(1)} rad döndü, kazananınki ${Wp.tot.motion.toFixed(1)} rad. ${!Number.isFinite(cl.step) ? 'Sınırsız max_step, ham adımların olduğu gibi uygulanmasına ve kolun hedefi aşıp geri dönmesine yol açtı.' : 'Büyük açı değişimleri hız kazandırsa da enerji ve hareket süresi olarak geri ödendi.'}`);
    if (Lp.tot.iters > 1.5 * Wp.tot.iters) out.push(`Rover ${Lid} ${Lp.tot.iters} IK iterasyonu yaptı (kazanan ${Wp.tot.iters}). ${cl.method === 'dls' && cl.lam >= 0.5 ? `Büyük λ (${cl.lam}) sağlıklı pozlarda bile adımları kısalttı: her adımda hatanın yalnızca σ²/(σ²+λ²) kadarı düzeltilir.` : cl.step <= 0.2 ? `Küçük max_step (${cl.step}) her iterasyonda az ilerlemeye zorladı.` : ''}`);
    if (Math.abs(Lp.tot.dist - Wp.tot.dist) > 3) out.push(`Sürüş mesafesi: Rover A ${A.tot.dist.toFixed(1)} m, Rover B ${B.tot.dist.toFixed(1)} m. ${cw.park !== cl.park ? '"Rahat yaklaş" daha çok sürer ama kolu sağlıklı tutar; "Sınırda dur" az sürer ama kolu tekilliğe iter.' : ''}`);
    if (cw.drive !== cl.drive) out.push(`Sürüş modu farklıydı: turbo süreyi yarıya indirir ama mesafe başına enerjiyi ikiye katlar.`);
    out.push(`<span class="muted">Not: Bu bir eğitsel maliyet modelidir. Her uzanma laboratuvardaki aynı IK çözücüsüyle gerçekten hesaplandı.</span>`);
    return out.map((x) => `<p>${x}</p>`).join('');
  }


  // ------------------------------------------------------------------------
  // En optimal strateji: tüm birleşimleri aynı haritada simüle et
  // ------------------------------------------------------------------------
  const DIMS = {
    solver: [{ method: 'pinv', lam: 0.1 }, ...LAMS.map((l) => ({ method: 'dls', lam: l })), { method: 'sv', lam: 0.1 }, { method: 'lm', lam: 0.1 }],
    step: STEPS, park: ['near', 'edge'], stow: [false, true], drive: ['eco', 'turbo'],
  };
  const keyOf = (c) => [c.method, c.method === 'dls' ? c.lam : '-', c.step, c.park, c.stow, c.drive].join('|');
  const descr = (c) => `${methodLabel(c)} · max_step ${fmtStep(c.step)} · ${c.park === 'edge' ? 'sınırda dur' : 'rahat yaklaş'} · ${c.stow ? 'katlar' : 'katlamaz'} · ${c.drive === 'turbo' ? 'turbo' : 'eko'}`;
  let optCache = null;

  function searchOptimal() {
    if (optCache && optCache.seed === S.seed) return optCache;
    const all = [];
    for (const sv of DIMS.solver) for (const step of DIMS.step) for (const park of DIMS.park) for (const stow of DIMS.stow) for (const drive of DIMS.drive) {
      const cfg = { method: sv.method, lam: sv.lam, step, park, stow, drive };
      all.push({ cfg, p: plan(cfg) });
    }
    all.sort((a, b) => a.p.cost - b.p.cost);
    const map = new Map(all.map((x) => [keyOf(x.cfg), x]));
    optCache = { seed: S.seed, all, map };
    return optCache;
  }

  function showOptimal() {
    const t0 = performance.now();
    const O = searchOptimal();
    const ms = performance.now() - t0;
    const best = O.all[0], A = S.plans.A, B = S.plans.B;
    const rankOf = (cfg) => 1 + O.all.findIndex((x) => keyOf(x.cfg) === keyOf(cfg));
    const bc = best.cfg;
    // Duyarlılık: optimalden tek bir ayar değişirse maliyet ne olur?
    const variants = [];
    const tryCfg = (label, cfg) => { const x = O.map.get(keyOf(cfg)); if (x && keyOf(cfg) !== keyOf(bc)) variants.push({ label, d: x.p.cost - best.p.cost, x }); };
    for (const sv of DIMS.solver) tryCfg(`Çözücü → ${methodLabel(sv)}`, { ...bc, method: sv.method, lam: sv.lam });
    for (const st of DIMS.step) tryCfg(`max_step → ${fmtStep(st)}`, { ...bc, step: st });
    tryCfg(`Park → ${bc.park === 'edge' ? 'rahat yaklaş' : 'sınırda dur'}`, { ...bc, park: bc.park === 'edge' ? 'near' : 'edge' });
    tryCfg(`Katlama → ${bc.stow ? 'katlamaz' : 'her seferinde katlar'}`, { ...bc, stow: !bc.stow });
    tryCfg(`Sürüş → ${bc.drive === 'eco' ? 'turbo' : 'eko'}`, { ...bc, drive: bc.drive === 'eco' ? 'turbo' : 'eco' });
    variants.sort((a, b) => b.d - a.d);
    const maxD = Math.max(...variants.map((v) => v.d), 1e-9);
    const worst = O.all[O.all.length - 1];
    const bar = (v, mx, cls) => `<div class="bb"><i class="${cls}" style="width:${Math.max(2, (100 * v) / mx)}%"></i></div>`;
    const mxCost = Math.max(best.p.cost, A.cost, B.cost);
    const rowFor = (name, P, cfg, cls) => `<tr><td><b class="${cls}">${name}</b><span class="mdesc">${descr(cfg)}</span></td><td class="num">${P.cost.toFixed(1)}</td><td>${bar(P.cost, mxCost, cls === 'opt' ? 'o' : cls)}</td><td class="num">${P.time.toFixed(1)} s</td><td class="num">${P.energy.toFixed(1)}</td><td class="num">${rankOf(cfg)}. / ${O.all.length}</td></tr>`;

    // Açıklama
    const why = [];
    const top3 = variants.slice(0, 3);
    why.push(`Optimal strateji maliyeti <b>${best.p.cost.toFixed(1)}</b>. En kötü strateji ${worst.p.cost.toFixed(1)}, yani doğru seçim maliyeti <b>${(worst.p.cost / best.p.cost).toFixed(1)} kat</b> değiştiriyor.`);
    why.push(`Optimalden tek bir ayarı değiştirmenin bedeli (en pahalıdan başlayarak): ${top3.map((v) => `<b>${v.label}</b> +${v.d.toFixed(1)}`).join(', ')}. Yani bu haritada en kritik karar <b>${top3[0].label.split(' →')[0].toLowerCase()}</b>.`);
    const solverD = variants.filter((v) => v.label.startsWith('Çözücü')).map((v) => v.d);
    const solverMax = solverD.length ? Math.max(...solverD) : 0;
    const shockSolver = variants.some((v) => v.label.startsWith('Çözücü') && v.x.p.tot.shocks > best.p.tot.shocks);
    if (solverMax < 2) why.push(`Bu stratejide <b>çözücü seçimi neredeyse fark etmiyor</b>: başka bir çözücüye geçmek en fazla +${solverMax.toFixed(1)} maliyet ekliyor. Rahat yaklaşınca kol bükük ve sağlıklı kalıyor (σ<sub>min</sub> büyük), bu yüzden pinv ve DLS hemen hemen aynı adımları atıyor. Fark yaratan kararlar yukarıdaki listedekiler.`);
    else if (bc.method === 'sv' || bc.method === 'lm') why.push(`Optimal çözücü <b>${methodLabel(bc)}</b>: λ'yı her iterasyonda kendisi seçiyor${bc.method === 'sv' ? ' (kol sağlıklıyken λ = 0, yani pinv kadar hızlı; σ<sub>min</sub> &lt; 0.1 olunca sönümleme devreye giriyor)' : ' (hata büyükken temkinli, hedefe yaklaşınca λ² → b ile hızlı ama doğrusal yakınsıyor)'}. Başka bir çözücüye geçmek en fazla +${solverMax.toFixed(1)} maliyet ekliyor.`);
    else if (bc.method === 'dls') why.push(`Optimal çözücü DLS λ = ${bc.lam}. Başka bir çözücüye geçmek en fazla +${solverMax.toFixed(1)} maliyet ekliyor${shockSolver ? '; bazı çözücüler motor şoku yaşıyor, sönümleme bunu önlüyor' : ''}.`);
    else why.push(`Optimal çözücü pseudoinverse: bu stratejide kol tekil pozlara girmediği için sönümlemeye gerek kalmıyor ve Newton tipi adım en hızlısı (DLS'ye geçmek en fazla +${solverMax.toFixed(1)} ekliyor).`);
    why.push(`max_step = ${fmtStep(bc.step)}: ${Number.isFinite(bc.step) ? (bc.step >= 0.8 ? 'büyük adımlar iterasyon başına 0.06 s\'lik kontrol süresini azaltıyor, ama sınır yine de savrulmayı engelliyor' : 'adım küçük tutulunca kol hedefi aşmıyor ve enerji tasarrufu süre kaybını telafi ediyor') : 'bu haritada ham adımlar zaten küçük kaldığı için sınıra gerek olmadı'}.`);
    why.push(`${bc.park === 'near' ? '"Rahat yaklaş" biraz daha fazla sürüş demek ama kolu bükük ve sağlıklı tutuyor.' : '"Sınırda dur" sürüşten tasarruf ediyor; seçilen çözücü tekil pozları idare edebildiği için bu bir kazanç.'} ${bc.stow ? 'Her seferinde katlamak bir sonraki uzanmayı güvenli pozdan başlatıyor.' : 'Kolu katlamamak gereksiz hareketten kaçınıyor.'} ${bc.drive === 'eco' ? 'Eko sürüş: turbonun kazandırdığı süre, harcadığı fazladan enerjiye değmiyor.' : 'Turbo: kazanılan süre fazladan enerjiden daha değerli.'}`);
    const winnerId = A.cost <= B.cost ? 'A' : 'B';

    $('raceOptBody').innerHTML = `
      <h2>✨ En optimal strateji</h2>
      <p class="lead">Bu haritadaki ${O.all.length} stratejinin hepsi gerçek IK çözümleriyle simüle edildi (${ms.toFixed(0)} ms). Kazanan, olası en düşük toplam maliyete sahip strateji.</p>
      <div class="opt-hero"><div class="opt-badge">#1</div><div><div class="opt-title">${descr(bc)}</div>
        <div class="opt-sub">maliyet <b>${best.p.cost.toFixed(1)}</b> · süre ${best.p.time.toFixed(1)} s · enerji ${best.p.energy.toFixed(1)} · ${best.p.tot.iters} iterasyon · ${best.p.tot.motion.toFixed(1)} rad · ${best.p.tot.shocks} şok</div></div></div>
      <h3><span class="num">1</span>Senin roverların ile karşılaştırma</h3>
      <table class="rr-table"><tr><th>Strateji</th><th>maliyet</th><th style="width:28%"></th><th>süre</th><th>enerji</th><th>sıra</th></tr>
        ${rowFor('Optimal', best.p, bc, 'opt')}${rowFor('Rover A', A, S.cfg.A, 'a')}${rowFor('Rover B', B, S.cfg.B, 'b')}</table>
      <h3><span class="num">2</span>Neden optimal?</h3>${why.map((x) => `<p>${x}</p>`).join('')}
      <h3><span class="num">3</span>Duyarlılık: tek bir ayarı değiştirirsek</h3>
      <table class="rr-table"><tr><th>Değişiklik</th><th>ek maliyet</th><th style="width:40%"></th></tr>
        ${variants.map((v) => `<tr><td>${v.label}</td><td class="num">+${v.d.toFixed(1)}</td><td>${bar(v.d, maxD, 'neg')}</td></tr>`).join('')}</table>
      <h3><span class="num">4</span>En iyi 10 strateji</h3>
      <table class="rr-table"><tr><th>#</th><th>Strateji</th><th>maliyet</th><th>süre</th><th>enerji</th><th>şok</th></tr>
        ${O.all.slice(0, 10).map((x, i) => `<tr><td>${i + 1}</td><td>${descr(x.cfg)}</td><td class="num">${x.p.cost.toFixed(1)}</td><td class="num">${x.p.time.toFixed(1)}</td><td class="num">${x.p.energy.toFixed(1)}</td><td class="num">${x.p.tot.shocks}</td></tr>`).join('')}</table>
      <div class="explain-foot"><button class="btn" id="raceOptClose">Kapat</button><button class="btn primary" id="raceOptRace">Optimal'i Rover ${winnerId}'ya karşı yarıştır</button></div>`;
    $('raceOptModal').hidden = false;
    $('raceOptModal').querySelector('.modal-card').scrollTop = 0;
    $('raceOptClose').onclick = () => { $('raceOptModal').hidden = true; };
    $('raceOptRace').onclick = () => {
      const rival = { ...S.cfg[winnerId] };
      S.cfg.A = { ...bc }; S.cfg.B = rival;
      renderCfg('A'); renderCfg('B');
      $('raceOptModal').hidden = true;
      start(); window.scrollTo({ top: 0, behavior: 'smooth' });
    };
  }

  // ------------------------------------------------------------------------
  let lastT = performance.now();
  function loop(now) {
    const dt = Math.max(0, Math.min(0.05, (now - lastT) / 1000));
    lastT = now;
    if ($('tab-race').classList.contains('active') && S.plans && (S.phase === 'run' || S.phase === 'result')) {
      if (S.phase === 'run' && !S.paused) {
        S.T += dt * S.speed;
        if (S.T >= Math.max(S.plans.A.end, S.plans.B.end)) finish();
      }
      drawAll();
    }
    requestAnimationFrame(loop);
  }

  function init() {
    setupLane('A'); setupLane('B');
    newMap();
    renderCfg('A'); renderCfg('B');
    $('cfgA').addEventListener('click', (e) => onCfgClick('A', e));
    $('cfgB').addEventListener('click', (e) => onCfgClick('B', e));
    $('raceNewMap').addEventListener('click', () => newMap());
    $('raceStart').addEventListener('click', start);
    $('raceBack').addEventListener('click', back);
    $('raceSkip').addEventListener('click', finish);
    $('racePause').addEventListener('click', () => { S.paused = !S.paused; syncSpeed(); });
    $('raceSpeed').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { S.speed = +b.dataset.v; syncSpeed(); } });
    $('raceOptModal').addEventListener('click', (e) => { if (e.target.id === 'raceOptModal') $('raceOptModal').hidden = true; });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('raceOptModal').hidden = true; });
    requestAnimationFrame(loop);
  }

  root.Race = { init, _S: S, _plan: plan, _newMap: newMap, _searchOptimal: searchOptimal, _showOptimal: showOptimal, _start: start, _finish: finish, _stateAt: stateAt };
})(window);
