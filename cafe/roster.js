"use strict";
// シフト → 今いるメイドと立ち位置（画面に依存しない部分）。Node からもテストできる
(function (root) {
  const HOUR = 3600000;
  function hash(s) {  // FNV-1a + かき混ぜ。同じ文字列なら必ず同じ値
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^ (h >>> 16)) >>> 0;
  }
  const pad = (n) => String(n).padStart(2, "0");
  const iso = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  // その店の全シフトを、日付またぎも含めた時刻（ms）に直して開始順に並べる
  function shiftsOf(data, store) {
    const out = [];
    for (const d of data.days || []) for (const s of d.shifts) {
      if (s.store !== store) continue;
      const start = new Date(`${d.date}T${s.start}:00`).getTime(), e = new Date(`${d.date}T${s.end}:00`);
      if (e.getTime() <= start) e.setDate(e.getDate() + 1);
      out.push({ name: s.name, date: d.date, start, end: e.getTime() });
    }
    return out.sort((a, b) => a.start - b.start || a.end - b.end || a.name.localeCompare(b.name, "ja"));
  }
  const onDuty = (shifts, now) => shifts.filter((s) => s.start <= now && now < s.end);

  // 1時間ごとに入れ替わる配置。途中で誰かが帰っても残った人は動かず、途中から来た人は空いた場所に入る
  function place(shifts, now, spots) {
    const h0 = new Date(now); h0.setMinutes(0, 0, 0);
    const from = h0.getTime(), seed = `${iso(from)}-${pad(h0.getHours())}`;
    const rank = (x) => hash(`${seed}|${x}`);
    const people = shifts.filter((s) => s.start < from + HOUR && s.end > from)
      .sort((a, b) => Math.max(a.start, from) - Math.max(b.start, from) || rank(a.name) - rank(b.name));
    // 種別ごとに1か所ずつ先に埋める。最初の1人は必ず入り口かレジ
    // 2人以下のときは、カウンターから出られないレジより、入り口と客席を優先する
    const front = people.length <= 2 || rank("front") % 2 ? ["entrance", "register"] : ["register", "entrance"];
    const types = [front[0], "table_serving", "kitchen_counter", front[1], "bussing"];
    const all = types.flatMap((t) => (spots[t] || []).map((p, i) => ({ ...p, spot: t, id: `${t}-${i}` })).sort((a, b) => rank(a.id) - rank(b.id)).map((p, i) => ({ ...p, turn: i })));
    const order = [...all.filter((p) => p.turn === 0), ...all.filter((p) => p.turn > 0).sort((a, b) => rank(a.id) - rank(b.id))];
    const until = new Map(), out = [];
    for (const s of people) {
      const p = order.find((q) => (until.get(q.id) ?? 0) <= Math.max(s.start, from));
      if (!p) continue;  // 場所が足りないほど多いときは人数表示だけに含める
      until.set(p.id, s.end); out.push({ ...p, name: s.name, shift: s });
    }
    return out.filter((m) => m.shift.start <= now && now < m.shift.end);
  }

  // 誰もいないときの理由と、次に出勤する人たち
  function closedInfo(data, shifts, now) {
    const today = iso(now), known = (data.days || []).some((d) => d.date === today);
    const mine = shifts.filter((s) => s.date === today), next = shifts.find((s) => s.start > now);
    const reason = !known ? "unknown" : !mine.length ? "none" : now < mine[0].start ? "before" : mine.some((s) => s.start > now) ? "gap" : "after";
    return { reason, next: next ? { start: next.start, date: next.date, names: shifts.filter((s) => s.start === next.start).map((s) => s.name) } : null };
  }
  root.CafeRoster = { hash, iso, shiftsOf, onDuty, place, closedInfo };
})(globalThis);

// 操作の計算だけを集めた部分（画面に依存しない）。Node からもテストできる
(function (root) {
  const DEAD = 0.12, R = 56;  // デッドゾーンの割合、スティックの半径(px)
  // 指のずれ → 進む向きと速さ（0.55〜1.0倍）。デッドゾーン内は null
  function stickVector(dx, dy, radius = R) {
    const d = Math.hypot(dx, dy), m = Math.min(1, d / radius);
    if (m <= DEAD) return null;
    return { x: dx / d, y: dy / d, rate: 0.55 + 0.45 * ((m - DEAD) / (1 - DEAD)) };
  }
  // 4方向の向き。斜め45度付近でちらつかないよう、今の向きを少し優先する
  function facing(dx, dy, cur) {
    const k = cur === "left" || cur === "right" ? 0.8 : 1.25;
    return Math.abs(dx) > Math.abs(dy) * k ? (dx > 0 ? "right" : "left") : dy > 0 ? "down" : "up";
  }
  // 壁ずり。最大4pxずつ、X軸とY軸を別々に動かす。角に少しだけ当たったときは横へずらして通す
  function slide(pos, dx, dy, dist, free, circle) {
    const n = Math.max(1, Math.ceil(dist / 4)), sx = (dx * dist) / n, sy = (dy * dist) / n, s = dist / n;
    for (let i = 0; i < n; i++) {
      const hit = circle && circle(pos.x + sx, pos.y + sy);
      if (hit) {  // メイドは楕円なので、ふちに沿って回り込む
        const u = (pos.x + sx - hit.x) / hit.rx, v = (pos.y + sy - hit.y) / hit.ry, l = Math.hypot(u, v) || 1;
        const x = hit.x + (u / l) * hit.rx * 1.002, y = hit.y + (v / l) * hit.ry * 1.002;
        if (l > 0.3 && free(x, y)) { pos.x = x; pos.y = y; continue; }
      }
      const okX = sx && free(pos.x + sx, pos.y); if (okX) pos.x += sx;
      const okY = sy && free(pos.x, pos.y + sy); if (okY) pos.y += sy;
      if (sx && !okX && Math.abs(sy) <= Math.abs(sx) * 0.4) nudge(pos, "y", Math.sign(sx) * 4, s, free);
      else if (sy && !okY && Math.abs(sx) <= Math.abs(sy) * 0.4) nudge(pos, "x", Math.sign(sy) * 4, s, free);
    }
  }
  function nudge(pos, axis, ahead, s, free) {
    const at = (o, a) => (axis === "y" ? free(pos.x + a, pos.y + o) : free(pos.x + o, pos.y + a));
    for (let o = 2; o <= 10; o += 2) for (const q of [1, -1]) if (at(q * o, ahead) && at(q * Math.min(s, o), 0)) { pos[axis] += q * Math.min(s, o); return; }
  }
  // 次に進むズーム段階
  function nextZoom(cur, fit, dir) {
    const steps = [...new Set([fit, 0.6, 1, 1.5, 2])].filter((z) => z >= fit).sort((a, b) => a - b);
    return dir > 0 ? steps.find((z) => z > cur * 1.02) ?? steps.at(-1) : steps.findLast((z) => z < cur * 0.98) ?? steps[0];
  }
  root.CafeControls = { stickVector, facing, slide, nextZoom, R };
})(globalThis);

// メイドの自律移動（画面に依存しない部分）。行き先を選ぶ → 予約 → 歩く → 立ち止まる、を繰り返す
(function (root) {
  const CELL = 10, FX = 16, FY = 9;           // メイドの足の大きさ。ご主人様より少し広く取り、狭いすき間には入らない
  const RX = 34, RY = 20;                      // 人と人の間に空ける距離（楕円）
  const SPEED = 105, HURRY = 170;
  const HOME = { entrance: 0.7, kitchen_counter: 0.4, table_serving: 0.3, bussing: 0.25 };  // 持ち場に戻る割合
  const AREA = { "entrance-1": "door2", entrance: "door", kitchen_counter: "kitchen", table_serving: "hall", bussing: "hall" };
  // 担当ごとの、行動の選ばれやすさ（入り口とレジは持ち場の近くだけ）
  const JOBS = {
    table_serving: { serve: 50, deliver: 15, bus: 10, wander: 15, idle: 10 },
    kitchen_counter: { serve: 10, deliver: 55, bus: 10, wander: 5, idle: 20 },
    bussing: { serve: 15, deliver: 10, bus: 45, wander: 20, idle: 10 },
    solo: { serve: 32, deliver: 20, bus: 12, wander: 16, idle: 20 },  // 2人以下の時間は、入り口担当も接客に出る
  };
  const gap = (ax, ay, bx, by) => Math.hypot((ax - bx) / RX, (ay - by) / RY);

  function create(map, rnd = Math.random) {
    const [W, H] = map.size, gw = Math.ceil(W / CELL), gh = Math.ceil(H / CELL), grid = new Uint8Array(gw * gh);
    const inR = (x, y, [a, b, w, h]) => x >= a && x <= a + w && y >= b && y <= b + h;
    const pt = (x, y) => map.walk.some((r) => inR(x, y, r)) && !map.solid.some((r) => inR(x, y, r));
    // 足元の四隅・辺の中央・中心を調べる（細い壁をまたがないように）。何度も使うので、1pxごとに結果を覚えておく
    const FOOT = [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, 0], [0, -1], [0, 1], [-1, 0], [1, 0]], memo = new Uint8Array(map.size[0] * map.size[1]);
    const clear = (x, y) => {
      x = Math.round(x); y = Math.round(y); if (x < 0 || y < 0 || x >= map.size[0] || y >= map.size[1]) return false;
      const k = y * map.size[0] + x;
      return (memo[k] ||= FOOT.every(([a, b]) => pt(x + a * FX, y + b * FY)) ? 1 : 2) === 1;
    };
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) grid[j * gw + i] = clear(i * CELL, j * CELL) ? 1 : 0;
    const list = [];
    const span = (a, b) => a + rnd() * (b - a);
    // 席ごとの立ち位置：お客さんの横（通路側）と、机の手前
    const serveAt = map.seats.map((s) => (s.dir === "left" ? { x: s.x + 54, y: s.y - 4, face: "left" } : { x: s.x - 52, y: s.y - 4, face: "right" }));
    const tableAt = map.seats.map((s) => ({ x: s.table[0] + s.table[2] / 2, y: s.table[1] + 127, face: "up" }));
    const pickup = map.roam.kitchen.slice(0, 2);  // 厨房の受け渡し口の前

    const straight = (ax, ay, bx, by, k) => { const n = Math.ceil(Math.hypot(bx - ax, by - ay) / k) || 1; for (let i = 0; i <= n; i++) if (!clear(ax + ((bx - ax) * i) / n, ay + ((by - ay) * i) / n)) return false; return true; };
    // 今いる場所から (tx,ty) への道。avoid の人たちは避ける。届かなければ null
    function route(m, tx, ty, avoid = []) {
      const hit = (x, y) => avoid.some((o) => gap(x, y, o.x, o.y) < 1.08);
      let s = -1, best = 1e9; const ci = Math.round(m.x / CELL), cj = Math.round(m.y / CELL);
      for (let j = cj - 2; j <= cj + 2; j++) for (let i = ci - 2; i <= ci + 2; i++) {
        const d = Math.hypot(i * CELL - m.x, j * CELL - m.y);
        if (grid[j * gw + i] && d < best && !hit(i * CELL, j * CELL) && (straight(m.x, m.y, i * CELL, j * CELL, 1) || !clear(m.x, m.y))) { best = d; s = j * gw + i; }
      }
      if (s < 0 || hit(tx, ty)) return null;
      const prev = new Int32Array(gw * gh).fill(-1), q = [s]; prev[s] = s;
      let goal = -1;
      for (let k = 0; k < q.length && goal < 0; k++) {
        const c = q[k], i = c % gw, j = (c / gw) | 0;
        if (Math.abs(i * CELL - tx) <= CELL && Math.abs(j * CELL - ty) <= CELL) { goal = c; break; }
        for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
          const n = (j + b) * gw + i + a;
          if (!grid[n] || prev[n] >= 0 || (a && b && (!grid[j * gw + i + a] || !grid[(j + b) * gw + i])) || hit((i + a) * CELL, (j + b) * CELL)) continue;
          prev[n] = c; q.push(n);
        }
      }
      if (goal < 0) return null;
      const raw = []; if (clear(tx, ty)) raw.push([tx, ty]);
      for (let c = goal; c !== s; c = prev[c]) raw.unshift([(c % gw) * CELL, ((c / gw) | 0) * CELL]);
      raw.unshift([(s % gw) * CELL, ((s / gw) | 0) * CELL]);
      const open = (a, b) => { const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2); for (let i = 0; i <= n; i++) { const x = a[0] + ((b[0] - a[0]) * i) / (n || 1), y = a[1] + ((b[1] - a[1]) * i) / (n || 1); if (!clear(x, y) || hit(x, y)) return false; } return true; };
      const out = []; let from = [m.x, m.y], k = 0;
      while (k < raw.length) { let far = k; for (let n = raw.length - 1; n > k; n--) if (open(from, raw[n])) { far = n; break; } out.push(raw[far]); from = raw[far]; k = far + 1; }
      return out;
    }

    const others = (m, player) => [...list.filter((o) => o !== m && !o.gone), ...(player ? [player] : [])];
    const taken = (m, p, k = 1.3) => list.some((o) => o !== m && !o.gone && ((o.target && gap(o.target.x, o.target.y, p.x, p.y) < k) || (o.state !== "walk" && gap(o.x, o.y, p.x, p.y) < k) || (gap(o.home.x, o.home.y, p.x, p.y) < 1.1)));
    function rest(m, a, b) { m.state = "idle"; m.t = span(a, b); m.path = []; m.target = null; m.walk = 0; m.block = 0; m.tries = 0; m.speed = SPEED; }
    function drop(m) { m.job = null; m.carry = null; }
    function go(m, p, path, speed = SPEED) { m.state = "walk"; m.target = p; m.path = path; m.speed = speed; m.block = 0; m.tries = 0; }

    const role = (m) => (m.spot === "entrance" && list.filter((o) => !o.gone).length <= 2 ? "solo" : m.spot);
    // 仕事を1つ選ぶ。同じ仕事は続けず、同じ席に2人は行かない
    function plan(m, world) {
      const w = JOBS[role(m)]; if (!w) return null;
      if (m.stroll) { m.stroll = false; return { kind: "wander", i: 0, steps: [] }; }  // うまくいかなかったら、気分を変えて少し歩く
      const busy = (seat) => list.some((o) => o !== m && !o.gone && o.job?.seat === seat);
      const seats = world.list.filter((g) => !g.leave && g.alpha > 0.9 && !busy(g.seat) && g.seat !== m.lastSeat).map((g) => g.seat);
      const dirty = world.dirty.map((d) => d.seat).filter((i) => !busy(i));
      const empty = serveAt.map((_, i) => i).filter((i) => !busy(i) && i !== m.lastSeat && !world.list.some((g) => g.seat === i));
      const kitchen = list.filter((o) => o !== m && !o.gone && o.job?.kitchen).length < 2;  // 厨房前の通路は2人まで
      const can = { serve: seats.length, deliver: seats.length && kitchen, bus: dirty.length || empty.length, wander: 1, idle: 1 };
      const kinds = Object.keys(w).filter((k) => can[k] && k !== m.lastKind);
      let q = rnd() * kinds.reduce((a, k) => a + w[k], 0), kind = kinds.at(-1);
      for (const k of kinds) if ((q -= w[k]) < 0) { kind = k; break; }
      if (kind !== "bus" && dirty.length && kitchen && m.lastKind !== "bus" && rnd() < 0.25) kind = "bus";  // 食器が残っていたら気づきやすい
      m.lastKind = kind;
      const pick = (a) => a[Math.floor(rnd() * a.length)];
      if (kind === "serve") { const seat = pick(seats); return { kind, seat, i: 0, steps: [{ at: [serveAt[seat]], act: "table_serving", t: [6, 12], on: "serve" }] }; }
      if (kind === "deliver") {
        const seat = pick(seats), item = pick(["drink", "omurice", "parfait"]);
        return { kind, seat, item, kitchen: true, i: 0, steps: [{ at: pickup, act: "kitchen_counter", t: [3, 6], take: item }, { at: [serveAt[seat]], act: "delivery", t: [4, 8], on: "deliver" }] };
      }
      if (kind === "bus") {
        const used = dirty.length > 0 && kitchen, seat = pick(used ? dirty : empty.length ? empty : dirty);
        const steps = [{ at: [tableAt[seat]], act: "bussing", t: [4, 8], after: used ? "clear" : "wiped" }];
        if (used) steps.push({ at: pickup, act: "bussing", t: [1.5, 3], end: true });
        return { kind, seat, kitchen: used, i: 0, steps };
      }
      return { kind, i: 0, steps: [] };
    }
    // 仕事の次の行き先へ向かう。行けなければ、少し待ってからやり直し、3回でやめる
    function work(m, player) {
      const st = m.job.steps[m.job.i];
      for (const p of st.at) {
        if (taken(m, p, 1.12) || gap(p.x, p.y, player.x, player.y) < 1.3) continue;
        const path = route(m, p.x, p.y, others(m, player).filter((o) => o.state !== "walk"));
        if (path) { m.act = st.act; return go(m, p, path); }
      }
      if ((m.job.fail = (m.job.fail || 0) + 1) > (m.job.kitchen ? 8 : 4)) { api.why[m.job.kind + m.job.i] = (api.why[m.job.kind + m.job.i] || 0) + 1; drop(m); m.stroll = true; }
      rest(m, 0.8, 2);
    }

    function choose(m, player, world) {
      if (world && m.job) {  // 今の用事を終えて、次へ
        const st = m.job.steps[m.job.i];
        if (m.job.there) {
          m.job.there = false; m.job.fail = 0;
          if (st.take) m.carry = st.take;
          if (st.end) m.carry = null;
          if (st.after === "clear" && world.clear(m.job.seat)) m.carry = "empty";
          if (st.after) world.event?.(m, st.after);
          m.job.i++;
          if (m.job.steps[m.job.i]?.end && !m.carry) m.job.i++;
        }
        const next = m.job.steps[m.job.i], guest = world.list.some((g) => g.seat === m.job.seat && !g.leave);
        if (next && !(next.on && !guest)) return work(m, player);
        m.lastSeat = m.job.seat; drop(m);
      }
      m.act = null;
      if (world && !m.toHome && m.spot !== "register") {
        const job = plan(m, world);
        if (job?.steps.length) { m.job = job; return work(m, player); }
        if (job?.kind === "idle") { if (gap(m.x, m.y, m.home.x, m.home.y) < 0.6) return rest(m, 4, 9); m.toHome = true; }
        else if (job) m.act = "wander";
      }
      if (m.spot === "register") {  // カウンターの中で、左右に少しだけ
        const x = m.home.x + span(-9, 9); return go(m, { x, y: m.home.y, face: rnd() < 0.8 ? "down" : rnd() < 0.5 ? "left" : "right" }, [[x, m.home.y]], 40);
      }
      const atHome = gap(m.x, m.y, m.home.x, m.home.y) < 0.6;
      let pts = m.toHome || (!atHome && m.act !== "wander" && rnd() < HOME[m.spot]) ? [m.home]
        : map.roam[AREA[m.id] ?? AREA[m.spot]].filter((p) => gap(p.x, p.y, m.x, m.y) > 1 && p !== m.lastPoint && !pickup.includes(p) && !taken(m, p) && gap(p.x, p.y, player.x, player.y) > 1.5);
      if (pts.length > 1) {  // 近い場所を選びやすくし、たまに遠くへ行く
        pts = pts.map((p) => [p, Math.hypot(p.x - m.x, p.y - m.y) * span(0.6, 1.6)]).sort((a, b) => a[1] - b[1]).map((a) => a[0]);
        if (rnd() < 0.2) pts.unshift(pts[Math.floor(rnd() * pts.length)]);
      }
      for (const p of pts.slice(0, 3)) {
        const path = route(m, p.x, p.y) && (route(m, p.x, p.y, others(m, player).filter((o) => o.state !== "walk")) || null);
        if (path) { m.lastPoint = p; return go(m, p, path); }
      }
      // どこも空いていなければ、その場から少しだけ動く
      for (let i = 0; i < 6; i++) {
        const a = rnd() * 6.283, d = span(35, 70), p = { x: m.x + Math.cos(a) * d, y: m.y + Math.sin(a) * d * 0.7 };
        if (!clear(p.x, p.y) || taken(m, p)) continue;
        const path = route(m, p.x, p.y, others(m, player));
        if (path && path.length < 3) return go(m, p, path);
      }
      rest(m, 1.5, 3);
    }

    function move(m, dt, player, world) {
      if (!m.path.length) {
        const f = m.target?.face; if (m.target === m.home) { m.toHome = false; m.act = null; }
        m.dir = f || "down";
        const st = m.speed !== HURRY && m.job?.steps[m.job.i];
        if (!st) return rest(m, ...(m.job ? [0.5, 1.5] : [4, 12]));
        m.job.there = true; rest(m, ...st.t);
        if (st.on) { if (st.on === "deliver") { world.serve(m.job.seat, m.carry); m.carry = null; } world.event?.(m, st.on); }
        return;
      }
      const [tx, ty] = m.path[0], d = Math.hypot(tx - m.x, ty - m.y), s = Math.min(d, m.speed * dt);
      if (d < 0.5) { m.path.shift(); return; }
      const dx = (tx - m.x) / d, dy = (ty - m.y) / d, nx = m.x + dx * s, ny = m.y + dy * s;
      const wall = others(m, m.spot === "register" ? null : player).find((o) => { const g = gap(nx, ny, o.x, o.y); return g < 1 && g < gap(m.x, m.y, o.x, o.y); });
      if (!wall) {
        m.x = nx; m.y = ny; m.walk += dt * (m.speed / 200); m.block = Math.max(0, m.block - dt * 0.5);
        m.dir = root.CafeControls.facing(dx, dy, m.dir); return;
      }
      m.walk = 0; m.block += dt;
      // 0.5秒ほど待つ → 別の道 → だめなら、その行動をやめる。待つ長さを人ごとに変え、片方だけがゆずるようにする
      if (m.block < 0.4 + m.rank * 0.25) return;
      const path = m.tries++ < 3 && m.target && route(m, m.target.x, m.target.y, others(m, player));
      if (path) { m.path = path; m.block = 0; } else { if (m.job && (m.job.fail = (m.job.fail || 0) + 1) > 5) { api.why["block" + m.job.kind] = (api.why["block" + m.job.kind] || 0) + 1; drop(m); m.stroll = true; } rest(m, 0.8, 2.5); }
    }

    const api = {
      why: {}, list, grid, gw, gh, clear, route,
      // 出勤中の人たちに合わせる。残っている人は今の場所のまま、新しい持ち場へ歩いて向かう
      sync(placed, player, first) {
        for (const m of list) if (!placed.some((p) => p.name === m.name)) m.gone = true;
        placed.forEach((p, i) => {
          const home = { x: p.x, y: p.y, face: "down" }, m = list.find((o) => o.name === p.name && !o.gone);
          if (!m) {
            const n = { ...p, home, state: "idle", dir: "down", path: [], target: null, walk: 0, block: 0, tries: 0, speed: SPEED, t: span(1, 7), alpha: first ? 1 : 0, rank: i % 5, lastPoint: null };
            list.push(n); if (!first) this.appear(n, player);
          } else {
            const moved = m.id !== p.id, counter = moved && (m.spot === "register" || p.spot === "register");
            Object.assign(m, { ...p, x: m.x, y: m.y, home, rank: i % 5 });
            if (counter) { m.jump = true; drop(m); m.act = null; m.path = []; m.target = null; m.state = "idle"; m.walk = 0; m.t = 1; }  // カウンターには出入り口がないので、ふわっと入れ替わる
            else if (moved) { m.toHome = true; if (m.state === "idle") m.t = Math.min(m.t, span(0.5, 6)); }
          }
        });
      },
      // 誰とも重ならない場所に現れる
      appear(m, player) {
        const ok = (x, y) => others(m, m.spot === "register" ? null : player).every((o) => gap(x, y, o.x, o.y) >= 1.1);
        if (ok(m.home.x, m.home.y)) { m.x = m.home.x; m.y = m.home.y; return true; }
        let best = 1e9, at = null;
        for (let k = 0; k < grid.length; k++) if (grid[k]) { const x = (k % gw) * CELL, y = ((k / gw) | 0) * CELL, d = Math.hypot(x - m.home.x, y - m.home.y); if (d < best && ok(x, y)) { best = d; at = [x, y]; } }
        if (at && m.spot !== "register") { [m.x, m.y] = at; m.toHome = true; return true; }
        return false;
      },
      // held: 話している・ご主人様が向かってきている相手。その間は立ち止まる
      update(dt, player, held, world = null) {
        for (let i = list.length - 1; i >= 0; i--) {
          const m = list[i];
          if (m.gone) { m.walk = 0; if ((m.alpha -= dt * 2) <= 0) list.splice(i, 1); continue; }
          if (m === held) { m.walk = 0; continue; }
          if (m.jump) { m.walk = 0; if ((m.alpha -= dt * 2.5) <= 0) { m.alpha = 0; if (this.appear(m, player)) { m.jump = false; m.dir = "down"; } } continue; }
          if (m.alpha < 1) m.alpha = Math.min(1, m.alpha + dt * 2.5);
          if (m.state === "walk") move(m, dt, player, world);
          else if ((m.t -= dt) <= 0) choose(m, player, world);
          else if (!m.job && m.t > 2 && rnd() < dt * 0.08) m.dir = ["down", "down", "left", "right"][Math.floor(rnd() * 4)];
        }
      },
      // 今の行動に合うセリフの種類
      actOf: (m) => (m.carry && m.carry !== "empty" ? "delivery" : m.act || (m.spot === "table_serving" || m.spot === "bussing" ? "wander" : m.spot)),
      // ご主人様に押され続けたら、進む向きの横へよける
      nudge(m, player, dx, dy) {
        if (m.spot === "register" || m.speed === HURRY) return;
        const away = others(m, player); let best = -1e9, at = null;
        for (let r = 30; r <= 110; r += 20) for (let a = 0; a < 16; a++) {
          const x = m.x + Math.cos((a * Math.PI) / 8) * r, y = m.y + Math.sin((a * Math.PI) / 8) * r * 0.8;
          if (!clear(x, y) || away.some((o) => gap(x, y, o.x, o.y) < 1.15)) continue;
          const side = Math.abs((x - player.x) * dy - (y - player.y) * dx), score = Math.min(side, 60) - r * 0.35;
          if (score > best) { const path = route(m, x, y, away); if (path && path.length < 4) { best = score; at = [{ x, y, face: null }, path]; } }
        }
        if (at) { if (m.job) m.job.there = false; go(m, at[0], at[1], HURRY); }
      },
    };
    return api;
  }
  root.CafeStaff = { create, gap };
})(globalThis);

// お客さん（演出）。人数を決め、画面の外で少しずつ入れ替える
(function (root) {
  const span = (rnd, a, b) => a + rnd() * (b - a);
  // お日様 2〜3人、お月様 3〜5人。メイドが1人のときは2人まで、閉店中は0人
  function want(now, staff, seed) {
    if (!staff) return 0;
    const h = new Date(now).getHours(), night = h >= 17 || h < 5, n = night ? 3 + (seed % 3) : 2 + (seed % 2);
    return staff === 1 ? Math.min(2, n) : n;
  }
  function create(seats, rnd = Math.random) {
    const list = [], dirty = []; let last = 0;  // dirty: お客さんが帰ったあとに残った食器
    function add(now) {
      const free = seats.map((s, i) => i).filter((i) => !list.some((g) => g.seat === i) && !dirty.some((d) => d.seat === i));
      // 同じ机に向かい合わせや隣り合わせで固まらないよう、離れた席を選びやすくする
      const far = (i) => Math.min(999, ...list.map((g) => Math.hypot(seats[g.seat].x - seats[i].x, seats[g.seat].y - seats[i].y))) * span(rnd, 0.4, 1);
      const seat = free.map((i) => [i, far(i)]).sort((a, b) => b[1] - a[1])[0]?.[0]; if (seat === undefined) return null;
      const used = list.map((g) => g.look), looks = [0, 1, 2, 3].filter((l) => !used.includes(l)), pool = looks.length ? looks : [0, 1, 2, 3];
      const g = { seat, look: pool[Math.floor(rnd() * pool.length)], item: ["drink", "omurice", "parfait"][Math.floor(rnd() * 3)], until: now + span(rnd, 20, 30) * 60000, phase: rnd() * 20, alpha: 0 };
      list.push(g); return g;
    }
    return {
      list, dirty,
      serve(seat, item) { const g = list.find((x) => x.seat === seat); if (g && item) { g.item = item; g.pop = 1; } },
      clear(seat) { const i = dirty.findIndex((d) => d.seat === seat); if (i >= 0) dirty.splice(i, 1); return i >= 0; },
      // seen(席): 画面に見えているか。見えている間は入れ替えない（3分過ぎたら、ふわっと替える）
      sync(now, count, seen = () => false, busy = () => false) {
        if (Math.abs(now - last) > 40 * 60000 && last) list.length = dirty.length = 0;  // 長く閉じていたときは最初から
        const first = !list.length; last = now;
        if (!count) { list.length = dirty.length = 0; return; }
        for (let i = dirty.length - 1; i >= 0; i--) if (now > dirty[i].until && !busy(dirty[i].seat)) dirty.splice(i, 1);
        for (const g of list) if (now >= g.until && !busy(g.seat) && (!seen(seats[g.seat]) || now >= g.until + 180000)) g.leave = true;
        const stay = list.filter((g) => !g.leave);
        if (stay.length > count) { const g = stay.find((x) => !seen(seats[x.seat]) && !busy(x.seat)); if (g) g.leave = true; }
        for (let n = list.filter((g) => !g.leave).length; n < count; n++) { const g = add(now); if (g && first) { g.alpha = 1; g.until -= rnd() * 15 * 60000; } }
      },
      update(dt) { for (let i = list.length - 1; i >= 0; i--) { const g = list[i]; g.alpha += (g.leave ? -1 : 1) * dt * 1.5; if (g.alpha > 1) g.alpha = 1; if (g.pop) g.pop = Math.max(0, g.pop - dt * 3); if (g.alpha <= 0 && g.leave) { list.splice(i, 1); if (dirty.length < 3) dirty.push({ seat: g.seat, until: last + 6 * 60000 }); } } },
    };
  }
  root.CafeGuests = { want, create };
})(globalThis);

// エモートとミニ吹き出し。うるさくならないよう、同時に2つまで・同じ人は10秒以上あける
(function (root) {
  const ICON = 1.5, TEXT = 2.5, WAIT = 10, MAX = 2;
  const TEXTS = { serve: ["おいしくな〜れ♪", "萌え萌えきゅん♡", "ゆっくりしてね♪", "かんぱ〜い♪"], deliver: ["お待たせしました♪", "どうぞ〜♪"] };
  const ICONS = { serve: ["heart", "chat", "sparkle"], deliver: ["sparkle", "heart"], wiped: ["sparkle"], clear: ["sparkle"] };
  function create(rnd = Math.random) {
    const list = [], pick = (a) => a[Math.floor(rnd() * a.length)]; let now = 0;
    return {
      list,
      add(m, kind) {
        if (list.length >= MAX || now < (m.quiet ?? 0) || !ICONS[kind]) return null;
        if (kind === "wiped" && rnd() < 0.7) return null;  // 片付けは控えめに
        const text = TEXTS[kind] && rnd() < 1 / 3 ? pick(TEXTS[kind]) : null, life = text ? TEXT : ICON;
        const e = { m, text, icon: text ? null : pick(ICONS[kind]), life, t: 0 };
        m.quiet = now + life + WAIT; list.push(e); return e;
      },
      update(dt) { now += dt; for (let i = list.length - 1; i >= 0; i--) if ((list[i].t += dt) >= list[i].life || list[i].m.gone) list.splice(i, 1); },
      clear() { list.length = 0; },
    };
  }
  root.CafeEmotes = { create, TEXTS };
})(globalThis);
