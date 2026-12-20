// GitHub Pages 版：data.enc.json（パスワードで暗号化したシフト）を、この端末の中だけで復号して表示する
(() => {
  const LS = "nsv_key", ICON = "nsv_icon";
  // アイコンは公開せず暗号データの中に入れてある。一度ひらいた端末では覚えておき、パスワード画面でも表示する
  function showIcon(url) {
    for (const el of document.querySelectorAll("img.appicon")) el.src = url;
    for (const l of document.querySelectorAll('link[rel="apple-touch-icon"], link[rel="icon"]')) l.href = url;
  }
  try { const c = localStorage.getItem(ICON); if (c) showIcon(c); } catch {}
  const b64d = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const b64e = (u) => btoa(String.fromCharCode(...u));

  async function fetchEnc() {
    const r = await fetch(`data.enc.json?t=${Date.now()}`, { cache: "no-store" });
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
          const raw = await derive(f.password.value, enc);
          const payload = await decrypt(raw, enc);
          localStorage.setItem(LS, JSON.stringify({ k: b64e(raw), salt: enc.salt, exp: Date.now() + 30 * 864e5 }));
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
      try { return apply(await decrypt(b64d(s.k), enc)); } catch {}
    }
    localStorage.removeItem(LS);
    return apply(await ask(enc));
  }
  window.NSV = { load, logout() { localStorage.removeItem(LS); location.reload(); } };
})();
