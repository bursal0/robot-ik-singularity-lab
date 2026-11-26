/* ==========================================================================
 * Laboratuvar kol çizimi (kanvas).  Yalnızca görselleştirme içerir.
 * ========================================================================== */
(function (root) {
  'use strict';

  const VIEW_R = 3.35;        // görünen dünya yarıçapı (erişim 2.4 + erişilemeyen hedefler)
  const ELLIPSE_SCALE = 0.28; // σ birimini dünya uzunluğuna çeviren ölçek

  class ArmView {
    constructor(canvas, color) {
      this.cv = canvas;
      this.ctx = canvas.getContext('2d');
      this.color = color;
      this.scene = null;
      new ResizeObserver(() => this.render(this.scene)).observe(canvas);
    }

    _fit() {
      const dpr = window.devicePixelRatio || 1;
      const W = this.cv.clientWidth, H = this.cv.clientHeight;
      if (this.cv.width !== Math.round(W * dpr) || this.cv.height !== Math.round(H * dpr)) {
        this.cv.width = Math.round(W * dpr); this.cv.height = Math.round(H * dpr);
      }
      this.W = W; this.H = H;
      this.s = Math.min(W, H) / (2 * VIEW_R);
      this.cx = W / 2; this.cy = H / 2;
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    toScreen(p) { return [this.cx + p[0] * this.s, this.cy - p[1] * this.s]; }
    toWorld(px, py) { return [(px - this.cx) / this.s, (this.cy - py) / this.s]; }

    render(sc) {
      this.scene = sc;
      if (!sc || !this.cv.clientWidth) return;
      this._fit();
      const c = this.ctx, W = this.W, H = this.H;
      c.clearRect(0, 0, W, H);
      this._grid();

      const L = sc.L;
      const R = L[0] + L[1] + L[2];
      // Erişim sınırı
      const [bx, by] = this.toScreen([0, 0]);
      c.save();
      c.setLineDash([6, 6]); c.strokeStyle = 'rgba(160,180,210,.35)'; c.lineWidth = 1.2;
      c.beginPath(); c.arc(bx, by, R * this.s, 0, Math.PI * 2); c.stroke();
      c.setLineDash([]);
      c.fillStyle = 'rgba(160,180,210,.42)'; c.font = '11.5px ui-sans-serif, system-ui';
      c.textAlign = 'left';
      c.fillText('erişim sınırı r = 2.4', bx + R * this.s * 0.71 + 4, by - R * this.s * 0.71 - 4);
      c.restore();

      // Uç nokta izi
      if (sc.showTrail && sc.trail && sc.trail.length > 1) {
        c.save();
        c.strokeStyle = this.color; c.globalAlpha = 0.45; c.lineWidth = 1.5;
        c.beginPath();
        sc.trail.forEach((p, i) => { const [x, y] = this.toScreen(p); i ? c.lineTo(x, y) : c.moveTo(x, y); });
        c.stroke();
        c.globalAlpha = 0.8; c.fillStyle = this.color;
        for (const p of sc.trail) { const [x, y] = this.toScreen(p); c.beginPath(); c.arc(x, y, 2, 0, Math.PI * 2); c.fill(); }
        c.restore();
      }

      // Ham adım hayaleti
      if (sc.showGhost && sc.ghostTheta) {
        this._arm(IK.jointPoints(sc.ghostTheta, L), { ghost: true });
      }

      // Hedef
      this._target(sc.target);

      // Kol
      const pts = IK.jointPoints(sc.theta, L);
      if (sc.showErr) this._errorVec(pts[3], sc.target);
      this._arm(pts, { angles: sc.showAngles ? sc.theta : null });

      // Hareket elipsi
      if (sc.showEllipse && sc.svd) this._ellipse(pts[3], sc.svd);

      // Üst bilgi
      this._hud(sc);
      if (sc.stepInfo) this._stepMeter(sc.stepInfo);
    }

    _grid() {
      const c = this.ctx;
      c.save();
      c.strokeStyle = 'rgba(120,140,170,.07)'; c.lineWidth = 1;
      for (let v = -4; v <= 4; v += 0.5) {
        const [x] = this.toScreen([v, 0]); const [, y] = this.toScreen([0, v]);
        c.beginPath(); c.moveTo(x, 0); c.lineTo(x, this.H); c.stroke();
        c.beginPath(); c.moveTo(0, y); c.lineTo(this.W, y); c.stroke();
      }
      c.strokeStyle = 'rgba(120,140,170,.18)';
      const [ox, oy] = this.toScreen([0, 0]);
      c.beginPath(); c.moveTo(0, oy); c.lineTo(this.W, oy); c.moveTo(ox, 0); c.lineTo(ox, this.H); c.stroke();
      c.fillStyle = 'rgba(140,155,180,.45)'; c.font = '11px ui-monospace, Menlo, monospace'; c.textAlign = 'center';
      for (let v = -3; v <= 3; v++) {
        if (!v) continue;
        const [x] = this.toScreen([v, 0]); c.fillText(v, x, oy + 12);
        const [, y] = this.toScreen([0, v]); c.textAlign = 'right'; c.fillText(v, ox - 5, y + 3); c.textAlign = 'center';
      }
      c.restore();
    }

    _arm(pts, { ghost = false, angles = null } = {}) {
      const c = this.ctx;
      const sp = pts.map((p) => this.toScreen(p));
      c.save();
      c.lineCap = 'round'; c.lineJoin = 'round';
      if (ghost) {
        c.setLineDash([5, 5]); c.strokeStyle = this.color; c.globalAlpha = 0.5; c.lineWidth = 2;
        c.beginPath(); sp.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.stroke();
        c.setLineDash([]);
        const [ex, ey] = sp[3];
        c.beginPath(); c.arc(ex, ey, 4, 0, Math.PI * 2); c.stroke();
        c.globalAlpha = 0.75; c.fillStyle = this.color; c.font = '11.5px ui-sans-serif, system-ui'; c.textAlign = 'left';
        c.fillText('ham adım', ex + 7, ey - 6);
        c.restore();
        return;
      }
      // Gölge
      c.strokeStyle = 'rgba(0,0,0,.45)'; c.lineWidth = 13;
      c.beginPath(); sp.forEach(([x, y], i) => (i ? c.lineTo(x + 2, y + 3) : c.moveTo(x + 2, y + 3))); c.stroke();
      // Bağlantılar
      const widths = [11, 9, 7];
      for (let i = 0; i < 3; i++) {
        c.strokeStyle = this.color; c.lineWidth = widths[i];
        c.beginPath(); c.moveTo(...sp[i]); c.lineTo(...sp[i + 1]); c.stroke();
        c.strokeStyle = 'rgba(255,255,255,.22)'; c.lineWidth = 2;
        c.beginPath(); c.moveTo(...sp[i]); c.lineTo(...sp[i + 1]); c.stroke();
      }
      // Taban
      const [bx, by] = sp[0];
      c.fillStyle = '#2a3550'; c.strokeStyle = '#41537a'; c.lineWidth = 1.5;
      c.beginPath(); c.moveTo(bx - 16, by + 12); c.lineTo(bx + 16, by + 12); c.lineTo(bx + 9, by); c.lineTo(bx - 9, by); c.closePath(); c.fill(); c.stroke();
      // Eklemler
      for (let i = 0; i < 3; i++) {
        const [x, y] = sp[i];
        c.fillStyle = '#0d1320'; c.strokeStyle = '#e7edf6'; c.lineWidth = 2;
        c.beginPath(); c.arc(x, y, i === 0 ? 7 : 6, 0, Math.PI * 2); c.fill(); c.stroke();
      }
      // Uç (tutucu)
      const [ex, ey] = sp[3];
      c.fillStyle = '#e7edf6';
      c.beginPath(); c.arc(ex, ey, 4.5, 0, Math.PI * 2); c.fill();

      if (angles) {
        c.font = '11.5px ui-monospace, Menlo, monospace'; c.fillStyle = '#cfd8e6'; c.textAlign = 'left';
        for (let i = 0; i < 3; i++) {
          const [x, y] = sp[i];
          const dg = ((angles[i] * 180) / Math.PI);
          c.fillText(`θ${i + 1}=${dg.toFixed(1)}°`, x + 9, y + (i === 0 ? 18 : -9));
        }
      }
      c.restore();
    }

    _target(t) {
      const c = this.ctx;
      const [x, y] = this.toScreen(t);
      c.save();
      c.strokeStyle = '#ffd166'; c.lineWidth = 2;
      c.beginPath(); c.arc(x, y, 9, 0, Math.PI * 2); c.stroke();
      c.beginPath(); c.moveTo(x - 14, y); c.lineTo(x - 4, y); c.moveTo(x + 4, y); c.lineTo(x + 14, y);
      c.moveTo(x, y - 14); c.lineTo(x, y - 4); c.moveTo(x, y + 4); c.lineTo(x, y + 14); c.stroke();
      c.fillStyle = '#ffd166'; c.font = '600 11px ui-sans-serif, system-ui'; c.textAlign = 'left';
      c.fillText('hedef p*', x + 12, y - 11);
      c.restore();
    }

    _errorVec(p, t) {
      const c = this.ctx;
      const [x0, y0] = this.toScreen(p), [x1, y1] = this.toScreen(t);
      const len = Math.hypot(x1 - x0, y1 - y0);
      if (len < 6) return;
      c.save();
      c.strokeStyle = 'rgba(255,209,102,.75)'; c.fillStyle = 'rgba(255,209,102,.75)'; c.lineWidth = 1.6;
      c.setLineDash([4, 3]);
      c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke(); c.setLineDash([]);
      const a = Math.atan2(y1 - y0, x1 - x0);
      const hx = x1 - Math.cos(a) * 10, hy = y1 - Math.sin(a) * 10;
      c.beginPath(); c.moveTo(hx, hy); c.lineTo(hx - 7 * Math.cos(a - 0.45), hy - 7 * Math.sin(a - 0.45));
      c.lineTo(hx - 7 * Math.cos(a + 0.45), hy - 7 * Math.sin(a + 0.45)); c.closePath(); c.fill();
      c.font = 'italic 12px Georgia, serif';
      c.fillText('e', (x0 + x1) / 2 + 6, (y0 + y1) / 2 - 6);
      c.restore();
    }

    _ellipse(p, S) {
      const c = this.ctx;
      const [x, y] = this.toScreen(p);
      const a = S.s1 * ELLIPSE_SCALE * this.s;
      const b = Math.max(S.s2 * ELLIPSE_SCALE * this.s, 0.6);
      const ang = -Math.atan2(S.u1[1], S.u1[0]);
      c.save();
      c.translate(x, y); c.rotate(ang);
      c.fillStyle = 'rgba(127,168,255,.13)'; c.strokeStyle = 'rgba(127,168,255,.85)'; c.lineWidth = 1.4;
      c.beginPath(); c.ellipse(0, 0, a, b, 0, 0, Math.PI * 2); c.fill(); c.stroke();
      // Yarı eksenler
      c.strokeStyle = 'rgba(127,168,255,.6)'; c.lineWidth = 1;
      c.beginPath(); c.moveTo(-a, 0); c.lineTo(a, 0); c.moveTo(0, -b); c.lineTo(0, b); c.stroke();
      c.restore();
    }

    _hud(sc) {
      const c = this.ctx;
      c.save();
      c.font = '11.5px ui-monospace, Menlo, monospace'; c.textAlign = 'left'; c.textBaseline = 'top';
      const lines = sc.hud || [];
      let y = 10;
      for (const L of lines) {
        c.fillStyle = L.color || '#b8c3d6';
        c.fillText(L.text, 10, y); y += 16;
      }
      c.restore();
    }

    /** Alt şerit: ham adım ile max_step karşılaştırması (log ölçek). */
    _stepMeter(si) {
      const c = this.ctx;
      const W = this.W, H = this.H;
      const x0 = 14, w = W - 28, y = H - 16, h = 7;
      const lo = -3, hi = 3; // 10^-3 .. 10^3 rad
      const X = (v) => x0 + ((Math.log10(Math.max(v, 1e-6)) - lo) / (hi - lo)) * w;
      c.save();
      c.fillStyle = 'rgba(20,28,44,.85)'; roundRect(c, x0, y, w, h, 3); c.fill();
      const raw = si.raw, ms = si.maxStep;
      const xr = Math.min(X(raw), x0 + w);
      const xm = Number.isFinite(ms) ? X(ms) : x0 + w;
      c.fillStyle = this.color; c.globalAlpha = .85;
      roundRect(c, x0, y, Math.max(2, Math.min(xr, xm) - x0), h, 3); c.fill();
      if (raw > ms) { c.fillStyle = '#ff4d6d'; c.globalAlpha = .9; c.fillRect(xm, y, Math.max(2, xr - xm), h); }
      c.globalAlpha = 1;
      if (Number.isFinite(ms)) { c.fillStyle = '#e7edf6'; c.fillRect(xm - 1, y - 4, 2, h + 8); }
      c.font = '11.5px ui-monospace, Menlo, monospace'; c.fillStyle = '#9aa6bb'; c.textBaseline = 'bottom'; c.textAlign = 'left';
      const txt = raw > ms
        ? `ham adım ${F.short(raw)} > max_step ${F.short(ms)} → kırpıldı`
        : `ham adım ${F.short(raw)} ≤ max_step ${F.short(ms)}`;
      c.fillStyle = raw > ms ? '#ff8aa0' : '#9aa6bb';
      c.fillText(txt, x0, y - 3);
      c.restore();
    }
  }

  root.ArmView = ArmView;
})(window);
