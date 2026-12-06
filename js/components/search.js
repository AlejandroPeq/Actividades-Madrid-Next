/* =========================================================================
   search.js — Buscador completo de actividades
   -------------------------------------------------------------------------
   Texto libre (título, espacio, distrito, barrio, precio) + filtros:
   cuándo (hoy, mañana, fin de semana, 7 días, mes, rango), acceso,
   distrito, barrio, público y franja horaria. Orden configurable.
   Resultados con carga progresiva; cada uno abre la ficha animada.
   Opcionalmente filtra el mapa con los resultados.
   ========================================================================= */
import { el, icon, nf, norm } from "./dom.js";
import { getAnalysisData } from "./analysis.js";
import { urgencyColor } from "./symbology.js";
import { openFromList } from "./detail.js";
import { focusResults } from "./focus.js";
import { setMapFilter, clearMapFilter } from "./mapfilter.js";
import { filterForm, subscribe, selection, isActive, summary as filterSummary, reapplyFilters, initFilters } from "./filters.js";

const DAY = 864e5;
const fmt = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short" });

export async function mount(root, ctx) {
  const data = await getAnalysisData(ctx);
  const rows = data.rows;
  const layerView = await ctx.view.whenLayerView(ctx.activitiesLayer).catch(() => null);
  const S = { q: ctx.app.pendingSearch ?? "", sort: "soon" };
  ctx.app.pendingSearch = null;
  const hay = new Map(rows.map((r) => [r.oid, norm(`${r.title} ${r.venue} ${r.district} ${r.barrio ?? ""} ${r.price} ${r.audience.join(" ")}`)]));
  await initFilters(ctx, data);

  // ---------------------------------------------------------- Controles
  const box = el("div", "srch");
  const input = el("input", null, null, { type: "search", placeholder: "¿Qué te apetece? Concierto, taller, museo…", "aria-label": "Buscar actividades" });
  input.value = S.q;
  const field = el("label", "search-box search-box--big");
  field.append(icon("search", "m"), input);
  box.append(field);
  const select = (opts, onPick, label) => {
    const s = el("select", "an-select", null, { "aria-label": label });
    for (const [v, t] of opts) s.append(new Option(t, v));
    s.addEventListener("change", () => onPick(s.value));
    return s;
  };

  // Filtros comunes (los mismos y sincronizados con Smart Mapping, Indicadores y Agenda)
  box.append(filterForm(ctx, data, { key: "search", open: false }));
  subscribe(() => run());

  // Resultados: recuento y orden en una sola línea
  const summary = el("div", "srch__summary");
  const count = el("strong");
  const sortSel = select([["soon", "Próximas primero"], ["ending", "Terminan antes"], ["az", "A–Z"], ["price", "Más baratas"]], (v) => { S.sort = v; run(); }, "Ordenar");
  const sortLbl = el("label", "srch__sort");
  sortLbl.append(el("span", null, "Ordenar"), sortSel);
  summary.append(count, sortLbl);
  box.append(summary);

  const list = el("ol", "srch__list");
  const sentinel = el("li", "srch__more");
  box.append(list);
  root.append(box);

  // ---------------------------------------------------------- Búsqueda
  let results = [], shown = 0, active = false;
  let ready = false, lastSig = S.q;

  const PAGE = 30;

  function run() {
    const tokens = norm(S.q).split(/\s+/).filter(Boolean);
    results = selection(rows).filter((r) => {
      if (tokens.length) { const h = hay.get(r.oid); if (!tokens.every((t) => h.includes(t))) return false; }
      return true;
    });
    const now = Date.now();
    const key = {
      soon: (r) => (r.start && r.start > now ? r.start : now),
      ending: (r) => r.end ?? Infinity,
      price: (r) => r.priceNum ?? 999,
    }[S.sort];
    results.sort(S.sort === "az" ? (a, b) => a.title.localeCompare(b.title, "es") : (a, b) => key(a) - key(b));
    active = tokens.length > 0;
    count.textContent = `${nf.format(results.length)} actividad${results.length === 1 ? "" : "es"}`;
    shown = 0;
    list.replaceChildren();
    more();
    applyMap();
    // Encuadre al cambiar el texto (los filtros comunes ya encuadran por su cuenta)
    if (ready && S.q !== lastSig && active) focusResults(ctx, results);
    lastSig = S.q;
  }

  const mark = (text, tokens) => {
    const frag = document.createDocumentFragment();
    if (!tokens.length) { frag.append(text); return frag; }
    const n = norm(text);
    let i = 0;
    const hits = [];
    for (const t of tokens) { const k = n.indexOf(t); if (k >= 0) hits.push([k, k + t.length]); }
    hits.sort((a, b) => a[0] - b[0]);
    for (const [a, b] of hits) { if (a < i) continue; frag.append(text.slice(i, a), el("mark", null, text.slice(a, b))); i = b; }
    frag.append(text.slice(i));
    return frag;
  };

  // Actividad seleccionada: queda marcada en el listado (también si se abre desde la escena)
  let selectedOid = null;
  function markSelected(oid) {
    selectedOid = oid;
    for (const li of list.querySelectorAll(".srch__item.is-selected")) li.classList.remove("is-selected");
    if (oid != null) list.querySelector(`.srch__item[data-oid="${oid}"]`)?.classList.add("is-selected");
  }
  const onSelected = (e) => markSelected(e.detail?.oid ?? null);
  window.addEventListener("amv:selected", onSelected);

  function more() {
    const tokens = norm(S.q).split(/\s+/).filter(Boolean);
    const now = Date.now();
    const slice = results.slice(shown, shown + PAGE);
    shown += slice.length;
    for (const r of slice) {
      const days = r.end ? Math.max(0, Math.ceil((r.end - now) / DAY)) : null;
      const li = el("li", "srch__item", null, { tabindex: "0", role: "button", "data-oid": String(r.oid) });
      if (r.oid === selectedOid) li.classList.add("is-selected");
      li.style.setProperty("--urg", urgencyColor(days));
      const t = el("strong");
      t.append(mark(r.title || "Actividad", tokens));
      const meta = el("span", "srch__meta", `${r.venue}${r.barrio ? ` · ${r.barrio}` : ""}`);
      const when = el("span", "srch__when", `${r.start ? fmt.format(r.start) : "—"}${r.end && r.end !== r.start ? ` → ${fmt.format(r.end)}` : ""}${r.time ? ` · ${r.time}` : ""}`);
      const badges = el("span", "srch__badges");
      badges.append(el("b", r.free ? "is-free" : "", r.free ? "Gratis" : (r.priceNum != null ? `${nf.format(r.priceNum)} €` : "De pago")));
      if (days != null) badges.append(el("i", null, days === 0 ? "Termina hoy" : `Quedan ${nf.format(days)} d`));
      li.append(t, meta, when, badges);
      const open = () => { markSelected(r.oid); openFromList(ctx, r.oid); };
      li.addEventListener("click", open);
      li.addEventListener("keydown", (e) => { if (e.key === "Enter") open(); });
      list.append(li);
    }
    if (shown < results.length) list.append(sentinel);
    else sentinel.remove();
    if (!results.length) list.append(el("li", "empty", "No hay actividades con esos criterios."));
  }
  const io = new IntersectionObserver((e) => { if (e[0].isIntersecting) { sentinel.remove(); more(); } }, { root });
  io.observe(sentinel);
  const reobserve = new MutationObserver(() => { if (sentinel.isConnected) { io.unobserve(sentinel); io.observe(sentinel); } });
  reobserve.observe(list, { childList: true });

  // Filtro en la escena: con texto, la búsqueda acota el filtro común; sin texto, se aplica el común
  function applyMap() {
    if (!layerView) return;
    if (active) {
      setMapFilter(ctx, {
        source: "search", panel: "search", oids: results.map((r) => r.oid),
        label: [`«${S.q}»`, ...filterSummary()].join(" · "),
        onClear: () => { setQuery(""); },
      });
    } else { clearMapFilter("search"); if (isActive()) reapplyFilters(); }
  }

  let t = 0;
  const setQuery = (q) => { S.q = q; input.value = q; clearTimeout(t); t = setTimeout(run, 120); };
  input.addEventListener("input", () => setQuery(input.value));
  run();
  ready = true;

  return {
    setQuery,
    onShow() { if (!ctx.isMobile?.() && !ctx.app.keepHeaderFocus) input.focus({ preventScroll: true }); applyMap(); },
    onHide() { /* el filtro se mantiene en la escena (se quita desde el chip) */ },
  };
}
