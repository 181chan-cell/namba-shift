"use strict";
// ドット絵のパーツ合成（32×48ドット）。髪型 × 髪色 × 制服 × 飾りを、キャストごとに一度だけ描いて使い回す
(function (root) {
  const W = 32, H = 48;
  const NAVY = "#2b3763", BLACK = "#211e2b", WHITE = "#ffffff", SHADE = "#dfe1ee", PINK = "#f7a8c0", SKIN = "#ffe0cc", GOLD = "#e2b13c", LINE = [58, 38, 56, 255];
  const mix = (a, b, t) => "#" + [1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, "0")).join("");

  function sheet(st, dir, step) {
    const c = document.createElement("canvas"); c.width = W + 2; c.height = H + 2;
    const g = c.getContext("2d", { willReadFrequently: true });
    if (dir === "left") { g.translate(c.width, 0); g.scale(-1, 1); }
    const p = (col, x, y, w, h) => { g.fillStyle = col; g.fillRect(x + 1, y + 1, w, h); };
    const v = { p, cut: (x, y, w, h) => g.clearRect(x + 1, y + 1, w, h), st, step, side: dir === "left" || dir === "right", up: dir === "up" };
    v.both = (col, x, y, w, h) => { p(col, x, y, w, h); p(col, W - x - w, y, w, h); };  // 左右対称
    v.hair = st.hair.color; v.hi = mix(v.hair, "#ffffff", 0.24); v.lo = mix(v.hair, "#000000", 0.28); v.tip = st.hair.inner || v.lo;
    if (!v.up) backHair(v);
    legs(v);
    st.maid ? uniform(v) : st.cook ? cook(v) : st.top ? casual(v) : suit(v);
    head(v);
    if (v.up) backHair(v);
    if (st.cook) cap(v);
    if (st.maid) { headdress(v); for (const a of st.accessories) accessory(v, a); }
    outline(g, c);
    return c;
  }

  function legs({ p, st, side, step }) {
    const l = step === 1 ? 2 : 0, r = step === 2 ? 2 : 0, sock = st.maid ? WHITE : st.cook ? "#33353f" : st.skirt ? "#f2d5c3" : st.low || "#33415e", shoe = st.maid || st.cook ? "#2a2230" : st.top ? "#4c464a" : "#e9edf5";
    if (side) { p(sock, 13 - l, 37, 3, 7); p(sock, 16 + r, 37, 3, 7); p(shoe, 13 - l, 44, 4, 2); p(shoe, 16 + r, 44, 4, 2); }
    else { p(sock, 12, 37, 3, 7 - l); p(sock, 17, 37, 3, 7 - r); p(shoe, 11, 44 - l, 4, 2); p(shoe, 17, 44 - r, 4, 2); }
  }

  // 制服5段階。小さくても、エプロンの広さ・胸のリボン・ベスト・色で見分けられるようにする
  function uniform(v) {
    const { p, both, st, side, up } = v, u = st.uniform, vest = u === "dream" || u === "legend", D = u === "legend" ? BLACK : NAVY;
    p(D, 11, 23, 10, 8); p(D, 10, 30, 12, 2); p(D, 9, 32, 14, 2); p(D, 7, 34, 18, 4);
    // そで
    const puff = u === "dream" ? 5 : vest ? 4 : 3, sleeve = u === "happiness" || u === "master" ? mix(NAVY, WHITE, 0.32) : WHITE;
    if (side) { p(sleeve, 14, 23, puff + 1, 4); p(D, 14, 27, puff + 1, 1); p(SKIN, 15, 28, 3, 4); }
    else { both(sleeve, 11 - puff, 23, puff, 4); both(D, 11 - puff, 27, puff, 1); both(SKIN, 8, 28, 2, 4); both(WHITE, 10, 22, 2, 2); }
    if (up) {
      p(WHITE, 11, 23, 10, 2); p(D, 12, 23, 8, 1);  // えり
      both(WHITE, 10, 30, 3, 3); p(WHITE, 14, 29, 4, 3); p(WHITE, 14, 32, 2, 5); p(WHITE, 17, 32, 2, 5); p(SHADE, 15, 30, 2, 1);
      if (vest) { p(D, 11, 25, 10, 5); both(mix(D, WHITE, 0.2), 12, 26, 3, 3); }
    } else {
      const o = side ? 2 : 0;  // 横向きは前掛けを進行方向へ寄せる
      if (u === "trainee") { p(WHITE, 11 + o, 24, 10 - o, 7); p(PINK, 11, 30, 10, 1); p(WHITE, 9, 31, 14, 3); p(WHITE, 7 + o, 34, 18 - o, 3); p(SHADE, 7 + o, 36, 18 - o, 1); }
      else if (!vest) { p(WHITE, 11 + o, 24, 10 - o, 5); p(D, 11, 29, 10, 1); p(WHITE, 10 + o, 30, 12 - o, 4); p(SHADE, 10 + o, 34, 12 - o, 1); }
      else {
        p(WHITE, 11, 23, 10, 3);
        const b = u === "legend" ? GOLD : PINK; if (side) { p(b, 18, 27, 1, 1); p(b, 18, 29, 1, 1); } else { both(b, 13, 27, 1, 1); both(b, 13, 29, 1, 1); }
        p(WHITE, 10 + o, 31, 12 - o, 2); p(WHITE, 8 + o, 33, 16 - o, 3); p(SHADE, 8 + o, 35, 16 - o, 1);
        if (u === "dream") p("#b9a6e8", 7, 37, 18, 1); else p(WHITE, 7, 36, 18, 1);
      }
      if (!side) both(WHITE, 11, 22, 4, 2);
      // 胸のリボン
      const x = side ? 18 : 16, bow = (w, h, a, k) => { p(a, x - w, 23, w * 2, h); p(k, x - 1, 23, 2, 2); };
      if (u === "master") { bow(5, 4, "#f58fb0", WHITE); p("#f58fb0", x - 4, 27, 3, 2); p("#f58fb0", x + 1, 27, 3, 2); }
      else if (u === "legend") bow(3, 2, WHITE, st.accent);
      else bow(u === "dream" ? 4 : 2, u === "dream" ? 3 : 2, PINK, "#e77f9f");
      for (const b of st.badges) p({ qscs_egg: "#ec3f9a", party_maker: "#8a5be0", management_master: GOLD }[b] || GOLD, side ? 15 : 12, 25, 2, 2);
    }
    p(up ? WHITE : D, 7, 37, 18, up ? 1 : u === "dream" || u === "legend" ? 0 : 1);
  }
  function suit({ p, both, side, up }) {
    p("#2f3c57", 10, 23, 12, 12); p("#33415e", 11, 34, 10, 4);
    if (side) { p("#f4f6fb", 18, 23, 4, 10); p("#26314a", 13, 24, 4, 8); p(SKIN, 13, 32, 4, 2); }
    else { both("#26314a", 7, 24, 3, 8); both(SKIN, 7, 32, 3, 2); if (!up) { p("#f4f6fb", 13, 23, 6, 11); p("#8d4a63", 15, 24, 2, 5); } }
  }

  // キッチンさん：白い調理服と前掛け、ふんわりした白い帽子
  function cook({ p, both, side, up }) {
    const coat = "#eef2f7", fold = "#cdd5e0";
    p(coat, 10, 23, 12, 9); p("#33353f", 11, 34, 10, 4); p(WHITE, 10, 31, 12, 6); p(fold, 10, 30, 12, 1); p(fold, 10, 36, 12, 1);
    if (side) { p(fold, 13, 24, 4, 8); p(coat, 13, 24, 3, 7); p(SKIN, 13, 32, 4, 2); p("#8fb4d8", 19, 23, 3, 2); }
    else { both(coat, 7, 24, 3, 7); both(fold, 7, 30, 3, 1); both(SKIN, 7, 31, 3, 2); if (up) { p(fold, 15, 30, 2, 4); p(fold, 14, 32, 4, 1); } else { p("#8fb4d8", 13, 22, 6, 2); p(fold, 14, 26, 1, 1); p(fold, 17, 26, 1, 1); p(fold, 14, 28, 1, 1); p(fold, 17, 28, 1, 1); } }
  }
  function cap({ p, side }) {
    p(WHITE, 11, 0, 10, 1); p(WHITE, 8, 1, 16, 1); p(WHITE, 7, 2, 18, 5); p(WHITE, 8, 7, 16, 1); p("#d5dbe5", 8, 6, 16, 1); p("#d5dbe5", side ? 7 : 20, 3, side ? 3 : 4, 3); p("#eef1f6", 11, 2, 6, 1); p("#c3cad6", 9, 8, 14, 1);
  }
  // 歩いているお客さんの服
  function casual({ p, both, st, side, up }) {
    const arm = mix(st.top, "#000000", 0.12), skin = "#f2d5c3";
    p(st.top, 10, 23, 12, 12); st.skirt ? (p(st.low, 10, 34, 12, 2), p(st.low, 9, 36, 14, 3)) : p(st.low, 11, 34, 10, 4);
    if (side) { p(st.inner, 19, 23, 3, 8); p(arm, 13, 24, 4, 8); p(skin, 13, 32, 4, 2); }
    else { both(arm, 7, 24, 3, 8); both(skin, 7, 32, 3, 2); if (!up) p(st.inner, 14, 23, 4, 8); }
  }

  // 後ろ髪・結んだ髪（正面では体の後ろ、後ろ姿では体の手前）
  function backHair(v) {
    const { p, both, st, side, up, hair, lo, tip } = v, s = st.hair.style, wavy = st.hair.wavy;
    const lock = (x, y, w, h) => {  // 片側の毛束。wavy なら外へふくらませる
      const put = side ? p : both;
      put(hair, x, y, w, h); put(tip, x, y + h - 2, w, 2);
      if (wavy) for (let i = 2; i < h - 1; i += 4) put(hair, x - 1, y + i, 1, 2);
    };
    const back = (y2, inset = 0) => side ? (p(hair, 7, 12, 8 - inset, y2 - 12), p(tip, 7, y2 - 2, 8 - inset, 2)) : (p(hair, 7 + inset, 12, 18 - inset * 2, y2 - 12), p(tip, 7 + inset, y2 - 2, 18 - inset * 2, 2), wavy && both(hair, 6, 20, 1, 4));
    if (s === "long" || s === "half_twin") back(33);
    if (s === "semi_long") back(28);
    if (s === "bob") back(23);
    if (s === "twin") side ? lock(5, 10, 5, 19) : lock(3, 11, 5, 19);
    if (s === "half_twin") side ? lock(5, 10, 4, 12) : lock(4, 10, 4, 12);
    if (s === "low_twin") side ? lock(7, 18, 5, 9) : lock(5, 18, 5, 9);
    if (s === "braid") for (let i = 0; i < 4; i++) { const f = side ? p : both; f(i % 2 ? lo : hair, side ? 8 : 6 + (i % 2 ? 1 : 0), 19 + i * 3, 3, 3); }
    if (s === "ponytail") side ? lock(4, 8, 5, 18) : up ? (p(hair, 13, 8, 6, 20), p(tip, 14, 26, 4, 3)) : p(hair, 13, 1, 6, 4);
    if (s === "side_pony") { const x = side ? 6 : up ? 4 : 23; p(hair, x, 16, 5, 14); p(tip, x, 28, 5, 2); if (wavy) { p(hair, x - 1, 19, 1, 3); p(hair, x + 5, 23, 1, 3); } }
    if (s === "bun") side ? (p(hair, 5, 14, 5, 6), p(lo, 6, 16, 3, 1)) : (both(hair, 6, 16, 3, 5), up && (p(hair, 12, 13, 8, 7), p(lo, 13, 16, 6, 1)));
    if (s === "double_bun") side ? p(hair, 8, 2, 6, 6) : both(hair, 5, 3, 6, 6);
  }

  function head({ p, both, cut, st, side, up, hair, hi, lo }) {
    const short = st.hair.style === "short", skin = SKIN;
    p(hair, 10, 4, 12, 2); p(hair, 8, 6, 16, 14); p(hair, 9, 5, 14, 1); p(hair, 9, 20, 14, 2);
    p(hi, 11, 7, 7, 1);
    if (short) {  // えり足を短く刈る
      if (side) { cut(8, 17, 4, 5); cut(12, 21, 2, 1); } else { cut(8, 17, 2, 5); cut(22, 17, 2, 5); if (up) { cut(10, 19, 12, 3); p(skin, 12, 19, 8, 3); } }
    }
    if (up) { p(lo, 15, 8, 1, 5); return; }
    if (side) {
      p(SKIN, 14, 11, 10, 11); p(SKIN, 13, 15, 1, 4);
      p(hair, 13, 10, 11, 3); p(hair, 14, 13, 3, 2); p(hair, 21, 13, 2, 1); short ? (p(hair, 12, 13, 2, 4), p(skin, 12, 17, 2, 4)) : p(hair, 11, 13, 2, 8);
      p("#3a2430", 20, 15, 2, 4); p(WHITE, 21, 15, 1, 1); p("#f8a9b2", 17, 19, 3, 1); p("#c9606f", 22, 20, 1, 1);
    } else {
      p(SKIN, 10, 11, 12, 11); p(hair, 10, 21, 1, 1); p(hair, 21, 21, 1, 1);
      p(hair, 10, 10, 12, 3); p(hair, 10, 13, 2, 2); p(hair, 14, 13, 2, 1); p(hair, 18, 13, 1, 1); p(hair, 20, 13, 2, 2);
      both("#3a2430", 11, 15, 2, 4); p(WHITE, 11, 15, 1, 1); p(WHITE, 19, 15, 1, 1);
      both("#f8a9b2", 10, 19, 2, 1); p("#c9606f", 15, 20, 2, 1);
      if (st.hair.inner) both(st.hair.inner, 9, 17, 1, 4);
    }
  }

  function headdress({ p, st }) {
    const base = st.headdress === "navy" ? NAVY : st.headdress === "black" ? BLACK : WHITE;
    p(WHITE, 9, 3, 14, 1); p(WHITE, 10, 2, 12, 1); for (let x = 11; x < 22; x += 3) p("#c9d0e6", x, 3, 1, 1);
    p(base, 9, 4, 14, 2); p(base === WHITE ? "#c9d0e6" : SHADE, 9, 6, 14, 1);
  }

  function accessory(v, a) {
    const { p, side, up } = v, k = a.color, k2 = a.color2 || mix(k, "#000000", 0.25);
    // 正面から見た左右。後ろ姿では入れ替わり、横向きでは手前の1つだけ描く
    const xs = side ? [11] : a.side === "both" || !a.side ? [8, 24] : [(a.side === "right") !== up ? 24 : 8];
    if (a.type === "glasses") { if (up) return; if (side) { p(k, 19, 14, 4, 1); p(k, 19, 19, 4, 1); p(k, 19, 14, 1, 6); } else for (const x of [10, 18]) { p(k, x, 14, 4, 1); p(k, x, 19, 4, 1); p(k, x, 14, 1, 6); p(k, x + 3, 14, 1, 6); } return; }
    for (const x of xs) {
      const out = x < 16 ? -1 : 1;
      if (a.type === "ribbon") { p(k, x - 3, 6, 6, 4); p(k2, x - 1, 7, 2, 2); p(k, x - 2, 10, 2, 2); p(k, x + 1, 10, 2, 1); }
      if (a.type === "button") { p(k, x - 2, 9, 4, 4); p(k2, x - 1, 10, 1, 1); p(k2, x, 11, 1, 1); }
      if (a.type === "braid_ribbon") { p(k, x + out * (side ? 0 : 1) - 2, 20, 4, 2); p(k, x + out * (side ? 0 : 1) - 2, 29, 4, 2); }
      if (a.type === "strawberry") { p(k, x - 3, 5, 5, 4); p(k, x - 2, 9, 3, 1); p("#ffe14d", x + 1, 8, 3, 3); p("#6fbf5a", x - 2, 4, 3, 1); }
      if (a.type === "rose") { p(k, x - 3, 5, 5, 5); p(k2, x - 2, 7, 3, 1); p(k2, x - 1, 6, 1, 3); }
      if (a.type === "hairpin") p(k, x - (out < 0 ? 0 : 4), 11, 4, 1);
      if (a.type === "bat_wings") { p(k, x + (out < 0 ? -5 : 1), 4, 5, 3); p(k, x + (out < 0 ? -5 : 4), 2, 2, 2); p(k, x + (out < 0 ? -2 : 1), 7, 2, 1); }
      if (a.type === "bear_ears" || a.type === "cat_ears") { const e = side ? 11 : x < 16 ? 7 : 20; if (a.type === "bear_ears") { p(k, e, 0, 5, 5); p(mix(k, WHITE, 0.3), e + 1, 1, 2, 2); } else { p(k, e, 2, 5, 3); p(k, e + 1, 0, 3, 2); p(PINK, e + 2, 2, 1, 2); } }
    }
  }

  function outline(g, c) {
    const w = c.width, h = c.height, src = g.getImageData(0, 0, w, h), out = g.createImageData(w, h);
    out.data.set(src.data);
    const on = (x, y) => x >= 0 && x < w && y >= 0 && y < h && src.data[(y * w + x) * 4 + 3];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (!on(x, y) && (on(x + 1, y) || on(x - 1, y) || on(x, y + 1) || on(x, y - 1))) out.data.set(LINE, (y * w + x) * 4);
    g.putImageData(out, 0, 0);
  }

  function make(style) {
    const cache = {};
    return (dir, step) => (cache[dir + step] ??= sheet(style, dir, step));
  }
  // 登録した見た目。書いていない項目は、名前から決まる自動の見た目で補う
  const STYLES = ["twin", "bob", "long", "half_twin", "low_twin", "semi_long", "ponytail"], COLORS = ["#3a2a2a", "#2b2529", "#5b3a2e", "#8f5f42", "#b08a62", "#4b3a44"], RIBBONS = ["#f7a8c8", "#b9a6e8", "#9cc9ee", "#f4c56a", "#e2727f"];
  function lookFor(h, prof = {}) {
    const n = (k) => Math.floor(h / k);
    const color = /^#[0-9a-f]{6}$/i, hair = prof.hair || {};
    return {
      maid: true, uniform: ["trainee", "happiness", "master", "dream", "legend"].includes(prof.uniform) ? prof.uniform : "happiness",
      badges: prof.badges || [], accent: color.test(prof.accent) ? prof.accent : "#5dcaa5", headdress: prof.headdress || (n(3) % 2 ? "navy" : "white"),
      hair: { style: hair.style || STYLES[h % 7], color: color.test(hair.color) ? hair.color : COLORS[n(7) % 6], inner: color.test(hair.inner) ? hair.inner : null, wavy: hair.wavy ?? n(11) % 2 === 1 },
      accessories: (prof.accessories || [{ type: "ribbon", color: RIBBONS[n(42) % 5], side: "both" }]).filter((a) => color.test(a.color)),
    };
  }
  // 着席しているお客さん。メイドが目立つよう、くすんだ色にする。frame: 0=ふつう 1=まばたき 2=飲む
  const GUESTS = [
    { hair: { style: "short", color: "#5a4d49" }, top: "#7f8a92", inner: "#c9c6c0", low: "#5d6067" },
    { hair: { style: "short", color: "#3f3d42" }, top: "#8c8474", inner: "#bdb8ad", low: "#6a645c" },
    { hair: { style: "bob", color: "#6b5850" }, top: "#a99aa0", inner: "#d5cfcc", low: "#85798a", skirt: true },
    { hair: { style: "semi_long", color: "#4b4344" }, top: "#8f9c94", inner: "#d0d2ca", low: "#74807c", skirt: true },
    { hair: { style: "short", color: "#6a5546" }, top: "#75859a", inner: "#cfd3d8", low: "#6b665f" },
    { hair: { style: "short", color: "#35333a" }, top: "#7d8f7c", inner: "#d6d2c4", low: "#545a66" },
    { hair: { style: "ponytail", color: "#5d4a42" }, top: "#b39a8c", inner: "#dcd3c9", low: "#7c7f8d", skirt: true },
    { hair: { style: "long", color: "#3d383d" }, top: "#8a8fa8", inner: "#d3d4dc", low: "#6f6a78", skirt: true },
    { hair: { style: "short", color: "#7a6a60" }, top: "#9b8088", inner: "#d8cccb", low: "#5f6470" },
    { hair: { style: "bob", color: "#4a3f3c" }, top: "#a9a184", inner: "#dedac9", low: "#7d7568", skirt: true },
  ];
  // 壁ぎわの席は正面向き。足は机に隠れるので、立ち姿を使う
  function guestFront(look, frame, turn) {
    if (turn) return guestWalk[look](turn, 0);
    const c = document.createElement("canvas"); c.width = W + 2; c.height = H + 2; const g = c.getContext("2d", { willReadFrequently: true });
    g.drawImage(guestWalk[look]("down", 0), 0, 0);
    const p = (col, x, y, w, h) => { g.fillStyle = col; g.fillRect(x + 1, y + 1, w, h); };
    if (frame === 1) for (const x of [11, 19]) { p(SKIN, x, 15, 2, 4); p("#3a2430", x, 17, 2, 1); }
    if (frame === 2) { p("#4c464a", 17, 20, 6, 7); p("#e6eef0", 18, 21, 4, 5); p("#c79a6b", 18, 23, 4, 3); }
    return c;
  }
  // turn: ステージのほうへ振り向く向き。横向きの席では、顔だけ反対を向く
  function guestSheet(look, dir, frame, turn) {
    if (dir === "down") return guestFront(look, frame, turn);
    const flip = (f) => { if (!turn || turn === dir) return f(); g.save(); g.translate(c.width - 1, 0); g.scale(-1, 1); f(); g.restore(); };
    const st = GUESTS[look], c = document.createElement("canvas"); c.width = W + 2; c.height = H + 2;
    const g = c.getContext("2d", { willReadFrequently: true });
    if (dir === "left") { g.translate(c.width, 0); g.scale(-1, 1); }
    const p = (col, x, y, w, h) => { g.fillStyle = col; g.fillRect(x + 1, y + 1, w, h); };
    const skin = "#f2d5c3", v = { p, both: p, cut: (x, y, w, h) => g.clearRect(x + 1, y + 1, w, h), st, side: true, up: false, hair: st.hair.color, hi: mix(st.hair.color, "#ffffff", 0.14), lo: mix(st.hair.color, "#000000", 0.2) };
    v.tip = v.lo; flip(() => backHair(v));
    p(st.skirt ? skin : st.low, 22, 36, 3, 6); p("#4c464a", 22, 42, 5, 2);  // ひざ下と靴
    p(st.top, 11, 23, 10, 11); p(st.inner, 18, 23, 3, 6);
    p(st.low, 11, 33, 14, 4); if (st.skirt) p(mix(st.low, "#ffffff", 0.2), 11, 36, 13, 1);
    flip(() => { head(v); if (frame === 1) { p(SKIN, 20, 15, 2, 4); p("#3a2430", 20, 17, 2, 1); } });
    if (frame === 2) { p(mix(st.top, "#000000", 0.12), 15, 25, 7, 3); p(skin, 22, 22, 2, 4); p("#e6eef0", 23, 18, 4, 5); p("#c79a6b", 23, 20, 4, 3); }
    else { p(mix(st.top, "#000000", 0.12), 14, 25, 3, 6); p(skin, 16, 30, 5, 2); }
    outline(g, c);
    return c;
  }
  const guestCache = {};
  const guest = (look, dir, frame, turn = "") => (guestCache[look + dir + frame + turn] ??= guestSheet(look, dir, frame, turn));
  const guestWalk = GUESTS.map((st) => make(st));
  // 机の上の小物（16×14ドット）
  const itemCache = {};
  const ARTS = {
    heart: [".##.##.", "#######", ".#####.", "..###..", "...#..."],
    star: ["...#...", "#######", ".#####.", ".##.##.", "##...##"],
    cat: ["#.....#", "#######", "#.###.#", "#######", ".##.##."],
  };
  function item(kind) {
    if (itemCache[kind]) return itemCache[kind];
    const c = document.createElement("canvas"); c.width = 18; c.height = 16; const g = c.getContext("2d", { willReadFrequently: true });
    const p = (col, x, y, w, h) => { g.fillStyle = col; g.fillRect(x + 1, y + 1, w, h); };
    if (kind === "drink") { p("#dff0f2", 5, 2, 6, 11); p("#7fc7a0", 5, 5, 6, 7); p("#fff", 6, 3, 4, 2); p("#e2727f", 9, 0, 1, 5); p("#a8e0c0", 6, 6, 1, 4); }
    const [food, art] = kind.split("_");  // omurice_heart のように、描いた絵をつけられる
    if (food === "omurice") { p("#f6f3ee", 0, 9, 16, 3); p("#d9d4cc", 2, 12, 12, 1); p("#f6c945", 2, 4, 12, 6); p("#f6c945", 4, 3, 8, 1); p("#ffe08a", 4, 4, 5, 1); }
    if (art) ARTS[art].forEach((r, y) => [...r].forEach((v, x) => { if (v === "#") p("#d8433f", x + 4, y + 4, 1, 1); }));
    if (kind === "parfait") { p("#e8f1f4", 4, 4, 8, 6); p("#f3a9bd", 5, 6, 6, 2); p("#fff", 5, 2, 6, 3); p("#d8433f", 7, 0, 2, 2); p("#b78a5a", 10, 0, 1, 4); p("#dbe6ea", 7, 10, 2, 2); p("#dbe6ea", 5, 12, 6, 1); }
    if (kind === "empty") { p("#f6f3ee", 0, 7, 10, 2); p("#b9b2ab", 1, 9, 8, 1); p("#f6f3ee", 0, 10, 10, 2); p("#b9b2ab", 1, 12, 8, 1); p("#d8433f", 2, 7, 3, 1); p("#f6c945", 6, 7, 2, 1); p("#cfe6ec", 11, 4, 4, 9); p("#8fc3d1", 11, 11, 4, 2); p("#ffffff", 12, 5, 1, 4); p("#e2727f", 14, 1, 1, 5); }
    outline(g, c);
    return (itemCache[kind] = c);
  }
  // お盆（料理をのせて運ぶ）
  let trayCache = null;
  function tray() {
    if (trayCache) return trayCache;
    const c = trayCache = document.createElement("canvas"); c.width = 24; c.height = 6; const g = c.getContext("2d", { willReadFrequently: true });
    g.fillStyle = "#d9dde2"; g.fillRect(1, 1, 22, 2); g.fillStyle = "#ffffff"; g.fillRect(3, 1, 9, 1); g.fillStyle = "#aab1b9"; g.fillRect(4, 3, 16, 1);
    outline(g, c);
    return c;
  }
  // ケチャップのボトル（口が上）
  let ketchupCache = null;
  function ketchup() {
    if (ketchupCache) return ketchupCache;
    const c = ketchupCache = document.createElement("canvas"); c.width = 8; c.height = 14; const g = c.getContext("2d", { willReadFrequently: true });
    const p = (col, x, y, w, h) => { g.fillStyle = col; g.fillRect(x + 1, y + 1, w, h); };
    p("#fff4e6", 2, 0, 2, 2); p("#fff4e6", 1, 2, 4, 1); p("#d8332e", 1, 3, 4, 1); p("#d8332e", 0, 4, 6, 8); p("#f4776f", 1, 4, 1, 7); p("#fff4e6", 2, 6, 3, 3); p("#d8332e", 3, 7, 1, 1);
    outline(g, c); return c;
  }
  // タンバリン
  let tambCache = null;
  function tambourine() {
    if (tambCache) return tambCache;
    const c = tambCache = document.createElement("canvas"); c.width = 15; c.height = 15; const g = c.getContext("2d", { willReadFrequently: true });
    const p = (col, x, y, w, h) => { g.fillStyle = col; g.fillRect(x + 1, y + 1, w, h); };
    p("#e8437f", 4, 0, 5, 13); p("#e8437f", 2, 1, 9, 11); p("#e8437f", 1, 2, 11, 9); p("#e8437f", 0, 4, 13, 5);
    p("#fff1d8", 4, 2, 5, 9); p("#fff1d8", 3, 3, 7, 7); p("#fff1d8", 2, 4, 9, 5); p("#ffc94a", 5, 5, 3, 3);
    for (const [x, y] of [[5, 0], [5, 11], [0, 5], [11, 5]]) { p("#ffd86b", x, y, 2, 2); p("#fff", x, y, 1, 1); }
    outline(g, c); return c;
  }
  // チェキのカメラ
  let camCache = null;
  function camera() {
    if (camCache) return camCache;
    const c = camCache = document.createElement("canvas"); c.width = 19; c.height = 15; const g = c.getContext("2d", { willReadFrequently: true });
    const p = (col, x, y, w, h) => { g.fillStyle = col; g.fillRect(x + 1, y + 1, w, h); };
    p("#ffd3e4", 1, 2, 15, 11); p("#ffd3e4", 0, 4, 17, 8); p("#fff", 1, 2, 15, 2); p("#f28bb5", 0, 10, 17, 2);
    p("#fff6c9", 2, 0, 4, 3); p("#5b4660", 11, 0, 3, 3);
    p("#5b4660", 5, 4, 7, 7); p("#8fd0ff", 6, 5, 5, 5); p("#fff", 7, 6, 2, 2);
    outline(g, c); return c;
  }
  // エモートの小さな吹き出し（ドット絵）
  const ICONS = {
    heart: ["#e8437f", ".##.##.", "#######", "#######", ".#####.", "..###..", "...#..."],
    chat: ["#6d5a6a", ".......", "######.", ".......", "####...", ".......", "#####.."],
    tomato: ["#e0483e", "..#.#..", "...#...", ".#####.", "#######", "#######", ".#####."],
    pencil: ["#8a5fc4", ".....##", "....###", "...###.", "..###..", ".###...", ".##...."],
    note: ["#e8437f", "..#####", "..#...#", "..#...#", "..#...#", ".##..##", "###.###", ".#...#."],
    camera: ["#5b4660", ".###...", "#######", "#..#..#", "#.###.#", "#.###.#", "#..#..#", "#######"],
    coin: ["#d99a1f", "..###..", ".#...#.", "#..#..#", "#..#..#", "#..#..#", ".#...#.", "..###.."],
    steam: ["#8fa3b8", ".#..#..", "..#..#.", ".#..#..", ".......", "#######", ".#####.", "..###.."],
    pan: ["#4b4e57", ".......", ".####..", "#....#.", "#.##.##", "#.##.#.", ".####..", "......."],
    sparkle: ["#f0a81c", "..#....", "..#..#.", "#####..", "..#....", "..#.#..", "...###.", "....#.."],
  };
  const emoteCache = {};
  function emote(kind) {
    if (emoteCache[kind]) return emoteCache[kind];
    const c = document.createElement("canvas"); c.width = 15; c.height = 15; const g = c.getContext("2d", { willReadFrequently: true });
    g.fillStyle = "#ffffff"; g.fillRect(2, 1, 11, 10); g.fillRect(1, 2, 13, 8); g.fillRect(3, 11, 3, 1); g.fillRect(3, 12, 1, 1);
    outline(g, c);
    const [col, ...rows] = ICONS[kind]; g.fillStyle = col;
    rows.forEach((r, y) => [...r].forEach((v, x) => { if (v === "#") g.fillRect(x + 4, y + 3, 1, 1); }));
    return (emoteCache[kind] = c);
  }
  const cooks = [{ cook: true, hair: { style: "short", color: "#3d2f2c" } }, { cook: true, hair: { style: "bun", color: "#5a3a2e" } }].map(make);
  root.CafeSprites = { cooks, tray, ketchup, tambourine, camera, emote, guest, guestWalk, item, make, W: W + 2, H: H + 2, lookFor, master: { hair: { style: "short", color: "#5b3a2e" } } };
})(globalThis);
