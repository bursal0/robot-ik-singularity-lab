# Notebook (notebooks/robot_ik_singularity_lab.ipynb) NumPy çözücülerinin birebir kopyası.
# JAX sürümünü doğrulamak için kullanılır; elle değiştirilmez.
import numpy as np
def forward_kinematics_3r(theta, lengths):
  x = lengths[0]*np.cos(theta[0]) + lengths[1]*np.cos(theta[0]+theta[1])+(lengths[2]*np.cos(theta[0]+theta[1]+theta[2]))
  y = lengths[0]*np.sin(theta[0]) + lengths[1]*np.sin(theta[0]+theta[1])+(lengths[2]*np.sin(theta[0]+theta[1]+theta[2]))
  return np.array([x, y])

def jacobian_3r(theta, lengths):
  a1 = theta[0]
  a12 = theta[0] + theta[1]
  a123 = theta[0] + theta[1] + theta[2]
  j11 = -lengths[0]*np.sin(a1) - lengths[1]*np.sin(a12) - lengths[2]*np.sin(a123)
  j12 = -lengths[1]*np.sin(a12)-(lengths[2]*np.sin(a123))
  j13 = -lengths[2]*np.sin(a123)
  j21 = (lengths[0]*np.cos(a1))+(lengths[1]*np.cos(a12))+(lengths[2]*np.cos(a123))
  j22 = lengths[1]*np.cos(a12)+lengths[2]*np.cos(a123)
  j23 = lengths[2]*np.cos(a123)
  return np.array([[j11, j12, j13], [j21, j22, j23]])

def pseudoinverse_ik_3r(theta_initial, target,lengths, tol=1e-4, max_iter=150, max_step=0.2):
  theta = np.array(theta_initial, dtype=float).copy()
  termination_reason = "max_iter"
  theta_history = []
  error_history = []
  raw_step_history = []
  applied_step_history = []
  for k in range(max_iter):
    current_position = forward_kinematics_3r(theta,lengths)
    diff = target-current_position
    err = np.linalg.norm(diff)
    theta_history.append(theta.copy())
    error_history.append(err)
    if (err < tol):
      termination_reason = "converged"
      break

    J = jacobian_3r(theta, lengths)

    try:
        delta_theta = np.linalg.pinv(J) @ diff
        if not np.isfinite(delta_theta).all():
          termination_reason = "non_finite_step"
          break
    except np.linalg.LinAlgError:
      termination_reason = "pinv_failed"
      break


    delta_theta_norm = np.linalg.norm(delta_theta)
    raw_step_history.append(delta_theta_norm)
    if(delta_theta_norm > max_step):
      delta_theta = delta_theta*(max_step/delta_theta_norm)

    applied_step_history.append(np.linalg.norm(delta_theta))

    theta = theta + delta_theta

  final_position = forward_kinematics_3r(theta, lengths)
  final_error = np.linalg.norm(target - final_position)

  if final_error < tol:
    termination_reason = "converged"

  if theta_history and not np.array_equal(theta_history[-1], theta):
    theta_history.append(theta.copy())
    error_history.append(final_error)

  result = {
    "theta": theta,
    "theta_history": theta_history,
    "error_history": error_history,
    "raw_step_history": raw_step_history,
    "applied_step_history": applied_step_history,
    "final_error": final_error,
    "iterations": len(applied_step_history),
    "success": final_error < tol,
    "termination_reason": termination_reason
}

  return result



def dls_ik_3r(theta_initial, target, lengths, damping=0.1, tol=1e-4, max_iter=150, max_step=0.2):
  if not np.isfinite(damping) or damping <= 0:
    raise ValueError("damping pozitif ve sonlu olmalıdır.")
  theta = np.array(theta_initial, dtype=float).copy()
  termination_reason = "max_iter"
  theta_history = []
  error_history = []
  raw_step_history = []
  applied_step_history = []
  for k in range(max_iter):
    current_position = forward_kinematics_3r(theta,lengths)
    diff = target-current_position
    err = np.linalg.norm(diff)
    theta_history.append(theta.copy())
    error_history.append(err)
    if (err < tol):
      termination_reason = "converged"
      break

    J = jacobian_3r(theta, lengths)

    try:
        A = (J@J.T) + ((damping**2)*np.eye(2))
        z = np.linalg.solve(A,diff)
        delta_theta = J.T @ z
        if not np.isfinite(delta_theta).all():
          termination_reason = "non_finite_step"
          break
    except np.linalg.LinAlgError:
      termination_reason = "linear_solve_failed"
      break


    delta_theta_norm = np.linalg.norm(delta_theta)
    raw_step_history.append(delta_theta_norm)
    if(delta_theta_norm > max_step):
      delta_theta = delta_theta*(max_step/delta_theta_norm)

    applied_step_history.append(np.linalg.norm(delta_theta))

    theta = theta + delta_theta

  final_position = forward_kinematics_3r(theta, lengths)
  final_error = np.linalg.norm(target - final_position)

  if final_error < tol:
    termination_reason = "converged"

  if theta_history and not np.array_equal(theta_history[-1], theta):
    theta_history.append(theta.copy())
    error_history.append(final_error)

  result = {
    "theta": theta,
    "theta_history": theta_history,
    "error_history": error_history,
    "raw_step_history": raw_step_history,
    "applied_step_history": applied_step_history,
    "final_error": final_error,
    "iterations": len(applied_step_history),
    "success": final_error < tol,
    "termination_reason": termination_reason
}

  return result



def adaptive_dls_ik_3r(
    theta0,
    target,
    L,
    variant="sv",
    eps=0.1,
    lam_max=0.5,
    b=1e-3,
    tol=1e-4,
    max_iter=150,
    max_step=np.inf
):
    """
    3R robot kolu için adaptif DLS ters kinematik.

    variant="sv": Tekilliğe göre damping
    variant="lm": Konum hatasına göre damping
    """

    # 1) Parametrelerin geçerliliğini kontrol et.
    if variant not in ("sv", "lm"):
        raise ValueError("variant 'sv' veya 'lm' olmalı.")

    if eps <= 0 or lam_max < 0 or b <= 0:
        raise ValueError("eps > 0, lam_max >= 0 ve b > 0 olmalı.")

    if tol <= 0 or max_iter < 1 or max_step <= 0:
        raise ValueError("tol, max_iter ve max_step pozitif olmalı.")

    # 2) Girdileri float64 biçiminde hazırla.
    theta = np.asarray(theta0, dtype=np.float64).copy()
    target = np.asarray(target, dtype=np.float64)
    L = np.asarray(L, dtype=np.float64)

    if theta.shape != (3,) or target.shape != (2,) or L.shape != (3,):
        raise ValueError("theta0 (3,), target (2,), L (3,) boyutunda olmalı.")

    if not all(np.all(np.isfinite(a)) for a in (theta, target, L)):
        raise ValueError("Girdiler sonlu sayılar içermeli.")

    if not np.all(L > 0):
        raise ValueError("Kol uzunlukları pozitif olmalı.")

    # 3) Her iterasyondaki verileri sakla.
    theta_history = []
    error_history = []
    raw_step_history = []
    applied_step_history = []
    lambda_history = []
    sigma_min_history = []

    termination_reason = "max_iter"

    # 4) Ters kinematik iterasyonları.
    for k in range(max_iter):

        # Robotun mevcut uç konumunu hesapla.
        pos = forward_kinematics_3r(theta, L)

        # Hedef ile mevcut konum arasındaki fark.
        e = target - pos

        # Gerçek konum hatasının büyüklüğü.
        error = np.linalg.norm(e)

        # Mevcut durumun geçmişini kaydet.
        theta_history.append(theta.copy())
        error_history.append(float(error))

        # Yeterli doğruluğa ulaşıldıysa dur.
        if error < tol:
            termination_reason = "converged"
            break

        # Mevcut robot Jacobian'ı.
        J = jacobian_3r(theta, L)

        # En küçük tekil değeri bul.
        singular_values = np.linalg.svd(
            J, compute_uv=False
        )
        sigma_min = float(singular_values[-1])

        # 5) Adaptif damping hesapla.
        if variant == "sv":

            if sigma_min >= eps:
                lambda_squared = 0.0
            else:
                ratio = sigma_min / eps
                lambda_squared = (
                    lam_max**2 * (1.0 - ratio**2)
                )

        else:  # variant == "lm"

            E = 0.5 * error**2
            lambda_squared = E + b

        # Sayısal yuvarlama güvenliği.
        lambda_squared = max(0.0, lambda_squared)
        lam = float(np.sqrt(lambda_squared))

        # 6) DLS / pseudoinverse adımını hesapla.
        try:
            if lambda_squared == 0.0:

                # Damping yoksa pseudoinverse.
                delta_theta = np.linalg.pinv(J) @ e

            else:

                # 2x2 doğrusal sistemi oluştur.
                A = J @ J.T + lambda_squared * np.eye(2)

                # A @ z = e sistemini çöz.
                z = np.linalg.solve(A, e)

                # Eklem açı değişimini hesapla.
                delta_theta = J.T @ z

        except np.linalg.LinAlgError:
            termination_reason = "linear_solve_failed"
            break

        # Geçersiz sayısal sonuç kontrolü.
        if not np.all(np.isfinite(delta_theta)):
            termination_reason = "non_finite_step"
            break

        # 7) Adım sınırı uygulaması.
        raw_step_norm = float(np.linalg.norm(delta_theta))

        if raw_step_norm > max_step:
            delta_theta *= max_step / raw_step_norm

        applied_step_norm = float(np.linalg.norm(delta_theta))

        # 8) İterasyon bilgilerini kaydet.
        raw_step_history.append(raw_step_norm)
        applied_step_history.append(applied_step_norm)
        lambda_history.append(lam)
        sigma_min_history.append(sigma_min)

        # 9) Robot açılarını güncelle.
        theta = theta + delta_theta

    # 10) Son konumu ve hatayı hesapla.
    final_position = forward_kinematics_3r(theta, L)
    final_error = float(np.linalg.norm(target - final_position))

    success = bool(final_error < tol)

    if success:
        termination_reason = "converged"

    # Son açıyı geçmişe ekle.
    if theta_history and not np.array_equal(theta_history[-1], theta):
        theta_history.append(theta.copy())
        error_history.append(final_error)

    return {
        "theta": theta,
        "theta_history": theta_history,
        "error_history": error_history,
        "raw_step_history": raw_step_history,
        "applied_step_history": applied_step_history,
        "lambda_history": lambda_history,
        "sigma_min_history": sigma_min_history,
        "final_error": final_error,
        "iterations": len(applied_step_history),
        "success": success,
        "termination_reason": termination_reason,
        "variant": variant
    }


