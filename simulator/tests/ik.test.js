/*
 * JS çekirdeğinin (js/ik.js) Python fonksiyonlarıyla birebir aynı sonucu
 * verdiğini doğrular.  Çalıştırma:  node tests/ik.test.js
 */
'use strict';
const path = require('path');
const fs = require('fs');
const IK = require(path.join(__dirname, '..', 'js', 'ik.js'));

const ref = JSON.parse(fs.readFileSync(path.join(__dirname, 'reference.json'), 'utf8'));
const L = IK.DEFAULT_LENGTHS;
let pass = 0, fail = 0;
const failures = [];

function check(name, cond, detail) {
  if (cond) pass++;
  else { fail++; failures.push(`${name}: ${detail}`); }
}
const close = (a, b, rel = 1e-6, abs = 1e-9) => Math.abs(a - b) <= Math.max(abs, rel * Math.abs(b));

// 1) Birim testleri (rehberdeki test tablosu)
let p = IK.fk([0, Math.PI / 2, 0], [1, 1, 1]);
check('FK [0,90,0]', close(p[0], 1, 0, 1e-12) && close(p[1], 2, 0, 1e-12), p);
p = IK.fk([0, Math.PI / 2, -Math.PI / 2], L);
check('FK [0,90,-90]', close(p[0], 1.6, 0, 1e-12) && close(p[1], 0.8, 0, 1e-12), p);
for (const a of [[0, 90, -90], [30, 45, -20], [0, 0, 0], [45, -90, 60]]) {
  const th = a.map(IK.rad);
  const Ja = IK.jacobian(th, L), Jn = IK.numericalJacobian(th, L);
  let fro = 0;
  for (let i = 0; i < 2; i++) for (let j = 0; j < 3; j++) fro += (Ja[i][j] - Jn[i][j]) ** 2;
  check(`Jacobian sonlu fark ${a}`, Math.sqrt(fro) < 1e-5, Math.sqrt(fro));
}
for (const sv of ref.singular_values) {
  const S = IK.svd(IK.jacobian(sv.angles.map(IK.rad), L));
  check(`SVD ${sv.angles}`, close(S.s1, sv.s1, 1e-9) && close(S.s2, sv.s2, 1e-6, 1e-12), `${S.s1},${S.s2} vs ${sv.s1},${sv.s2}`);
}
check('Erişilemeyen hedef min hata', close(IK.reachInfo([2.7, 0]).minPossibleError, 0.3, 1e-12), '');

// 2) Tek adım λ taraması
const near = [0, 0.1, 0.1].map(IK.rad);
for (const s of ref.single_step) {
  const r = IK.singleStep(near, [-0.05, 0.05], L, 'dls', s.lambda);
  check(`Tek adım λ=${s.lambda}`, close(r.rawNorm, s.raw_step, 1e-6) && close(r.linearResidual, s.linear_residual, 1e-5, 1e-9) && close(r.actualError, s.actual_error, 1e-6),
    `${r.rawNorm}/${r.linearResidual}/${r.actualError} vs ${s.raw_step}/${s.linear_residual}/${s.actual_error}`);
}
const rp = IK.singleStep(near, [-0.05, 0.05], L, 'pinv');
check('Tek adım pinv', close(rp.rawNorm, ref.single_pinv.raw_step, 1e-6), `${rp.rawNorm} vs ${ref.single_pinv.raw_step}`);

// 3) Tam çözücü koşuları
const groupStats = {};
for (const c of ref.cases) {
  const r = IK.solve(c.method, c.theta0, c.target, L, {
    damping: c.damping ?? undefined,
    maxStep: c.max_step === null ? Infinity : c.max_step,
  });
  const ms = IK.motionStats(r);
  const label = `[${c.group}] ${c.name} ${c.method}${c.damping ? ' λ=' + c.damping : ''} ms=${c.max_step ?? '∞'}`;
  const g = (groupStats[c.group] ??= { n: 0, exact: 0 });
  g.n++;
  const sameIter = r.iterations === c.iterations;
  const sameSucc = r.success === c.success;
  const sameTerm = r.terminationReason === c.termination_reason;
  // Erişilemeyen hedefte hata teorik minimuma yakın salınır; mutlak tolerans yeterli.
  const errOk = close(r.finalError, c.final_error, 1e-4, 1e-8);
  const rawOk = close(ms.maxRawStep, c.max_raw_step, 1e-4, 1e-8);
  if (sameIter && sameSucc && sameTerm && errOk && rawOk) g.exact++;
  check(label, sameIter && sameSucc && sameTerm && errOk && rawOk,
    `iter ${r.iterations}/${c.iterations} succ ${r.success}/${c.success} err ${r.finalError}/${c.final_error} raw ${ms.maxRawStep}/${c.max_raw_step}`);
}

// 4) Uyarlanır sönümleme (adaptive_dls_ik_3r) — Colab'dan gelen referans
const adPath = path.join(__dirname, 'adaptive_reference.json');
if (fs.existsSync(adPath)) {
  const ad = JSON.parse(fs.readFileSync(adPath, 'utf8'));
  const ag = {};
  for (const c of ad.records) {
    const P = c.parameters;
    const r = IK.solve(c.method, c.theta0, c.target, c.L, {
      eps: P.eps, lamMax: P.lam_max, b: P.b, tol: P.tol, maxIter: P.max_iter,
      maxStep: P.max_step === null ? Infinity : P.max_step,
    });
    const ms = IK.motionStats(r);
    const key = `${c.source} ${c.method} ms=${P.max_step ?? '∞'}`;
    const g = (ag[key] ??= { n: 0, ok: 0 }); g.n++;
    const sameIter = r.iterations === c.iterations;
    const sameSucc = r.success === c.success;
    const sameTerm = r.terminationReason === c.termination_reason;
    const errOk = close(r.finalError, c.final_error, 1e-4, 1e-8);
    const rawOk = close(ms.maxRawStep, c.max_raw_step, 1e-4, 1e-8);
    const lamOk = r.lambdaHistory.length === c.lambda_history.length &&
      r.lambdaHistory.every((x, i) => close(x, c.lambda_history[i], 1e-6, 1e-9));
    let ok = sameIter && sameSucc && sameTerm && errOk && rawOk && lamOk;
    // Kaotik durum: hedefe ulaşılamıyor ve adım sınırsız -> 150 iterasyon boyunca
    // salınım. Yuvarlama farkı (numpy SVD / kapalı form) üstel büyür; birebir eşleşme
    // beklenemez. Bu durumda ilk 10 iterasyonun aynı olması ve sonucun (başarısız,
    // max_iter) aynı olması aranır.
    if (!ok && c.termination_reason === 'max_iter' && sameIter && sameSucc && sameTerm) {
      const prefix = c.error_history.slice(0, 10).every((x, i) => close(r.errorHistory[i], x, 1e-8, 1e-12));
      if (prefix) { ok = true; g.chaos = (g.chaos || 0) + 1; }
    }
    if (ok) g.ok++;
    check(`[adaptive] ${c.case_name ?? 'trial ' + c.trial} ${key}`, ok,
      `iter ${r.iterations}/${c.iterations} succ ${r.success}/${c.success} term ${r.terminationReason}/${c.termination_reason} err ${r.finalError}/${c.final_error} raw ${ms.maxRawStep}/${c.max_raw_step} lam ${lamOk}`);
  }
  console.log('Uyarlanır sönümleme eşleşmesi:');
  for (const [k, s] of Object.entries(ag)) console.log(`  ${k.padEnd(18)} ${s.ok}/${s.n}${s.chaos ? `  (${s.chaos} kaotik salınım: ilk 10 iterasyon birebir, sonuç aynı)` : ''}`);
  // Teorik sınır: λ_k > 0 ise ‖Δθ_ham‖ ≤ ‖e_k‖/(2λ_k)
  let bounded = 0, viol = 0;
  for (const c of ad.records) {
    const r = IK.solve(c.method, c.theta0, c.target, c.L, { maxStep: Infinity });
    r.steps.forEach((s) => { if (s.lam > 0) { (s.rawNorm <= s.err / (2 * s.lam) + 1e-10) ? bounded++ : viol++; } });
  }
  check('Teorik sınır ‖Δθ‖ ≤ ‖e‖/(2λ)', viol === 0 && bounded > 0, `${viol} ihlal / ${bounded}`);
}

console.log('Grup bazında birebir eşleşme:');
for (const [g, s] of Object.entries(groupStats)) console.log(`  ${g.padEnd(14)} ${s.exact}/${s.n}`);
console.log(`\nToplam: ${pass} PASS, ${fail} FAIL`);
if (fail) {
  console.log('\nİlk hatalar:');
  failures.slice(0, 15).forEach((f) => console.log('  ✗ ' + f));
  process.exitCode = 1;
}
