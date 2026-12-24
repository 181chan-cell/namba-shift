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
    const front = rank("front") % 2 ? ["entrance", "register"] : ["register", "entrance"];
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
