"use strict";
// 仮キャラ（コードで描いたドット絵）。正式な素材ができたら差し替える
(function (root) {
  const W = 20, H = 28;
  function sheet(style, dir, step) {
    const c = document.createElement("canvas"); c.width = W + 2; c.height = H + 2;
    const g = c.getContext("2d");
    const flip = dir === "left";
    if (flip) { g.translate(c.width, 0); g.scale(-1, 1); }
    const p = (col, x, y, w, h) => { g.fillStyle = col; g.fillRect(x + 1, y + 1, w, h); };
    const side = dir === "left" || dir === "right", up = dir === "up";
    const { hair, hair2, skin = "#ffe0cc", maid } = style;
    const l = step === 1 ? 1 : 0, r = step === 2 ? 1 : 0;  // 足の上げ下げ
    // 足
    const sock = maid ? "#ffffff" : "#33415e", shoe = maid ? "#3a2b3f" : "#e9edf5";
    if (side) { p(sock, 8 - l, 23, 2, 3); p(sock, 11 + r, 23, 2, 3); p(shoe, 8 - l, 26, 3, 2); p(shoe, 11 + r, 26, 3, 2); }
    else { p(sock, 7, 23, 2, 3 - l); p(sock, 11, 23, 2, 3 - r); p(shoe, 6, 26 - l, 3, 2); p(shoe, 11, 26 - r, 3, 2); }
    if (maid) {
      if (style.cut === "twin") { p(hair, 2, 9, 3, 8); p(hair, 15, 9, 3, 8); p(hair2, 2, 15, 2, 3); p(hair2, 16, 15, 2, 3); }
      if (style.cut === "long") { p(hair, 3, 9, 14, 9); p(hair2, 3, 17, 14, 1); }
      p("#3b3153", 6, 14, 8, 5); p("#3b3153", 5, 18, 10, 3); p("#3b3153", 4, 20, 12, 3); p("#fff", 4, 23, 12, 1);
      if (!up) { p("#fff", side ? 9 : 7, 16, 6, 6); p("#f3dfe9", side ? 9 : 7, 21, 6, 1); p("#ff5f97", 9, 14, 2, 2); }
      else { p("#fff", 7, 17, 6, 2); p("#fff", 9, 19, 2, 3); }
      p("#fff", 4, 14, 2, 2); p("#fff", 14, 14, 2, 2); p(skin, 4, 16, 2, 3); p(skin, 14, 16, 2, 3);
    } else {
      p("#2f3c57", 5, 14, 10, 8); if (!up) p("#f4f6fb", side ? 11 : 8, 14, side ? 3 : 4, 7);
      p("#26314a", 4, 15, 2, 5); p("#26314a", 14, 15, 2, 5); p(skin, 4, 20, 2, 1); p(skin, 14, 20, 2, 1);
      p("#33415e", 6, 21, 8, 3);
    }
    // 頭
    p(hair, 4, 4, 12, 8); p(hair, 5, 2, 10, 2); p(hair, 6, 1, 8, 1); p(hair, 5, 12, 10, 1);
    if (!up) {
      if (side) { p(skin, 8, 6, 8, 7); p(hair, 8, 5, 7, 2); p("#3a2430", 13, 8, 1, 3); p("#ffb3bd", 11, 11, 2, 1); }
      else { p(skin, 5, 6, 10, 7); p(hair, 5, 5, 10, 2); p(hair, 5, 7, 2, 1); p(hair, 10, 7, 2, 1); p("#3a2430", 7, 8, 1, 3); p("#3a2430", 12, 8, 1, 3); p("#ffb3bd", 6, 11, 1, 1); p("#ffb3bd", 13, 11, 1, 1); p("#d9707f", 9, 11, 2, 1); }
    }
    if (maid && up && style.cut === "long") { p(hair, 3, 9, 14, 9); p(hair2, 3, 17, 14, 1); }
    if (maid && style.cut === "bob") { p(hair, 3, 7, 2, 6); p(hair, 15, 7, 2, 6); }
    p(hair2, 6, 3, 5, 1);
    if (maid) { p("#fff", 5, 1, 10, 2); p("#fff", 5, 0, 2, 1); p("#fff", 9, 0, 2, 1); p("#fff", 13, 0, 2, 1); p("#ffd2e4", 5, 2, 10, 1); }
    // 1ドットのふちどり
    const src = g.getImageData(0, 0, c.width, c.height), out = g.createImageData(c.width, c.height), w = c.width;
    out.data.set(src.data);
    for (let y = 0; y < c.height; y++) for (let x = 0; x < w; x++) {
      if (src.data[(y * w + x) * 4 + 3]) continue;
      const near = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => x + a >= 0 && x + a < w && y + b >= 0 && y + b < c.height && src.data[((y + b) * w + x + a) * 4 + 3]);
      if (near) out.data.set([58, 38, 56, 255], (y * w + x) * 4);
    }
    g.putImageData(out, 0, 0);
    return c;
  }
  function make(style) {
    const cache = {};
    return (dir, step) => (cache[dir + step] ??= sheet(style, dir, step));
  }
  root.CafeSprites = {
    make, W: W + 2, H: H + 2,
    master: { hair: "#5b3a2e", hair2: "#7d5544" },
    // 名前から決まる見た目（本人に似せたものではない）
    lookFor(h) {
      const [hair, hair2] = [["#c76a94", "#e596b7"], ["#3b3552", "#5d5580"], ["#8f5636", "#b97a52"], ["#e0b45c", "#f3d58f"], ["#7a6bc4", "#a295e2"], ["#4b2f2a", "#73493f"]][h % 6];
      return { maid: true, hair, hair2, cut: ["twin", "bob", "long"][Math.floor(h / 6) % 3] };
    },
  };
})(globalThis);
