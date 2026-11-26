# Bir IK çözücüsünün (pinv / DLS / uyarlanır) akış diyagramı.
# Tuval, basım boyutuna (≈ 9.5 cm) yakın tutulur ki yazılar küçülmesin.
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import FancyBboxPatch, Polygon

fig, ax = plt.subplots(figsize=(4.9, 6.9))
ax.set_xlim(-0.1, 10.5); ax.set_ylim(0, 14.4); ax.axis("off")
BLUE, GREEN, ORANGE, GREY, RED = "#dbe8f7", "#dff3e4", "#fde8d4", "#eeeeee", "#f6d6d6"
FS = 9.5

def box(x, y, w, h, text, color, fs=FS):
    ax.add_patch(FancyBboxPatch((x - w / 2, y - h / 2), w, h, boxstyle="round,pad=0.02,rounding_size=0.18",
                                fc=color, ec="#333", lw=1.0))
    ax.text(x, y, text, ha="center", va="center", fontsize=fs, linespacing=1.25)

def diamond(x, y, w, h, text, fs=FS):
    ax.add_patch(Polygon([(x, y + h / 2), (x + w / 2, y), (x, y - h / 2), (x - w / 2, y)], closed=True,
                         fc=ORANGE, ec="#333", lw=1.0))
    ax.text(x, y, text, ha="center", va="center", fontsize=fs)

def arrow(x1, y1, x2, y2, label=None, lx=0.15, ly=0.0, style=None):
    kw = dict(arrowstyle="-|>", lw=1.1, color="#333")
    if style: kw["connectionstyle"] = style
    ax.annotate("", xy=(x2, y2), xytext=(x1, y1), arrowprops=kw)
    if label:
        ax.text((x1 + x2) / 2 + lx, (y1 + y2) / 2 + ly, label, fontsize=FS - 0.5, color="#333")

X = 4.0
box(X, 13.8, 7.4, 0.9, "Girdi: θ₀, p*, tol, max_iter, max_step, (λ)\nk = 0", GREY)
arrow(X, 13.35, X, 12.85)
box(X, 12.45, 5.4, 0.8, "eₖ = p* − p(θₖ)", BLUE)
arrow(X, 12.05, X, 11.6)
diamond(X, 10.85, 3.6, 1.5, "‖eₖ‖ < tol ?")
arrow(X + 1.8, 10.85, 7.6, 10.85); ax.text(X + 1.95, 11.0, "evet", fontsize=FS - 0.5)
box(8.75, 10.85, 2.3, 1.0, "DUR\n(yakınsadı)", GREEN)
arrow(X, 10.1, X, 9.6, "hayır", 0.15, 0.02)
box(X, 9.2, 5.4, 0.8, "J(θₖ)  (2×3, analitik)", BLUE)
arrow(X, 8.8, X, 8.35)
box(X, 7.35, 6.9, 2.0,
    "Ham adım Δθ\n"
    "pinv:  J⁺ eₖ\n"
    "DLS:  Jᵀ (JJᵀ + λ² I)⁻¹ eₖ  (2×2 solve)\n"
    "uyarlanır:  aynı formül, λₖ her adımda", BLUE)
arrow(X, 6.35, X, 5.9)
diamond(X, 5.15, 4.5, 1.5, "‖Δθ‖ > max_step ?", fs=FS - 1)
arrow(X + 2.25, 5.15, 7.25, 5.15); ax.text(X + 2.3, 5.3, "evet", fontsize=FS - 0.5)
box(8.8, 5.15, 3.2, 1.5, "Kırp\n(yön aynı)\nΔθ ← s·Δθ\ns = max_step / ‖Δθ‖", BLUE, fs=FS - 2)
arrow(X, 4.4, X, 3.95, "hayır", 0.15, 0.02)
arrow(8.8, 4.4, X + 2.7, 3.55, style="angle,angleA=0,angleB=90,rad=0")
box(X, 3.55, 5.4, 0.8, "θₖ₊₁ = θₖ + Δθ,   k ← k + 1", BLUE)
arrow(X, 3.15, X, 2.7)
diamond(X, 2.0, 3.6, 1.4, "k < max_iter ?")
arrow(X - 1.8, 2.0, 0.15, 2.0); ax.text(X - 2.55, 2.15, "evet", fontsize=FS - 0.5)
arrow(0.15, 2.0, X - 2.7, 12.45, style="angle,angleA=90,angleB=0,rad=0")
arrow(X + 1.8, 2.0, 7.6, 2.0); ax.text(X + 1.95, 2.15, "hayır", fontsize=FS - 0.5)
box(8.75, 2.0, 2.3, 1.0, "DUR\n(max_iter)", RED)
ax.text(0.1, 0.55, "NaN/Inf adım ya da tekil sistemde döngü\nhemen durur; durma nedeni kaydedilir.",
        fontsize=FS - 1.5, color="#444", va="center")
fig.savefig("../figures/01_iteration_flow.png", dpi=250, bbox_inches="tight")
print("kaydedildi: ../figures/01_iteration_flow.png")
