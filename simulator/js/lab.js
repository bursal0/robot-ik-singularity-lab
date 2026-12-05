/* ==========================================================================
 * LABORATUVAR — iki yöntemi aynı problemde yan yana çalıştırır,
 * her iterasyonu adım adım gösterir ve sonuçları sade dille özetler.
 * ========================================================================== */
(function (root) {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const L = IK.DEFAULT_LENGTHS;
  const COLORS = { pinv: '#ff7a4d', dls: '#27c4a8' };
  const MAX_STEPS = [0.05, 0.1, 0.2, 0.4, 0.8, 1.6, 3.2, Infinity];
  const NAMES = { pinv: 'Pseudoinverse', dls: 'DLS' };
  // Sağ kolun yöntemi: sabit λ'lı DLS ya da λ'yı kendisi seçen iki uyarlanır yöntem
  const RNAMES = { dls: 'DLS', sv: 'Uyarlanır', lm: 'LM' };
  const RLOC = { dls: "DLS'de", sv: "Uyarlanır'da", lm: "LM'de" }; // bulunma eki
  const RLONG = { dls: 'DLS', sv: 'Uyarlanır sönümleme', lm: 'Levenberg–Marquardt' };

  const SCENARIOS = [
    { id: 'A', name: 'Normal hedef', desc: 'Kol rahatça erişiyor', th: [0, 60, -30], target: [1.5, 1.2],
      note: 'A · Normal hedef: kol bükük ve hedef rahat erişimde. Elips geniş, yani kol her yönde hareket edebiliyor.' },
    { id: 'B', name: 'Tekilliğe yakın', desc: 'Kol neredeyse düz (θ₂ = θ₃ = 0.1°)', th: [0, 0.1, 0.1], targetOffset: [-0.05, 0.05],
      note: 'B · Tekilliğe yakın: kol neredeyse düz, σ₂ ≈ 0.0016. Pseudoinverse kartındaki kesikli hayalet kola dikkat et.' },
    { id: 'T', name: 'Tam tekil', desc: 'Kol tamamen düz (0°, 0°, 0°)', th: [0, 0, 0], target: [1.8, 0.5],
      note: 'T · Tam tekil başlangıç: σ₂ = 0. Pseudoinverse kayıp yönü tamamen atar; kol önce döner, sonra bükülür.' },
    { id: 'C', name: 'Erişilemez', desc: '(3, 1) erişim dışında', th: [0, 60, -30], target: [3, 1],
      note: 'C · Erişilemeyen hedef: sıfır hata imkânsız, en küçük olası hata √10 − 2.4 ≈ 0.762.' },
    { id: 'S', name: 'Sınır hedefi', desc: '(2.35, 0.1) erişimin %98\'i', th: [0, 60, -30], target: [2.35, 0.1],
      note: 'S · Sınır hedefi: hedefe ulaşmak için kol neredeyse düzleşmek zorunda. Tekillik grafiğini izle.' },
    { id: 'N', name: 'NaN avı', desc: 'STM32F4 (float32) + gömülü PINV, kol 0.001° bükük', th: [25, 0.001, 0.001], target: [1.875, 1.414],
      hw: { board: 'f4', fmt: 'f32', impl: 'closed', enc: 'ideal' },
      note: 'N · NaN avı: ucuz bir kart (STM32F4, float32) ve 2×2 kapalı formüllü gömülü PINV. Kol neredeyse düz olduğu için det = ac − b² float32\'de tam 0\'a yuvarlanıyor → NaN. Aynı kart ve aynı işlem sayısıyla DLS sorunsuz.' },
  ];

  const st = {
    theta0Deg: [0, 60, -30], target: [1.5, 1.2],
    lam: 0.1, rMethod: 'dls', eps: 0.1, lamMax: 0.5, bLM: 1e-3, maxStepIdx: 2, tolExp: -4, maxIter: 150,
    view: { ellipse: true, ghost: true, trail: true, err: true, meter: true, angles: false },
    t: 0, playing: false, speed: 4, microMethod: 'pinv',
    scenario: 'A', note: null, dragging: false, an: 'err',
    microOpen: new Set([5]),
    hw: { board: 'pc', fmt: 'f64', impl: 'svd', enc: 'ideal' },
  };
  // ------------------------------------------------------------------------
  // Donanım: varsayılan (Bilgisayar · float64 · SVD · ideal sensör) yolunda
  // her şey eskisi gibi IK.solve ile çalışır; Python karşılaştırma testleri aynı kalır.
  // ------------------------------------------------------------------------
  const PC = { id: 'pc', name: 'Bilgisayar (Colab)', chip: 'x86-64', mhz: 3000, fpu: 'f64', formats: ['f64', 'f32', 'f16'], note: 'Projenin bütün sonuçları bu ayarla üretildi.' };
  const hwBoard = () => (st.hw.board === 'pc' ? PC : HW.board(st.hw.board));
  const hwBits = () => HW.encoder(st.hw.enc).bits;
  const hwActive = () => st.hw.fmt !== 'f64' || st.hw.impl !== 'svd' || Number.isFinite(hwBits());
  function solveL(method, th0, target, opts) {
    if (!hwActive()) return IK.solve(method, th0, target, L, opts);
    return HW.solve(method, th0, target, L, { ...opts, fmt: st.hw.fmt, impl: st.hw.impl, encoderBits: hwBits() });
  }
  let res = null, tMax = 0, version = 0;
  const views = {}, charts = {};
  let lastMicroKey = '', lastLamKey = '', lastAnKey = '';

  const maxStep = () => MAX_STEPS[st.maxStepIdx];
  const tol = () => 10 ** st.tolExp;
  const theta0 = () => st.theta0Deg.map(IK.rad);
  const kNow = () => Math.floor(Math.min(st.t, tMax));
  const adaptive = () => st.rMethod !== 'dls';
  /** Sağ kolun çözücü seçenekleri (λ veya ε, λ_max, b). */
  const rOpts = () => ({ damping: st.lam, eps: st.eps, lamMax: st.lamMax, b: st.bLM });
  /** Sağ kol için kısa etiket: "DLS (λ = 0.1)", "Uyarlanır (ε = 0.1)" ... */
  const rLabel = () => (st.rMethod === 'dls' ? `DLS (λ = ${F.short(st.lam)})` : st.rMethod === 'sv' ? `Uyarlanır (ε = ${F.short(st.eps)}, λ<sub>max</sub> = ${F.short(st.lamMax)})` : `LM (b = ${F.sci(st.bLM, 1)})`);
  const rCsv = () => (st.rMethod === 'dls' ? `dls_${st.lam}` : st.rMethod === 'sv' ? `sv_eps${st.eps}_lmax${st.lamMax}` : `lm_b${st.bLM}`);

  // ------------------------------------------------------------------------
  function recompute() {
    const opts = { tol: tol(), maxIter: st.maxIter, maxStep: maxStep() };
    res = {
      pinv: solveL('pinv', theta0(), st.target, opts),
      dls: solveL(st.rMethod, theta0(), st.target, { ...opts, ...rOpts() }),
    };
    NAMES.dls = RNAMES[st.rMethod];
    D = `<span class="c-dls">${RNAMES[st.rMethod]}</span>`;
    res.pinv.stats = IK.motionStats(res.pinv);
    res.dls.stats = IK.motionStats(res.dls);
    version++;
    tMax = Math.max(res.pinv.thetaHistory.length, res.dls.thetaHistory.length) - 1;
    lastMicroKey = lastLamKey = lastAnKey = '';
    $('pbScrub').max = Math.max(tMax, 0.001);
    $('kMax').textContent = tMax;
    updateFooters();
    updateInsight();
    updateChartsData();
  }

  function stateAt(r, t) {
    const H = r.thetaHistory, n = H.length - 1;
    const tt = Math.max(0, Math.min(t, n));
    const i = Math.floor(tt), f = tt - i;
    let theta = H[Math.min(i, n)];
    if (i < n && f > 0) theta = H[i].map((v, j) => v + (H[i + 1][j] - v) * f);
    return { theta, k: Math.min(i, n), n, done: t >= n };
  }

  // ------------------------------------------------------------------------
  // Kollar
  // ------------------------------------------------------------------------
  function renderArms() {
    for (const m of ['pinv', 'dls']) {
      const r = res[m];
      const s = stateAt(r, st.t);
      const step = r.steps[s.k];
      const trail = r.thetaHistory.slice(0, s.k + 1).map((th) => IK.fk(th, L));
      trail.push(IK.fk(s.theta, L));
      const p = IK.fk(s.theta, L);
      const err = IK.norm2([st.target[0] - p[0], st.target[1] - p[1]]);
      const S = IK.svd(IK.jacobian(s.theta, L));
      views[m].render({
        L, theta: s.theta, target: st.target, trail,
        ghostTheta: step && !s.done ? step.theta.map((v, j) => v + step.raw[j]) : null,
        svd: S, hud: [],
        stepInfo: st.view.meter && step && !s.done ? { raw: step.rawNorm, maxStep: maxStep() } : null,
        showEllipse: st.view.ellipse, showGhost: st.view.ghost, showTrail: st.view.trail,
        showErr: st.view.err, showAngles: st.view.angles,
      });
      const sigCls = S.s2 < 0.01 ? 'bad' : S.s2 < 0.1 ? 'warn' : '';
      $('chips-' + m).innerHTML = [
        `<span class="chipv"><i>k</i>${s.k}</span>`,
        m === 'dls' ? (adaptive()
          ? `<span class="chipv ${step && !s.done && step.lam > 0 ? 'warn' : ''}" data-tip="Bu iterasyonda yöntemin kendi seçtiği sönümleme λ_k${st.rMethod === 'sv' ? ' (σ_min ≥ ε ise 0: saf pseudoinverse)' : ' = √(½‖e‖² + b)'}"><i>λ<sub>k</sub></i>${step && !s.done ? F.short(step.lam) : '–'}</span>`
          : `<span class="chipv" data-tip="DLS sönümleme katsayısı"><i>λ</i>${F.short(st.lam)}</span>`) : '',
        `<span class="chipv ${err < tol() ? 'good' : ''}"><i>‖e‖</i>${F.short(err)}</span>`,
        `<span class="chipv ${sigCls}" data-tip="En küçük tekil değer: 0'a yaklaştıkça kol tekilliğe yaklaşır"><i>σ<sub>min</sub></i>${F.short(S.s2)}</span>`,
        `<span class="chipv ${sigCls}" data-tip="Koşul sayısı κ = σ₁/σ₂: büyüdükçe problem kötü koşullu"><i>κ</i>${S.cond === Infinity ? '∞' : F.short(S.cond)}</span>`,
      ].join('');
      const b = $('badge-' + m);
      if (!s.done) { b.className = 'badge run'; b.textContent = `çalışıyor · ${s.k}/${s.n}`; }
      else if (r.success) { b.className = 'badge ok'; b.textContent = '✓ yakınsadı'; }
      else { b.className = 'badge fail'; b.textContent = `✗ ${reasonTr(r.terminationReason)}`; }
    }
    $('kNow').textContent = kNow();
    $('pbScrub').value = st.t;
    $('pbPlay').textContent = st.playing ? '❚❚' : '▶︎';
  }

  function reasonTr(r) {
    return { max_iter: 'max_iter doldu', non_finite_step: 'sonlu olmayan adım', pinv_failed: 'pinv hatası', linear_solve_failed: 'çözüm hatası', converged: 'yakınsadı',
      nan_command: '💥 NaN komutu', sensor_stop: 'sensöre göre vardı, gerçekte değil' }[r] || r;
  }

  function updateFooters() {
    for (const m of ['pinv', 'dls']) {
      const r = res[m], S = r.stats;
      $('foot-' + m).innerHTML = r.terminationReason === 'nan_command'
        ? `<span style="color:#c084fc"><b>💥 ${r.nanAt}. iterasyonda NaN.</b></span> det = ac − b² ${HW.FORMATS[r.fmt].name}'de 0'a yuvarlandı; motora "sayı değil" komutu giderdi. Kol olduğu yerde kaldı.`
        : r.sensorStop ? `<b>${r.iterations}</b> iterasyonda sensöre göre vardı, ama gerçek hata <b>${F.sci(r.finalError, 3)}</b> (≥ tol). Encoder çözünürlüğü tol'den kaba.`
        : r.success
        ? `<b>${r.iterations}</b> iterasyonda yakınsadı · en büyük ham adım <b>${F.sci(S.maxRawStep, 3)}</b> rad · toplam hareket <b>${F.sci(S.totalJointMotion, 3)}</b> rad`
        : `<b>${r.iterations}</b> iterasyonda <span style="color:var(--danger)">yakınsamadı</span> · son hata <b>${F.sci(r.finalError, 3)}</b> · toplam hareket <b>${F.sci(S.totalJointMotion, 3)}</b> rad`;
    }
    $('dlsHeadName').textContent = RNAMES[st.rMethod];
    $('dlsHeadLam').textContent = { dls: 'Δθ = Jᵀ(JJᵀ+λ²I)⁻¹e', sv: 'λ² = λmax²(1−(σmin/ε)²)', lm: 'λ² = ½‖e‖² + b' }[st.rMethod];
    $('microSegR').textContent = RNAMES[st.rMethod];
    const ld = res.dls.lambdaHistory || [];
    const nz = ld.filter((x) => x > 0).length;
    $('rMethodNote').innerHTML = st.rMethod === 'dls'
      ? 'λ her iterasyonda <b>sabit</b>. Küçük λ tekillikte zayıf kalır, büyük λ sağlıklı pozda yavaşlatır.'
      : st.rMethod === 'sv'
        ? `σ<sub>min</sub> ≥ ε iken λ = 0 (pinv kadar hızlı), altına inince λ yumuşakça büyür. Bu çözümde <b>${ld.length}</b> iterasyondan <b>${nz}</b> tanesinde sönümleme devredeydi${nz ? `, en büyük λ<sub>k</sub> = <b>${F.short(Math.max(...ld))}</b>` : ''}.`
        : `Hata büyükken temkinli; hedefe yaklaşınca λ² → b olur ve λ = √b ≈ 0.03 olan bir DLS gibi, çok küçük bir oranla doğrusal yakınsar. Bu çözümde λ<sub>k</sub>: <b>${ld.length ? F.short(ld[0]) : '–'}</b> → <b>${ld.length ? F.short(ld[ld.length - 1]) : '–'}</b>.`;
  }

  // ------------------------------------------------------------------------
  // Özet şeridi: bu deneyde ne oldu, kim kazandı?
  // ------------------------------------------------------------------------
  const P = '<span class="c-pinv">Pseudoinverse</span>';
  let D = '<span class="c-dls">DLS</span>';

  function updateInsight() {
    const p = res.pinv, d = res.dls, ri = IK.reachInfo(st.target, L);
    const sc = SCENARIOS.find((s) => s.id === st.scenario);
    $('scenarioNote').textContent = st.note || (sc ? sc.note : 'Serbest deney: hedef ve parametreleri sen seçtin.');
    const parts = [];
    if (!ri.reachable) {
      parts.push(`Hedef erişim dışında, bu yüzden iki yöntem de sıfır hataya ulaşamaz (en küçük olası hata <b>${F.fix(ri.minPossibleError, 3)}</b>).`);
      parts.push(`Son hatalar: ${P} <b>${F.fix(p.finalError, 4)}</b>, ${D} <b>${F.fix(d.finalError, 4)}</b>.`);
    } else if (p.success && d.success) {
      if (p.iterations === d.iterations) parts.push(`İki yöntem de <b>${p.iterations}</b> iterasyonda yakınsadı.`);
      else {
        const [fa, fb] = p.iterations < d.iterations ? [P, D] : [D, P];
        parts.push(`İki yöntem de yakınsadı. ${fa} <b>${Math.min(p.iterations, d.iterations)}</b>, ${fb} <b>${Math.max(p.iterations, d.iterations)}</b> iterasyon sürdü.`);
      }
    } else if (p.success !== d.success) {
      const [ok, bad] = p.success ? [p, d] : [d, p];
      parts.push(`${p.success ? P : D} <b>${ok.iterations}</b> iterasyonda yakınsadı, ${p.success ? D : P} ise <span class="bad">${bad.iterations} iterasyonda yakınsayamadı</span>${!p.success ? '' : st.rMethod === 'dls' && st.lam >= 0.5 ? ' (λ büyük: adımlar fazla sönümlendi)' : ''}.`);
    } else parts.push(`<span class="bad">İki yöntem de ${st.maxIter} iterasyonda yakınsamadı.</span>`);

    const isNaN_ = (r) => r.terminationReason === 'nan_command';
    const rp = isNaN_(p) ? Infinity : p.stats.maxRawStep, rd = isNaN_(d) ? Infinity : d.stats.maxRawStep;
    if (isNaN_(p) || isNaN_(d)) { /* NaN cümlesi yukarıda */ } else if (rp > 3 * rd && rp > 1) parts.push(`Ama pseudoinverse'in en büyük ham adımı <b>${F.sci(rp, 3)} rad</b>, ${D} yönteminkinin <b>${F.short(rp / rd)} katı</b>. Tekillik etkisi bu.`);
    else if (rp > 5) parts.push(`İki yöntem de büyük ham adımlar istedi (en büyük ${F.sci(Math.max(rp, rd), 3)} rad).`);
    if (hwActive()) {
      const nanM = ['pinv', 'dls'].filter((m) => res[m].terminationReason === 'nan_command');
      if (nanM.length) parts.unshift(`<span class="bad">💥 ${nanM.map((m) => (m === 'pinv' ? P : D)).join(' ve ')} NaN üretti</span> (${HW.FORMATS[st.hw.fmt].name}${st.hw.impl === 'closed' ? ', gömülü kapalı form' : ''}).`);
      const sen = ['pinv', 'dls'].filter((m) => res[m].sensorStop);
      if (sen.length) parts.push(`Encoder (${HW.encoder(st.hw.enc).name}) yüzünden ${sen.map((m) => (m === 'pinv' ? P : D)).join(' ve ')} "vardım" dedi ama gerçek hata tol'den büyük.`);
    }
    $('insightSum').innerHTML = parts.join(' ');

    const duel = (label, a, b, fmt, lowerBetter = true) => {
      const eq = a === b || (Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(a)));
      const pw = !eq && (lowerBetter ? a < b : a > b), dw = !eq && !pw;
      return `<div class="duel"><div class="dk">${label}</div><div class="dv"><span class="p ${pw ? 'win' : ''}">${fmt(a)}</span><span class="d ${dw ? 'win' : ''}">${fmt(b)}</span></div>
        <div class="dw">${eq ? 'berabere' : `daha iyi: ${pw ? P : D}`}</div></div>`;
    };
    const itv = (r) => (r.success ? r.iterations : Infinity);
    $('duels').innerHTML = [
      duel('Hız (iterasyon)', itv(p), itv(d), (v) => (v === Infinity ? '✗' : v)),
      duel('En büyük ham adım', rp, rd, (v) => (v === Infinity ? '💥 NaN' : F.short(v))),
      duel('Toplam eklem hareketi', isNaN_(p) ? Infinity : p.stats.totalJointMotion, isNaN_(d) ? Infinity : d.stats.totalJointMotion, (v) => (v === Infinity ? '💥 NaN' : F.short(v))),
    ].join('');
  }

  // ------------------------------------------------------------------------
  // Analiz paneli
  // ------------------------------------------------------------------------
  function updateChartsData() {
    const Pr = res.pinv, Dr = res.dls, k = kNow();
    charts.err.setData({
      series: [
        { name: 'Pseudoinverse', color: COLORS.pinv, points: Pr.errorHistory.map((e, i) => [i, e]) },
        { name: RNAMES[st.rMethod], color: COLORS.dls, points: Dr.errorHistory.map((e, i) => [i, e]) },
      ],
      hlines: [{ y: tol(), label: 'tol', color: '#9aa6bb' }], cursorX: k,
    });
    charts.step.setData({
      series: [
        { name: 'Pseudoinverse', color: COLORS.pinv, points: Pr.rawStepHistory.map((e, i) => [i, e]), highlight: (i) => Pr.rawStepHistory[i] > maxStep() },
        { name: RNAMES[st.rMethod], color: COLORS.dls, points: Dr.rawStepHistory.map((e, i) => [i, e]), highlight: (i) => Dr.rawStepHistory[i] > maxStep() },
      ],
      hlines: Number.isFinite(maxStep()) ? [{ y: maxStep(), label: `max_step = ${maxStep()}`, color: '#ff8aa0' }] : [], cursorX: k,
    });
    const sig = (r) => r.steps.map((s) => [s.k, Math.max(s.svd.s2, 1e-12)]);
    charts.sig.setData({
      series: [
        { name: 'Pseudoinverse', color: COLORS.pinv, points: sig(Pr) },
        { name: RNAMES[st.rMethod], color: COLORS.dls, points: sig(Dr) },
        // Uyarlanır yöntemlerde her iterasyonun λ_k değeri (λ = 0 olan noktalar log ölçekte çizilemez, atlanır)
        ...(adaptive() ? [{ name: 'λ_k (sağ kol)', color: '#ffd166', points: Dr.steps.filter((s) => s.lam > 0).map((s) => [s.k, s.lam]) }] : []),
      ],
      hlines: [{ y: 0.01, label: 'tekillik bölgesi', color: 'rgba(255,77,109,.7)' },
        ...(st.rMethod === 'sv' ? [{ y: st.eps, label: `ε = ${F.short(st.eps)} (sönümleme eşiği)`, color: '#ffd166' }] : [])], cursorX: k,
    });
  }

  function updateCursor() {
    const k = kNow();
    for (const c of [charts.err, charts.step, charts.sig]) { c.data.cursorX = k; c.draw(); }
  }

  /** Seçili iterasyonda tek adımlık λ taraması (Colab Cell 43'ün canlı hâli). */
  let lamSweep = null;
  function updateLambdaChart() {
    const r = res[st.microMethod];
    const s = stateAt(r, st.t);
    const key = `${st.microMethod}|${s.k}|${st.lam}|${version}`;
    if (key === lastLamKey) return;
    lastLamKey = key;
    const th = r.thetaHistory[s.k];
    const p = IK.fk(th, L);
    const e = [st.target[0] - p[0], st.target[1] - p[1]];
    const raw = [], act = [];
    for (let x = -4; x <= 0.0001; x += 0.1) {
      const lam = 10 ** x;
      const ss = IK.singleStep(th, e, L, 'dls', lam);
      raw.push([lam, ss.rawNorm]); act.push([lam, ss.actualError]);
    }
    const sp = IK.singleStep(th, e, L, 'pinv');
    const best = act.reduce((a, b) => (b[1] < a[1] ? b : a));
    lamSweep = { e: IK.norm2(e), best, cur: IK.singleStep(th, e, L, 'dls', st.lam), pinv: sp, k: s.k, m: st.microMethod };
    charts.lam.setData({
      series: [
        { name: 'ham adım ‖Δθ‖', color: COLORS.dls, points: raw, markers: false },
        { name: 'gerçek hata', color: '#ff9f43', points: act, markers: false },
      ],
      hlines: [
        { y: IK.norm2(e), label: `adımdan önceki hata ${F.short(IK.norm2(e))}`, color: '#ffd166' },
        { y: sp.rawNorm, label: `pinv ham adım ${F.short(sp.rawNorm)}`, color: 'rgba(255,122,77,.8)' },
      ],
      vlines: [{ x: st.lam, label: `λ = ${F.short(st.lam)}`, color: '#e7edf6' }],
    });
  }

  const AN_HOW = {
    err: 'Her iterasyondaki uç nokta hatası ‖e<sub>k</sub>‖, log ölçekte. Eğri ne kadar dik inerse yakınsama o kadar hızlıdır. Kesikli çizgi tol: eğri onun altına inince algoritma durur. Grafiğe tıklayınca o iterasyona gidilir.',
    step: 'Çözücünün istediği ham (kırpılmamış) eklem adımı ‖Δθ<sub>ham</sub>‖. Kırmızı kesikli çizgi max_step; üstünde kalan noktalar kırpılmıştır (halkalı noktalar). Çok yüksek tepeler tekilliğin işaretidir.',
    sig: 'Jacobian\'ın en küçük tekil değeri σ<sub>min</sub>. Bu değer, uç noktanın en zor yöndeki hareket kabiliyetidir. 10⁻² altı tekillik bölgesidir: orada 1/σ kazancı patlar. Sağ kolda uyarlanır yöntem seçiliyse sarı noktalar o iterasyonda seçilen λ<sub>k</sub>\'dır.',
    lam: 'Seçili iterasyondaki durumda, farklı λ değerleriyle tek bir ham DLS adımı atılsaydı ne olurdu? Yeşil: adım büyüklüğü. Turuncu: adım uygulandıktan sonraki gerçek hata. Grafiğe tıklayarak λ seçebilirsin.',
    mc: 'Tek bir problem yanıltıcı olabilir. Burada N rastgele problem sabit bir tohumla (seed) üretilir ve iki yöntem aynı problemleri çözer. Sonuçlar ortalama ± standart sapma (n−1) olarak verilir; proje yönergesindeki "birden çok bağımsız koşu" şartı budur. Normal grup: σ<sub>min</sub> &gt; 0.15 olan rastgele başlangıçlar. Yakın tekil: θ₂, θ₃ ∈ [−0.005, 0.005] rad (Colab Cell 46 ile aynı tasarım).',
    table: 'İki yöntemin bu problemdeki tüm ölçümleri. ✓ işareti o satırda daha iyi olan yöntemi gösterir. Süre bu tarayıcıda JavaScript ile ölçülmüştür; Colab süreleriyle doğrudan karşılaştırılmaz.',
  };

  function updateAnalysisText() {
    if (st.an === 'all') return;
    const key = `${st.an}|${version}|${kNow()}|${st.microMethod}`;
    if (key === lastAnKey) return;
    lastAnKey = key;
    $('anHow').innerHTML = AN_HOW[st.an];
    const p = res.pinv, d = res.dls;
    let now = '';
    if (st.an === 'err') {
      const desc = (r, n) => (r.success ? `${n} <b>${r.iterations}</b>. iterasyonda tol altına indi.` : `${n} tol'a inemedi (son hata ${F.sci(r.finalError, 3)}).`);
      const up = (r) => r.errorHistory.findIndex((e, i) => i > 0 && e > r.errorHistory[i - 1] * 1.0001);
      now = `${desc(p, P)} ${desc(d, D)}`;
      const up1 = up(p), up2 = up(d);
      if (up1 > 0) now += ` Pseudoinverse'te hata <b>k = ${up1}</b>'de arttı.`;
      if (up2 > 0) now += ` ${RLOC[st.rMethod]} hata <b>k = ${up2}</b>'de arttı.`;
    } else if (st.an === 'step') {
      const desc = (r, n) => `${n}: ${r.stats.clippedSteps}/${r.iterations} adım kırpıldı, en büyük ham adım <b>${F.sci(r.stats.maxRawStep, 3)}</b> rad${Number.isFinite(maxStep()) && r.stats.maxRawStep > maxStep() ? ` (max_step'in ${F.short(r.stats.maxRawStep / maxStep())} katı)` : ''}.`;
      now = `${desc(p, P)} ${desc(d, D)}`;
    } else if (st.an === 'sig') {
      const s0 = res.pinv.steps[0] ? res.pinv.steps[0].svd.s2 : IK.svd(IK.jacobian(theta0(), L)).s2;
      const exit = (r) => r.steps.findIndex((s) => s.svd.s2 > 0.1);
      now = `Başlangıçta σ<sub>min</sub> = <b>${F.sci(s0, 3)}</b> (${s0 < 0.01 ? 'tekillik bölgesinde' : s0 < 0.1 ? 'tekilliğe yakın' : 'sağlıklı'}).`;
      if (s0 < 0.1) {
        const a = exit(p), b = exit(d);
        now += ` Kol 0.1 üstüne ${P}'ta ${a >= 0 ? `k = ${a}` : 'hiç'}, <span class="c-dls">${RLOC[st.rMethod]}</span> ${b >= 0 ? `k = ${b}` : 'hiç'} çıktı.`;
      }
      const end = (r) => (r.steps.length ? r.steps[r.steps.length - 1].svd.s2 : s0);
      now += ` Son adımda σ<sub>min</sub>: ${P} ${F.sci(end(p), 2)}, ${D} ${F.sci(end(d), 2)}.`;
      if (adaptive()) {
        const ld = d.lambdaHistory, on = ld.filter((x) => x > 0).length;
        now += st.rMethod === 'sv'
          ? ` ${D}: ${ld.length} iterasyondan <b>${on}</b> tanesinde σ<sub>min</sub> &lt; ε olduğu için sönümleme devredeydi; kalanında saf pseudoinverse adımı atıldı.`
          : ` ${D}: λ<sub>k</sub> hatayla birlikte <b>${F.short(ld[0] || 0)}</b>'den <b>${F.short(ld[ld.length - 1] || 0)}</b>'e indi.`;
      }
    } else if (st.an === 'lam' && lamSweep) {
      const L2 = lamSweep;
      now = `${NAMES[L2.m]} durumu, k = ${L2.k}: adımdan önceki hata <b>${F.sci(L2.e, 3)}</b>. Seçili λ = ${F.short(st.lam)} ile ham adım <b>${F.sci(L2.cur.rawNorm, 3)}</b>, sonrası gerçek hata <b>${F.sci(L2.cur.actualError, 3)}</b>. En küçük gerçek hata λ ≈ <b>${F.short(L2.best[0])}</b> civarında (${F.sci(L2.best[1], 3)}). Pinv aynı adımda ${F.sci(L2.pinv.rawNorm, 3)} rad isterdi.`;
    } else if (st.an === 'mc') {
      now = mcResult ? mcSummary(mcResult) : 'Henüz deney çalıştırılmadı. Grubu ve N\'yi seçip <b>Deneyi çalıştır</b>\'a bas.';
    } else if (st.an === 'table') {
      renderTable();
      now = 'Tablo değerleri her parametre değişikliğinde yeniden hesaplanır.';
    }
    $('anNow').innerHTML = now;
  }

  function renderTable() {
    const time = (m) => {
      const ts = [];
      for (let i = 0; i < 7; i++) {
        const t0 = performance.now();
        solveL(m === 'dls' ? st.rMethod : m, theta0(), st.target, { tol: tol(), maxIter: st.maxIter, maxStep: maxStep(), ...(m === 'dls' ? rOpts() : {}) });
        ts.push(performance.now() - t0);
      }
      ts.sort((a, b) => a - b); return ts[3];
    };
    const p = res.pinv, d = res.dls;
    const rows = [
      ['Başarı', p.success ? 'evet' : 'hayır', d.success ? 'evet' : 'hayır', p.success === d.success ? 0 : p.success ? -1 : 1, '‖e‖ &lt; tol sağlandı mı?'],
      ['İterasyon', p.iterations, d.iterations, Math.sign(p.iterations - d.iterations), 'Daha az = daha hızlı'],
      ['Son hata', F.sci(p.finalError, 3), F.sci(d.finalError, 3), Math.sign(p.finalError - d.finalError), '‖p(θ) − p*‖'],
      ['En büyük ham adım (rad)', F.sci(p.stats.maxRawStep, 3), F.sci(d.stats.maxRawStep, 3), Math.sign(p.stats.maxRawStep - d.stats.maxRawStep), 'Tekillik etkisinin göstergesi'],
      ['Kırpılan adım', `${p.stats.clippedSteps}`, `${d.stats.clippedSteps}`, Math.sign(p.stats.clippedSteps - d.stats.clippedSteps), 'max_step\'e takılan adımlar'],
      ['Toplam eklem hareketi (rad)', F.sci(p.stats.totalJointMotion, 3), F.sci(d.stats.totalJointMotion, 3), Math.sign(p.stats.totalJointMotion - d.stats.totalJointMotion), 'Σ‖Δθ‖, enerji göstergesi'],
      ['Uç yol oranı', F.fix(p.stats.pathRatio, 3), F.fix(d.stats.pathRatio, 3), Math.sign(Math.abs(p.stats.pathRatio - 1) - Math.abs(d.stats.pathRatio - 1)), '1\'e yakın = düz yol'],
      ['Hesap süresi (ms, JS)', F.fix(time('pinv'), 3), F.fix(time('dls'), 3), 0, '7 ölçümün medyanı'],
    ];
    $('anTable').innerHTML = `<table class="cmp-table"><tr><th>Ölçüm</th><th class="p">Pseudoinverse</th><th class="d">${rLabel()}</th></tr>
      ${rows.map(([n, a, b, w, desc]) => `<tr><td>${n}<span class="mdesc">${desc}</span></td><td class="num ${w < 0 ? 'win' : ''}">${a}</td><td class="num ${w > 0 ? 'win' : ''}">${b}</td></tr>`).join('')}</table>`;
  }

  function setAnalysis(mode) {
    st.an = mode;
    $('anBody').dataset.mode = mode;
    document.querySelectorAll('#anTabs button').forEach((b) => b.classList.toggle('active', b.dataset.an === mode));
    lastAnKey = '';
    requestAnimationFrame(() => { Object.values(charts).forEach((c) => c.draw()); updateAnalysisText(); });
  }

  // ------------------------------------------------------------------------
  // Matematik Mikroskobu
  // ------------------------------------------------------------------------
  function renderMicro() {
    const m = st.microMethod, r = res[m];
    const s = stateAt(r, st.t);
    const key = `${m}|${s.k}|${s.done}|${version}`;
    if (key === lastMicroKey) return;
    lastMicroKey = key;
    const step = r.steps[s.k];
    const body = $('microBody');
    if (!step) { body.innerHTML = finalSummary(r, m); return; }

    const S = step.svd, e = step.e, lam = m === 'dls' && adaptive() ? step.lam : st.lam;
    const c1 = S.u1[0] * e[0] + S.u1[1] * e[1];
    const c2 = S.u2[0] * e[0] + S.u2[1] * e[1];
    const cutoff = 1e-15 * S.s1;
    const gP = (sv) => (sv > cutoff ? 1 / sv : 0);
    const gD = (sv) => sv / (sv * sv + lam * lam);
    const rows = [[1, S.s1, c1], [2, S.s2, c2]];
    const maxG = Math.max(...rows.map(([, sv]) => Math.max(gP(sv), gD(sv))), 1e-9);
    const bar = (g, cls) => `<div class="gbar ${cls}" style="width:${g <= 0 ? 0 : Math.max(3, 100 * (Math.log10(1 + g) / Math.log10(1 + maxG)))}%"></div>`;
    const nextErr = r.errorHistory[s.k + 1];
    const level = S.s2 < 0.01 ? 'bad' : S.s2 < 0.1 ? 'warn' : 'good';
    const meterPos = Math.max(0, Math.min(100, ((Math.log10(Math.max(S.s2, 1e-4)) + 4) / 4) * 100));
    const formula = m === 'pinv'
      ? 'Δθ<sub>ham</sub> = J⁺e = Σ (u<sub>i</sub>ᵀe / σ<sub>i</sub>) v<sub>i</sub>'
      : st.rMethod === 'dls' ? `Δθ<sub>ham</sub> = Jᵀ(JJᵀ + λ²I)⁻¹e, λ = ${F.short(lam)}`
        : st.rMethod === 'sv' ? `λ<sub>k</sub>² = ${S.s2 >= st.eps ? `0 (σ<sub>min</sub> = ${F.sci(S.s2, 3)} ≥ ε = ${F.short(st.eps)})` : `λ<sub>max</sub>²(1 − (σ<sub>min</sub>/ε)²) = ${F.short(st.lamMax)}²·(1 − (${F.sci(S.s2, 3)}/${F.short(st.eps)})²)`} → λ<sub>k</sub> = <b>${F.sci(lam, 3)}</b><br>Δθ<sub>ham</sub> = ${lam > 0 ? 'Jᵀ(JJᵀ + λ<sub>k</sub>²I)⁻¹e' : 'J⁺e (λ = 0)'}`
        : `λ<sub>k</sub>² = ½‖e‖² + b = ½·${F.sci(step.err, 3)}² + ${F.sci(st.bLM, 1)} → λ<sub>k</sub> = <b>${F.sci(lam, 3)}</b><br>Δθ<sub>ham</sub> = Jᵀ(JJᵀ + λ<sub>k</sub>²I)⁻¹e`;

    const sec = (n, title, summaryVal, inner, hl = false) =>
      `<details class="mstep ${hl ? 'hl' : ''}" data-n="${n}" ${st.microOpen.has(n) ? 'open' : ''}>
        <summary><span class="n">${n}</span><span>${title}</span><span class="sv">${summaryVal}</span></summary>
        <div class="mbody">${inner}</div></details>`;

    body.innerHTML = `
      <div class="story"><div class="st-title">${m === 'dls' ? RLONG[st.rMethod] : NAMES[m]} · iterasyon ${s.k}</div>${story(m, step, S, c2, lam, nextErr, cutoff)}</div>
      <div class="kpis">
        <div class="kpi"><span class="k">hata ‖e<sub>k</sub>‖</span><span class="v">${F.sci(step.err, 3)}</span></div>
        <div class="kpi ${level}"><span class="k">σ<sub>min</sub> (tekillik)</span><span class="v">${F.sci(S.s2, 3)}</span></div>
        <div class="kpi ${step.rawNorm > 5 ? 'bad' : ''}"><span class="k">ham adım ‖Δθ‖</span><span class="v">${F.sci(step.rawNorm, 3)}</span></div>
        <div class="kpi ${Number.isFinite(nextErr) && nextErr > step.err ? 'bad' : 'good'}"><span class="k">sonraki hata</span><span class="v">${F.sci(nextErr, 3)}</span></div>
      </div>
      <div class="calc-head"><h4>Ayrıntılı hesap</h4><button class="linkbtn" id="microToggleAll">${st.microOpen.size >= 7 ? 'Hepsini kapat' : 'Hepsini aç'}</button></div>
      ${sec(1, 'Şu anki durum', `p = (${F.fix(step.pos[0], 2)}, ${F.fix(step.pos[1], 2)})`,
        `<div class="mval">θ<sub>k</sub> = [${F.degs(step.theta)}]<br>p(θ<sub>k</sub>) = (${F.fix(step.pos[0], 4)}, ${F.fix(step.pos[1], 4)})</div>`)}
      ${sec(2, 'Hata vektörü e', F.sci(step.err, 2),
        `<p class="mdesc">Hedef ile uç nokta arasındaki fark. Amaç bunu sıfıra indirmek.</p>
         <div class="mval">e<sub>k</sub> = p* − p(θ<sub>k</sub>) = (${F.sci(e[0], 3)}, ${F.sci(e[1], 3)})<br>‖e<sub>k</sub>‖ = <b>${F.sci(step.err, 4)}</b> <span class="muted">(tol = ${F.sci(tol(), 1)})</span></div>`)}
      ${sec(3, 'Jacobian J (2×3)', '∂p/∂θ',
        `<p class="mdesc">Her sütun: o eklem biraz dönerse uç noktanın (x, y) hızı.</p>
         <div class="mval"><div class="matrix">${step.J.flat().map((v) => `<span>${F.fix(v, 4)}</span>`).join('')}</div></div>`)}
      ${sec(4, 'Tekil değerler', `κ = ${S.cond === Infinity ? '∞' : F.short(S.cond)}`,
        `<p class="mdesc">σ₁: en kolay hareket yönü, σ₂: en zor yön. σ₂ → 0 ise tekillik.</p>
         <div class="mval">σ₁ = ${F.sci(S.s1, 4)} &nbsp; σ₂ = <b>${F.sci(S.s2, 4)}</b> &nbsp; κ = ${S.cond === Infinity ? '∞' : F.sci(S.cond, 4)}</div>
         <div class="sig-meter"><i style="left:${meterPos}%"></i></div>
         <div class="sig-scale"><span>10⁻⁴ tekil</span><span>10⁻²</span><span>1 sağlıklı</span></div>`, level !== 'good')}
      ${sec(5, 'Yön yön kazanç', 'işin kalbi',
        `<p class="mdesc">Hata u₁ ve u₂ yönlerine ayrılır. Her bileşen bir kazançla çarpılıp eklem adımına dönüşür. Pinv 1/σ kullanır; DLS bunu σ/(σ²+λ²) ile sınırlar.</p>
         <table class="gain-table">
          <tr><th>yön</th><th>σ<sub>i</sub></th><th>u<sub>i</sub>ᵀe</th><th style="color:var(--pinv)">1/σ</th><th style="color:var(--dls)">σ/(σ²+λ${m === 'dls' && adaptive() ? '<sub>k</sub>' : ''}²)${m === 'dls' && adaptive() ? `<br><span class="muted" style="font-weight:400">λ<sub>k</sub> = ${F.short(lam)}</span>` : ''}</th></tr>
          ${rows.map(([i, sv, ci]) => `<tr><td>${i}</td><td>${F.sci(sv, 3)}</td><td>${F.sci(ci, 3)}</td>
            <td>${gP(sv) ? F.sci(gP(sv), 3) : '0 (atlandı)'}${bar(gP(sv), '')}</td><td>${F.sci(gD(sv), 3)}${bar(gD(sv), 'd')}</td></tr>`).join('')}
         </table>`, true)}
      ${sec(6, 'Adım ve kırpma', step.clipped ? `×${F.short(step.scale)} kırpıldı` : 'kırpma yok',
        `<div class="mval">${formula}<br>Δθ<sub>ham</sub> = [${step.raw.map((v) => F.sci(v, 3)).join(', ')}] rad<br>
         ‖Δθ<sub>ham</sub>‖ = <b>${F.sci(step.rawNorm, 4)}</b> rad, max_step = ${F.short(maxStep())}<br>
         ${step.clipped ? `ölçek s = max_step/‖Δθ‖ = <b>${F.sci(step.scale, 3)}</b><br>` : 'kırpma yok (s = 1)<br>'}
         Δθ<sub>uyg.</sub> = [${step.applied.map((v) => F.sci(v, 3)).join(', ')}] rad</div>`)}
      ${sec(7, 'Güncelleme', `‖e‖ → ${F.sci(nextErr, 2)}`,
        `<div class="mval">θ<sub>k+1</sub> = θ<sub>k</sub> + Δθ<sub>uyg.</sub> = [${F.degs(step.theta.map((v, j) => v + step.applied[j]))}]<br>
         ‖e<sub>k+1</sub>‖ = <b>${F.sci(nextErr, 4)}</b></div>`)}`;
  }

  /** Bu adımda ne oldu? — sade dille anlatım */
  function story(m, step, S, c2, lam, nextErr, cutoff) {
    const out = [];
    if (S.s2 <= cutoff) out.push('<span class="bad">Kol tam tekil</span>: σ₂ = 0, yani uç nokta bir yönde <b>hiç</b> hareket edemiyor.');
    else if (S.s2 < 0.01) out.push(`<span class="bad">Kol neredeyse düz</span> (σ₂ = ${F.sci(S.s2, 2)}). Eklemler ne kadar dönerse dönsün uç nokta bir yönde çok az ilerler.`);
    else if (S.s2 < 0.1) out.push(`<span class="warn">Kol tekilliğe yaklaşıyor</span> (σ₂ = ${F.sci(S.s2, 2)}).`);
    else out.push(`<span class="good">Kol sağlıklı bir konumda</span> (σ₂ = ${F.sci(S.s2, 2)}), her yönde hareket edebiliyor.`);

    if (m === 'pinv') {
      if (S.s2 <= cutoff) out.push('Pseudoinverse bu yönü <b>tamamen atladı</b> (kazanç 0). Hata yalnızca diğer yönde düzeltiliyor.');
      else if (S.s2 < 0.1) out.push(`Zayıf yöndeki ${F.sci(Math.abs(c2), 2)}'lik hata <b>1/σ₂ = ${F.sci(1 / S.s2, 3)}</b> ile çarpıldı, bu yönde ${F.sci(Math.abs(c2) / S.s2, 3)} rad'lık ham adım çıktı.`);
      else out.push('Pseudoinverse, doğrusal modelde hatayı tam sıfırlayan en küçük adımı hesapladı.');
    } else if (st.rMethod === 'sv' && lam === 0) {
      out.push(`σ₂ = ${F.sci(S.s2, 2)} ≥ ε = ${F.short(st.eps)} olduğu için <b>sönümleme kapalı</b> (λ<sub>k</sub> = 0): bu adım saf pseudoinverse adımıdır, hızlıdır.`);
    } else {
      const g = S.s2 / (S.s2 * S.s2 + lam * lam);
      if (st.rMethod === 'sv') out.push(`σ₂ eşiğin (ε = ${F.short(st.eps)}) altında, bu yüzden yöntem kendiliğinden <b>λ<sub>k</sub> = ${F.sci(lam, 3)}</b> seçti.`);
      if (st.rMethod === 'lm') out.push(`LM, hataya bakarak <b>λ<sub>k</sub> = ${F.sci(lam, 3)}</b> seçti (hata büyük → temkinli, küçük → hızlı).`);
      if (S.s2 < lam) out.push(`DLS zayıf yöndeki kazancı <b>${F.sci(g, 3)}</b> ile sınırladı (pinv ${S.s2 > cutoff ? F.sci(1 / S.s2, 3) : '0'} kullanırdı). Hatanın bir kısmını bilerek bırakıp güvenli bir adım attı.`);
      else out.push(`σ₂ (${F.sci(S.s2, 2)}) > λ (${F.short(lam)}) olduğu için sönümleme zayıf; DLS burada pinv'e çok yakın davranıyor.`);
    }
    if (step.clipped) out.push(`Ham adım <b>${F.sci(step.rawNorm, 3)} rad</b> sınırı aştığı için yönü korunarak <b>×${F.sci(step.scale, 2)}</b> kısaltıldı.`);
    else out.push(`Ham adım (${F.sci(step.rawNorm, 3)} rad) sınırın altında, olduğu gibi uygulandı.`);
    if (Number.isFinite(nextErr)) {
      const ratio = nextErr / step.err;
      if (ratio < 1) out.push(`Sonuç: hata <b>${F.sci(nextErr, 3)}</b>'e ${ratio < 0.01 ? 'çok hızlı' : ratio < 0.5 ? 'belirgin şekilde' : 'yavaşça'} düştü.`);
      else out.push(`Sonuç: <span class="bad">hata arttı</span> (${F.sci(nextErr, 3)}). Doğrusal (Taylor) yaklaşım bu adım boyunda geçersiz.`);
    }
    return out.join(' ');
  }

  function finalSummary(r, m) {
    const ri = IK.reachInfo(st.target, L);
    const name = m === 'pinv' ? 'Pseudoinverse' : rLabel();
    const lines = [];
    if (r.success) lines.push(`<span class="good">Yakınsadı.</span> ‖e‖ &lt; tol = ${F.sci(tol(), 1)} koşulu <b>${r.iterations}</b> iterasyonda sağlandı.`);
    else if (r.terminationReason === 'nan_command') lines.push(`<span class="bad">💥 ${r.nanAt}. iterasyonda NaN.</span> Gömülü formüldeki det = ac − b², ${HW.FORMATS[r.fmt].name}'de tam 0'a yuvarlandı. 1/0 = ∞ ve ∞ − ∞ = NaN: motora "sayı değil" komutu giderdi, bu yüzden kontrolcü durdu. Aynı kartta DLS'nin λ² terimi determinantı sıfırdan uzak tutar.`);
    else if (r.sensorStop) lines.push(`<span class="bad">Sensöre göre vardı, gerçekte değil.</span> Encoder'ın gördüğü hata tol'ün altına indi, ama kolun gerçek hatası ${F.sci(r.finalError, 3)}.`);
    else lines.push(`<span class="bad">Yakınsamadı.</span> ${r.iterations} iterasyonda tol'a inilemedi.`);
    if (!ri.reachable) lines.push(`Hedef erişim dışında (r = ${F.fix(ri.r, 3)} &gt; 2.4). En küçük olası hata <b>${F.fix(ri.minPossibleError, 6)}</b>; bu yöntem ondan ${F.sci(r.finalError - ri.minPossibleError, 3)} fazla kaldı.`);
    return `<div class="story"><div class="st-title">${name} · son durum</div>${lines.join(' ')}</div>
      <div class="kpis">
        <div class="kpi ${r.success ? 'good' : 'bad'}"><span class="k">son hata</span><span class="v">${F.sci(r.finalError, 3)}</span></div>
        <div class="kpi"><span class="k">iterasyon</span><span class="v">${r.iterations}</span></div>
        <div class="kpi ${r.stats.maxRawStep > 5 ? 'bad' : ''}"><span class="k">en büyük ham adım</span><span class="v">${F.sci(r.stats.maxRawStep, 3)}</span></div>
        <div class="kpi"><span class="k">toplam hareket</span><span class="v">${F.sci(r.stats.totalJointMotion, 3)}</span></div>
      </div>
      <p class="micro-intro">Son açılar: [${F.degs(r.theta)}]. Her iterasyonun hesabını görmek için oynatma çubuğunu geri sar ya da analizdeki grafiklere tıkla.</p>`;
  }


  // ------------------------------------------------------------------------
  // Toplu deney (Monte Carlo): N rastgele problem, ortalama ± standart sapma
  // ------------------------------------------------------------------------
  let mcResult = null;
  const mcOpt = { group: 'normal', n: 30 };
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const U = (rnd, a, b) => a + (b - a) * rnd();
  const mean = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
  const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1)); };
  const median = (a) => { if (!a.length) return NaN; const b = a.slice().sort((x, y) => x - y); const h = b.length >> 1; return b.length % 2 ? b[h] : (b[h - 1] + b[h]) / 2; };

  function mcProblems(group, n, seed) {
    const rnd = mulberry32(seed);
    const out = [];
    for (let i = 0; i < n; i++) {
      const g = group === 'mixed' ? (i % 2 ? 'near' : 'normal') : group;
      let th;
      if (g === 'normal') {
        do { th = [U(rnd, -Math.PI, Math.PI), U(rnd, -Math.PI, Math.PI), U(rnd, -Math.PI, Math.PI)]; }
        while (IK.svd(IK.jacobian(th, L)).s2 <= 0.15);
      } else th = [U(rnd, -Math.PI, Math.PI), U(rnd, -0.005, 0.005), U(rnd, -0.005, 0.005)];
      const r = U(rnd, 0.4, 2.1), a = U(rnd, -Math.PI, Math.PI);
      out.push({ g, theta0: th, target: [r * Math.cos(a), r * Math.sin(a)] });
    }
    return out;
  }

  function runMC() {
    const seed = Math.max(1, Math.round(+$('mcSeed').value || 2026));
    const probs = mcProblems(mcOpt.group, mcOpt.n, seed);
    const opts = { tol: tol(), maxIter: st.maxIter, maxStep: maxStep() };
    const t0 = performance.now();
    const rows = probs.map((p, i) => {
      const o = {};
      for (const m of ['pinv', 'dls']) {
        const r = solveL(m === 'dls' ? st.rMethod : m, p.theta0, p.target, m === 'dls' ? { ...opts, ...rOpts() } : opts);
        const s2 = IK.motionStats(r);
        o[m] = { success: r.success, iters: r.iterations, err: r.finalError, raw: s2.maxRawStep, motion: s2.totalJointMotion, ratio: s2.pathRatio };
      }
      return { i, g: p.g, ...o };
    });
    mcResult = { rows, seed, group: mcOpt.group, n: mcOpt.n, lam: st.lam, rLabel: rLabel(), rName: RNAMES[st.rMethod], rCsv: rCsv(), maxStep: maxStep(), tol: tol(), maxIter: st.maxIter, ms: performance.now() - t0 };
    renderMC(); lastAnKey = ''; updateAnalysisText();
  }

  function mcStats(rows, m) {
    const v = (k) => rows.map((r) => r[m][k]).filter(Number.isFinite);
    return {
      succ: rows.filter((r) => r[m].success).length / rows.length,
      iters: v('iters'), err: v('err'), raw: v('raw'), motion: v('motion'), ratio: v('ratio'),
      shock: rows.filter((r) => r[m].raw > 10).length / rows.length,
    };
  }

  function renderMC() {
    const R = mcResult; if (!R) return;
    const P = mcStats(R.rows, 'pinv'), D = mcStats(R.rows, 'dls');
    const ms = (a, d = 2) => `${F.fix(mean(a), d)} <span class="sd">± ${F.fix(std(a), d)}</span>`;
    const win = (a, b, lower = true) => (Math.abs(a - b) < 1e-12 ? [0, 0] : (lower ? a < b : a > b) ? [1, 0] : [0, 1]);
    const row = (name, desc, pa, da, pv, dv, lower = true) => {
      const [wp, wd] = win(pv, dv, lower);
      return `<tr><td>${name}<span class="mdesc">${desc}</span></td><td class="num ${wp ? 'win' : ''}">${pa}</td><td class="num ${wd ? 'win' : ''}">${da}</td></tr>`;
    };
    const dlsFaster = R.rows.filter((r) => r.dls.success && r.pinv.success && r.dls.iters < r.pinv.iters).length;
    const pinvFaster = R.rows.filter((r) => r.dls.success && r.pinv.success && r.pinv.iters < r.dls.iters).length;
    const mxIt = Math.max(mean(P.iters) + std(P.iters), mean(D.iters) + std(D.iters), 1);
    const ebar = (a, cls) => `<div class="track"><i style="width:${(100 * mean(a)) / mxIt}%;background:${cls}"></i><b style="left:${Math.min(100, (100 * (mean(a) + std(a))) / mxIt)}%"></b><b style="left:${Math.max(0, (100 * (mean(a) - std(a))) / mxIt)}%"></b></div>`;
    $('mcOut').innerHTML = `
      <div class="mc-head">
        <span class="mc-pill">N = ${R.n}</span><span class="mc-pill">grup: ${{ normal: 'normal', near: 'yakın tekil', mixed: 'karışık' }[R.group]}</span>
        <span class="mc-pill">seed = ${R.seed}</span><span class="mc-pill">${R.rLabel}</span><span class="mc-pill">max_step = ${fmtStep(R.maxStep)}</span>
        <span class="mc-pill">tol = ${F.sci(R.tol, 1)}</span><span class="mc-pill">${(2 * R.n)} çözüm · ${R.ms.toFixed(0)} ms</span>
      </div>
      <table class="cmp-table mc-table"><tr><th>Ölçüm (ortalama ± std)</th><th class="p">Pseudoinverse</th><th class="d">${R.rLabel}</th></tr>
        ${row('Başarı oranı', '‖e‖ &lt; tol sağlanan problemler', `%${(100 * P.succ).toFixed(1)}`, `%${(100 * D.succ).toFixed(1)}`, P.succ, D.succ, false)}
        ${row('İterasyon', 'tüm problemler', ms(P.iters, 1), ms(D.iters, 1), mean(P.iters), mean(D.iters))}
        ${row('Son hata (medyan)', 'aykırı değerlere dayanıklı', F.sci(median(P.err), 3), F.sci(median(D.err), 3), median(P.err), median(D.err))}
        ${row('En büyük ham adım (medyan)', 'rad · tekillik etkisi', F.sci(median(P.raw), 3), F.sci(median(D.raw), 3), median(P.raw), median(D.raw))}
        ${row('En büyük ham adım', 'rad · ortalama ± std', ms(P.raw, 2), ms(D.raw, 2), mean(P.raw), mean(D.raw))}
        ${row('Toplam eklem hareketi', 'rad · Σ‖Δθ‖', ms(P.motion, 2), ms(D.motion, 2), mean(P.motion), mean(D.motion))}
        ${row('Uç yol oranı', '1 = dümdüz yol', ms(P.ratio, 3), ms(D.ratio, 3), Math.abs(mean(P.ratio) - 1), Math.abs(mean(D.ratio) - 1))}
        ${row('Ham adım &gt; 10 rad', 'problemlerin oranı', `%${(100 * P.shock).toFixed(1)}`, `%${(100 * D.shock).toFixed(1)}`, P.shock, D.shock)}
      </table>
      <div class="mc-bars"><span class="muted">İterasyon</span><span class="muted" style="font-size:12px">çubuk = ortalama, beyaz çizgiler = ± 1 std</span><span></span>
        <span style="color:var(--pinv)">Pseudoinverse</span>${ebar(P.iters, 'var(--pinv)')}<span class="num">${F.fix(mean(P.iters), 1)}</span>
        <span style="color:var(--dls)">${R.rName}</span>${ebar(D.iters, 'var(--dls)')}<span class="num">${F.fix(mean(D.iters), 1)}</span></div>
      <p class="muted" style="font-size:12.5px;margin-top:12px">Eşleştirilmiş karşılaştırma (aynı problem): ${R.rName} ${dlsFaster} problemde, pseudoinverse ${pinvFaster} problemde daha az iterasyon kullandı; kalanında eşit ya da en az biri başarısız. Rastgele sayı üreteci JavaScript'te mulberry32'dir; problem tasarımı Colab'dakiyle aynı, sayılar birebir aynı değildir.</p>`;
  }

  function mcSummary(R) {
    const P = mcStats(R.rows, 'pinv'), D = mcStats(R.rows, 'dls');
    const N = R.rName;
    const parts = [`${R.n} problemde başarı: pinv %${(100 * P.succ).toFixed(0)}, ${N} %${(100 * D.succ).toFixed(0)}.`];
    parts.push(`Ortalama iterasyon ${F.fix(mean(P.iters), 1)} ± ${F.fix(std(P.iters), 1)} ile ${F.fix(mean(D.iters), 1)} ± ${F.fix(std(D.iters), 1)}.`);
    const rp = median(P.raw), rd = median(D.raw);
    if (rp > 3 * rd) parts.push(`Medyan en büyük ham adım pinv'de <b>${F.sci(rp, 3)}</b>, ${N} yönteminde <b>${F.sci(rd, 3)}</b> rad: tekillik yakınında ${N} ham komutu <b>${F.short(rp / rd)} kat</b> küçültüyor.`);
    else parts.push(`Ham adımlar benzer (medyan ${F.sci(rp, 2)} / ${F.sci(rd, 2)} rad): bu grupta tekillik etkisi zayıf.`);
    if (std(P.iters) > 0 || std(D.iters) > 0) parts.push('Standart sapmalar, tek bir problemden genelleme yapmanın neden riskli olduğunu gösteriyor.');
    return parts.join(' ');
  }

  // ------------------------------------------------------------------------
  // Dışa aktarma: PNG (grafik) ve CSV (veri)
  // ------------------------------------------------------------------------
  const fmtStep = (s) => (Number.isFinite(s) ? String(s) : '∞');
  function download(name, blobOrUrl) {
    const a = document.createElement('a');
    a.download = name;
    a.href = typeof blobOrUrl === 'string' ? blobOrUrl : URL.createObjectURL(blobOrUrl);
    document.body.appendChild(a); a.click(); a.remove();
    if (typeof blobOrUrl !== 'string') setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  function exportPng() {
    const id = { err: 'ch-err', step: 'ch-step', sig: 'ch-sig', lam: 'ch-lam' }[st.an];
    if (!id) { App.toast ? App.toast('PNG için bir grafik sekmesi seç') : alert('PNG için bir grafik sekmesi (Yakınsama, Ham adım, Tekillik, λ seçimi) seç.'); return; }
    const src = $(id), title = src.previousElementSibling.textContent.trim();
    const pad = 20, th = 34;
    const out = document.createElement('canvas');
    out.width = src.width + 2 * pad; out.height = src.height + th + 2 * pad;
    const c = out.getContext('2d');
    c.fillStyle = '#151518'; c.fillRect(0, 0, out.width, out.height);
    c.fillStyle = '#f5f5f7'; c.font = `600 ${Math.round(15 * (window.devicePixelRatio || 1))}px -apple-system, system-ui, sans-serif`;
    c.textBaseline = 'top'; c.fillText(title, pad, pad);
    c.drawImage(src, pad, pad + th);
    download(`robot_ik_${st.an}.png`, out.toDataURL('image/png'));
  }
  function exportCsv() {
    let lines;
    if (st.an === 'mc') {
      if (!mcResult) { alert('Önce toplu deneyi çalıştır.'); return; }
      lines = [['problem', 'grup', 'yontem', 'basari', 'iterasyon', 'son_hata', 'maks_ham_adim', 'toplam_hareket', 'yol_orani'].join(',')];
      for (const r of mcResult.rows) for (const m of ['pinv', 'dls']) {
        const x = r[m];
        lines.push([r.i, r.g, m === 'pinv' ? 'pinv' : mcResult.rCsv, x.success, x.iters, x.err, x.raw, x.motion, x.ratio].join(','));
      }
      download(`monte_carlo_seed${mcResult.seed}_N${mcResult.n}.csv`, new Blob([lines.join('\n')], { type: 'text/csv' }));
      return;
    }
    lines = [['yontem', 'k', 'hata', 'ham_adim', 'uygulanan_adim', 'sigma_min', 'lambda_k', 'theta1_deg', 'theta2_deg', 'theta3_deg'].join(',')];
    for (const m of ['pinv', 'dls']) {
      const r = res[m];
      r.thetaHistory.forEach((th, k) => {
        const s = r.steps[k];
        lines.push([m === 'pinv' ? 'pinv' : rCsv(), k, r.errorHistory[k], s ? s.rawNorm : '', s ? s.appliedNorm : '', s ? s.svd.s2 : '', s && m === 'dls' ? s.lam : '', ...th.map((v) => IK.deg(v))].join(','));
      });
    }
    download('robot_ik_iterasyonlar.csv', new Blob([lines.join('\n')], { type: 'text/csv' }));
  }

  // ------------------------------------------------------------------------
  // Kontroller
  // ------------------------------------------------------------------------
  function syncControls() {
    $('tx').value = +st.target[0].toFixed(4); $('ty').value = +st.target[1].toFixed(4);
    for (let i = 0; i < 3; i++) { $('th' + (i + 1)).value = st.theta0Deg[i]; $('th' + (i + 1) + 'v').textContent = st.theta0Deg[i].toFixed(1) + '°'; }
    $('lam').value = Math.log10(st.lam); $('lamv').textContent = F.short(st.lam);
    $('eps').value = Math.log10(st.eps); $('epsv').textContent = F.short(st.eps);
    $('lamMax').value = Math.log10(st.lamMax); $('lamMaxv').textContent = F.short(st.lamMax);
    $('bLM').value = Math.log10(st.bLM); $('bLMv').textContent = F.sci(st.bLM, 1);
    document.querySelectorAll('#rMethodSeg button').forEach((b) => b.classList.toggle('active', b.dataset.r === st.rMethod));
    document.querySelectorAll('.param[data-for]').forEach((el) => { el.hidden = el.dataset.for !== st.rMethod; });
    $('maxStep').value = st.maxStepIdx; $('maxStepv').textContent = Number.isFinite(maxStep()) ? maxStep() + ' rad' : '∞ (sınırsız)';
    $('tol').value = st.tolExp; $('tolv').textContent = '10⁻' + '⁰¹²³⁴⁵⁶⁷⁸⁹'[-st.tolExp];
    $('maxIter').value = st.maxIter; $('maxIterv').textContent = st.maxIter;
    const ri = IK.reachInfo(st.target, L);
    const pill = $('reachPill');
    if (!ri.reachable) { pill.className = 'reach-pill out'; pill.textContent = `r = ${ri.r.toFixed(3)} · erişim dışında`; }
    else if (ri.ratio > 0.95) { pill.className = 'reach-pill edge'; pill.textContent = `r = ${ri.r.toFixed(3)} · erişimin %${(ri.ratio * 100).toFixed(0)}'i · sınırda`; }
    else { pill.className = 'reach-pill ok'; pill.textContent = `r = ${ri.r.toFixed(3)} · erişimin %${(ri.ratio * 100).toFixed(0)}'i`; }
    document.querySelectorAll('.scen-pill').forEach((b) => b.classList.toggle('active', b.dataset.id === st.scenario));
  }

  function changed({ keepT = false, custom = true } = {}) {
    if (custom) { st.scenario = null; st.note = null; }
    recompute();
    syncControls();
    if (!keepT) { st.t = 0; play(true); }
    st.t = Math.min(st.t, tMax);
    fullRender();
  }

  function fullRender() {
    renderHwBanner();
    renderArms();
    updateCursor();
    renderMicro();
    updateLambdaChart();
    updateAnalysisText();
  }

  function loadScenario(id) {
    const sc = SCENARIOS.find((s) => s.id === id);
    st.scenario = id; st.note = null;
    st.theta0Deg = sc.th.slice();
    if (sc.hw) { st.hw = { ...sc.hw }; syncHw(); }
    if (sc.targetOffset) { const p = IK.fk(theta0(), L); st.target = [p[0] + sc.targetOffset[0], p[1] + sc.targetOffset[1]]; }
    else st.target = sc.target.slice();
    changed({ custom: false });
  }

  /** Dışarıdan (oyun/rehber) bir problemi yükle. */
  function loadProblem(p) {
    st.scenario = null;
    st.note = p.note || null;
    st.theta0Deg = p.theta0.map((v) => wrapDeg(IK.deg(v)));
    st.target = p.target.slice();
    if (p.damping) st.lam = p.damping;
    if (p.method && RNAMES[p.method]) st.rMethod = p.method;
    if (p.tol) st.tolExp = Math.max(-6, Math.min(-2, Math.round(Math.log10(p.tol))));
    if (p.maxStep !== undefined) { const idx = MAX_STEPS.indexOf(p.maxStep); st.maxStepIdx = idx >= 0 ? idx : 2; }
    if (p.method) setMicroMethod(p.method === 'pinv' ? 'pinv' : 'dls');
    if (p.hw) { st.hw = { ...p.hw }; syncHw(); }
    changed({ custom: false });
  }

  const wrapDeg = (d) => { const x = ((d + 180) % 360 + 360) % 360 - 180; return +x.toFixed(3); };

  function setRMethod(r) {
    if (!RNAMES[r] || r === st.rMethod) return;
    st.rMethod = r;
    changed({ custom: false });
  }

  function setMicroMethod(m) {
    st.microMethod = m;
    document.querySelectorAll('#microSeg button').forEach((x) => x.classList.toggle('active', x.dataset.m === m));
    lastMicroKey = lastLamKey = lastAnKey = '';
  }

  function play(on) {
    st.playing = on ?? !st.playing;
    if (st.playing && st.t >= tMax) st.t = 0;
    lastFrame = performance.now();
    renderArms();
  }

  let lastFrame = performance.now();
  function loop(now) {
    const dt = Math.max(0, Math.min(0.1, (now - lastFrame) / 1000));
    lastFrame = now;
    if (st.playing && $('tab-lab').classList.contains('active')) {
      st.t = Math.min(tMax, st.t + dt * st.speed);
      if (st.t >= tMax) st.playing = false;
      fullRender();
    }
    requestAnimationFrame(loop);
  }

  function setT(t) { st.t = Math.max(0, Math.min(tMax, t)); st.playing = false; fullRender(); }

  function bindCanvas(m) {
    const cv = $('cv-' + m);
    const toWorld = (ev) => { const r = cv.getBoundingClientRect(); return views[m].toWorld(ev.clientX - r.left, ev.clientY - r.top); };
    const move = (ev) => {
      st.target = toWorld(ev).map((v) => +v.toFixed(3));
      changed({ keepT: true }); st.t = tMax; fullRender();
    };
    cv.addEventListener('pointerdown', (ev) => { cv.setPointerCapture(ev.pointerId); st.dragging = true; st.playing = false; move(ev); });
    cv.addEventListener('pointermove', (ev) => { if (st.dragging) move(ev); });
    const up = () => { if (!st.dragging) return; st.dragging = false; st.t = 0; play(true); fullRender(); };
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
  }

  // ------------------------------------------------------------------------
  // Donanım paneli
  // ------------------------------------------------------------------------
  function syncHw() {
    const b = hwBoard();
    if (!b.formats.includes(st.hw.fmt)) st.hw.fmt = b.formats[0];
    $('hwBoard').value = st.hw.board;
    $('hwFmt').innerHTML = b.formats.map((f) => {
      const m = st.hw.board === 'pc' ? 'hw' : HW.execMode(b, f);
      return `<button data-f="${f}" class="${st.hw.fmt === f ? 'active' : ''}">${HW.FORMATS[f].name}<small>${m === 'hw' || m === 'hw64' ? 'donanım' : m === 'f16cv' ? 'dönüşümlü' : 'yazılım'}</small></button>`;
    }).join('');
    document.querySelectorAll('#hwImpl button').forEach((x) => x.classList.toggle('active', x.dataset.i === st.hw.impl));
    document.querySelectorAll('#hwEnc button').forEach((x) => x.classList.toggle('active', x.dataset.e === st.hw.enc));
    const f = HW.FORMATS[st.hw.fmt], bits = hwBits(), q = HW.tickOf(bits), tipQ = (q * 2.4) / 2;
    const warn = Number.isFinite(bits) && tipQ > tol();
    $('hwInfo').innerHTML = `<div><b>${esc(b.name)}</b> · ${esc(b.chip)}${b.mhz ? ` · ${b.mhz} MHz` : ''}</div>
      <div>ε = <b>${F.sci(f.eps, 2)}</b> (≈ ${f.digits} basamak) · her işlem bu formata yuvarlanıyor</div>
      <div>${Number.isFinite(bits) ? `Encoder ${bits} bit: bir çentik ${(360 / 2 ** bits).toPrecision(2)}° → uçta ±${F.sci(tipQ * 1000, 2)} mm` : 'Sensör ideal (gerçekte yok)'}</div>
      ${warn ? `<div class="hw-warn">⚠ tol (${F.sci(tol(), 1)}) sensörün çözünürlüğünden küçük: robot sensöre bakıp "vardım" diyebilir ama gerçekte varmamış olur.</div>` : ''}
      ${hwActive() ? '' : '<div class="muted">Varsayılan ayar: sonuçlar Colab defteriyle birebir aynı.</div>'}`;
  }
  const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function renderHwBanner() {
    const el = $('hwBanner'); if (!el) return;
    el.hidden = !hwActive();
    if (!hwActive()) return;
    const b = hwBoard(), bits = hwBits();
    el.innerHTML = `<span class="hwb-t">Donanım modu</span><span>🧠 ${esc(b.name)}</span><span>${HW.FORMATS[st.hw.fmt].name} · ε ${F.sci(HW.FORMATS[st.hw.fmt].eps, 1)}</span><span>PINV: ${st.hw.impl === 'closed' ? 'gömülü (Jᵀ(JJᵀ)⁻¹)' : 'SVD'}</span><span>👁️ ${Number.isFinite(bits) ? bits + ' bit encoder' : 'ideal sensör'}</span><button class="btn small ghost" id="hwReset">Bilgisayara dön</button>`;
    $('hwReset').onclick = () => { st.hw = { board: 'pc', fmt: 'f64', impl: 'svd', enc: 'ideal' }; syncHw(); changed({ custom: false }); };
  }
  function openHardware() {
    const d = $('hwAcc'); d.open = true; d.scrollIntoView({ behavior: 'smooth', block: 'center' });
    d.classList.add('flash'); setTimeout(() => d.classList.remove('flash'), 1400);
  }
  function initHw() {
    $('hwBoard').innerHTML = [PC, ...HW.BOARDS].map((b) => `<option value="${b.id}">${esc(b.name)}${b.id === 'pc' ? ' · varsayılan' : ` · ${b.fpu === 'none' ? 'FPU yok' : HW.FORMATS[b.fpu].name + ' FPU'}`}</option>`).join('');
    $('hwBoard').addEventListener('change', () => { st.hw.board = $('hwBoard').value; st.hw.fmt = hwBoard().formats[0]; if (st.hw.board !== 'pc' && st.hw.impl === 'svd') st.hw.impl = 'closed'; syncHw(); changed({ custom: false }); });
    $('hwFmt').addEventListener('click', (ev) => { const b = ev.target.closest('[data-f]'); if (b) { st.hw.fmt = b.dataset.f; syncHw(); changed({ custom: false }); } });
    $('hwImpl').addEventListener('click', (ev) => { const b = ev.target.closest('[data-i]'); if (b) { st.hw.impl = b.dataset.i; syncHw(); changed({ custom: false }); } });
    $('hwEnc').addEventListener('click', (ev) => { const b = ev.target.closest('[data-e]'); if (b) { st.hw.enc = b.dataset.e; syncHw(); changed({ custom: false }); } });
    syncHw();
  }

  function init() {
    initHw();
    $('scenarioList').innerHTML = SCENARIOS.map((s) =>
      `<button class="scen-pill" data-id="${s.id}" data-tip="${s.desc}"><span class="sc-id">${s.id}</span>${s.name}</button>`).join('');
    $('scenarioList').addEventListener('click', (ev) => { const b = ev.target.closest('.scen-pill'); if (b) loadScenario(b.dataset.id); });

    views.pinv = new ArmView($('cv-pinv'), COLORS.pinv);
    views.dls = new ArmView($('cv-dls'), COLORS.dls);
    bindCanvas('pinv'); bindCanvas('dls');

    const pick = (x) => setT(Math.round(x));
    charts.err = new LineChart($('ch-err'), { logY: true, xLabel: 'iterasyon k', onPick: pick });
    charts.step = new LineChart($('ch-step'), { logY: true, xLabel: 'iterasyon k', onPick: pick });
    charts.sig = new LineChart($('ch-sig'), { logY: true, xLabel: 'iterasyon k', onPick: pick });
    charts.lam = new LineChart($('ch-lam'), { logY: true, logX: true, xLabel: 'λ', xRange: [1e-4, 1],
      onPick: (x) => { st.lam = +Math.min(1, Math.max(1e-4, x)).toPrecision(2); changed({ custom: false }); } });

    $('anTabs').addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (b) setAnalysis(b.dataset.an); });
    $('btnPng').addEventListener('click', exportPng);
    $('btnCsv').addEventListener('click', exportCsv);
    const segPick = (id, key, num) => $(id).addEventListener('click', (ev) => {
      const b = ev.target.closest('button'); if (!b) return;
      mcOpt[key] = num ? +b.dataset.v : b.dataset.v;
      $(id).querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
    });
    segPick('mcGroup', 'group', false); segPick('mcN', 'n', true);
    $('mcRun').addEventListener('click', () => { $('mcRun').textContent = 'Çalışıyor…'; setTimeout(() => { runMC(); $('mcRun').textContent = 'Deneyi tekrar çalıştır'; }, 20); });

    $('tx').addEventListener('change', () => { st.target[0] = +$('tx').value; changed(); });
    $('ty').addEventListener('change', () => { st.target[1] = +$('ty').value; changed(); });
    for (let i = 0; i < 3; i++) {
      const el = $('th' + (i + 1));
      el.addEventListener('input', () => { st.theta0Deg[i] = +el.value; changed({ keepT: true }); st.t = 0; fullRender(); });
      el.addEventListener('change', () => play(true));
    }
    $('lam').addEventListener('input', () => { st.lam = +(10 ** +$('lam').value).toPrecision(2); changed({ keepT: true, custom: false }); st.t = 0; fullRender(); });
    $('lam').addEventListener('change', () => play(true));
    const logParam = (id, key, digits) => {
      $(id).addEventListener('input', () => { st[key] = +(10 ** +$(id).value).toPrecision(digits); changed({ keepT: true, custom: false }); st.t = 0; fullRender(); });
      $(id).addEventListener('change', () => play(true));
    };
    logParam('eps', 'eps', 2); logParam('lamMax', 'lamMax', 2); logParam('bLM', 'bLM', 2);
    $('rMethodSeg').addEventListener('click', (ev) => {
      const b = ev.target.closest('button'); if (!b) return;
      setRMethod(b.dataset.r);
    });
    $('maxStep').addEventListener('input', () => { st.maxStepIdx = +$('maxStep').value; changed({ custom: false }); });
    $('tol').addEventListener('input', () => { st.tolExp = +$('tol').value; syncHw(); changed({ custom: false }); });
    $('maxIter').addEventListener('input', () => { st.maxIter = +$('maxIter').value; changed({ custom: false }); });
    $('btnStraighten').addEventListener('click', () => { st.theta0Deg[1] = 0.1; st.theta0Deg[2] = 0.1; changed(); });
    $('btnFromCurrent').addEventListener('click', () => {
      const s = stateAt(res.dls, st.t);
      st.theta0Deg = s.theta.map((v) => wrapDeg(IK.deg(v)));
      changed();
    });
    const vmap = { vEllipse: 'ellipse', vGhost: 'ghost', vTrail: 'trail', vErr: 'err', vMeter: 'meter', vAngles: 'angles' };
    for (const [id, key] of Object.entries(vmap)) $(id).addEventListener('change', () => { st.view[key] = $(id).checked; renderArms(); });

    $('microSeg').addEventListener('click', (ev) => {
      const b = ev.target.closest('button'); if (!b) return;
      setMicroMethod(b.dataset.m);
      renderMicro(); updateLambdaChart(); updateAnalysisText();
    });
    // Açılır hesap adımlarının durumu hatırlanır
    $('microBody').addEventListener('toggle', (ev) => {
      const d = ev.target; if (!d.matches || !d.matches('details.mstep')) return;
      const n = +d.dataset.n;
      if (d.open) st.microOpen.add(n); else st.microOpen.delete(n);
      const tb = $('microToggleAll'); if (tb) tb.textContent = st.microOpen.size >= 7 ? 'Hepsini kapat' : 'Hepsini aç';
    }, true);
    $('microBody').addEventListener('click', (ev) => {
      if (ev.target.id !== 'microToggleAll') return;
      const openAll = st.microOpen.size < 7;
      st.microOpen = new Set(openAll ? [1, 2, 3, 4, 5, 6, 7] : []);
      lastMicroKey = ''; renderMicro();
    });

    $('pbPlay').addEventListener('click', () => play());
    $('pbReset').addEventListener('click', () => setT(0));
    $('pbPrev').addEventListener('click', () => setT(Math.ceil(st.t) - 1));
    $('pbNext').addEventListener('click', () => setT(Math.floor(st.t) + 1));
    $('pbScrub').addEventListener('input', () => setT(+$('pbScrub').value));
    $('pbSpeed').addEventListener('change', () => { st.speed = +$('pbSpeed').value; });

    // Lejant
    $('btnLegend').addEventListener('click', (ev) => {
      ev.stopPropagation();
      const pop = $('legendPop'); pop.hidden = !pop.hidden;
      $('btnLegend').setAttribute('aria-expanded', String(!pop.hidden));
    });
    document.addEventListener('click', (ev) => { if (!ev.target.closest('.legend-wrap')) $('legendPop').hidden = true; });

    // Mikroskop yüksekliği sahneye eşit olsun
    const stage = document.querySelector('.stage');
    new ResizeObserver(() => document.documentElement.style.setProperty('--stage-h', stage.offsetHeight + 'px')).observe(stage);

    loadScenario('A');
    setAnalysis('err');
    requestAnimationFrame(loop);
  }

  function onKey(ev) {
    if (ev.target.matches('input, select, textarea')) return false;
    if (ev.code === 'Space') { play(); return true; }
    if (ev.code === 'ArrowRight') { setT(Math.floor(st.t) + 1); return true; }
    if (ev.code === 'ArrowLeft') { setT(Math.ceil(st.t) - 1); return true; }
    if (ev.code === 'Home') { setT(0); return true; }
    return false;
  }

  root.Lab = { init, loadScenario, loadProblem, onKey, setRMethod, openHardware, _st: st, _res: () => res, setLambda: (l) => { st.lam = l; changed({ custom: false }); }, fullRender, setAnalysis, play };
})(window);
