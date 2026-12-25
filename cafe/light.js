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
    // ライブ用の照明も、先に1枚ずつ作っておく。毎コマは重ねるだけにして軽くする
    const { x, y } = map.stage, [live, v] = layer(map.size), [liveGlow, w] = layer(map.size);
    v.fillStyle = "rgb(82,72,120)"; v.fillRect(0, 0, ...map.size); v.globalCompositeOperation = "lighter";
    pool(v, x, y + 30, 560, "150,110,150", 0.7, 0.62);
    pool(v, x, y - 30, 360, "235,205,235", 0.8, 0.62); pool(v, x, y - 30, 270, "235,205,235", 0.65, 0.6);
    for (const c of cubes) pool(v, c.x, c.y, 120, c.rgb, 0.4);
    w.globalCompositeOperation = "lighter"; for (const c of cubes) pool(w, c.x, c.y, 95, c.rgb, 0.42);
    const beams = ["255,120,190", "110,215,255", "200,165,255"].map((rgb) => {
      const c = document.createElement("canvas"); c.width = 48; c.height = 96; const b = c.getContext("2d");
      for (const k of [1, 0.75, 0.5]) { const q = b.createLinearGradient(0, 0, 0, 96); q.addColorStop(0, `rgba(${rgb},.05)`); q.addColorStop(0.35, `rgba(${rgb},.2)`); q.addColorStop(1, `rgba(${rgb},0)`); b.fillStyle = q; b.beginPath(); b.moveTo(22, 0); b.lineTo(26, 0); b.lineTo(24 + 24 * k, 96); b.lineTo(24 - 24 * k, 96); b.fill(); }
      return c;
    });
    return { shade, glow, sun, live, liveGlow, beams };
  }
  // ステージのカラーライト。リズムに合わせて、ゆっくり揺れる。few: 本数を減らして軽くする
  const LAMPS = [[-200, 0, -0.42, 0], [200, 1, 0.42, 1.6], [-70, 2, -0.12, 3.1], [70, 0, 0.12, 4.4]];
  function beams(g, L, { x, y }, k, t, { still, few }) {
    g.save(); g.globalCompositeOperation = "lighter";
    for (const [dx, i, lean, ph] of few ? LAMPS.slice(0, 2) : LAMPS) {
      const s = still ? 0 : t / 1000; g.save(); g.translate(x + dx, y - 330); g.rotate(lean + Math.sin(s * 1.3 + ph) * 0.16);
      g.globalAlpha = k * (0.8 + 0.2 * Math.sin(s * 3 + ph)); g.drawImage(L.beams[i], -85, 0, 170, 370); g.restore();
    }
    g.restore();
  }
  function paint(g, L, [w, h], n, t, { closed, still, live = 0, plain = false }) {
    const own = 1 - live;  // ライブ中は、ふだんの照明を弱めながら切り替える（二重に暗くしない）
    g.save();
    if (n < 1 && own && !closed) { g.globalCompositeOperation = "soft-light"; g.globalAlpha = (1 - n) * own; g.drawImage(L.sun, 0, 0, w, h); }
    if (n > 0 && own && !closed) {
      g.globalCompositeOperation = "multiply"; g.globalAlpha = n * own; g.drawImage(L.shade, 0, 0, w, h);
      g.globalCompositeOperation = "screen";
      L.glow.forEach((c, i) => { g.globalAlpha = n * own * (still ? 0.8 : 0.78 + 0.22 * Math.sin(t / 1100 + i * 2.1)); g.drawImage(c, 0, 0, w, h); });
    }
    if (live && !closed) {
      g.globalCompositeOperation = "multiply"; g.globalAlpha = live; g.drawImage(L.live, 0, 0, w, h);
      if (!plain) { g.globalCompositeOperation = "screen"; g.globalAlpha = live * (still ? 0.8 : 0.7 + 0.3 * Math.sin(t / 700)); g.drawImage(L.liveGlow, 0, 0, w, h); }
    }
    // 閉店中は照明を消す。夜のほうが暗い
    if (closed) { g.globalCompositeOperation = "source-over"; g.globalAlpha = 1; g.fillStyle = `rgba(18,16,44,${0.42 + 0.2 * n})`; g.fillRect(0, 0, w, h); }
    g.restore();
  }
  root.CafeLight = { nightness, build, paint, beams };
})(globalThis);
