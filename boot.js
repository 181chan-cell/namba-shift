// GitHub Pages 版：data.enc.json（パスワードで暗号化したシフト）を、この端末の中だけで復号して表示する
(() => {
  const LS = "nsv_key", ICON = "nsv_icon";
  const me = document.currentScript, base = new URL(".", me.src);  // 店内ページ（cafe/）からも同じ場所のデータを読む
  let raw = null;  // 今ひらいている鍵（素材の復号にも使う）
  // アイコンは公開せず暗号データの中に入れてある。一度ひらいた端末では覚えておき、パスワード画面でも表示する
  function showIcon(url) {
    for (const el of document.querySelectorAll("img.appicon")) el.src = url;
    for (const l of document.querySelectorAll('link[rel="apple-touch-icon"], link[rel="icon"]')) l.href = url;
  }
  try { const c = localStorage.getItem(ICON); if (c) showIcon(c); } catch {}
  const b64d = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const b64e = (u) => btoa(String.fromCharCode(...u));

  async function fetchEnc() {
    const r = await fetch(new URL(`data.enc.json?t=${Date.now()}`, base), { cache: "no-store" });
    if (!r.ok) throw new Error("データを読み込めませんでした。少し待ってから開き直してください");
    return r.json();
  }
  async function derive(pw, enc) {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: b64d(enc.salt), iterations: enc.iter }, base, 256);
    return new Uint8Array(bits);
  }
  async function decrypt(raw, enc) {
    const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64d(enc.iv) }, key, b64d(enc.ct));
    return JSON.parse(new TextDecoder().decode(pt));
  }
  function saved() {
    try { const o = JSON.parse(localStorage.getItem(LS)); if (o && o.exp > Date.now()) return o; } catch {}
    return null;
  }
  function ask(enc) {
    return new Promise((resolve) => {
      const lock = document.getElementById("lock");
      const f = lock.querySelector("form"), err = lock.querySelector(".err"), btn = f.querySelector("button");
      lock.hidden = false;
      f.onsubmit = async (e) => {
        e.preventDefault();
        btn.disabled = true; btn.textContent = "ひらいています…"; err.textContent = "";
        try {
          const key = await derive(f.password.value, enc);
          const payload = await decrypt(key, enc);
          raw = key;
          localStorage.setItem(LS, JSON.stringify({ k: b64e(key), salt: enc.salt, exp: Date.now() + 30 * 864e5 }));
          f.password.value = ""; lock.hidden = true;
          resolve(payload);
        } catch {
          err.textContent = "パスワードが違います";
        } finally {
          btn.disabled = false; btn.textContent = "ひらく";
        }
      };
      setTimeout(() => f.password.focus(), 50);
    });
  }
  function apply(p) {
    if (p.icon) {
      const url = `data:image/png;base64,${p.icon}`;
      showIcon(url);
      try { localStorage.setItem(ICON, url); } catch {}
    }
    return p.data;
  }
  async function load() {
    const enc = await fetchEnc();
    const s = saved();
    if (s && s.salt === enc.salt) {
      try { const key = b64d(s.k), p = await decrypt(key, enc); raw = key; return apply(p); } catch {}
    }
    localStorage.removeItem(LS);
    return apply(await ask(enc));
  }
  // 店内の画像・セリフ・座標（load() のあとに呼ぶ）
  async function assets() {
    if (!raw) throw new Error("パスワードの確認が終わっていません");
    const r = await fetch(new URL(`assets.enc.json?v=${me.dataset.assets}`, base));
    if (!r.ok) throw new Error("少し待ってから開き直してください");
    return decrypt(raw, await r.json());
  }
  window.NSV = { load, assets, logout() { localStorage.removeItem(LS); location.reload(); } };
})();
