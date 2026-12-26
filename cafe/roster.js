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
    // 種別ごとに1か所ずつ先に埋める。持ち場はどれもホール側にある（レジは会計のときだけ入る）
    const types = ["entrance", "table_serving", "kitchen_counter", "bussing"];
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
  const HOME = { entrance: 0.5, kitchen_counter: 0.25, table_serving: 0.3, bussing: 0.25 };  // 持ち場に戻る割合
  // 担当ごとの、行動の選ばれやすさ。左の通路（厨房・お手洗い側）へは、料理と食器の用事でだけ行く
  const JOBS = {
    entrance: { serve: 20, deliver: 8, bus: 12, wander: 25, idle: 35 },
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
    const list = [], visitors = [];  // visitors: 歩いて来店・退店しているお客さん
    const span = (a, b) => a + rnd() * (b - a);
    const DOOR = { ...map.door, thru: true }, TILL = map.register, STAGE = map.stage;
    // 席ごとの立ち位置：お客さんの横（通路側）と、机の手前
    const serveAt = map.seats.map((s) => (s.at ? { x: s.at[0], y: s.at[1], face: "right" } : s.dir === "left" ? { x: s.x + 54, y: s.y - 4, face: "left" } : { x: s.x - 52, y: s.y - 4, face: "right" }));
    const tableAt = map.seats.map((s, i) => (s.at ? serveAt[i] : s.wipe ? { x: s.wipe[0], y: s.wipe[1], face: "up" } : { x: s.table[0] + s.table[2] / 2, y: s.table[1] + 127, face: "up" }));
    // お絵描きの立ち位置：机の手前で、オムライスに重ならない側。奥の机（手が届かない）は null
    const drawAt = map.seats.map((s, i) => { const [x, y, w] = s.table; return s.at ? serveAt[i] : s.wipe && s.wipe[1] - y > 140 ? null : { x: s.dir === "left" ? x + w - 62 : x + 62, y: y + 127, face: "up" }; });
    const pickup = map.pickup;  // 厨房の受け渡し口の前

    const straight = (ax, ay, bx, by, k) => { const n = Math.ceil(Math.hypot(bx - ax, by - ay) / k) || 1; for (let i = 0; i <= n; i++) if (!clear(ax + ((bx - ax) * i) / n, ay + ((by - ay) * i) / n)) return false; return true; };
    // 今いる場所から (tx,ty) への道。avoid の人たちは避ける。届かなければ null
    // 入り口とホールをつなぐ細い通路は、行きと帰りで通る側を分けて、鉢合わせで詰まらないようにする
    function route(m, tx, ty, avoid = []) {
      const L = map.lane, east = m.x < L.x0 && tx > L.x1, west = m.x > L.x1 && tx < L.x0;
      if (east || west) {
        const y = east ? L.east : L.west, [a, b] = east ? [L.x0, L.x1] : [L.x1, L.x0];
        if (!avoid.some((o) => o.x > L.x0 - 40 && o.x < L.x1 + 40 && gap(Math.max(L.x0, Math.min(L.x1, o.x)), y, o.x, o.y) < 1.08)) {
          const p = path(m, a, y, avoid), q = p && path({ x: b, y }, tx, ty, avoid);
          if (q) return [...p, [b, y], ...q];
        }
      }
      return path(m, tx, ty, avoid);
    }
    function path(m, tx, ty, avoid) {
      // すでに近くにいる相手からは、今より近づかなければ離れていける
      const near = avoid.map((o) => [o, Math.min(1.08, gap(m.x, m.y, o.x, o.y) * 0.99)]), hit = (x, y) => near.some(([o, k]) => gap(x, y, o.x, o.y) < k);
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

    // 席に着く・舞台を下りる途中は、見た目の位置ではなく hold（足元の場所取り）で当たりを見る
    const body = (o) => o.hold || o, here = (o) => !o.gone && !o.wait, walkers = (m) => [...list, ...visitors].filter((o) => o !== m && here(o));
    const others = (m, player) => [...walkers(m).map(body), ...(player ? [player] : [])];
    const taken = (m, p, k = 1.3) => walkers(m).some((o) => (o.target && gap(o.target.x, o.target.y, p.x, p.y) < k) || (o.state !== "walk" && gap(body(o).x, body(o).y, p.x, p.y) < k) || (o.home && gap(o.home.x, o.home.y, p.x, p.y) < 1.1));
    function rest(m, a, b) { m.state = "idle"; m.t = span(a, b); m.path = []; m.target = null; m.walk = 0; m.block = 0; m.tries = 0; m.ghost = 0; m.speed = SPEED; }
    function drop(m) { m.job = null; m.carry = null; }
    function go(m, p, path, speed = SPEED) { m.state = "walk"; m.target = p; m.path = path; m.speed = speed; m.block = 0; m.tries = 0; }

    // p に立ち止まっている人がいるか
    const occupied = (m, p, player) => !p.thru && others(m, player).some((o) => o.state !== "walk" && gap(p.x, p.y, o.x, o.y) < 1);
    const role = (m) => (m.spot === "entrance" && list.filter((o) => !o.gone && !o.leaving).length <= 2 ? "solo" : m.spot);
    // 仕事を1つ選ぶ。同じ仕事は続けず、同じ席に2人は行かない
    function plan(m, world) {
      const w = JOBS[role(m)]; if (!w) return null;
      if (m.stroll) { m.stroll = false; return { kind: "wander", i: 0, steps: [] }; }  // うまくいかなかったら、気分を変えて少し歩く
      const busy = (seat) => list.some((o) => o !== m && !o.gone && o.job?.seat === seat);
      const waiting = (seat) => world.list.some((g) => g.seat === seat && !g.item);  // 注文した物がまだ来ていない席
      const seats = world.list.filter((g) => !g.leave && !g.coming && g.alpha > 0.9 && !busy(g.seat) && g.seat !== m.lastSeat).map((g) => g.seat);
      const dirty = world.dirty.map((d) => d.seat).filter((i) => !busy(i));
      const empty = serveAt.map((_, i) => i).filter((i) => !busy(i) && i !== m.lastSeat && !world.list.some((g) => g.seat === i));
      const kitchen = list.filter((o) => o !== m && !o.gone && o.job?.kitchen).length < 2;  // 厨房前の通路は2人まで
      const can = { serve: seats.length, deliver: seats.length && kitchen, bus: dirty.length || empty.length, wander: 1, idle: 1 };
      const kinds = Object.keys(w).filter((k) => can[k] && k !== m.lastKind);
      let q = rnd() * kinds.reduce((a, k) => a + w[k], 0), kind = kinds.at(-1);
      for (const k of kinds) if ((q -= w[k]) < 0) { kind = k; break; }
      if (kind !== "bus" && dirty.length && kitchen && m.lastKind !== "bus" && rnd() < 0.25) kind = "bus";  // 食器が残っていたら気づきやすい
      if (kind !== "deliver" && can.deliver && seats.some(waiting) && rnd() < 0.5) kind = "deliver";
      m.lastKind = kind;
      const pick = (a) => a[Math.floor(rnd() * a.length)];
      if (kind === "serve") { const seat = pick(seats); return { kind, seat, i: 0, steps: [{ at: [serveAt[seat]], act: "table_serving", t: [6, 12], on: "serve" }] }; }
      if (kind === "deliver") {
        const hungry = seats.filter(waiting), seat = pick(hungry.length ? hungry : seats), item = pick(["omurice", "omurice", "drink", "parfait"]);
        const draw = item === "omurice" && drawAt[seat];  // 置いたあと、そのままケチャップでお絵描きする
        return { kind, seat, item, kitchen: true, i: 0, steps: [{ at: pickup, act: "kitchen_counter", t: [3, 6], take: item }, { at: [draw || serveAt[seat]], act: "delivery", t: draw ? [1.2, 2] : [4, 8], on: "deliver" }, ...(draw ? [{ stay: true, act: "drawing", t: [4, 6], on: "draw" }] : [])] };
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
        const path = route(m, p.x, p.y, others(m, player).filter((o) => o.state !== "walk")) || route(m, p.x, p.y);  // 人で道がふさがっていても、すれ違いながら行く
        if (path) { m.act = st.act; return go(m, p, path); }
      }
      if ((m.job.fail = (m.job.fail || 0) + 1) > (m.job.kitchen ? 8 : 4)) { api.why[m.job.kind + m.job.i] = (api.why[m.job.kind + m.job.i] || 0) + 1; drop(m); m.stroll = true; }
      rest(m, 0.8, 2);
    }

    // 描き終わり。会話中でも、時間が来たら絵がつく
    function drawn(m, world) { if (!m.job?.done && m.act === "drawing") { m.job.done = true; world.draw(m.job.seat); world.event?.(m, "drawn"); } }
    function choose(m, player, world) {
      if (world && m.job) {  // 今の用事を終えて、次へ
        const st = m.job.steps[m.job.i];
        if (m.job.there) {
          m.job.there = false; m.job.fail = 0;
          if (st.stay) drawn(m, world);
          if (st.take) m.carry = st.take;
          if (st.end) m.carry = null;
          if (st.after === "clear" && world.clear(m.job.seat)) m.carry = "empty";
          if (st.after) world.event?.(m, st.after);
          m.job.i++;
          if (m.job.steps[m.job.i]?.end && !m.carry) m.job.i++;
        }
        const next = m.job.steps[m.job.i], guest = world.list.some((g) => g.seat === m.job.seat && !g.leave && g.alpha > 0.9);
        if (next?.stay && guest) {  // その場で続ける。同時に描くのは2組まで
          if (list.filter((o) => o.act === "drawing" && !o.gone).length >= 2) return rest(m, 0.5, 1);
          m.act = next.act; m.job.there = true; world.event?.(m, next.on); return rest(m, ...next.t);
        }
        if (next && !(next.on && !guest)) return work(m, player);
        m.lastSeat = m.job.seat; drop(m);
      }
      m.act = null;
      if (api.live?.phase === "on" && !m.toHome) {  // 本番中は新しい用事を始めず、その場で見守る。左の通路にいたら、ホールへ戻る
        if (m.x > 604) { m.act = "watch"; m.dir = api.toStage(m); return rest(m, 1, 2); }
        m.toHome = true;
      }
      if (world && !m.toHome) {
        const job = plan(m, world);
        if (job?.steps.length) { m.job = job; return work(m, player); }
        if (job?.kind === "idle") { if (gap(m.x, m.y, m.home.x, m.home.y) < 0.6) return rest(m, 4, 9); m.toHome = true; }
        else if (job) m.act = "wander";
      }
      const atHome = gap(m.x, m.y, m.home.x, m.home.y) < 0.6;
      let pts = m.toHome || (!atHome && m.act !== "wander" && rnd() < HOME[m.spot]) ? [m.home]
        : map.roam[m.spot === "entrance" && role(m) !== "solo" ? "front" : "hall"].filter((p) => gap(p.x, p.y, m.x, m.y) > 1 && p !== m.lastPoint && !taken(m, p) && gap(p.x, p.y, player.x, player.y) > 1.5);
      if (pts.length > 1) {  // 近い場所を選びやすくし、たまに遠くへ行く
        pts = pts.map((p) => [p, Math.hypot(p.x - m.x, p.y - m.y) * span(0.6, 1.6)]).sort((a, b) => a[1] - b[1]).map((a) => a[0]);
        if (rnd() < 0.2) pts.unshift(pts[Math.floor(rnd() * pts.length)]);
      }
      for (const p of pts.slice(0, 3)) {
        const path = route(m, p.x, p.y, others(m, player).filter((o) => o.state !== "walk")) || route(m, p.x, p.y);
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
        // すり抜けた先に人が立っていたら、そこには止まらずに行き先を変える
        if (!m.g && !m.leaving && !m.show && !m.tamb && !m.till && others(m, player).some((o) => o.state !== "walk" && gap(m.x, m.y, o.x, o.y) < 0.95)) { drop(m); m.act = null; m.stroll = true; return rest(m, 0.1, 0.4); }
        const st = m.speed !== HURRY && m.job?.steps[m.job.i];
        if (!st) return rest(m, ...(m.job || (m.speed === HURRY && m.x < 604 && m.y < 1250) ? [0.5, 1.5] : [4, 12]));  // 左の細い通路でよけたときは、長居しない
        m.job.there = true; rest(m, ...st.t);
        if (st.on) { if (st.on === "deliver") { world.serve(m.job.seat, m.carry, !m.job.steps[m.job.i + 1]?.stay); m.carry = null; } world.event?.(m, st.on); }
        return;
      }
      const [tx, ty] = m.path[0], d = Math.hypot(tx - m.x, ty - m.y), s = Math.min(d, m.speed * dt);
      if (d < 0.5) { m.path.shift(); return; }
      const dx = (tx - m.x) / d, dy = (ty - m.y) / d, nx = m.x + dx * s, ny = m.y + dy * s;
      const foes = others(m, player);
      if (m.ghost && (m.ghost -= dt) <= 0) m.ghost = foes.some((o) => gap(m.x, m.y, o.x, o.y) < 1) ? 0.05 : 0;  // 重なりが解けるまで続ける
      const wall = !m.ghost && foes.find((o) => { const g = gap(nx, ny, o.x, o.y); return g < 1 && g < gap(m.x, m.y, o.x, o.y); });
      if (!wall) {
        m.x = nx; m.y = ny; m.walk += dt * (m.speed / 200); m.block = Math.max(0, m.block - dt * 0.5);
        m.dir = root.CafeControls.facing(dx, dy, m.dir); return;
      }
      m.walk = 0; m.block += dt;
      // 少し待つ → 一度だけ別の道 → それでもだめなら、すり抜けて進む（家具は抜けない）。待つ長さは人ごとに変える
      if (m.block < 0.3 + m.rank * 0.08) return;
      const path = m.tries++ < 1 && m.target && route(m, m.target.x, m.target.y, foes);
      if (path) { m.path = path; m.block = 0; return; }
      if (m.target && !occupied(m, m.target, player)) { m.ghost = 0.6; m.block = 0; m.tries = 0; return; }
      // 行き先に人が立っているときは、少し待って選び直す
      if (m.job && (m.job.fail = (m.job.fail || 0) + 1) > 5) { api.why["block" + m.job.kind] = (api.why["block" + m.job.kind] || 0) + 1; drop(m); m.stroll = true; }
      rest(m, 0.8, 2);
    }

    // p まで歩く。着いたら true。じゃまが入っても、少し待って何度でも向かい直す
    // near: 行き先に人が立っているとき、ここまで近づけば着いたことにする
    function seek(m, p, dt, player, world, speed, near = 0) {
      if (near && Math.hypot(m.x - p.x, m.y - p.y) < near && occupied(m, p, player) && !m.ghost) { rest(m, 0, 0); return true; }
      if (m.state === "walk") { move(m, dt, player, world); return false; }
      if (Math.hypot(m.x - p.x, m.y - p.y) < 4) return true;
      if ((m.t = Math.min(m.t, 1.5) - dt) > 0) return false;
      const wall = others(m, player).filter((o) => o.state !== "walk");
      const way = route(m, p.x, p.y, wall) || route(m, p.x, p.y);
      if (way) go(m, p, way, speed); else rest(m, 0.6, 1.5);
      return false;
    }
    // 床の外（椅子・舞台の階段）を、まっすぐ動かす
    function glide(m, x, y, speed, dt) {
      const d = Math.hypot(x - m.x, y - m.y), s = speed * dt;
      if (d <= s) { m.x = x; m.y = y; m.walk = 0; return true; }
      m.dir = root.CafeControls.facing(x - m.x, y - m.y, m.dir); m.x += ((x - m.x) / d) * s; m.y += ((y - m.y) / d) * s; m.walk += dt * 0.6; return false;
    }
    // 動けない時間が長いか。ご主人様が道をふさいでいても、いつまでも残らないようにする
    function stuck(m, x, y, dt) { m.stay = Math.hypot(m.x - x, m.y - y) < 0.01 ? (m.stay || 0) + dt : 0; return m.stay > 25; }
    // 入り口：前の人が進み、出ていく人が近くにいないときに1人ずつ入る
    let doorT = 0;
    const doorFree = (player) => doorT <= 0 && gap(DOOR.x, DOOR.y, player.x, player.y) >= 1.3 && walkers(null).every((o) => gap(DOOR.x, DOOR.y, body(o).x, body(o).y) >= 1.8 && !((o.leaving || o.mode === "out") && Math.hypot(o.x - DOOR.x, o.y - DOOR.y) < 220));
    const doorShut = (m, player, dt) => (m.waitT = (m.waitT || 0) + dt) > (gap(DOOR.x, DOOR.y, player.x, player.y) < 1.3 ? 10 : 60);
    function comeIn(m) { m.wait = false; m.x = DOOR.x; m.y = DOOR.y; m.dir = "up"; m.alpha = 0; doorT = 0.8; }

    // 退勤：用事をやめて、入り口から帰る
    function leave(m) {
      if (m.wait) { m.gone = true; return; }
      const inside = m.till && m.till.phase !== "go";
      m.leaving = true; m.till = null; m.toHome = m.stroll = false; m.spot = "leave"; m.home = null; m.stay = 0; drop(m); m.act = null;
      m.tamb = null; m.hop = 0;
      if (m.show?.phase === "go") endShow(m); else if (m.show) m.show.quit = true;
      if (!m.show) rest(m, 0.3, 1.5);
      if (inside) { m.jump = true; m.jumpTo = TILL.side; }
    }
    // レジ：ふだんは誰もいない。会計のお客さんが席を立ったら、手の空いた近い人が入る。3人以上のときは、たまに整理にも寄る
    const due = () => visitors.filter((v) => v.due && !v.gone && !v.wait);
    function endTill(m) { m.till = null; m.act = null; rest(m, 0.5, 1.5); m.toHome = true; }
    function callTill(dt, held) {
      const on = list.filter((m) => here(m) && !m.leaving);
      if (on.some((m) => m.till)) return;
      const need = due().length > 0;
      if (!need && ((api.nextTidy -= dt) > 0 || on.length < 3)) return;
      const ok = on.filter((m) => m !== held && !m.show && !m.tamb && !m.jump && m.coming === undefined && !(m.noTill > 0));
      let c = ok.filter((m) => !m.job);
      if (!c.length && visitors.some((v) => v.at && v.payT > 4)) c = ok.filter((m) => !m.carry && m.act !== "drawing");  // みんな忙しいときは、手ぶらの人が用事を切り上げる
      if (!c.length) return;
      const far = (m) => Math.hypot(m.x - TILL.side.x, m.y - TILL.side.y), m = c.reduce((a, b) => (far(b) < far(a) ? b : a));
      drop(m); rest(m, 0, 0); m.toHome = m.stroll = false; m.act = "register"; m.till = { phase: "go", t: 0, tidy: need ? 0 : span(8, 15), idle: 0, v: null };
      if (!need) api.nextTidy = span(240, 420);
    }
    function till(m, dt, player, held, world) {
      const q = m.till; q.t += dt;
      if (q.phase === "go") {  // カウンターには出入り口の絵がないので、横まで歩いて、ふわっと中に入る
        if (m === held) return;
        const ox = m.x, oy = m.y;
        if (seek(m, TILL.side, dt, player, world, 150, 70)) { q.phase = "enter"; m.target = null; }
        else { m.stay = Math.hypot(m.x - ox, m.y - oy) < 0.01 ? (m.stay || 0) + dt : 0; if (m.stay > 8 || q.t > 40) { m.stay = 0; m.noTill = 30; endTill(m); } }  // 動けないので、ほかの人にまかせる
      } else if (q.phase === "enter") {
        if ((m.alpha -= dt * 4) <= 0) { m.alpha = 0; m.x = TILL.in.x; m.y = TILL.in.y; m.dir = "down"; q.phase = "in"; }
      } else if (q.phase === "in") {
        m.alpha = Math.min(1, m.alpha + dt * 4); m.dir = "down"; m.walk = 0;
        if (q.v && (q.v.gone || !q.v.due)) q.v = null;
        if (!q.v && (q.v = visitors.find((v) => v.at && v.due && !v.gone) || null)) q.pay = span(3, 5);
        if (q.v) { q.idle = 0; if ((q.pay -= dt) <= 0) { q.v.due = q.v.at = false; q.v = null; world?.event?.(m, "paid"); } }
        else if (q.tidy > 0) q.tidy -= dt;
        else if (due().length || m === held) q.idle = 0;
        else if ((q.idle += dt) > 1.5) q.phase = "exit";
      } else if ((m.alpha -= dt * 4) <= 0) { m.alpha = 0; api.appear(m, player, TILL.side); endTill(m); }
    }
    // ライブ：集合（gather）→ 本番（on）→ おじぎして下りる（end）。出演1〜2人とタンバリン1人。人数は、そのときのメイドの数で決める
    const LIVE = { 1: { stars: 1, tamb: 0, dur: [18, 22], next: [660, 780] }, 2: { stars: 1, tamb: 1, dur: [23, 27], next: [480, 600] }, 3: { stars: 1, tamb: 1, dur: [37, 43], next: [300, 420] }, 4: { stars: 2, tamb: 1, dur: [37, 43], next: [300, 420] } };
    const working = () => list.filter((m) => here(m) && !m.leaving);
    function endShow(m) { m.show = null; m.hold = null; m.hop = 0; m.act = null; if (!m.leaving) m.toHome = true; }
    function endTamb(m) { m.tamb = null; m.hop = 0; m.act = null; rest(m, 0.5, 2); if (!m.leaving) m.toHome = true; }
    function liveTick(dt, held, world) {
      const L = api.live, on = working();
      if (!L) {
        if (!world || !on.length || (api.nextShow -= dt) > 0 || api.photo) return;
        api.nextShow = 1;
        if (!world.list.some((g) => g.alpha > 0.9 && !g.leave) || (on.length <= 2 && visitors.some((v) => v.due && !v.gone))) return;
        const plan = LIVE[Math.min(4, on.length)];
        const c = on.filter((m) => m !== held && !m.till && !m.jump && !m.carry && m.act !== "drawing" && m.coming === undefined && m.alpha > 0.9);
        if (c.length < 1 + plan.tamb) return;
        const seen = (m) => (api.lastStars.includes(m.name) ? 2 : 0) + (m.job ? 1 : 0);  // 前回出た人と、用事のある人は後回し
        const order = c.map((m) => [m, seen(m) + rnd()]).sort((a, b) => a[1] - b[1]).map((a) => a[0]), stars = order.splice(0, Math.min(plan.stars, order.length - plan.tamb));
        const spot = STAGE.tamb.find((p) => !list.some((o) => here(o) && o.state !== "walk" && gap(o.x, o.y, p.x, p.y) < 1.1)) || STAGE.tamb[0];
        const near = (m) => Math.hypot(m.x - spot.x, m.y - spot.y), tamb = plan.tamb ? order.reduce((a, b) => (near(b) < near(a) ? b : a)) : null;
        for (const m of [...stars, ...(tamb ? [tamb] : [])]) { drop(m); rest(m, 0, 0); m.toHome = m.stroll = false; }
        stars.forEach((m, i) => { m.show = { phase: "go", t: 0, slot: i, x: stars.length > 1 ? STAGE.mics[i] : STAGE.x, sway: stars.length > 1 ? 12 : 30 }; m.act = "stage"; });
        if (tamb) { tamb.tamb = { phase: "go", t: 0, at: spot }; tamb.act = "tambourine"; }
        api.lastStars = stars.map((m) => m.name); api.live = { phase: "gather", t: 0, dur: span(...plan.dur), stars, tamb }; api.nextShow = span(...plan.next);
        return;
      }
      L.t += dt; L.stars = L.stars.filter((m) => !m.gone && m.show); if (L.tamb && (L.tamb.gone || !L.tamb.tamb)) L.tamb = null;
      const up = L.stars.filter((m) => !m.show.quit);
      if (L.phase === "gather") {
        if (up.length && up.every((m) => m.show.phase === "ready") && (!L.tamb || L.tamb.tamb.phase === "play" || L.t > 30)) { L.phase = "on"; L.t = 0; for (const m of up) { m.show.phase = "sing"; m.show.t = 0; } world?.event?.(up[0], "live"); }
        else if (!up.length || L.t > 45) { finish(L); api.nextShow = Math.min(api.nextShow, 90); }  // 集まれなければ中止
      } else if (L.phase === "on" && (L.t >= L.dur || !up.length)) { finish(L); if (up[0]) world?.event?.(up[0], "thanks"); }
      else if (L.phase === "end" && !L.stars.length) { api.live = null; stageFree(); }
    }
    // ステージを使う演出は一度に1つ。次の演出まで45秒以上あける
    function stageFree() { api.nextShow = Math.max(api.nextShow, 45); api.nextPhoto = Math.max(api.nextPhoto, 45); }
    // チェキ：集合（gather）→ 撮影（pose）→ 下りる（end）。メイドとお客さんが1人ずつステージに並び、別のメイドが手前から撮る
    const SHOTS = [2.6], POSE = 4.8;  // ぱしゃっと撮るのは1回だけ
    function photoTick(dt, held, world) {
      const P = api.photo, on = working();
      if (!P) {
        if (!world || on.length < 2 || (api.nextPhoto -= dt) > 0 || api.live) return;
        api.nextPhoto = 1;
        if (visitors.length >= 3 || (on.length <= 2 && visitors.some((v) => v.due && !v.gone))) return;
        const busy = (seat) => list.some((o) => !o.gone && o.job?.seat === seat);
        const gs = world.list.filter((g) => !g.leave && !g.coming && !g.fade && g.alpha > 0.9 && g.item && !(g.item === "omurice" && !g.art) && !busy(g.seat) && g !== api.lastGuest);
        const c = on.filter((m) => m !== held && !m.till && !m.jump && !m.carry && m.act !== "drawing" && m.coming === undefined && m.alpha > 0.9);
        if (!gs.length || c.length < 2) return;
        const seen = (m) => (api.lastIdol === m.name ? 2 : 0) + (m.job ? 1 : 0), maid = c.map((m) => [m, seen(m) + rnd()]).sort((a, b) => a[1] - b[1])[0][0];
        const { cam: at, maid: x } = STAGE.cheki, far = (m) => Math.hypot(m.x - at.x, m.y - at.y), cam = c.filter((m) => m !== maid).reduce((a, b) => (far(b) < far(a) ? b : a));
        for (const m of [maid, cam]) { drop(m); rest(m, 0, 0); m.toHome = m.stroll = false; }
        maid.show = { phase: "go", t: 0, slot: 0, x, photo: true }; maid.act = "cheki";
        cam.tamb = { phase: "go", t: 0, at, photo: true }; cam.act = "cameraman";
        const g = gs[Math.floor(rnd() * gs.length)]; g.coming = true; api.enter(g);
        const guest = visitors.at(-1); Object.assign(guest, { mode: "photo", photo: { step: "seat", t: 0 } });
        api.lastIdol = maid.name; api.lastGuest = g; api.photo = { phase: "gather", t: 0, shots: 0, maid, cam, guest }; api.nextPhoto = on.length <= 2 ? span(480, 600) : span(240, 360);
        world.event?.(maid, "cheki"); return;
      }
      P.t += dt;
      const ok = !P.maid.gone && P.maid.show && !P.maid.show.quit && !P.cam.gone && P.cam.tamb && !P.guest.gone && P.guest.photo && !P.guest.g.leave;
      if (P.phase === "gather") {
        if (!ok || P.t > 45) { endPhoto(P); api.nextPhoto = Math.min(api.nextPhoto, 90); }  // 集まれなければ中止
        else if (P.maid.show.phase === "ready" && P.guest.photo.step === "ready" && P.cam.tamb.phase === "play") { P.phase = "pose"; P.t = 0; }
      } else if (P.phase === "pose") {
        if (!P.said && P.t > 0.4) { P.said = true; world?.event?.(P.cam, "cheese"); }
        while (P.shots < SHOTS.length && P.t >= SHOTS[P.shots]) { P.shots++; world?.event?.(P.cam, "shot"); world?.event?.(P.maid, "shine"); }
        const k = P.t - (SHOTS[P.shots - 1] ?? 1e9), hop = k >= 0.3 && k < 1 ? Math.abs(Math.sin(((k - 0.3) / 0.35) * Math.PI)) * 6 : 0;  // 撮れたら、ふたりで小さくはねる
        if (P.maid.show) P.maid.hop = hop; P.guest.hop = hop;
        if (!ok || P.t >= POSE) endPhoto(P);
      } else if ((P.maid.gone || !P.maid.show) && (P.guest.gone || !P.guest.photo)) { api.photo = null; stageFree(); }
    }
    function endPhoto(P) {
      P.phase = "end"; P.t = 0; P.maid.hop = P.guest.hop = 0;
      if (P.guest.photo) P.guest.photo.quit = true;
      if (P.maid.show) P.maid.show.phase === "go" ? endShow(P.maid) : (P.maid.show.quit = true);
      if (P.cam.tamb) endTamb(P.cam);
    }
    // 撮影に来たお客さん。席を立ってステージに上がり、終わったら同じ席へ戻る
    function pose(v, dt, player, world) {
      const q = v.photo, foot = STAGE.foot; q.t += dt;
      const back = () => { v.photo = null; v.hold = null; v.hop = 0; v.mode = "in"; v.stay = 0; rest(v, 0.1, 0.4); };
      if (q.step === "go") {
        if (q.quit) return back();
        const to = api.photo?.maid.show?.phase === "ready" ? foot : STAGE.cheki.wait;  // 階段は1人ずつ。メイドが上がるまで横で待つ
        if (q.to !== to) { q.to = to; rest(v, 0, 0); }
        if (seek(v, to, dt, player, world, 115, 60)) { v.dir = "up"; if (to === foot) { v.target = null; v.hold = { x: v.x, y: v.y, state: "idle" }; q.step = "up"; } }
      } else if (q.step === "up") { if (glide(v, STAGE.cheki.guest, STAGE.y, 85, dt)) { v.hold = null; q.step = "ready"; v.dir = "down"; } }
      else if (q.step === "ready") {
        v.dir = "down"; v.walk = 0; if (!q.quit) return;
        if ((q.w = (q.w || 0) + dt) > 6 || (q.w > 0.6 && others(v, player).every((o) => gap(foot.x, foot.y, o.x, o.y) >= 1.1))) { v.hold = { ...foot, state: "idle" }; q.step = "down"; }
      } else if (glide(v, foot.x, foot.y, 85, dt)) back();
    }
    function finish(L) { L.phase = "end"; L.t = 0; for (const m of list) if (m.act === "watch") m.act = null; for (const m of L.stars) m.show.phase === "go" ? endShow(m) : (m.show.quit = true); if (L.tamb?.tamb) endTamb(L.tamb); L.tamb = null; }
    // held: ご主人様と話している間も、ライブは進む（歩いている途中だけ立ち止まる）
    function perform(m, dt, player, world, held) {
      const s = m.show, foot = STAGE.foot, mates = api.live ? api.live.stars.filter((o) => o !== m && o.show) : []; s.t += dt;
      const next = (p) => { s.phase = p; s.t = 0; };
      const bow = () => { next("bow"); m.walk = m.hop = 0; m.dir = "down"; };
      if (s.phase === "go") {  // 階段は1人ずつ。2人目は横で待つ
        if (m === held) return;
        const wait = mates.some((o) => o.show.phase === "up" || o.show.phase === "down" || (o.show.phase === "go" && o.show.slot < s.slot)), to = wait ? STAGE.queue : foot;
        if (s.to !== to) { s.to = to; rest(m, 0, 0); }
        if (seek(m, to, dt, player, world, 130, 60) && !wait) { m.target = null; m.hold = { x: m.x, y: m.y, state: "idle" }; next("up"); }
      } else if (s.phase === "up") { if (glide(m, s.x, STAGE.y, 85, dt)) { m.hold = null; next("ready"); m.dir = "down"; } }
      else if (s.phase === "ready") { m.dir = "down"; m.walk = 0; if (s.quit) bow(); }
      else if (s.phase === "sing") {
        if (s.quit) return bow();
        m.hop = Math.abs(Math.sin(s.t * 5)) * 5;
        if (m === held) { m.walk = 0; return; }
        const x = s.x + Math.sin(s.t * 0.9 + s.slot * Math.PI) * s.sway, d = x - m.x; m.x += Math.sign(d) * Math.min(Math.abs(d), 60 * dt); m.walk += dt * 0.7;
        m.dir = ["down", "left", "down", "right"][(Math.floor(s.t / 1.7) + s.slot * 2) % 4];
      } else if (s.phase === "bow") {
        if (s.t < (s.photo ? 1 : 2.5) || m === held || (s.photo && api.photo && !api.photo.guest.gone && api.photo.guest.photo) || mates.some((o) => o.show.phase === "down" || (o.show.phase === "bow" && o.show.slot < s.slot))) return;
        if ((s.w = (s.w || 0) + dt) > 6 || others(m, player).every((o) => gap(foot.x, foot.y, o.x, o.y) >= 1.1)) { m.hold = { ...foot, state: "idle" }; next("down"); }  // ふさがれたままでも下りて、すれ違う
      } else if (glide(m, foot.x, foot.y, 85, dt)) { endShow(m); rest(m, 0.2, 0.6); m.dir = "down"; }
    }
    function tambourine(m, dt, player, world, held) {
      const q = m.tamb; q.t += dt;
      if (q.phase === "go") {
        if (m === held) return;
        if (seek(m, q.at, dt, player, world, 140, 60)) { q.phase = "play"; q.t = 0; m.target = null; } else if (q.t > 35) endTamb(m);
      } else if (q.photo) { m.walk = 0; m.dir = q.at.face; }
      else { const on = api.live?.phase === "on"; m.walk = 0; m.hop = on ? Math.abs(Math.sin(q.t * 5)) * 4 : 0; m.dir = !on || Math.floor(q.t / 2.4) % 3 === 0 ? "down" : q.at.face; }
    }
    // お客さんの来店・退店。席の前の通路までは歩き、椅子へは横に滑って座る
    function visit(v, dt, player, world) {
      const g = v.g, at = serveAt[g.seat], seat = map.seats[g.seat], ox = v.x, oy = v.y;
      const done = () => { visitors.splice(visitors.indexOf(v), 1); };
      if (v.gone) { v.walk = 0; if ((v.alpha -= dt * 2) <= 0) done(); return; }
      if (v.wait && v.mode === "in") {
        if (g.leave) { world.remove(g); return done(); }
        if (doorFree(player)) {
          comeIn(v); world.arrive?.(v);
        } else if (doorShut(v, player, dt)) { g.fade = 1; done(); }
        return;
      }
      if (v.wait && v.photo?.quit) { g.coming = false; return done(); }  // 立つ前に中止になった
      if (v.wait) {  // 立ち上がる前に、横の通路が空くのを待つ
        if ((v.waitT = (v.waitT || 0) + dt) > 6 || others(v, player).every((o) => gap(at.x, at.y, o.x, o.y) >= 1.1)) { v.wait = false; v.x = seat.x; v.y = seat.y; v.alpha = 1; v.hold = { x: at.x, y: at.y, state: "idle" }; v.mode = "rise"; if (v.photo) { g.alpha = 0; g.away = true; } else world.remove(g); }
        return;
      }
      if (v.alpha < 1) v.alpha = Math.min(1, v.alpha + dt * 2.5);
      if (v.mode === "rise") { if (glide(v, at.x, at.y, 90, dt)) { v.hold = null; v.mode = v.photo ? "photo" : "out"; if (v.photo) v.photo.step = "go"; rest(v, 0.2, 0.6); } return; }
      if (v.mode === "photo") return pose(v, dt, player, world);
      if (v.mode === "sit") { if (glide(v, seat.x, seat.y, 90, dt)) { g.alpha = 1; g.coming = g.away = false; done(); } return; }
      if (v.mode === "in" && g.leave) { v.mode = "out"; world.remove(g); rest(v, 0.2, 0.6); }
      if (v.mode === "in") {
        if (seek(v, at, dt, player, world, 95, 60)) { v.target = null; v.hold = { x: v.x, y: v.y, state: "idle" }; v.mode = "sit"; }
        else if (stuck(v, ox, oy, dt)) { v.gone = true; g.fade = 1; }
      } else if (v.due && list.some((m) => here(m) && !m.leaving)) {  // 会計：レジの前で待つ。担当が来られなくても、25秒で済んだことにする
        if (v.at) { v.dir = "up"; v.walk = 0; if ((v.payT += dt) > 25) { v.due = v.at = false; api.why.late = (api.why.late || 0) + 1; } return; }
        v.slot ??= [0, 1].find((i) => !visitors.some((o) => o !== v && o.due && !o.gone && o.slot === i)) ?? 1;
        if (seek(v, TILL.pay[v.slot], dt, player, world, 105, 80)) { v.at = true; v.payT = 0; v.target = null; world.event?.(v, "pay"); }
        else if (stuck(v, ox, oy, dt)) v.gone = true;
      } else if (seek(v, DOOR, dt, player, world, 105) || stuck(v, ox, oy, dt)) v.gone = true;
    }

    const api = {
      // お出迎えに加われる人（ステージ・お絵描き・会計・出退勤の途中の人は、そのまま続ける）
      canGreet: (m) => here(m) && !m.leaving && !m.show && !m.tamb && !m.till && !m.jump && m.coming === undefined && m.act !== "drawing" && m.alpha > 0.9,
      toStage: (o) => root.CafeControls.facing(STAGE.x - o.x, STAGE.y - 40 - o.y, "up"),
      // at のほうを向いて、少しのあいだ立ち止まる
      greet(m, at, t, hop) { m.greet = { x: at.x, y: at.y, t, all: t, hop }; },
      why: {}, list, visitors, drawAt, grid, gw, gh, clear, route, body, live: null, lastStars: [], nextShow: span(60, 100), photo: null, nextPhoto: span(170, 230), lastIdol: null, lastGuest: null, SHOTS,
      // メイドが2人以下のライブ・チェキの間は、会計に立てる人がいないので、お客さんは席を立たない
      hold: () => !!(api.live || api.photo) && working().length <= 2, nextTidy: span(120, 300),
      // お客さんを歩いて来させる・帰らせる
      enter(g) { visitors.push({ kind: "guest", g, look: g.look, mode: "in", wait: true, spot: "guest", x: DOOR.x, y: DOOR.y, dir: "up", alpha: 0, state: "idle", path: [], target: null, walk: 0, block: 0, tries: 0, ghost: 0, speed: 95, t: 0, rank: 2 + (g.seat % 3) }); },
      exit(g) { if (!visitors.some((v) => v.g === g)) { this.enter(g); Object.assign(visitors.at(-1), { mode: "out", due: list.some((m) => here(m) && !m.leaving) }); } },
      clearVisitors() { for (const v of visitors) v.gone = true; visitors.length = 0; }  /* 撮影中のお客さんも「帰った」と伝え、チェキが止まったままにならないようにする */,
      // 出勤中の人たちに合わせる。残っている人は今の場所のまま、新しい持ち場へ歩いて向かう
      // how: "first"=最初の表示（その場にいる） "quick"=しばらく見ていなかった（ふわっと替わる） なし=入り口から歩く
      sync(placed, player, how) {
        const fresh = !list.length;
        for (const m of list) if (!m.gone && !placed.some((p) => p.name === m.name)) { if (how) { if (m.show) endShow(m); m.tamb = null; m.gone = true; } else if (!m.leaving) leave(m); }
        placed.forEach((p, i) => {
          const home = { x: p.x, y: p.y, face: "down" }, m = list.find((o) => o.name === p.name && !o.gone);
          if (!m) {
            const n = { ...p, home, state: "idle", dir: "down", path: [], target: null, walk: 0, block: 0, tries: 0, speed: SPEED, t: span(1, 7), alpha: how === "first" ? 1 : 0, rank: i % 5, lastPoint: null };
            list.push(n);
            if (how === "quick") this.appear(n, player);
            else if (!how) { n.wait = true; n.t = 0; n.x = DOOR.x; n.y = DOOR.y; n.toHome = true; }
            return;
          }
          const back = m.leaving, moved = back || m.id !== p.id;
          Object.assign(m, { ...p, x: m.x, y: m.y, home, rank: i % 5, leaving: false });
          if (!moved) return;
          if (back) m.bye = false;
          if (!m.till) m.toHome = true;
          if (m.state === "idle" && !m.till) m.t = Math.min(m.t, span(0.5, 6));
        });
        // 開いた直後は、2人まで入り口の近くでお出迎えする（スマホの画面にも入る場所）
        if (fresh && how === "first") [...list].sort((a, b) => (a.spot !== "entrance") - (b.spot !== "entrance") || Math.hypot(a.x - DOOR.x, a.y - DOOR.y) - Math.hypot(b.x - DOOR.x, b.y - DOOR.y))
          .slice(0, 2).forEach((m, i) => { m.x = map.greet[i].x; m.y = map.greet[i].y; m.t = span(4, 7); });
      },
      // 誰とも重ならない場所に現れる
      appear(m, player, to = m.home) {
        const ok = (x, y) => others(m, player).every((o) => gap(x, y, o.x, o.y) >= 1.1);
        if (ok(to.x, to.y)) { m.x = to.x; m.y = to.y; return true; }
        let best = 1e9, at = null;
        for (let k = 0; k < grid.length; k++) if (grid[k]) { const x = (k % gw) * CELL, y = ((k / gw) | 0) * CELL, d = Math.hypot(x - to.x, y - to.y); if (d < best && ok(x, y)) { best = d; at = [x, y]; } }
        if (at) { [m.x, m.y] = at; m.toHome = true; return true; }
        return false;
      },
      // held: 話している・ご主人様が向かってきている相手。その間は立ち止まる
      update(dt, player, held, world = null) {
        doorT -= dt; liveTick(dt, held, world); photoTick(dt, held, world); callTill(dt, held);
        for (let i = visitors.length - 1; i >= 0; i--) if (visitors[i] !== held) visit(visitors[i], dt, player, world);
        for (let i = list.length - 1; i >= 0; i--) {
          const m = list[i], ox = m.x, oy = m.y;
          if (m.gone) { m.walk = 0; if ((m.alpha -= dt * 2) <= 0) list.splice(i, 1); continue; }
          if (m.noTill > 0) m.noTill -= dt;
          if (m.greet && (m === held || !this.canGreet(m))) { m.greet = null; m.hop = 0; }
          if (m.till) { till(m, dt, player, held, world); if (m === held) m.walk = 0; continue; }
          if (m.show || m.tamb) { m.alpha = Math.min(1, m.alpha + dt * 2.5); m.show ? perform(m, dt, player, world, held) : tambourine(m, dt, player, world, held); if (m === held) m.walk = 0; continue; }
          if (m === held) { m.walk = 0; if (m.act === "drawing" && (m.t -= dt) <= 0) drawn(m, world); continue; }
          if (m.greet) {
            const q = m.greet, k = q.all - (q.t -= dt); m.walk = 0;
            m.dir = root.CafeControls.facing(q.x - m.x, q.y - m.y, m.dir);
            m.hop = q.hop && !m.carry && k < 0.7 ? Math.abs(Math.sin((k / 0.35) * Math.PI)) * 9 : 0;
            if (q.t <= 0) { m.greet = null; m.hop = 0; }
            continue;
          }
          if (m.jump) { m.walk = 0; if ((m.alpha -= dt * 2.5) <= 0) { m.alpha = 0; if (this.appear(m, player, m.jumpTo || m.home)) { m.jump = false; m.jumpTo = null; m.dir = "down"; } } continue; }
          if (m.wait) {  // 出勤：入り口が空くのを待って入る
            if (doorFree(player)) { comeIn(m); m.coming = 0; world?.event?.(m, "arrive"); }
            else if (doorShut(m, player, dt) && this.appear(m, player)) { m.wait = false; m.toHome = true; }
            continue;
          }
          if (m.alpha < 1) m.alpha = Math.min(1, m.alpha + dt * 2.5);
          if (m.leaving) {
            if (!m.bye) { m.bye = true; world?.event?.(m, "leave"); }
            if (seek(m, DOOR, dt, player, world, 130) || stuck(m, ox, oy, dt)) m.gone = true;
            continue;
          }
          // 出勤してから45秒たっても持ち場に着けない（通路がふさがれている）ときは、ふわっと持ち場へ移る
          if (m.coming !== undefined) {
            if (Math.hypot(m.x - m.home.x, m.y - m.home.y) < 12 || m.job) m.coming = undefined;
            else if ((m.coming += dt) > 45) { m.coming = undefined; m.toHome = false; m.jump = true; m.jumpTo = null; rest(m, 1, 2); continue; }
          }
          if (m.state === "walk") move(m, dt, player, world);
          else if ((m.t -= dt) <= 0) choose(m, player, world);
          else if (this.live?.phase === "on") { if (!m.job) m.dir = this.toStage(m); }  // ライブ中は、みんなステージのほうを向く
          else if (!m.job && m.t > 2 && rnd() < dt * 0.08) m.dir = ["down", "down", "left", "right"][Math.floor(rnd() * 4)];
        }
      },
      // 今の行動に合うセリフの種類
      actOf: (m) => (m.carry && m.carry !== "empty" ? "delivery" : m.act || (!m.toHome && m.spot === "entrance" && gap(m.x, m.y, m.home.x, m.home.y) < 3 ? "entrance" : "wander")),
      // ご主人様に押され続けたら、進む向きの横へよける
      nudge(m, player, dx, dy) {
        if ((m.till && m.till.phase !== "go") || m.at || m.speed === HURRY || m.hold || m.wait || (m.show && m.show.phase !== "go") || m.tamb?.phase === "play") return;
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

// お客さん（演出）。人数を決め、少しずつ入れ替える
(function (root) {
  const span = (rnd, a, b) => a + rnd() * (b - a);
  // 在店人数の幅 [お日様, お月様]。メイドが少ない時間は控えめにし、閉店中は0人
  const RANGE = { 1: [[4, 4], [4, 5]], 2: [[5, 6], [6, 8]], 3: [[5, 8], [8, 12]] }, LOOKS = 10, ARTS = ["heart", "star", "cat"];
  function want(now, staff, seed) {
    if (!staff) return 0;
    const h = new Date(now).getHours(), [a, b] = RANGE[Math.min(3, staff)][h >= 17 || h < 5 ? 1 : 0];
    return a + (seed % (b - a + 1));
  }
  function create(seats, rnd = Math.random) {
    const list = [], dirty = []; let last = null, next = 0;  // dirty: お客さんが帰ったあとに残った食器, next: 次の人が来てよい時刻
    const pick = (a) => a[Math.floor(rnd() * a.length)];
    function add(now, seated) {
      const free = seats.map((s, i) => i).filter((i) => !list.some((g) => g.seat === i) && !dirty.some((d) => d.seat === i));
      // 同じ机に向かい合わせや隣り合わせで固まらないよう、離れた席を選びやすくする
      const far = (i) => Math.min(999, ...list.map((g) => Math.hypot(seats[g.seat].x - seats[i].x, seats[g.seat].y - seats[i].y))) * span(rnd, 0.4, 1);
      const seat = free.map((i) => [i, far(i)]).sort((a, b) => b[1] - a[1])[0]?.[0]; if (seat === undefined) return null;
      const used = list.map((g) => g.look), looks = [...Array(LOOKS).keys()].filter((l) => !used.includes(l)), order = pick(["omurice", "omurice", "drink", "parfait"]);
      const g = { seat, look: looks.length ? pick(looks) : Math.floor(rnd() * LOOKS), order, item: seated ? order : null, art: pick(ARTS), sat: 0, until: now + span(rnd, 10, 18) * 60000, phase: rnd() * 20, alpha: seated ? 1 : 0, coming: !seated };
      list.push(g); return g;
    }
    return {
      list, dirty,
      // art: オムライスの絵。その場で描くときは、描き終わるまで絵なし
      serve(seat, item, art = true) { const g = list.find((x) => x.seat === seat); if (g && item) { g.item = item; g.art = art ? pick(ARTS) : null; g.pop = 1; } },
      draw(seat) { const g = list.find((x) => x.seat === seat); if (g?.item === "omurice") { g.art = pick(ARTS); g.pop = 1; } },
      clear(seat) { const i = dirty.findIndex((d) => d.seat === seat); if (i >= 0) dirty.splice(i, 1); return i >= 0; },
      // 席を立った。食べていた人の席には、食器が残る
      remove(g) { const i = list.indexOf(g); if (i < 0) return; list.splice(i, 1); if (g.item && dirty.length < 3) dirty.push({ seat: g.seat, until: last + 6 * 60000 }); },
      // walk: 入り口から歩かせる相手（CafeStaff）。通路が混まないよう、来るのも帰るのも少しずつ
      sync(now, count, walk, busy = () => false) {
        const first = last === null || Math.abs(now - last) > 40 * 60000; last = now;  // 長く閉じていたときは最初から
        if (first) { list.length = dirty.length = 0; walk.clearVisitors(); for (let n = 0; n < count; n++) { const g = add(now, true); if (g) g.until -= rnd() * 11 * 60000; } return; }
        const go = (g) => { g.leave = true; walk.exit(g); next = Math.max(next, now + span(rnd, 10, 30) * 1000); };
        for (const g of list) if (g.leave && !g.fade && !walk.visitors.some((v) => v.g === g)) walk.exit(g);  // 帰ると決まったときに、ちょうど座るところだった人
        for (let i = dirty.length - 1; i >= 0; i--) if (now > dirty[i].until && !busy(dirty[i].seat)) dirty.splice(i, 1);
        if (!count) { for (const g of list) if (!g.leave) go(g); next = now + span(rnd, 20, 40) * 1000; return; }
        const stay = list.filter((g) => !g.leave);
        if (walk.visitors.length >= 4) return;
        const g = !walk.hold?.() && walk.visitors.filter((v) => v.due && !v.gone).length < 2 && stay.find((x) => !x.coming && !busy(x.seat) && (now >= x.until || stay.length > count));  // 会計待ちは2人まで。3人目は席で待つ
        if (g) go(g);
        else if (stay.length < count && now >= next) { const n = add(now, false); if (n) { walk.enter(n); next = now + span(rnd, 12, 35) * 1000; } }
      },
      update(dt) {
        for (const g of [...list]) {
          if (g.pop) g.pop = Math.max(0, g.pop - dt * 3);
          if (g.fade) { g.alpha = Math.max(0, Math.min(1, g.alpha + g.fade * dt * 1.5)); if (g.fade > 0 && g.alpha === 1) { g.fade = 0; g.coming = g.away = false; } else if (g.fade < 0 && !g.alpha) this.remove(g); }  // 道をふさがれて歩けなかったとき
          if (g.item === "omurice" && !g.art && (g.plain = (g.plain || 0) + dt) > 25) g.art = pick(ARTS);  // 描く人が別の用事で離れたとき
          if (!g.coming && !g.item && !g.leave && (g.sat += dt) > 120) { g.item = g.order; g.pop = 1; }  // 手が足りないときも、2分で届いたことにする
        }
      },
    };
  }
  root.CafeGuests = { want, create };
})(globalThis);

// エモートとミニ吹き出し。うるさくならないよう、同時に2つまで・同じ人は10秒以上あける
(function (root) {
  const ICON = 1.5, TEXT = 2.5, WAIT = 10, MAX = 2;
  const TEXTS = { serve: ["おいしくな〜れ♪", "萌え萌えきゅん♡", "ゆっくりしてね♪", "かんぱ〜い♪"], deliver: ["お待たせしました♪", "どうぞ〜♪"],
    arrive: ["お給仕がんばるよ♪"], leave: ["お先に失礼します♪"], draw: ["おいしくな〜れ♪", "なに描こうかな〜？", "お絵描きするね♪"], thanks: ["ありがと〜♪"], paid: ["いってらっしゃいませ♪"], cheki: ["チェキ撮りましょ♪"], cheese: ["はい、チーズ♪", "いくよ〜、チーズ♪"] };
  const ICONS = { serve: ["heart", "chat", "sparkle"], deliver: ["sparkle", "heart"], wiped: ["sparkle"], clear: ["sparkle"], pay: ["coin"], draw: ["tomato", "pencil"], drawn: ["heart", "sparkle"], live: ["note", "sparkle"], shot: ["camera"], shine: ["sparkle"] };
  function create(rnd = Math.random) {
    const list = [], pick = (a) => a[Math.floor(rnd() * a.length)]; let now = 0;
    return {
      list,
      add(m, kind) {
        const always = TEXTS[kind] && !ICONS[kind];  // 出退勤などのあいさつは、いつも文字で出す
        const drawing = kind === "draw" || kind === "drawn" || kind === "cheese" || kind === "shot" || kind === "shine";  // お絵描きと撮影の合図は続けて出す
        if (list.some((e) => e.hail && e.m === m) || list.filter((e) => !e.hail).length >= MAX + (kind === "shot" || kind === "shine" ? 3 : drawing ? 1 : 0) || (!drawing && now < (m.quiet ?? 0)) || (!ICONS[kind] && !always)) return null;
        if (kind === "wiped" && rnd() < 0.7) return null;  // 片付けは控えめに
        const text = TEXTS[kind] && (always || rnd() < (kind === "draw" ? 0.7 : 1 / 3)) ? pick(TEXTS[kind]) : null, life = text ? TEXT : ICON;
        const e = { m, text, icon: text ? null : pick(ICONS[kind]), life, t: 0 };
        if (drawing) this.drop(m);
        m.quiet = now + life + WAIT; list.push(e); return e;
      },
      drop(m) { for (let i = list.length - 1; i >= 0; i--) if (list[i].m === m) list.splice(i, 1); },
      // お出迎えの声かけ。人数の上限には数えない
      hail(m, text, life) { this.drop(m); m.quiet = now + life + 3; const e = { m, text, icon: null, life, t: 0, hail: true, after: pick(["sparkle", "heart"]) }; list.push(e); return e; },
      update(dt) { now += dt; for (let i = list.length - 1; i >= 0; i--) if ((list[i].t += dt) >= list[i].life || list[i].m.gone) list.splice(i, 1); },
      clear() { list.length = 0; },
    };
  }
  root.CafeEmotes = { create, TEXTS };
})(globalThis);

// 一斉お出迎え。文言と秒数は maid_dialogues.json の welcome で変えられる
(function (root) {
  function create(cfg, staff, emotes, rnd = Math.random) {
    const queue = [], span = ([a, b]) => a + rnd() * (b - a), pick = (a) => a[Math.floor(rnd() * a.length)];
    let now = 0, lastMe = -1e9, lastGuest = -1e9;
    const line = () => (rnd() < cfg.variationRate ? pick(cfg.variation) : cfg.main);
    const near = (at, ok) => staff.list.filter((m) => staff.canGreet(m) && ok(m)).sort((a, b) => Math.hypot(a.x - at.x, a.y - at.y) - Math.hypot(b.x - at.x, b.y - at.y));
    const say = (m, text, wait, at, hop) => queue.push({ m, text, t: now + wait, at, hop });
    return {
      queue,
      // ご主人様の入店：手の空いた全員。一番近い1人がひと足先に知らせる。at は動くので、向く先はその都度見る
      player(at, busy = () => false, force = false) {
        if (!force && now - lastMe < cfg.playerCooldown) return 0;
        const who = near(at, (m) => !busy(m)); if (!who.length) return 0;
        lastMe = lastGuest = now; queue.length = 0;
        who.forEach((m, i) => (i || who.length === 1 ? say(m, line(), (who.length > 1 ? cfg.firstLead : 0) + span(cfg.stagger), at, true) : say(m, pick(cfg.first), 0, at, true)));
        return who.length;
      },
      // ほかのお客さんの入店：入り口に近い1〜2人だけ
      guest(at, ok = () => true) {
        if (now - lastGuest < cfg.guestCooldown) return 0;
        const few = staff.list.filter((m) => !m.gone && !m.leaving).length <= 2;
        const who = near(at, (m) => ok(m) && Math.hypot(m.x - at.x, m.y - at.y) < 620).slice(0, few ? cfg.guestCountFew : cfg.guestCount); if (!who.length) return 0;
        lastGuest = now; for (const m of who) say(m, line(), span(cfg.stagger), { x: at.x, y: at.y }, false);
        return who.length;
      },
      update(dt, busy = () => false) {
        now += dt;
        for (let i = queue.length - 1; i >= 0; i--) {
          const q = queue[i]; if (q.t > now) continue;
          queue.splice(i, 1); if (!staff.canGreet(q.m) || busy(q.m)) continue;
          staff.greet(q.m, q.at, q.hop ? 1.6 : 1, q.hop); emotes.hail(q.m, q.text, span(cfg.show));
        }
      },
    };
  }
  root.CafeWelcome = { create };
})(globalThis);

// キッチンさん。厨房の中だけで、決めた立ち位置を行き来する。メイドが料理を取りに来たら、受け渡し口に寄る
(function (root) {
  const SPEED = 52;
  function create(cfg, staff, rnd = Math.random) {
    const span = (a, b) => a + rnd() * (b - a), pick = (a) => a[Math.floor(rnd() * a.length)];
    const list = cfg.cooks.map((c, i) => ({ ...c, kind: "cook", look: i, x: c.spots[i % c.spots.length].x, y: c.spots[i % c.spots.length].y, dir: c.spots[i % c.spots.length].face, to: c.spots[i % c.spots.length], alpha: 1, walk: 0, t: span(2, 6), say: span(4, 9) + i * 5, clock: i }));
    const api = { list, bubble: null, dish: null };
    api.update = (dt) => {
      if (api.bubble && (api.bubble.t += dt) >= api.bubble.life) api.bubble = null;
      api.dish = null;
      const order = staff.list.find((m) => !m.gone && m.job?.kind === "deliver" && m.job.i === 0 && m.act === "kitchen_counter");
      for (const c of list) {
        c.clock += dt;
        const hand = c.hand && order, to = hand ? c.hand : c.to, dx = to.x - c.x, dy = to.y - c.y, d = Math.hypot(dx, dy), s = SPEED * (hand ? 1.6 : 1) * dt;
        if (d > 0.5) {
          c.x += dx / d * Math.min(s, d); c.y += dy / d * Math.min(s, d); c.walk += dt * 0.55; c.cooking = false;
          c.dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : dy > 0 ? "down" : "up"; continue;
        }
        c.walk = 0; c.dir = to.face; c.cooking = !hand;
        if (hand) { if (order.job.there) api.dish = order.job.item; c.t = span(1.5, 3); continue; }
        if ((c.say -= dt) <= 0) { c.say = span(11, 19); if (!api.bubble) api.bubble = { m: c, icon: pick(to.icons || ["steam", "pan"]), t: 0, life: 1.8 }; }
        if ((c.t -= dt) <= 0) { c.t = span(4, 9); c.to = pick(c.spots.filter((p) => p !== c.to)); }
      }
    };
    return api;
  }
  root.CafeCooks = { create };
})(globalThis);
