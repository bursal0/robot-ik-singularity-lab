# Yedek demo: tekilliğe yakın başlangıçta pseudoinverse ve LM'nin iterasyonları (max_step = ∞).
# Çözücüler notebook'taki fonksiyonların birebir kopyasıdır. Çıktı: demo.gif
import numpy as np, matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.animation import FuncAnimation, PillowWriter
import numpy_reference_solvers as R

L = np.array([1.0, 0.8, 0.6]); TH0 = np.deg2rad([0, 0.1, 0.1]); TG = np.array([1.8, 0.5])
INK, AMBER, TEAL, RED, GREY = "#1F2933", "#E8A33D", "#2A9D8F", "#C8553D", "#9AA5B1"
runs = {
    "Pseudoinverse": (R.pseudoinverse_ik_3r(TH0, TG, L, max_step=np.inf), RED),
    "LM": (R.adaptive_dls_ik_3r(TH0, TG, L, variant="lm", eps=0.1, lam_max=0.5, b=1e-3, max_step=np.inf), TEAL),
}

def joints(th):
    a = np.cumsum(th); pts = [[0.0, 0.0]]
    for i in range(3): pts.append([pts[-1][0] + L[i] * np.cos(a[i]), pts[-1][1] + L[i] * np.sin(a[i])])
    return np.array(pts)

# Zaman çizelgesi: her iterasyonda iki kol aynı anda hareket eder; büyük adım daha çok kare sürer.
hist = {n: np.array(r["theta_history"]) for n, (r, _) in runs.items()}
K = max(len(h) for h in hist.values()) - 1
frames = []                                   # (k, t) çiftleri: k. adımın t ∈ [0, 1] kesri
for k in range(K):
    steps = [np.linalg.norm(h[k + 1] - h[k]) for h in hist.values() if k + 1 < len(h)]
    n = int(np.clip(np.ceil(max(steps) / 4.0), 8, 70))
    frames += [(k, (j + 1) / n) for j in range(n)]
frames = [(0, 0.0)] * 12 + frames + [(K - 1, 1.0)] * 30   # başta ve sonda bekle

def state(name, k, t):
    h = hist[name]
    if k + 1 >= len(h): th = h[-1]; done = len(h) - 1; mot = sum(np.linalg.norm(np.diff(h, axis=0), axis=1))
    else:
        th = h[k] + t * (h[k + 1] - h[k]); done = k + (1 if t >= 1 else 0)
        d = np.linalg.norm(np.diff(h[: k + 1], axis=0), axis=1).sum() if k > 0 else 0.0
        mot = d + t * np.linalg.norm(h[k + 1] - h[k])
    err = np.linalg.norm(TG - R.forward_kinematics_3r(th, L))
    return th, done, mot, err

plt.rcParams.update({"font.size": 12, "font.family": "DejaVu Sans"})
fig, axs = plt.subplots(1, 2, figsize=(7.6, 4.3))
fig.subplots_adjust(left=0.02, right=0.98, top=0.82, bottom=0.01, wspace=0.05)
fig.suptitle("Tekilliğe yakın başlangıç, sınırsız adım", fontsize=17, color=INK)
art = {}
for ax, (name, (r, col)) in zip(axs, runs.items()):
    ax.add_patch(plt.Circle((0, 0), L.sum(), fill=False, ls="--", lw=1, color=GREY))
    ax.plot(*TG, marker="*", ms=16, color=AMBER, zorder=5)
    line, = ax.plot([], [], "-", color=col, lw=5, solid_capstyle="round")
    jnt, = ax.plot([], [], "o", color=INK, ms=8)
    ax.set_title(name, fontsize=20, fontweight="bold", color=col)
    txt = ax.text(0, -2.95, "", ha="center", va="top", fontsize=17, color=INK, linespacing=1.35)
    ax.set_xlim(-2.7, 2.7); ax.set_ylim(-4.3, 2.7); ax.set_aspect("equal"); ax.axis("off")
    art[name] = (line, jnt, txt)

def draw(i):
    k, t = frames[i]
    out = []
    for name, (line, jnt, txt) in art.items():
        th, done, mot, err = state(name, k, t)
        p = joints(th); line.set_data(p[:, 0], p[:, 1]); jnt.set_data(p[:-1, 0], p[:-1, 1])
        txt.set_text(f"iterasyon {done}\nhareket {mot:.1f} rad")
        out += [line, jnt, txt]
    return out

anim = FuncAnimation(fig, draw, frames=len(frames), blit=False)
anim.save("demo.gif", writer=PillowWriter(fps=12), dpi=90)
for name, (r, _) in runs.items():
    print(name, "iterasyon", r["iterations"], "toplam hareket", round(sum(r["applied_step_history"]), 2))
print("kare sayısı", len(frames))
