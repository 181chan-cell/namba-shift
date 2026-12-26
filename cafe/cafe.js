"use strict";
// バーチャルなんば店（試作）：歩く → 話す → 掲示板からシフト一覧
const $ = (id) => document.getElementById(id);
const DEBUG = new URLSearchParams(location.search).has("debug");  // ?debug で当たり判定を表示
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
const cv = $("view"), g = cv.getContext("2d");
const CELL = 10, FOOT_W = 11, FOOT_H = 8, SPEED = 260, SCALE = 2;  // SCALE: ドット絵1ドット → 背景の何px
const MAID_RX = 30.6, MAID_RY = 18;  // 足元の当たり判定（ご主人様の足の大きさ込みの楕円）。縦横比は roster.js の RX:RY と同じにする
const coarse = matchMedia("(pointer: coarse)");
const GUIDE = () => document.body.classList.contains("touch")
  ? "床やメイドのタップでも歩けます。2本指で拡大・縮小。お客さん・会計・チェキ・ライブは演出です"
  : "WASD・矢印キー・クリックで移動。Space / Enter で話す・調べる。ホイールで拡大・縮小。お客さん・会計・チェキ・ライブは演出です";

let map, store, db, light, cam = { x: 0, y: 0, s: 1, to: 1, w: 0, h: 0, ox: 0, oy: 0, mode: "auto" };  // to: 目標の倍率, ox/oy: 見回し中のずれ
let grid, gw, gh, casts = {};
const me = { x: 0, y: 0, dir: "up", walk: 0, path: [], goal: null, sprite: null };
let maids = [], staff = null, guests = null, emotes = null, welcome = null, cooks = null, holdT = 0, near = null, talking = null, listOpen = false;
const keys = new Set();

// ---------- 今いるメイド ----------
const Q = new URLSearchParams(location.search);
const DEMO = Q.has("demo");  // ?demo で見本の3人
const AT = Q.get("at") ? new Date(Q.get("at")).getTime() - Date.now() : 0;  // ?at=2026-12-31T14:30 で時刻を変えて試す
const clock = () => Date.now() + (AT || 0);
const STORE = "なんば";
let data = { fetchedAt: null, days: [] }, shifts = [], rosterKey = "", tick = 0, how = "first", closed = false, loadError = "";
const favs = () => { try { return new Set(JSON.parse(localStorage.getItem("favs")) ?? ["なんば|ゆくり"]); } catch { return new Set(); } };

function demoShifts() {
  const now = clock(), m = 60000;
  return [["みるく", -30, 240], ["ハル", -180, 120], ["るる", -240, 14]].map(([name, a, b]) => ({ name, date: CafeRoster.iso(now), start: now + a * m, end: now + b * m }));
}
function syncRoster() {
  $("slot").hidden = !CafeRoster.onDuty(shifts, clock()).length;
  $("slot").textContent = CafeDialogue.timeKey(clock()) === "ohisama" ? "☀️ お日様" : "🌙 お月様";
  // しばらく画面を見ていなかった間の出退勤は、歩かせずに入れ替える
  if (!how && (document.hidden || listOpen || Math.abs(clock() - tick) > 90000)) how = "quick";
  // 開いている間に、お日様とお月様が切り替わったら、もう一度お出迎え
  const slot = CafeDialogue.timeKey(clock());
  if (slotNow && slot !== slotNow && !how) { hailT = 3; hailWait = 60; }
  slotNow = slot;
  tick = clock();
  if (talking) return;  // 会話中に相手が消えないよう、終わってから入れ替える
  const now = clock();
  if (DEMO && !CafeRoster.onDuty(shifts, now).length) shifts = demoShifts();
  const placed = CafeRoster.place(shifts, now, map.spots), count = CafeRoster.onDuty(shifts, now).length;
  const mine = favs();
  const key = JSON.stringify([placed.map((p) => [p.name, p.id, p.shift.start, p.shift.end, mine.has(`${STORE}|${p.name}`)]), count, data.fetchedAt, loadError, count ? 0 : CafeRoster.iso(now)]);
  if (key === rosterKey) { how = loadError ? "quick" : ""; return; }
  rosterKey = key;
  staff.sync(placed, me, how); how = loadError ? "quick" : "";
  maids = staff.list;
  for (const m of maids) {
    m.kind = "maid"; m.fav = mine.has(`${STORE}|${m.name}`); m.last ??= null;
    m.sprite ??= CafeSprites.make(CafeSprites.lookFor(CafeRoster.hash(m.name), casts[`${STORE}|${m.name}`]));
  }
  closed = !count; near = null;
  if (me.goal?.gone || me.goal?.leaving) { me.goal = null; me.path = []; }
  $("staff").textContent = count ? `お給仕中 ${count}人` : "閉店中";
  if (!free(me.x, me.y)) [me.x, me.y] = nearestFree(me.x, me.y);
  renderNotice(now);
}
// ---------- お出迎え ----------
let hailWait = 0;  // 出退勤の入れ替わりがすむまで、最長で何秒待つか
let hailT = null, slotNow = "", awayFromDoor = false;  // hailT: あと何秒でお出迎えを始めるか
function hello(dt) {
  hailWait -= dt;
  if (hailT !== null && (hailT -= dt) <= 0) {
    if (hailWait > 0 && maids.some((m) => !m.gone && (m.wait || m.leaving || m.coming !== undefined))) hailT = 1;
    else { hailT = null; welcome.player(me, (m) => m === talking, true); }
  }
  // 入り口のマットを踏み直したら、もう一度（60秒以上あける）
  const d = Math.hypot(me.x - map.door.x, me.y - map.door.y);
  if (d > 160) awayFromDoor = true;
  else if (d < 60 && awayFromDoor && welcome.player(me, (m) => m === talking)) awayFromDoor = false;
  welcome.update(dt, (m) => m === talking);
}
const seenOnScreen = (p) => { const x = (p.x - cam.x) * cam.s, y = (p.y - cam.y) * cam.s; return x > -80 && x < cam.w + 80 && y > -20 && y < cam.h + 120; };
function syncGuests() {
  const now = clock(), n = CafeRoster.onDuty(shifts, now).length;
  guests.sync(now, CafeGuests.want(now, n, CafeRoster.hash(CafeRoster.iso(now) + new Date(now).getHours())), staff, (seat) => staff.list.some((m) => !m.gone && m.job?.seat === seat));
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
const pointFree = (x, y) => map.walk.some((r) => inRect(x, y, r)) && !map.solid.some((r) => inRect(x, y, r));
const personAt = (x, y) => {  // 歩いているお客さんも含む
  for (const l of [maids, staff.visitors]) for (const o of l) { if (o.alpha <= 0.5 || o.wait) continue; const a = staff.body(o); if (((x - a.x) / MAID_RX) ** 2 + ((y - a.y) / MAID_RY) ** 2 < 1) return { x: a.x, y: a.y, rx: MAID_RX, ry: MAID_RY }; }
};
const still = (x, y) => [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, 0], [0, -1], [0, 1], [-1, 0], [1, 0]].every(([a, b]) => pointFree(x + a * FOOT_W, y + b * FOOT_H));  // 家具だけの判定
const free = (x, y) => (me.ghost || !personAt(x, y)) && still(x, y);
const wallOf = (x, y) => (me.ghost ? null : personAt(x, y));  // すり抜け中は、人には当たらない
function buildGrid() {
  gw = Math.ceil(map.size[0] / CELL); gh = Math.ceil(map.size[1] / CELL);
  grid = new Uint8Array(gw * gh);
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) grid[j * gw + i] = still(i * CELL, j * CELL) ? 1 : 0;
}
function nearestFree(x, y) {
  let best = Infinity, out = map.spawn;
  for (let k = 0; k < grid.length; k++) if (grid[k]) {
    const cx = (k % gw) * CELL, cy = ((k / gw) | 0) * CELL, d = Math.hypot(cx - x, cy - y);
    if (d < best && !personAt(cx, cy)) { best = d; out = [cx, cy]; }
  }
  return out;
}
// 幅優先で行ける場所を調べ、目的地（行けないなら一番近い場所）までの道を返す
// thru: 人をすり抜けてよいとして調べる
function findPath(tx, ty, thru = false) {
  const maidAt = thru ? () => null : personAt, free = (x, y) => !maidAt(x, y) && still(x, y);
  const lineFree = (a, b) => {
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 5);
    for (let i = 0; i <= n; i++) if (!free(a[0] + ((b[0] - a[0]) * i) / (n || 1), a[1] + ((b[1] - a[1]) * i) / (n || 1))) return false;
    return true;
  };
  let s = -1, best = Infinity;
  const ci = Math.round(me.x / CELL), cj = Math.round(me.y / CELL);
  for (let j = cj - 2; j <= cj + 2; j++) for (let i = ci - 2; i <= ci + 2; i++) {
    const d = Math.hypot(i * CELL - me.x, j * CELL - me.y);
    if (grid[j * gw + i] && !maidAt(i * CELL, j * CELL) && d < best) { best = d; s = j * gw + i; }
  }
  if (s < 0) return thru ? [] : findPath(tx, ty, true);
  const prev = new Int32Array(gw * gh).fill(-1), q = [s];
  prev[s] = s; let goal = s; best = Infinity;
  for (let k = 0; k < q.length; k++) {
    const c = q[k], i = c % gw, j = (c / gw) | 0, d = Math.hypot(i * CELL - tx, j * CELL - ty);
    if (d < best) { best = d; goal = c; }
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const n = (j + b) * gw + i + a;
      if (i + a < 0 || i + a >= gw || j + b < 0 || j + b >= gh || !grid[n] || prev[n] >= 0 || maidAt((i + a) * CELL, (j + b) * CELL)) continue;
      if (a && b && (!grid[j * gw + i + a] || !grid[(j + b) * gw + i])) continue;
      prev[n] = c; q.push(n);
    }
  }
  // 人にふさがれて、行けるはずの場所に届かないときは、すり抜ける道にする
  if (!thru && best > 45) { const way = findPath(tx, ty, true), end = way.at(-1); if (end && Math.hypot(end[0] - tx, end[1] - ty) < best - 30) return way; }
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
const canTalk = (m) => !m.gone && !m.jump && !m.wait && !m.leaving && !(inTill(m) && m.till.phase !== "in");
const inTill = (m) => !!m.till && m.till.phase !== "go";
const reachOf = (t) => (onStage(t) ? 150 : inTill(t) ? 130 : t.reach);  // ステージの上やレジの中の人には、手前から話しかけられる
const onStage = (m) => !!m.show && m.show.phase !== "go";
const standOf = (t) => (t.kind === "board" ? t.stand : inTill(t) ? map.register.stand : [t.x, t.y]);
const targets = () => [...maids.filter(canTalk), { kind: "board", x: map.board.x, y: map.board.y, stand: map.board.stand, reach: 85 }];
function findNear() {
  let hit = null, best = Infinity;
  for (const t of targets()) {
    const d = Math.hypot(t.x - me.x, t.y - me.y);
    if (d <= reachOf(t) && d < best) { best = d; hit = t; }
  }
  return hit;
}
function interact(t) {
  if (!t) return;
  if (t.kind === "maid" && !canTalk(t)) return;
  me.path = []; me.goal = null; stopInput(); stopLook();
  const dx = t.x - me.x, dy = t.y - me.y;
  me.dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : dy > 0 ? "down" : "up";
  t.kind === "board" ? openList() : say(t);
}
let typing = 0;
function say(m) {
  const now = clock();
  if (m.shift.end <= now) { closeTalk(); return; }
  const act = staff.actOf(m);  // 今している行動に合わせたセリフと見出しにする
  const line = CafeDialogue.pick(db, { name: m.name, spot: act, busy: !!(m.act || m.carry), shift: m.shift, now, staff: CafeRoster.onDuty(shifts, now).length }, m.last);
  m.last = line.raw;
  talking = m;
  $("talk-name").textContent = m.name;
  $("talk-info").textContent = `${db.spots[act].label}・${CafeDialogue.hhmm(m.shift.start)}〜${CafeDialogue.hhmm(m.shift.end)}`;
  const el = $("talk-text"), chars = [...line.text];
  el.setAttribute("aria-label", line.text);
  $("talk").hidden = false; document.body.classList.add("talking"); $("help").classList.add("off");
  $("talk-next").focus({ preventScroll: true });
  clearInterval(typing);
  if (reduceMotion.matches) { el.textContent = line.text; return; }
  let i = 0; el.textContent = "";
  typing = setInterval(() => { el.textContent = chars.slice(0, ++i).join(""); if (i >= chars.length) clearInterval(typing); }, 28);
}
function closeTalk() {
  clearInterval(typing); talking = null;
  $("talk").hidden = true; document.body.classList.remove("talking"); cv.focus({ preventScroll: true });
  syncRoster();
}
function openList() {
  if (talking) closeTalk();
  listOpen = true; stopInput(); me.path = []; me.goal = null;
  const f = $("list-frame");
  if (!f.src) {
    f.addEventListener("load", () => f.contentWindow.addEventListener("keydown", (e) => { if (e.key === "Escape") closeList(); }));
    f.src = "../?list";
  }
  $("list").hidden = false; $("list-close").focus();
}
function closeList() {
  listOpen = false; $("list").hidden = true; cv.focus({ preventScroll: true });
  applyTouch(document.body.classList.contains("touch") || coarse.matches);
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
addEventListener("blur", () => stopInput());
document.addEventListener("visibilitychange", () => { if (document.hidden) stopInput(); });

// 指・マウス。1本目が左下ならスティック、2本になったらピンチ、動かさず離したらタップ
const pts = new Map();
let stick = null, pinch = null;  // stick: { id, bx, by, x, y, on }
const stickMode = () => { try { return localStorage.getItem("stick") || "auto"; } catch { return "auto"; } };
const stickOn = (e) => stickMode() === "show" || (stickMode() === "auto" && e.pointerType !== "mouse");
const inStickZone = (x, y) => x > 24 && x < cam.w / 2 && y > cam.h * 0.4;
function applyTouch(on = coarse.matches) {
  document.body.classList.toggle("touch", stickMode() === "show" || (stickMode() === "auto" && on));
  $("help").textContent = GUIDE();
}
function drawStick() {
  const el = $("stick");
  el.className = stick ? (stick.on ? "on" : "ready") : "";
  if (!stick) return;
  const dx = stick.x - stick.bx, dy = stick.y - stick.by, k = Math.min(1, CafeControls.R / (Math.hypot(dx, dy) || 1));
  el.style.transform = `translate(${stick.bx}px, ${stick.by}px)`;
  $("knob").style.transform = `translate(${dx * k}px, ${dy * k}px)`;
}
function endStick() { stick = null; drawStick(); }
function stopInput() { keys.clear(); endStick(); pinch = null; for (const p of pts.values()) p.role = "dead"; }
function startPinch() {
  const [a, b] = [...pts.values()];
  endStick(); me.path = []; me.goal = null; a.role = b.role = "pinch";
  pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
}
cv.addEventListener("pointerdown", (e) => {
  if (!map || listOpen || (e.pointerType === "mouse" && e.button)) return;
  if (e.pointerType === "touch") applyTouch(true);
  try { cv.setPointerCapture(e.pointerId); } catch {}
  const p = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, role: "tap" };
  if (pts.size && [...pts.values()].some((q) => q.role === "dead")) p.role = "dead";  // ピンチの残り指があるうちは無視
  pts.set(e.pointerId, p);
  if (talking || p.role === "dead") return;
  if (pts.size === 2) return startPinch();
  if (pts.size > 2) { p.role = "dead"; return; }
  if (stickOn(e) && inStickZone(p.x, p.y)) { p.role = "stick"; stick = { id: e.pointerId, bx: p.x, by: p.y, x: p.x, y: p.y, on: false }; drawStick(); }
});
cv.addEventListener("pointermove", (e) => {
  const p = pts.get(e.pointerId); if (!p) return;
  p.x = e.clientX; p.y = e.clientY;
  if (p.role === "tap" && Math.hypot(p.x - p.sx, p.y - p.sy) > 12) p.role = "drag";  // 大きく動いたらタップにしない
  if (p.role === "pinch" && pinch) {
    const [a, b] = [...pts.values()].filter((q) => q.role === "pinch");
    const d = Math.hypot(a.x - b.x, a.y - b.y) || 1, mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    zoomAt(cam.s * (d / pinch.d), pinch.mx, pinch.my, mx, my);
    pinch = { d, mx, my };
  }
  if (p.role === "stick" && stick) {
    stick.x = p.x; stick.y = p.y;
    if (!stick.on && Math.hypot(p.x - p.sx, p.y - p.sy) >= 10) { stick.on = true; me.path = []; me.goal = null; $("help").classList.add("off"); try { localStorage.setItem("stickUsed", "1"); } catch {} $("stick-hint").hidden = true; }
    const dx = stick.x - stick.bx, dy = stick.y - stick.by, over = Math.hypot(dx, dy) - CafeControls.R;
    if (over > 0) { const l = Math.hypot(dx, dy); stick.bx += (dx / l) * over; stick.by += (dy / l) * over; }  // 円も指についていく
    drawStick();
  }
});
function endPointer(e, cancelled) {
  const p = pts.get(e.pointerId); if (!p) return;
  pts.delete(e.pointerId);
  if (p.role === "pinch") { pinch = null; settle(); for (const q of pts.values()) q.role = "dead"; return; }
  const tapped = !cancelled && (p.role === "tap" || (p.role === "stick" && stick && !stick.on));
  if (p.role === "stick") endStick();
  if (tapped) tap(e.clientX, e.clientY);
}
cv.addEventListener("pointerup", (e) => endPointer(e, false));
cv.addEventListener("pointercancel", (e) => endPointer(e, true));
cv.addEventListener("lostpointercapture", (e) => endPointer(e, true));
function tap(px, py) {
  if (!map || listOpen) return;
  if (talking) return closeTalk();
  const x = px / cam.s + cam.x, y = py / cam.s + cam.y, pad = Math.max(45, 22 / cam.s);  // 縮小中もタップしやすい広さを保つ
  const hit = targets().filter((t) => Math.abs(x - t.x) < pad && y > t.y - 135 && y < t.y + Math.max(15, 12 / cam.s)).sort((a, b) => Math.abs(x - a.x) - Math.abs(x - b.x))[0];
  $("help").classList.add("off");
  if (hit) {
    if (Math.hypot(hit.x - me.x, hit.y - me.y) <= reachOf(hit)) return interact(hit);
    goTo(hit);
  } else { me.path = findPath(x, y); me.goal = null; me.stuck = me.tries = 0; }
}
// 相手のそばまで歩く。メイドは、着くまで（最長12秒）その場で待ってくれる
function goTo(t) { me.path = findPath(...standOf(t)); me.goal = t; me.stuck = me.tries = 0; holdT = 12; }
// スティックを押したままでも反応するように、押した瞬間に実行する
$("act").addEventListener("touchstart", (e) => e.preventDefault(), { passive: false });
$("act").addEventListener("pointerdown", (e) => { if (e.pointerType === "mouse" && e.button) return; e.preventDefault(); if (near && !talking && !listOpen) interact(near); });
$("act").addEventListener("click", (e) => { if (!e.detail && near && !talking && !listOpen) interact(near); });  // キーボード・読み上げ用
for (const n of ["gesturestart", "gesturechange"]) document.addEventListener(n, (e) => e.preventDefault(), { passive: false });

// ---------- ズーム ----------
const fitZoom = () => Math.min(cam.w / map.size[0], cam.h / map.size[1]);
const autoZoom = () => Math.round(Math.max(0.62, Math.min(1.1, cam.w / 1300)) * DOT * cam.dpr + 0.1) / (DOT * cam.dpr);
// 1ドットが画面の整数画素になる倍率にそろえる（全体表示のように小さいときは、そのまま）
const snapZoom = (z) => { const d = DOT * cam.dpr; return z * d < 1.5 ? z : clampZoom(Math.round(z * d) / d); };
const settle = () => { if (cam.mode === "free") setZoom(snapZoom(cam.to)); };  // 指やホイールを離したら、近い倍率に落ち着く
function stepZoom(dir) { const z = snapZoom(CafeControls.nextZoom(cam.to, clampZoom(0), dir)), d = DOT * cam.dpr; setZoom((z - cam.to) * dir > 0.001 ? z : (Math.round(cam.to * d) + dir) / d); }
let wheelT = 0;
const clampZoom = (z) => Math.max(Math.min(fitZoom(), 0.6), Math.min(2, z));
// 画面の (px,py) に見えている場所が、新しい倍率で (qx,qy) に来るようにする
function zoomAt(z, px, py, qx = px, qy = py) {
  const wx = px / cam.s + cam.x, wy = py / cam.s + cam.y;
  cam.s = cam.to = clampZoom(z); cam.mode = "free";
  const [fx, fy] = follow();
  const [x, y] = clampCam(wx - qx / cam.s, wy - qy / cam.s);
  cam.x = x; cam.y = y; cam.ox = x - fx; cam.oy = y - fy; lookBack = false;
}
function setZoom(z, mode = "free") { cam.to = clampZoom(z); cam.mode = mode; if (reduceMotion.matches) cam.s = cam.to; }
cv.addEventListener("wheel", (e) => {
  e.preventDefault(); if (!map || listOpen || talking) return;
  zoomAt(cam.s * Math.exp(-Math.max(-60, Math.min(60, e.deltaY * (e.deltaMode ? 20 : 1))) * (e.ctrlKey ? 0.01 : 0.0025)), e.clientX, e.clientY);
  clearTimeout(wheelT); wheelT = setTimeout(settle, 180);
}, { passive: false });
$("zoom-in").onclick = () => stepZoom(1);
$("zoom-out").onclick = () => stepZoom(-1);
$("zoom-fit").onclick = () => { cam.ox = cam.oy = 0; cam.mode === "fit" ? setZoom(autoZoom(), "auto") : setZoom(fitZoom(), "fit"); };
$("talk-next").onclick = () => talking && say(talking);
$("talk-close").onclick = closeTalk;
$("open-list").onclick = openList;
$("list-close").onclick = closeList;
$("look").onclick = () => { if (look) stopLook(); else { look = true; lookBack = false; me.path = []; me.goal = null; } cv.focus({ preventScroll: true }); };

// ---------- 更新 ----------
function step(dt) {
  if (talking || listOpen) { me.walk = 0; return; }
  let dx = (keys.has("right") ? 1 : 0) - (keys.has("left") ? 1 : 0), dy = (keys.has("down") ? 1 : 0) - (keys.has("up") ? 1 : 0);
  // すり抜けは、重なりが解けるまで続ける。相手のほうから重なってきたときも、動けなくならないようにする
  if (me.ghost) me.ghost = Math.max(0, me.ghost - dt);
  if (!me.ghost && personAt(me.x, me.y)) me.ghost = 0.05;
  let dist = SPEED * dt, rate = 1;
  const ox = me.x, oy = me.y;
  const v = stick?.on ? CafeControls.stickVector(stick.x - stick.bx, stick.y - stick.by) : dx || dy ? { x: dx / Math.hypot(dx, dy), y: dy / Math.hypot(dx, dy), rate: 1 } : null;
  if (v) {
    dx = v.x; dy = v.y; rate = v.rate;
    CafeControls.slide(me, dx, dy, dist * rate, free, wallOf);
  } else for (let i = 0; i < 4 && me.path.length && dist > 0; i++) {
    const [tx, ty] = me.path[0], d = Math.hypot(tx - me.x, ty - me.y);
    dx = tx - ox; dy = ty - oy;
    if (d < 0.5) { me.path.shift(); continue; }
    const px = me.x, py = me.y, go = Math.min(d, dist);
    CafeControls.slide(me, (tx - px) / d, (ty - py) / d, go, free, wallOf); dist -= go;
    if (Math.hypot(tx - me.x, ty - me.y) < 3) me.path.shift();
    else if (Math.hypot(me.x - px, me.y - py) < go * 0.3) {  // 歩いているメイドに道をふさがれたら、少し待って道を選び直す
      if ((me.stuck += dt) > 0.3) {
        me.stuck = 0; const end = me.path.at(-1);
        if (++me.tries > 1 && personAt(me.x + ((tx - me.x) / d) * 8, me.y + ((ty - me.y) / d) * 8)) me.ghost = 0.6;  // 待っても空かなければ、すり抜ける
        else me.path = me.tries > 6 ? [] : me.goal ? findPath(...standOf(me.goal)) : findPath(...end);
      }
      break;
    } else me.stuck = 0;
  }
  // スティックや矢印キーでメイドを押し続けたら、よけてもらう
  if (v && Math.hypot(me.x - ox, me.y - oy) < dist * rate * 0.3) {
    const m = [...maids, ...staff.visitors].find((a) => !a.gone && !a.wait && Math.hypot((me.x + dx * 8 - a.x) / MAID_RX, (me.y + dy * 8 - a.y) / MAID_RY) < 1.15);
    if (m) {
      const was = me.push || 0; me.push = was + dt;
      if (was < 0.3 && me.push >= 0.3) staff.nudge(m, me, dx, dy);
      if (me.push > 0.55) { me.push = 0; me.ghost = 0.6; }  // それでも進めないときは、すり抜ける（家具は抜けない）
    }
  } else me.push = 0;
  if (v || me.path.length) stopLook();
  if (dx || dy) me.dir = CafeControls.facing(dx, dy, me.dir);
  const moved = Math.hypot(me.x - ox, me.y - oy) > 0.05;
  me.walk = moved ? me.walk + dt * rate : 0;
  if (moved) { const k = Math.exp(-dt * 6); cam.ox *= k; cam.oy *= k; }  // 歩き出したら、見回しからご主人様に戻る
  near = findNear();
  if (me.goal && !me.path.length) { const t = me.goal; me.goal = null; if (Math.hypot(t.x - me.x, t.y - me.y) <= reachOf(t) + 20) interact(t); }
}

// ---------- 描画 ----------
function resize() {
  const dpr = Math.min(devicePixelRatio || 1, quality > 3 ? 1 : quality > 2 ? 1.5 : 2);
  cam.w = innerWidth; cam.h = innerHeight;
  cv.width = Math.round(cam.w * dpr); cv.height = Math.round(cam.h * dpr);
  cam.dpr = dpr;
  cam.s = cam.to = cam.mode === "auto" ? autoZoom() : cam.mode === "fit" ? fitZoom() : snapZoom(clampZoom(cam.to));
}
function label(text, x, y, { size = 13, bg: back = "rgb(255 255 255 / .94)", ink = "#4a3543", inside = false } = {}) {
  const fs = size / cam.s;  // 縮小表示でも文字の大きさは変えない
  g.font = `700 ${fs}px "Hiragino Maru Gothic ProN","Hiragino Sans",sans-serif`; g.textAlign = "center"; g.textBaseline = "middle";
  const w = g.measureText(text).width + fs * 1.1, h = fs * 1.6;
  if (inside) x = Math.max(cam.x + w / 2 + 6 / cam.s, Math.min(cam.x + cam.w / cam.s - w / 2 - 6 / cam.s, x));  // 画面の端で切れないように
  g.fillStyle = back; g.beginPath(); g.roundRect(x - w / 2, y - h, w, h, fs * 0.5); g.fill();
  g.fillStyle = ink; g.fillText(text, x, y - h / 2 + fs * 0.05);
}
function drawChar(a, dir, stepNo, bob) {
  g.globalAlpha = a.alpha ?? 1;
  const w = CafeSprites.W * SCALE, h = CafeSprites.H * SCALE;
  g.fillStyle = "rgb(60 40 60 / .22)"; g.beginPath(); g.ellipse(a.x, a.y - 1, 24, 8, 0, 0, 7); g.fill();
  g.imageSmoothingEnabled = smoothBg();  // 1ドットが1画素より小さい全体表示のときだけ、なめらかに
  g.drawImage(a.sprite(dir, stepNo), snap(a.x - w / 2), snap(a.y - h + 6 + bob), w, h);
  g.imageSmoothingEnabled = smoothBg(); g.globalAlpha = 1;
}
// エレベーターで到着するところから始める。扉が開くまでは姿を見せない
function arrive() { if (closed || reduceMotion.matches) return; me.x = map.door.x; me.y = map.door.y; me.alpha = 0; me.dir = "up"; me.path = []; me.goal = null; }
// 受け渡し口に出てきた料理。メイドが受け取ると、お盆の上に移る
function drawDish() { const { x, y } = map.kitchen.dish; g.drawImage(CafeSprites.item(cooks.dish), x - 9 * SCALE, y - 16 * SCALE, 18 * SCALE, 16 * SCALE); }
// メイド。料理や食器を運んでいるときは、お盆を手前に持つ（後ろ向きのときは体に隠れる）
function drawMaid(m, dir, stepNo, bob) {
  const side = dir === "left" ? -1 : dir === "right" ? 1 : 0;
  const tray = () => {
    if (!m.carry) return;
    const k = SCALE, x = m.x + side * 24, y = m.y - (side ? 36 : 27) + bob;
    g.globalAlpha = m.alpha; g.imageSmoothingEnabled = smoothBg();
    g.drawImage(CafeSprites.tray(), x - 12 * k, y, 24 * k, 6 * k);
    g.drawImage(CafeSprites.item(m.carry), x - 9 * k, y - 14 * k, 18 * k, 16 * k);
    g.imageSmoothingEnabled = smoothBg(); g.globalAlpha = 1;
  };
  if (dir === "up") tray();
  drawChar(m, dir, stepNo, bob);
  if (dir !== "up") tray();
  if (m.tamb?.photo) {  // カメラ係。胸の高さの横に、小さなカメラだけを出す（手は描かない）
    if (m.tamb.phase !== "play") return;
    const k = SCALE, x = m.x + 27, y = m.y - 46 + bob;
    g.imageSmoothingEnabled = smoothBg(); g.drawImage(CafeSprites.camera(), x - 9.5 * k, y - 7.5 * k, 19 * k, 15 * k); g.imageSmoothingEnabled = smoothBg();
  } else if (m.tamb?.phase === "play") {  // タンバリン。顔の横で、リズムに合わせて振る
    const s = reduceMotion.matches ? 0 : m.tamb.t * 10, k = SCALE * 0.9;
    g.save(); g.translate(m.x + (side || 1) * 25, m.y - 56 + bob + Math.sin(s) * 3); g.rotate(Math.sin(s) * 0.35); g.imageSmoothingEnabled = smoothBg();
    g.drawImage(CafeSprites.tambourine(), -7.5 * k, -7.5 * k, 15 * k, 15 * k); g.restore(); g.imageSmoothingEnabled = smoothBg();
  }
}
// お絵描き中は、立ち姿のまま左右に軽く揺れる
function swayed(m, f) {
  if (!painting(m) || reduceMotion.matches) return f();
  const s = Math.sin(m.t * 4.5); g.save(); g.translate(Math.round(s * 2.5), -Math.round(Math.abs(s) * 2)); f(); g.restore();
}
const painting = (m) => m.act === "drawing" && m.job && !m.job.done && m.state === "idle";
// お絵描き：手は描かず、オムライスの上で小さなケチャップボトルだけを動かす
function drawKetchup(m) {
  const { x, y } = platePos(map.seats[m.job.seat], "omurice"), s = reduceMotion.matches ? 0 : m.t * 5;
  const tx = x + 18 + Math.cos(s) * 7, ty = y + 10 + Math.sin(s * 2) * 3;  // 口の先
  g.save(); g.translate(tx, ty); g.rotate(0.35); g.imageSmoothingEnabled = smoothBg(); g.drawImage(CafeSprites.ketchup(), -6.4, 0, 12.8, 22.4); g.restore();
  g.imageSmoothingEnabled = smoothBg();
}
// エモート：アイコンは頭の右上、ひとことは名札の上
// お出迎えの吹き出しは、出る瞬間に空いている高さを選ぶ（上へ2段まで）。空きがなければ絵文字だけにする
const HAIL = { size: 12, bg: "rgb(255 255 255 / .9)", ink: "#b81f60" };
const hailTop = (e) => e.m.y - 108 - ((e.m === near ? 50 : 25) + (e.level || 0) * 23) / cam.s;
function hailBox(e) {
  const fs = HAIL.size / cam.s, w = [...e.text].length * fs + fs * 1.1, half = w / 2 + 6 / cam.s;
  const x = seenOnScreen(e.m) ? Math.max(cam.x + half, Math.min(cam.x + cam.w / cam.s - half, e.m.x)) : e.m.x, y = hailTop(e);
  return [x - w / 2, y - fs * 1.7, x + w / 2, y];
}
function placeHail(e) {
  const rest = emotes.list.filter((o) => o !== e && o.hail && o.text && o.level !== undefined && seenOnScreen(o.m)).map(hailBox);
  for (e.level = 0; e.level < 3; e.level++) { const a = hailBox(e); if (!rest.some((b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3])) return; }
  e.level = 0; e.text = null; e.icon = e.after;
}
function drawEmote(e) {
  if (e.hail && e.level === undefined) placeHail(e);
  const m = e.m, still = reduceMotion.matches, k = SCALE;
  const a = Math.min(1, e.t / 0.12, (e.life - e.t) / 0.25), up = still ? 0 : 4 * (1 - Math.min(1, e.t / 0.18));
  g.globalAlpha = Math.max(0, a) * m.alpha;
  if (e.text && e.hail) {
    label(e.text, m.x, hailTop(e) + up, { ...HAIL, inside: seenOnScreen(m) });
    if (e.t < 1.6) { g.imageSmoothingEnabled = smoothBg(); g.drawImage(CafeSprites.emote(e.after), m.x + 26, m.y - 92 + up, 15 * k, 15 * k); g.imageSmoothingEnabled = true; }
  } else if (e.text) label(e.text, m.x, shooting(m) ? m.y + 56 / cam.s : m.y - 108 - (m === near ? 50 : 25) / cam.s + up, { size: 12, bg: "#fff4d6", ink: "#8a4b12", inside: seenOnScreen(m) });
  else { g.imageSmoothingEnabled = smoothBg(); g.drawImage(CafeSprites.emote(e.icon), m.x + (shooting(m) ? -58 : 24), m.y - 108 + up, 15 * k, 15 * k); g.imageSmoothingEnabled = true; }
  g.globalAlpha = 1;
}
// 着席しているお客さんと、机の上の小物
function drawGuest(u, t) {
  const s = map.seats[u.seat], w = CafeSprites.W * SCALE, h = CafeSprites.H * SCALE, c = (t / 1000 + u.phase) % 19;
  const frame = reduceMotion.matches ? 0 : u.item === "drink" && c > 14 && c < 16.5 ? 2 : c % 4.3 < 0.14 ? 1 : 0;
  g.globalAlpha = u.alpha; g.imageSmoothingEnabled = smoothBg();
  g.drawImage(CafeSprites.guest(u.look, s.dir, frame, showK > 0.3 ? turnOf(s) : ""), Math.round(s.x / 2) * 2 - w / 2, Math.round(s.y / 2) * 2 - 114, w, h);
  g.imageSmoothingEnabled = smoothBg(); g.globalAlpha = 1;
}
// 机の上で、料理を置く位置（絵の左上）。オムライスは、描きやすいように少し手前
function platePos(s, item) {
  const [x, y, w] = s.table;
  return { x: s.dir === "right" ? x + 6 : s.dir === "down" ? x + w / 2 - 18 : x + w - 42, y: y + (s.dir === "down" ? 16 : item === "omurice" ? 14 : 8) };
}
function drawItem(u, t) {
  if (!u.item) return;  // まだ届いていない
  const s = map.seats[u.seat], { x, y } = platePos(s, u.item), c = (t / 1000 + u.phase) % 19, k = 2;
  if (u.item === "drink" && c > 14 && c < 16.5 && !reduceMotion.matches) return;  // 飲んでいる間は手元にある
  g.globalAlpha = u.away ? 1 : u.alpha; g.imageSmoothingEnabled = smoothBg();
  g.drawImage(CafeSprites.item(u.item === "omurice" && u.art ? `omurice_${u.art}` : u.item), x, y - (u.pop && !reduceMotion.matches ? Math.sin(u.pop * Math.PI) * 10 : 0), 18 * k, 16 * k);
  g.imageSmoothingEnabled = smoothBg(); g.globalAlpha = 1;
}
// ---------- ライブ ----------
let showK = 0, look = false, lookBack = false, bannerT = 0, wasOn = false, lookShown = null;  // showK: ライブ照明の強さ 0〜1
let quality = 0, slow = 0, slowT = 0, before = 0, settled = false;  // 描画が重いとき、段階的に軽くする
function stopLook() { if (look) { look = false; lookBack = true; } }
const turnOf = (s) => { const d = map.stage.x - s.x; return Math.abs(d) < 60 ? "" : d > 0 ? "right" : "left"; };
function updateShow(dt, real) {
  const L = staff.live, on = L?.phase === "on" && !closed;
  showK = Math.max(0, Math.min(1, showK + (on ? dt / 0.8 : -dt / 1)));
  if (on && !wasOn) { bannerT = 2; $("banner").textContent = "♪ ライブスタート！"; }
  wasOn = on;
  $("banner").classList.toggle("on", bannerT > 0); bannerT = Math.max(0, bannerT - dt);
  // カメラは勝手に動かさない。ステージが画面の外にあるときだけ、見に行くボタンを出す
  const { x, y } = map.stage, vw = cam.w / cam.s, vh = cam.h / cam.s;
  if (look && !on) stopLook();
  const seen = x - 110 > cam.x && x + 110 < cam.x + vw && y - 120 > cam.y && y + 30 < cam.y + vh, want = !on || talking ? "" : look ? "もどる" : seen ? "" : "ステージを見る";
  if (want !== lookShown) { lookShown = want; $("look").hidden = !want; if (want) $("look").textContent = want; }
  if (look) {
    const [fx, fy] = follow(), [tx, ty] = clampCam(x - vw / 2, y - 40 - vh / 2), k = reduceMotion.matches ? 1 : 1 - Math.exp(-dt * 5);
    cam.ox += (tx - fx - cam.ox) * k; cam.oy += (ty - fy - cam.oy) * k;
  } else if (lookBack) {
    const k = reduceMotion.matches ? 0 : Math.exp(-dt * 7); cam.ox *= k; cam.oy *= k;
    if (Math.hypot(cam.ox, cam.oy) < 1) { cam.ox = cam.oy = 0; lookBack = false; }
  }
  // 1コマ24ミリ秒を超える状態が2秒続いたら1段軽くする。軽くしても速くならないとき（省電力の30コマ制限など）は元に戻す
  if (!showK || settled || !(real > 0 && real < 0.25)) return;
  slow = slow ? slow * 0.95 + real * 0.05 : real; if ((slowT += real) < 2) return;
  slowT = 0;
  if (before && slow > before * 0.92) { quality--; before = 0; settled = true; resize(); }
  else if (slow > 0.024 && quality < 4) { before = slow; quality++; resize(); }
  else before = 0;
}
// カラーライト、音符、お客さんのペンライト
function drawShow(t) {
  if (!showK) return;
  const { x: sx, y: sy, sign } = map.stage, s = reduceMotion.matches ? 0 : t / 1000, a = showK;
  CafeLight.beams(g, light, map.stage, a, t, { still: reduceMotion.matches, few: quality > 0 });
  g.save(); g.globalCompositeOperation = "lighter";
  const cols = ["255,120,180", "120,200,255", "255,220,110", "170,140,255"];
  for (const u of guests.list) {  // 着席しているお客さんが、ペンライトをゆっくり振る
    if (u.alpha < 0.9 || u.leave) continue;
    const q = map.seats[u.seat], d = (turnOf(q) || q.dir) === "left" ? -1 : 1, r = d * 0.25 + Math.sin(s * 3 + u.seat) * 0.35, x = q.x + d * 17, y = q.y - 56, ex = x + Math.sin(r) * 34, ey = y - Math.cos(r) * 34, c = cols[u.look % 4];
    g.lineCap = "round"; g.strokeStyle = `rgba(${c},${0.3 * a})`; g.lineWidth = 13; g.beginPath(); g.moveTo(x + (ex - x) * 0.3, y + (ey - y) * 0.3); g.lineTo(ex, ey); g.stroke();
    g.globalCompositeOperation = "source-over"; g.strokeStyle = `rgba(${c},${a})`; g.lineWidth = 5; g.stroke(); g.strokeStyle = `rgba(255,255,255,${0.8 * a})`; g.lineWidth = 2; g.stroke(); g.globalCompositeOperation = "lighter";
  }
  g.globalCompositeOperation = "source-over";
  for (let i = 0; i < 4; i++) {  // 音符（ドット絵）
    const k = (s / 3.2 + i / 4) % 1, x = Math.round(sx + [-150, 110, -20, 165][i] + Math.sin(k * 6 + i) * 10), y = Math.round(sy - 50 - k * 95);
    g.globalAlpha = a * Math.min(1, k * 5, (1 - k) * 3);
    for (const [col, o] of [["#3a2638", 2], [["#ff8fc0", "#8fd0ff", "#ffd86b", "#c3a8ff"][i], 0]]) { g.fillStyle = col; g.fillRect(x - o, y - o, 8 + o * 2, 6 + o * 2); g.fillRect(x + 6 - o, y - 16 - o, 3 + o * 2, 18 + o * 2); g.fillRect(x + 6 - o, y - 16 - o, 10 + o * 2, 4 + o * 2); }
  }
  g.restore();
  g.globalAlpha = a; label("♪ ライブ中（演出）", ...sign, { size: 11, bg: "#fff4d6", ink: "#8a4b12" }); g.globalAlpha = 1;
}
// ---------- チェキ ----------
const shooting = (m) => !!m.tamb?.photo && m.tamb.phase === "play";  // カメラ係の名札は、カメラとステージに重ならないよう足元に出す
// フラッシュは1回だけ、ステージの周りとカメラを短く照らす（画面全体は光らせない）
function drawCheki() {
  const P = staff.photo; if (P?.phase !== "pose" || closed) return;
  const { x, y, cheki, sign } = map.stage, still = reduceMotion.matches, shot = staff.SHOTS[P.shots - 1], k = P.shots ? 1 - (P.t - shot) / 0.25 : 0;
  if (k > 0) {
    const a = k * (still ? 0.2 : 0.9), f = (fx, fy, r, b) => { const q = g.createRadialGradient(fx, fy, 0, fx, fy, r); q.addColorStop(0, `rgba(255,250,240,${b})`); q.addColorStop(0.5, `rgba(255,250,240,${b * 0.45})`); q.addColorStop(1, "rgba(255,250,240,0)"); g.fillStyle = q; g.fillRect(fx - r, fy - r, r * 2, r * 2); };
    f(x, y - 30, 230, a); f(P.cam.x + 25, P.cam.y - 46, 46, a);
  }
  label("チェキ撮影中（演出）", ...sign, { size: 11, bg: "#fff4d6", ink: "#8a4b12" });
}
const topOf = (s) => (s.top2 ??= store.topOf(s));  // 机の上の小物を描く順番
const overview = () => cam.s < 0.4 || cam.mode === "fit";
const DOT = 2;  // 1ドット＝地図の2px
const dotPx = () => DOT * cam.s * cam.dpr;  // 1ドットが画面の何画素か
const smoothBg = () => { const d = dotPx(); return d < 2 && Math.abs(d - Math.round(d)) > 0.01; };  // 小さく縮めた全体表示のときだけ、なめらかにする
const snap = (v) => { const k = cam.s * cam.dpr; return Math.round(v * k) / k; };  // 画素の境目にそろえて、歩くときのちらつきを防ぐ
const inView = (x, y, w, h) => x < cam.x + cam.w / cam.s && x + w > cam.x && y < cam.y + cam.h / cam.s && y + h > cam.y;
const asDots = (f) => { g.save(); g.scale(DOT, DOT); f(); g.restore(); };
// ご主人様を中心にしたときのカメラ位置（端では止まる）。会話中は、下のウィンドウに隠れないように少し上へ寄せる
function follow() {
  const vw = cam.w / cam.s, vh = cam.h / cam.s;
  return clampCam(me.x - vw / 2, me.y - 50 + (talking ? vh * 0.2 : 0) - vh / 2);
}
function clampCam(x, y) {
  const vw = cam.w / cam.s, vh = cam.h / cam.s, [W, H] = map.size;
  return [vw >= W ? (W - vw) / 2 : Math.max(0, Math.min(W - vw, x)), vh >= H && !talking ? (H - vh) / 2 : Math.max(Math.min(0, (H - vh) / 2), Math.min(Math.max(0, H - vh) + (talking ? vh * 0.3 : 0), y))];
}
function draw(t) {
  const [fx, fy] = follow();
  [cam.x, cam.y] = clampCam(fx + cam.ox, fy + cam.oy);
  const k = cam.s * cam.dpr;
  g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = "#14131d"; g.fillRect(0, 0, cv.width, cv.height);
  g.setTransform(k, 0, 0, k, -Math.round(cam.x * k), -Math.round(cam.y * k));
  g.imageSmoothingEnabled = smoothBg(); g.imageSmoothingQuality = k < 0.7 ? "high" : "low";  // 高品質は重いので、大きく縮小するときだけ
  g.drawImage(store.floor, 0, 0, ...map.size);
  asDots(() => { store.drawSign(g); store.liftLamps(g, t); }); g.imageSmoothingEnabled = smoothBg(); g.imageSmoothingQuality = k < 0.7 ? "high" : "low";

  // 足元の位置が奥のものから順に描く。家具も1つずつ重ねる
  const breathe = reduceMotion.matches ? 0 : Math.round(Math.sin(t / 500)) * 1;
  const items = [
    { y: me.y, f: () => drawChar(me, me.dir, me.walk ? 1 + (Math.floor(me.walk * 8) % 2) : 0, 0) },
    ...maids.map((m, i) => ({ y: m.y, f: () => swayed(m, () => drawMaid(m, !painting(m) && (talking === m || (near === m && !m.walk) || me.goal === m) ? face(m) : m.dir, m.walk ? 1 + (Math.floor(m.walk * 9) % 2) : 0, m.hop && !reduceMotion.matches ? -m.hop : m.walk ? 0 : i % 2 ? breathe : -breathe)) })),
    ...maids.filter(painting).map((m) => ({ y: Math.max(m.y, topOf(map.seats[m.job.seat])) + 0.2, f: () => drawKetchup(m) })),
    ...staff.visitors.filter((v) => !v.wait).map((v) => ({ y: v.y + 0.5, f: () => { v.sprite ??= CafeSprites.guestWalk[v.look]; drawChar(v, v.dir, v.walk ? 1 + (Math.floor(v.walk * 9) % 2) : 0, v.hop && !reduceMotion.matches ? -v.hop : 0); } })),
    ...guests.list.flatMap((u) => { const s = map.seats[u.seat]; return [{ y: s.y + 0.6, f: () => drawGuest(u, t) }, { y: topOf(s), f: () => drawItem(u, t) }]; }),
    ...guests.dirty.map((d) => { const s = map.seats[d.seat]; return { y: topOf(s), f: () => drawItem({ seat: d.seat, item: "empty", alpha: 1, phase: 0 }, t) }; }),
    ...store.objs.filter((o) => inView(o.x * DOT, o.y * DOT, o.art.width * DOT, o.art.height * DOT)).map((o) => ({ y: o.base * DOT, f: () => g.drawImage(o.art, o.x * DOT, o.y * DOT, o.art.width * DOT, o.art.height * DOT) })),
    ...(closed ? [] : cooks.list).map((c) => ({ y: c.y, f: () => drawChar(Object.assign(c, { sprite: CafeSprites.cooks[c.look] }), c.dir, c.walk ? 1 + (Math.floor(c.walk * 9) % 2) : 0, c.cooking && !reduceMotion.matches && Math.sin(c.clock * 4) > 0.3 ? -DOT : 0) })),
    ...(cooks.dish && !closed ? [{ y: map.kitchen.dish.y, f: drawDish }] : []),
    { y: map.size[1], f: () => asDots(() => store.drawDoor(g)) },
  ].sort((a, b) => a.y - b.y);
  for (const it of items) it.f();
  // 吊り下げ照明は一番手前。ご主人様が下にいるときは透かす
  asDots(() => {
    store.steam(g, t);
    for (const l of store.lamps) if (inView(l.x * DOT, 0, 70, (l.y + 41) * DOT)) {
      const x = l.x * DOT, y = l.y * DOT;
      store.drawLamp(g, l, t, me.x + 40 > x && me.x - 40 < x + 54 && me.y > y && me.y - 105 < y + 72);
    }
  });
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = "low";
  CafeLight.paint(g, light, map.size, CafeLight.nightness(clock()), t, { closed, still: reduceMotion.matches, live: showK, plain: quality > 1 });
  if (!closed && showK < 1) {
    const n = CafeLight.nightness(clock()), own = 1 - showK;
    if (n < 1) { g.save(); g.globalCompositeOperation = "screen"; g.globalAlpha = (1 - n) * own; g.drawImage(store.dayGlow, 0, 0, ...map.size); g.restore(); }
    asDots(() => store.floorLight(g, t, n, own));
  }
  drawShow(t); drawCheki();
  const far = overview();  // 全体表示では名札が重なるので、♡の人だけ残す
  for (const m of maids) if (m.alpha > 0.5 && (!far || m.fav || m === near)) label(m.fav ? `♥ ${m.name}` : m.name, m.x, shooting(m) ? m.y + 30 / cam.s : m.y - 108, m.fav ? { bg: "#ffe1ee", ink: "#b81f60" } : {});
  if (!far) label("シフト掲示板", map.board.x, map.board.y - 82);
  if (!near && (me.alpha ?? 1) > 0.5) label("ご主人様", me.x, me.y - 108, { size: 11, bg: "rgb(20 19 29 / .8)", ink: "#fff" });
  if (near && !talking && !listOpen) label(near.kind === "board" ? "▼ 調べる" : "▼ 話す", near.x, shooting(near) ? near.y + 56 / cam.s : near.y - (near.kind === "board" ? 82 : 108) - 24 / cam.s, { bg: "#d42f77", ink: "#fff" });
  if (!talking && !overview()) for (const e of [...emotes.list].sort((a, b) => a.m.y - b.m.y)) drawEmote(e);
  if (cooks.bubble && !closed && !talking && !overview()) drawEmote(cooks.bubble);
  if (me.path.length && me.path !== me.arrive) { const [x, y] = me.path[me.path.length - 1]; g.strokeStyle = "#f04a8e"; g.lineWidth = 3; g.beginPath(); g.ellipse(x, y, 16, 7, 0, 0, 7); g.stroke(); }
  if (DEBUG) {
    g.fillStyle = "rgb(0 160 255 / .22)"; for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) if (grid[j * gw + i]) g.fillRect(i * CELL - 4, j * CELL - 4, 8, 8);
    g.lineWidth = 2; g.strokeStyle = "red"; for (const r of map.solid) g.strokeRect(...r);
    g.strokeStyle = "#00a040"; for (const r of store.solids) g.strokeRect(...r.map((v) => v * DOT));
  }
}
function face(m) {
  const dx = me.x - m.x, dy = me.y - m.y;
  return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : dy > 0 ? "down" : "up";
}

let actKind = null;
function updateAct() {  // 近くに相手がいるときだけ、ボタンをはっきり見せる
  const kind = near?.kind ?? "";
  if (kind === actKind) return;
  actKind = kind;
  $("act").textContent = kind === "board" ? "しらべる" : kind ? "はなす" : "";
  $("act").classList.toggle("ready", !!kind); $("act").setAttribute("aria-label", kind === "board" ? "しらべる" : kind ? "はなす" : "近くに話せる相手がいません");
}
let prev = 0, lastT = 0;
function loop(t) {
  const dt = Math.min(0.05, (t - prev) / 1000 || 0); prev = t;
  if (!listOpen) {
    if (cam.s !== cam.to) cam.s = Math.abs(cam.to / cam.s - 1) < 0.004 ? cam.to : cam.s * Math.pow(cam.to / cam.s, 1 - Math.exp(-dt * 12));
    updateShow(dt, (t - lastT) / 1000); lastT = t;
    if (talking) { const k = Math.exp(-dt * 6); cam.ox *= k; cam.oy *= k; }
    if ((holdT -= dt) <= 0 && me.goal?.kind === "maid") me.goal = null;
    if (me.alpha !== 0) step(dt);
    staff.update(dt, me, talking || (me.goal?.kind === "maid" ? me.goal : null), guests); guests.update(dt); emotes.update(dt); cooks.update(dt); hello(dt);
    // エレベーターは、乗り降りする人がいるときだけ開く
    const riding = (a) => !a.wait && !a.gone && Math.hypot(a.x - map.door.x, a.y - map.door.y + 20) < 124;
    const lift = store.doorStep(dt, !closed && (me.alpha === 0 || (Math.abs(me.x - map.door.x) < 60 && me.y > map.door.y - 46) || staff.visitors.some(riding) || maids.some((m) => (m.leaving || m.coming !== undefined) && riding(m))));
    if (me.alpha === 0 && lift > 0.75) { me.alpha = 1; me.path = me.arrive = findPath(...map.spawn); me.tries = me.stuck = 0; }  // 扉が開いたら、店内へ歩き出す
    draw(t); updateAct();
  }
  requestAnimationFrame(loop);
}

// 公開版では、店の配置が分かる描画コードも暗号化してある。ひらいたあとに、この端末の中だけで動かす
function runCode(text) {
  return new Promise((ok, ng) => {
    const el = document.createElement("script"), url = URL.createObjectURL(new Blob([text], { type: "text/javascript" })), end = (f) => () => { URL.revokeObjectURL(url); el.remove(); f(); };
    el.onload = end(ok); el.onerror = end(() => ng(new Error("店内の絵を読み込めませんでした"))); el.src = url; document.head.append(el);
  });
}
async function getJSON(u) {
  const r = await fetch(u, { cache: "no-cache" });
  if (r.status === 401) { location.assign("../login"); throw new Error("ログインが必要です"); }
  if (!r.ok) throw new Error(`${u} を読み込めませんでした`);
  return r.json();
}
(async () => {
  try {
    let words;
    await loadShifts();  // 公開版はここでパスワードを確認する
    if (window.NSV) {
      if (DEMO) data = await window.NSV.load();
      const a = await window.NSV.assets();
      map = a.map; db = a.dialogues; words = a.words; casts = a.casts?.casts ?? {};
      if (!window.CafeStore) await runCode(a.store);
    } else {
      let prof;
      [map, db, prof, words] = await Promise.all([getJSON("map.json"), getJSON("maid_dialogues.json"), getJSON("casts_profile.json"), getJSON("words.json")]);
      casts = prof.casts;
    }
    store = CafeStore.create(map, words, reduceMotion.matches); light = CafeLight.build(map, store.lamps);
    [me.x, me.y] = map.spawn; me.sprite = CafeSprites.make(CafeSprites.master);
    staff = CafeStaff.create(map); guests = CafeGuests.create(map.seats); emotes = CafeEmotes.create(); welcome = CafeWelcome.create(db.welcome, staff, emotes); cooks = CafeCooks.create(map.kitchen, staff);
    guests.arrive = (v) => { if (!talking && staff.live?.phase !== "on" && !overview()) welcome.guest(v, seenOnScreen); };
    if (Q.has("tidy")) staff.nextTidy = 6;  // ?tidy でレジの整理をすぐに試す
    if (Q.has("cheki")) staff.nextPhoto = 6;  // ?cheki でチェキ撮影をすぐに試す
    if (Q.has("stage")) staff.nextShow = 6;  // ?stage でステージの演出をすぐに試す
    guests.event = (m, kind) => { if (!talking && !overview() && seenOnScreen(m)) emotes.add(m, kind); };
    buildGrid(); syncRoster(); resize(); syncGuests();
    arrive();
    setInterval(() => { syncRoster(); syncGuests(); }, 1000);
    const reload = () => { if (!document.hidden) loadShifts().then(syncRoster); };
    setInterval(reload, 10 * 60000); document.addEventListener("visibilitychange", reload);
    if (DEMO || AT) $("tag").classList.add("test"), $("tag").textContent = DEMO ? "試作・見本の3人" : "試作・時刻テスト";
    addEventListener("resize", resize);
    applyTouch(); try { $("stick-hint").hidden = !!localStorage.getItem("stickUsed"); } catch {}
    $("loading").hidden = true; hailT = db.welcome.startDelay;
    cv.focus({ preventScroll: true });
    if (DEBUG) window.cafe = { me, get cooks() { return cooks; }, store, draw, still, get maids() { return maids; }, map, cam, free, findPath, step, staff, guests, emotes, welcome, goTo, get talking() { return talking; }, get stick() { return stick; }, get casts() { return casts; }, get near() { return near; }, get showK() { return showK; }, get quality() { return quality; }, get look() { return look; }, get grid() { return grid; }, gw: () => gw };
    requestAnimationFrame(loop);
  } catch (err) { $("loading").textContent = `店内を開けませんでした（${err.message}）`; }
})();
