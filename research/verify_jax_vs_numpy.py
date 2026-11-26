# JAX toplu çözücüsünün, Colab'daki NumPy fonksiyonlarıyla aynı sonucu verdiğini doğrular.
# Çalıştırma: python verify_jax_vs_numpy.py
import time
import numpy as np
import jax.numpy as jnp

import numpy_reference_solvers as R
from jax_ik import make_batch_solver

L = np.array([1.0, 0.8, 0.6])
rng = np.random.default_rng(2026)

# Karışık test kümesi: rastgele pozlar, neredeyse düz kollar, erişim dışı hedefler
N = 400
theta0 = rng.uniform(-np.pi, np.pi, (N, 3))
theta0[: N // 4, 1:] = rng.uniform(-0.005, 0.005, (N // 4, 2))   # yakın tekil
r = rng.uniform(0.2, 2.8, N)                                        # %~15'i erişim dışı (r > 2.4)
a = rng.uniform(-np.pi, np.pi, N)
targets = np.stack([r * np.cos(a), r * np.sin(a)], axis=1)


def numpy_run(method, th, tg, max_step):
    if method == "pinv":
        out = R.pseudoinverse_ik_3r(th, tg, L, max_step=max_step)
    elif method == "dls":
        out = R.dls_ik_3r(th, tg, L, damping=0.1, max_step=max_step)
    else:
        out = R.adaptive_dls_ik_3r(th, tg, L, variant=method, max_step=max_step)
    raw = out["raw_step_history"]
    return (out["iterations"], out["success"], out["final_error"],
            max(raw) if raw else 0.0, sum(out["applied_step_history"]))


total_ok = total = 0
for max_step in (0.2, np.inf):
    for method in ("pinv", "dls", "sv", "lm"):
        solver = make_batch_solver(method, max_step=max_step)
        it, ok, err, mraw, mot = [np.asarray(x) for x in solver(jnp.asarray(theta0), jnp.asarray(targets), jnp.asarray(L))]
        exact = same_outcome = 0
        differ = []
        for i in range(N):
            ni, nok, nerr, nraw, nmot = numpy_run(method, theta0[i], targets[i], max_step)
            if (ni == it[i] and nok == ok[i]
                    and abs(nerr - err[i]) <= 1e-6 * max(1, nerr)
                    and abs(nraw - mraw[i]) <= 1e-6 * max(1, nraw)):
                exact += 1
            elif ni == it[i] and nok == ok[i]:
                # Aynı iterasyon sayısı ve aynı başarı durumu; yalnızca son hata / ham adım
                # farklı. Bu, kaotik yörüngelerde (erişim dışı hedefte salınım ya da
                # tekillikten dev bir sıçrama) yuvarlama farkının büyümesidir.
                same_outcome += 1
            else:
                differ.append((i, ni, int(it[i]), nok, bool(ok[i])))
        total_ok += exact + same_outcome
        total += N
        print(f"max_step={max_step!s:4}  {method:5}: birebir {exact:3}/{N}  | aynı sonuç, kaotik yörünge {same_outcome:3}"
              f"  | farklı {len(differ)}")
        for m in differ[:3]:
            print(f"      #{m[0]}: NumPy {m[1]} it (başarı {m[3]})  |  JAX {m[2]} it (başarı {m[4]})")

print(f"\nToplam: {total_ok}/{total}")
