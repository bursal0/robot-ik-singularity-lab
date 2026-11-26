# =============================================================================
# JAX ile toplu (batched) ters kinematik çözücü
#
# Amaç: NumPy'deki pseudoinverse_ik_3r / dls_ik_3r / adaptive_dls_ik_3r
# fonksiyonlarının AYNI algoritmasını, binlerce problemi aynı anda çözebilecek
# biçimde yazmak.
#
#   - Tek bir problemi çözen fonksiyon yazılır  ->  solve_one(...)
#   - jax.vmap onu "N problemi birlikte çözen" fonksiyona çevirir
#   - jax.jit derler (CPU'da da GPU'da da aynı kod çalışır)
#
# Python'daki `for k in range(max_iter): ... if err < tol: break` döngüsü
# GPU'da doğrudan yazılamaz: her problem farklı iterasyonda biter.
# Bunun yerine jax.lax.while_loop kullanılır. vmap altında döngü, en yavaş
# problem bitene kadar sürer; bitmiş problemlerin durumu DONDURULUR
# (artık güncellenmez). Yani her problemin sonucu, tek başına
# çözülseydi alacağı sonuçla aynıdır.
# =============================================================================
import jax
import jax.numpy as jnp
from jax import lax

# NumPy ile birebir karşılaştırma yapabilmek için 64 bit kayan nokta.
# (JAX varsayılan olarak 32 bit kullanır.)
jax.config.update("jax_enable_x64", True)

METHODS = ("pinv", "dls", "sv", "lm")


def fk(theta, L):
    """İleri kinematik: eklem açıları -> uç nokta (x, y)."""
    a1 = theta[0]
    a12 = theta[0] + theta[1]
    a123 = a12 + theta[2]
    x = L[0] * jnp.cos(a1) + L[1] * jnp.cos(a12) + L[2] * jnp.cos(a123)
    y = L[0] * jnp.sin(a1) + L[1] * jnp.sin(a12) + L[2] * jnp.sin(a123)
    return jnp.array([x, y])


def jacobian(theta, L):
    """Analitik 2×3 Jacobian (jacobian_3r ile aynı formüller)."""
    a1 = theta[0]
    a12 = theta[0] + theta[1]
    a123 = a12 + theta[2]
    s1, s12, s123 = jnp.sin(a1), jnp.sin(a12), jnp.sin(a123)
    c1, c12, c123 = jnp.cos(a1), jnp.cos(a12), jnp.cos(a123)
    return jnp.array([
        [-L[0] * s1 - L[1] * s12 - L[2] * s123, -L[1] * s12 - L[2] * s123, -L[2] * s123],
        [ L[0] * c1 + L[1] * c12 + L[2] * c123,  L[1] * c12 + L[2] * c123,  L[2] * c123],
    ])


def svd_2x3(J):
    """2×3 matrisin kapalı form SVD'si (genel SVD rutininden çok daha hızlı).

    σ₁², σ₂²  =  JJᵀ (2×2 simetrik) matrisinin özdeğerleri  ->  ikinci derece denklemin kökleri.
    σ₂ küçükken  λ₂ = (a+c)/2 − disc  çıkarması hassasiyet kaybeder; bunun yerine
    det(JJᵀ) Cauchy–Binet ile (2×2 minörlerin kareleri toplamı) hesaplanır:
        σ₂² = det(JJᵀ) / σ₁²
    Dönüş: s1, s2, u1, u2, v1, v2   (J = σ₁u₁v₁ᵀ + σ₂u₂v₂ᵀ)
    """
    r0, r1 = J[0], J[1]
    a, b, c = r0 @ r0, r0 @ r1, r1 @ r1
    m12 = r0[0] * r1[1] - r0[1] * r1[0]
    m13 = r0[0] * r1[2] - r0[2] * r1[0]
    m23 = r0[1] * r1[2] - r0[2] * r1[1]
    det = m12 ** 2 + m13 ** 2 + m23 ** 2
    half = (a - c) / 2
    disc = jnp.sqrt(half ** 2 + b ** 2)
    l1 = (a + c) / 2 + disc
    l2 = jnp.where(l1 > 0, det / jnp.where(l1 > 0, l1, 1.0), 0.0)
    s1, s2 = jnp.sqrt(jnp.maximum(l1, 0.0)), jnp.sqrt(jnp.maximum(l2, 0.0))
    # u1: JJᵀ'nin büyük özdeğerine ait özvektör (sayısal olarak kararlı dal seçilir)
    u1 = jnp.where(disc == 0, jnp.array([1.0, 0.0]),
                   jnp.where(a >= c, jnp.stack([l1 - c, b]), jnp.stack([b, l1 - a])))
    u1 = u1 / jnp.linalg.norm(u1)
    u2 = jnp.stack([-u1[1], u1[0]])
    # v_i = Jᵀ u_i / ‖Jᵀ u_i‖
    w1, w2 = J.T @ u1, J.T @ u2
    n1, n2 = jnp.linalg.norm(w1), jnp.linalg.norm(w2)
    v1 = w1 / jnp.where(n1 > 0, n1, 1.0)
    v2 = w2 / jnp.where(n2 > 1e-300, n2, 1.0)
    return s1, s2, u1, u2, v1, v2


def pinv_step(J, e):
    """Δθ = J⁺ e = Σ (uᵢᵀe / σᵢ) vᵢ.
    np.linalg.pinv ile aynı kural: σᵢ ≤ 1e-15·σ_max ise o yön atılır (kazanç 0)."""
    s1, s2, u1, u2, v1, v2 = svd_2x3(J)
    cut = 1e-15 * s1
    g1 = jnp.where(s1 > cut, (u1 @ e) / jnp.where(s1 > 0, s1, 1.0), 0.0)
    g2 = jnp.where(s2 > cut, (u2 @ e) / jnp.where(s2 > cut, s2, 1.0), 0.0)
    return g1 * v1 + g2 * v2


def solve_2x2(A, rhs):
    """2×2 doğrusal sistem: kısmi pivotlamalı LU (np.linalg.solve'un yaptığı işlem).
    Genel jnp.linalg.solve rutini bu küçük boyut için gereksiz derecede yavaş."""
    swap = jnp.abs(A[1, 0]) > jnp.abs(A[0, 0])          # pivot: sütundaki büyük eleman üste
    a00 = jnp.where(swap, A[1, 0], A[0, 0]); a01 = jnp.where(swap, A[1, 1], A[0, 1])
    a10 = jnp.where(swap, A[0, 0], A[1, 0]); a11 = jnp.where(swap, A[0, 1], A[1, 1])
    b0 = jnp.where(swap, rhs[1], rhs[0]);    b1 = jnp.where(swap, rhs[0], rhs[1])
    l = a10 / a00                                          # L çarpanı
    u11 = a11 - l * a01                                    # U'nun köşe elemanı
    z1 = (b1 - l * b0) / u11                               # geri yerine koyma
    z0 = (b0 - a01 * z1) / a00
    return jnp.stack([z0, z1])


def dls_step(J, e, lam2):
    """Δθ = Jᵀ (J Jᵀ + λ² I)⁻¹ e  (2×2 sistem çözülür, ters alınmaz)."""
    A = J @ J.T + lam2 * jnp.eye(2)
    return J.T @ solve_2x2(A, e)


def solve_one(theta0, target, L, method, damping=0.1, eps=0.1, lam_max=0.5,
              b=1e-3, tol=1e-4, max_iter=150, max_step=0.2):
    """TEK bir IK problemini çözer. `method` derleme anında sabittir (Python dizgesi).

    Dönüş: (iterasyon, başarı, son hata, en büyük ham adım, toplam eklem hareketi)
    — NumPy sözlüğündeki iterations, success, final_error, max(raw_step_history),
      sum(applied_step_history) değerlerinin karşılığı.
    """
    def error_of(theta):
        return jnp.linalg.norm(target - fk(theta, L))

    # Döngü durumu: (k, θ, hata, en büyük ham adım, toplam hareket, bozuk_mu)
    # (while_loop her turda aynı veri tiplerini ister; o yüzden tipler açıkça veriliyor)
    state0 = (jnp.array(0), theta0, error_of(theta0), jnp.array(0.0), jnp.array(0.0), jnp.array(False))

    def keep_going(state):
        k, theta, err, max_raw, motion, bad = state
        # NumPy'deki: for k < max_iter  ve  if err < tol: break  ve  sonlu olmayan adımda break
        return (k < max_iter) & (err >= tol) & (~bad)

    def one_iteration(state):
        k, theta, err, max_raw, motion, bad = state
        e = target - fk(theta, L)
        J = jacobian(theta, L)

        if method == "pinv":
            d = pinv_step(J, e)
        elif method == "dls":
            d = dls_step(J, e, damping ** 2)
        else:
            # Uyarlanır yöntemler: λ her iterasyonda yeniden seçilir
            sigma_min = svd_2x3(J)[1]
            if method == "sv":
                lam2 = jnp.where(sigma_min >= eps, 0.0,
                                 lam_max ** 2 * (1.0 - (sigma_min / eps) ** 2))
            else:  # "lm"
                lam2 = 0.5 * err ** 2 + b
            lam2 = jnp.maximum(lam2, 0.0)
            # λ² = 0 ise pseudoinverse adımı (adaptive_dls_ik_3r ile aynı)
            d = jnp.where(lam2 == 0.0, pinv_step(J, e), dls_step(J, e, jnp.where(lam2 == 0.0, 1.0, lam2)))

        finite = jnp.all(jnp.isfinite(d))
        raw = jnp.linalg.norm(d)
        # max_step kırpması: yön korunur, boy kısaltılır
        scale = jnp.where(raw > max_step, max_step / raw, 1.0)
        applied = d * scale
        new_theta = theta + applied

        # Sonlu olmayan adımda NumPy döngüden çıkar ve θ'yı değiştirmez
        theta_out = jnp.where(finite, new_theta, theta)
        return (
            jnp.where(finite, k + 1, k),
            theta_out,
            error_of(theta_out),
            jnp.where(finite, jnp.maximum(max_raw, raw), max_raw),
            jnp.where(finite, motion + jnp.linalg.norm(applied), motion),
            ~finite,
        )

    k, theta, err, max_raw, motion, bad = lax.while_loop(keep_going, one_iteration, state0)
    return k, err < tol, err, max_raw, motion


def make_batch_solver(method, **opts):
    """N problemi birlikte çözen derlenmiş fonksiyon döndürür.

    Girdi: theta0s (N, 3), targets (N, 2), L (3,)
    Çıktı: her biri (N,) boyutunda 5 dizi
    """
    def single(theta0, target, L):
        return solve_one(theta0, target, L, method, **opts)
    # vmap: theta0 ve target'ın 0. ekseni üzerinde paralelleştir, L ortak
    return jax.jit(jax.vmap(single, in_axes=(0, 0, None)))
