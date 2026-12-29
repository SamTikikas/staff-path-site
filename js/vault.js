// Unlock screen for the hosted (encrypted) site. Not used when the app is opened from disk.
// The site holds only encrypted files: data.bin and lessons/<ID>.bin, each = 12-byte IV + AES-GCM(gzip(JSON)).
// The key comes from your password with PBKDF2-SHA256 (salt + iterations in vault-meta.js). See ADR-0005.
(function () {
  "use strict";
  const META = window.VAULT_META;
  const KEY_STORE = "staffPath.key";
  let key = null;

  const b64 = {
    enc: (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))),
    dec: (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)),
  };

  async function deriveKey(password) {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey(
      { name: "PBKDF2", hash: "SHA-256", salt: b64.dec(META.salt), iterations: META.iterations },
      base, { name: "AES-GCM", length: 256 }, true, ["decrypt"]);
  }

  async function open(path) {
    const res = await fetch(path, { cache: "no-cache" });       // revalidate, so a new deploy shows up
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12) }, key, bytes.slice(12));
    const text = await new Response(new Blob([plain]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
    return JSON.parse(text);
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src; s.onload = resolve; s.onerror = () => reject(new Error(`${src} missing`));
      document.body.appendChild(s);
    });
  }

  async function start() {
    window.APP_DATA = await open("data.bin");                    // throws on a wrong key (GCM check fails)
    window.Vault = { lesson: (id) => open(`lessons/${id}.bin`) };
    const nav = document.querySelector(".top nav");
    const lock = document.createElement("a");
    lock.href = "#/"; lock.textContent = "Lock"; lock.title = "Forget the password on this device";
    lock.onclick = (e) => { e.preventDefault(); localStorage.removeItem(KEY_STORE); location.reload(); };
    nav.appendChild(lock);
    await loadScript("js/scheduler.js?v=ad6c5d7fc7");
    await loadScript("js/reveal.js?v=ad6c5d7fc7");
    await loadScript("js/app.js?v=ad6c5d7fc7");
  }

  function showForm(message) {
    document.getElementById("app").innerHTML = `
      <section class="card" style="max-width:420px;margin:3rem auto">
        <h1>Locked</h1>
        <p class="muted">Enter your password. Lessons are decrypted in this browser; the password never leaves it.</p>
        <form id="unlock">
          <input type="password" id="pw" autocomplete="current-password" placeholder="Password" style="width:100%" autofocus>
          <label class="small" style="display:block;margin:.6rem 0"><input type="checkbox" id="remember" checked> Remember on this device</label>
          <button class="btn primary" type="submit">Unlock</button>
          <p class="small" id="msg" style="color:var(--warn)">${message || ""}</p>
        </form>
      </section>`;
    document.getElementById("unlock").onsubmit = async (e) => {
      e.preventDefault();
      const msg = document.getElementById("msg");
      msg.textContent = "Unlocking…";
      const remember = document.getElementById("remember").checked;   // read now: start() replaces the form
      try {
        key = await deriveKey(document.getElementById("pw").value);
        await start();
        if (remember) {
          localStorage.setItem(KEY_STORE, b64.enc(await crypto.subtle.exportKey("raw", key)));
        }
      } catch (err) {
        key = null;
        const m = document.getElementById("msg");
        if (m) m.textContent = err && err.name === "OperationError" ? "Wrong password." : String(err.message || err);
      }
    };
  }

  async function boot() {
    const saved = localStorage.getItem(KEY_STORE);
    if (saved) {
      try {
        key = await crypto.subtle.importKey("raw", b64.dec(saved), "AES-GCM", true, ["decrypt"]);
        await start();
        return;
      } catch (err) {
        localStorage.removeItem(KEY_STORE);                       // password changed since: ask again
      }
    }
    showForm();
  }
  boot();
})();
