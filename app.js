"use strict";
// なんば店お給仕シフトビューア
const SPLIT = 17 * 60;            // お日様 / お月様 の境目（17:00）
const DEFAULT_STORE = "なんば";
const DEFAULT_FAVS = ["なんば|ゆくり"];
const WEEK = ["日", "月", "火", "水", "木", "金", "土"];

const $ = (id) => document.getElementById(id);
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const state = {
  data: { fetchedAt: null, days: [], faces: {} },
  date: null,
  store: localStorage.getItem("store") || DEFAULT_STORE,
  favs: new Set(load("favs", DEFAULT_FAVS)),
};

// ---------- 小物 ----------
const toMin = (t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
// 終了時刻（分）。「14:00〜00:00」のような日付またぎは 24:00 以降として扱う
const endMin = (s) => { const b = toMin(s.end); return b <= toMin(s.start) ? b + 24 * 60 : b; };
const pad = (n) => String(n).padStart(2, "0");
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayISO = () => isoOf(new Date());
const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const storeLabel = (s) => (s.endsWith("店") ? s : s + "店");
const favKey = (store, name) => `${store}|${name}`;
const isFav = (s) => state.favs.has(favKey(s.store, s.name));
const dayLabel = (iso) => {
  const d = new Date(iso + "T00:00:00");
  return `${d.getMonth() + 1}/${d.getDate()}(${WEEK[d.getDay()]})`;
};

function slotOf(s) {
  const a = toMin(s.start), b = endMin(s);
  if (b <= SPLIT) return "sun";
  if (a >= SPLIT) return "moon";
  return "both";
}
const SLOT_CHIP = {
  sun: `<span class="chip sun">☀️ お日様</span>`,
  moon: `<span class="chip moon">🌙 お月様</span>`,
  both: `<span class="chip sun">☀️ お日様</span><span class="chip moon">🌙 お月様</span>`,
};

// 進行状況（今日のみ）
function liveState(s) {
  if (state.date !== todayISO()) return null;
  const n = nowMin(), a = toMin(s.start), b = endMin(s);
  if (n >= b) return "done";
  if (n >= a) return "live";
  if (a - n <= 60) return "soon";
  return null;
}
const LIVE_CHIP = {
  live: `<span class="chip live">お給仕中</span>`,
  soon: `<span class="chip">まもなく</span>`,
  done: `<span class="chip done">本日終了</span>`,
};

// 顔写真（公式の画像URLを直接表示。無ければ頭文字）
function faceURL(s) {
  return s.img || state.data.faces?.[favKey(s.store, s.name)]?.img || null;
}
function face(s, size) {
  const url = faceURL(s);
  const style = size ? ` style="--s:${size}px"` : "";
  const initial = esc([...s.name][0] || "?");
  if (!url) return `<span class="face"${style} aria-hidden="true">${initial}</span>`;
  return `<span class="face"${style} aria-hidden="true" data-initial="${initial}"><img src="${esc(url)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.parentNode.textContent=this.parentNode.dataset.initial"></span>`;
}

function setStatus(msg, isError = false) {
  const el = $("status");
  el.textContent = msg;
  el.classList.toggle("error", isError);
}
function fetchedLabel() {
  if (!state.data.fetchedAt) return window.NSV ? "まだデータがありません。Macで更新してください" : "まだ取得していません。右上の更新ボタンを押してください";
  const d = new Date(state.data.fetchedAt);
  return `最終更新 ${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}（Macのアプリから取得）${state.data.partial ? "・一部の日は前回の情報" : ""}`;
}

function setData(data) {
  state.data = { faces: {}, ...data };
  const dates = data.days.map((d) => d.date);
  if (!dates.includes(state.date)) state.date = dates.includes(todayISO()) ? todayISO() : dates[0] || null;
  render();
}

const storeShifts = (day) => (day ? day.shifts.filter((s) => s.store === state.store) : []);
const byTime = (x, y) => toMin(x.start) - toMin(y.start) || endMin(x) - endMin(y) || x.name.localeCompare(y.name, "ja");

// ---------- ヘッダー ----------
function renderStores() {
  const counts = new Map();
  for (const d of state.data.days) for (const s of d.shifts) counts.set(s.store, (counts.get(s.store) || 0) + 1);
  if (!counts.has(state.store)) counts.set(state.store, 0);
  const stores = [...counts.keys()].sort((a, b) => (a === DEFAULT_STORE ? -1 : b === DEFAULT_STORE ? 1 : a.localeCompare(b, "ja")));
  $("store").innerHTML = stores.map((s) => `<option value="${esc(s)}"${s === state.store ? " selected" : ""}>${esc(storeLabel(s))}</option>`).join("");
  document.title = `${storeLabel(state.store)} お給仕予定`;
}

function renderDates() {
  const nav = $("dates");
  nav.innerHTML = state.data.days.map((d) => {
    const dt = new Date(d.date + "T00:00:00");
    const wd = dt.getDay();
    const list = storeShifts(d);
    const fav = list.some(isFav);
    const cls = wd === 0 ? "sun" : wd === 6 ? "sat" : "";
    const top = d.date === todayISO() ? "今日" : `${dt.getMonth() + 1}/${dt.getDate()}`;
    return `<button type="button" class="${cls}" data-date="${d.date}" aria-current="${d.date === state.date}"
      aria-label="${dayLabel(d.date)} ${list.length}人${fav ? " お気に入りあり" : ""}">
      ${fav ? `<span class="fav-dot" aria-hidden="true">♥</span>` : ""}<b>${top}</b><small>${WEEK[wd]}・${list.length}人</small></button>`;
  }).join("");
  nav.querySelector('[aria-current="true"]')?.scrollIntoView({ inline: "center", block: "nearest" });
}

// ---------- お気に入り ----------
function renderFavorites(shifts) {
  const favNames = [...state.favs].filter((k) => k.startsWith(state.store + "|")).map((k) => k.slice(state.store.length + 1));
  $("favorites").innerHTML = favNames.map((name) => {
    const s = shifts.find((x) => x.name === name);
    if (s) {
      const live = liveState(s);
      return `<article class="fav-card">
        ${face(s)}
        <div>
          <div class="fav-label">♡ お気に入り</div>
          <div class="fav-name">${esc(s.name)}</div>
          <div class="fav-time">${s.start} 〜 ${s.end}</div>
          <div class="chips">${SLOT_CHIP[slotOf(s)]}${live ? LIVE_CHIP[live] : ""}</div>
        </div></article>`;
    }
    // お休みの日：次のお給仕を探す
    const next = state.data.days.filter((d) => d.date > state.date)
      .map((d) => ({ d, s: storeShifts(d).find((x) => x.name === name) })).find((x) => x.s);
    const known = { name, store: state.store };
    return `<article class="fav-card off">
      ${face(known)}
      <div>
        <div class="fav-label">♡ お気に入り</div>
        <div class="fav-name">${esc(name)}</div>
        <div class="fav-off">この日はお休み</div>
        <div class="fav-next">${next ? `次のお給仕：<b>${dayLabel(next.d.date)}</b> ${next.s.start}〜${next.s.end}` : "公開中の予定はまだありません"}</div>
      </div></article>`;
  }).join("");
}

// ---------- お日様 / お月様 ----------
function renderSummary(shifts) {
  const ordered = [...shifts].sort((x, y) => isFav(y) - isFav(x) || byTime(x, y));
  const sun = ordered.filter((s) => toMin(s.start) < SPLIT);
  const moon = ordered.filter((s) => endMin(s) > SPLIT);
  const list = (arr) => arr.length
    ? `<ul>${arr.map((s, i) => `<li class="${isFav(s) ? "fav" : ""}" style="--i:${i}">${face(s)}<span>${isFav(s) ? "♥" : ""}${esc(s.name)}</span></li>`).join("")}</ul>`
    : `<p class="none">お給仕予定なし</p>`;
  $("summary").innerHTML = `
    <div class="slot sun"><h2>☀️ お日様 <b><span class="num" data-n="${sun.length}">${sun.length}</span><small>人</small></b></h2>${list(sun)}</div>
    <div class="slot moon"><h2>🌙 お月様 <b><span class="num" data-n="${moon.length}">${moon.length}</span><small>人</small></b></h2>${list(moon)}</div>`;
}

// ---------- タイムライン ----------
function renderChart(shifts) {
  const chart = $("chart");
  if (!shifts.length) {
    chart.innerHTML = `<div class="empty"><b>${esc(storeLabel(state.store))}</b>のこの日のお給仕予定はありません。</div>`;
    return;
  }
  const favs = shifts.filter(isFav).sort(byTime);
  const others = shifts.filter((s) => !isFav(s)).sort(byTime);

  let lo = Math.min(10 * 60, ...shifts.map((s) => toMin(s.start)));
  let hi = Math.max(23 * 60, ...shifts.map(endMin));
  lo = Math.floor(lo / 60) * 60; hi = Math.ceil(hi / 60) * 60;
  const pct = (m) => ((m - lo) / (hi - lo)) * 100;

  const ticks = [], lines = [], counts = [];
  for (let m = lo; m <= hi; m += 60) {
    const h = m / 60;
    if (h % 2 === 0) ticks.push(`<span class="tick" style="left:${pct(m)}%">${h}時</span>`);
    lines.push(`<div class="hline${m === SPLIT ? " mid" : ""}" style="left:${pct(m)}%"></div>`);
    if (m < hi) {
      const c = shifts.filter((s) => toMin(s.start) < m + 60 && endMin(s) > m).length;
      counts.push(`<span class="cell" style="left:${pct(m)}%;width:${pct(m + 60) - pct(m)}%">${c ? `<i>${c}</i>` : ""}</span>`);
    }
  }
  const n = nowMin();
  const nowLine = state.date === todayISO() && n >= lo && n <= hi ? `<div class="now" style="left:${pct(n)}%"></div>` : "";

  let order = 0;
  const row = (s) => {
    const i = order++;
    const a = toMin(s.start), b = endMin(s), slot = slotOf(s), fav = isFav(s);
    const split = slot === "both" ? `--split:${((SPLIT - a) / (b - a)) * 100}%;` : "";
    const done = liveState(s) === "done" ? " done" : "";
    return `<div class="row${fav ? " fav" : ""}${done}" style="--i:${i}">
      <div class="who"><span class="fwrap">${face(s)}<button type="button" class="fav-btn" data-fav="${esc(favKey(s.store, s.name))}" aria-pressed="${fav}" aria-label="${esc(s.name)}をお気に入り${fav ? "から外す" : "に登録"}">${fav ? "♥" : "♡"}</button></span><span class="name" title="${esc(s.name)}">${esc(s.name)}</span></div>
      <div class="track"><div class="bar ${slot}" style="${split}left:${pct(a)}%;width:${pct(b) - pct(a)}%">${s.start}-${s.end}</div></div>
    </div>`;
  };

  chart.innerHTML = `
    <div class="axis"><div></div><div class="track">${ticks.join("")}</div></div>
    <div class="count"><div>人数/時</div><div class="track">${counts.join("")}</div></div>
    <div class="rows">
      <div class="grid-bg">
        <div class="band sun" style="left:0;width:${pct(SPLIT)}%"></div>
        <div class="band moon" style="left:${pct(SPLIT)}%;right:0"></div>
        ${lines.join("")}${nowLine}
      </div>
      ${favs.map(row).join("")}${favs.length && others.length ? `<div class="divider"></div>` : ""}${others.map(row).join("")}
    </div>`;
}

function renderDay() {
  const day = state.data.days.find((d) => d.date === state.date);
  if (!day) {
    $("favorites").innerHTML = "";
    $("summary").innerHTML = "";
    $("chart").innerHTML = `<div class="empty">シフトがありません。<br>Macでめいどりーみんアプリのホーム画面を開いて、右上の更新ボタンを押してください。</div>`;
    return;
  }
  const shifts = storeShifts(day);
  renderFavorites(shifts);
  renderSummary(shifts);
  renderChart(shifts);
}

function render() {
  renderStores();
  renderDates();
  renderDay();
  setStatus(fetchedLabel());
}

// ---------- 操作 ----------
// ---------- 動き ----------
const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
let animTimer;
function animateIn(dir = 0) {  // dir: 1=次の日へ（右から）, -1=前の日へ（左から）
  if (reduceMotion()) return;
  const m = $("main");
  m.classList.remove("anim", "from-left", "from-right");
  void m.offsetWidth;  // アニメーションを最初から
  m.classList.add("anim");
  if (dir) m.classList.add(dir > 0 ? "from-right" : "from-left");
  clearTimeout(animTimer);
  animTimer = setTimeout(() => m.classList.remove("anim", "from-left", "from-right"), 1600);
  for (const el of document.querySelectorAll(".slot .num")) countUp(el, +el.dataset.n);
}
function countUp(el, n) {
  const t0 = performance.now(), dur = 550;
  const step = (t) => {
    const p = Math.min(1, (t - t0) / dur);
    el.textContent = Math.round(n * (1 - Math.pow(1 - p, 3)));
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
function burst(x, y) {  // お気に入り登録時のハートがはじける演出
  if (reduceMotion()) return;
  const n = 8;
  for (let i = 0; i < n; i++) {
    const h = document.createElement("span");
    const a = (Math.PI * 2 * i) / n + Math.random() * 0.5, d = 24 + Math.random() * 18;
    h.className = "burst";
    h.textContent = i % 2 ? "♥" : "♡";
    h.style.cssText = `left:${x}px;top:${y}px;--dx:${Math.cos(a) * d}px;--dy:${Math.sin(a) * d}px;--r:${(Math.random() - 0.5) * 80}deg;--d:${i * 15}ms`;
    document.body.appendChild(h);
    h.addEventListener("animationend", () => h.remove());
  }
}
function flash(el, cls, ms = 700) {
  if (!el || reduceMotion()) return;
  el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls);
  setTimeout(() => el.classList.remove(cls), ms);
}

$("dates").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-date]");
  if (!b || b.dataset.date === state.date) return;
  const dir = b.dataset.date > state.date ? 1 : -1;
  state.date = b.dataset.date;
  render();
  animateIn(dir);
});
$("store").addEventListener("change", (e) => {
  state.store = e.target.value;
  localStorage.setItem("store", state.store);
  render();
  animateIn();
});
$("chart").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-fav]");
  if (!b) return;
  const k = b.dataset.fav;
  const adding = !state.favs.has(k);
  const r = b.getBoundingClientRect();
  adding ? state.favs.add(k) : state.favs.delete(k);
  localStorage.setItem("favs", JSON.stringify([...state.favs]));
  render();
  if (adding) burst(r.left + r.width / 2, r.top + r.height / 2);
  const nb = [...document.querySelectorAll("button[data-fav]")].find((x) => x.dataset.fav === k);
  flash(nb, "pop");
  flash(nb?.closest(".row"), "moved", 900);
  if (adding) flash(document.querySelector(".fav-card:last-child"), "arrive", 900);
});

function shiftDate(step) {
  const dates = state.data.days.map((d) => d.date);
  const i = dates.indexOf(state.date) + step;
  if (i >= 0 && i < dates.length) { state.date = dates[i]; render(); animateIn(step); }
  else flash($("main"), step > 0 ? "nudge-right" : "nudge-left", 400);  // 端まで来たら「これ以上ない」ぷるっと
}
document.addEventListener("keydown", (e) => {
  if (e.target.closest("select")) return;
  if (e.key === "ArrowLeft") shiftDate(-1);
  if (e.key === "ArrowRight") shiftDate(1);
});
// 左右スワイプで日付切替
let touch = null;
$("main").addEventListener("touchstart", (e) => { touch = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }, { passive: true });
$("main").addEventListener("touchend", (e) => {
  if (!touch) return;
  const dx = e.changedTouches[0].clientX - touch.x, dy = e.changedTouches[0].clientY - touch.y;
  touch = null;
  if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) shiftDate(dx < 0 ? 1 : -1);
});

$("refresh").addEventListener("click", async () => {
  const btn = $("refresh");
  btn.disabled = true; btn.classList.add("busy");
  if (window.NSV) {  // GitHub Pages 版：Macが送った最新データを読み込み直すだけ
    setStatus("最新のデータを読み込み中…");
    try { setData(await window.NSV.load()); animateIn(); flash(btn, "ok", 900); setStatus(fetchedLabel() + " ✓"); }
    catch (err) { setStatus(err.message, true); }
    finally { btn.disabled = false; btn.classList.remove("busy"); }
    return;
  }
  setStatus("Macのアプリから読み取り中…（1〜2分かかります）");
  try {
    const res = await fetch("api/refresh", { method: "POST" });
    if (res.status === 401) return location.assign("login");
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `更新に失敗しました (${res.status})`);
    setData(body);
    animateIn();
    flash(btn, "ok", 900);
    setStatus(fetchedLabel() + " ✓");
  } catch (err) {
    setStatus(err.message === "Failed to fetch" ? "Macのサーバーに接続できません（オフライン表示中）" : err.message, true);
  } finally {
    btn.disabled = false; btn.classList.remove("busy");
  }
});

async function init() {
  if (window.NSV) {
    try { setData(await window.NSV.load()); animateIn(); } catch (err) { setStatus(err.message, true); }
    return;
  }
  try {
    const res = await fetch("api/shifts");
    if (res.status === 401) return location.assign("login");
    setData(await res.json());
    animateIn();
  } catch {
    setStatus("Macのサーバーに接続できません", true);
  }
}

// 最初に開く画面の設定。店内の掲示板として開いているときは「店内に入る」を出さない
$("start-view").value = localStorage.getItem("startView") === "list" ? "list" : "cafe";
$("start-view").addEventListener("change", (e) => localStorage.setItem("startView", e.target.value));
$("stick-mode").value = ["show", "hide"].includes(localStorage.getItem("stick")) ? localStorage.getItem("stick") : "auto";
$("stick-mode").addEventListener("change", (e) => localStorage.setItem("stick", e.target.value));
$("enter").hidden = top !== window;

// 1分ごとに「いま」線と状態を更新
setInterval(() => { if (state.date === todayISO()) renderDay(); }, 60_000);

if (!window.NSV && "serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
init();
