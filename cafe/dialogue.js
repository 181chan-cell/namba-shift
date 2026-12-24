"use strict";
// セリフ選び（画面に依存しない部分）。Node からもテストできる
(function (root) {
  const SPLIT_HOUR = 17, DAWN_HOUR = 5;  // お日様は 5:00〜17:00、それ以外（深夜0時台も）はお月様
  const hhmm = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
  const remaining = (shift, now) => Math.max(0, Math.ceil((shift.end - now) / 60000));

  // 出勤直後と終了間近が重なったら、終了間近を優先する
  function statusKey(shift, now) {
    const rem = remaining(shift, now);
    if (rem <= 15) return "last_minute";
    if (rem <= 60) return "ending_soon";
    if (now - shift.start <= 60 * 60000) return "just_started";
    return "remaining_normal";
  }
  const timeKey = (now) => { const h = new Date(now).getHours(); return h >= DAWN_HOUR && h < SPLIT_HOUR ? "ohisama" : "otsukisama"; };

  function pool(db, cat, ctx) {
    const lines = cat === "last_minute" ? db.shift_status.last_minute.lines
      : cat === "override" ? db.cast_overrides[ctx.name]
      : cat === "spot" ? db.spots[ctx.spot].lines
      : cat === "status" ? db.shift_status[statusKey(ctx.shift, ctx.now)].lines
      : cat === "time" ? db.time_slots[timeKey(ctx.now)].lines
      : db.namba_general.lines;
    // { text, minStaff } のセリフは、その人数以上いるときだけ使う
    return lines.filter((l) => typeof l === "string" || ctx.staff >= (l.minStaff || 0)).map((l) => (typeof l === "string" ? l : l.text));
  }
  function category(db, ctx, rnd) {
    if (statusKey(ctx.shift, ctx.now) === "last_minute" && rnd() < 0.8) return "last_minute";
    if (Object.hasOwn(db.cast_overrides, ctx.name) && rnd() < 0.3) return "override";
    const r = rnd();
    // 何かをしている最中は、その行動のセリフを多めにする
    const [a, b, c] = ctx.busy ? [0.65, 0.82, 0.92] : [0.35, 0.65, 0.85];
    return r < a ? "spot" : r < b ? "status" : r < c ? "time" : "general";
  }
  // ctx: { name, spot（今の行動）, busy, shift:{start,end}(ms), now(ms), staff }, last: 直前のセリフ（テンプレート）
  function pick(db, ctx, last, rnd = Math.random) {
    const cat = category(db, ctx, rnd);
    let lines = pool(db, cat, ctx).filter((l) => l !== last);
    if (!lines.length) lines = pool(db, "spot", ctx).filter((l) => l !== last);
    const raw = lines[Math.floor(rnd() * lines.length)];
    const vars = { castName: ctx.name, callName: db.meta.defaultCallName, startTime: hhmm(ctx.shift.start), endTime: hhmm(ctx.shift.end), remainingMinutes: remaining(ctx.shift, ctx.now) };
    return { raw, cat, text: raw.replace(/\{(\w+)\}/g, (m, k) => vars[k] ?? m) };
  }
  root.CafeDialogue = { pick, statusKey, timeKey, remaining, hhmm };
})(globalThis);
