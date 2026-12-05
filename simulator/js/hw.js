/* ==========================================================================
 * Robot IK Singularity Lab — Gömülü donanım çekirdeği (hw.js)
 * --------------------------------------------------------------------------
 * Colab defterindeki Aşama 5F'nin JavaScript karşılığı.
 *
 * Fikir: IEEE 754 kuralı gereği +, −, ×, ÷ ve √ sonucu, o formatta yazılabilen
 * EN YAKIN sayıya yuvarlanır. JS her işlemi float64 yapar; sonucu hemen hedef
 * formata yuvarlarsak (float32: Math.fround, float16: f16 aşağıda) o işlemcinin
 * vereceği sonucu taklit etmiş oluruz. (float64 ara sonucu 53 bit olduğu için
 * float32 ve float16'ya bu "çift yuvarlama" doğru sonucu verir.)
 *
 * Bu dosyada arayüz yoktur. Lab, Mars, Yarış, Atölye ve Sayılar sekmeleri
 * buradaki fonksiyonları kullanır. Varsayılan (float64 + ideal sensör) yolunda
 * IK.solve kullanılmaya devam eder; Python karşılaştırma testleri etkilenmez.
 * ========================================================================== */
(function (root) {
  'use strict';
  const IK = root.IK || (typeof require !== 'undefined' ? require('./ik.js') : null);

  // ------------------------------------------------------------------------
  // 1) Yuvarlama fonksiyonları
  // ------------------------------------------------------------------------
  /** float16'ya en yakın-çift yuvarlama (IEEE 754 binary16: 11 bit anlamlı kısım). */
  function f16(x) {
    if (!Number.isFinite(x) || x === 0) return x;
    const ax = Math.abs(x);
    if (ax >= 65520) return x > 0 ? Infinity : -Infinity; // 65504'ün üstü sonsuza yuvarlanır
    let e = Math.floor(Math.log2(ax));
    if (2 ** e > ax) e--; else if (2 ** (e + 1) <= ax) e++;   // log2 yuvarlama düzeltmesi
    const ulp = 2 ** (Math.max(e, -14) - 10);               // alt-normal bölge: sabit 2⁻²⁴
    const q = ax / ulp;
    let n = Math.floor(q);
    const r = q - n;
    if (r > 0.5 || (r === 0.5 && n % 2 === 1)) n++;
    return Math.sign(x) * n * ulp;
  }

  const FORMATS = {
    f64: { id: 'f64', name: 'float64', bits: 64, mant: 53, eps: 2 ** -52, round: (x) => x, digits: 16 },
    f32: { id: 'f32', name: 'float32', bits: 32, mant: 24, eps: 2 ** -23, round: Math.fround, digits: 7 },
    f16: { id: 'f16', name: 'float16', bits: 16, mant: 11, eps: 2 ** -10, round: f16, digits: 3 },
  };
  for (const f of Object.values(FORMATS)) f.u = f.eps / 2;

  // ------------------------------------------------------------------------
  // 2) Donanım kataloğu (atölye + diğer sekmeler).  Fiyatlar TEMSİLİdir.
  // ------------------------------------------------------------------------
  const BOARDS = [
    { id: 'uno', name: 'Arduino Uno', chip: 'ATmega328P · 8 bit', mhz: 16, fpu: 'none', formats: ['f32', 'f16'], price: 25, mw: 250, color: '#2aa7b8',
      note: 'FPU yok: ondalıklı sayılar yazılımla hesaplanır. AVR derleyicisinde double da 32 bittir, float64 seçilemez.', use: 'Eğitim, hobi projeleri' },
    { id: 'esp32', name: 'ESP32', chip: 'Xtensa LX6 · 32 bit', mhz: 240, fpu: 'f32', formats: ['f32', 'f64', 'f16'], price: 10, mw: 500, color: '#c64d4d',
      note: 'Tek hassasiyetli (float32) FPU. float64 yazılımla yapılabilir ama yavaştır.', use: 'IoT, küçük robotlar' },
    { id: 'f4', name: 'STM32F4', chip: 'Cortex-M4F · 32 bit', mhz: 168, fpu: 'f32', formats: ['f32', 'f64', 'f16'], price: 20, mw: 300, color: '#3a7bd5',
      note: 'Endüstride çok yaygın. Tek hassasiyetli FPU; float32 bölme/karekök ≈ 14 çevrim (Arm belgeleri).', use: 'Endüstriyel kontrolcü, drone' },
    { id: 'm55', name: 'Cortex-M55 kartı', chip: 'Cortex-M55 · Helium', mhz: 400, fpu: 'f16', formats: ['f16', 'f32', 'f64'], price: 50, mw: 200, color: '#9b6dff',
      note: 'float16 donanım desteği var: hızlı ve az enerji, ama yalnızca ~3 basamak.', use: 'Düşük güçlü yapay zekâ, sensör düğümleri' },
    { id: 'h7', name: 'STM32H7', chip: 'Cortex-M7 · 32 bit', mhz: 480, fpu: 'f64', formats: ['f64', 'f32', 'f16'], price: 30, mw: 600, color: '#21b07a',
      note: 'Çift hassasiyetli (float64) FPU. Cortex-M ailesinde float64 donanımı olan tek çekirdek M7.', use: 'Hızlı robot kontrolcüleri' },
    { id: 'teensy', name: 'Teensy 4.1', chip: 'i.MX RT1062 · Cortex-M7', mhz: 600, fpu: 'f64', formats: ['f64', 'f32', 'f16'], price: 32, mw: 500, color: '#e8a33a',
      note: '600 MHz Cortex-M7, float64 FPU. Hobi dünyasının en hızlı kartlarından.', use: 'Hızlı prototip, ses, robotik' },
    { id: 'rad750', name: 'RAD750', chip: 'PowerPC 750 · radyasyona dayanıklı', mhz: 200, fpu: 'f64', formats: ['f64', 'f32'], price: 200000, mw: 5000, color: '#d4af37', radHard: true,
      note: 'Uzay için radyasyona dayanıklı işlemci; Mars gezginlerinde kullanıldı. Çok pahalı, çok sağlam.', use: 'Uzay görevleri' },
  ];

  const ENCODERS = [
    { id: 'e10', name: '10 bit', bits: 10, price: 4, note: 'Bir turda 1 024 çentik · ≈ 0.35°' },
    { id: 'e12', name: '12 bit', bits: 12, price: 8, note: 'Bir turda 4 096 çentik · ≈ 0.088°' },
    { id: 'e14', name: '14 bit', bits: 14, price: 15, note: 'Bir turda 16 384 çentik · ≈ 0.022°' },
    { id: 'e16', name: '16 bit', bits: 16, price: 40, note: 'Bir turda 65 536 çentik · ≈ 0.0055°' },
    { id: 'e19', name: '19 bit', bits: 19, price: 120, note: 'Bir turda 524 288 çentik · ≈ 0.0007° (endüstriyel)' },
    { id: 'ideal', name: 'İdeal', bits: Infinity, price: 0, note: 'Hatasız ölçüm. Gerçekte yoktur; yalnızca karşılaştırma için.' },
  ];
  const tickOf = (bits) => (Number.isFinite(bits) ? (2 * Math.PI) / 2 ** bits : 0);

  const ARMS = [
    { id: 'std', name: 'Standart kol', L: [1.0, 0.8, 0.6], price: 60, note: 'Projedeki kol · erişim 2.4' },
    { id: 'long', name: 'Uzun kol', L: [1.0, 0.8, 1.1], price: 90, note: 'Son parça 1.1 · erişim 2.9 · daha sık düz poz' },
  ];

  const SOLVERS = [
    { id: 'pinv_c', method: 'pinv', impl: 'closed', name: 'PINV (gömülü)', short: 'PINV-g', note: 'Jᵀ(JJᵀ)⁻¹e · 2×2 kapalı formül · en ucuz yol' },
    { id: 'pinv_s', method: 'pinv', impl: 'svd', name: 'PINV (SVD)', short: 'PINV-SVD', note: 'Tekil değerlerle çözüm · daha sağlam, daha ağır' },
    { id: 'dls01', method: 'dls', lam: 0.1, name: 'DLS λ = 0.1', short: 'DLS .1', note: 'Projedeki ayar · ses sınırlayıcı açık' },
    { id: 'dls001', method: 'dls', lam: 0.01, name: 'DLS λ = 0.01', short: 'DLS .01', note: 'Hafif sönüm · hızlı ama sınırda' },
    { id: 'sv', method: 'sv', name: 'Uyarlanır (sv)', short: 'Uyarlanır', note: 'λ yalnızca tekillik yakınında devreye girer' },
  ];

  // ------------------------------------------------------------------------
  // 3) Sayan, yuvarlayan aritmetik.  Her işlem: hesapla → formata yuvarla → say.
  // ------------------------------------------------------------------------
  function arith(fmt) {
    const R = FORMATS[fmt].round;
    const n = { add: 0, mul: 0, div: 0, sqrt: 0, trig: 0 };
    return {
      R, n,
      A: (a, b) => { n.add++; return R(a + b); },
      S: (a, b) => { n.add++; return R(a - b); },
      M: (a, b) => { n.mul++; return R(a * b); },
      D: (a, b) => { n.div++; return R(a / b); },
      Q: (a) => { n.sqrt++; return R(Math.sqrt(a)); },
      sin: (a) => { n.trig++; return R(Math.sin(a)); },
      cos: (a) => { n.trig++; return R(Math.cos(a)); },
    };
  }

  function fkR(th, L, X) {
    const a1 = th[0], a12 = X.A(a1, th[1]), a123 = X.A(a12, th[2]);
    const x = X.A(X.A(X.M(L[0], X.cos(a1)), X.M(L[1], X.cos(a12))), X.M(L[2], X.cos(a123)));
    const y = X.A(X.A(X.M(L[0], X.sin(a1)), X.M(L[1], X.sin(a12))), X.M(L[2], X.sin(a123)));
    return [x, y];
  }

  function jacR(th, L, X) {
    const a1 = th[0], a12 = X.A(a1, th[1]), a123 = X.A(a12, th[2]);
    const s1 = X.sin(a1), s12 = X.sin(a12), s123 = X.sin(a123);
    const c1 = X.cos(a1), c12 = X.cos(a12), c123 = X.cos(a123);
    const j13 = -X.M(L[2], s123), j12 = X.S(j13, X.M(L[1], s12)), j11 = X.S(j12, X.M(L[0], s1));
    const j23 = X.M(L[2], c123), j22 = X.A(j23, X.M(L[1], c12)), j21 = X.A(j22, X.M(L[0], c1));
    return [[j11, j12, j13], [j21, j22, j23]];
  }

  /** Gömülü kapalı form:  Δθ = Jᵀ (JJᵀ + λ²I)⁻¹ e  (λ² = 0 → gömülü PINV). */
  function stepClosed(J, e, lam2, X) {
    const [[j11, j12, j13], [j21, j22, j23]] = J;
    const a = X.A(X.A(X.A(X.M(j11, j11), X.M(j12, j12)), X.M(j13, j13)), lam2);
    const b = X.A(X.A(X.M(j11, j21), X.M(j12, j22)), X.M(j13, j23));
    const c = X.A(X.A(X.A(X.M(j21, j21), X.M(j22, j22)), X.M(j23, j23)), lam2);
    const ac = X.M(a, c), bb = X.M(b, b);
    const det = X.S(ac, bb);                       // tekillik yakınında: iki yakın sayının farkı
    const z1 = X.D(X.S(X.M(c, e[0]), X.M(b, e[1])), det);
    const z2 = X.D(X.S(X.M(a, e[1]), X.M(b, e[0])), det);
    const d = [X.A(X.M(j11, z1), X.M(j21, z2)), X.A(X.M(j12, z1), X.M(j22, z2)), X.A(X.M(j13, z1), X.M(j23, z2))];
    return { d, a, b, c, ac, bb, det };
  }

  /** IK.svd'nin yuvarlamalı kopyası (Cauchy–Binet determinantı ile kapalı form SVD). */
  function svdR(J, X) {
    const r0 = J[0], r1 = J[1];
    const dot = (p, q) => X.A(X.A(X.M(p[0], q[0]), X.M(p[1], q[1])), X.M(p[2], q[2]));
    const a = dot(r0, r0), b = dot(r0, r1), c = dot(r1, r1);
    const m12 = X.S(X.M(r0[0], r1[1]), X.M(r0[1], r1[0]));
    const m13 = X.S(X.M(r0[0], r1[2]), X.M(r0[2], r1[0]));
    const m23 = X.S(X.M(r0[1], r1[2]), X.M(r0[2], r1[1]));
    const det = X.A(X.A(X.M(m12, m12), X.M(m13, m13)), X.M(m23, m23));
    const half = X.D(X.S(a, c), 2);
    const disc = X.Q(X.A(X.M(half, half), X.M(b, b)));
    const l1 = X.A(X.D(X.A(a, c), 2), disc);
    const l2 = l1 > 0 ? X.D(det, l1) : 0;
    const s1 = X.Q(Math.max(0, l1)), s2 = X.Q(Math.max(0, l2));
    let u1 = disc === 0 ? [1, 0] : a >= c ? [X.S(l1, c), b] : [b, X.S(l1, a)];
    const nu = X.Q(X.A(X.M(u1[0], u1[0]), X.M(u1[1], u1[1])));
    u1 = [X.D(u1[0], nu), X.D(u1[1], nu)];
    const u2 = [-u1[1], u1[0]];
    const v = (u, s) => [0, 1, 2].map((j) => (s > 0 ? X.D(X.A(X.M(J[0][j], u[0]), X.M(J[1][j], u[1])), s) : 0));
    return { s1, s2, u1, u2, v1: v(u1, s1), v2: v(u2, s2) };
  }

  /** SVD ile pseudoinverse adımı (numpy gibi σ ≤ 1e-15·σ₁ yönü atılır). */
  function stepSvd(J, e, X) {
    const S = svdR(J, X);
    const d = [0, 0, 0];
    for (const [s, u, v] of [[S.s1, S.u1, S.v1], [S.s2, S.u2, S.v2]]) {
      if (s > 1e-15 * S.s1) {
        const coef = X.D(X.A(X.M(u[0], e[0]), X.M(u[1], e[1])), s);
        for (let j = 0; j < 3; j++) d[j] = X.A(d[j], X.M(coef, v[j]));
      }
    }
    return { d, s2: S.s2 };
  }

  /** Bir eklem açısını encoder çentiğine yuvarlar (en yakın çentik). */
  const quantize = (t, q) => (q > 0 ? Math.round(t / q) * q : t);

  // ------------------------------------------------------------------------
  // 4) Donanım çözücüsü — IK.solve ile aynı kurallar (tol, max_iter, max_step,
  //    kayıt mantığı), ama: her işlem seçilen formatta, açı encoder'dan okunur.
  //    opts: { fmt, encoderBits, impl: 'closed'|'svd', tol, maxIter, maxStep,
  //            damping, eps, lamMax, b }
  //    Dönüş: IK.solve alanları + measuredErrorHistory, nanAt, sensorStop, ops.
  //    errorHistory GERÇEK hatadır (kolun gerçekte nerede olduğu).
  // ------------------------------------------------------------------------
  function solve(method, theta0, target, L = IK.DEFAULT_LENGTHS, opts = {}) {
    const fmt = opts.fmt || 'f64';
    const tol = opts.tol ?? 1e-4, maxIter = opts.maxIter ?? 150, maxStep = opts.maxStep ?? 0.2;
    const damping = opts.damping ?? 0.1, eps = opts.eps ?? 0.1, lamMax = opts.lamMax ?? 0.5, bLM = opts.b ?? 1e-3;
    const impl = opts.impl || 'closed';
    const q = tickOf(opts.encoderBits ?? Infinity);
    const X = arith(fmt), R = X.R;
    const Lr = L.map(R), tg = target.map(R), tolR = R(tol), msR = R(maxStep);

    let theta = theta0.slice();                       // gerçek açı (motor)
    let terminationReason = 'max_iter', nanAt = -1, sensorStop = false;
    const thetaHistory = [], errorHistory = [], measuredErrorHistory = [];
    const rawStepHistory = [], appliedStepHistory = [], lambdaHistory = [], sigmaMinHistory = [];
    const steps = [];
    const trueErr = (th) => { const p = IK.fk(th, L); return Math.hypot(target[0] - p[0], target[1] - p[1]); };

    for (let k = 0; k < maxIter; k++) {
      const meas = theta.map((t) => R(quantize(t, q)));  // kontrolcünün gördüğü açı
      const pos = fkR(meas, Lr, X);
      const e = [X.S(tg[0], pos[0]), X.S(tg[1], pos[1])];
      const errM = X.Q(X.A(X.M(e[0], e[0]), X.M(e[1], e[1])));
      thetaHistory.push(theta.slice());
      errorHistory.push(trueErr(theta));
      measuredErrorHistory.push(errM);
      if (!Number.isFinite(errM)) { terminationReason = 'nan_command'; nanAt = k; break; }
      if (errM < tolR) { terminationReason = 'converged'; break; }

      const J = jacR(meas, Lr, X);
      if (opts.locked) for (const j of opts.locked) { J[0][j] = 0; J[1][j] = 0; }   // kilitli eklem (Mars zor modu)
      let lam2 = 0, sigmaMin = null, d, det = null;
      if (method === 'dls') lam2 = X.M(R(damping), R(damping));
      else if (method === 'sv' || method === 'lm') {
        sigmaMin = svdR(J, X).s2;
        lam2 = method === 'sv' ? (sigmaMin >= eps ? 0 : R(lamMax * lamMax * (1 - (sigmaMin / eps) ** 2))) : R(0.5 * errM * errM + bLM);
        lambdaHistory.push(Math.sqrt(lam2)); sigmaMinHistory.push(sigmaMin);
      }
      if (lam2 === 0 && impl === 'svd') d = stepSvd(J, e, X).d;
      else { const s = stepClosed(J, e, lam2, X); d = s.d; det = s.det; }

      if (!d.every(Number.isFinite)) { terminationReason = 'nan_command'; nanAt = k; break; }
      const rawNorm = X.Q(X.A(X.A(X.M(d[0], d[0]), X.M(d[1], d[1])), X.M(d[2], d[2])));
      rawStepHistory.push(rawNorm);
      let applied = d, scale = 1;
      if (rawNorm > msR) { scale = X.D(msR, rawNorm); applied = d.map((v) => X.M(v, scale)); }
      const appliedNorm = Math.hypot(...applied);
      appliedStepHistory.push(appliedNorm);
      const Jt = IK.jacobian(theta, L);
      steps.push({ k, theta: theta.slice(), meas, pos, e, err: errM, J, svd: IK.svd(Jt), raw: d, rawNorm, applied, appliedNorm,
        scale, clipped: scale < 1, lam: Math.sqrt(lam2), sigmaMin, det });
      theta = theta.map((t, j) => R(t + applied[j]));
    }

    const finalError = trueErr(theta);
    if (terminationReason === 'converged' && finalError >= tol) sensorStop = true;   // sensöre göre vardı, gerçekte değil
    const last = thetaHistory[thetaHistory.length - 1];
    if (last && terminationReason !== 'nan_command' && !(last[0] === theta[0] && last[1] === theta[1] && last[2] === theta[2])) {
      thetaHistory.push(theta.slice()); errorHistory.push(finalError);
    }
    return {
      method, damping: method === 'dls' ? damping : null, tol, maxIter, maxStep, fmt, impl, encoderBits: opts.encoderBits ?? Infinity,
      adaptive: method === 'sv' || method === 'lm' ? { eps, lamMax, b: bLM } : null,
      lambdaHistory, sigmaMinHistory, theta0: theta0.slice(), target: target.slice(), lengths: L.slice(), theta,
      thetaHistory, errorHistory, measuredErrorHistory, rawStepHistory, appliedStepHistory, steps,
      finalError, iterations: appliedStepHistory.length, success: terminationReason !== 'nan_command' && finalError < tol,
      terminationReason: sensorStop ? 'sensor_stop' : terminationReason, nanAt, sensorStop,
      ops: { ...X.n },
    };
  }

  /** Varsayılan yolda (float64 + ideal sensör + SVD) birebir IK.solve; diğer durumlarda HW.solve. */
  function solveAuto(method, theta0, target, L, opts = {}) {
    const fmt = opts.fmt || 'f64', bits = opts.encoderBits ?? Infinity;
    const native = fmt === 'f64' && !Number.isFinite(bits) && (method !== 'pinv' || opts.impl !== 'closed') && method !== 'pinv_closed';
    if (native) return IK.solve(method, theta0, target, L, opts);
    return solve(method, theta0, target, L, opts);
  }

  // ------------------------------------------------------------------------
  // 5) Tek adım: yuvarlama (+ sensör) hatası.  Referans: float64, kararlı SVD.
  // ------------------------------------------------------------------------
  function refStep(theta, e, L, lam) {
    const J = IK.jacobian(theta, L);
    return lam > 0 ? IK.dlsStep(J, e, lam) : IK.pinvStep(J, e);
  }
  const relErr = (d, r) => (d.every(Number.isFinite) ? Math.hypot(d[0] - r[0], d[1] - r[1], d[2] - r[2]) / Math.hypot(...r) : Infinity);

  /** Bir IK adımını formatta hesaplar; açılara isteğe bağlı ölçüm gürültüsü eklenir. */
  function stepAt(theta, e, L, fmt, solverId, noise = [0, 0, 0]) {
    const sv = SOLVERS.find((s) => s.id === solverId) || SOLVERS[0];
    const X = arith(fmt), R = X.R;
    const th = theta.map((t, j) => R(t + noise[j]));
    const J = jacR(th, L.map(R), X), er = e.map(R);
    if (sv.method === 'pinv' && sv.impl === 'svd') return stepSvd(J, er, X).d;
    let lam2 = 0;
    if (sv.method === 'dls') lam2 = X.M(R(sv.lam), R(sv.lam));
    if (sv.method === 'sv') { const s2 = svdR(J, X).s2; lam2 = s2 >= 0.1 ? 0 : R(0.25 * (1 - (s2 / 0.1) ** 2)); if (lam2 === 0) return stepSvd(J, er, X).d; }
    return stepClosed(J, er, lam2, X).d;
  }

  /** Mulberry32: tohumlu rastgele sayı (testler tekrarlanabilir olsun). */
  function rng(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }

  /** θ = (0.3, δ, δ) yolunda tek adım hatası.  Sensör varsa N rastgele okumanın medyanı. */
  function sweep(cfg, deltas = DELTAS, N = 25) {
    const L = cfg.L || IK.DEFAULT_LENGTHS, e = [0.03, -0.04];
    const sv = SOLVERS.find((s) => s.id === cfg.solver) || SOLVERS[0];
    const lam = sv.method === 'dls' ? sv.lam : 0;
    const q = tickOf(cfg.encoderBits ?? Infinity);
    const r = rng(2026);
    return deltas.map((dl) => {
      const th = [0.3, dl, dl];
      const S = IK.svd(IK.jacobian(th, L));
      let ref = refStep(th, e, L, lam);
      if (sv.method === 'sv') { ref = S.s2 >= 0.1 ? IK.pinvStep(IK.jacobian(th, L), e) : IK.dlsStepLam2(IK.jacobian(th, L), e, 0.25 * (1 - (S.s2 / 0.1) ** 2)); }
      let err;
      if (q > 0) {
        const errs = [];
        for (let i = 0; i < N; i++) errs.push(relErr(stepAt(th, e, L, cfg.fmt, cfg.solver, [0, 1, 2].map(() => (r() - 0.5) * q)), ref));
        errs.sort((a, b) => a - b); err = errs[Math.floor(N / 2)];
      } else err = relErr(stepAt(th, e, L, cfg.fmt, cfg.solver), ref);
      return { delta: dl, deg: (dl * 180) / Math.PI, s1: S.s1, s2: S.s2, err, nan: err === Infinity };
    });
  }
  const DELTAS = [1e-1, 3e-2, 1e-2, 3e-3, 1e-3, 3e-4, 1e-4, 3e-5, 1e-5, 3e-6, 1e-6];

  /** Teorik etkin koşul sayısı × u  (defterdeki κ_etkin tablosu). */
  function predicted(solverId, s1, s2, fmt) {
    const sv = SOLVERS.find((s) => s.id === solverId) || SOLVERS[0], u = FORMATS[fmt].u;
    if (sv.method === 'dls') return ((s1 * s1 + sv.lam ** 2) / (s2 * s2 + sv.lam ** 2)) * u;
    if (sv.impl === 'closed') return (s1 / s2) ** 2 * u;
    return (s1 / s2) * u;
  }

  // ------------------------------------------------------------------------
  // 6) Projedeki 60 problem (Aşama 4, seed 2026 — mulberry32 ile tekrarlanabilir)
  // ------------------------------------------------------------------------
  function problems(N = 30, seed = 2026, L = IK.DEFAULT_LENGTHS) {
    const r = rng(seed), out = [];
    const U = (a, b) => a + (b - a) * r();
    for (const group of ['normal', 'near']) {
      for (let i = 0; i < N; i++) {
        let th0;
        if (group === 'normal') { do th0 = [U(-Math.PI, Math.PI), U(-Math.PI, Math.PI), U(-Math.PI, Math.PI)]; while (IK.svd(IK.jacobian(th0, L)).s2 <= 0.15); }
        else th0 = [U(-Math.PI, Math.PI), U(-0.005, 0.005), U(-0.005, 0.005)];
        const rad = U(0.4, 2.1), a = U(-Math.PI, Math.PI);
        out.push({ group, th0, target: [rad * Math.cos(a), rad * Math.sin(a)] });
      }
    }
    return out;
  }

  // ------------------------------------------------------------------------
  // 7) Kaba çevrim modeli.  YALNIZCA EĞİTSEL TAHMİN: gerçek süre kartta ölçülür.
  //    Belgelenmiş tek sayı: Cortex-M4F'de float32 bölme/karekök ≈ 14 çevrim.
  // ------------------------------------------------------------------------
  const CYCLES = {
    hw:    { add: 1, mul: 1, div: 14, sqrt: 14, trig: 50, label: 'donanım FPU' },
    hw64:  { add: 2, mul: 3, div: 30, sqrt: 30, trig: 90, label: 'float64 FPU' },
    soft:  { add: 40, mul: 45, div: 120, sqrt: 140, trig: 450, label: 'yazılım (FPU bu formatı bilmiyor)' },
    avr:   { add: 120, mul: 160, div: 480, sqrt: 520, trig: 1800, label: '8 bit yazılım float' },
    f16cv: { add: 3, mul: 3, div: 16, sqrt: 16, trig: 54, label: 'float32 FPU + float16 dönüşümü' },
  };
  /** Kartın bu formatı nasıl hesapladığı: donanımda mı, yazılımda mı? */
  function execMode(board, fmt) {
    if (board.fpu === 'none') return 'avr';
    if (fmt === 'f64') return board.fpu === 'f64' ? 'hw64' : 'soft';
    if (fmt === 'f16') return board.fpu === 'f16' ? 'hw' : 'f16cv';
    return 'hw';   // f32: f32, f16 (M55 f32 de destekler) ve f64 FPU'larda donanım
  }
  function cyclesPerIter(ops, board, fmt) {
    const c = CYCLES[execMode(board, fmt)];
    return ops.add * c.add + ops.mul * c.mul + ops.div * c.div + ops.sqrt * c.sqrt + ops.trig * c.trig;
  }
  /** Bir iterasyondaki işlem sayısı (yöntem ve uygulamaya göre), sayan aritmetikle ölçülür. */
  function opsPerIter(solverId) {
    const sv = SOLVERS.find((s) => s.id === solverId) || SOLVERS[0];
    const X = arith('f64'), L = IK.DEFAULT_LENGTHS, th = [0.3, 0.6, -0.4];
    const p = fkR(th, L, X); const e = [X.S(1.2, p[0]), X.S(0.9, p[1])];
    X.Q(X.A(X.M(e[0], e[0]), X.M(e[1], e[1])));
    const J = jacR(th, L, X);
    let lam2 = 0;
    if (sv.method === 'sv') { const s2 = svdR(J, X).s2; lam2 = s2 >= 0.1 ? 0 : 0.01; }
    if (sv.method === 'dls') lam2 = X.M(sv.lam, sv.lam);
    const d = sv.impl === 'svd' || (sv.method === 'sv' && lam2 === 0) ? stepSvd(J, e, X).d : stepClosed(J, e, lam2, X).d;
    const n = X.Q(X.A(X.A(X.M(d[0], d[0]), X.M(d[1], d[1])), X.M(d[2], d[2])));
    d.forEach((v, j) => X.A(th[j], X.M(v, X.D(0.2, n))));   // defterdeki gibi bileşen başına kırpma (5F.5 ile aynı sayım)
    const o = { ...X.n }; o.total = o.add + o.mul + o.div + o.sqrt + o.trig;
    return o;
  }

  // ------------------------------------------------------------------------
  // 8) Bit görünümü (Sayılar sekmesi):  float32 / float16 alanları
  // ------------------------------------------------------------------------
  function bitsOf(x, fmt) {
    if (fmt === 'f16') {
      const v = f16(x);
      let sign = v < 0 || Object.is(v, -0) ? 1 : 0, ax = Math.abs(v), E, M;
      if (ax === 0) { E = 0; M = 0; }
      else if (!Number.isFinite(ax)) { E = 31; M = Number.isNaN(v) ? 512 : 0; }
      else { let e = Math.floor(Math.log2(ax)); if (2 ** e > ax) e--; if (e < -14) { E = 0; M = Math.round(ax / 2 ** -24); } else { E = e + 15; M = Math.round((ax / 2 ** e - 1) * 1024); } }
      if (Number.isNaN(v)) sign = 0;
      return { sign, exp: E.toString(2).padStart(5, '0'), mant: M.toString(2).padStart(10, '0'), bias: 15 };
    }
    const buf = new DataView(new ArrayBuffer(4)); buf.setFloat32(0, x);
    const u32 = buf.getUint32(0);
    const s = u32.toString(2).padStart(32, '0');
    return { sign: +s[0], exp: s.slice(1, 9), mant: s.slice(9), bias: 127 };
  }
  function fromBits(bitStr, fmt) {
    if (fmt === 'f16') {
      const sign = +bitStr[0], E = parseInt(bitStr.slice(1, 6), 2), M = parseInt(bitStr.slice(6), 2);
      let v;
      if (E === 0) v = M * 2 ** -24; else if (E === 31) v = M ? NaN : Infinity; else v = (1 + M / 1024) * 2 ** (E - 15);
      return sign ? -v : v;
    }
    const buf = new DataView(new ArrayBuffer(4)); buf.setUint32(0, parseInt(bitStr, 2) >>> 0);
    return buf.getFloat32(0);
  }
  /** x'in bulunduğu yerdeki komşu iki temsil edilebilir sayı arası mesafe (ulp). */
  function ulp(x, fmt) {
    const f = FORMATS[fmt];
    if (x === 0) return fmt === 'f16' ? 2 ** -24 : fmt === 'f32' ? 2 ** -149 : Number.MIN_VALUE;
    let e = Math.floor(Math.log2(Math.abs(x)));
    if (2 ** e > Math.abs(x)) e--;
    const emin = fmt === 'f16' ? -14 : fmt === 'f32' ? -126 : -1022;
    return 2 ** (Math.max(e, emin) - (f.mant - 1));
  }

  const api = {
    f16, FORMATS, BOARDS, ENCODERS, ARMS, SOLVERS, DELTAS, CYCLES, tickOf, quantize,
    arith, fkR, jacR, stepClosed, svdR, stepSvd, solve, solveAuto, stepAt, refStep, relErr, sweep, predicted,
    problems, rng, execMode, cyclesPerIter, opsPerIter, bitsOf, fromBits, ulp,
    board: (id) => BOARDS.find((b) => b.id === id), encoder: (id) => ENCODERS.find((e) => e.id === id),
    arm: (id) => ARMS.find((a) => a.id === id), solver: (id) => SOLVERS.find((s) => s.id === id),
  };
  root.HW = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
