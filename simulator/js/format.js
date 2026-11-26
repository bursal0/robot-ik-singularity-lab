/* Sayı biçimlendirme yardımcıları (arayüz için). */
(function (root) {
  'use strict';
  const SUP = { '-': '⁻', '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹' };

  /** Okunabilir bilimsel gösterim: 5.36×10⁻⁶ (çok büyük/küçük sayılarda). */
  function sci(x, digits = 3) {
    if (x === Infinity) return '∞';
    if (x === -Infinity) return '−∞';
    if (!Number.isFinite(x)) return '—';
    if (x === 0) return '0';
    const ax = Math.abs(x);
    if (ax >= 1e-3 && ax < 1) return trimNum(String(+x.toPrecision(digits)));
    if (ax >= 1 && ax < 1e4) {
      const d = ax >= 100 ? Math.max(0, digits - 3) : ax >= 10 ? Math.max(1, digits - 2) : digits;
      return trimNum(x.toFixed(d));
    }
    const [m, e] = x.toExponential(digits - 1).split('e');
    const exp = String(parseInt(e, 10)).split('').map((c) => SUP[c] || c).join('');
    return `${m}×10${exp}`;
  }
  function trimNum(s) { return s.replace('-', '−'); }

  /** Sabit ondalık (eksi işareti tipografik). */
  function fix(x, d = 3) {
    if (!Number.isFinite(x)) return x === Infinity ? '∞' : '—';
    return trimNum(x.toFixed(d));
  }

  /** Kanvas için kısa gösterim (ör. 5.4e-6). */
  function short(x) {
    if (x === Infinity) return '∞';
    if (!Number.isFinite(x)) return '—';
    if (x === 0) return '0';
    const ax = Math.abs(x);
    if (ax >= 1e-2 && ax < 1e4) return String(+x.toPrecision(3));
    return x.toExponential(1).replace('e', 'e').replace('+', '');
  }

  const degs = (th) => th.map((t) => fix((t * 180) / Math.PI, 1) + '°').join(', ');

  root.F = { sci, fix, short, degs };
})(window);
