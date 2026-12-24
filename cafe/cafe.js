"use strict";
// バーチャルなんば店（試作）：歩く → 話す → 掲示板からシフト一覧
const $ = (id) => document.getElementById(id);
const DEBUG = new URLSearchParams(location.search).has("debug");  // ?debug で当たり判定を表示
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
const cv = $("view"), g = cv.getContext("2d");
const CELL = 10, FOOT_W = 11, FOOT_H = 8, SPEED = 260, SCALE = 3.5;  // SCALE: ドット絵1ドット → 背景の何px
const GUIDE = matchMedia("(pointer: coarse)").matches
  ? "床をタップで移動。メイドや掲示板をタップすると、近くまで歩きます"
  : "WASD・矢印キー・クリックで移動。Space / Enter で話す・調べる";

let map, bg, db, light, cam = { x: 0, y: 0, s: 1, w: 0, h: 0 };
let grid, gw, gh;
const me = { x: 0, y: 0, dir: "up", walk: 0, path: [], goal: null, sprite: null };
let maids = [], near = null, talking = null, listOpen = false;
const keys = new Set();

// ---------- 今いるメイド ----------
const Q = new URLSearchParams(location.search);
const DEMO = Q.has("demo");  // ?demo で見本の3人
const AT = Q.get("at") ? new Date(Q.get("at")).getTime() - Date.now() : 0;  // ?at=2026-12-31T14:30 で時刻を変えて試す
const clock = () => Date.now() + (AT || 0);
const STORE = "なんば";
let data = { fetchedAt: null, days: [] }, shifts = [], rosterKey = "", closed = false, loadError = "";
const favs = () => { try { return new Set(JSON.parse(localStorage.getItem("favs")) ?? ["なんば|ゆくり"]); } catch { return new Set(); } };

function demoShifts() {
  const now = clock(), m = 60000;
  return [["みるく", -30, 240], ["ハル", -180, 120], ["るる", -240, 14]].map(([name, a, b]) => ({ name, date: CafeRoster.iso(now), start: now + a * m, end: now + b * m }));
}
function syncRoster() {
  $("slot").hidden = !CafeRoster.onDuty(shifts, clock()).length;
  $("slot").textContent = CafeDialogue.timeKey(clock()) === "ohisama" ? "☀️ お日様" : "🌙 お月様";
  if (talking) return;  // 会話中に相手が消えないよう、終わってから入れ替える
  const now = clock();
  if (DEMO && !CafeRoster.onDuty(shifts, now).length) shifts = demoShifts();
  const placed = CafeRoster.place(shifts, now, map.spots), count = CafeRoster.onDuty(shifts, now).length;
  const mine = favs();
  const key = JSON.stringify([placed.map((p) => [p.name, p.id, p.shift.start, p.shift.end, mine.has(`${STORE}|${p.name}`)]), count, data.fetchedAt, loadError, count ? 0 : CafeRoster.iso(now)]);
  if (key === rosterKey) return;
  rosterKey = key;
  const old = new Map(maids.map((m) => [m.name, m]));
  maids = placed.map((p) => ({
    ...p, kind: "maid", fav: mine.has(`${STORE}|${p.name}`), last: old.get(p.name)?.last ?? null,
    sprite: old.get(p.name)?.sprite ?? CafeSprites.make(CafeSprites.lookFor(CafeRoster.hash(p.name))),
  }));
  closed = !count; near = null; me.goal = null; me.path = [];
  $("staff").textContent = count ? `お給仕中 ${count}人` : "閉店中";
  buildGrid();
  if (!free(me.x, me.y)) [me.x, me.y] = nearestFree(me.x, me.y);
  renderNotice(now);
}
const dayName = (ms) => {
  const d = new Date(ms), diff = Math.round((new Date(CafeRoster.iso(ms) + "T00:00") - new Date(CafeRoster.iso(clock()) + "T00:00")) / 864e5);
  return diff === 0 ? "今日" : diff === 1 ? "明日" : `${d.getMonth() + 1}/${d.getDate()}(${"日月火水木金土"[d.getDay()]})`;
};
function renderNotice(now) {
  $("notice").hidden = !closed;
  if (!closed) return;
  const { reason, next } = CafeRoster.closedInfo(data, shifts, now);
  $("notice-title").textContent = loadError || {
    before: "まだ開店前です", after: "本日のお給仕は終了しました", gap: "いまお給仕中のメイドはいません",
    none: "今日のお給仕予定はありません", unknown: "今日のシフトがまだ取れていません",
  }[reason];
  $("notice-next").textContent = next ? `次のお給仕：${dayName(next.start)} ${CafeDialogue.hhmm(next.start)}〜` : reason === "unknown" ? "Macで更新すると表示されます" : "この先の予定はまだ公開されていません";
  $("notice-names").textContent = next ? next.names.join("・") : "";
}
async function loadShifts() {
  if (DEMO) return;
  try { data = window.NSV ? await window.NSV.load() : await getJSON("../api/shifts"); shifts = CafeRoster.shiftsOf(data, STORE); loadError = ""; }
  catch { if (!shifts.length) loadError = "シフトを読み込めませんでした"; }  // 前に読めていれば、その内容で続ける
}

// ---------- 当たり判定と経路 ----------
const inRect = (x, y, [rx, ry, w, h]) => x >= rx && x <= rx + w && y >= ry && y <= ry + h;
const pointFree = (x, y) => map.walk.some((r) => inRect(x, y, r)) && !map.solid.some((r) => inRect(x, y, r)) && !maids.some((a) => Math.abs(x - a.x) < 20 && Math.abs(y - a.y) < 10);
const free = (x, y) => [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, 0]].every(([a, b]) => pointFree(x + a * FOOT_W, y + b * FOOT_H));
function buildGrid() {
  gw = Math.ceil(map.size[0] / CELL); gh = Math.ceil(map.size[1] / CELL);
  grid = new Uint8Array(gw * gh);
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) grid[j * gw + i] = free(i * CELL, j * CELL) ? 1 : 0;
}
function nearestFree(x, y) {
  let best = Infinity, out = map.spawn;
  for (let k = 0; k < grid.length; k++) if (grid[k]) {
    const cx = (k % gw) * CELL, cy = ((k / gw) | 0) * CELL, d = Math.hypot(cx - x, cy - y);
    if (d < best) { best = d; out = [cx, cy]; }
  }
  return out;
}
function lineFree(a, b) {
  const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 5);
  for (let i = 0; i <= n; i++) if (!free(a[0] + ((b[0] - a[0]) * i) / (n || 1), a[1] + ((b[1] - a[1]) * i) / (n || 1))) return false;
  return true;
}
// 幅優先で行ける場所を調べ、目的地（行けないなら一番近い場所）までの道を返す
function findPath(tx, ty) {
  let s = -1, best = Infinity;
  const ci = Math.round(me.x / CELL), cj = Math.round(me.y / CELL);
  for (let j = cj - 2; j <= cj + 2; j++) for (let i = ci - 2; i <= ci + 2; i++) {
    const d = Math.hypot(i * CELL - me.x, j * CELL - me.y);
    if (grid[j * gw + i] && d < best) { best = d; s = j * gw + i; }
  }
  if (s < 0) return [];
  const prev = new Int32Array(gw * gh).fill(-1), q = [s];
  prev[s] = s; let goal = s; best = Infinity;
  for (let k = 0; k < q.length; k++) {
    const c = q[k], i = c % gw, j = (c / gw) | 0, d = Math.hypot(i * CELL - tx, j * CELL - ty);
    if (d < best) { best = d; goal = c; }
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const n = (j + b) * gw + i + a;
      if (i + a < 0 || i + a >= gw || j + b < 0 || j + b >= gh || !grid[n] || prev[n] >= 0) continue;
      if (a && b && (!grid[j * gw + i + a] || !grid[(j + b) * gw + i])) continue;
      prev[n] = c; q.push(n);
    }
  }
  const raw = [];
  for (let c = goal; c !== s; c = prev[c]) raw.unshift([(c % gw) * CELL, ((c / gw) | 0) * CELL]);
  // まっすぐ行ける所はつなげて、カクカクしないようにする
  const out = []; let from = [me.x, me.y], k = 0;
  while (k < raw.length) {
    let far = k;
    for (let n = raw.length - 1; n > k; n--) if (lineFree(from, raw[n])) { far = n; break; }
    out.push(raw[far]); from = raw[far]; k = far + 1;
  }
  return out;
}

// ---------- 話す・調べる ----------
const targets = () => [...maids, { kind: "board", x: map.board.x, y: map.board.y, stand: map.board.stand, reach: 85 }];
function findNear() {
  let hit = null, best = Infinity;
  for (const t of targets()) {
    const d = Math.hypot(t.x - me.x, t.y - me.y);
    if (d <= t.reach && d < best) { best = d; hit = t; }
  }
  return hit;
}
function interact(t) {
  if (!t) return;
  me.path = []; me.goal = null; keys.clear();
  const dx = t.x - me.x, dy = t.y - me.y;
  me.dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : dy > 0 ? "down" : "up";
  t.kind === "board" ? openList() : say(t);
}
let typing = 0;
function say(m) {
  const now = clock();
  if (m.shift.end <= now) { closeTalk(); return; }
  const line = CafeDialogue.pick(db, { name: m.name, spot: m.spot, shift: m.shift, now, staff: CafeRoster.onDuty(shifts, now).length }, m.last);
  m.last = line.raw;
  talking = m;
  $("talk-name").textContent = m.name;
  $("talk-info").textContent = `${db.spots[m.spot].label}・${CafeDialogue.hhmm(m.shift.start)}〜${CafeDialogue.hhmm(m.shift.end)}`;
  const el = $("talk-text"), chars = [...line.text];
  el.setAttribute("aria-label", line.text);
  $("talk").hidden = false; $("open-list").hidden = true; $("help").classList.add("off");
  $("talk-next").focus({ preventScroll: true });
  clearInterval(typing);
  if (reduceMotion.matches) { el.textContent = line.text; return; }
  let i = 0; el.textContent = "";
  typing = setInterval(() => { el.textContent = chars.slice(0, ++i).join(""); if (i >= chars.length) clearInterval(typing); }, 28);
}
function closeTalk() {
  clearInterval(typing); talking = null;
  $("talk").hidden = true; $("open-list").hidden = false; cv.focus({ preventScroll: true });
  syncRoster();
}
function openList() {
  if (talking) closeTalk();
  listOpen = true; keys.clear(); me.path = []; me.goal = null;
  const f = $("list-frame");
  if (!f.src) {
    f.addEventListener("load", () => f.contentWindow.addEventListener("keydown", (e) => { if (e.key === "Escape") closeList(); }));
    f.src = "../?list";
  }
  $("list").hidden = false; $("list-close").focus();
}
function closeList() {
  listOpen = false; $("list").hidden = true; cv.focus({ preventScroll: true });
  loadShifts().then(syncRoster);  // 一覧で更新や♡登録をしたかもしれないので読み直す
}

// ---------- 操作 ----------
const MOVE = { ArrowUp: "up", KeyW: "up", ArrowDown: "down", KeyS: "down", ArrowLeft: "left", KeyA: "left", ArrowRight: "right", KeyD: "right" };
addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || !map || e.target.tagName === "INPUT") return;
  if (e.key === "Escape") return listOpen ? closeList() : talking && closeTalk();
  if (listOpen || talking) return;  // ウィンドウ中の Enter / Space は、フォーカス中のボタンが受け取る
  if (MOVE[e.code]) { keys.add(MOVE[e.code]); me.path = []; me.goal = null; $("help").classList.add("off"); e.preventDefault(); }
  else if ((e.code === "Space" || e.key === "Enter") && e.target.tagName !== "BUTTON") { if (!e.repeat) interact(near); e.preventDefault(); }
});
addEventListener("keyup", (e) => { if (MOVE[e.code]) keys.delete(MOVE[e.code]); });
addEventListener("blur", () => keys.clear());
cv.addEventListener("pointerup", (e) => {
  if (!map || listOpen) return;
  if (talking) return closeTalk();
  const x = e.clientX / cam.s + cam.x, y = e.clientY / cam.s + cam.y;
  const hit = targets().find((t) => Math.abs(x - t.x) < 45 && y > t.y - 135 && y < t.y + 15);
  $("help").classList.add("off");
  if (hit) {
    if (findNear() === hit) return interact(hit);
    me.path = findPath(...hit.stand); me.goal = hit;
  } else { me.path = findPath(x, y); me.goal = null; }
});
$("talk-next").onclick = () => talking && say(talking);
$("talk-close").onclick = closeTalk;
$("open-list").onclick = openList;
$("list-close").onclick = closeList;

// ---------- 更新 ----------
function step(dt) {
  if (talking || listOpen) { me.walk = 0; return; }
  let dx = (keys.has("right") ? 1 : 0) - (keys.has("left") ? 1 : 0), dy = (keys.has("down") ? 1 : 0) - (keys.has("up") ? 1 : 0);
  let dist = SPEED * dt;
  const ox = me.x, oy = me.y;
  if (dx || dy) {
    const n = Math.hypot(dx, dy); dx /= n; dy /= n;
    if (free(me.x + dx * dist, me.y)) me.x += dx * dist;
    if (free(me.x, me.y + dy * dist)) me.y += dy * dist;
  } else while (me.path.length && dist > 0) {
    const [tx, ty] = me.path[0], d = Math.hypot(tx - me.x, ty - me.y);
    dx = tx - ox; dy = ty - oy;
    if (d <= dist) { me.x = tx; me.y = ty; dist -= d; me.path.shift(); }
    else { me.x += ((tx - me.x) / d) * dist; me.y += ((ty - me.y) / d) * dist; dist = 0; }
  }
  if (dx || dy) me.dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : dy > 0 ? "down" : "up";
  me.walk = me.x !== ox || me.y !== oy ? me.walk + dt : 0;
  near = findNear();
  if (me.goal && !me.path.length) { const t = me.goal; me.goal = null; if (Math.hypot(t.x - me.x, t.y - me.y) <= t.reach + 20) interact(t); }
}

// ---------- 描画 ----------
function resize() {
  const dpr = Math.min(devicePixelRatio || 1, 2);
  cam.w = innerWidth; cam.h = innerHeight;
  cv.width = Math.round(cam.w * dpr); cv.height = Math.round(cam.h * dpr);
  cam.s = Math.max(0.62, Math.min(1.1, cam.w / 1300)); cam.dpr = dpr;
}
function label(text, x, y, { size = 13, bg: back = "rgb(255 255 255 / .94)", ink = "#4a3543" } = {}) {
  const fs = size / cam.s;  // 縮小表示でも文字の大きさは変えない
  g.font = `700 ${fs}px "Hiragino Maru Gothic ProN","Hiragino Sans",sans-serif`; g.textAlign = "center"; g.textBaseline = "middle";
  const w = g.measureText(text).width + fs * 1.1, h = fs * 1.6;
  g.fillStyle = back; g.beginPath(); g.roundRect(x - w / 2, y - h, w, h, fs * 0.5); g.fill();
  g.fillStyle = ink; g.fillText(text, x, y - h / 2 + fs * 0.05);
}
function drawChar(a, dir, stepNo, bob) {
  const w = CafeSprites.W * SCALE, h = CafeSprites.H * SCALE;
  g.fillStyle = "rgb(60 40 60 / .22)"; g.beginPath(); g.ellipse(a.x, a.y - 1, 24, 8, 0, 0, 7); g.fill();
  g.imageSmoothingEnabled = false;
  g.drawImage(a.sprite(dir, stepNo), a.x - w / 2, a.y - h + 5 + bob, w, h);
  g.imageSmoothingEnabled = true;
}
function drawBoard() {
  const { x, y } = map.board;
  g.fillStyle = "#8a5a3b"; g.fillRect(x - 36, y - 24, 6, 24); g.fillRect(x + 30, y - 24, 6, 24);
  g.fillRect(x - 44, y - 78, 88, 58); g.fillStyle = "#fff8ec"; g.fillRect(x - 39, y - 73, 78, 48);
  g.fillStyle = "#ff79ae"; g.fillRect(x - 39, y - 73, 78, 11);
  for (let i = 0; i < 3; i++) { g.fillStyle = "#d9c7d0"; g.fillRect(x - 34, y - 56 + i * 10, 14, 5); g.fillStyle = i % 2 ? "#8b74f0" : "#ff9a5c"; g.fillRect(x - 16 + i * 6, y - 56 + i * 10, 34, 5); }
}
const copyBg = ([x, y, w, h]) => g.drawImage(bg, x, y, w, h, x, y, w, h);
function draw(t) {
  const vw = cam.w / cam.s, vh = cam.h / cam.s, [W, H] = map.size;
  cam.x = vw >= W ? (W - vw) / 2 : Math.max(0, Math.min(W - vw, me.x - vw / 2));
  // 会話中は、下のウィンドウに隠れないように少し上へ寄せる
  const fy = me.y - 50 + (talking ? vh * 0.2 : 0);
  cam.y = vh >= H ? (H - vh) / 2 : Math.max(0, Math.min(H - vh + (talking ? vh * 0.3 : 0), fy - vh / 2));
  const k = cam.s * cam.dpr;
  g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = "#14131d"; g.fillRect(0, 0, cv.width, cv.height);
  g.setTransform(k, 0, 0, k, -Math.round(cam.x * k), -Math.round(cam.y * k));
  g.drawImage(bg, 0, 0);

  // 足元の位置が奥のものから順に描く。家具は背景から切り抜いて重ねる
  const breathe = reduceMotion.matches ? 0 : Math.round(Math.sin(t / 500)) * 1;
  const items = [
    { y: me.y, f: () => drawChar(me, me.dir, me.walk ? 1 + (Math.floor(me.walk * 8) % 2) : 0, 0) },
    ...maids.map((m, i) => ({ y: m.y, f: () => drawChar(m, talking === m || near === m ? face(m) : "down", 0, i % 2 ? breathe : -breathe) })),
    { y: map.board.y, f: drawBoard },
    ...map.front.map((r) => ({ y: r[4] ?? r[1] + r[3], f: () => copyBg(r) })),
  ].sort((a, b) => a.y - b.y);
  for (const it of items) it.f();
  // 吊り下げ照明は一番手前。ご主人様が下にいるときは透かす
  for (const r of map.ceiling) {
    const under = me.x + 40 > r[0] && me.x - 40 < r[0] + r[2] && me.y > r[1] && me.y - 105 < r[1] + r[3];
    g.globalAlpha = under ? 0.45 : 1; copyBg(r); g.globalAlpha = 1;
  }
  CafeLight.paint(g, light, map.size, CafeLight.nightness(clock()), t, { closed, still: reduceMotion.matches });
  for (const m of maids) label(m.fav ? `♥ ${m.name}` : m.name, m.x, m.y - 108, m.fav ? { bg: "#ffe1ee", ink: "#b81f60" } : {});
  label("シフト掲示板", map.board.x, map.board.y - 82);
  if (!near) label("ご主人様", me.x, me.y - 108, { size: 11, bg: "rgb(20 19 29 / .8)", ink: "#fff" });
  if (near && !talking && !listOpen) label(near.kind === "board" ? "▼ 調べる" : "▼ 話す", near.x, near.y - (near.kind === "board" ? 82 : 108) - 24 / cam.s, { bg: "#d42f77", ink: "#fff" });
  if (me.path.length) { const [x, y] = me.path[me.path.length - 1]; g.strokeStyle = "#f04a8e"; g.lineWidth = 3; g.beginPath(); g.ellipse(x, y, 16, 7, 0, 0, 7); g.stroke(); }
  if (DEBUG) {
    g.fillStyle = "rgb(0 160 255 / .22)"; for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) if (grid[j * gw + i]) g.fillRect(i * CELL - 4, j * CELL - 4, 8, 8);
    g.lineWidth = 2; g.strokeStyle = "red"; for (const r of map.solid) g.strokeRect(...r);
    g.strokeStyle = "#00a040"; for (const r of [...map.front, ...map.ceiling]) g.strokeRect(...r.slice(0, 4));
  }
}
function face(m) {
  const dx = me.x - m.x, dy = me.y - m.y;
  return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : dy > 0 ? "down" : "up";
}

let prev = 0;
function loop(t) {
  const dt = Math.min(0.05, (t - prev) / 1000 || 0); prev = t;
  if (!listOpen) { step(dt); draw(t); }
  requestAnimationFrame(loop);
}

// 仮背景に描き込まれている見本のキャラや文字を、近くの床や壁のコピーで隠す（正式な背景では patch を空にする）
function cleanBackground(img) {
  const c = document.createElement("canvas"); c.width = map.size[0]; c.height = map.size[1];
  const b = c.getContext("2d"); b.drawImage(img, 0, 0);
  for (const p of map.patch) {
    if (p.sample) { const [r, gg, bb] = b.getImageData(...p.sample, 1, 1).data; b.fillStyle = `rgb(${r},${gg},${bb})`; b.fillRect(...p.to); }
    else if (p.fill) { b.fillStyle = p.fill; b.fillRect(...p.to); }
    else b.drawImage(img, p.from[0], p.from[1], p.to[2], p.to[3], ...p.to);
  }
  return c;
}
async function getJSON(u) {
  const r = await fetch(u, { cache: "no-cache" });
  if (r.status === 401) { location.assign("../login"); throw new Error("ログインが必要です"); }
  if (!r.ok) throw new Error(`${u} を読み込めませんでした`);
  return r.json();
}
(async () => {
  try {
    const img = new Image();
    await loadShifts();  // 公開版はここでパスワードを確認する
    if (window.NSV) {
      if (DEMO) data = await window.NSV.load();
      const a = await window.NSV.assets();
      map = a.map; db = a.dialogues; img.src = `data:image/jpeg;base64,${a.bg}`; await img.decode();
    } else {
      img.src = "bg.jpg";
      [map, db] = await Promise.all([getJSON("map.json"), getJSON("maid_dialogues.json"), img.decode()]);
    }
    bg = cleanBackground(img); light = CafeLight.build(map, bg);
    [me.x, me.y] = map.spawn; me.sprite = CafeSprites.make(CafeSprites.master);
    buildGrid(); syncRoster(); resize();
    setInterval(syncRoster, 1000);
    const reload = () => { if (!document.hidden) loadShifts().then(syncRoster); };
    setInterval(reload, 10 * 60000); document.addEventListener("visibilitychange", reload);
    if (DEMO || AT) $("tag").textContent = DEMO ? "試作・見本の3人" : "試作・時刻テスト";
    addEventListener("resize", resize);
    $("help").textContent = GUIDE; $("loading").hidden = true;
    cv.focus({ preventScroll: true });
    if (DEBUG) window.cafe = { me, get maids() { return maids; }, map, cam, free, findPath, get near() { return near; }, get grid() { return grid; }, gw: () => gw };
    requestAnimationFrame(loop);
  } catch (err) { $("loading").textContent = `店内を開けませんでした（${err.message}）`; }
})();
