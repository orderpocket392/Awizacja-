// Widok TV: KRAJ + EKSPORT obok siebie, sam przechodzi na bieżący dzień.
(() => {
  const DAYS = ["Niedziela", "Poniedziałek", "Wtorek", "Środa", "Czwartek", "Piątek", "Sobota"];
  const $ = (id) => document.getElementById(id);
  let token = localStorage.getItem("aw_tv") || "";
  if (location.hash.startsWith("#kod=")) { $("code").value = location.hash.slice(5); history.replaceState(null, "", "/tv"); }
  let mode = localStorage.getItem("aw_tv_mode") || "both";
  let manualDate = null;          // null = tryb automatyczny
  let manualSetOn = null;          // dzień, w którym wybrano ręcznie
  const bootDay = plToday().date;  // do pełnego przeładowania raz na dobę

  function plToday() {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Warsaw", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
    }).formatToParts(new Date()).map((x) => [x.type, x.value]));
    return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, clock: `${p.hour}:${p.minute}:${p.second}` };
  }
  const addDays = (d, n) => { const t = new Date(d + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
  const dow = (d) => new Date(d + "T12:00:00Z").getUTCDay();
  const d8 = (iso) => { const [y, m, d] = iso.split("-"); return `${d}.${m}.${y}`; };
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  // Dzień automatyczny: dziś; w sobotę i niedzielę – najbliższy poniedziałek.
  function autoDate() {
    const t = plToday().date, w = dow(t);
    return w === 6 ? addDays(t, 2) : w === 0 ? addDays(t, 1) : t;
  }
  const shownDate = () => manualDate || autoDate();

  async function api(path, body) {
    const r = await fetch("/api" + path, {
      method: body ? "POST" : "GET", cache: "no-store",
      headers: { "content-type": "application/json", authorization: "Bearer " + token },
      body: body ? JSON.stringify(body) : undefined,
    });
    const d = await r.json().catch(() => ({}));
    if (r.status === 401) { token = ""; localStorage.removeItem("aw_tv"); showLogin(); throw new Error(d.error); }
    if (!r.ok) throw new Error(d.error || "Błąd");
    return d;
  }

  function showLogin() { $("login").style.display = "block"; $("board").style.display = "none"; }
  $("go").onclick = async () => {
    try {
      const r = await fetch("/api/tv-login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: $("code").value }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Błąd");
      token = d.token; localStorage.setItem("aw_tv", token); start();
    } catch (e) { $("err").textContent = e.message; }
  };
  $("code").onkeydown = (e) => { if (e.key === "Enter") $("go").click(); };

  function table(v, now) {
    const today = now.date === v.date;
    let cur = null; // bieżący wiersz: ostatnia godzina <= teraz
    if (today) for (const r of v.rows) if (r.time <= now.time) cur = r.time;
    const cols = v.gates.length + 1;
    let h = `<div class="ttl">AWIZACJA ${v.label} ${d8(v.date)}</div><table><tr><th class="col">Godzina</th>${v.gates.map((g) => `<th class="col">Brama ${g}${v.disabledGates.includes(g) ? "<br><small>WYŁĄCZONA</small>" : ""}</th>`).join("")}</tr>`;
    for (const r of v.rows) {
      const cls = r.time === cur ? "now" : (r.past ? "past" : "");
      h += `<tr class="${cls}"><td class="hr">${esc(r.label)}</td>${r.cells.map((c) =>
        `<td class="nm ${c.disabled ? "off" : ""}">${c.name ? esc(c.name) : ""}</td>`).join("")}</tr>`;
    }
    return `<div class="tbl" style="flex:${Math.max(cols, 4.5)}">${h}</table></div>`;
  }

  async function draw() {
    const now = plToday();
    // o północy wraca do trybu automatycznego
    if (manualDate && manualSetOn !== now.date) { manualDate = null; manualSetOn = null; }
    // pełne przeładowanie raz na dobę po 03:00 (pobranie nowej wersji)
    if (now.date !== bootDay && now.time >= "03:00") { location.reload(); return; }
    const date = shownDate();
    $("dlabel").textContent = `${DAYS[dow(date)]} ${d8(date)}${manualDate ? "" : " (auto)"}`;
    $("today").style.display = manualDate ? "" : "none";
    try {
      const r = await api("/tv?date=" + date);
      const views = r.views.filter((v) => mode === "both" || v.type === mode);
      $("grid").innerHTML = views.map((v) => table(v, r.now)).join("");
    } catch (e) { if (token) $("grid").innerHTML = `<p style="padding:20px">Brak połączenia – ponawiam…</p>`; }
  }

  function start() {
    $("login").style.display = "none"; $("board").style.display = "flex";
    $("mode").value = mode;
    draw();
  }
  $("mode").onchange = (e) => { mode = e.target.value; localStorage.setItem("aw_tv_mode", mode); draw(); };
  const shift = (n) => {
    let d = addDays(shownDate(), n);
    while (dow(d) === 0 || dow(d) === 6) d = addDays(d, n);
    manualDate = d === autoDate() ? null : d; manualSetOn = plToday().date; draw();
  };
  $("prev").onclick = () => shift(-1);
  $("next").onclick = () => shift(1);
  $("today").onclick = () => { manualDate = null; draw(); };
  $("fs").onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.());
  // pasek sterowania chowa się po 10 s bez ruchu myszy
  let hideT; const poke = () => { document.body.classList.remove("hidebar"); clearTimeout(hideT); hideT = setTimeout(() => document.body.classList.add("hidebar"), 10000); };
  ["mousemove", "keydown", "touchstart"].forEach((ev) => addEventListener(ev, poke)); poke();

  setInterval(() => { $("clock").textContent = plToday().clock; }, 1000);
  setInterval(() => { if (token) draw(); }, 30000);
  if (token) start(); else showLogin();
})();
