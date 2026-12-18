// Awizacja – jedno API (Netlify Function v2) z Netlify Blobs jako bazą.
import { getStore } from "@netlify/blobs";
import crypto from "node:crypto";

const TZ = "Europe/Warsaw";
const STORE = "awizacja-v2";

const DEFAULT_TYPES = {
  kraj: {
    label: "KRAJ",
    gates: [1, 2, 6, 7, 8],
    times: ["10:30", "11:30", "12:30", "13:30", "14:30", "15:30", "16:30", "17:30", "18:30", "19:30", "20:30"],
    durationMin: 60,
  },
  eksport: {
    label: "EKSPORT",
    gates: [3, 4],
    times: ["06:00", "08:30", "11:00", "14:00", "16:30", "19:00"],
    durationMin: 0,
  },
};

// ---------- pomocnicze ----------
let _store = null;
export function _setStore(s) { _store = s; } // do testów lokalnych
function store() {
  if (!_store) _store = getStore({ name: STORE, consistency: "strong" });
  return _store;
}

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
const fail = (msg, status = 400) => json({ error: msg }, status);

function nowPL() {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23",
    }).formatToParts(new Date()).map((x) => [x.type, x.value])
  );
  const date = `${p.year}-${p.month}-${p.day}`;
  return { date, time: `${p.hour}:${p.minute}`, dow: new Date(date + "T12:00:00Z").getUTCDay() };
}
function addDays(date, n) {
  const d = new Date(date + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
// Dni widoczne do awizacji: pon–pt bieżącego tygodnia od dziś; w niedzielę cały następny tydzień; w sobotę nic.
export function visibleDays(now = nowPL()) {
  const { date, dow } = now;
  if (dow === 6) return [];
  if (dow === 0) return [1, 2, 3, 4, 5].map((i) => addDays(date, i));
  const out = [];
  for (let d = dow; d <= 5; d++) out.push(addDays(date, d - dow));
  return out;
}
// Terminy nie wygasają w ciągu dnia – wszystkie godziny dostępne cały dzień.
function isPast(date, time, now = nowPL()) {
  return date < now.date;
}

async function getJSON(key, fallback) {
  const v = await store().get(key, { type: "json" });
  return v ?? fallback;
}
async function getWithEtag(key) {
  const r = await store().getWithMetadata(key, { type: "json" });
  return r ? { data: r.data, etag: r.etag } : { data: null, etag: null };
}
// Zapis warunkowy: zwraca true, gdy się udał (nikt nie zmienił w międzyczasie).
async function setIf(key, data, etag) {
  const opts = etag ? { onlyIfMatch: etag } : { onlyIfNew: true };
  const r = await store().setJSON(key, data, opts);
  return r === undefined || r === null ? true : r.modified !== false;
}
// Odczyt-modyfikacja-zapis z ponowieniem przy konflikcie.
async function mutate(key, fn, empty) {
  for (let i = 0; i < 8; i++) {
    const { data, etag } = await getWithEtag(key);
    const cur = data ?? structuredClone(empty);
    const res = await fn(cur);
    if (res && res.error) return res;
    if (await setIf(key, cur, etag)) return res || { ok: true };
    await new Promise((r) => setTimeout(r, 40 + Math.random() * 80));
  }
  return { error: "Serwer zajęty, spróbuj ponownie", status: 503 };
}

// ---------- konfiguracja i bezpieczeństwo ----------
async function loadConfig() {
  let cfg = await getJSON("config", null);
  if (!cfg) {
    const secret = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");
    const fresh = {
      secret,
      adminPinHash: hmac(secret, "pin:0000"),
      types: DEFAULT_TYPES,
      disabledGates: { kraj: [], eksport: [] },
      disabledDays: {}, // "kraj|2026-12-22": [3]
      tvCodes: [],
    };
    await store().setJSON("config", fresh, { onlyIfNew: true });
    cfg = await getJSON("config", fresh);
  }
  return cfg;
}
const hmac = (secret, s) => crypto.createHmac("sha256", secret).update(s).digest("hex");
const b64 = (s) => Buffer.from(s).toString("base64url");
function sign(cfg, payload) {
  const body = b64(JSON.stringify(payload));
  return body + "." + hmac(cfg.secret, "tok:" + body);
}
function verify(cfg, token) {
  if (!token || !token.includes(".")) return null;
  const [body, sig] = token.split(".");
  const good = hmac(cfg.secret, "tok:" + body);
  if (sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString());
    if (p.exp && p.exp < Date.now()) return null;
    return p;
  } catch { return null; }
}

const attempts = new Map(); // limit prób logowania (na instancję)
function tooMany(ip) {
  const now = Date.now();
  const a = (attempts.get(ip) || []).filter((t) => now - t < 15 * 60 * 1000);
  attempts.set(ip, a);
  return a.length >= 10;
}

async function auth(req, cfg) {
  const h = req.headers.get("authorization") || "";
  const p = verify(cfg, h.replace(/^Bearer\s+/i, ""));
  if (!p) return null;
  if (p.role === "driver") {
    const drivers = await getJSON("drivers", []);
    const d = drivers.find((x) => x.id === p.id);
    if (!d) return null;
    return { role: "driver", id: d.id, name: d.name };
  }
  if (p.role === "tv") {
    if (!cfg.tvCodes.some((c) => c.id === p.tid)) return null;
    return { role: "tv" };
  }
  if (p.role === "admin") return { role: "admin", name: "Administrator" };
  return null;
}

// ---------- dane dnia ----------
const dayKey = (type, date) => `b/${type}/${date}`;
const slotId = (time, gate) => `${time}|${gate}`;

function gateDisabled(cfg, type, date, gate) {
  return (cfg.disabledGates[type] || []).includes(gate) ||
    (cfg.disabledDays[`${type}|${date}`] || []).includes(gate);
}

function endLabel(time, dur) {
  if (!dur) return time;
  const [h, m] = time.split(":").map(Number);
  const t = h * 60 + m + dur;
  return `${time}-${String(Math.floor(t / 60) % 24).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}

async function dayView(cfg, user, type, date) {
  const t = cfg.types[type];
  const book = (await getJSON(dayKey(type, date), { slots: {} })).slots;
  const now = nowPL();
  const rows = t.times.map((time) => ({
    time,
    label: endLabel(time, t.durationMin),
    past: isPast(date, time, now),
    cells: t.gates.map((gate) => {
      const b = book[slotId(time, gate)];
      const disabled = gateDisabled(cfg, type, date, gate);
      const cell = { gate, disabled, status: b ? "taken" : "free" };
      if (b) {
        if (user.role === "driver") { if (b.driverId === user.id) cell.status = "mine"; }
        else { cell.name = b.name; cell.driverId = b.driverId; }
      }
      return cell;
    }),
  }));
  const mine = user.role === "driver"
    ? Object.entries(book).find(([, b]) => b.driverId === user.id)
    : null;
  return {
    type, label: t.label, date, gates: t.gates, rows,
    disabledGates: t.gates.filter((g) => gateDisabled(cfg, type, date, g)),
    mine: mine ? { time: mine[0].split("|")[0], gate: Number(mine[0].split("|")[1]) } : null,
  };
}

function freeCount(cfg, type, date, slots) {
  const t = cfg.types[type];
  const now = nowPL();
  let n = 0;
  for (const time of t.times) {
    if (isPast(date, time, now)) continue;
    for (const g of t.gates) if (!gateDisabled(cfg, type, date, g) && !slots[slotId(time, g)]) n++;
  }
  return n;
}

// ---------- rezerwacja ----------
async function book(cfg, type, date, time, gate, driver) {
  const t = cfg.types[type];
  if (!t) return { error: "Nieznany rodzaj awizacji" };
  if (!visibleDays().includes(date)) return { error: "Ten dzień nie jest dostępny do awizacji" };
  if (!t.times.includes(time) || !t.gates.includes(gate)) return { error: "Nieprawidłowy termin" };
  if (isPast(date, time)) return { error: "Ten termin już minął" };
  if (gateDisabled(cfg, type, date, gate)) return { error: `Brama ${gate} jest wyłączona` };
  return mutate(dayKey(type, date), (cur) => {
    const id = slotId(time, gate);
    const existing = cur.slots[id];
    if (existing && existing.driverId !== driver.id) return { error: "Ten termin został właśnie zajęty", status: 409 };
    for (const [k, b] of Object.entries(cur.slots)) if (b.driverId === driver.id) delete cur.slots[k]; // przeniesienie
    cur.slots[id] = { driverId: driver.id, name: driver.name, at: new Date().toISOString() };
    return { ok: true, time, gate, date, type };
  }, { slots: {} });
}

async function cancel(type, date, match) {
  return mutate(dayKey(type, date), (cur) => {
    let n = 0;
    for (const [k, b] of Object.entries(cur.slots)) if (match(k, b)) { delete cur.slots[k]; n++; }
    if (!n) return { error: "Nie znaleziono rezerwacji", status: 404 };
    return { ok: true };
  }, { slots: {} });
}

async function upcomingFor(cfg, driverId) {
  const out = [];
  const days = visibleDays();
  for (const type of Object.keys(cfg.types)) {
    for (const date of days) {
      const s = (await getJSON(dayKey(type, date), { slots: {} })).slots;
      for (const [k, b] of Object.entries(s)) {
        if (driverId && b.driverId !== driverId) continue;
        const [time, gate] = k.split("|");
        out.push({ type, label: cfg.types[type].label, date, time, gate: Number(gate), name: b.name, driverId: b.driverId });
      }
    }
  }
  return out.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
}

// ---------- router ----------
export default async (req, context) => {
  try {
    const url = new URL(req.url);
    const path = url.pathname.replace(/^\/api/, "").replace(/\/$/, "") || "/";
    const method = req.method;
    const body = method === "GET" ? {} : await req.json().catch(() => ({}));
    const cfg = await loadConfig();

    // --- logowanie ---
    if (path === "/login" && method === "POST") {
      const ip = context?.ip || req.headers.get("x-nf-client-connection-ip") || "x";
      if (tooMany(ip)) return fail("Za dużo prób. Spróbuj za kilka minut.", 429);
      const pin = String(body.pin || "").trim();
      const h = hmac(cfg.secret, "pin:" + pin);
      const exp = Date.now() + 30 * 864e5;
      if (h === cfg.adminPinHash) return json({ token: sign(cfg, { role: "admin", exp }), role: "admin", name: "Administrator" });
      const drivers = await getJSON("drivers", []);
      const d = drivers.find((x) => x.pinHash === h);
      if (d) return json({ token: sign(cfg, { role: "driver", id: d.id, exp }), role: "driver", name: d.name });
      attempts.get(ip)?.push(Date.now()) ?? attempts.set(ip, [Date.now()]);
      return fail("Nieprawidłowy PIN", 401);
    }
    if (path === "/tv-login" && method === "POST") {
      const ip = context?.ip || "x";
      if (tooMany(ip)) return fail("Za dużo prób. Spróbuj za kilka minut.", 429);
      const code = String(body.code || "").trim().toUpperCase();
      const c = cfg.tvCodes.find((x) => x.hash === hmac(cfg.secret, "tv:" + code));
      if (!c) { attempts.get(ip)?.push(Date.now()) ?? attempts.set(ip, [Date.now()]); return fail("Nieprawidłowy kod TV", 401); }
      return json({ token: sign(cfg, { role: "tv", tid: c.id }) }); // bez wygasania – do unieważnienia przez admina
    }

    const user = await auth(req, cfg);
    if (!user) return fail("Zaloguj się ponownie", 401);
    const isAdmin = user.role === "admin";
    const types = Object.keys(cfg.types);
    const okType = (t) => types.includes(t);

    if (path === "/me") return json({ role: user.role, name: user.name || "" });

    if (path === "/days" && method === "GET") {
      const type = url.searchParams.get("type");
      if (!okType(type)) return fail("Nieznany rodzaj");
      const days = visibleDays();
      const out = [];
      for (const date of days) {
        const s = (await getJSON(dayKey(type, date), { slots: {} })).slots;
        out.push({
          date, free: freeCount(cfg, type, date, s),
          mine: user.role === "driver" ? Object.values(s).some((b) => b.driverId === user.id) : undefined,
        });
      }
      return json({ type, label: cfg.types[type].label, days, list: out, saturday: nowPL().dow === 6 });
    }

    if (path === "/day" && method === "GET") {
      const type = url.searchParams.get("type");
      const date = url.searchParams.get("date") || "";
      if (!okType(type) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail("Zły dzień");
      return json(await dayView(cfg, user, type, date));
    }

    if (path === "/tv" && method === "GET") {
      if (!(isAdmin || user.role === "tv")) return fail("Brak dostępu", 403);
      const date = url.searchParams.get("date");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) return fail("Zły dzień");
      const out = [];
      for (const t of types) out.push(await dayView(cfg, { role: "tv" }, t, date));
      return json({ date, now: nowPL(), views: out });
    }

    if (path === "/book" && method === "POST") {
      const { type, date, time } = body;
      const gate = Number(body.gate);
      let driver = user;
      if (isAdmin) {
        const d = (await getJSON("drivers", [])).find((x) => x.id === body.driverId);
        if (!d) return fail("Wybierz kierowcę");
        driver = d;
      } else if (user.role !== "driver") return fail("Brak dostępu", 403);
      const r = await book(cfg, type, date, time, gate, driver);
      return r.error ? fail(r.error, r.status || 400) : json(r);
    }

    if (path === "/cancel" && method === "POST") {
      const { type, date } = body;
      if (!okType(type)) return fail("Nieznany rodzaj");
      let r;
      if (isAdmin) r = await cancel(type, date, (k) => k === slotId(body.time, Number(body.gate)));
      else if (user.role === "driver") r = await cancel(type, date, (k, b) => b.driverId === user.id);
      else return fail("Brak dostępu", 403);
      return r.error ? fail(r.error, r.status || 400) : json(r);
    }

    if (path === "/my" && method === "GET") {
      if (user.role !== "driver") return fail("Brak dostępu", 403);
      return json({ list: (await upcomingFor(cfg, user.id)).map(({ name, driverId, ...x }) => x) });
    }

    // --- administrator ---
    if (!isAdmin) return fail("Brak dostępu", 403);

    if (path === "/admin/state" && method === "GET") {
      const drivers = (await getJSON("drivers", [])).map(({ pinHash, ...d }) => d).sort((a, b) => a.name.localeCompare(b.name, "pl"));
      return json({
        drivers, types: cfg.types, disabledGates: cfg.disabledGates, disabledDays: cfg.disabledDays,
        tvCodes: cfg.tvCodes.map(({ hash, ...c }) => c), days: visibleDays(),
      });
    }

    if (path === "/admin/drivers" && method === "POST") {
      const name = String(body.name || "").trim();
      const pin = String(body.pin || "").trim();
      if (name.length < 3) return fail("Podaj imię i nazwisko");
      if (!/^\d{4,6}$/.test(pin)) return fail("PIN musi mieć 4–6 cyfr");
      const h = hmac(cfg.secret, "pin:" + pin);
      if (h === cfg.adminPinHash) return fail("Ten PIN jest zajęty");
      const r = await mutate("drivers", (list) => {
        if (list.some((d) => d.pinHash === h)) return { error: "Ten PIN ma już inny kierowca" };
        if (body.id) {
          const d = list.find((x) => x.id === body.id);
          if (!d) return { error: "Nie ma takiego kierowcy", status: 404 };
          d.name = name; d.pinHash = h;
        } else list.push({ id: crypto.randomUUID(), name, pinHash: h });
        return { ok: true };
      }, []);
      return r.error ? fail(r.error, r.status || 400) : json(r);
    }

    if (path === "/admin/drivers/rename" && method === "POST") {
      const name = String(body.name || "").trim();
      if (name.length < 3) return fail("Podaj imię i nazwisko");
      const r = await mutate("drivers", (list) => {
        const d = list.find((x) => x.id === body.id);
        if (!d) return { error: "Nie ma takiego kierowcy", status: 404 };
        d.name = name; return { ok: true };
      }, []);
      return r.error ? fail(r.error, r.status || 400) : json(r);
    }

    if (path === "/admin/drivers/delete" && method === "POST") {
      const r = await mutate("drivers", (list) => {
        const i = list.findIndex((x) => x.id === body.id);
        if (i < 0) return { error: "Nie ma takiego kierowcy", status: 404 };
        list.splice(i, 1); return { ok: true };
      }, []);
      if (r.error) return fail(r.error, r.status || 400);
      for (const t of types) for (const d of visibleDays()) await cancel(t, d, (k, b) => b.driverId === body.id);
      return json({ ok: true });
    }

    if (path === "/admin/gates" && method === "POST") {
      const { type, date, enabled } = body;
      const gate = Number(body.gate);
      if (!okType(type) || !cfg.types[type].gates.includes(gate)) return fail("Zła brama");
      await mutate("config", (c) => {
        const key = date ? `${type}|${date}` : null;
        const arr = key ? (c.disabledDays[key] ||= []) : (c.disabledGates[type] ||= []);
        const i = arr.indexOf(gate);
        if (enabled && i >= 0) arr.splice(i, 1);
        if (!enabled && i < 0) arr.push(gate);
        if (key && !arr.length) delete c.disabledDays[key];
        return { ok: true };
      }, cfg);
      // ostrzeżenie: istniejące rezerwacje na tej bramie
      const affected = (await upcomingFor(cfg, null)).filter((b) => b.type === type && b.gate === gate && (!date || b.date === date));
      return json({ ok: true, affected: enabled ? [] : affected });
    }

    if (path === "/admin/admin-pin" && method === "POST") {
      const pin = String(body.pin || "");
      if (!/^\d{4,6}$/.test(pin)) return fail("PIN musi mieć 4–6 cyfr");
      const h = hmac(cfg.secret, "pin:" + pin);
      if ((await getJSON("drivers", [])).some((d) => d.pinHash === h)) return fail("Ten PIN ma kierowca");
      await mutate("config", (c) => { c.adminPinHash = h; return { ok: true }; }, cfg);
      return json({ ok: true });
    }

    if (path === "/admin/types" && method === "POST") {
      const { type } = body;
      if (!okType(type)) return fail("Nieznany rodzaj");
      const gates = [...new Set((body.gates || []).map(Number).filter((n) => n > 0 && n < 100))].sort((a, b) => a - b);
      const times = [...new Set((body.times || []).filter((s) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s)))].sort();
      if (!gates.length || !times.length) return fail("Podaj bramy i godziny");
      await mutate("config", (c) => { c.types[type] = { ...c.types[type], gates, times }; return { ok: true }; }, cfg);
      return json({ ok: true });
    }

    if (path === "/admin/tv-code" && method === "POST") {
      const code = Array.from(crypto.randomBytes(6)).map((b) => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[b % 32]).join("");
      const id = crypto.randomUUID();
      await mutate("config", (c) => { c.tvCodes.push({ id, hash: hmac(c.secret, "tv:" + code), created: new Date().toISOString() }); return { ok: true }; }, cfg);
      return json({ ok: true, code, id });
    }
    if (path === "/admin/tv-code/delete" && method === "POST") {
      await mutate("config", (c) => { c.tvCodes = c.tvCodes.filter((x) => x.id !== body.id); return { ok: true }; }, cfg);
      return json({ ok: true });
    }
    if (path === "/admin/tv-token" && method === "POST") {
      // admin otwiera TV na swoim urządzeniu – token TV dla pierwszego aktywnego kodu
      let c = cfg.tvCodes[0];
      if (!c) return fail("Najpierw wygeneruj kod TV");
      return json({ token: sign(cfg, { role: "tv", tid: c.id }) });
    }

    return fail("Nie znaleziono", 404);
  } catch (e) {
    console.error(e);
    return fail("Błąd serwera", 500);
  }
};

export const config = { path: "/api/*" };
