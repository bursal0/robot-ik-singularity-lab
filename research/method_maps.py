# Yöntem haritası: kolun çalışma alanındaki her hedef için 4 yöntemi çözer.
# Çalıştırma: python method_maps.py   (çıktı: harita_*.png)
import time
import numpy as np
import jax
import jax.numpy as jnp
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.colors import LogNorm

from jax_ik import make_batch_solver

L = np.array([1.0, 0.8, 0.6])
G = 200                       # ızgara: G × G hedef
EXTENT = 2.6                  # [-2.6, 2.6]² (erişim 2.4)
METHODS = {"pinv": "Pseudoinverse", "dls": "DLS (λ = 0.1)", "sv": "Uyarlanır (sv)", "lm": "LM"}
STARTS = {
    "duz": ("Düz kol başlangıcı θ₀ = (0°, 0.1°, 0.1°)", np.deg2rad([0.0, 0.1, 0.1])),
    "bukuk": ("Bükük kol başlangıcı θ₀ = (0°, 60°, −30°)", np.deg2rad([0.0, 60.0, -30.0])),
}

xs = np.linspace(-EXTENT, EXTENT, G)
X, Y = np.meshgrid(xs, xs)
targets = np.stack([X.ravel(), Y.ravel()], axis=1)          # (G², 2)
reachable = np.hypot(X, Y) <= L.sum()

print("JAX cihazı:", jax.devices())
results = {}
for key, (title, th0) in STARTS.items():
    theta0s = np.tile(th0, (len(targets), 1))
    for m in METHODS:
        solver = make_batch_solver(m, max_step=0.2)
        args = (jnp.asarray(theta0s), jnp.asarray(targets), jnp.asarray(L))
        jax.block_until_ready(solver(*args))                   # 1. çağrı: derleme
        t0 = time.perf_counter()
        out = jax.block_until_ready(solver(*args))             # 2. çağrı: ölçüm
        dt = time.perf_counter() - t0
        it, ok, err, mraw, mot = [np.asarray(v).reshape(G, G) for v in out]
        results[(key, m)] = dict(it=it, ok=ok, err=err, raw=mraw, mot=mot, t=dt)
        print(f"{key:6} {m:5}: {G*G} problem {dt:.2f} s | başarı (erişilebilir) "
              f"%{100*ok[reachable].mean():.1f} | medyan it {np.median(it[reachable]):.0f} | "
              f"ham adım > 10 rad: %{100*(mraw[reachable] > 10).mean():.1f}")

circle = plt.Circle((0, 0), L.sum(), fill=False, ls="--", lw=0.8, color="white")

for key, (title, th0) in STARTS.items():
    fig, axes = plt.subplots(2, 4, figsize=(17, 8.6), constrained_layout=True)
    for j, (m, name) in enumerate(METHODS.items()):
        R = results[(key, m)]
        # Üst satır: en büyük ham adım (log ölçek) — tekilliğin "patlama" haritası
        ax = axes[0, j]
        im0 = ax.imshow(np.clip(R["raw"], 1e-2, 1e4), origin="lower", extent=[-EXTENT, EXTENT] * 2,
                        norm=LogNorm(1e-2, 1e4), cmap="magma")
        ax.set_title(f"{name}\nen büyük ham adım ‖Δθ‖ (rad)", fontsize=10)
        # Alt satır: iterasyon sayısı (başarısızlar gri)
        ax2 = axes[1, j]
        itm = np.where(R["ok"], R["it"], np.nan)
        im1 = ax2.imshow(itm, origin="lower", extent=[-EXTENT, EXTENT] * 2, vmin=0, vmax=60, cmap="viridis")
        ax2.imshow(np.where(R["ok"], np.nan, 1.0), origin="lower", extent=[-EXTENT, EXTENT] * 2,
                   cmap="Greys", vmin=0, vmax=2, alpha=0.9)
        ax2.set_title(f"iterasyon (gri = başarısız)  · %{100*R['ok'][reachable].mean():.0f} başarı", fontsize=10)
        for a in (ax, ax2):
            a.add_patch(plt.Circle((0, 0), L.sum(), fill=False, ls="--", lw=0.8, color="white"))
            p = np.cumsum(np.array([[0, 0]] + [[L[i] * np.cos(th0[: i + 1].sum()), L[i] * np.sin(th0[: i + 1].sum())] for i in range(3)]), axis=0)
            a.plot(p[:, 0], p[:, 1], "-o", color="cyan", lw=2, ms=3)
            a.set_xticks([]); a.set_yticks([])
    fig.colorbar(im0, ax=axes[0, :], shrink=0.85, label="‖Δθ_ham‖ (rad, log)")
    fig.colorbar(im1, ax=axes[1, :], shrink=0.85, label="iterasyon")
    fig.suptitle(f"Yöntem haritası — {title} · {G}×{G} hedef · max_step = 0.2", fontsize=13)
    fig.savefig(f"harita_{key}.png", dpi=110)
    print("kaydedildi:", f"harita_{key}.png")
