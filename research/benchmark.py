# Süre karşılaştırması: NumPy (tek tek döngü) vs JAX (vmap + jit) — CPU ve varsa GPU.
# Colab'da GPU çalışma zamanı seçiliyse GPU otomatik ölçülür.
import time
import numpy as np
import jax
import jax.numpy as jnp

import numpy_reference_solvers as R
from jax_ik import make_batch_solver

L = np.array([1.0, 0.8, 0.6])
rng = np.random.default_rng(2026)
SIZES = [100, 1_000, 10_000, 100_000]
METHOD = "dls"          # tüm yöntemler benzer davranır; tablo DLS λ=0.1 ile

def problems(n):
    th = rng.uniform(-np.pi, np.pi, (n, 3))
    r = rng.uniform(0.4, 2.3, n); a = rng.uniform(-np.pi, np.pi, n)
    return th, np.stack([r * np.cos(a), r * np.sin(a)], 1)

def time_numpy(th, tg):
    t0 = time.perf_counter()
    for i in range(len(th)):
        R.dls_ik_3r(th[i], tg[i], L, damping=0.1)
    return time.perf_counter() - t0

def time_jax(th, tg, device):
    solver = make_batch_solver(METHOD)
    args = [jax.device_put(jnp.asarray(x), device) for x in (th, tg, L)]
    jax.block_until_ready(solver(*args))          # derleme (ölçüme dahil değil)
    best = np.inf
    for _ in range(3):                            # 3 ölçümün en iyisi
        t0 = time.perf_counter()
        jax.block_until_ready(solver(*args))
        best = min(best, time.perf_counter() - t0)
    return best

devices = {"JAX CPU": jax.devices("cpu")[0]}
try:
    devices["JAX GPU"] = jax.devices("gpu")[0]
except RuntimeError:
    pass

rows = []
for n in SIZES:
    th, tg = problems(n)
    row = {"N": n}
    if n <= 10_000:                               # NumPy 100 000'de çok uzun sürer: 10 000'den ölçeklenir
        row["NumPy"] = time_numpy(th, tg)
    else:
        row["NumPy"] = rows[-1]["NumPy"] * n / rows[-1]["N"]
        row["NumPy_tahmini"] = True
    for name, dev in devices.items():
        row[name] = time_jax(th, tg, dev)
    rows.append(row)
    print(f"N = {n:>7,}  NumPy {row['NumPy']:8.3f} s{' (tahmin)' if row.get('NumPy_tahmini') else ''}  "
          + "  ".join(f"{k} {row[k]:7.4f} s (×{row['NumPy']/row[k]:,.0f})" for k in devices))
