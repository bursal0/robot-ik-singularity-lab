/* ==========================================================================
 * Robot IK Singularity Lab — Nümerik çekirdek (ik.js)
 * --------------------------------------------------------------------------
 * Bu dosya Colab defterindeki Python fonksiyonlarının JavaScript'e BİREBİR
 * aktarımıdır:
 *   forward_kinematics_3r  -> IK.fk
 *   jacobian_3r            -> IK.jacobian
 *   numerical_jacobian_3r  -> IK.numericalJacobian
 *   pseudoinverse_ik_3r    -> IK.solve('pinv', ...)
 *   dls_ik_3r              -> IK.solve('dls', ...)
 *
 * Aynı durdurma kuralları (tol, max_iter), aynı adım kırpma (max_step: üç
 * eklemin TOPLAM vektör normu), aynı theta_history / error_history kayıt
 * mantığı kullanılır. tests/ klasöründeki test, sonuçları doğrudan Python
 * fonksiyonlarının çıktısıyla karşılaştırır.
 *
 * Grafik/arayüz kodu bu dosyada YOKTUR; yalnızca matematik vardır.
 * ========================================================================== */
(function (root) {
  'use strict';

  /** Proje rehberindeki kol uzunlukları: L1, L2, L3 (toplam erişim 2.4). */
  const DEFAULT_LENGTHS = [1.0, 0.8, 0.6];

  /** Python fonksiyonlarının varsayılan parametreleri. */
  const DEFAULTS = Object.freeze({ tol: 1e-4, maxIter: 150, maxStep: 0.2, damping: 0.1 });
  const ADAPTIVE = Object.freeze({ eps: 0.1, lamMax: 0.5, b: 1e-3 });

  // ------------------------------------------------------------------------
  // Küçük vektör yardımcıları
  // ------------------------------------------------------------------------
  const norm2 = (v) => Math.sqrt(v[0] * v[0] + v[1] * v[1]);
  const norm3 = (v) => Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
  const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

  /** Jᵀ u  (J: 2×3, u: 2-vektör) -> 3-vektör */
  function JTu(J, u) {
    return [
      J[0][0] * u[0] + J[1][0] * u[1],
      J[0][1] * u[0] + J[1][1] * u[1],
      J[0][2] * u[0] + J[1][2] * u[1],
    ];
  }

  /** J d  (J: 2×3, d: 3-vektör) -> 2-vektör */
  function Jd(J, d) {
    return [
      J[0][0] * d[0] + J[0][1] * d[1] + J[0][2] * d[2],
      J[1][0] * d[0] + J[1][1] * d[1] + J[1][2] * d[2],
    ];
  }

  // ------------------------------------------------------------------------
  // 1) İleri kinematik:  p(θ) = (x, y)
  //    x = L1 cos θ1 + L2 cos(θ1+θ2) + L3 cos(θ1+θ2+θ3)
  //    y = L1 sin θ1 + L2 sin(θ1+θ2) + L3 sin(θ1+θ2+θ3)
  // ------------------------------------------------------------------------
  function fk(theta, L = DEFAULT_LENGTHS) {
    const a1 = theta[0];
    const a12 = theta[0] + theta[1];
    const a123 = theta[0] + theta[1] + theta[2];
    const x = L[0] * Math.cos(a1) + L[1] * Math.cos(a12) + L[2] * Math.cos(a123);
    const y = L[0] * Math.sin(a1) + L[1] * Math.sin(a12) + L[2] * Math.sin(a123);
    return [x, y];
  }

  /** Çizim için: taban, dirsekler ve uç noktası (4 nokta). */
  function jointPoints(theta, L = DEFAULT_LENGTHS) {
    const pts = [[0, 0]];
    let angle = 0, x = 0, y = 0;
    for (let i = 0; i < 3; i++) {
      angle += theta[i];
      x += L[i] * Math.cos(angle);
      y += L[i] * Math.sin(angle);
      pts.push([x, y]);
    }
    return pts;
  }

  // ------------------------------------------------------------------------
  // 2) Analitik Jacobian  J_ij = ∂p_i / ∂θ_j   (2×3)
  // ------------------------------------------------------------------------
  function jacobian(theta, L = DEFAULT_LENGTHS) {
    const a1 = theta[0];
    const a12 = theta[0] + theta[1];
    const a123 = theta[0] + theta[1] + theta[2];
    const j11 = -L[0] * Math.sin(a1) - L[1] * Math.sin(a12) - L[2] * Math.sin(a123);
    const j12 = -L[1] * Math.sin(a12) - L[2] * Math.sin(a123);
    const j13 = -L[2] * Math.sin(a123);
    const j21 = L[0] * Math.cos(a1) + L[1] * Math.cos(a12) + L[2] * Math.cos(a123);
    const j22 = L[1] * Math.cos(a12) + L[2] * Math.cos(a123);
    const j23 = L[2] * Math.cos(a123);
    return [[j11, j12, j13], [j21, j22, j23]];
  }

  /** Merkezî sonlu fark ile sayısal Jacobian (doğrulama testi için). */
  function numericalJacobian(theta, L = DEFAULT_LENGTHS, h = 1e-5) {
    const J = [[0, 0, 0], [0, 0, 0]];
    for (let i = 0; i < 3; i++) {
      const tp = theta.slice(), tm = theta.slice();
      tp[i] += h;
      tm[i] -= h;
      const pp = fk(tp, L), pm = fk(tm, L);
      J[0][i] = (pp[0] - pm[0]) / (2 * h);
      J[1][i] = (pp[1] - pm[1]) / (2 * h);
    }
    return J;
  }

  // ------------------------------------------------------------------------
  // 3) 2×3 Jacobian'ın tekil değer ayrışımı (SVD):  J = σ1 u1 v1ᵀ + σ2 u2 v2ᵀ
  //    σ²'ler, JJᵀ (2×2 simetrik) matrisinin özdeğerleridir.
  //    det(JJᵀ) Cauchy–Binet ile 2×2 minörlerin kareler toplamı olarak
  //    hesaplanır; böylece σ2 çok küçükken bile çıkarma kaynaklı hassasiyet
  //    kaybı olmaz.  σ2 = sqrt(det / σ1²).
  // ------------------------------------------------------------------------
  function svd(J) {
    const r0 = J[0], r1 = J[1];
    const a = dot3(r0, r0), b = dot3(r0, r1), c = dot3(r1, r1);
    const m12 = r0[0] * r1[1] - r0[1] * r1[0];
    const m13 = r0[0] * r1[2] - r0[2] * r1[0];
    const m23 = r0[1] * r1[2] - r0[2] * r1[1];
    const det = m12 * m12 + m13 * m13 + m23 * m23;

    const half = (a - c) / 2;
    const disc = Math.sqrt(half * half + b * b);
    const l1 = (a + c) / 2 + disc;
    const l2 = l1 > 0 ? det / l1 : 0;
    const s1 = Math.sqrt(Math.max(0, l1));
    const s2 = Math.sqrt(Math.max(0, l2));

    // u1: JJᵀ'nin büyük özdeğerine ait özvektör (sayısal olarak kararlı dal seçilir)
    let u1;
    if (disc === 0) u1 = [1, 0];
    else if (a >= c) u1 = [l1 - c, b];
    else u1 = [b, l1 - a];
    const nu = norm2(u1);
    u1 = [u1[0] / nu, u1[1] / nu];
    const u2 = [-u1[1], u1[0]];

    // v_i = Jᵀ u_i / σ_i  (eklem uzayındaki karşılık gelen yönler)
    const w1 = JTu(J, u1), w2 = JTu(J, u2);
    const n1 = norm3(w1), n2 = norm3(w2);
    const v1 = n1 > 0 ? w1.map((x) => x / n1) : [1, 0, 0];
    let v2;
    if (n2 > 1e-300) {
      v2 = w2.map((x) => x / n2);
    } else {
      // σ2 = 0: yalnızca görselleştirme için v1'e dik bir birim vektör
      const k = Math.abs(v1[0]) < 0.6 ? 0 : (Math.abs(v1[1]) < 0.6 ? 1 : 2);
      const e = [0, 0, 0]; e[k] = 1;
      const p = dot3(e, v1);
      v2 = [e[0] - p * v1[0], e[1] - p * v1[1], e[2] - p * v1[2]];
      const nv = norm3(v2);
      v2 = v2.map((x) => x / nv);
    }
    const cond = s2 < 1e-10 ? Infinity : s1 / s2; // Python hücresiyle aynı kural
    return { s1, s2, u1, u2, v1, v2, cond };
  }

  // ------------------------------------------------------------------------
  // 4) Adım formülleri
  // ------------------------------------------------------------------------

  /** Pseudoinverse (Newton tipi) adım:  Δθ = J⁺ e = Σ (u_i·e / σ_i) v_i
   *  numpy.linalg.pinv ile aynı kesme kuralı: σ_i ≤ rcond·σ_max ise yön atılır. */
  function pinvStep(J, e, rcond = 1e-15) {
    const S = svd(J);
    const cutoff = rcond * S.s1;
    const d = [0, 0, 0];
    const parts = [[S.s1, S.u1, S.v1], [S.s2, S.u2, S.v2]];
    for (const [s, u, v] of parts) {
      if (s > cutoff) {
        const coef = (u[0] * e[0] + u[1] * e[1]) / s;
        d[0] += coef * v[0]; d[1] += coef * v[1]; d[2] += coef * v[2];
      }
    }
    return d;
  }

  /** 2×2 doğrusal sistem çözümü (kısmi pivotlamalı LU, np.linalg.solve gibi). */
  function solve2(A, rhs) {
    let a00 = A[0][0], a01 = A[0][1], a10 = A[1][0], a11 = A[1][1];
    let b0 = rhs[0], b1 = rhs[1];
    if (Math.abs(a10) > Math.abs(a00)) {
      [a00, a01, a10, a11] = [a10, a11, a00, a01];
      [b0, b1] = [b1, b0];
    }
    if (a00 === 0) throw new Error('Singular matrix');
    const l = a10 / a00;
    const u11 = a11 - l * a01;
    if (u11 === 0) throw new Error('Singular matrix');
    const z1 = (b1 - l * b0) / u11;
    const z0 = (b0 - a01 * z1) / a00;
    return [z0, z1];
  }

  /** DLS adımı:  Δθ = Jᵀ (J Jᵀ + λ² I)⁻¹ e   (açık ters alınmaz, sistem çözülür) */
  function dlsStep(J, e, damping) {
    return dlsStepLam2(J, e, damping * damping);
  }

  /** Aynı DLS adımı, doğrudan λ² ile (uyarlanır yöntemler λ²'yi hesaplar). */
  function dlsStepLam2(J, e, lam2) {
    const r0 = J[0], r1 = J[1];
    const A = [[dot3(r0, r0) + lam2, dot3(r0, r1)], [dot3(r1, r0), dot3(r1, r1) + lam2]];
    const z = solve2(A, e);
    return JTu(J, z);
  }

  // ------------------------------------------------------------------------
  // 5) Tam iteratif çözücü  (pseudoinverse_ik_3r / dls_ik_3r'nin birebir karşılığı)
  //    method: 'pinv' | 'dls' | 'sv' | 'lm'
  //      'sv' = uyarlanır sönümleme (Maciejewski & Klein 1988):
  //             λ² = 0, σ_min ≥ ε ise;  λ² = λ_max²·(1 − (σ_min/ε)²), değilse
  //      'lm' = Levenberg–Marquardt (Sugihara 2011):  λ² = ½‖e‖² + b
  //      (adaptive_dls_ik_3r'nin birebir karşılığı; λ² = 0 iken pseudoinverse adımı)
  //    opts: { tol, maxIter, maxStep (Infinity = sınırsız), damping, eps, lamMax, b }
  //    Dönüş: Python sözlüğündeki tüm alanlar + görselleştirme için 'steps'.
  // ------------------------------------------------------------------------
  function solve(method, theta0, target, L = DEFAULT_LENGTHS, opts = {}) {
    const tol = opts.tol ?? DEFAULTS.tol;
    const maxIter = opts.maxIter ?? DEFAULTS.maxIter;
    const maxStep = opts.maxStep ?? DEFAULTS.maxStep;
    const damping = opts.damping ?? DEFAULTS.damping;
    const locked = opts.locked && opts.locked.length ? opts.locked : null;
    const eps = opts.eps ?? ADAPTIVE.eps, lamMax = opts.lamMax ?? ADAPTIVE.lamMax, bLM = opts.b ?? ADAPTIVE.b;
    const adaptive = method === 'sv' || method === 'lm';
    if (adaptive && !(eps > 0 && lamMax >= 0 && bLM > 0)) throw new Error('eps > 0, lamMax ≥ 0, b > 0 olmalıdır.');
    if (method === 'dls' && !(Number.isFinite(damping) && damping > 0)) {
      throw new Error('damping pozitif ve sonlu olmalıdır.');
    }

    let theta = theta0.slice();
    let terminationReason = 'max_iter';
    const thetaHistory = [], errorHistory = [];
    const rawStepHistory = [], appliedStepHistory = [];
    const lambdaHistory = [], sigmaMinHistory = []; // uyarlanır yöntemlerde her iterasyonun λ_k ve σ_min'i
    const steps = []; // her iterasyonun ayrıntılı kaydı (Matematik Mikroskobu için)

    for (let k = 0; k < maxIter; k++) {
      const pos = fk(theta, L);
      const e = [target[0] - pos[0], target[1] - pos[1]];
      const err = norm2(e);
      thetaHistory.push(theta.slice());
      errorHistory.push(err);
      if (err < tol) { terminationReason = 'converged'; break; }

      const J = jacobian(theta, L);
      // Kilitli eklem (oyundaki arıza senaryosu): o eklemin sütunu sıfırlanır,
      // böylece çözücü yalnızca serbest eklemleri kullanır. Varsayılan: kilit yok.
      if (locked) for (const j of locked) { J[0][j] = 0; J[1][j] = 0; }
      let d, lam = method === 'dls' ? damping : 0, sigmaMin = null;
      if (adaptive) {
        sigmaMin = svd(J).s2;
        let lam2;
        if (method === 'sv') lam2 = sigmaMin >= eps ? 0 : lamMax * lamMax * (1 - (sigmaMin / eps) ** 2);
        else lam2 = 0.5 * err * err + bLM;
        lam2 = Math.max(0, lam2);
        lam = Math.sqrt(lam2);
        lambdaHistory.push(lam); sigmaMinHistory.push(sigmaMin);
        try {
          d = lam2 === 0 ? pinvStep(J, e) : dlsStepLam2(J, e, lam2);
        } catch (_) { terminationReason = 'linear_solve_failed'; break; }
        if (!d.every(Number.isFinite)) { terminationReason = 'non_finite_step'; break; }
      } else try {
        d = method === 'pinv' ? pinvStep(J, e) : dlsStep(J, e, damping);
        if (!d.every(Number.isFinite)) { terminationReason = 'non_finite_step'; break; }
      } catch (_) {
        terminationReason = method === 'pinv' ? 'pinv_failed' : 'linear_solve_failed';
        break;
      }

      const rawNorm = norm3(d);
      rawStepHistory.push(rawNorm);
      let applied = d, scale = 1;
      if (rawNorm > maxStep) {
        scale = maxStep / rawNorm;
        applied = [d[0] * scale, d[1] * scale, d[2] * scale];
      }
      const appliedNorm = norm3(applied);
      appliedStepHistory.push(appliedNorm);

      steps.push({ k, theta: theta.slice(), pos, e, err, J, svd: svd(J),
        raw: d, rawNorm, applied, appliedNorm, scale, clipped: scale < 1, lam, sigmaMin });

      theta = [theta[0] + applied[0], theta[1] + applied[1], theta[2] + applied[2]];
    }

    const finalPosition = fk(theta, L);
    const finalError = norm2([target[0] - finalPosition[0], target[1] - finalPosition[1]]);
    if (finalError < tol) terminationReason = 'converged';

    const last = thetaHistory[thetaHistory.length - 1];
    if (last && !(last[0] === theta[0] && last[1] === theta[1] && last[2] === theta[2])) {
      thetaHistory.push(theta.slice());
      errorHistory.push(finalError);
    }

    return {
      method, damping: method === 'dls' ? damping : null, tol, maxIter, maxStep,
      adaptive: adaptive ? { eps, lamMax, b: bLM } : null,
      lambdaHistory, sigmaMinHistory,
      theta0: theta0.slice(), target: target.slice(), lengths: L.slice(),
      theta,
      thetaHistory, errorHistory, rawStepHistory, appliedStepHistory, steps,
      finalError,
      iterations: appliedStepHistory.length,
      success: finalError < tol,
      terminationReason,
    };
  }

  // ------------------------------------------------------------------------
  // 6) Analiz yardımcıları (Python'daki deney hücrelerinin karşılıkları)
  // ------------------------------------------------------------------------

  /** Tek adım analizi (Cell 43): ham adım, lineer artık ve gerçek hata. */
  function singleStep(theta, e, L, method, damping) {
    const J = jacobian(theta, L);
    const d = method === 'pinv' ? pinvStep(J, e) : dlsStep(J, e, damping);
    const Je = Jd(J, d);
    const linearResidual = norm2([e[0] - Je[0], e[1] - Je[1]]);
    const p0 = fk(theta, L);
    const target = [p0[0] + e[0], p0[1] + e[1]];
    const p1 = fk([theta[0] + d[0], theta[1] + d[1], theta[2] + d[2]], L);
    const actualError = norm2([target[0] - p1[0], target[1] - p1[1]]);
    return { delta: d, rawNorm: norm3(d), linearResidual, actualError, initialError: norm2(e) };
  }

  /** Hareket maliyeti (Bölüm 5.8): toplam eklem hareketi, uç yolu ve yol oranı. */
  function motionStats(result) {
    const L = result.lengths;
    const totalJointMotion = result.appliedStepHistory.reduce((s, x) => s + x, 0);
    const pts = result.thetaHistory.map((t) => fk(t, L));
    let path = 0;
    for (let i = 1; i < pts.length; i++) path += norm2([pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]]);
    const p0 = fk(result.theta0, L);
    const straight = norm2([result.target[0] - p0[0], result.target[1] - p0[1]]);
    return {
      totalJointMotion,
      endEffectorPath: path,
      pathRatio: straight > 0 ? path / straight : NaN,
      maxRawStep: result.rawStepHistory.length ? Math.max(...result.rawStepHistory) : 0,
      clippedSteps: result.rawStepHistory.filter((r) => r > result.maxStep + 1e-12).length,
    };
  }

  /** Erişim bilgisi: hedef çalışma alanının içinde mi, sınırda mı, dışında mı? */
  function reachInfo(target, L = DEFAULT_LENGTHS) {
    const r = norm2(target);
    const rMax = L[0] + L[1] + L[2];
    const rMin = Math.max(0, 2 * Math.max(...L) - rMax);
    return {
      r, rMax, rMin,
      ratio: r / rMax,
      reachable: r <= rMax && r >= rMin,
      minPossibleError: r > rMax ? r - rMax : (r < rMin ? rMin - r : 0),
    };
  }

  const deg = (r) => (r * 180) / Math.PI;
  const rad = (d) => (d * Math.PI) / 180;

  const api = {
    DEFAULT_LENGTHS, DEFAULTS, ADAPTIVE,
    fk, jointPoints, jacobian, numericalJacobian, svd,
    pinvStep, dlsStep, dlsStepLam2, solve2, solve, singleStep, motionStats, reachInfo,
    deg, rad, norm2, norm3, Jd, JTu,
  };
  root.IK = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
