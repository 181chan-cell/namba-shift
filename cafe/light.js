"use strict";
// 昼夜の照明。夜は「光の地図」を店内に掛け合わせて暗くし、照明のまわりだけ明るく残す
(function (root) {
  const SMALL = 4;  // 光はぼやけているので、1/4 の大きさで作って引き伸ばす
  const smooth = (x) => { const v = Math.max(0, Math.min(1, x)); return v * v * (3 - 2 * v); };
  // 0=昼, 1=夜。16:30〜17:30 で日が暮れ、5:00〜6:00 で明るくなる
  function nightness(ms) {
    const d = new Date(ms), h = d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;
    return h < 12 ? 1 - smooth(h - 5) : smooth(h - 16.5);
  }
  function layer([w, h]) { const c = document.createElement("canvas"); c.width = w / SMALL; c.height = h / SMALL; const g = c.getContext("2d"); g.scale(1 / SMALL, 1 / SMALL); return [c, g]; }
  function pool(g, x, y, r, rgb, a, flat = 1) {
    g.save(); g.translate(x, y); g.scale(1, flat);
    const q = g.createRadialGradient(0, 0, 0, 0, 0, r);
    q.addColorStop(0, `rgba(${rgb},${a})`); q.addColorStop(0.45, `rgba(${rgb},${a * 0.45})`); q.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = q; g.fillRect(-r, -r, r * 2, r * 2); g.restore();
  }
  function build(map, bg) {
    const L = map.light, px = bg.getContext("2d");
    const cubes = [...map.ceiling, ...L.cubes].map(([x, y, w, h, rgb]) => {
      const [r, g, b] = px.getImageData(x + 7, y + h - 9, 1, 1).data;  // 照明の色は背景の絵から拾う
      return { x: x + w / 2, y: y + h / 2, rgb: rgb ?? `${r},${g},${b}` };
    });
    const [shade, s] = layer(map.size);
    s.fillStyle = `rgb(${L.ambient})`; s.fillRect(0, 0, ...map.size);
    s.globalCompositeOperation = "lighter";
    for (const [x, y, r, rgb, a, flat] of L.pools) pool(s, x, y, r, rgb, a, flat);
    for (const c of cubes) pool(s, c.x, c.y, 170, c.rgb, 0.45);
    // きらめき用に3組に分ける
    const glow = [0, 1, 2].map((k) => {
      const [c, g] = layer(map.size); g.globalCompositeOperation = "lighter";
      cubes.forEach((q, i) => { if (i % 3 === k) pool(g, q.x, q.y, 120, q.rgb, 0.5); });
      return c;
    });
    const [sun, u] = layer(map.size);
    for (const [x, y, r, rgb, a, flat] of L.sun) pool(u, x, y, r, rgb, a, flat);
    return { shade, glow, sun };
  }
  function paint(g, L, [w, h], n, t, { closed, still }) {
    g.save();
    if (n < 1 && !closed) { g.globalCompositeOperation = "soft-light"; g.globalAlpha = 1 - n; g.drawImage(L.sun, 0, 0, w, h); }
    if (n > 0 && !closed) {
      g.globalCompositeOperation = "multiply"; g.globalAlpha = n; g.drawImage(L.shade, 0, 0, w, h);
      g.globalCompositeOperation = "screen";
      L.glow.forEach((c, i) => { g.globalAlpha = n * (still ? 0.8 : 0.78 + 0.22 * Math.sin(t / 1100 + i * 2.1)); g.drawImage(c, 0, 0, w, h); });
    }
    // 閉店中は照明を消す。夜のほうが暗い
    if (closed) { g.globalCompositeOperation = "source-over"; g.globalAlpha = 1; g.fillStyle = `rgba(18,16,44,${0.42 + 0.2 * n})`; g.fillRect(0, 0, w, h); }
    g.restore();
  }
  root.CafeLight = { nightness, build, paint };
})(globalThis);
