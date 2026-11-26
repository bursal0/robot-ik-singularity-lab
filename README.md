<div align="center">

# 🦾 Robot IK Singularity Lab

### Numerically stable inverse kinematics near kinematic singularities — from proofs to GPU-scale experiments to autonomous rovers

[![Live simulator](https://img.shields.io/badge/▶_Live_simulator-open-2A9D8F?style=for-the-badge)](https://bursal0.github.io/robot-ik-singularity-lab/)
![Status](https://img.shields.io/badge/status-active_research-E8A33D?style=for-the-badge)
![Tests](https://img.shields.io/badge/cross--validation-1026%2F1026_passing-2ea44f?style=for-the-badge)

![JAX](https://img.shields.io/badge/JAX-vmap_+_jit-A8B9CC?logo=google&logoColor=white)
![GPU](https://img.shields.io/badge/GPU-Tesla_T4-76B900?logo=nvidia&logoColor=white)
![NumPy](https://img.shields.io/badge/NumPy-reference-013243?logo=numpy&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-zero_dependency-F7DF1E?logo=javascript&logoColor=black)

<img src="figures/00_simulator.png" width="92%" alt="Robot IK Lab simulator">

</div>

---

## TL;DR

Every robot arm has poses where its Jacobian loses rank. Near those **singularities**, the textbook
Newton/pseudoinverse solver asks the motors for absurd joint jumps — in our experiments up to
**30 rad in a single step**, and a median of **1,311 rad of total joint travel** to reach a target
that a well-damped solver reaches with **2.4 rad**.

This project builds, proves, measures and visualises a family of solvers that stay stable in that
regime:

| | |
|---|---|
| 🧮 **Theory** | Local quadratic convergence of the pseudoinverse, filter-factor form of DLS, a hard step bound ‖Δθ‖ ≤ ‖e‖/(2λ), and the closed-form contraction rate ρ = λ²/(σ²ₘᵢₙ + λ²) |
| 🔬 **Experiments** | Seeded random benchmarks, λ sweeps, paired bootstrap confidence intervals, empirical order-of-convergence estimation |
| 🧠 **Adaptive damping** | Two adaptive solvers — singular-value-gated damping and Levenberg–Marquardt — that switch damping on only when the geometry demands it |
| ⚡ **GPU scale** | A batched JAX solver (`vmap` + `jit`) that solves **320,000 IK problems** to draw full workspace "method maps" — **508× faster** than a NumPy loop |
| 🎮 **Interactive lab** | A zero-dependency browser simulator with a "math microscope", a Mars sampling mission and a two-rover race — bit-for-bit validated against the Python reference |
| 🛰️ **Next** | Deployment on **real rover manipulators** (see [Roadmap](#-roadmap)) |

---

## 1. The problem

A planar 3R arm (link lengths **L = (1.0, 0.8, 0.6)**, reach 2.4) must place its end effector at a
target **p\***. Each iteration linearises the forward kinematics and solves

```
e  = p* − f(θ)                    task-space error
J  = ∂f/∂θ  ∈ ℝ^{2×3}              Jacobian
Δθ = J⁺ e                         pseudoinverse (Newton-type)
Δθ = Jᵀ (J Jᵀ + λ² I)⁻¹ e         damped least squares (DLS)
```

Through the SVD J = U Σ Vᵀ the difference becomes a single scalar per direction:

```
pseudoinverse gain   1/σ            → explodes as σ → 0
DLS gain             σ/(σ² + λ²)    → bounded by 1/(2λ), vanishes smoothly
```

That one line is the whole story: as the arm straightens, σₘᵢₙ → 0 and the pseudoinverse gain blows
up. Damping trades a little speed for a guarantee.

<p align="center"><img src="figures/01_iteration_flow.png" width="46%"></p>

All solvers share the **exact same loop** — error, Jacobian, raw step, `max_step` clipping, stopping
rule. Only the raw-step formula differs, so every comparison is apples to apples.

## 2. Solvers

| Solver | Raw step | Character |
|---|---|---|
| **Pseudoinverse** | J⁺e | Quadratic convergence when healthy, violent near singularities |
| **DLS (fixed λ)** | Jᵀ(JJᵀ+λ²I)⁻¹e | Always bounded, linear convergence, rate set by λ |
| **Adaptive SV** | λₖ² = 0 if σₘᵢₙ ≥ ε, else λ²ₘₐₓ(1 − (σₘᵢₙ/ε)²) | Pure Newton speed away from singularities, damping only when needed |
| **Levenberg–Marquardt** | λₖ² = ½‖eₖ‖² + b | Damping scales with the error itself ⇒ raw step **provably ≤ 1/√2 rad** |

## 3. Theory, verified numerically

**Order of convergence.** On a healthy target the pseudoinverse error curve bends downward on a log
scale — empirical order **p ≈ 1.96** (quadratic). Every fixed-λ DLS curve is a straight line —
**p ≈ 1.000** (linear) — and its slope flattens as λ grows (7 → 15 iterations for λ = 0.05 → 0.3).

<p align="center"><img src="figures/03_error_vs_iteration_order.png" width="70%"></p>

**Contraction rate.** Linearising DLS around the solution predicts the per-iteration error ratio
ρ = λ²/(σ\*²ₘᵢₙ + λ²). Measured tail ratios land *on* the theoretical curve:

| λ | ρ theoretical | ρ measured |
|---|---|---|
| 0.072 | 0.016182 | 0.016183 |
| 0.100 | 0.030744 | 0.030745 |
| 0.193 | 0.105228 | 0.105228 |
| 0.268 | 0.184364 | 0.184364 |

<p align="center"><img src="figures/04_rho_theory_vs_measured.png" width="62%"></p>

**Why linearisation lies near a singularity.** At θ₂ = θ₃ = 0.1° (σ₂ ≈ 0.0016) a single step with
λ = 10⁻⁴ drives the *linear* residual to 0.0002 — while the *actual* error jumps to **4.66** after a
**30.5 rad** step. The first-order Taylor model is simply invalid at that step length. With
λ ≥ 0.05 the step shrinks below 0.04 rad and model and reality agree again.

<p align="center"><img src="figures/02_single_step_lambda.png" width="78%"></p>

## 4. Experimental results

**Protocol:** seeded (2026) random problem sets in *normal* and *near-singular* groups, step limits
`max_step ∈ {0.1, 0.2, 0.4, ∞}`, 7 solver configurations, paired comparisons on identical problems,
bootstrap confidence intervals.

### Joint motion — the cost the motors actually pay

<p align="center"><img src="figures/05_joint_motion_distribution.png" width="85%"></p>

- With `max_step = 0.2` all methods look similar; LM moves least (median **2.40 rad** vs pseudoinverse **3.65 rad**).
- Remove the clip and the pseudoinverse median explodes to **1,311 rad**; LM stays at **2.41 rad**.
- The paired bootstrap shows this ordering on **30 / 30** problems.
- ➜ **A step clip doesn't fix the pseudoinverse — it hides the problem.**

### Adaptive damping beats a hand-tuned constant

<p align="center"><img src="figures/06_adaptive_sv_near_singular.png" width="70%"></p>

Near a singularity, Adaptive SV damps the first iterations (λ₀ = 0.50, λ₁ = 0.39). As soon as the arm
bends and σₘᵢₙ crosses ε = 0.1, it drops to λₖ = 0 and accelerates like pure Newton — finishing in
**9 iterations vs 14** for constant λ = 0.5.

Across the random benchmark (paired bootstrap vs DLS λ = 0.5):

| Comparison | Median Δ iterations | 95 % CI | Adaptive wins |
|---|---|---|---|
| Adaptive SV − DLS 0.5 (normal, clip 0.2) | **−4** | [−5, −4] | 30 / 30 |
| Adaptive LM − DLS 0.5 (normal, clip 0.2) | **−5** | [−6, −4.5] | 30 / 30 |
| Adaptive LM − DLS 0.5 (normal, unclipped) | **−4** | [−5, −4] | 29 / 30 |

A full ε × λₘₐₓ sensitivity sweep is included:

<p align="center"><img src="figures/10_adaptive_sv_sensitivity.png" width="60%"></p>

### Workspace method maps — 320,000 solves on a GPU

For a 200 × 200 grid of targets across the whole workspace, every solver is run from the same start
pose; we map the largest raw step and the iteration count.

<p align="center"><img src="figures/07_method_map_straight_arm.png" width="92%"></p>

| Start pose | Pseudoinverse: targets needing a > 10 rad raw step | DLS λ = 0.1 | **LM** |
|---|---|---|---|
| Straight arm (singular start) | **99.9 %** | 51.6 % | **0 %** |
| Bent arm | 7.7 % (only at / beyond reach) | — | **0 %** |

LM also has the lowest median iteration count (12). The singularity is a property of the **start
pose**, not of the target — a fact that is invisible in single-run experiments and obvious on the map.

<p align="center"><img src="figures/09_method_map_bent_arm.png" width="92%"></p>

### Performance: NumPy vs JAX CPU vs JAX GPU

<p align="center"><img src="figures/08_runtime_numpy_cpu_gpu.png" width="66%"></p>

- At **10⁵ problems** the GPU (Tesla T4) solves the batch in **0.166 s** vs **84 s** for a NumPy loop — **508×**.
- Below N ≈ 400 the GPU loses to the CPU: each call carries ~6 ms fixed overhead.
- JAX-CPU speed-up shrinks from 55× to 25× with N because a batched loop waits for its slowest member (85 iterations vs a mean of ≈ 15) — a classic lock-step SIMD effect, and a target for future work.

## 5. Interactive simulator

**[▶ Open the live simulator](https://bursal0.github.io/robot-ik-singularity-lab/)** — or open
`simulator/index.html` locally. No install, no network, no framework.

- **🔬 Laboratory** — pseudoinverse and a chosen method (DLS / Adaptive / LM) run side by side on the
  same problem. Scrub through iterations, drag the target, and open the **Math Microscope** to see
  e, J, σ, gains and raw vs applied step with real numbers at every iteration. Monte Carlo runs and CSV export included.
- **🪐 Mars Mission** — collect samples with the same arm and solvers. After every attempt
  **40 solver/parameter combinations are actually solved** and your choice is ranked. Hard mode adds
  meteorite samples at tol = 10⁻⁶, a **locked joint** (its Jacobian column is zeroed and the arm
  degrades to 2R) and a **digital twin** that previews the trajectory, energy and shock risk before
  you commit.
- **🏁 Rover Race** — two autonomous rovers, each with its own solver, λ, step limit, parking strategy
  and drive mode, race over the same map. Cost = time + energy + missed samples; an optimiser searches
  **320 strategies**, and the result screen explains *why* the winner won.

**Numerical fidelity:** the JavaScript core (`simulator/js/ik.js`) is a line-by-line port of the Python
reference. `tests/ik.test.js` replays Python-generated references — 3 base scenarios, 28 λ values,
60 random problems × 6 methods × 2 step limits, SVD unit tests and 252 adaptive-damping runs —
with **1026 / 1026 passing**. The one deliberately chaotic case (unreachable target, undamped) is
documented: a 10⁻¹² SVD rounding difference grows exponentially after iteration 13, so only the first
10 iterations and the final outcome are asserted.

## 6. Repository layout

```text
simulator/      zero-dependency browser lab (HTML/CSS/JS) + Python-referenced test suite
research/       NumPy reference solvers, batched JAX solver, verification, benchmarks, method maps
notebooks/      the full research notebook: derivations, proofs, every experiment end to end
results/        raw CSV results (scenarios, bootstrap, sensitivity, convergence rates)
figures/        figures used in this README
```

## 7. Reproduce

```bash
# Simulator & cross-validation
node simulator/tests/ik.test.js

# Research code (CPU works; a CUDA GPU or Colab GPU runtime unlocks the big runs)
pip install numpy jax matplotlib
cd research
python verify_jax_vs_numpy.py      # JAX batched solver == NumPy reference
python benchmark.py                # NumPy vs JAX-CPU vs JAX-GPU timing
python method_maps.py              # 200×200 workspace method maps
```

## 🛰️ Roadmap

This is a living research project. The simulator and solvers were designed from day one with real
hardware in mind — the rover race, locked-joint mode and motor-shock model are rehearsals for it.

- [ ] **Real rover manipulators** — deploy the adaptive solvers on a physical arm mounted on an
      autonomous rover; compare simulated vs measured joint travel, energy and settling time
- [ ] **Embedded port** — fixed-iteration C implementation for microcontrollers / Raspberry Pi with
      a hard real-time budget per control tick
- [ ] **Physical cost model** — replace the educational energy/shock abstractions with torque,
      current and thermal limits from real servos
- [ ] **Higher DOF & 3D** — 6-DOF spatial arms, redundancy resolution and null-space objectives
- [ ] **Joint limits & collisions** — constrained IK (clamping, weighted DLS, QP formulation)
- [ ] **Learned warm starts** — a small network that predicts θ₀ so the solver starts far from singular poses
- [ ] **Better GPU batching** — early-exit compaction to remove the lock-step slowest-member penalty

Results from the hardware phase will be added here as they come in.

---

<div align="center">
<sub>Built by <a href="https://github.com/bursal0">Ahmet Yusuf Bursal</a> · numerical analysis × robotics × GPU computing</sub>
</div>
