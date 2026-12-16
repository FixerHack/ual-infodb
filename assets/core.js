// Спільне для всіх сторінок: адреса журналу (Google Apps Script), код цього пристрою і логи переглядів.
// IP не збираємо: Apps Script його не бачить, а в осередку всі в одному Wi-Fi.
// Екранування тексту з таблиць перед вставкою в HTML (імена, назви тощо) — спільне для всіх сторінок
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

const UAL_API_URL = "https://script.google.com/macros/s/AKfycbzsEvrB_eoq8d1ABNl3M9M3WNXznP-2vhiNuFHJfIkXLa4m-QPLrCqORxDKFRwOMYE/exec";
// Швидкий сервер (Cloudflare Worker, папка edge/): віддає те саме, що Apps Script, за десятки мілісекунд.
// Порожньо — сайт ходить напряму в Apps Script. Якщо Worker не відповів — теж Apps Script.
const UAL_EDGE_URL = "https://ual-edge.ual-lviv.workers.dev";
// з'єднання з серверами — наперед, поки вантажиться сторінка
[UAL_EDGE_URL, "https://script.google.com", "https://script.googleusercontent.com"].filter(Boolean).forEach((h) => {
  try { const l = document.createElement("link"); l.rel = "preconnect"; l.href = h; l.crossOrigin = ""; document.head.appendChild(l); } catch (e) {}
});

// Вхід лише для студентів: вмикається перемикачем «Вхід лише для студентів» у таблиці «УАЛ · Сайт → Налаштування».
// Без підтвердженої особи сайт тоді відправляє на сторінку «Хто ти?» (vhid). Останній стан перемикача
// пам'ятається в браузері, тож сторінки не блимають.

// Сайт не можна вбудовувати в чужі сторінки (clickjacking): GitHub Pages не дає заголовка X-Frame-Options,
// а frame-ancestors у <meta> не працює — тож ховаємо сторінку, якщо її відкрили у фреймі.
if (window.top !== window.self) {
  document.documentElement.style.display = "none";
  try { window.top.location = window.location.href; } catch (e) {}
}

const UAL = (() => {
  const get = (k) => { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } };
  const set = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };

  // Випадковий код пристрою — живе лише в цьому браузері
  let device = get("ual-device-id");
  if (!device) {
    try {
      device = Array.from(crypto.getRandomValues(new Uint8Array(6)), (x) => (x % 36).toString(36)).join("") + Date.now().toString(36).slice(-2);
      set("ual-device-id", device);
    } catch (e) { device = ""; }
  }

  // Хто ти: особистий код доступу (з посилання або після підтвердження адміністратором)
  let token = get("ual-token"), me = get("ual-me"), role = get("ual-role");
  const here = location.pathname.split("/").pop().replace(/\.html$/, "");
  const onVhid = here === "vhid";
  const toVhid = () => {
    if (onVhid) return;
    document.documentElement.style.visibility = "hidden";
    location.replace("vhid?next=" + encodeURIComponent((here || "./") + location.search + location.hash));
  };
  let gate = get("ual-gate");                    // "1" — вхід обов'язковий, "0" — ні, "" — ще не знаємо
  if (gate === "1" && !token) toVhid();
  function setIdentity(t, name, r) { if (name !== me) dropData(); token = t; me = name; role = r || role || ""; set("ual-token", t); set("ual-me", name); set("ual-role", role); }
  // «Це не я» / вихід: сервер закриває сесію цього пристрою, а браузер забуває, хто ти
  function logout() {
    if (UAL_API_URL && token) {
      const body = JSON.stringify({ action: "logout", device, ua, type, token });
      try { fetch(UAL_API_URL, { method: "POST", body, mode: "no-cors", keepalive: true }); } catch (e) {}
    }
    clearIdentity();
  }
  function clearIdentity() { token = ""; me = ""; role = ""; dropData(); try { ["ual-token", "ual-me", "ual-role", "ual-bdays"].forEach((k) => localStorage.removeItem(k)); } catch (e) {} }
  // Дані розділів (розклад, F4, учасники…) — у браузері, щоб сторінки відкривались миттєво. Чужі людині — стираємо.
  const SECTIONS = ["schedule", "f4cal", "members", "council", "bdays", "f4"];
  function dropData() { try { SECTIONS.forEach((k) => { localStorage.removeItem("ual-d-" + k); localStorage.removeItem("ual-d-w-" + k); }); localStorage.removeItem("ual-d-at"); } catch (e) {} }

  // «iPhone · Safari», «Windows · Chrome» …
  const u = navigator.userAgent;
  const os = /iPhone/.test(u) ? "iPhone" : /iPad/.test(u) ? "iPad" : /Android/.test(u) ? "Android"
    : /Mac OS X/.test(u) ? "Mac" : /Windows/.test(u) ? "Windows" : /Linux/.test(u) ? "Linux" : "Інше";
  const br = /Edg\//.test(u) ? "Edge" : /SamsungBrowser/.test(u) ? "Samsung" : /OPR\//.test(u) ? "Opera"
    : /Firefox|FxiOS/.test(u) ? "Firefox" : /Chrome|CriOS/.test(u) ? "Chrome" : /Safari/.test(u) ? "Safari" : "Браузер";
  const ua = os + " · " + br;
  const type = /iPhone|iPad|Android/.test(u) ? "Телефон" : "Ноутбук";

  // Перегляд сторінки → «Логи» в таблиці (не частіше ніж раз на 30 хв для тієї самої сторінки)
  function logView() {
    if (!UAL_API_URL || !device) return;
    const page = (location.pathname.split("/").pop().replace(/\.html$/, "") || "index") + location.search;
    const key = "ual-view-" + page;
    if (Date.now() - (Number(get(key)) || 0) < 30 * 60 * 1000) return;
    set(key, String(Date.now()));
    const body = JSON.stringify({ action: "view", page, title: document.title, device, ua, type, token });
    try { fetch(UAL_API_URL, { method: "POST", body, mode: "no-cors", keepalive: true }); } catch (e) {}
  }

  // Екран блокування для пристроїв, заблокованих на весь сайт.
  // Статус і дані перевіряються раз на 20 с, поки вкладка відкрита й видима (швидкий сервер, ~0,1 с).
  // «Пульс» для аркуша «Онлайн» (його Worker пересилає в Apps Script) — як і раніше, не частіше ніж раз на хвилину.
  const CHECK_MS = 20 * 1000, PULSE_MS = 60 * 1000;
  let checking = null;                            // запит, що вже йде (його й повертаємо, а не новий)

  function showBlocked() {
    if (document.getElementById("ual-blocked")) return;
    document.documentElement.classList.add("ual-blocked");
    const el = document.createElement("div");
    el.id = "ual-blocked";
    el.className = "block-screen";
    el.innerHTML = `<div class="block-box"><div class="block-ico">🔒</div><h1>Тебе заблокував власник сайту</h1>
      <p>…або ти просто не уалівець 🙂</p>
      <button class="btn" type="button" id="ual-retry">Спробувати ще раз</button>
      <p class="block-note">Якщо це помилка — напиши власнику сайту й назви код пристрою: <b>${esc(device)}</b></p></div>`;
    document.body.appendChild(el);
    document.getElementById("ual-retry").addEventListener("click", (e) => {
      e.target.disabled = true;
      e.target.textContent = "Перевіряємо…";
      checkBlock(true).finally(() => {
        const btn = document.getElementById("ual-retry");
        if (btn) { btn.disabled = false; btn.textContent = "Спробувати ще раз"; }
      });
    });
  }

  function checkBlock(force = false) {
    if (!UAL_API_URL || !device) return Promise.resolve();
    let cached = {};
    try { cached = JSON.parse(get("ual-block") || "{}"); } catch (e) {}
    if (cached.block === "site") showBlocked();
    if (checking) return checking;
    if (!force && Date.now() - (cached.t || 0) < CHECK_MS - 5000) return Promise.resolve(null);
    // Один запит на все: хто ти, бани, повідомлення і дані всіх розділів (?all). Спершу — швидкий сервер.
    const pulse = token && document.visibilityState === "visible" && (force || Date.now() - (Number(get("ual-pulse")) || 0) >= PULSE_MS - 5000);
    if (pulse) set("ual-pulse", String(Date.now()));
    const q = "device=" + encodeURIComponent(device) + "&token=" + encodeURIComponent(token) +
        "&type=" + encodeURIComponent(type) + "&ua=" + encodeURIComponent(ua) +
        (pulse ? "&page=" + encodeURIComponent(document.title.replace(/^УАЛ \| /, "")) : "") + "&t=" + Date.now();
    const direct = () => fetch(UAL_API_URL + "?all=1&" + q).then((r) => r.json());
    const ask = UAL_EDGE_URL
      ? fetch(UAL_EDGE_URL + "/all?" + q, { signal: AbortSignal.timeout ? AbortSignal.timeout(4000) : undefined })
          .then((r) => (r.ok ? r.json() : Promise.reject(r.status))).then((r) => (r && r.ok ? r : direct())).catch(direct)
      : direct();
    return (checking = ask
      .then((r) => {
        if (!r || !r.ok) return null;
        if (r.data && typeof r.data === "object") saveData(r.data, r.v);
        set("ual-block", JSON.stringify({ block: r.block || "", t: Date.now() }));
        gate = r.gate === true ? "1" : "0"; set("ual-gate", gate);
        if (r.newToken) { token = r.newToken; set("ual-token", token); }   // перехід зі старого входу на код пристрою
        if (r.who === "ok") {
          if (r.name && r.name !== me) { me = r.name; set("ual-me", me); }
          if (r.role && r.role !== role) { role = r.role; set("ual-role", role); }
        }
        if (r.who === "none") clearIdentity();
        try { window.dispatchEvent(new Event("ual:who")); } catch (e) {}   // футер оновить «Ти: …»
        if (Array.isArray(r.hide)) {                                        // які розділи «зникають» (аркуш «Бани»; гостям — розділи лише для своїх)
          const v = JSON.stringify(r.hide.slice().sort());
          if (v !== (get("ual-hide") || "[]")) { set("ual-hide", v); try { window.dispatchEvent(new Event("ual:hide")); } catch (e) {} }
        }
        if (r.maint && typeof r.maint === "object") {                      // тех роботи
          const m = JSON.stringify(r.maint);
          if (m !== get("ual-maint")) { set("ual-maint", m); try { window.dispatchEvent(new Event("ual:maint")); } catch (e) {} }
        }
        if (Array.isArray(r.notices)) {                                     // повідомлення від адміна
          set("ual-notices", JSON.stringify(r.notices));
          try { window.dispatchEvent(new Event("ual:notices")); } catch (e) {}
        }
        if (gate === "1" && !token) { toVhid(); return r; }
        if (r.block === "site") showBlocked();
        else if (document.getElementById("ual-blocked")) location.reload();
        return r;
      })
      .catch(() => null)
      .finally(() => { checking = null; }));
  }

  // Свіжі дані розділів → у браузер; сторінки, що їх показують, оновлюються самі (подія ual:data)
  // v — коли зроблено ці дані на сервері. Якщо людина щойно щось записала (putData), а знімок швидкого
  // сервера старший за цей запис — лишаємо своє, доки не прийде новіший знімок.
  function saveData(d, v) {
    set("ual-d-at", String(Date.now()));
    SECTIONS.forEach((k) => {
      if (!d[k]) return;
      if (v && v < (Number(get("ual-d-w-" + k)) || 0)) return;
      const val = JSON.stringify(d[k]);
      if (val === get("ual-d-" + k)) return;
      set("ual-d-" + k, val);
      try { window.dispatchEvent(new CustomEvent("ual:data", { detail: k })); } catch (e) {}
    });
  }
  // Розділ для сторінки: cb(дані) одразу з браузера (якщо є), потім — щойно прийде свіже й воно інше.
  // legacy — назва старого окремого запиту (?schedule=1…), якщо сервер ще не вміє ?all.
  const LEGACY = { schedule: "schedule", f4cal: "f4cal", members: "members", council: "council", bdays: "birthdays", f4: "f4" };
  const FRESH_MS = 20 * 1000;
  function data(key, cb) {
    let last = get("ual-d-" + key), done = false;
    const give = (v, cachedNow) => { done = true; try { cb(v, cachedNow); } catch (e) { console.error(e); } };
    if (last) { try { give(JSON.parse(last), true); } catch (e) { last = ""; } }
    window.addEventListener("ual:data", (e) => {
      if (e.detail !== key) return;
      const v = get("ual-d-" + key);
      if (v && v !== last) { last = v; give(JSON.parse(v), false); }
    });
    if (last && Date.now() - (Number(get("ual-d-at")) || 0) < FRESH_MS) return;
    checkBlock(true).then((r) => {
      if (r && r.data) { if (!done && r.data[key]) give(r.data[key], false); return; }
      if (r && r.block === "site") return;
      // сервер без ?all (старий скрипт) або недоступний — окремий запит, як раніше
      fetch(UAL_API_URL + "?" + LEGACY[key] + "=1&token=" + encodeURIComponent(token) + "&t=" + Date.now())
        .then((x) => x.json())
        .then((x) => { const v = JSON.stringify(x); if (x && x.ok) set("ual-d-" + key, v); if (v !== last) { last = v; give(x, false); } })
        .catch(() => { if (!done) give(null, false); });
    });
  }
  // Після запису (заявка F4 тощо) сторінка кладе свіжу відповідь сюди, щоб інші сторінки її теж бачили
  function putData(key, patch) {
    let cur = {};
    try { cur = JSON.parse(get("ual-d-" + key) || "{}"); } catch (e) {}
    set("ual-d-" + key, JSON.stringify(Object.assign(cur, patch)));
    set("ual-d-w-" + key, String(Date.now()));
  }

  // Періодична перевірка лише для видимої вкладки
  setInterval(() => { if (document.visibilityState === "visible") checkBlock(); }, CHECK_MS);
  // Вкладку сховали/закрили — «пішов»; повернулись — одразу пульс
  function bye() {
    if (!UAL_API_URL || !token || get("ual-bye")) return;
    set("ual-bye", "1");
    const body = JSON.stringify({ action: "bye", device, ua, type, token });
    try { navigator.sendBeacon ? navigator.sendBeacon(UAL_API_URL, new Blob([body], { type: "text/plain" })) : fetch(UAL_API_URL, { method: "POST", body, mode: "no-cors", keepalive: true }); } catch (e) {}
  }
  function back() { if (get("ual-bye")) { set("ual-bye", ""); checkBlock(true); } else checkBlock(); }
  document.addEventListener("visibilitychange", () => { document.visibilityState === "visible" ? back() : bye(); });
  window.addEventListener("pagehide", bye);
  if (document.visibilityState === "visible" && get("ual-bye")) setTimeout(back, 300);

  // Перший візит без коду, а стан перемикача ще невідомий: ховаємо сторінку, поки не спитаємо сервер
  if (!token && !onVhid && gate === "") {
    document.documentElement.style.visibility = "hidden";
    const show = () => { if (!(gate === "1" && !token)) document.documentElement.style.visibility = ""; };
    setTimeout(show, 2500);
    checkBlock(true).finally(show);
  }

  // Повідомлення від адміна: останні отримані (щоб показати одразу) і «Зрозуміло»
  // гість (без входу) закриває лише в цьому браузері — ID закритих тримаємо локально
  const closed = () => { try { return JSON.parse(get("ual-notices-closed") || "[]"); } catch (e) { return []; } };
  function notices() {
    let list = [];
    try { list = JSON.parse(get("ual-notices") || "[]"); } catch (e) {}
    const c = closed();
    return list.filter((n) => n.kind === "pinned" || c.indexOf(n.id) < 0);
  }
  function noticeSeen(id) {
    set("ual-notices-closed", JSON.stringify(closed().concat(id).slice(-200)));
    if (!token) return;
    const body = JSON.stringify({ action: "noticeSeen", id, device, ua, type, token });
    try { fetch(UAL_API_URL, { method: "POST", body, mode: "no-cors", keepalive: true }); } catch (e) {}
  }

  const maint = () => { try { return JSON.parse(get("ual-maint") || "{}"); } catch (e) { return {}; } };

  // Дні народження — лише для тих, хто ввійшов: cb(список) одразу з кешу, потім — свіжий із таблиці.
  // Елемент списку: { n: "Прізвище Ім'я По батькові", d: день, m: місяць } (d = m = 0 — дата не вказана)
  function birthdays(cb) {
    if (!token) return cb(null);
    data("bdays", (r) => {
      if (!r) return cb([]);
      if (r.auth === false) { clearIdentity(); return cb(null); }
      cb(r.ok && Array.isArray(r.people) ? r.people : []);
    });
  }

  return {
    device, ua, type, logView, checkBlock, setIdentity, clearIdentity, logout, notices, noticeSeen, maint, birthdays, data, putData,
    get token() { return token; }, hidden() { try { return JSON.parse(get("ual-hide") || "[]"); } catch (e) { return []; } }, get me() { return me; }, get role() { return role; },
    lastName: () => get("ual-last-name"),
    rememberName: (n) => set("ual-last-name", n),
  };
})();
