// Awizacja – aplikacja kierowcy i panel administratora
(() => {
  const $app = document.getElementById("app");
  const DAYS = ["Niedziela", "Poniedziałek", "Wtorek", "Środa", "Czwartek", "Piątek", "Sobota"];
  const S = {
    token: localStorage.getItem("aw_token") || "",
    role: localStorage.getItem("aw_role") || "",
    name: localStorage.getItem("aw_name") || "",
    type: localStorage.getItem("aw_type") || "kraj",
    view: "home", date: null, sel: null, adminTab: "rez", timer: null,
  };

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const d8 = (iso) => { const [y, m, d] = iso.split("-"); return `${d}.${m}.${y}`; };
  const d5 = (iso) => { const [, m, d] = iso.split("-"); return `${d}.${m}`; };
  const dayName = (iso) => DAYS[new Date(iso + "T12:00:00Z").getUTCDay()];
  const LABEL = { kraj: "KRAJ", eksport: "EKSPORT" };

  function toast(msg) {
    const t = document.createElement("div");
    t.className = "toast"; t.textContent = msg; document.body.appendChild(t);
    setTimeout(() => t.remove(), 3200);
  }

  async function api(path, body) {
    const res = await fetch("/api" + path, {
      method: body ? "POST" : "GET",
      headers: { "content-type": "application/json", authorization: "Bearer " + S.token },
      body: body ? JSON.stringify(body) : undefined, cache: "no-store",
    }).catch(() => null);
    if (!res) throw new Error("Brak połączenia z internetem");
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && path !== "/login") { logout(); throw new Error(data.error || "Zaloguj się ponownie"); }
    if (!res.ok) { const e = new Error(data.error || "Błąd " + res.status); e.status = res.status; throw e; }
    return data;
  }

  function logout() {
    localStorage.removeItem("aw_token"); localStorage.removeItem("aw_role"); localStorage.removeItem("aw_name");
    S.token = S.role = S.name = ""; S.view = "home"; render();
  }

  function stopTimer() { clearInterval(S.timer); S.timer = null; }
  function every(ms, fn) { stopTimer(); S.timer = setInterval(() => { if (!document.hidden) fn(); }, ms); }
  document.addEventListener("visibilitychange", () => { if (!document.hidden && S.token) refresh(); });
  let refresh = () => {};

  const header = (title, sub = "", brand = false) => `
    ${brand ? `<div class="card brand"><div class="logo">AWIZACJA</div><div class="sub">Awizacje kierowców · Kraj i Eksport</div></div>` : ""}
    <div class="card head"><h1>${title}</h1>${sub}</div>`;

  const userBar = () => `
    <div class="row-between" style="margin:-4px 2px 10px">
      <span class="muted">Zalogowano: <b>${esc(S.name)}</b></span>
      <button class="link" id="logout">Wyloguj</button>
    </div>`;
  function bindLogout() { const b = document.getElementById("logout"); if (b) b.onclick = logout; }

  // ---------------- logowanie ----------------
  function viewLogin() {
    stopTimer();
    $app.innerHTML = header("Logowanie", `<div class="muted">Zaloguj się swoim PIN-em, aby zarezerwować godzinę awizacji.</div>`, true) + `
      <form class="card" id="f" autocomplete="off">
        <label class="q" for="pin">Podaj PIN do awizacji <span class="req">*</span></label>
        <input id="pin" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" placeholder="Twoja odpowiedź" autofocus>
        <div class="err" id="err"></div>
      </form>
      <div class="btns"><button class="btn" id="go">Dalej</button></div>`;
    const go = async () => {
      const pin = document.getElementById("pin").value.trim();
      if (!pin) return (document.getElementById("err").textContent = "To pytanie jest wymagane");
      try {
        const r = await api("/login", { pin });
        Object.assign(S, { token: r.token, role: r.role, name: r.name, view: "home" });
        localStorage.setItem("aw_token", r.token); localStorage.setItem("aw_role", r.role); localStorage.setItem("aw_name", r.name);
        render();
      } catch (e) { document.getElementById("err").textContent = e.message; }
    };
    document.getElementById("go").onclick = go;
    document.getElementById("f").onsubmit = (e) => { e.preventDefault(); go(); };
  }

  const tabs = () => `<div class="tabs">${["kraj", "eksport"].map((t) =>
    `<button data-t="${t}" class="${S.type === t ? "on" : ""}">${LABEL[t]}</button>`).join("")}</div>`;
  function bindTabs(after) {
    $app.querySelectorAll(".tabs button").forEach((b) => (b.onclick = () => {
      S.type = b.dataset.t; localStorage.setItem("aw_type", S.type); S.sel = null; after();
    }));
  }

  // ---------------- kierowca: lista dni ----------------
  async function viewDays() {
    $app.innerHTML = userBar() + header("AWIZACJA " + LABEL[S.type], `<div class="muted">Wybierz dzień.</div>`) + tabs() + `<div id="days"><div class="muted">Ładowanie…</div></div>
      <div class="btns"><button class="btn light" id="my">Moje awizacje</button></div>`;
    bindLogout(); bindTabs(viewDays);
    document.getElementById("my").onclick = () => { S.view = "my"; render(); };
    refresh = loadDays; every(30000, loadDays);
    await loadDays();
  }
  async function loadDays() {
    const box = document.getElementById("days"); if (!box) return;
    try {
      const r = await api("/days?type=" + S.type);
      if (!r.list.length) {
        box.innerHTML = `<div class="card"><b>Brak terminów.</b><div class="muted">Nowe terminy na następny tydzień (pon–pt) pojawią się w niedzielę.</div></div>`;
        return;
      }
      box.innerHTML = r.list.map((d) => `
        <button class="day" data-d="${d.date}">
          <div class="t">${LABEL[S.type]} · ${dayName(d.date)} ${d5(d.date)}</div>
          <div class="s">${d.mine ? '<span class="mine">🟦 Masz awizację</span> · ' : ""}wolnych terminów: ${d.free}</div>
        </button>`).join("");
      box.querySelectorAll(".day").forEach((b) => (b.onclick = () => { S.date = b.dataset.d; S.sel = null; S.view = "day"; render(); }));
    } catch (e) { box.innerHTML = `<div class="card err">${esc(e.message)}</div>`; }
  }

  // ---------------- tabela dnia (kierowca i admin) ----------------
  function tableHTML(v, admin) {
    let html = "";
    const rows = admin ? v.rows : v.rows.filter((r) => !r.past); // kierowca nie widzi minionych godzin
    if (!rows.length) return `<div class="notice warn">Na ten dzień nie ma już wolnych godzin.</div>`;
    for (const row of rows) {
      html += `<div class="hour ${row.past ? "past" : ""}"><div class="h">GODZINA: ${esc(row.time)}${row.past ? " (minęła)" : ""}</div>`;
      for (const c of row.cells) {
        const id = `${row.time}|${c.gate}`;
        let sq = "🟩", nm = "", cls = "free", dis = row.past;
        if (c.disabled) { sq = "⬜"; nm = "wyłączona"; cls = "off"; dis = true; }
        if (c.status === "taken") { sq = "🟥"; nm = admin ? esc(c.name) : "zajęte"; cls = "taken"; dis = admin ? false : true; }
        if (c.status === "mine") { sq = "🟦"; nm = "Twoja awizacja"; cls = "mine"; }
        if (admin && c.status === "free" && !c.disabled) cls = "free";
        const sel = S.sel === id ? " sel" : "";
        html += `<button class="slot ${cls}${sel}" data-id="${id}" ${dis && !(admin && c.status === "taken") ? "disabled" : ""}>
          <span>Brama ${c.gate}</span><span>|</span><span class="sq">${sq}</span><span class="nm">${nm}</span></button>`;
      }
      html += `<div class="sep">----------------------------</div></div>`;
    }
    return html;
  }

  async function viewDay() {
    $app.innerHTML = userBar() + `<div id="day"><div class="muted">Ładowanie…</div></div>`;
    bindLogout();
    refresh = loadDay; every(20000, loadDay);
    await loadDay();
  }
  async function loadDay() {
    const box = document.getElementById("day"); if (!box) return;
    if (document.activeElement && document.activeElement.id === "pick") return; // nie przerywaj wyboru
    let v;
    try { v = await api(`/day?type=${S.type}&date=${S.date}`); }
    catch (e) { box.innerHTML = `<div class="card err">${esc(e.message)}</div>`; return; }
    const selCell = S.sel && v.rows.flatMap((r) => r.cells.map((c) => ({ ...c, time: r.time, past: r.past })))
      .find((c) => `${c.time}|${c.gate}` === S.sel && c.status === "free" && !c.disabled && !c.past);
    if (!selCell) S.sel = null;
    const free = v.rows.filter((r) => !r.past).flatMap((r) => r.cells
      .filter((c) => c.status === "free" && !c.disabled).map((c) => ({ id: `${r.time}|${c.gate}`, time: r.time, gate: c.gate })));
    const mine = v.mine ? `<div class="notice">🟦 Twoja awizacja: <b>godz. ${v.mine.time}, Brama ${v.mine.gate}</b></div>` : "";
    box.innerHTML = `
      <div class="card head">
        <h1>AWIZACJA ${v.label === "KRAJ" ? "" : "EKSPORT "}${d8(v.date)}</h1>
        <div class="muted">${dayName(v.date)}</div>
        ${mine}
        <div style="margin-top:14px">TABELA ZAJĘTOŚCI (aktualna)</div>
        <div class="legend">🟩 wolne · 🟥 zajęte · 🟦 Twoja · ⬜ brama wyłączona</div>
        ${tableHTML(v, false)}
      </div>
      <div class="sticky">
        <label class="q" for="pick" style="margin-bottom:6px">${v.mine ? "Zmień termin awizacji" : "Wybierz termin awizacji"} <span class="req">*</span></label>
        <select id="pick" style="margin-bottom:12px">
          <option value="">${free.length ? "Wybierz z listy…" : "Brak wolnych terminów"}</option>
          ${free.map((c) => `<option value="${c.id}" ${S.sel === c.id ? "selected" : ""}>godz. ${c.time} – Brama ${c.gate}</option>`).join("")}
        </select>
        <div class="btns" style="margin:0">
          <button class="btn" id="ok" ${S.sel ? "" : "disabled"}>${v.mine ? "Zmień na wybrany" : "Zaakceptuj"}</button>
          ${v.mine ? `<button class="btn danger" id="del">Usuń moją rezerwację</button>` : ""}
          <button class="link" id="back">← Wróć</button>
        </div>
      </div>`;
    box.querySelectorAll(".slot").forEach((b) => (b.disabled = true)); // tabela tylko do podglądu
    document.getElementById("pick").onchange = (e) => {
      S.sel = e.target.value || null;
      document.getElementById("ok").disabled = !S.sel;
    };
    document.getElementById("back").onclick = () => { S.view = "home"; render(); };
    document.getElementById("ok").onclick = async () => {
      const [time, gate] = S.sel.split("|");
      const msg = `Potwierdź awizację:\n\n${LABEL[S.type]} · ${dayName(v.date)} ${d8(v.date)}\nGodzina: ${time}\nBrama: ${gate}` +
        (v.mine ? `\n\nTwoja obecna awizacja (godz. ${v.mine.time}, Brama ${v.mine.gate}) zostanie zmieniona.` : "");
      if (!confirm(msg)) return;
      try {
        await api("/book", { type: S.type, date: v.date, time, gate: Number(gate) });
        S.sel = null; toast(`Zarezerwowano: godz. ${time}, Brama ${gate}`);
      } catch (e) { toast(e.message); S.sel = null; }
      loadDay();
    };
    const del = document.getElementById("del");
    if (del) del.onclick = async () => {
      if (!confirm(`Usunąć Twoją awizację (godz. ${v.mine.time}, Brama ${v.mine.gate})?`)) return;
      try { await api("/cancel", { type: S.type, date: v.date }); toast("Rezerwacja usunięta"); } catch (e) { toast(e.message); }
      loadDay();
    };
  }

  // ---------------- moje awizacje ----------------
  async function viewMy() {
    stopTimer();
    $app.innerHTML = userBar() + header("Moje awizacje") + `<div id="my" class="card"><div class="muted">Ładowanie…</div></div>
      <div class="btns"><button class="link" id="back">← Wróć</button></div>`;
    bindLogout();
    document.getElementById("back").onclick = () => { S.view = "home"; render(); };
    try {
      const r = await api("/my");
      document.getElementById("my").innerHTML = r.list.length ? `<div class="list">${r.list.map((b) => `
        <div class="item"><div><b>${b.label}</b> · ${dayName(b.date)} ${d8(b.date)}<div class="muted">godz. ${b.time} · Brama ${b.gate}</div></div>
        <button class="btn small light" data-t="${b.type}" data-d="${b.date}">Otwórz</button></div>`).join("")}</div>`
        : `<div class="muted">Nie masz żadnych nadchodzących awizacji.</div>`;
      $app.querySelectorAll("[data-d]").forEach((b) => (b.onclick = () => { S.type = b.dataset.t; S.date = b.dataset.d; S.view = "day"; render(); }));
    } catch (e) { document.getElementById("my").innerHTML = `<div class="err">${esc(e.message)}</div>`; }
  }

  // ---------------- administrator ----------------
  let A = null; // stan admina
  async function loadAdmin() { A = await api("/admin/state"); if (!S.date || !A.days.includes(S.date)) S.date = A.days[0] || null; }

  async function viewAdmin() {
    stopTimer();
    try { await loadAdmin(); } catch (e) { $app.innerHTML = `<div class="card err">${esc(e.message)}</div>`; return; }
    const nav = [["rez", "Rezerwacje"], ["kier", "Kierowcy"], ["bramy", "Bramy"], ["tv", "TV"], ["ust", "Ustawienia"]];
    $app.innerHTML = userBar() + `
      <div class="card head"><h1>Panel administratora</h1><div class="muted">Awizacje Kraj i Eksport</div></div>
      <div class="adminnav">${nav.map(([k, l]) => `<button data-k="${k}" class="${S.adminTab === k ? "on" : ""}">${l}</button>`).join("")}</div>
      <div id="sec"></div>`;
    bindLogout();
    $app.querySelectorAll(".adminnav button").forEach((b) => (b.onclick = () => { S.adminTab = b.dataset.k; viewAdmin(); }));
    ({ rez: adminRez, kier: adminDrivers, bramy: adminGates, tv: adminTV, ust: adminSettings })[S.adminTab]();
  }
  const sec = () => document.getElementById("sec");
  const dayOptions = () => A.days.map((d) => `<option value="${d}" ${d === S.date ? "selected" : ""}>${dayName(d)} ${d8(d)}</option>`).join("");

  async function adminRez() {
    if (!A.days.length) { sec().innerHTML = `<div class="card">Brak terminów (sobota). Nowy tydzień pojawi się w niedzielę.</div>`; return; }
    sec().innerHTML = tabs() + `<div class="card"><label class="q">Dzień</label><select id="dsel">${dayOptions()}</select></div><div id="tbl" class="card"></div>`;
    bindTabs(adminRez);
    document.getElementById("dsel").onchange = (e) => { S.date = e.target.value; S.sel = null; loadRez(); };
    refresh = loadRez; every(20000, loadRez);
    loadRez();
  }
  async function loadRez() {
    const box = document.getElementById("tbl"); if (!box) return;
    const v = await api(`/day?type=${S.type}&date=${S.date}`).catch((e) => ({ error: e.message }));
    if (v.error) { box.innerHTML = `<div class="err">${esc(v.error)}</div>`; return; }
    box.innerHTML = `<h2>AWIZACJA ${v.label} ${d8(v.date)}</h2>
      <div class="legend">Dotknij zajętego 🟥, aby usunąć. Dotknij wolnego 🟩, aby wpisać kierowcę.</div>${tableHTML(v, true)}`;
    box.querySelectorAll(".slot:not([disabled])").forEach((b) => (b.onclick = async () => {
      const [time, gate] = b.dataset.id.split("|");
      if (b.classList.contains("taken")) {
        if (!confirm(`Usunąć awizację: godz. ${time}, Brama ${gate}?`)) return;
        try { await api("/cancel", { type: S.type, date: v.date, time, gate: Number(gate) }); toast("Usunięto"); } catch (e) { toast(e.message); }
        return loadRez();
      }
      if (!A.drivers.length) return toast("Najpierw dodaj kierowców");
      const list = A.drivers.map((d, i) => `${i + 1}. ${d.name}`).join("\n");
      const n = prompt(`Wpisz numer kierowcy dla godz. ${time}, Brama ${gate}:\n\n${list}`);
      const d = A.drivers[Number(n) - 1];
      if (!d) return;
      try { await api("/book", { type: S.type, date: v.date, time, gate: Number(gate), driverId: d.id }); toast(`Wpisano: ${d.name}`); } catch (e) { toast(e.message); }
      loadRez();
    }));
  }

  function adminDrivers() {
    sec().innerHTML = `
      <div class="card"><h2>Dodaj kierowcę</h2>
        <label class="q">Imię i nazwisko <span class="req">*</span><input id="nm" type="text" placeholder="np. Jan Kowalski"></label>
        <label class="q">PIN (4–6 cyfr) <span class="req">*</span><input id="pn" type="tel" inputmode="numeric" maxlength="6" placeholder="np. 4821"></label>
        <div class="err" id="err"></div>
        <button class="btn" id="add">Dodaj kierowcę</button></div>
      <div class="card"><h2>Kierowcy (${A.drivers.length})</h2><div class="list">${A.drivers.map((d) => `
        <div class="item"><span>${esc(d.name)}</span><span>
          <button class="btn small light" data-pin="${d.id}">Zmień PIN</button>
          <button class="btn small light" data-ren="${d.id}">Nazwa</button>
          <button class="btn small danger" data-del="${d.id}">Usuń</button></span></div>`).join("") || '<div class="muted">Brak kierowców.</div>'}</div></div>`;
    document.getElementById("add").onclick = async () => {
      try {
        await api("/admin/drivers", { name: document.getElementById("nm").value, pin: document.getElementById("pn").value.trim() });
        toast("Dodano kierowcę"); viewAdmin();
      } catch (e) { document.getElementById("err").textContent = e.message; }
    };
    const byId = (id) => A.drivers.find((d) => d.id === id);
    sec().querySelectorAll("[data-pin]").forEach((b) => (b.onclick = async () => {
      const d = byId(b.dataset.pin); const pin = prompt(`Nowy PIN dla: ${d.name} (4–6 cyfr)`); if (!pin) return;
      try { await api("/admin/drivers", { id: d.id, name: d.name, pin: pin.trim() }); toast("PIN zmieniony"); } catch (e) { toast(e.message); }
    }));
    sec().querySelectorAll("[data-ren]").forEach((b) => (b.onclick = async () => {
      const d = byId(b.dataset.ren); const name = prompt("Imię i nazwisko", d.name); if (!name) return;
      try { await api("/admin/drivers/rename", { id: d.id, name }); toast("Zapisano"); viewAdmin(); } catch (e) { toast(e.message); }
    }));
    sec().querySelectorAll("[data-del]").forEach((b) => (b.onclick = async () => {
      const d = byId(b.dataset.del);
      if (!confirm(`Usunąć kierowcę ${d.name}? Jego przyszłe awizacje też zostaną usunięte.`)) return;
      try { await api("/admin/drivers/delete", { id: d.id }); toast("Usunięto"); viewAdmin(); } catch (e) { toast(e.message); }
    }));
  }

  function adminGates() {
    const types = Object.entries(A.types);
    sec().innerHTML = types.map(([t, cfg]) => `
      <div class="card"><h2>Bramy ${cfg.label} – na stałe</h2>
        ${cfg.gates.map((g) => `<label class="switch"><span>Brama ${g}</span>
          <input type="checkbox" data-t="${t}" data-g="${g}" ${(A.disabledGates[t] || []).includes(g) ? "" : "checked"}></label>`).join("")}
        <div class="muted" style="margin-top:8px">Odznaczona brama nie przyjmuje nowych awizacji.</div></div>`).join("") + `
      <div class="card"><h2>Wyłącz bramę tylko na jeden dzień</h2>
        <label class="q">Dzień<select id="gd">${dayOptions()}</select></label>
        <div id="gday"></div></div><div id="warn"></div>`;
    const showWarn = (aff) => {
      document.getElementById("warn").innerHTML = aff.length ? `<div class="notice warn"><b>Uwaga:</b> na tej bramie są już awizacje (nie zostały usunięte):<br>${aff.map((a) => `${a.label} ${d8(a.date)} godz. ${a.time} – ${esc(a.name)}`).join("<br>")}</div>` : "";
    };
    sec().querySelectorAll("[data-g]:not([data-day])").forEach((c) => (c.onchange = async () => {
      try { const r = await api("/admin/gates", { type: c.dataset.t, gate: Number(c.dataset.g), enabled: c.checked }); await loadAdmin(); showWarn(r.affected); toast(c.checked ? "Brama włączona" : "Brama wyłączona"); }
      catch (e) { toast(e.message); c.checked = !c.checked; }
    }));
    const drawDay = () => {
      const date = document.getElementById("gd").value;
      if (!date) return;
      document.getElementById("gday").innerHTML = types.map(([t, cfg]) => cfg.gates.map((g) => `<label class="switch"><span>${cfg.label} · Brama ${g}</span>
        <input type="checkbox" data-day="${date}" data-t="${t}" data-g="${g}" ${(A.disabledDays[`${t}|${date}`] || []).includes(g) ? "" : "checked"}
        ${(A.disabledGates[t] || []).includes(g) ? "disabled" : ""}></label>`).join("")).join("");
      document.querySelectorAll("[data-day]").forEach((c) => (c.onchange = async () => {
        try { const r = await api("/admin/gates", { type: c.dataset.t, gate: Number(c.dataset.g), date: c.dataset.day, enabled: c.checked }); await loadAdmin(); showWarn(r.affected); toast("Zapisano"); }
        catch (e) { toast(e.message); c.checked = !c.checked; }
      }));
    };
    const gd = document.getElementById("gd");
    if (gd) { gd.onchange = drawDay; drawDay(); }
  }

  function adminTV() {
    sec().innerHTML = `
      <div class="card"><h2>Widok na telewizor</h2>
        <div class="muted">Na telewizorze otwórz w przeglądarce adres:</div>
        <div style="font-size:20px;font-weight:500;margin:8px 0">${location.host}/tv</div>
        <div class="muted">i wpisz raz kod TV. Potem strona sama się odświeża i co dzień sama pokazuje bieżący dzień (w weekend – poniedziałek).</div>
        <div class="btns" style="margin-top:14px"><button class="btn" id="open">Otwórz widok TV tutaj</button></div></div>
      <div class="card"><h2>Kody TV</h2>
        <div id="newcode"></div>
        <div class="list">${A.tvCodes.map((c) => `<div class="item"><span>Kod z ${new Date(c.created).toLocaleString("pl-PL")}</span>
          <button class="btn small danger" data-id="${c.id}">Unieważnij</button></div>`).join("") || '<div class="muted">Brak kodów.</div>'}</div>
        <button class="btn light" id="gen" style="margin-top:10px">Wygeneruj nowy kod TV</button></div>`;
    document.getElementById("gen").onclick = async () => {
      const r = await api("/admin/tv-code", {}); await loadAdmin(); adminTV();
      document.getElementById("newcode").innerHTML = `<div class="notice ok">Nowy kod TV (zapisz go, nie będzie pokazany ponownie):<div class="code">${r.code}</div></div>`;
    };
    sec().querySelectorAll("[data-id]").forEach((b) => (b.onclick = async () => {
      if (!confirm("Unieważnić ten kod? Telewizor z tym kodem zostanie wylogowany.")) return;
      await api("/admin/tv-code/delete", { id: b.dataset.id }); await loadAdmin(); adminTV();
    }));
    document.getElementById("open").onclick = async () => {
      try {
        if (!A.tvCodes.length) await api("/admin/tv-code", {});
        const r = await api("/admin/tv-token", {});
        localStorage.setItem("aw_tv", r.token); location.href = "/tv";
      } catch (e) { toast(e.message); }
    };
  }

  function adminSettings() {
    const types = Object.entries(A.types);
    sec().innerHTML = `
      <div class="card"><h2>PIN administratora</h2>
        <label class="q">Nowy PIN (4–6 cyfr)<input id="ap" type="tel" inputmode="numeric" maxlength="6"></label>
        <button class="btn" id="saveap">Zmień PIN</button></div>
      ${types.map(([t, c]) => `<div class="card"><h2>Godziny i bramy – ${c.label}</h2>
        <label class="q">Bramy (oddzielone przecinkami)<input type="text" id="g_${t}" value="${c.gates.join(", ")}"></label>
        <label class="q">Godziny (oddzielone przecinkami)<input type="text" id="t_${t}" value="${c.times.join(", ")}"></label>
        <button class="btn light" data-save="${t}">Zapisz ${c.label}</button></div>`).join("")}`;
    document.getElementById("saveap").onclick = async () => {
      const pin = document.getElementById("ap").value.trim();
      if (!confirm(`Ustawić nowy PIN administratora: ${pin}?`)) return;
      try { await api("/admin/admin-pin", { pin }); toast("PIN administratora zmieniony"); } catch (e) { toast(e.message); }
    };
    sec().querySelectorAll("[data-save]").forEach((b) => (b.onclick = async () => {
      const t = b.dataset.save;
      const split = (s) => s.split(/[,\s;]+/).map((x) => x.trim()).filter(Boolean);
      const times = split(document.getElementById("t_" + t).value).map((x) => x.replace(".", ":").padStart(5, "0"));
      try { await api("/admin/types", { type: t, gates: split(document.getElementById("g_" + t).value), times }); toast("Zapisano"); viewAdmin(); }
      catch (e) { toast(e.message); }
    }));
  }

  // ---------------- router ----------------
  function render() {
    stopTimer(); refresh = () => {};
    window.scrollTo(0, 0);
    if (!S.token) return viewLogin();
    if (S.role === "admin") return viewAdmin();
    if (S.view === "day" && S.date) return viewDay();
    if (S.view === "my") return viewMy();
    return viewDays();
  }
  render();
})();
