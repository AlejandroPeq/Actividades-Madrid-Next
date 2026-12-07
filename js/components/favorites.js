/* =========================================================================
   favorites.js — Favoritas de la sesión e itinerario
   -------------------------------------------------------------------------
   · Las favoritas sólo viven en esta sesión del navegador (sessionStorage):
     no se guardan en ningún servicio ni sobreviven al cerrar la pestaña.
   · Cualquier ficha o listado puede marcar una actividad con favButton().
   · El panel «Mis favoritas» las ordena en un itinerario por cercanía, con
     los tramos entre paradas, el transporte y las actividades que hay cerca
     de cada una y el acceso a «Cómo llegar».
   · Distancias en línea recta y tiempos sólo orientativos (intervalos).
   ========================================================================= */
import { el, icon, nf, toast } from "./dom.js";
import { getAnalysisData, themeById } from "./analysis.js";
import { themeIcon } from "./themeicons.js";

const KEY = "amv:favs";
const F = { ids: [] };
try { F.ids = JSON.parse(sessionStorage.getItem(KEY) ?? "[]").filter((x) => Number.isFinite(x)); } catch { /* modo privado */ }

export const getFavs = () => [...F.ids];
export const isFav = (oid) => F.ids.includes(Number(oid));
export function toggleFav(oid) {
  oid = Number(oid);
  const on = !isFav(oid);
  F.ids = on ? [...F.ids, oid] : F.ids.filter((x) => x !== oid);
  save();
  return on;
}
function save() {
  try { sessionStorage.setItem(KEY, JSON.stringify(F.ids)); } catch { /* modo privado */ }
  window.dispatchEvent(new CustomEvent("amv:favs", { detail: { ids: getFavs() } }));
}

// Iconos propios (trazo fino, como el resto de la interfaz): marcador con «+»
// para añadir, marcador relleno con ✓ cuando ya está marcada y pila de marcadores para la sección
const BM = "M5 6.2A3.2 3.2 0 0 1 8.2 3h7.6A3.2 3.2 0 0 1 19 6.2V20a1 1 0 0 1-1.6.8L12 16.9l-5.4 3.9A1 1 0 0 1 5 20z";
// Marcador relleno con insignia circular: «+» añadir · ✓ marcada · «−» quitar de la lista
const GLYPH = { add: "M18 15v6M15 18h6", on: "M15.3 18.1l1.9 1.900 3.500-3.800", del: "M15 18h6" };
const SVG = {
  set: '<path d="M5 7.5h9.5v13l-4.75-3.4L5 20.5z"/><path d="M8.5 7.5v-4H19v13l-4.5-3.2"/>',
  setOn: '<path d="M5 7.5h9.5v13l-4.75-3.4L5 20.5z" class="fill"/><path d="M8.5 7.5v-4H19v13l-4.5-3.2"/>',
};
let uid = 0;
function mark(kind, size = 22) {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("width", size); s.setAttribute("height", size);
  s.setAttribute("aria-hidden", "true"); s.classList.add("markico");
  if (GLYPH[kind]) {
    // Cada icono lleva su propia máscara (id único): así no depende de otro icono que pueda estar oculto
    const id = `amv-mk-${++uid}`;
    s.innerHTML = `<mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="26" height="26"><g stroke="none"><rect width="26" height="26" fill="#fff"/><circle cx="18" cy="18" r="6.900" fill="#000"/><circle cx="18" cy="18" r="5.700" fill="#fff"/></g><path d="${GLYPH[kind]}" fill="none" stroke="#000" stroke-width="1.700" stroke-linecap="round" stroke-linejoin="round"/></mask><g mask="url(#${id})" stroke="none" fill="currentColor"><path d="${BM}"/><circle cx="18" cy="18" r="5.700"/></g>`;
  } else s.innerHTML = SVG[kind];
  return s;
}

function paintFav(b) {
  const on = isFav(b.dataset.oid);
  const label = on ? "Quitar de marcados" : "Añadir a marcados";
  b.classList.toggle("is-on", on);
  b.setAttribute("aria-pressed", String(on));
  b.setAttribute("aria-label", label);
  b.title = label;
  b.replaceChildren(mark(on ? (b.dataset.remove ? "del" : "on") : "add"));
}
/** Corazón para marcar una actividad; se mantiene al día en todas las vistas. */
export function favButton(oid, className = "", { remove = false } = {}) {
  const b = el("button", `favbtn ${className}`.trim(), null, { type: "button", "data-oid": String(oid) });
  if (remove) b.dataset.remove = "1"; // dentro de «Marcados»: el icono indica «quitar»
  b.addEventListener("click", (e) => {
    e.stopPropagation(); e.preventDefault();
    const on = toggleFav(b.dataset.oid);
    if (on && F.ids.length === 1) toast("Añadida a «Marcados» (arriba, en el icono de marcadores)");
  });
  paintFav(b);
  return b;
}
/** Cambia la actividad a la que apunta un corazón ya creado. */
export function setFavTarget(b, oid) { b.dataset.oid = String(oid); paintFav(b); }
window.addEventListener("amv:favs", () => { for (const b of document.querySelectorAll(".favbtn[data-oid]")) paintFav(b); });

/** Botón de la cabecera con el número de favoritas. */
export function initFavorites(ctx) {
  const btn = document.getElementById("btnFavs");
  if (!btn) return;
  btn.hidden = false;
  const paint = () => {
    const n = F.ids.length;
    const label = n ? `Marcados (${n})` : "Marcados";
    btn.replaceChildren(mark(n ? "setOn" : "set"));
    if (n) btn.append(el("b", "favs-btn__n", String(n)));
    btn.classList.toggle("has-favs", n > 0);
    btn.title = label; btn.setAttribute("aria-label", label);
  };
  btn.addEventListener("click", () => {
    // Con una ficha abierta encima (móvil) el botón siempre lleva a la lista; sólo cierra si la lista ya está a la vista
    const detail = document.querySelector("#sidePanel .adetail");
    ctx.openPanel(ctx.app.activePanel === "favorites" && !detail ? null : "favorites");
  });
  window.addEventListener("amv:favs", () => { paint(); btn.classList.remove("is-bump"); void btn.offsetWidth; btn.classList.add("is-bump"); });
  paint();
}

// -------------------------------------------------------------------------
// Itinerario
// -------------------------------------------------------------------------
const M_LAT = 110540;
const ll = (g) => ({ lon: g.longitude ?? g.x, lat: g.latitude ?? g.y });
export const meters = (a, b) => Math.hypot((a.lon - b.lon) * 111320 * Math.cos(((a.lat + b.lat) / 2) * Math.PI / 180), (a.lat - b.lat) * M_LAT);
export const fmtM = (m) => (m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(1).replace(".", ",")} km`);
/** A pie, orientativo: desvío de 1,3 sobre la línea recta, a 4,5 km/h, en intervalos de 5 min. */
export const walkTxt = (m) => { const min = (m * 1.3) / 75; if (min < 5) return "menos de 5 min"; const lo = Math.floor(min / 5) * 5; return `${lo}–${lo + 5} min`; };
const fmtDay = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short" });
const whenTxt = (r) => `${r.start ? fmtDay.format(r.start) : "—"}${r.end && fmtDay.format(r.end) !== fmtDay.format(r.start ?? 0) ? ` → ${fmtDay.format(r.end)}` : ""}${r.time ? ` · ${r.time} h` : ""}`;
const priceTxt = (r) => (r.free ? "Gratis" : r.priceNum != null ? `${nf.format(r.priceNum)} €` : "De pago");

/** Orden por cercanía (vecino más próximo) desde el origen o desde la primera guardada. */
function order(rows, origin) {
  const withGeo = rows.filter((r) => r.geometry), rest = rows.filter((r) => !r.geometry);
  const out = [];
  let cur = origin ?? (withGeo[0] && ll(withGeo[0].geometry));
  const pool = [...withGeo];
  while (pool.length) {
    let k = 0, best = Infinity;
    pool.forEach((r, i) => { const d = meters(cur, ll(r.geometry)); if (d < best) { best = d; k = i; } });
    const [r] = pool.splice(k, 1);
    out.push(r); cur = ll(r.geometry);
  }
  return [...out, ...rest];
}

let routeLayer = null;
async function drawRoute(ctx, pts) {
  const [GraphicsLayer, Graphic] = await $arcgis.import(["@arcgis/core/layers/GraphicsLayer.js", "@arcgis/core/Graphic.js"]);
  if (!routeLayer) { routeLayer = new GraphicsLayer({ title: "Itinerario de favoritas", listMode: "hide", elevationInfo: { mode: "on-the-ground" } }); ctx.map.add(routeLayer); }
  routeLayer.removeAll();
  if (pts.length < 2) return;
  routeLayer.add(new Graphic({
    geometry: { type: "polyline", paths: [pts.map((p) => [p.lon, p.lat])], spatialReference: { wkid: 4326 } },
    symbol: { type: "line-3d", symbolLayers: [{ type: "line", size: 3.5, material: { color: [60, 242, 196, 0.95] }, cap: "round", join: "round", pattern: { type: "style", style: "dash" } }] },
  }));
}
const clearRoute = () => routeLayer?.removeAll();

export async function mount(root, ctx) {
  await ctx.ready;
  const data = await getAnalysisData(ctx);
  const wrap = el("div", "fav");
  root.append(wrap);
  const S = { open: new Set(), rail: new Map(), visible: false, origin: null };
  const openOne = async (oid) => { const { openFromList } = await import("./detail.js"); openFromList(ctx, oid); };

  /** Estaciones cercanas (red del Consorcio), una sola carga para todas las paradas. */
  async function loadRail(rows, token) {
    try {
      const { nearestRail } = await import("./transit.js");
      for (const r of rows) if (r.geometry && !S.rail.has(r.oid)) S.rail.set(r.oid, await nearestRail(ctx, ll(r.geometry)));
    } catch (err) { console.warn("[favoritas] transporte cercano", err); for (const r of rows) if (!S.rail.has(r.oid)) S.rail.set(r.oid, []); }
    if (token !== S.token) return;
    for (const r of rows) {
      const box = wrap.querySelector(`.mk__rail[data-oid="${r.oid}"]`);
      if (box) paintRail(box, S.rail.get(r.oid) ?? []);
    }
  }
  function paintRail(box, list) {
    box.replaceChildren();
    if (!list.length) { box.append(el("span", "fav__none", "Sin estación de metro o tren a menos de 700 m")); return; }
    for (const s of list) {
      const row = el("span", "mk__station");
      const pills = el("span", "mk__lines");
      for (const l of s.lines.slice(0, 5)) { const b = el("b", `tr-line tr-line--sm${l.dark ? " is-dark" : ""}`, l.label); b.style.setProperty("--lc", l.color); pills.append(b); }
      row.append(pills, el("span", null, s.name), el("small", null, `${fmtM(s.d)} · ${walkTxt(s.d)}`));
      box.append(row);
    }
  }

  function empty() {
    const box = el("div", "fav__empty");
    const art = el("div", "fav__art"); art.append(mark("set", 34));
    const go = (label, ic, panel) => { const b = el("button", "disc-act", null, { type: "button" }); b.append(icon(ic), el("span", null, label)); b.addEventListener("click", () => ctx.openPanel(panel)); return b; };
    const acts = el("div", "fav__emptyacts");
    acts.append(go("Buscar actividades", "search", "search"), go("Descubre qué hacer", "star", "discover"));
    box.append(art, el("h3", null, "Aún no has marcado nada"),
      el("p", null, "Pulsa el marcador con «+» de cualquier actividad para añadirla aquí. Con dos o más te preparamos un itinerario con los tramos entre ellas, el transporte y lo que tienen cerca."),
      acts, el("small", null, "Se guardan sólo durante esta sesión, en tu dispositivo."));
    wrap.replaceChildren(box);
    clearRoute();
  }

  async function render() {
    const rows = getFavs().map((id) => data.byOid.get(id)).filter(Boolean);
    if (!rows.length) return empty();
    const token = (S.token = (S.token ?? 0) + 1);
    const { lastPosition } = await import("./geoloc.js");
    const me = lastPosition();
    S.origin = me ? { lon: me.longitude, lat: me.latitude } : null;
    const list = order(rows, S.origin);
    const pts = list.filter((r) => r.geometry).map((r) => ll(r.geometry));
    let total = 0, cost = 0;
    const active = data.rows.filter((r) => r.geometry && r.estado !== "Finalizada");

    const ol = el("ol", "mk__route");
    const meta = (ic, text) => { const m = el("span", "mk__meta"); m.append(icon(ic), el("span", null, text)); return m; };
    let prev = S.origin;
    list.forEach((r, k) => {
      const p = r.geometry ? ll(r.geometry) : null;
      if (p && prev && (k > 0 || S.origin)) {
        const d = meters(prev, p);
        if (k > 0) total += d;
        const far = d > 2500;
        const leg = el("li", "mk__leg");
        const pill = el("span", "mk__legpill");
        pill.append(icon(far ? "transit" : "walking"), el("b", null, k === 0 ? `Desde tu ubicación · ${fmtM(d)}` : fmtM(d)), el("span", null, far ? "mejor en transporte" : `a pie ≈ ${walkTxt(d)}`));
        leg.append(pill);
        ol.append(leg);
      }
      if (p) prev = p;
      if (!r.free && r.priceNum) cost += r.priceNum;
      const th = themeById(r.theme);
      const li = el("li", "mk__stop");
      li.style.setProperty("--theme", th.color);
      li.style.setProperty("--d", `${Math.min(k, 8) * 70}ms`);

      // Cabecera: orden, categoría y marcador (arriba a la derecha)
      const top = el("div", "mk__top");
      top.append(el("span", "mk__num", String(k + 1).padStart(2, "0")), themeIcon(r.theme, 26), el("span", "mk__cat", th.title), favButton(r.oid, "", { remove: true }));

      const main = el("div", "mk__main", null, { role: "button", tabindex: "0" });
      const metas = el("div", "mk__metas");
      metas.append(meta("calendar", whenTxt(r)), meta("map-pin", [r.venue, r.barrio].filter(Boolean).join(" · ")), meta("tag", priceTxt(r)));
      if (r.free) metas.lastChild.classList.add("is-free");
      main.append(el("strong", null, r.title || "Actividad"), metas);
      main.addEventListener("click", () => openOne(r.oid));
      main.addEventListener("keydown", (e) => { if (e.key === "Enter") openOne(r.oid); });
      li.append(top, main);

      if (p) {
        const rail = el("div", "mk__rail", null, { "data-oid": String(r.oid) });
        if (S.rail.has(r.oid)) paintRail(rail, S.rail.get(r.oid)); else rail.append(el("span", "fav__none", "Buscando estaciones cercanas…"));
        li.append(rail);

        const foot = el("div", "mk__foot");
        const go = el("button", "mk__go", null, { type: "button" });
        go.append(icon("find-path"), el("span", null, "Cómo llegar"));
        go.addEventListener("click", () => import("./transit.js").then((m) => m.openTransit(ctx, r.oid)));
        foot.append(go);
        // Qué más hay cerca
        const near = active.filter((x) => x.oid !== r.oid && !isFav(x.oid)).map((x) => ({ x, d: meters(p, ll(x.geometry)) })).filter((x) => x.d <= 300).sort((a, b) => a.d - b.d);
        let ul = null;
        if (near.length) {
          const isOpen = S.open.has(r.oid);
          const more = el("button", `mk__more${isOpen ? " is-open" : ""}`, null, { type: "button", "aria-expanded": String(isOpen) });
          more.append(el("span", null, `${nf.format(near.length)} más cerca`), icon("chevron-down"));
          ul = el("ul", "mk__near");
          ul.hidden = !isOpen;
          for (const { x, d } of near.slice(0, 4)) {
            const it = el("li", null, null, { role: "button", tabindex: "0" });
            const t = el("span", "mk__neartxt"); t.append(el("strong", null, x.title), el("small", null, `${fmtM(d)} · ${priceTxt(x)}`));
            it.append(themeIcon(x.theme, 24), t, favButton(x.oid));
            it.addEventListener("click", () => openOne(x.oid));
            ul.append(it);
          }
          more.addEventListener("click", () => { const o = ul.hidden; ul.hidden = !o; more.classList.toggle("is-open", o); more.setAttribute("aria-expanded", String(o)); if (o) S.open.add(r.oid); else S.open.delete(r.oid); });
          foot.append(more);
        }
        li.append(foot);
        if (ul) li.append(ul);
      }
      ol.append(li);
    });

    // Resumen: una sola línea limpia de cifras
    const hero = el("div", "mk__hero");
    const stats = el("div", "mk__stats");
    const stat = (v, l) => { const x = el("span"); x.append(el("b", null, String(v)), el("small", null, l)); return x; };
    stats.append(stat(rows.length, rows.length === 1 ? "parada" : "paradas"), stat(rows.filter((r) => r.free).length, "gratis"), stat(cost ? `${nf.format(cost)} €` : "0 €", "gasto"));
    if (pts.length > 1) stats.append(stat(fmtM(total), "entre paradas"));
    hero.append(el("span", "disc__step", "Tu itinerario"), el("h3", null, rows.length === 1 ? "1 actividad marcada" : `${nf.format(rows.length)} actividades, por cercanía`), stats);
    if (!S.origin) { const tip = el("p", "mk__tip"); tip.append(icon("gps-on"), el("span", null, "Activa «Mi ubicación» para empezar por la más cercana a ti.")); hero.append(tip); }

    const actions = el("div", "fav__actions");
    const act = (label, ic, fn, cls = "") => { const b = el("button", `disc-act ${cls}`.trim(), null, { type: "button" }); b.append(icon(ic), el("span", null, label)); b.addEventListener("click", fn); return b; };
    const see = act("Ver en el mapa", "globe", async () => {
      ctx.highlightActivities?.(list.map((r) => r.oid));
      await drawRoute(ctx, pts).catch((e) => console.warn("[favoritas] ruta", e));
      if (ctx.isMobile?.()) ctx.setPanelSize("normal");
      const { focusResults } = await import("./focus.js");
      focusResults(ctx, list, { delay: ctx.isMobile?.() ? 380 : 0 });
    }, "disc-act--primary");
    const wipe = act("Vaciar", "trash", () => { F.ids = []; save(); ctx.highlightActivities?.([]); });
    actions.append(see, wipe);

    wrap.replaceChildren(hero, ol, el("p", "fav__note", "Distancias en línea recta y tiempos sólo orientativos. Los marcados se borran al cerrar la pestaña."), actions);
    if (S.visible) drawRoute(ctx, pts).catch(() => {});
    loadRail(list, token);
  }

  window.addEventListener("amv:favs", () => { if (S.visible) render(); else S.dirty = true; });
  await render();
  return {
    onShow() { S.visible = true; render(); },
    onHide() { S.visible = false; clearRoute(); },
  };
}
