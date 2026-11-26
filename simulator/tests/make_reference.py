"""
Python referans sonuçlarını üretir.

Öğrencinin Colab defterindeki ORİJİNAL fonksiyonlar (forward_kinematics_3r,
jacobian_3r, pseudoinverse_ik_3r, dls_ik_3r) notebook dökümünden okunup
çalıştırılır; sonuçlar tests/reference.json dosyasına yazılır.
JavaScript çekirdeği (js/ik.js) bu dosyayla karşılaştırılır: tests/ik.test.js

Çalıştırma:  python3 tests/make_reference.py
"""
import json
import re
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
SRC = HERE.parent.parent / "MAT353_Tum_Calisma_Arsivi" / "notebook_dokumu" / "MAT353_Robot_IK_Lab_Interactive_KOD.py"


def load_student_functions():
    text = SRC.read_text(encoding="utf-8")
    ns = {"np": np}
    for name in ["forward_kinematics_3r", "jacobian_3r", "pseudoinverse_ik_3r", "dls_ik_3r"]:
        m = re.search(rf"^def {name}\(.*?(?=^# =+ Cell)", text, re.S | re.M)
        if not m:
            raise RuntimeError(f"{name} bulunamadı")
        exec(m.group(0), ns)
    return ns


F = load_student_functions()
L = np.array([1.0, 0.8, 0.6])


def run(method, theta0, target, damping=None, max_step=0.2):
    if method == "pinv":
        r = F["pseudoinverse_ik_3r"](theta0, target, L, max_step=max_step)
    else:
        r = F["dls_ik_3r"](theta0, target, L, damping=damping, max_step=max_step)
    raw = r["raw_step_history"]
    return {
        "method": method,
        "damping": damping,
        "max_step": None if np.isinf(max_step) else max_step,
        "theta0": list(map(float, theta0)),
        "target": list(map(float, target)),
        "iterations": int(r["iterations"]),
        "success": bool(r["success"]),
        "final_error": float(r["final_error"]),
        "termination_reason": r["termination_reason"],
        "max_raw_step": float(max(raw, default=0)),
        "total_joint_motion": float(np.sum(r["applied_step_history"])),
        "final_theta": list(map(float, r["theta"])),
    }


cases = []

# --- Cell 40: üç temel senaryo ------------------------------------------------
basic = {
    "Normal hedef": ([0, 60, -30], [1.5, 1.2]),
    "Tekil başlangıç": ([0, 0, 0], [1.8, 0.5]),
    "Erişilemeyen hedef": ([0, 60, -30], [3.0, 1.0]),
}
for name, (th, tg) in basic.items():
    th = np.deg2rad(th)
    tg = np.array(tg, float)
    cases.append({"group": "basic", "name": name, **run("pinv", th, tg)})
    cases.append({"group": "basic", "name": name, **run("dls", th, tg, damping=0.1)})

# --- Cell 44: tam IK λ taraması ------------------------------------------------
near = np.deg2rad([0, 0.1, 0.1])
sweep = {
    "Normal": (np.deg2rad([0, 60, -30]), np.array([1.5, 1.2])),
    "Near singular": (near, F["forward_kinematics_3r"](near, L) + np.array([-0.05, 0.05])),
    "Exact singular": (np.deg2rad([0, 0, 0]), np.array([1.8, 0.5])),
    "Unreachable": (np.deg2rad([0, 60, -30]), np.array([3.0, 1.0])),
}
for name, (th, tg) in sweep.items():
    for lam in [0.0001, 0.001, 0.01, 0.05, 0.1, 0.5, 1.0]:
        cases.append({"group": "lambda_sweep", "name": name, **run("dls", th, tg, damping=lam)})

# --- Cell 46: 60 rastgele problem (seed 2026) ----------------------------------
rng = np.random.default_rng(2026)
problems = []
for group in ["Normal", "Near singular"]:
    for trial in range(30):
        if group == "Normal":
            while True:
                theta0 = rng.uniform(-np.pi, np.pi, 3)
                sigma = np.linalg.svd(F["jacobian_3r"](theta0, L), compute_uv=False)
                if sigma[-1] > 0.15:
                    break
        else:
            phi = rng.uniform(-np.pi, np.pi)
            theta0 = np.array([phi, rng.uniform(-0.005, 0.005), rng.uniform(-0.005, 0.005)])
        radius = rng.uniform(0.4, 2.1)
        angle = rng.uniform(-np.pi, np.pi)
        target = radius * np.array([np.cos(angle), np.sin(angle)])
        problems.append((group, trial, theta0, target))

for group, trial, th, tg in problems:
    for ms in [0.2, np.inf]:
        cases.append({"group": "random", "name": f"{group} #{trial}", **run("pinv", th, tg, max_step=ms)})
        for lam in [0.01, 0.05, 0.1, 0.5, 1.0]:
            cases.append({"group": "random", "name": f"{group} #{trial}", **run("dls", th, tg, damping=lam, max_step=ms)})

# --- Cell 43: tek adım λ taraması ----------------------------------------------
J = F["jacobian_3r"](near, L)
p0 = F["forward_kinematics_3r"](near, L)
e = np.array([-0.05, 0.05])
single = []
for lam in [0.0001, 0.001, 0.01, 0.05, 0.1, 0.5, 1.0]:
    A = J @ J.T + lam**2 * np.eye(2)
    d = J.T @ np.linalg.solve(A, e)
    single.append({
        "lambda": lam,
        "raw_step": float(np.linalg.norm(d)),
        "linear_residual": float(np.linalg.norm(e - J @ d)),
        "actual_error": float(np.linalg.norm(p0 + e - F["forward_kinematics_3r"](near + d, L))),
    })
pinv_d = np.linalg.pinv(J) @ e
single_pinv = {"raw_step": float(np.linalg.norm(pinv_d))}

# --- Cell 41: tekil değerler ---------------------------------------------------
svals = []
for angles in [[30, 45, -20], [45, -90, 60], [0, 0.1, 0.1], [0, 0, 0]]:
    s = np.linalg.svd(F["jacobian_3r"](np.deg2rad(angles), L), compute_uv=False)
    svals.append({"angles": angles, "s1": float(s[0]), "s2": float(s[1])})

out = {"cases": cases, "single_step": single, "single_pinv": single_pinv, "singular_values": svals}
(HERE / "reference.json").write_text(json.dumps(out, indent=1), encoding="utf-8")
print(f"{len(cases)} çözücü koşusu + tek adım ve SVD referansları yazıldı -> tests/reference.json")
