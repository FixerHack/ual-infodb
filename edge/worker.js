// Швидкий сервер сайту УАЛ (Cloudflare Worker).
//
// Apps Script відповідає 1–3 с. Тому він сам щохвилини (коли щось змінилось) надсилає сюди знімок
// усього, що бачать люди (google-apps-script/Code.gs → edgeSnapshot_), а сайт питає вже Worker:
// відповідь за десятки мілісекунд. Логіка входу, банів і «зникання» розділів — та сама, що в Apps Script.
//
//   GET  /all?token=&device=&type=&ua=&page=  — те саме, що Apps Script ?all=1
//   POST /snapshot  (Authorization: Bearer EDGE_SECRET)  — новий знімок від Apps Script
//   GET  /health   — чи є знімок і скільки йому
//
// Якщо знімка немає, він застарів або код сесії незнайомий (людина щойно ввійшла) — Worker просто
// передає запит в Apps Script, тож сайт працює завжди.

const STALE_MS = 45 * 60 * 1000;   // Apps Script надсилає знімок щонайменше раз на 20 хв
const MEM_MS = 15 * 1000;          // скільки тримати знімок у пам'яті, не питаючи KV
const SECTIONS = ["schedule", "f4cal", "members", "council", "bdays", "f4"];
const NEED_LOGIN = { ok: false, auth: false, error: "Спершу підтверди, хто ти" };
const HIDDEN = { ok: false, hidden: true, error: "Сторінку не знайдено" };

let mem = null, memAt = 0;

const cleanToken = (t) => String(t || "").replace(/[^a-z0-9]/gi, "").slice(0, 32);
const cleanDev = (d) => String(d || "").replace(/[^a-z0-9]/gi, "").slice(0, 24);

async function sha(s) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function cors(req, env) {
  const origin = req.headers.get("Origin") || "";
  const allowed = String(env.ALLOWED_ORIGINS || "").split(",").map((x) => x.trim()).filter(Boolean);
  return {
    "Access-Control-Allow-Origin": allowed.includes(origin) ? origin : allowed[0] || "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Expose-Headers": "X-Edge",
    "Vary": "Origin",
  };
}
const json = (o, req, env, extra) => new Response(JSON.stringify(o), {
  headers: Object.assign({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }, cors(req, env), extra || {}),
});

async function snapshot(env) {
  if (mem && Date.now() - memAt < MEM_MS) return mem;
  const s = await env.SNAP.get("snap", { type: "json", cacheTtl: 30 });
  if (s) { mem = s; memAt = Date.now(); }
  return s;
}

// Сесія, якої ще немає в знімку (людина щойно ввійшла): один раз питаємо Apps Script ?check (~2 с)
// і запам'ятовуємо на LEARN_S секунд — у пам'яті й у кеші Cloudflare. Далі відповідаємо зі знімка.
// Якщо прийшов знімок, зроблений помітно пізніше (LEARN_GRACE_MS), а сесії в ньому немає — її закрили
// («Вийти з пристрою», вихід на сайті): забуваємо й питаємо Apps Script.
const LEARN_S = 600, LEARN_GRACE_MS = 30 * 1000, learned = new Map();
const learnKey = (h) => new Request("https://edge.internal/s/" + h);
async function learnSession(h, token, dev, env) {
  const m = learned.get(h);
  if (m && m.until > Date.now()) return m.s;
  try {
    const hit = await caches.default.match(learnKey(h));
    if (hit) { const s = await hit.json(); learned.set(h, { s, until: Date.now() + 60000 }); return s; }   // s.at — коли вивчили
  } catch (e) {}
  let r;
  try {
    const q = new URLSearchParams({ check: "1", token, device: dev });
    r = await (await fetch(env.APPS_URL + "?" + q.toString(), { redirect: "follow" })).json();
  } catch (e) { return null; }
  if (!r || r.who !== "ok" || !r.name) return null;
  const s = { n: r.name, d: dev, at: Date.now() };
  learned.set(h, { s, until: Date.now() + LEARN_S * 1000 });
  try { await caches.default.put(learnKey(h), new Response(JSON.stringify(s), { headers: { "Cache-Control": "max-age=" + LEARN_S } })); } catch (e) {}
  return s;
}

// Запасний шлях: той самий запит — в Apps Script
async function proxy(url, req, env, why) {
  const q = new URLSearchParams(url.searchParams);
  q.set("all", "1");
  try {
    const r = await fetch(env.APPS_URL + "?" + q.toString(), { redirect: "follow" });
    return new Response(await r.text(), {
      status: r.status,
      headers: Object.assign({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Edge": "proxy:" + why }, cors(req, env)),
    });
  } catch (e) {
    return json({ ok: false, error: "Сервер недоступний" }, req, env, { "X-Edge": "down" });
  }
}

async function all(url, req, env, ctx) {
  const s = await snapshot(env);
  if (!s || Date.now() - s.v > STALE_MS) return proxy(url, req, env, s ? "stale" : "empty");
  const p = url.searchParams, token = cleanToken(p.get("token")), dev = cleanDev(p.get("device"));
  const bansOf = (k) => (k && s.bans[String(k).toLowerCase()]) || [];
  const gb = bansOf(dev);
  const res = {
    ok: true, block: gb.includes(s.all) ? "site" : gb.includes(s.books) ? "books" : "", gate: s.gate, who: "",
    notices: s.notices, maint: s.maint, hide: s.members.concat(gb.filter((x) => x !== s.all && !s.members.includes(x))),
    v: s.v, edge: true,
  };
  let person = null, name = "", how = "hit";
  if (token) {
    const h = await sha(token);
    let sess = s.sessions[h];
    if (!sess) {
      sess = await learnSession(h, token, dev, env); how = "learned";
      if (sess && s.v > (sess.at || 0) + LEARN_GRACE_MS) {                  // свіжіший знімок без цієї сесії — її закрили
        learned.delete(h);
        try { await caches.default.delete(learnKey(h)); } catch (e) {}
        sess = null;
      }
    }
    if (!sess || !s.people[sess.n]) return proxy(url, req, env, "session");   // невідома / закрита сесія — хай вирішує Apps Script
    person = s.people[sess.n];
    const banned = [...new Set(person.nb.concat(bansOf(sess.d), bansOf(dev)))];
    if (banned.includes(s.all)) return json(Object.assign(res, { block: "site", who: "blocked" }), req, env, { "X-Edge": how });
    name = sess.n;
    Object.assign(res, { who: "ok", name, role: person.r, notices: person.notices, block: banned.includes(s.books) ? "books" : res.block });
    res.hide = banned.filter((x) => x !== s.all);
    res.sched = !res.hide.includes("Розклад");
    // «Онлайн» і «Востаннє на сайті» веде Apps Script — повідомляємо його у фоні, людина не чекає
    if (p.get("page")) {
      const q = new URLSearchParams(p); q.delete("all"); q.set("check", "1");
      ctx.waitUntil(fetch(env.APPS_URL + "?" + q.toString(), { redirect: "follow" }).catch(() => {}));
    }
  }
  res.data = {};
  for (const k of SECTIONS) {
    if (!person) { res.data[k] = k === "f4" ? Object.assign({ test: s.f4test }, NEED_LOGIN) : NEED_LOGIN; continue; }
    if (res.hide.includes(s.labels[k])) { res.data[k] = HIDDEN; continue; }
    if (k === "f4") res.data[k] = person.f4;
    else if (k === "schedule") res.data[k] = Object.assign({}, res.hide.includes("F4") ? s.schedNoF4 : s.shared.schedule, { name });
    else if (k === "members") res.data[k] = Object.assign({}, s.shared.members, { name, role: person.r });
    else if (k === "bdays") res.data[k] = s.shared.bdays;
    else res.data[k] = Object.assign({}, s.shared[k], { name });
  }
  return json(res, req, env, { "X-Edge": how });
}

async function putSnapshot(req, env) {
  const auth = req.headers.get("Authorization") || "";
  const want = "Bearer " + (env.EDGE_SECRET || "");
  if (!env.EDGE_SECRET || (await sha(auth)) !== (await sha(want))) return new Response("forbidden", { status: 403 });
  let s;
  try { s = await req.json(); } catch (e) { return new Response("bad json", { status: 400 }); }
  if (!s || typeof s.v !== "number" || !s.sessions || !s.people || !s.shared) return new Response("bad snapshot", { status: 400 });
  await env.SNAP.put("snap", JSON.stringify(s));
  mem = s; memAt = Date.now();
  return new Response("ok");
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { headers: cors(req, env) });
    if (url.pathname === "/snapshot" && req.method === "POST") return putSnapshot(req, env);
    if (url.pathname === "/all" && req.method === "GET") return all(url, req, env, ctx);
    if (url.pathname === "/health") {                    // лише чи є знімок і його вік — без лічильників сесій і людей
      const s = await snapshot(env);
      return json({ ok: !!s, age: s ? Math.round((Date.now() - s.v) / 1000) : null }, req, env);
    }
    return new Response("not found", { status: 404 });
  },
};
