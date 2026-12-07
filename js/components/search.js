/* =========================================================================
   search.js — Buscador completo de actividades
   -------------------------------------------------------------------------
   Texto libre (título, espacio, temática, distrito, barrio, precio, código
   postal y calle: actividades junto a la calle escrita) + filtros:
   cuándo (hoy, mañana, fin de semana, 7 días, mes, rango), acceso,
   distrito, barrio, público y franja horaria. Orden configurable.
   Resultados con carga progresiva; cada uno abre la ficha animada.
   Opcionalmente filtra el mapa con los resultados.
   ========================================================================= */
import { favButton } from "./favorites.js";
import { el, icon, nf, norm } from "./dom.js";
import { getAnalysisData, themeById } from "./analysis.js";
import { urgencyColor } from "./symbology.js";
import { openFromList } from "./detail.js";
import { focusResults } from "./focus.js";
import { setMapFilter, clearMapFilter } from "./mapfilter.js";
import { filterForm, subscribe, selection, isActive, summary as filterSummary, reapplyFilters, initFilters, postalOfRows, unitsInText, outlineSearchUnits } from "./filters.js";

const DAY = 864e5;
const fmt = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short" });

export async function mount(root, ctx) {
  const data = await getAnalysisData(ctx);
  const rows = data.rows;
  const layerView = await ctx.view.whenLayerView(ctx.activitiesLayer).catch(() => null);
  const S = { q: ctx.app.pendingSearch ?? "", sort: "soon" };
  ctx.app.pendingSearch = null;
  const hay = new Map(rows.map((r) => [r.oid, norm(`${r.title} ${r.venue} ${themeById(r.theme)?.title ?? ""} ${r.district} ${r.barrio ?? ""} ${r.price} ${r.free ? "gratis gratuito" : "de pago"} ${r.audience.join(" ")}`)]));
  await initFilters(ctx, data);

  // ------------------------------------------------ Código postal (bajo demanda)
  // La primera vez que se escriben cifras se calcula el código postal de cada actividad
  let cpState = 0; // 0 sin cargar · 1 cargando · 2 listo
  async function ensurePostal() {
    if (cpState) return;
    cpState = 1;
    try {
      const of = await postalOfRows();
      for (const [oid, cp] of of) hay.set(oid, `${hay.get(oid) ?? ""} ${cp} cp${cp}`);
      cpState = 2;
      run();
    } catch (e) { console.warn("[buscar] códigos postales", e); cpState = 0; }
  }

  // ------------------------------------------------ Calles (callejero de la escena)
  // Si lo escrito coincide con el nombre de una calle, se añaden las actividades
  // situadas junto a ella (el servicio de actividades no trae dirección postal).
  const ST = { q: "", seq: 0, of: new Map(), names: [], layer: null };
  const STOP = new Set(["de", "del", "la", "las", "el", "los", "y", "en", "a", "al"]);
  const NEAR_M = ctx.conf.ui?.search?.streetMeters ?? 60;
  async function findStreet(q) {
    const words = norm(q).split(/\s+/).filter((w) => w && !STOP.has(w) && !/^\d+$/.test(w));
    const key = words.join(" ");
    if (key === ST.q) return;
    ST.q = key;
    const seq = ++ST.seq;
    const clear = () => { if (ST.of.size) { ST.of = new Map(); ST.names = []; run(); } };
    if (key.replace(/\s/g, "").length < 4) return clear();
    try {
      ST.layer ??= ctx.map.allLayers.find((l) => l.title === (ctx.conf.transport?.streets?.layerTitle ?? "TramosCalleMadrid"));
      if (!ST.layer) return clear();
      // El callejero va en mayúsculas y sin tildes; la ñ se busca con comodín
      const like = (w) => `Texto LIKE '%${w.toUpperCase().replace(/[^A-Z0-9]/g, "_").replace(/N/g, "_")}%'`;
      const res = await ST.layer.queryFeatures({ where: words.map(like).join(" AND "), outFields: ["Texto"], returnGeometry: true, outSpatialReference: { wkid: 4326 }, num: 800 });
      if (seq !== ST.seq) return;
      let feats = res.features.filter((f) => f.geometry?.paths?.length);
      let names = [...new Set(feats.map((f) => f.attributes.Texto))];
      // Si alguna calle se llama exactamente así (con o sin «calle», «plaza»…), sólo esa
      const bare = (n) => norm(n).split(/\s+/).filter((w) => !STOP.has(w)).join(" ");
      const exact = names.filter((n) => bare(n) === key || bare(n).split(" ").slice(1).join(" ") === key);
      if (exact.length) { names = exact; feats = feats.filter((f) => exact.includes(f.attributes.Texto)); }
      if (!feats.length || names.length > 8) return clear(); // nada, o demasiado vago para ser una calle
      // Distancia de cada actividad al tramo más cercano (metros, aproximación plana)
      const kx = 111320 * Math.cos(40.42 * Math.PI / 180), ky = 110540;
      const segs = [];
      for (const f of feats) for (const p of f.geometry.paths) for (let i = 1; i < p.length; i++) segs.push([p[i - 1][0] * kx, p[i - 1][1] * ky, p[i][0] * kx, p[i][1] * ky, f.attributes.Texto]);
      const of = new Map();
      for (const r of rows) {
        if (!r.geometry) continue;
        const x = r.geometry.x * kx, y = r.geometry.y * ky;
        let best = NEAR_M, name = null;
        for (const [ax, ay, bx, by, n] of segs) {
          const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
          const u = L ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L)) : 0;
          const d = Math.hypot(x - ax - u * dx, y - ay - u * dy);
          if (d < best) { best = d; name = n; }
        }
        if (name) of.set(r.oid, name);
      }
      ST.of = of;
      ST.names = [...new Set(of.values())];
      run();
    } catch (e) { if (seq === ST.seq) { console.warn("[buscar] callejero", e); clear(); } }
  }
  // ------------------------------------------------ Límite administrativo nombrado
  // Si lo escrito nombra un distrito, un barrio o un código postal, se resalta su contorno
  const UN = { q: null, seq: 0, list: [] };
  async function findUnits(q) {
    if (q === UN.q) return;
    UN.q = q;
    const seq = ++UN.seq;
    const list = q.trim() ? await unitsInText(q).catch(() => []) : [];
    if (seq !== UN.seq) return;
    UN.list = list;
    await outlineSearchUnits(list);
    paintHint();
  }
  const proper = (s) => s.toLowerCase().replace(/(^|\s)(\S)/g, (m, a, b) => a + b.toUpperCase()).replace(/\s(De|Del|La|Las|El|Los|Y)(?=\s)/g, (m) => m.toLowerCase());

  // ---------------------------------------------------------- Controles
  const box = el("div", "srch");
  const input = el("input", null, null, { type: "search", placeholder: "Actividad, lugar, calle, barrio o C.P.", "aria-label": "Buscar actividades" });
  input.value = S.q;
  const field = el("label", "search-box search-box--big");
  field.append(icon("search", "m"), input);
  box.append(field);
  const hint = el("p", "srch__hint");
  hint.hidden = true;
  box.append(hint);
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

  // Palabras de la búsqueda: sin las de relleno («teatro en chamberí», «barrio embajadores», «cp 28012»)
  const FILLER = new Set(["en", "de", "del", "la", "las", "el", "los", "y", "barrio", "distrito", "zona", "cp"]);
  const words = (q) => { const all = norm(q).split(/\s+/).filter(Boolean); const w = all.filter((t) => !FILLER.has(t)); return w.length ? w : all; };
  let hintStreet = "";
  function paintHint() {
    const zones = UN.list.length ? `Resaltado en el mapa: ${UN.list.map((u) => `${u.kind === "C.P." ? "C.P." : u.kind.toLowerCase()} ${u.name}`).join(", ")}` : "";
    const txt = [hintStreet, zones].filter(Boolean).join(" · ");
    hint.textContent = txt;
    hint.hidden = !txt;
  }

  function run() {
    const tokens = words(S.q);
    if (cpState !== 2 && tokens.some((t) => /^\d{3,5}$/.test(t))) ensurePostal(); // al terminar vuelve a buscar
    let byStreet = 0;
    results = selection(rows).filter((r) => {
      if (!tokens.length) return true;
      const h = hay.get(r.oid);
      if (tokens.every((t) => h.includes(t))) return true;
      if (ST.of.has(r.oid)) { byStreet++; return true; } // junto a la calle escrita
      return false;
    });
    hintStreet = !tokens.length ? "" : byStreet ? `Incluye ${nf.format(byStreet)} actividad${byStreet === 1 ? "" : "es"} junto a ${ST.names.slice(0, 3).map(proper).join(", ")}${ST.names.length > 3 ? "…" : ""}` : cpState === 1 ? "Calculando códigos postales…" : "";
    paintHint();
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
    const tokens = words(S.q);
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
      const meta = el("span", "srch__meta", `${r.venue}${r.barrio ? ` · ${r.barrio}` : ""}${tokens.length && ST.of.has(r.oid) ? ` · junto a ${proper(ST.of.get(r.oid))}` : ""}`);
      const when = el("span", "srch__when", `${r.start ? fmt.format(r.start) : "—"}${r.end && r.end !== r.start ? ` → ${fmt.format(r.end)}` : ""}${r.time ? ` · ${r.time}` : ""}`);
      const badges = el("span", "srch__badges");
      badges.append(el("b", r.free ? "is-free" : "", r.free ? "Gratis" : (r.priceNum != null ? `${nf.format(r.priceNum)} €` : "De pago")));
      if (days != null) badges.append(el("i", null, days === 0 ? "Termina hoy" : `Quedan ${nf.format(days)} d`));
      li.append(t, meta, when, badges, favButton(r.oid, "srch__fav"));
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
  let ts = 0;
  const setQuery = (q) => {
    S.q = q; input.value = q;
    clearTimeout(t); t = setTimeout(run, 120);
    clearTimeout(ts); ts = setTimeout(() => { findStreet(q); findUnits(q); }, 380); // callejero y límites, al dejar de escribir
  };
  input.addEventListener("input", () => setQuery(input.value));
  run();
  ready = true;
  if (S.q) { findStreet(S.q); findUnits(S.q); }

  return {
    setQuery,
    /** Cursor en el buscador del panel, al final del texto. */
    focus() { input.focus({ preventScroll: true }); const n = input.value.length; try { input.setSelectionRange(n, n); } catch { /* tipo de campo sin selección */ } },
    onShow() { if (!ctx.isMobile?.()) input.focus({ preventScroll: true }); applyMap(); },
    onHide() { /* el filtro se mantiene en la escena (se quita desde el chip) */ },
  };
}
