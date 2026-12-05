/* ==========================================================================
 * SAYILAR VE DONANIM — sıfırdan, oynayarak anlatım.
 *   1 bitler · 2 sayı cetveli · 3 makine epsilonu · 4 yıkıcı sadeleşme
 *   5 hoparlör (κ) · 6 encoder diski
 * Bütün sayılar gerçek hesaptır (HW çekirdeği ile aynı yuvarlama).
 * ========================================================================== */
(function (root) {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const SUP = { '-': '⁻', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
  const pow10 = (e) => '10' + String(e).split('').map((c) => SUP[c]).join('');
  const sci = (x, d = 3) => F.sci(x, d);
  const L = [1.0, 0.8, 0.6], E_FIX = [0.03, -0.04];
  const S = { bitFmt: 'f32', val: 2.4, rulerC: 2.4, mouse: null, cancelFmt: 'f32', cancelLam: 0, ampFmt: 'f32', encBits: 10, encTh: 0.7, dragEnc: false };

  function setSeg(id, attr, val) { document.querySelectorAll(`#${id} button`).forEach((b) => b.classList.toggle('active', b.dataset[attr] === String(val))); }
  function canvas(id) {
    const c = $(id); const d = window.devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight;
    if (!w || !h) return null;
    if (c.width !== Math.round(w * d) || c.height !== Math.round(h * d)) { c.width = Math.round(w * d); c.height = Math.round(h * d); }
    const x = c.getContext('2d'); x.setTransform(d, 0, 0, d, 0, 0); x.clearRect(0, 0, w, h); return { x, w, h };
  }

  // ------------------------------------------------------------------------
  // 1) Bitler
  // ------------------------------------------------------------------------
  function renderBits() {
    const f = S.bitFmt, R = HW.FORMATS[f].round, v = R(S.val);
    const b = HW.bitsOf(v, f), str = `${b.sign}${b.exp}${b.mant}`;
    const ne = b.exp.length;
    $('numBits').innerHTML = `<div class="bit-row">${str.split('').map((ch, i) => {
      const cls = i === 0 ? 'sign' : i <= ne ? 'exp' : 'man';
      return `<button class="bit ${cls} ${ch === '1' ? 'on' : ''}" data-i="${i}" title="${cls === 'sign' ? 'işaret biti' : cls === 'exp' ? 'üs biti' : 'anlamlı kısım biti'}">${ch}</button>`;
    }).join('')}</div>
    <div class="bit-lbls"><span class="c-sign" style="flex:1">işaret</span><span class="c-exp" style="flex:${ne}">üs (${ne} bit)</span><span class="c-man" style="flex:${b.mant.length}">anlamlı basamaklar (${b.mant.length} bit + 1 gizli)</span></div>`;
    const E = parseInt(b.exp, 2), sub = E === 0, special = E === 2 ** ne - 1;
    let m = sub ? 0 : 1; b.mant.split('').forEach((c, i) => { if (c === '1') m += 2 ** -(i + 1); });
    const e = sub ? 1 - b.bias : E - b.bias;
    const typed = S.val, err = Math.abs(v - typed), rel = typed !== 0 ? err / Math.abs(typed) : 0;
    const digits = f === 'f32' ? 9 : 6;
    $('numBitDec').innerHTML = special
      ? `<div class="dec-big">${Number.isNaN(v) ? 'NaN — "sayı değil"' : (v > 0 ? '+∞' : '−∞')}</div><p class="muted">Üs bitlerinin hepsi 1 olunca özel değerler başlar: sonsuz ve NaN. 0'a bölmenin sonucu buraya düşer.</p>`
      : `<div class="dec-formula"><span class="c-sign">${b.sign ? '−' : '+'}</span> 2<sup class="c-exp">${e}</sup> × <span class="c-man">${m.toPrecision(digits)}</span> = <b>${v.toPrecision(digits + 3)}</b></div>
         <div class="dec-grid">
           <div><span>Yazdığın</span><b>${typed}</b></div>
           <div><span>Bilgisayarın sakladığı</span><b>${Number.isFinite(v) ? v.toPrecision(17).replace(/0+$/, '').replace(/\.$/, '') : v}</b></div>
           <div><span>Fark (yuvarlama hatası)</span><b class="${rel > 1e-4 ? 'warnt' : ''}">${err === 0 ? 'yok — tam temsil edildi' : `${sci(err, 3)}  ·  göreli ${sci(rel, 2)}`}</b></div>
           <div><span>Bu formatın en büyük göreli hatası u</span><b>${sci(HW.FORMATS[f].u, 3)}</b></div>
         </div>
         <p class="muted dec-note">${err === 0 ? 'Bu sayı ikilik tabanda tam yazılabiliyor (2\'nin kuvvetlerinin toplamı).' : `Fark her zaman <b>u</b>'dan küçük: IEEE 754 kuralı "en yakın sayıya yuvarla" der. ${typed === 0.1 ? '0.1, ikilik tabanda 0.000110011001100… diye sonsuza gider; kesildiği için hata kalır.' : ''}`}</p>`;
  }

  // ------------------------------------------------------------------------
  // 2) Sayı cetveli
  // ------------------------------------------------------------------------
  function renderRuler() {
    const cv0 = canvas('numRuler');
    if (!cv0) return;
    const { x, w, h } = cv0;
    const z = +$('numZoom').value, c = S.rulerC, hw = c * 10 ** -z;
    $('numZoomV').textContent = `pencere ±${sci(hw, 2)}`;
    const x0 = 120, x1 = w - 20, X = (v) => x0 + ((v - (c - hw)) / (2 * hw)) * (x1 - x0);
    const rows = [['f16', '#c084fc'], ['f32', '#4aa3ff'], ['f64', '#4ade80']];
    const rh = (h - 40) / 3;
    x.font = '12px ui-sans-serif, system-ui, sans-serif';
    rows.forEach(([f, col], i) => {
      const y = 14 + i * rh + rh / 2, u = HW.ulp(c, f), cnt = (2 * hw) / u;
      x.fillStyle = '#e7e7ea'; x.textAlign = 'left'; x.font = '700 13px ui-sans-serif, system-ui, sans-serif'; x.fillText(HW.FORMATS[f].name, 12, y - 4);
      x.font = '11px ui-sans-serif, system-ui, sans-serif'; x.fillStyle = '#8e8e96'; x.fillText(`aralık ${sci(u, 2)}`, 12, y + 12);
      x.strokeStyle = 'rgba(255,255,255,.15)'; x.lineWidth = 1; x.beginPath(); x.moveTo(x0, y); x.lineTo(x1, y); x.stroke();
      if (cnt <= 260) {
        const R = HW.FORMATS[f].round;
        let v = R(c - hw); if (v < c - hw) v += HW.ulp(v, f);
        x.strokeStyle = col; x.lineWidth = 2;
        let guard = 0;
        while (v <= c + hw && guard++ < 400) { const px = X(v); x.beginPath(); x.moveTo(px, y - 12); x.lineTo(px, y + 12); x.stroke(); v = v + HW.ulp(v, f); v = R(v); }
        x.fillStyle = col; x.textAlign = 'right'; x.fillText(`${Math.round(cnt)} sayı`, x1, y - 16);
      } else {
        const g = x.createLinearGradient(x0, 0, x1, 0); g.addColorStop(0, col + '55'); g.addColorStop(0.5, col + '99'); g.addColorStop(1, col + '55');
        x.fillStyle = g; x.fillRect(x0, y - 9, x1 - x0, 18);
        x.fillStyle = '#0b0b0d'; x.textAlign = 'center'; x.font = '700 11.5px ui-sans-serif, system-ui, sans-serif';
        x.fillText(`≈ ${cnt < 1e6 ? Math.round(cnt).toLocaleString('tr-TR') : sci(cnt, 2)} sayı — çizgiler birbirine değiyor`, (x0 + x1) / 2, y + 4);
        x.font = '11px ui-sans-serif, system-ui, sans-serif';
      }
      if (S.mouse != null) {
        const v = c - hw + ((S.mouse - x0) / (x1 - x0)) * 2 * hw, R = HW.FORMATS[f].round(v), px = X(R);
        x.strokeStyle = '#ffd166'; x.fillStyle = '#ffd166'; x.lineWidth = 1.5;
        x.beginPath(); x.moveTo(S.mouse, y - 20); x.lineTo(px, y - 4); x.stroke();
        x.beginPath(); x.arc(px, y, 4, 0, Math.PI * 2); x.fill();
        if (i === 0) { x.textAlign = 'left'; x.fillText(`x = ${v.toPrecision(10)}`, Math.min(S.mouse + 8, x1 - 150), 12); }
        x.textAlign = 'left'; x.fillStyle = '#ffd166cc'; x.fillText(`→ ${R.toPrecision(f === 'f64' ? 12 : 9)}  (hata ${sci(Math.abs(R - v), 2)})`, Math.min(S.mouse + 8, x1 - 230), y + 26);
      }
    });
    x.fillStyle = '#8e8e96'; x.textAlign = 'center';
    x.fillText(String(+(c - hw).toPrecision(10)), x0, h - 6); x.fillText(String(c), (x0 + x1) / 2, h - 6); x.fillText(String(+(c + hw).toPrecision(10)), x1 - 10, h - 6);
  }

  // ------------------------------------------------------------------------
  // 3) 1 + x
  // ------------------------------------------------------------------------
  function renderEps() {
    const s = +$('numEpsX').value, xv = 10 ** -s;
    $('numEpsV').innerHTML = `<b>10<sup>−${s.toFixed(1)}</sup></b> = ${xv.toPrecision(3)}`;
    const lo = 1, hi = 20, pos = (k) => `${((k - lo) / (hi - lo)) * 100}%`;
    $('numEpsScale').innerHTML = `<div class="es-track"><i style="left:${pos(s)}" class="es-x">x</i>${['f16', 'f32', 'f64'].map((f) => {
      const k = -Math.log10(HW.FORMATS[f].eps); return `<span class="es-m ${f}" style="left:${pos(k)}">ε ${HW.FORMATS[f].name}</span>`; }).join('')}</div>
      <div class="es-ends"><span>10⁻¹ (büyük)</span><span>10⁻²⁰ (çok küçük)</span></div>`;
    $('numEpsCards').innerHTML = ['f16', 'f32', 'f64'].map((f) => {
      const R = HW.FORMATS[f].round, r = R(1 + R(xv)), lost = r === 1;
      const shown = f === 'f64' ? r.toPrecision(17) : f === 'f32' ? r.toPrecision(9) : r.toPrecision(5);
      return `<div class="eps-card ${lost ? 'lost' : 'ok'} ${f}"><div class="ec-f">${HW.FORMATS[f].name}</div>
        <div class="ec-eq">1 + x = <b>${shown}</b></div>
        <div class="ec-st">${lost ? '😶 x kayboldu: sonuç tam 1' : '✓ x fark edildi'}</div>
        <div class="ec-n">ε = ${sci(HW.FORMATS[f].eps, 3)}</div></div>`;
    }).join('');
  }

  // ------------------------------------------------------------------------
  // 4) Yıkıcı sadeleşme
  // ------------------------------------------------------------------------
  function digitsSpan(a, b, prec) {
    const sa = a.toPrecision(prec), sb = b.toPrecision(prec);
    let k = 0; while (k < sa.length && sa[k] === sb[k]) k++;
    const wrap = (s) => `<span class="lostd">${s.slice(0, k)}</span><span class="keepd">${s.slice(k)}</span>`;
    return [wrap(sa), wrap(sb), sa.slice(0, k).replace(/[^0-9]/g, '').replace(/^0+/, '').length];
  }
  function renderCancel() {
    const s = +$('numCancelD').value, d = 10 ** -s, f = S.cancelFmt, lam = S.cancelLam;
    $('numCancelDv').textContent = `${d.toExponential(1)} rad = ${((d * 180) / Math.PI).toPrecision(2)}°`;
    const th = [0.3, d, d];
    const X = HW.arith(f), R = X.R;
    const J = HW.jacR(th.map(R), L.map(R), X), lam2 = R(R(lam) * R(lam));
    const st = HW.stepClosed(J, E_FIX.map(R), lam2, X);
    const Sv = IK.svd(IK.jacobian(th, L));
    const trueDet = (Sv.s1 ** 2 + lam ** 2) * (Sv.s2 ** 2 + lam ** 2);
    const prec = f === 'f64' ? 16 : f === 'f32' ? 8 : 4;
    const [sAC, sBB, common] = digitsSpan(st.ac, st.bb, prec);
    const rel = Math.abs(st.det - trueDet) / trueDet;
    const good = Math.max(0, Math.min(prec, -Math.log10(Math.max(rel, 1e-17))));
    const zero = st.det === 0, neg = st.det < 0;
    const nan = !st.d.every(Number.isFinite);
    $('numCancelOut').innerHTML = `
      <div class="cn-row"><span>a · c</span><code>${sAC}</code></div>
      <div class="cn-row"><span>b²</span><code>${sBB}</code></div>
      <div class="cn-line"></div>
      <div class="cn-row det"><span>det = a·c − b²</span><code class="${zero || neg ? 'bad' : ''}">${st.det.toPrecision(prec)}</code></div>
      <div class="cn-row"><span>gerçek det${lam ? ' (λ dahil)' : ''}</span><code class="okc">${trueDet.toPrecision(6)}</code></div>
      <div class="cn-meter"><div class="cnm-h"><span>Doğru kalan basamak</span><b>${good.toFixed(1)} / ${prec}</b></div><div class="mt"><i style="width:${(good / prec) * 100}%;background:${good > prec * 0.6 ? 'var(--ok)' : good > 1 ? 'var(--warn)' : 'var(--danger)'}"></i></div></div>
      <p class="cn-say">${zero ? `<b class="nanw">💥 det tam 0'a yuvarlandı.</b> Formül 1/det istiyor: 1/0 = ∞, ∞ − ∞ = <b>NaN</b>. Robotun motorlarına "sayı değil" komutu gidecek.`
        : neg ? `<b class="nanw">⚠ det negatif çıktı!</b> Gerçekte pozitif (σ₁²σ₂² > 0). Yuvarlama çöpü işareti bile ters çevirdi; adım tamamen yanlış yöne gider.`
        : lam ? `λ² = ${lam * lam} her iki sayıya da eklendi: det ≥ λ²σ₁² ≈ ${(lam * lam * Sv.s1 * Sv.s1).toPrecision(3)}. Kol ne kadar düzleşirse düzleşsin determinant sıfırdan uzak kalır.`
        : `İlk <b>${common}</b> basamak iki sayıda aynı (gri), çıkarınca birbirini götürüyor. Geriye ${prec - common > 0 ? `yalnızca ${Math.max(0, prec - common)} basamak` : 'hiç basamak'} kalıyor${good < 1 ? ' ve onlar da yuvarlama çöpü' : ''}.`}
        ${nan && !zero ? ' <b class="nanw">Adım NaN çıktı.</b>' : ''}</p>`;
    // kol çizimi
    const cv1 = canvas('numCancelArm');
    if (!cv1) return;
    const { x, w, h } = cv1;
    const vis = Math.max(d * 5, 0.004), sc = (w - 40) / 2.6;
    const pts = IK.jointPoints([0.12, vis, vis], L).map(([a, b]) => [20 + a * sc, h - 30 - b * sc]);
    x.lineCap = 'round'; x.strokeStyle = '#d8d2c8'; x.lineWidth = 8; x.beginPath(); pts.forEach(([a, b], i) => (i ? x.lineTo(a, b) : x.moveTo(a, b))); x.stroke();
    x.fillStyle = '#d98c2b'; pts.slice(0, 3).forEach(([a, b]) => { x.beginPath(); x.arc(a, b, 5, 0, Math.PI * 2); x.fill(); });
    const [ex, ey] = pts[3]; x.fillStyle = zero || nan ? '#c084fc' : '#ffd166';
    x.font = '700 14px ui-sans-serif, system-ui, sans-serif'; x.textAlign = 'right'; x.fillText(zero || nan ? '💥 NaN' : neg ? '⚠ ters yön' : '', ex, ey - 14);
    x.fillStyle = '#8e8e96'; x.font = '11.5px ui-sans-serif, system-ui, sans-serif'; x.textAlign = 'left'; x.fillText(`σ₂ = ${sci(Sv.s2, 2)} · κ = ${sci(Sv.s1 / Sv.s2, 2)} · (görselde bükülme abartıldı)`, 12, h - 8);
  }

  // ------------------------------------------------------------------------
  // 5) Hoparlör
  // ------------------------------------------------------------------------
  function speaker(level, col) {
    const arcs = [1, 2, 3, 4].map((k) => `<path d="M${30 + k * 9} ${32 - k * 9} a${k * 12} ${k * 12} 0 0 1 0 ${k * 18}" stroke="${col}" stroke-width="2.4" fill="none" stroke-linecap="round" style="opacity:${level >= k ? 1 : 0.12};animation-delay:${k * 0.12}s" class="${level >= k ? 'wave' : ''}"/>`).join('');
    return `<svg viewBox="0 0 80 64" class="spk"><path d="M8 24h10l12-12v40L18 40H8z" fill="${col}" opacity=".9"/>${arcs}</svg>`;
  }
  function renderAmp() {
    const s = +$('numAmpD').value, d = 10 ** -s, f = S.ampFmt, u = HW.FORMATS[f].u;
    $('numAmpDv').textContent = `${d.toExponential(1)} rad = ${((d * 180) / Math.PI).toPrecision(2)}°`;
    const th = [0.3, d, d], Sv = IK.svd(IK.jacobian(th, L)), k = Sv.s1 / Sv.s2;
    const defs = [
      { id: 'pinv_s', name: 'PINV (SVD)', amp: k, ampTxt: `× ${sci(k, 2)}`, sub: 'tek hoparlör: κ', col: '#ff9a6d', lam: 0 },
      { id: 'pinv_c', name: 'PINV (gömülü)', amp: k * k, ampTxt: `× ${sci(k * k, 2)}`, sub: 'iki hoparlör art arda: κ²', col: '#ff4d6d', lam: 0 },
      { id: 'dls01', name: 'DLS λ = 0.1', amp: (Sv.s1 ** 2 + 0.01) / (Sv.s2 ** 2 + 0.01), ampTxt: `× ${sci((Sv.s1 ** 2 + 0.01) / (Sv.s2 ** 2 + 0.01), 2)}`, sub: 'ses sınırlayıcı: en fazla ×' + sci((Sv.s1 ** 2 + 0.01) / 0.01, 2), col: '#27c4a8', lam: 0.1 },
    ];
    const bar = (v) => Math.max(1, Math.min(100, ((Math.log10(Math.max(v, 1e-17)) + 17) / 17) * 100));
    $('numAmps').innerHTML = `<div class="amp-whisper"><span>fısıltı u (${HW.FORMATS[f].name})</span><b>${sci(u, 2)}</b>
      <p>Kaydırıcıyı sağa çek: PINV'lerin büyütmesi <b>sınırsız</b> artar. DLS'ninki kol bükükken bile birkaç yüz olabilir ama <b>hiçbir zaman</b> ×${sci((Sv.s1 ** 2 + 0.01) / 0.01, 2)}'i geçmez.</p></div>` + defs.map((D) => {
      const ref = HW.refStep(th, E_FIX, L, D.lam), got = HW.stepAt(th, E_FIX, L, f, D.id);
      const err = HW.relErr(got, ref), pred = D.amp * u;
      const lvl = Math.min(4, Math.max(0, Math.round(Math.log10(D.amp) / 2)));
      const bad = err > 1e-2, nan = err === Infinity;
      return `<div class="amp ${bad ? 'bad' : ''}" style="--ac:${D.col}">
        <div class="amp-top">${speaker(lvl, D.col)}<div><b>${D.name}</b><span>${D.sub}</span></div><div class="amp-x">${D.ampTxt}</div></div>
        <div class="amp-bar"><div class="ab-track"><i style="width:${nan ? 100 : bar(err)}%;background:${nan ? '#c084fc' : bad ? 'var(--danger)' : D.col}"></i><b class="ab-pred" style="left:${bar(pred)}%" title="tahmin κ·u"></b><b class="ab-1" style="left:${bar(1e-2)}%"></b></div>
          <div class="ab-lbl"><span>10⁻¹⁷</span><span class="one">%1</span><span>%100</span></div></div>
        <div class="amp-res">${nan ? '<b class="nanw">💥 NaN — hesap çöktü</b>' : `ölçülen hata <b>${err < 1e-3 ? sci(err, 2) : '%' + (err * 100).toPrecision(2)}</b> · tahmin κ·u ≈ ${sci(pred, 2)}`}</div></div>`;
    }).join('');
  }

  // ------------------------------------------------------------------------
  // 6) Encoder diski
  // ------------------------------------------------------------------------
  function renderEnc() {
    const cv0 = canvas('numEnc');
    if (!cv0) return;
    const { x, w, h } = cv0;
    const N = 2 ** S.encBits, q = (2 * Math.PI) / N, th = S.encTh, meas = Math.round(th / q) * q;
    const cx = Math.min(w, h * 1.1) * 0.45 + 10, cy = h / 2, R = Math.min(cx - 20, h / 2 - 20);
    x.fillStyle = '#121a2c'; x.beginPath(); x.arc(cx, cy, R, 0, Math.PI * 2); x.fill();
    x.strokeStyle = '#7fa8ff'; x.lineWidth = 2; x.stroke();
    x.strokeStyle = 'rgba(207,224,255,.75)'; x.lineWidth = N > 512 ? 0.5 : 1;
    for (let i = 0; i < N; i++) { const a = -(i * q); x.beginPath(); x.moveTo(cx + Math.cos(a) * R * 0.86, cy + Math.sin(a) * R * 0.86); x.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R); x.stroke(); }
    const needle = (a, col, wdt, len) => { x.strokeStyle = col; x.lineWidth = wdt; x.beginPath(); x.moveTo(cx, cy); x.lineTo(cx + Math.cos(-a) * R * len, cy + Math.sin(-a) * R * len); x.stroke(); };
    needle(th, '#ffd166', 3, 0.98); needle(meas, '#4ade80', 2, 0.8);
    x.fillStyle = '#d98c2b'; x.beginPath(); x.arc(cx, cy, 7, 0, Math.PI * 2); x.fill();
    // Büyüteç: ibrenin çevresi
    const mx = cx + R + 30, mw = w - mx - 14, mh = h * 0.62, my = (h - mh) / 2;
    if (mw > 140) {
      x.fillStyle = 'rgba(255,255,255,.03)'; x.strokeStyle = 'rgba(255,255,255,.12)'; x.lineWidth = 1; x.beginPath(); x.rect(mx, my, mw, mh); x.fill(); x.stroke();
      const span = q * 4, a0 = th - span / 2, toX = (a) => mx + ((a - a0) / span) * mw;
      x.strokeStyle = 'rgba(207,224,255,.85)'; x.lineWidth = 2;
      for (let i = Math.ceil(a0 / q); i * q <= a0 + span; i++) { const px = toX(i * q); x.beginPath(); x.moveTo(px, my + mh * 0.15); x.lineTo(px, my + mh * 0.55); x.stroke(); }
      x.strokeStyle = '#ffd166'; x.lineWidth = 3; x.beginPath(); x.moveTo(toX(th), my + mh * 0.1); x.lineTo(toX(th), my + mh * 0.9); x.stroke();
      x.strokeStyle = '#4ade80'; x.beginPath(); x.moveTo(toX(meas), my + mh * 0.3); x.lineTo(toX(meas), my + mh * 0.9); x.stroke();
      x.fillStyle = '#8e8e96'; x.font = '11.5px ui-sans-serif, system-ui, sans-serif'; x.textAlign = 'center'; x.fillText('🔍 büyüteç: 4 çentiklik pencere', mx + mw / 2, my - 6);
      x.fillStyle = '#ffd166'; x.fillText('gerçek', toX(th), my + mh + 14); x.fillStyle = '#4ade80'; x.fillText('robotun gördüğü', toX(meas), my + mh + 28);
    }
    const errA = Math.abs(th - meas), tip = errA * 2.4, worst = (q / 2) * 2.4, f32 = HW.FORMATS.f32.u * Math.abs(th);
    $('numEncOut').innerHTML = `
      <div class="enc-kv"><span>Bir turdaki çentik</span><b>${N.toLocaleString('tr-TR')}</b></div>
      <div class="enc-kv"><span>Bir çentik</span><b>${((q * 180) / Math.PI).toPrecision(3)}°</b></div>
      <div class="enc-kv"><span>Gerçek açı</span><b style="color:#ffd166">${((th * 180) / Math.PI).toFixed(4)}°</b></div>
      <div class="enc-kv"><span>Robotun gördüğü</span><b style="color:#4ade80">${((meas * 180) / Math.PI).toFixed(4)}°</b></div>
      <div class="enc-kv"><span>Ölçüm hatası</span><b>${((errA * 180) / Math.PI).toPrecision(2)}° = ${sci(errA, 2)} rad</b></div>
      <div class="enc-kv"><span>2.4 m kolun ucunda</span><b>${sci(tip * 1000, 2)} mm <small>(en kötü ${sci(worst * 1000, 2)} mm)</small></b></div>
      <div class="enc-cmp"><div><span>float32 yuvarlaması (aynı açı)</span><i style="width:${Math.max(1, (Math.log10(f32 + 1e-20) + 12) / 12 * 100)}%"></i><b>${sci(f32, 2)} rad</b></div>
        <div><span>Encoder ölçüm hatası (en kötü)</span><i class="e" style="width:${Math.max(1, (Math.log10(q / 2) + 12) / 12 * 100)}%"></i><b>${sci(q / 2, 2)} rad</b></div>
        <p>Sensör hatası, float32 yuvarlamasından yaklaşık <b>${Math.round(q / 2 / Math.max(f32, 1e-30)).toLocaleString('tr-TR')} kat</b> büyük.</p></div>`;
  }

  // ------------------------------------------------------------------------
  function renderAll() { renderBits(); renderRuler(); renderEps(); renderCancel(); renderAmp(); renderEnc(); }
  function init() {
    if (!$('tab-num')) return;
    $('numBitFmt').addEventListener('click', (ev) => { const b = ev.target.closest('[data-f]'); if (b) { S.bitFmt = b.dataset.f; setSeg('numBitFmt', 'f', S.bitFmt); renderBits(); } });
    $('numVal').addEventListener('input', () => { const v = parseFloat($('numVal').value.replace(',', '.').replace(/\s/g, '')); if (Number.isFinite(v)) { S.val = v; renderBits(); } });
    $('numBitPre').addEventListener('click', (ev) => { const b = ev.target.closest('[data-v]'); if (b) { S.val = +b.dataset.v; $('numVal').value = b.textContent === 'π' ? '3.14159265358979' : b.dataset.v; renderBits(); } });
    $('numBits').addEventListener('click', (ev) => {
      const b = ev.target.closest('.bit'); if (!b) return;
      const cur = HW.bitsOf(HW.FORMATS[S.bitFmt].round(S.val), S.bitFmt); const str = `${cur.sign}${cur.exp}${cur.mant}`.split('');
      str[+b.dataset.i] = str[+b.dataset.i] === '1' ? '0' : '1';
      S.val = HW.fromBits(str.join(''), S.bitFmt); $('numVal').value = Number.isFinite(S.val) ? String(S.val) : String(S.val); renderBits();
    });
    $('numRulerC').addEventListener('click', (ev) => { const b = ev.target.closest('[data-c]'); if (b) { S.rulerC = +b.dataset.c; setSeg('numRulerC', 'c', b.dataset.c); renderRuler(); } });
    $('numZoom').addEventListener('input', renderRuler);
    const rc = $('numRuler');
    rc.addEventListener('mousemove', (ev) => { const r = rc.getBoundingClientRect(); const px = ev.clientX - r.left; S.mouse = px > 120 && px < r.width - 20 ? px : null; renderRuler(); });
    rc.addEventListener('mouseleave', () => { S.mouse = null; renderRuler(); });
    $('numEpsX').addEventListener('input', renderEps);
    $('numCancelD').addEventListener('input', renderCancel);
    $('numCancelFmt').addEventListener('click', (ev) => { const b = ev.target.closest('[data-f]'); if (b) { S.cancelFmt = b.dataset.f; setSeg('numCancelFmt', 'f', S.cancelFmt); renderCancel(); } });
    $('numCancelLam').addEventListener('click', (ev) => { const b = ev.target.closest('[data-l]'); if (b) { S.cancelLam = +b.dataset.l; setSeg('numCancelLam', 'l', b.dataset.l); renderCancel(); } });
    $('numAmpD').addEventListener('input', renderAmp);
    $('numAmpFmt').addEventListener('click', (ev) => { const b = ev.target.closest('[data-f]'); if (b) { S.ampFmt = b.dataset.f; setSeg('numAmpFmt', 'f', S.ampFmt); renderAmp(); } });
    $('numEncBits').addEventListener('click', (ev) => { const b = ev.target.closest('[data-b]'); if (b) { S.encBits = +b.dataset.b; setSeg('numEncBits', 'b', b.dataset.b); renderEnc(); } });
    const ec = $('numEnc');
    const encAngle = (ev) => { const r = ec.getBoundingClientRect(); const w = r.width, h = r.height; const cx = Math.min(w, h * 1.1) * 0.45 + 10, cy = h / 2; return Math.atan2(-(ev.clientY - r.top - cy), ev.clientX - r.left - cx); };
    ec.addEventListener('pointerdown', (ev) => { S.dragEnc = true; ec.setPointerCapture(ev.pointerId); let a = encAngle(ev); if (a < 0) a += 2 * Math.PI; S.encTh = a; renderEnc(); });
    ec.addEventListener('pointermove', (ev) => { if (!S.dragEnc) return; let a = encAngle(ev); if (a < 0) a += 2 * Math.PI; S.encTh = a; renderEnc(); });
    ec.addEventListener('pointerup', () => { S.dragEnc = false; });
    document.querySelectorAll('#tab-num [data-goto]').forEach((b) => b.addEventListener('click', () => {
      if (b.dataset.goto === 'shop') App.switchTab('shop');
      else { App.switchTab('lab'); if (root.Lab && Lab.openHardware) setTimeout(() => Lab.openHardware(), 50); }
    }));
    $('numChain').addEventListener('click', (ev) => { const a = ev.target.closest('a'); if (a) { ev.preventDefault(); document.querySelector(a.getAttribute('href')).scrollIntoView({ behavior: 'smooth', block: 'start' }); } });
    new ResizeObserver(() => { if ($('tab-num').classList.contains('active')) { renderRuler(); renderCancel(); renderEnc(); } }).observe($('tab-num'));
    renderAll();
  }
  function onShow() { requestAnimationFrame(renderAll); }

  root.Numbers = { init, onShow };
})(window);
