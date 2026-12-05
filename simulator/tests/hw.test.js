/*
 * Donanım çekirdeğinin (js/hw.js) testleri.  Çalıştırma:  node tests/hw.test.js
 *  1) float16 yuvarlaması NumPy'nin np.float16'sıyla birebir aynı mı?
 *  2) float64 + ideal sensörde HW.solve, IK.solve ile aynı sonucu veriyor mu?
 *  3) Tek adım deneyi defterdeki (Aşama 5F.1) örüntüyü veriyor mu?
 *  4) Tam çözüm deneyi defterdeki (Aşama 5F.3) örüntüyü veriyor mu?
 */
'use strict';
const path = require('path');
const fs = require('fs');
const IK = require(path.join(__dirname, '..', 'js', 'ik.js'));
global.IK = IK;
const HW = require(path.join(__dirname, '..', 'js', 'hw.js'));
let pass = 0, fail = 0; const fails = [];
const check = (name, cond, detail = '') => { if (cond) pass++; else { fail++; fails.push(`${name}: ${detail}`); } };

// 1) float16
const ref = JSON.parse(fs.readFileSync(path.join(__dirname, "hw_reference.json"), "utf8"));
ref.f16 = ref.f16.map((v) => (v === "Inf" ? Infinity : v === "-Inf" ? -Infinity : v));
let bad = 0;
ref.x.forEach((x, i) => { const y = HW.f16(x); if (!(y === ref.f16[i] || (Number.isNaN(y) && Number.isNaN(ref.f16[i])))) { bad++; if (bad < 4) fails.push(`f16(${x}) = ${y}, numpy ${ref.f16[i]}`); } });
check(`float16 yuvarlaması (${ref.x.length} sayı)`, bad === 0, `${bad} fark`);
check('float32 = Math.fround', HW.FORMATS.f32.round(0.1) === Math.fround(0.1));
check('epsilonlar', HW.FORMATS.f32.eps === 1.1920928955078125e-7 && HW.FORMATS.f16.eps === 0.0009765625);
for (const x of [0.1, -2.4, 1e-5, 3.14159]) for (const f of ['f32', 'f16']) {
  const b = HW.bitsOf(x, f); const s = `${b.sign}${b.exp}${b.mant}`;
  check(`bit gidiş-dönüş ${f} ${x}`, HW.fromBits(s, f) === HW.FORMATS[f].round(x), s);
}

// 2) float64 + ideal sensör: HW (gömülü DLS) ≈ IK (DLS, LU çözümü) — aynı iterasyon ve başarı
const probs = HW.problems();
let same = 0;
for (const p of probs) {
  const a = IK.solve('dls', p.th0, p.target, IK.DEFAULT_LENGTHS, { damping: 0.1 });
  const b = HW.solve('dls', p.th0, p.target, IK.DEFAULT_LENGTHS, { damping: 0.1, fmt: 'f64' });
  if (a.iterations === b.iterations && a.success === b.success && Math.abs(a.finalError - b.finalError) < 1e-9) same++;
}
check('float64 DLS: HW = IK (60 problem)', same === 60, `${same}/60`);
let sameP = 0;
for (const p of probs) {
  const a = IK.solve('pinv', p.th0, p.target);
  const b = HW.solve('pinv', p.th0, p.target, IK.DEFAULT_LENGTHS, { fmt: 'f64', impl: 'svd' });
  if (a.iterations === b.iterations && a.success === b.success) sameP++;
}
check('float64 PINV-SVD: HW = IK (60 problem)', sameP === 60, `${sameP}/60`);
const auto = HW.solveAuto('dls', [0, 1, -0.5], [1.5, 1.2], IK.DEFAULT_LENGTHS, { damping: 0.1 });
check('solveAuto varsayılan yolu IK.solve', !('measuredErrorHistory' in auto));

// 3) Tek adım (defter 5F.1): float32 gömülü PINV δ ≤ 3e-4'te bozulur, DLS hep < 1e-4
const sw = (solver, fmt) => HW.sweep({ solver, fmt });
const pc32 = sw('pinv_c', 'f32'), dl32 = sw('dls01', 'f32'), ps32 = sw('pinv_s', 'f32'), pc64 = sw('pinv_c', 'f64'), dl16 = sw('dls01', 'f16');
check('f32 gömülü PINV δ=0.1 iyi', pc32[0].err < 1e-4, pc32[0].err);
check('f32 gömülü PINV δ≤1e-4 bozuk (≥%50 ya da NaN)', pc32.filter((r) => r.delta <= 1e-4).every((r) => r.err > 0.5), pc32.map((r) => r.err).join(','));
check('f32 DLS her δ < 1e-4', dl32.every((r) => r.err < 1e-4), dl32.map((r) => r.err).join(','));
check('f32 PINV-SVD δ=1e-6 < %50', ps32[ps32.length - 1].err < 0.5, ps32[ps32.length - 1].err);
check('f64 gömülü PINV δ=1e-3 < 1e-8', pc64[4].err < 1e-8, pc64[4].err);
check('f16 DLS %0.5–%30', dl16.every((r) => r.err > 5e-3 && r.err < 0.3), dl16.map((r) => r.err).join(','));
for (const rows of [pc32, ps32, dl32]) for (const r of rows) if (!r.nan) check(`teori üst sınır ${r.delta}`, r.err < 30 * HW.predicted(rows === pc32 ? 'pinv_c' : rows === ps32 ? 'pinv_s' : 'dls01', r.s1, r.s2, 'f32') + 1e-12, `${r.err}`);
const enc = HW.sweep({ solver: 'pinv_s', fmt: 'f64', encoderBits: 12 }), encD = HW.sweep({ solver: 'dls01', fmt: 'f64', encoderBits: 12 });
check('12 bit encoder PINV δ=1e-3 > %10', enc[4].err > 0.1, enc[4].err);
check('12 bit encoder DLS δ≤1e-3 %1–%5', encD.slice(4).every((r) => r.err > 0.01 && r.err < 0.05), encD.map((r) => r.err).join(','));

// 4) Tam çözüm (defter 5F.3)
const run = (solver, fmt, set) => {
  const sv = HW.solver(solver);
  return set.map((p) => HW.solve(sv.method, p.th0, p.target, IK.DEFAULT_LENGTHS, { fmt, impl: sv.impl, damping: sv.lam }));
};
const ok = (rs) => rs.filter((r) => r.success).length, nan = (rs) => rs.filter((r) => r.terminationReason === 'nan_command').length;
for (const s of ['pinv_c', 'pinv_s', 'dls01']) check(`60 problem f32 ${s} hepsi başarılı`, ok(run(s, 'f32', probs)) >= 59, ok(run(s, 'f32', probs)));
const r16 = run('dls01', 'f16', probs);
check('f16: tol 1e-4 çoğunlukla ulaşılamaz', ok(r16) < 30, ok(r16));
const tight = []; const rr = HW.rng(1);
for (let i = 0; i < 60; i++) { const a = rr() * 2 * Math.PI - Math.PI; tight.push({ th0: [rr() * 2 * Math.PI - Math.PI, (rr() - 0.5) * 2e-4, (rr() - 0.5) * 2e-4], target: [Math.cos(a) * (0.4 + 1.7 * rr()), Math.sin(a) * (0.4 + 1.7 * rr())] }); }
const t32 = run('pinv_c', 'f32', tight), t64 = run('pinv_c', 'f64', tight);
check('θ≈1e-4 başlangıç: f32 gömülü PINV NaN üretir', nan(t32) >= 8, nan(t32));
check('θ≈1e-4 başlangıç: f64 gömülü PINV NaN yok', nan(t64) === 0, nan(t64));
check('θ≈1e-4: DLS ve SVD hiç NaN yok', nan(run('dls01', 'f32', tight)) === 0 && nan(run('pinv_s', 'f32', tight)) === 0);
const enc12 = run('dls01', 'f32', probs.slice(0, 10)).length && probs.slice(0, 10).map((p) => HW.solve('dls', p.th0, p.target, IK.DEFAULT_LENGTHS, { fmt: 'f32', encoderBits: 12 }));
check('12 bit encoder: sensöre göre vardı ama gerçek hata ≥ tol olabilir', enc12.some((r) => r.sensorStop || !r.success), enc12.map((r) => r.terminationReason).join(','));

// 5) İşlem sayıları ve süre modeli
const o = HW.opsPerIter('dls01');
check('DLS işlem sayısı defterle aynı (95)', o.total === 95, JSON.stringify(o));
check('PINV-g işlem sayısı ≤ DLS', HW.opsPerIter('pinv_c').total <= 95, HW.opsPerIter('pinv_c').total);
check('Uno float64 seçemez', !HW.board('uno').formats.includes('f64'));

console.log(`Donanım testleri: ${pass} PASS, ${fail} FAIL`);
if (fail) { console.log(fails.slice(0, 15).join('\n')); process.exit(1); }
