/* ==========================================================================
 * Basit, bağımlılıksız çizgi grafiği (log ölçek destekli).
 * Kullanım:
 *   const c = new LineChart(canvas, { logY: true, xLabel: 'iterasyon', onPick: x => ... });
 *   c.setData({ series: [{ name, color, points: [[x,y],...] }], hlines: [...], vlines: [...], cursorX });
 * ========================================================================== */
(function (root) {
  'use strict';

  const SUPS = { '-': '⁻', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
  const pow10Label = (e) => (e === 0 ? '1' : e === 1 ? '10' : '10' + String(e).split('').map((c) => SUPS[c]).join(''));

  class LineChart {
    constructor(canvas, opts = {}) {
      this.cv = canvas;
      this.ctx = canvas.getContext('2d');
      this.o = Object.assign({ logY: false, logX: false, xLabel: '', yLabel: '', pad: { l: 46, r: 10, t: 8, b: 24 }, xInt: true }, opts);
      this.data = { series: [], hlines: [], vlines: [] };
      this.hoverX = null;
      new ResizeObserver(() => this.draw()).observe(canvas);
      canvas.addEventListener('mousemove', (ev) => { this.hoverX = this._evX(ev); this.draw(); });
      canvas.addEventListener('mouseleave', () => { this.hoverX = null; this.draw(); });
      canvas.addEventListener('click', (ev) => { if (this.o.onPick) this.o.onPick(this._evX(ev)); });
      if (this.o.onPick) canvas.style.cursor = 'pointer';
    }

    setData(d) { this.data = Object.assign({ series: [], hlines: [], vlines: [] }, d); this.draw(); }

    _evX(ev) {
      const r = this.cv.getBoundingClientRect();
      const px = ev.clientX - r.left;
      return this._invX(px);
    }

    _ranges() {
      const { logX, logY } = this.o;
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const s of this.data.series) for (const [x, y] of s.points) {
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        if (logY && y <= 0) continue;
        if (logX && x <= 0) continue;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
      for (const h of this.data.hlines) if (Number.isFinite(h.y) && (!logY || h.y > 0)) { y0 = Math.min(y0, h.y); y1 = Math.max(y1, h.y); }
      if (this.o.xRange) [x0, x1] = this.o.xRange;
      if (!Number.isFinite(x0)) { x0 = 0; x1 = 1; }
      if (x0 === x1) x1 = x0 + 1;
      if (!Number.isFinite(y0)) { y0 = logY ? 1e-6 : 0; y1 = 1; }
      if (logY) {
        let e0 = Math.floor(Math.log10(y0)), e1 = Math.ceil(Math.log10(y1));
        if (e0 === e1) e1 = e0 + 1;
        y0 = 10 ** e0; y1 = 10 ** e1;
      } else {
        const pad = (y1 - y0) * 0.08 || 1;
        y0 = Math.min(0, y0 - pad); y1 = y1 + pad;
      }
      return { x0, x1, y0, y1 };
    }

    _invX(px) {
      if (!this._lastMap) return 0;
      const { x0, x1, l, w } = this._lastMap;
      const f = (px - l) / w;
      return this.o.logX ? 10 ** (Math.log10(x0) + f * (Math.log10(x1) - Math.log10(x0))) : x0 + f * (x1 - x0);
    }

    draw() {
      const cv = this.cv, dpr = window.devicePixelRatio || 1;
      const W = cv.clientWidth, H = cv.clientHeight;
      if (!W || !H) return;
      if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
      const c = this.ctx;
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, W, H);
      const { pad, logX, logY } = this.o;
      const l = pad.l, t = pad.t, w = W - pad.l - pad.r, h = H - pad.t - pad.b;
      const { x0, x1, y0, y1 } = this._ranges();
      this._lastMap = { x0, x1, l, w };
      const lx = (x) => (logX ? Math.log10(x) : x);
      const ly = (y) => (logY ? Math.log10(Math.max(y, 1e-300)) : y);
      const X = (x) => l + ((lx(x) - lx(x0)) / (lx(x1) - lx(x0))) * w;
      const Y = (y) => t + h - ((ly(y) - ly(y0)) / (ly(y1) - ly(y0))) * h;

      // Izgara ve eksen etiketleri
      c.font = '10.5px ui-monospace, Menlo, monospace';
      c.fillStyle = '#6b7890';
      c.strokeStyle = 'rgba(120,140,170,.12)';
      c.lineWidth = 1;
      c.textAlign = 'right'; c.textBaseline = 'middle';
      if (logY) {
        const e0 = Math.round(Math.log10(y0)), e1 = Math.round(Math.log10(y1));
        const stepE = Math.max(1, Math.ceil((e1 - e0) / 5));
        for (let e = e0; e <= e1; e += stepE) {
          const yy = Y(10 ** e);
          c.beginPath(); c.moveTo(l, yy); c.lineTo(l + w, yy); c.stroke();
          c.fillText(pow10Label(e), l - 5, yy);
        }
      } else {
        const ticks = niceTicks(y0, y1, 4);
        for (const v of ticks) {
          const yy = Y(v);
          c.beginPath(); c.moveTo(l, yy); c.lineTo(l + w, yy); c.stroke();
          c.fillText(+v.toPrecision(3), l - 5, yy);
        }
      }
      c.textAlign = 'center'; c.textBaseline = 'top';
      if (logX) {
        for (let e = Math.ceil(Math.log10(x0)); e <= Math.floor(Math.log10(x1)); e++) {
          const xx = X(10 ** e);
          c.beginPath(); c.moveTo(xx, t); c.lineTo(xx, t + h); c.stroke();
          c.fillText(pow10Label(e), xx, t + h + 5);
        }
      } else {
        for (const v of niceTicks(x0, x1, 5, this.o.xInt)) {
          const xx = X(v);
          c.beginPath(); c.moveTo(xx, t); c.lineTo(xx, t + h); c.stroke();
          c.fillText(+v.toPrecision(4), xx, t + h + 5);
        }
      }
      if (this.o.xLabel) { c.textAlign = 'right'; c.fillStyle = '#56637a'; c.fillText(this.o.xLabel, l + w, t + h + 5 - 0); }

      c.save();
      c.beginPath(); c.rect(l, t - 2, w, h + 4); c.clip();

      // Yatay referans çizgileri (tol, max_step ...)
      for (const hl of this.data.hlines) {
        if (!Number.isFinite(hl.y) || (logY && hl.y <= 0)) continue;
        const yy = Y(hl.y);
        c.setLineDash([5, 4]); c.strokeStyle = hl.color || '#9aa6bb'; c.lineWidth = 1.2;
        c.beginPath(); c.moveTo(l, yy); c.lineTo(l + w, yy); c.stroke(); c.setLineDash([]);
        if (hl.label) { c.fillStyle = hl.color || '#9aa6bb'; c.textAlign = 'right'; c.textBaseline = 'bottom'; c.font = '10.5px ui-sans-serif, system-ui'; c.fillText(hl.label, l + w - 3, yy - 2); }
      }
      for (const vl of this.data.vlines) {
        const xx = X(vl.x);
        c.setLineDash([3, 3]); c.strokeStyle = vl.color || '#9aa6bb'; c.lineWidth = 1.2;
        c.beginPath(); c.moveTo(xx, t); c.lineTo(xx, t + h); c.stroke(); c.setLineDash([]);
        if (vl.label) { c.fillStyle = vl.color || '#9aa6bb'; c.textAlign = 'left'; c.textBaseline = 'top'; c.font = '10.5px ui-sans-serif, system-ui'; c.fillText(vl.label, xx + 3, t + 2); }
      }

      // Seriler
      for (const s of this.data.series) {
        const pts = s.points.filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y) && (!logY || y > 0) && (!logX || x > 0));
        if (!pts.length) continue;
        c.strokeStyle = s.color; c.lineWidth = s.width || 2; c.lineJoin = 'round';
        if (s.dashed) c.setLineDash([6, 4]);
        c.beginPath();
        pts.forEach(([x, y], i) => (i ? c.lineTo(X(x), Y(y)) : c.moveTo(X(x), Y(y))));
        c.stroke(); c.setLineDash([]);
        if (s.markers !== false && pts.length < 60) {
          c.fillStyle = s.color;
          for (const [x, y] of pts) { c.beginPath(); c.arc(X(x), Y(y), s.markerSize || 2.4, 0, Math.PI * 2); c.fill(); }
        }
        if (s.highlight) {
          for (const [x, y] of pts.filter((p, i) => s.highlight(i))) {
            c.strokeStyle = s.color; c.lineWidth = 1.5;
            c.beginPath(); c.arc(X(x), Y(y), 4.5, 0, Math.PI * 2); c.stroke();
          }
        }
      }

      // İmleç (seçili iterasyon)
      if (this.data.cursorX != null && Number.isFinite(this.data.cursorX)) {
        const xx = X(this.data.cursorX);
        c.strokeStyle = 'rgba(255,209,102,.8)'; c.lineWidth = 1.5;
        c.beginPath(); c.moveTo(xx, t); c.lineTo(xx, t + h); c.stroke();
      }
      c.restore();

      // Gösterge (legend)
      const named = this.data.series.filter((s) => s.name);
      if (named.length) {
        c.font = '11px ui-sans-serif, system-ui'; c.textAlign = 'left'; c.textBaseline = 'middle';
        let xx = l + 6;
        for (const s of named) {
          c.fillStyle = s.color; c.fillRect(xx, t + 8, 10, 3);
          c.fillStyle = '#b8c3d6'; c.fillText(s.name, xx + 14, t + 9.5);
          xx += c.measureText(s.name).width + 30;
        }
      }

      // Fareyle üzerine gelince değer okuma
      if (this.hoverX != null && named.length) {
        const lines = [];
        for (const s of named) {
          let best = null, bd = Infinity;
          for (const p of s.points) {
            const d = Math.abs(lx(Math.max(p[0], logX ? 1e-300 : -Infinity)) - lx(Math.max(this.hoverX, logX ? 1e-300 : -Infinity)));
            if (d < bd) { bd = d; best = p; }
          }
          if (best) lines.push({ color: s.color, text: `${s.name}: ${fmtShort(best[1])}`, x: best[0] });
        }
        if (lines.length) {
          const xLab = this.o.logX ? `λ=${fmtShort(lines[0].x)}` : `k=${Math.round(lines[0].x)}`;
          c.font = '11px ui-monospace, Menlo, monospace';
          const bw = Math.max(c.measureText(xLab).width, ...lines.map((L) => c.measureText(L.text).width)) + 16;
          const bh = 16 + lines.length * 15;
          let bx = X(lines[0].x) + 10; if (bx + bw > l + w) bx = X(lines[0].x) - bw - 10;
          const by = t + 20;
          c.fillStyle = 'rgba(8,12,20,.92)'; c.strokeStyle = '#2c3b58';
          roundRect(c, bx, by, bw, bh, 6); c.fill(); c.stroke();
          c.fillStyle = '#9aa6bb'; c.textAlign = 'left'; c.textBaseline = 'top';
          c.fillText(xLab, bx + 8, by + 5);
          lines.forEach((L, i) => { c.fillStyle = L.color; c.fillText(L.text, bx + 8, by + 20 + i * 15); });
        }
      }
    }
  }

  function fmtShort(v) {
    if (!Number.isFinite(v)) return String(v);
    const a = Math.abs(v);
    if (a !== 0 && (a < 1e-3 || a >= 1e4)) return v.toExponential(2);
    return String(+v.toPrecision(4));
  }

  function niceTicks(a, b, n, integer = false) {
    const span = b - a;
    let step = 10 ** Math.floor(Math.log10(span / n));
    const err = (n * step) / span;
    if (err <= 0.15) step *= 10; else if (err <= 0.35) step *= 5; else if (err <= 0.75) step *= 2;
    if (integer) step = Math.max(1, Math.round(step));
    const out = [];
    for (let v = Math.ceil(a / step) * step; v <= b + 1e-9; v += step) out.push(+v.toFixed(10));
    return out;
  }

  function roundRect(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }

  root.LineChart = LineChart;
  root.roundRect = roundRect;
})(window);
