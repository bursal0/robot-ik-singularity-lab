/* Rehber sekmesi: küçük açıklayıcı şekiller ve "laboratuvarda dene" düğmeleri. */
(function (root) {
  'use strict';
  const L = IK.DEFAULT_LENGTHS;

  function drawEllipseFigure() {
    const cv = document.getElementById('gfig-ellipse');
    const dpr = window.devicePixelRatio || 1;
    const W = cv.clientWidth, H = cv.clientHeight;
    if (!W) return;
    cv.width = W * dpr; cv.height = H * dpr;
    const c = cv.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, W, H);
    const poses = [[20, 70, 60], [10, 30, 25], [5, 8, 6], [0, 0.5, 0.5]];
    const cell = W / poses.length;
    const s = Math.min(cell / 3.2, H / 3.1);
    poses.forEach((deg, i) => {
      const th = deg.map(IK.rad);
      const ox = cell * i + cell * 0.18, oy = H * 0.78;
      const P = IK.jointPoints(th, L).map(([x, y]) => [ox + x * s, oy - y * s]);
      const Sv = IK.svd(IK.jacobian(th, L));
      // elips
      const [ex, ey] = P[3];
      c.save(); c.translate(ex, ey); c.rotate(-Math.atan2(Sv.u1[1], Sv.u1[0]));
      c.fillStyle = 'rgba(127,168,255,.15)'; c.strokeStyle = '#7fa8ff'; c.lineWidth = 1.4;
      c.beginPath(); c.ellipse(0, 0, Sv.s1 * 0.25 * s, Math.max(0.6, Sv.s2 * 0.25 * s), 0, 0, Math.PI * 2); c.fill(); c.stroke();
      c.restore();
      c.lineCap = 'round';
      [10, 8, 6].forEach((w, j) => { c.strokeStyle = '#27c4a8'; c.lineWidth = w * 0.7; c.beginPath(); c.moveTo(...P[j]); c.lineTo(...P[j + 1]); c.stroke(); });
      P.slice(0, 3).forEach(([x, y]) => { c.fillStyle = '#0d1320'; c.strokeStyle = '#e7edf6'; c.lineWidth = 1.5; c.beginPath(); c.arc(x, y, 4, 0, Math.PI * 2); c.fill(); c.stroke(); });
      c.fillStyle = Sv.s2 < 0.05 ? '#ff8aa0' : '#9aa6bb'; c.font = '11.5px ui-monospace, Menlo, monospace'; c.textAlign = 'left';
      c.fillText(`σ₂ = ${F.short(Sv.s2)}`, cell * i + 8, H - 8);
      c.fillText(`κ = ${Sv.cond === Infinity ? '∞' : F.short(Sv.cond)}`, cell * i + 8, 16);
    });
  }

  let gainChart = null;
  function drawGainFigure() {
    const cv = document.getElementById('gfig-gain');
    if (!gainChart) gainChart = new LineChart(cv, { logX: true, logY: true, xLabel: 'σ', xRange: [1e-4, 3] });
    const xs = [];
    for (let e = -4; e <= Math.log10(3) + 1e-9; e += 0.05) xs.push(10 ** e);
    const greens = ['#7ae8d4', '#27c4a8', '#14806d'];
    gainChart.setData({
      series: [
        { name: '1/σ (pinv)', color: '#ff7a4d', points: xs.map((s) => [s, 1 / s]), markers: false },
        ...[0.01, 0.1, 0.5].map((lam, i) => ({ name: `λ=${lam}`, color: greens[i], points: xs.map((s) => [s, s / (s * s + lam * lam)]), markers: false })),
      ],
    });
  }

  function init() {
    document.querySelectorAll('[data-try]').forEach((b) => b.addEventListener('click', () => {
      const k = b.dataset.try;
      App.switchTab('lab');
      if (k === 'near') Lab.loadScenario('B');
      if (k === 'unreach') Lab.loadScenario('C');
      if (k === 'lambda') { Lab.loadScenario('B'); Lab.setLambda(0.001); }
      if (k === 'adaptive') { Lab.loadScenario('B'); Lab.setRMethod('lm'); }
    }));
    new ResizeObserver(drawEllipseFigure).observe(document.getElementById('gfig-ellipse'));
  }

  function onShow() { drawEllipseFigure(); drawGainFigure(); }

  root.Guide = { init, onShow };
})(window);
