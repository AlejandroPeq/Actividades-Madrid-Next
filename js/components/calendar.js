/* =========================================================================
   calendar.js — Calendario interactivo de actividades
   -------------------------------------------------------------------------
   · "Río del tiempo": 120 días con la curva de actividades en curso,
     puntos de inicio y cursor arrastrable.
   · Mes en rejilla: cada día brilla según su densidad, con inicios (+),
     finales (−) y proporción gratuita.
   · Agenda del día seleccionado (empiezan, terminan, en curso).
   · "Reproducir": recorre los días y el mapa muestra las actividades de
     cada día (timelapse).
   ========================================================================= */
import { el, icon, nf, norm } from "./dom.js";
import { getAnalysisData, themeById } from "./analysis.js";
import { urgencyColor } from "./symbology.js";
import { openFromList } from "./detail.js";
import { setMapFilter, clearMapFilter } from "./mapfilter.js";
import { focusResults } from "./focus.js";

const DAY = 864e5;
const fmtLong = new Intl.DateTimeFormat("es-ES", { weekday: "long", day: "numeric", month: "long" });
const fmtMonth = new Intl.DateTimeFormat("es-ES", { month: "long", year: "numeric" });
const fmtShort = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short" });
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const startOfDay = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

export async function mount(root, ctx) {
  const data = await getAnalysisData(ctx);
  const all = data.rows.filter((r) => r.start);
  const { filterForm, subscribe, matchesFilters, reapplyFilters, getFilters, setFilters } = await import("./filters.js");
  // Filtros comunes (todos, también «Cuándo»: el calendario muestra sólo lo que cae en ese periodo).
  // El «día concreto» es el propio día elegido: no recorta el mes ni el río.
  const isDayFilter = () => getFilters().when === "day";
  const filtered = () => all.filter((r) => matchesFilters(r, isDayFilter() ? ["when"] : []));
  let rows = filtered();
  const layerView = await ctx.view.whenLayerView(ctx.activitiesLayer).catch(() => null);
  const today = startOfDay(Date.now());

  // ---------------------------------------------------------- Índice diario
  const D0 = today - 30 * DAY, N = 30 + 210; // 30 días atrás, 210 adelante
  const idx = (t) => Math.round((startOfDay(t) - D0) / DAY);
  const ongoing = new Int32Array(N + 1), starts = new Int32Array(N), ends = new Int32Array(N), freeOn = new Int32Array(N + 1);
  let maxOn = 1;
  function buildIndex() {
    for (const a of [ongoing, starts, ends, freeOn]) a.fill(0);
    for (const r of rows) {
      const s = idx(r.start), e = idx(r.end ?? r.start);
      if (e < 0 || s >= N) continue;
      const a = Math.max(0, s), b = Math.min(N - 1, e);
      ongoing[a]++; ongoing[b + 1]--;
      if (r.free) { freeOn[a]++; freeOn[b + 1]--; }
      if (s >= 0 && s < N) starts[s]++;
      if (e >= 0 && e < N) ends[e]++;
    }
    for (let i = 1; i < N; i++) { ongoing[i] += ongoing[i - 1]; freeOn[i] += freeOn[i - 1]; }
    maxOn = Math.max(1, ...ongoing.slice(0, N));
  }
  buildIndex();

  const S = { day: today, month: new Date(today).getMonth(), year: new Date(today).getFullYear(), mode: "all", mapOff: false, playing: 0 };

  const wrap = el("div", "cal");
  root.append(wrap);
  wrap.append(filterForm(ctx, data, { key: "calendar", open: false }));

  // ---------------------------------------------------------- Cabecera
  const head = el("div", "cal__head");
  const prev = el("button", "icon-btn", null, { type: "button", "aria-label": "Mes anterior" }); prev.append(icon("chevron-left"));
  const next = el("button", "icon-btn", null, { type: "button", "aria-label": "Mes siguiente" }); next.append(icon("chevron-right"));
  const title = el("h3", "cal__month");
  const todayBtn = el("button", "lyr__action", null, { type: "button" }); todayBtn.append(icon("calendar"), el("span", null, "Hoy"));
  const play = el("button", "lyr__action cal__play", null, { type: "button" }); play.append(icon("play"), el("span", null, "Reproducir"));
  head.append(prev, title, next, el("span", "cal__spacer"), todayBtn, play);
  wrap.append(head);

  // ---------------------------------------------------------- Río del tiempo
  const RIVER_DAYS = 120;
  const river = el("div", "cal__river", null, { role: "slider", tabindex: "0", "aria-label": "Día seleccionado" });
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", `0 0 ${RIVER_DAYS} 40`);
  svg.setAttribute("preserveAspectRatio", "none");
  const r0 = idx(today) - 7;
  function drawRiver() {
    let d = "M0 40";
    for (let i = 0; i < RIVER_DAYS; i++) d += ` L${i} ${40 - (ongoing[r0 + i] / maxOn) * 34}`;
    d += ` L${RIVER_DAYS - 1} 40 Z`;
    svg.innerHTML = `<defs><linearGradient id="calRiver" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3CF2C4" stop-opacity=".55"/><stop offset="1" stop-color="#6E9BFF" stop-opacity=".05"/></linearGradient></defs><path d="${d}" fill="url(#calRiver)" stroke="#3CF2C4" stroke-width=".35" vector-effect="non-scaling-stroke"/>`;
    const maxStart = Math.max(1, ...starts.slice(r0, r0 + RIVER_DAYS));
    for (let i = 0; i < RIVER_DAYS; i++) {
      const n = starts[r0 + i];
      if (!n) continue;
      const c = document.createElementNS(ns, "rect");
      c.setAttribute("x", i + 0.3); c.setAttribute("width", 0.4);
      c.setAttribute("y", 40 - (n / maxStart) * 12); c.setAttribute("height", (n / maxStart) * 12);
      c.setAttribute("fill", "#ffffff"); c.setAttribute("opacity", ".55");
      svg.append(c);
    }
  }
  drawRiver();
  const cursor = el("span", "cal__cursor");
  const cursorLbl = el("span", "cal__cursor-lbl");
  cursor.append(cursorLbl);
  const todayMark = el("span", "cal__todaymark", "hoy");
  todayMark.style.left = `${(7 / RIVER_DAYS) * 100}%`;
  river.append(svg, todayMark, cursor);
  const monthsRow = el("div", "cal__ticks");
  for (let i = 0; i < RIVER_DAYS; i++) {
    const t = D0 + (r0 + i) * DAY;
    if (new Date(t).getDate() === 1) { const s = el("span", null, new Intl.DateTimeFormat("es-ES", { month: "short" }).format(t)); s.style.left = `${(i / RIVER_DAYS) * 100}%`; monthsRow.append(s); }
  }
  wrap.append(river, monthsRow);

  const pickFromRiver = (clientX) => {
    const r = river.getBoundingClientRect();
    const i = Math.max(0, Math.min(RIVER_DAYS - 1, Math.floor(((clientX - r.left) / r.width) * RIVER_DAYS)));
    select(D0 + (r0 + i) * DAY); // al soltar se fija como filtro (sin recalcular todo en cada movimiento)
  };
  let dragging = false;
  river.addEventListener("pointerdown", (e) => { dragging = true; river.setPointerCapture(e.pointerId); pickFromRiver(e.clientX); });
  river.addEventListener("pointermove", (e) => { if (dragging) pickFromRiver(e.clientX); });
  river.addEventListener("pointerup", () => { dragging = false; select(S.day, { user: true }); });
  river.addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight") { e.preventDefault(); select(S.day + DAY, { user: true }); }
    if (e.key === "ArrowLeft") { e.preventDefault(); select(S.day - DAY, { user: true }); }
  });

  // ---------------------------------------------------------- Rejilla + agenda
  const body = el("div", "cal__body");
  const gridBox = el("div", "cal__gridbox");
  const dow = el("div", "cal__dow");
  for (const n of ["L", "M", "X", "J", "V", "S", "D"]) dow.append(el("span", null, n));
  const grid = el("div", "cal__grid");
  gridBox.append(dow, grid);
  const legend = el("div", "cal__legend");
  legend.append(el("span", "is-glow", "Brillo = actividades en curso"), el("span", "is-free", "Barra = proporción gratuita"));
  gridBox.append(legend);

  const agenda = el("div", "cal__agenda");
  const agTitle = el("h4", "cal__agtitle");
  const agStats = el("div", "cal__agstats");
  // Resumen del día: cada cifra acota la lista (y el mapa); el día se ve siempre en la escena
  // y se quita desde el aviso de filtro, como en el resto de herramientas.
  agStats.setAttribute("role", "group");
  agStats.setAttribute("aria-label", "Actividades del día");
  agStats.addEventListener("click", (e) => {
    const b = e.target.closest("[data-mode]");
    if (!b) return;
    S.mode = S.mode === b.dataset.mode && b.dataset.mode !== "all" ? "all" : b.dataset.mode;
    S.mapOff = false;
    renderAgenda(); applyMap();
  });
  const agList = el("ol", "srch__list cal__list");
  // Buscador del listado: al llegar a la lista se queda fijo arriba; al volver hacia
  // arriba recupera su sitio, antes de la lista (el calendario va primero)
  const agSearch = el("div", "cal__agsearch");
  const agInput = el("input", null, null, { type: "search", placeholder: "Buscar en este día…", "aria-label": "Buscar entre las actividades del día", autocomplete: "off" });
  const agField = el("label", "search-box");
  agField.append(icon("search", "s"), agInput);
  const agCount = el("span", "cal__agcount");
  agSearch.append(agField, agCount);
  let agT = 0;
  agInput.addEventListener("input", () => { clearTimeout(agT); agT = setTimeout(() => { S.q = agInput.value; renderAgenda(); }, 120); });
  agenda.append(agTitle, agStats, agSearch, agList);
  body.append(gridBox, agenda);
  wrap.append(body);

  function renderMonth(animate = true) {
    title.textContent = cap(fmtMonth.format(new Date(S.year, S.month, 1)));
    const first = new Date(S.year, S.month, 1);
    const lead = (first.getDay() + 6) % 7;
    const daysIn = new Date(S.year, S.month + 1, 0).getDate();
    const cells = [];
    for (let i = 0; i < lead; i++) cells.push(el("span", "cal__cell is-empty"));
    for (let dnum = 1; dnum <= daysIn; dnum++) {
      const t = new Date(S.year, S.month, dnum).getTime();
      const k = idx(t);
      const on = k >= 0 && k < N ? ongoing[k] : 0;
      const st = k >= 0 && k < N ? starts[k] : 0;
      const en = k >= 0 && k < N ? ends[k] : 0;
      const fr = k >= 0 && k < N ? freeOn[k] : 0;
      const c = el("button", "cal__cell", null, { type: "button", "data-t": t, "aria-label": `${fmtLong.format(t)}: ${on} actividades` });
      c.style.setProperty("--i", (on / maxOn).toFixed(3));
      c.style.setProperty("--free", on ? `${(fr / on) * 100}%` : "0%");
      if (animate) c.style.setProperty("--delay", `${(lead + dnum) * 12}ms`);
      if (t === today) c.classList.add("is-today");
      if (t === S.day) c.classList.add("is-selected");
      if (t < today) c.classList.add("is-past");
      const wd = new Date(t).getDay();
      if (wd === 0 || wd === 6) c.classList.add("is-weekend");
      // Celda limpia: número del día, recuento (sólo si cabe) y barra de gratuitas
      c.append(el("span", "cal__num", String(dnum)), el("span", "cal__count", on ? nf.format(on) : ""), el("span", "cal__freebar"));
      if (st || en) c.title = `${on} en curso · ${st} empiezan · ${en} terminan`;
      cells.push(c);
    }
    grid.classList.toggle("is-anim", animate);
    grid.replaceChildren(...cells);
  }
  grid.addEventListener("click", (e) => { const c = e.target.closest("[data-t]"); if (c) select(Number(c.dataset.t), { user: true }); });

  // ---------------------------------------------------------- Selección
  let dayRows = [];
  function select(t, { user = false } = {}) {
    t = startOfDay(Math.max(D0, Math.min(D0 + (N - 1) * DAY, t)));
    // Elegir un día lo fija como filtro común «Día concreto» (coherente en todas las herramientas)
    const f = getFilters();
    if (user && !S.playing && !(f.when === "day" && f.day === t)) { S.day = t; setFilters({ when: "day", day: t }); return; }
    S.day = t;
    const dt = new Date(t);
    if (dt.getMonth() !== S.month || dt.getFullYear() !== S.year) { S.month = dt.getMonth(); S.year = dt.getFullYear(); renderMonth(); }
    else grid.querySelectorAll(".cal__cell").forEach((c) => c.classList.toggle("is-selected", Number(c.dataset.t) === t));
    const i = idx(t) - r0;
    cursor.style.left = `${(Math.max(0, Math.min(RIVER_DAYS - 1, i)) / RIVER_DAYS) * 100}%`;
    cursorLbl.textContent = fmtShort.format(t);
    river.setAttribute("aria-valuetext", fmtLong.format(t));
    dayRows = rows.filter((r) => r.start <= t + DAY - 1 && (r.end ?? r.start) >= t);
    S.mapOff = false; // un día nuevo vuelve a mostrarse en la escena
    renderAgenda();
    applyMap();
  }

  const subset = () => S.mode === "start" ? dayRows.filter((r) => startOfDay(r.start) === S.day)
    : S.mode === "end" ? dayRows.filter((r) => startOfDay(r.end ?? r.start) === S.day) : dayRows;

  function renderAgenda() {
    const list = subset();
    agTitle.textContent = cap(fmtLong.format(S.day));
    const free = dayRows.filter((r) => r.free).length;
    const isToday = S.day === today;
    const stat = (mode, v, label) => {
      const b = el(mode ? "button" : "span", `cal__stat${mode ? "" : " is-info"}`, null, mode ? { type: "button", "data-mode": mode, "aria-pressed": String(S.mode === mode) } : {});
      b.append(el("b", null, typeof v === "number" ? nf.format(v) : v), el("small", null, label));
      return b;
    };
    agStats.replaceChildren(
      stat("all", dayRows.length, dayRows.length === 1 ? "actividad" : "actividades"),
      stat("start", dayRows.filter((r) => startOfDay(r.start) === S.day).length, isToday ? "empiezan hoy" : "empiezan"),
      stat("end", dayRows.filter((r) => startOfDay(r.end ?? r.start) === S.day).length, "último día"),
      stat(null, dayRows.length ? `${Math.round((free / dayRows.length) * 100)} %` : "—", "gratis"),
    );
    // Texto del buscador del día: título, lugar, barrio, distrito y temática
    const tokens = norm(S.q ?? "").split(/\s+/).filter(Boolean);
    const found = tokens.length ? list.filter((r) => { const h = norm(`${r.title} ${r.venue} ${r.barrio ?? ""} ${r.district ?? ""} ${themeById(r.theme)?.title ?? ""} ${r.free ? "gratis" : ""}`); return tokens.every((t) => h.includes(t)); }) : list;
    agCount.textContent = tokens.length ? `${nf.format(found.length)} de ${nf.format(list.length)}` : "";
    const sorted = [...found].sort((a, b) => (a.time || "99").localeCompare(b.time || "99") || a.title.localeCompare(b.title, "es"));
    const now = Date.now();
    const item = (r) => {
      const days = r.end ? Math.max(0, Math.ceil((r.end - now) / DAY)) : null;
      const li = el("li", "srch__item", null, { tabindex: "0", role: "button" });
      li.style.setProperty("--urg", urgencyColor(days));
      li.append(el("strong", null, r.title || "Actividad"), el("span", "srch__meta", `${r.time ? `${r.time} · ` : ""}${r.venue}`));
      const badges = el("span", "srch__badges");
      badges.append(el("b", r.free ? "is-free" : "", r.free ? "Gratis" : (r.priceNum != null ? `${nf.format(r.priceNum)} €` : "De pago")));
      const sDay = startOfDay(r.start), eDay = startOfDay(r.end ?? r.start);
      const tag = sDay === S.day && eDay === S.day ? "Sólo este día" : sDay === S.day ? (isToday ? "Empieza hoy" : "Empieza este día") : eDay === S.day ? "Último día" : null;
      if (tag) badges.append(el("em", `cal__tag${eDay === S.day && sDay !== S.day ? " is-last" : ""}`, tag));
      if (days != null && !tag) badges.append(el("i", null, `Quedan ${nf.format(days)} d`));
      li.append(badges);
      const open = () => openFromList(ctx, r.oid);
      li.addEventListener("click", open);
      li.addEventListener("keydown", (e) => { if (e.key === "Enter") open(); });
      return li;
    };
    // Un solo desplazamiento (el del panel): la lista crece por tandas con «Ver más»
    const PAGE = 60;
    let shown = 0;
    const moreLi = el("li", "cal__more");
    const moreBtn = el("button", "cal__morebtn", null, { type: "button" });
    moreLi.append(moreBtn);
    const more = () => {
      moreLi.remove();
      agList.append(...sorted.slice(shown, shown + PAGE).map(item));
      shown = Math.min(sorted.length, shown + PAGE);
      if (shown < sorted.length) { moreBtn.textContent = `Ver más (${nf.format(sorted.length - shown)} restantes)`; agList.append(moreLi); }
    };
    moreBtn.addEventListener("click", more);
    agList.replaceChildren();
    more();
    if (!sorted.length) agList.append(el("li", "empty", tokens.length ? `Ninguna actividad de este día coincide con «${S.q.trim()}».` : "No hay actividades para este día."));
  }

  function applyMap() {
    if (!layerView) return;
    const f = getFilters();
    if (S.mode === "all" && f.when === "day" && f.day === S.day) {
      // El filtro común ya muestra (y encuadra) este día
      lastFocus = `${S.day}|${S.mode}`;
      clearMapFilter("calendar"); reapplyFilters();
    } else if (!S.mapOff) {
      const sig = `${S.day}|${S.mode}`;
      if (calReady && !S.playing && sig !== lastFocus) focusResults(ctx, subset());
      lastFocus = sig;
      setMapFilter(ctx, {
        source: "calendar", panel: "calendar", oids: subset().map((r) => r.oid),
        label: `${cap(fmtLong.format(S.day))}${S.mode === "start" ? " · empiezan" : S.mode === "end" ? " · último día" : ""}`,
        onClear: () => { S.mapOff = true; },
      });
    } else { clearMapFilter("calendar"); reapplyFilters(); }
  }

  // ---------------------------------------------------------- Navegación y timelapse
  prev.addEventListener("click", () => { const d0 = new Date(S.year, S.month - 1, 1); S.month = d0.getMonth(); S.year = d0.getFullYear(); renderMonth(); });
  next.addEventListener("click", () => { const d0 = new Date(S.year, S.month + 1, 1); S.month = d0.getMonth(); S.year = d0.getFullYear(); renderMonth(); });
  todayBtn.addEventListener("click", () => select(today, { user: true }));
  const stop = () => { const was = !!S.playing; clearInterval(S.playing); S.playing = 0; if (was) select(S.day, { user: true }); play.classList.remove("is-on"); play.querySelector("span").textContent = "Reproducir"; play.querySelector("calcite-icon").icon = "play"; };
  play.addEventListener("click", () => {
    if (S.playing) return stop();
    play.classList.add("is-on");
    play.querySelector("span").textContent = "Pausa";
    play.querySelector("calcite-icon").icon = "pause";
    S.playing = setInterval(() => { if (S.day >= D0 + (N - 2) * DAY) return stop(); select(S.day + DAY); }, 650);
  });

  window.addEventListener("amv:calendar-goto", (e) => select(e.detail.date, { user: true }));

  renderMonth();
  // Al cambiar los filtros comunes en cualquier herramienta: río, mes y agenda se recalculan
  subscribe((f) => { rows = filtered(); buildIndex(); drawRiver(); renderMonth(false); select(f.when === "day" && f.day != null ? f.day : S.day); });
  let calReady = false, lastFocus = "";
  select(isDayFilter() && getFilters().day != null ? getFilters().day : today);
  calReady = true;

  return {
    onShow() { applyMap(); },
    onHide() { stop(); /* el filtro del día se mantiene en la escena (se quita desde el chip) */ },
  };
}
