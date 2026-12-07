/* =========================================================================
   filters.js — Filtros comunes y sincronizados de toda la aplicación
   -------------------------------------------------------------------------
   Un único estado de filtros que comparten Smart Mapping, Buscar,
   Indicadores y Agenda. Si cambias el ámbito o un criterio en una
   herramienta, el resto lo refleja al momento (misma interfaz, mismos
   valores):
   · Ámbito: todo Madrid, uno o varios distritos, barrios o secciones
     censales, o áreas dibujadas. Se eligen en la lista o directamente en
     la escena (clic sobre las zonas, rectángulo, lazo o polígono, con el
     SketchViewModel del SDK).
   · Cuándo: ahora, hoy, mañana, este finde, 7 días, 30 días, fechas
     propias y fechas señaladas (Navidad…).
   · Acceso, temática, público y horario.
   Aplicación al mapa centralizada: filtro de la capa, contorno del ámbito
   (gráfico de la vista) y encuadre. El formulario es plegable.
   ========================================================================= */
import { el, icon, nf, chips, formField } from "./dom.js";
import { THEMES, themeById } from "./analysis.js";
import { activeSeasons, seasonById, inSeason, seasonWindow } from "./seasons.js";
import { setMapFilter, clearMapFilter } from "./mapfilter.js";
import { focusResults, focusExtent } from "./focus.js";

const DAY = 864e5;
const startOfDay = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const CITY = () => ({ level: "city", units: [], keys: new Set(), name: null, extent: null, oids: null });
const DEFAULT = () => ({ scope: CITY(), when: "all", day: null, from: null, to: null, acceso: "all", theme: "all", audience: "all", franja: "all" });

const F = { state: DEFAULT(), listeners: new Set(), ctx: null, data: null, sections: null, secOf: null, seasons: [], outlines: [] };
const UNIT_TXT = { district: ["distrito", "distritos"], barrio: ["barrio", "barrios"], section: ["sección", "secciones"], cp: ["código postal", "códigos postales"], area: ["área", "áreas"] };
const scopeSig = (sc) => `${sc.level}|${[...sc.keys].join(",")}`;

export const getFilters = () => F.state;
export function subscribe(fn) { F.listeners.add(fn); return () => F.listeners.delete(fn); }

/** Cambia filtros y avisa a todas las herramientas. */
export async function setFilters(patch) {
  const prevScope = F.state.scope;
  F.state = { ...F.state, ...patch };
  if (F.state.scope.level === "section") await sectionOfRows();
  if (F.state.scope.level === "cp") await postalOfRows();
  const scopeChanged = patch.scope && scopeSig(patch.scope) !== scopeSig(prevScope);
  applyToMap({ focus: scopeChanged ? "scope" : "results" });
  F.listeners.forEach((f) => f(F.state));
}
export const resetFilters = () => { stopPick(); return setFilters(DEFAULT()); };

/** ¿Hay algún filtro activo? (opcionalmente ignorando alguno, p. ej. «when» en la Agenda) */
export function isActive(omit = []) {
  const s = F.state;
  return (!omit.includes("scope") && s.scope.units.length > 0) || (!omit.includes("when") && s.when !== "all") ||
    s.acceso !== "all" || s.theme !== "all" || s.audience !== "all" || s.franja !== "all";
}

/** Ventana temporal del criterio «Cuándo» (o null). */
function window_(s) {
  const t = startOfDay(Date.now());
  const dow = (new Date(t).getDay() + 6) % 7; // 0 = lunes
  switch (s.when) {
    case "today": return [t, t + DAY - 1];
    case "tomorrow": return [t + DAY, t + 2 * DAY - 1];
    case "weekend": { const sat = t + (5 - dow) * DAY; return [Math.max(t, sat), sat + 2 * DAY - 1]; }
    case "week": return [t, t + 7 * DAY - 1];
    case "month": return [t, t + 30 * DAY - 1];
    case "day": return s.day != null ? [startOfDay(s.day), startOfDay(s.day) + DAY - 1] : null;
    case "custom": return [s.from ? startOfDay(s.from) : -Infinity, s.to ? startOfDay(s.to) + DAY - 1 : Infinity];
    default: return null;
  }
}

/** ¿La actividad cumple los filtros? (omit: lista de criterios a ignorar) */
export function matchesFilters(r, omit = []) {
  const s = F.state;
  const sc = s.scope;
  if (!omit.includes("scope") && sc.units.length) {
    if (sc.level === "area") { if (!sc.oids?.has(r.oid)) return false; }
    else if (!sc.keys.has(sc.level === "district" ? r.district : sc.level === "barrio" ? r.barrio : sc.level === "cp" ? F.cpOf?.get(r.oid) : F.secOf?.get(r.oid))) return false;
  }
  if (!omit.includes("when") && s.when !== "all") {
    if (s.when === "now") { if (r.estado !== "En curso") return false; }
    else if (s.when.startsWith("season:")) { const se = seasonById(s.when.slice(7)); if (!se || !inSeason(se, r, seasonWindow(se))) return false; }
    else { const w = window_(s); if (w) { const a = r.start ?? -Infinity, b = r.end ?? a; if (a > w[1] || b < w[0]) return false; } }
  }
  if (s.acceso === "free" && !r.free) return false;
  if (s.acceso === "paid" && r.free) return false;
  if (s.theme !== "all" && r.theme !== s.theme) return false;
  if (s.audience !== "all" && !r.audience.includes(s.audience)) return false;
  if (s.franja !== "all" && r.franja !== s.franja) return false;
  return true;
}
export const selection = (rows, omit = []) => rows.filter((r) => matchesFilters(r, omit));

const fmtDayChip = new Intl.DateTimeFormat("es-ES", { weekday: "short", day: "numeric", month: "short" });
const WHEN_TXT = { now: "Ahora", today: "Hoy", tomorrow: "Mañana", weekend: "Este finde", week: "7 días", month: "30 días", custom: "Fechas" };
/** Resumen legible de los filtros activos. */
export function summary(omit = []) {
  const s = F.state, p = [];
  if (!omit.includes("scope") && s.scope.units.length) p.push(s.scope.name);
  if (!omit.includes("when") && s.when !== "all") p.push(s.when.startsWith("season:") ? seasonById(s.when.slice(7))?.title : s.when === "day" && s.day != null ? fmtDayChip.format(s.day) : s.when === "custom" && (s.from || s.to) ? `${s.from ? fmtDayChip.format(s.from) : "…"} → ${s.to ? fmtDayChip.format(s.to) : "…"}` : WHEN_TXT[s.when]);
  if (s.acceso !== "all") p.push(s.acceso === "free" ? "Gratis" : "De pago");
  if (s.theme !== "all") p.push(themeById(s.theme).title);
  if (s.audience !== "all") p.push(s.audience);
  if (s.franja !== "all") p.push(s.franja);
  return p.filter(Boolean);
}

// -------------------------------------------------------------------------
// Secciones censales y unidades en el centro de la vista
// -------------------------------------------------------------------------
async function loadSections() {
  if (F.sections) return F.sections;
  const layer = F.ctx.map.allLayers.find((l) => l.type === "feature" && /seccion/i.test((l.title ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "")));
  if (!layer) return (F.sections = []);
  await layer.load();
  const res = await layer.queryFeatures({ where: "1=1", outFields: ["CODSECCION", "NOMBAR", "NOMDIS"], returnGeometry: true, outSpatialReference: { wkid: 4326 }, maxAllowableOffset: 0.00002 });
  F.sections = res.features.map((f) => ({ code: String(f.attributes.CODSECCION), barrio: f.attributes.NOMBAR, district: f.attributes.NOMDIS, geometry: f.geometry }));
  return F.sections;
}
/** Sección censal de cada actividad (se calcula una vez, al usarse). */
export async function sectionOfRows() {
  if (F.secOf) return F.secOf;
  const [Point, containsOperator] = await $arcgis.import(["@arcgis/core/geometry/Point.js", "@arcgis/core/geometry/operators/containsOperator.js"]);
  const secs = await loadSections();
  const map = new Map();
  for (const r of F.data.rows) {
    if (!r.geometry) continue;
    const pt = new Point({ longitude: r.geometry.x, latitude: r.geometry.y });
    const s = secs.find((x) => x.geometry.extent.contains(pt) && containsOperator.execute(x.geometry, pt));
    if (s) map.set(r.oid, s.code);
  }
  F.secOf = map;
  return map;
}
export const getSections = () => loadSections();

// -------------------------------------------------------------------------
// Límites nombrados en una búsqueda de texto (distrito, barrio o código postal)
// -------------------------------------------------------------------------
const flat = (s) => (s ?? "").toString().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
/** Nombres de una sola palabra que también son palabras corrientes en los títulos («centro», «sol»…). */
function commonWords() {
  if (F.common) return F.common;
  const n = new Map();
  for (const r of F.data.rows) for (const w of new Set(flat(r.title).split(" "))) n.set(w, (n.get(w) ?? 0) + 1);
  return (F.common = new Set([...n].filter(([, k]) => k >= 12).map(([w]) => w)));
}
/**
 * Límites cuyo nombre aparece en el texto buscado. Un nombre de una sola palabra
 * que además es corriente en los títulos sólo cuenta si es toda la búsqueda
 * (para que «centro cultural» no resalte el distrito Centro).
 */
export async function unitsInText(text) {
  const q = flat(text).replace(/^(?:(?:barrio|distrito|zona|cp|c p|codigo postal|en|de|del|el|la)\s)+/, "");
  if (q.length < 3 || !F.data) return [];
  const pad = ` ${q} `, out = [], seen = new Set();
  const test = (name) => {
    const k = flat(name);
    if (k.length < 3 || !pad.includes(` ${k} `)) return false;
    return k === q || k.includes(" ") || !commonWords().has(k);
  };
  for (const [level, kind] of [["district", "Distrito"], ["barrio", "Barrio"]]) {
    for (const u of await unitsOf(level)) if (u.geometry && test(u.name) && !seen.has(`${kind}${u.name}`)) { seen.add(`${kind}${u.name}`); out.push({ kind, name: u.name, geometry: u.geometry }); }
  }
  const cps = q.match(/\b\d{5}\b/g);
  if (cps) for (const z of await loadPostal()) if (cps.includes(z.code)) out.push({ kind: "C.P.", name: z.code, geometry: z.geometry });
  return out.slice(0, 6);
}
/** Dibuja (o quita, con lista vacía) el contorno de los límites nombrados en la búsqueda. */
export async function outlineSearchUnits(units = []) {
  const view = F.ctx?.view;
  if (!view) return;
  if (F.searchOutlines?.length) view.graphics.removeMany(F.searchOutlines);
  F.searchOutlines = [];
  if (!units.length) return;
  const Graphic = await $arcgis.import("@arcgis/core/Graphic.js");
  F.searchOutlines = units.map((u) => new Graphic({ geometry: u.geometry, symbol: FILL(0.06), attributes: { amvSearch: true } }));
  view.graphics.addMany(F.searchOutlines);
}

/** Catálogo de unidades de un nivel: { key, name, sub, geometry } (WGS84). */
async function unitsOf(level) {
  if (level === "district") return F.data.districts.map((d) => ({ key: d.name, name: d.name, geometry: d.geometry }));
  if (level === "barrio") {
    F.hoodDistrict ??= new Map(F.data.rows.filter((r) => r.barrio).map((r) => [r.barrio, r.district]));
    return (F.data.hoods ?? []).map((h) => ({ key: h.name, name: h.name, sub: F.hoodDistrict.get(h.name), geometry: h.geometry }));
  }
  if (level === "cp") return postalUnits();
  if (level === "section") return (await loadSections()).map((x) => ({ key: x.code, name: `Sección ${x.code}`, sub: `${x.barrio} · ${x.district}`, geometry: x.geometry }));
  return [];
}

/**
 * Códigos postales (polígonos del CNIG, configurables en conf.analysis.postalCodes).
 * El código de cada actividad se calcula por contención, como las secciones.
 */
async function loadPostal() {
  if (F.postal) return F.postal;
  const c = F.ctx.conf.analysis?.postalCodes;
  if (!c?.url) return (F.postal = []);
  try {
    // Si la escena ya trae la capa de códigos postales se usa esa misma (una sola fuente);
    // si no, se consulta el servicio configurado
    const same = (l) => l.type === "feature" && ((c.itemId && l.portalItem?.id === c.itemId) || (l.url && c.url.replace(/\/\d+$/, "") === l.url.replace(/\/\d+$/, "")));
    let l = F.ctx.map?.allLayers.find(same);
    if (!l) {
      const FeatureLayer = await $arcgis.import("@arcgis/core/layers/FeatureLayer.js");
      l = new FeatureLayer({ url: c.url });
    }
    F.postalFromScene = !!F.ctx.map?.allLayers.includes(l);
    const res = await l.queryFeatures({ where: c.where ?? "1=1", outFields: [c.codeField], returnGeometry: true, outSpatialReference: { wkid: 4326 }, maxAllowableOffset: 0.00002 });
    const by = new Map();
    for (const f of res.features) {
      const code = String(f.attributes[c.codeField] ?? "").trim();
      if (!/^\d{5}$/.test(code) || !f.geometry) continue;
      by.set(code, by.has(code) ? (await $arcgis.import("@arcgis/core/geometry/operators/unionOperator.js")).execute(by.get(code), f.geometry) : f.geometry);
    }
    F.postal = [...by].map(([code, geometry]) => ({ code, geometry }));
  } catch (e) { console.warn("[filtros] códigos postales", e); F.postal = []; }
  return F.postal;
}
/** Código postal de cada actividad (se calcula una vez, al usarse). */
export async function postalOfRows() {
  if (F.cpOf) return F.cpOf;
  const [Point, containsOperator] = await $arcgis.import(["@arcgis/core/geometry/Point.js", "@arcgis/core/geometry/operators/containsOperator.js"]);
  const cps = await loadPostal();
  const map = new Map();
  for (const r of F.data.rows) {
    if (!r.geometry) continue;
    const pt = new Point({ longitude: r.geometry.x, latitude: r.geometry.y });
    const z = cps.find((x) => x.geometry.extent.contains(pt) && containsOperator.execute(x.geometry, pt));
    if (z) map.set(r.oid, z.code);
  }
  F.cpOf = map;
  return map;
}
async function postalUnits() {
  const [cps, of] = await Promise.all([loadPostal(), postalOfRows()]);
  const n = new Map(), dist = new Map();
  for (const r of F.data.rows) {
    const c = of.get(r.oid);
    if (!c) continue;
    n.set(c, (n.get(c) ?? 0) + 1);
    const d = dist.get(c) ?? new Map(); d.set(r.district, (d.get(r.district) ?? 0) + 1); dist.set(c, d);
  }
  return cps.map((x) => {
    const k = n.get(x.code) ?? 0;
    const top = [...(dist.get(x.code) ?? [])].sort((a, b) => b[1] - a[1])[0]?.[0];
    return { key: x.code, name: `C.P. ${x.code}`, sub: `${top ? `${top} · ` : ""}${k} actividad${k === 1 ? "" : "es"}`, geometry: x.geometry };
  });
}

/** Construye el ámbito a partir de un nivel y sus unidades elegidas. */
async function makeScope(level, units) {
  if (level === "city") return CITY();
  const [one, many] = UNIT_TXT[level];
  const n = units.length;
  const name = !n ? null : n === 1 ? (level === "area" ? "Área dibujada" : units[0].name) : `${n} ${many}`;
  let extent = null;
  for (const u of units) { const e = u.geometry?.extent; if (e) extent = extent ? extent.clone().union(e) : e.clone(); }
  let oids = null;
  if (level === "area" && n) {
    const [Point, containsOperator] = await $arcgis.import(["@arcgis/core/geometry/Point.js", "@arcgis/core/geometry/operators/containsOperator.js"]);
    oids = new Set();
    for (const r of F.data.rows) {
      if (!r.geometry) continue;
      const pt = new Point({ longitude: r.geometry.x, latitude: r.geometry.y });
      if (units.some((u) => u.geometry.extent.contains(pt) && containsOperator.execute(u.geometry, pt))) oids.add(r.oid);
    }
  }
  return { level, units, keys: new Set(units.map((u) => u.key)), name, one, extent, oids };
}
/** Cambia el ámbito (nivel + unidades) y sincroniza todas las herramientas. */
async function setScope(level, units) { return setFilters({ scope: await makeScope(level, units) }); }
async function toggleUnit(u) {
  const sc = F.state.scope;
  const units = sc.keys.has(u.key) ? sc.units.filter((x) => x.key !== u.key) : [...sc.units, u];
  return setScope(sc.level, units);
}

const toWgs = async (g) => {
  if (!g?.spatialReference?.isWebMercator) return g;
  const wm = await $arcgis.import("@arcgis/core/geometry/support/webMercatorUtils.js");
  return wm.webMercatorToGeographic(g);
};
async function unitAt(level, lon, lat) {
  const [Point, containsOperator] = await $arcgis.import(["@arcgis/core/geometry/Point.js", "@arcgis/core/geometry/operators/containsOperator.js"]);
  const pt = new Point({ longitude: lon, latitude: lat });
  return (await unitsOf(level)).find((u) => u.geometry?.extent?.contains(pt) && containsOperator.execute(u.geometry, pt)) ?? null;
}
const unitAtCenter = (level) => unitAt(level, F.ctx.view.center.longitude, F.ctx.view.center.latitude);

// -------------------------------------------------------------------------
// Selección interactiva en la escena (una sola, compartida por todas las herramientas)
//   · Pulsar: clic sobre una zona para añadirla o quitarla (con resalte al pasar)
//   · Rectángulo, lazo y polígono: SketchViewModel del SDK; se añaden las
//     zonas que toca la forma, o la propia forma si el ámbito es «Área»
// -------------------------------------------------------------------------
const P = { on: false, tool: "click", bar: null, svm: null, layer: null, handles: [], hover: null, hoverKey: null, raf: 0 };
const TOOLS = [["click", "cursor", "Pulsar zonas"], ["rectangle", "rectangle", "Rectángulo"], ["lasso", "lasso", "Lazo"], ["polygon", "polygon", "Polígono"]];
const FILL = (a) => ({ type: "polygon-3d", symbolLayers: [{ type: "fill", material: { color: [60, 242, 196, a] }, outline: { color: [60, 242, 196, 1], size: 2 } }] });

async function startPick(tool) {
  const sc = F.state.scope;
  if (sc.level === "city") await setScope("district", []);
  const area = F.state.scope.level === "area";
  if (!tool) tool = P.on ? P.tool : area ? "rectangle" : "click";
  if (area && tool === "click") tool = "rectangle";
  P.tool = tool;
  if (!P.on) {
    P.on = true;
    document.body.classList.add("is-picking");
    window.dispatchEvent(new CustomEvent("amv:overlay", { detail: "pick" }));
    const view = F.ctx.view;
    P.handles.push(
      view.on("click", (e) => { if (P.tool === "click") { e.stopPropagation(); pickAt(e.mapPoint); } }),
      view.on("pointer-move", (e) => {
        if (P.tool !== "click") return;
        cancelAnimationFrame(P.raf);
        P.raf = requestAnimationFrame(() => hoverAt(view.toMap({ x: e.x, y: e.y })));
      }),
    );
    document.addEventListener("keydown", onKey);
  }
  renderBar();
  await armSketch();
  F.listeners.forEach((f) => f(F.state));
}
function stopPick() {
  if (!P.on) return;
  P.on = false;
  document.body.classList.remove("is-picking");
  P.handles.forEach((h) => h.remove()); P.handles = [];
  document.removeEventListener("keydown", onKey);
  P.svm?.cancel();
  clearHover();
  P.bar?.remove(); P.bar = null;
  F.listeners.forEach((f) => f(F.state));
}
const onKey = (e) => { if (e.key === "Escape") stopPick(); };

async function armSketch() {
  P.svm?.cancel();
  if (P.tool === "click") { F.ctx.view.container.style.cursor = ""; return; }
  clearHover();
  if (!P.svm) {
    const [SketchViewModel, GraphicsLayer] = await $arcgis.import(["@arcgis/core/widgets/Sketch/SketchViewModel.js", "@arcgis/core/layers/GraphicsLayer.js"]);
    P.layer = new GraphicsLayer({ listMode: "hide", title: "Selección", elevationInfo: { mode: "on-the-ground" } });
    F.ctx.map.add(P.layer);
    P.svm = new SketchViewModel({
      view: F.ctx.view, layer: P.layer, polygonSymbol: FILL(0.18), updateOnGraphicClick: false,
      defaultCreateOptions: { hasZ: false }, tooltipOptions: { enabled: false },
    });
    P.svm.on("create", async (e) => {
      if (e.state !== "complete") return;
      const g = await toWgs(e.graphic.geometry);
      P.layer.removeAll();
      await addShape(g);
      if (P.on) armSketch(); // seguir dibujando con la misma herramienta
    });
  }
  if (P.tool === "lasso") P.svm.create("polygon", { mode: "freehand" });
  else P.svm.create(P.tool);
}

async function addShape(g) {
  if (!g) return;
  const sc = F.state.scope;
  if (sc.level === "area") {
    const n = (sc.units.at(-1)?.n ?? 0) + 1;
    return setScope("area", [...sc.units, { key: `area-${Date.now()}`, n, name: `Área ${n}`, geometry: g }]);
  }
  const intersects = await $arcgis.import("@arcgis/core/geometry/operators/intersectsOperator.js");
  const hit = (await unitsOf(sc.level)).filter((u) => !sc.keys.has(u.key) && u.geometry?.extent?.intersects(g.extent) && intersects.execute(u.geometry, g));
  if (hit.length) return setScope(sc.level, [...sc.units, ...hit]);
}

async function pickAt(mp) {
  if (!mp) return;
  const u = await unitAt(F.state.scope.level, mp.longitude, mp.latitude);
  if (u) { await toggleUnit(u); hoverAt(mp, true); }
}
async function hoverAt(mp, force = false) {
  const level = F.state.scope.level;
  const u = mp && level !== "area" ? await unitAt(level, mp.longitude, mp.latitude) : null;
  F.ctx.view.container.style.cursor = u ? "pointer" : "";
  if (!force && (u?.key ?? null) === P.hoverKey) return;
  clearHover();
  P.hoverKey = u?.key ?? null;
  if (!u) { setBarHint(); return; }
  const Graphic = await $arcgis.import("@arcgis/core/Graphic.js");
  const on = F.state.scope.keys.has(u.key);
  P.hover = new Graphic({ geometry: u.geometry, symbol: { type: "polygon-3d", symbolLayers: [{ type: "fill", material: { color: on ? [255, 85, 119, 0.16] : [110, 155, 255, 0.22] }, outline: { color: on ? [255, 85, 119, 1] : [110, 155, 255, 1], size: 2.2 } }] } });
  F.ctx.view.graphics.add(P.hover);
  setBarHint(`${on ? "Quitar" : "Añadir"} ${u.name}${u.sub ? ` · ${u.sub}` : ""}`);
}
function clearHover() {
  if (P.hover) F.ctx.view.graphics.remove(P.hover);
  P.hover = null; P.hoverKey = null;
  if (F.ctx) F.ctx.view.container.style.cursor = "";
}

const HINT = {
  click: (one) => (one === "sección" ? "Pulsa secciones en la escena para añadirlas o quitarlas" : `Pulsa ${one}s en la escena para añadirlos o quitarlos`),
  rectangle: (one) => one === "área" ? "Arrastra para dibujar un rectángulo" : "Arrastra un rectángulo: se añaden las zonas que toque",
  lasso: (one) => one === "área" ? "Arrastra para rodear la zona a mano alzada" : "Rodea a mano alzada las zonas que quieras añadir",
  polygon: () => "Pulsa los vértices; doble clic para cerrar",
};
function setBarHint(txt) {
  const h = P.bar?.querySelector(".scpick__hint");
  if (h) h.textContent = txt ?? HINT[P.tool](UNIT_TXT[F.state.scope.level]?.[0] ?? "distrito");
}
function renderBar() {
  const host = document.getElementById("sceneContainer");
  if (!host) return;
  if (!P.bar) { P.bar = el("div", "scpick", null, { role: "toolbar", "aria-label": "Seleccionar ámbito en la escena" }); host.append(P.bar); }
  const sc = F.state.scope;
  const tools = el("div", "scpick__tools");
  for (const [id, ic, label] of TOOLS) {
    if (id === "click" && sc.level === "area") continue;
    const b = el("button", null, null, { type: "button", title: label, "aria-label": label, "aria-pressed": String(P.tool === id) });
    b.append(icon(ic));
    b.addEventListener("click", () => startPick(id));
    tools.append(b);
  }
  const info = el("div", "scpick__info");
  const n = sc.units.length;
  info.append(el("span", "scpick__hint"), el("span", "scpick__count", n ? `${n} ${UNIT_TXT[sc.level][n === 1 ? 0 : 1]} · ${nf.format(selection(F.data.rows).length)} actividades` : "Nada seleccionado aún"));
  const done = el("button", "scpick__done", null, { type: "button" });
  done.append(icon("check"), el("span", null, "Hecho"));
  done.addEventListener("click", stopPick);
  P.bar.replaceChildren(tools, info, done);
  setBarHint();
}

// -------------------------------------------------------------------------
// Aplicación al mapa (una sola vez para todas las herramientas)
// -------------------------------------------------------------------------
async function applyToMap({ focus = "results" } = {}) {
  const ctx = F.ctx;
  if (!ctx || !F.data) return;
  // Contorno de cada zona del ámbito (gráficos de la vista: no añade capas).
  // Sin esperas entre quitar y poner: así dos cambios seguidos no dejan contornos huérfanos.
  const seq = (F.seq = (F.seq ?? 0) + 1);
  // El encuadre pedido se conserva aunque otra herramienta vuelva a aplicar el
  // filtro «sin encuadre» justo después (p. ej. Buscar al recibir el aviso)
  if (focus !== "none") F.focus = focus;
  const Graphic = await $arcgis.import("@arcgis/core/Graphic.js");
  if (seq !== F.seq) return; // llegó un cambio más reciente
  focus = F.focus ?? "none";
  F.focus = null;
  ctx.view.graphics.removeMany(ctx.view.graphics.filter((x) => x.attributes?.amvScope).toArray());
  const sc = F.state.scope;
  F.outlines = sc.units.filter((u) => u.geometry).map((u) => new Graphic({ geometry: u.geometry, symbol: FILL(0.07), attributes: { amvScope: true } }));
  if (F.outlines.length) ctx.view.graphics.addMany(F.outlines);
  if (P.on) renderBar();
  // Filtro de la capa de actividades (lo respetan marcadores, calor, Red Viva…)
  if (isActive()) {
    const sel = selection(F.data.rows);
    setMapFilter(ctx, { source: "filters", oids: sel.map((r) => r.oid), label: summary().join(" · "), onClear: resetFilters });
    // Mientras se eligen zonas en la escena no se mueve la cámara
    if (P.on) { /* sin encuadre */ }
    else if (focus === "scope" && sc.extent) focusExtent(ctx, sc.extent);
    else if (focus === "results" && sel.length) focusResults(ctx, sel);
  } else {
    clearMapFilter("filters");
    // Al quitar el ámbito (restablecer), encuadre de toda la ciudad: extensión de las
    // actividades sin los extremos (percentiles 2–98), para que las lejanas no alejen la cámara
    if (focus === "scope" && !P.on) {
      const pts = F.data.rows.filter((r) => r.geometry);
      const q = (arr, p) => arr[Math.min(arr.length - 1, Math.max(0, Math.round(p * (arr.length - 1))))];
      const xs = pts.map((r) => r.geometry.x).sort((a, b) => a - b), ys = pts.map((r) => r.geometry.y).sort((a, b) => a - b);
      if (xs.length) {
        const Extent = await $arcgis.import("@arcgis/core/geometry/Extent.js");
        focusExtent(ctx, new Extent({ xmin: q(xs, 0.02), xmax: q(xs, 0.98), ymin: q(ys, 0.02), ymax: q(ys, 0.98), spatialReference: { wkid: 4326 } }));
      }
    }
  }
}
/** Vuelve a aplicar el filtro común (p. ej. cuando una herramienta quita su filtro propio). */
export const reapplyFilters = () => applyToMap({ focus: "none" });

/** Inicializa con el contexto del visor (idempotente). */
export async function initFilters(ctx, data) {
  F.ctx ??= ctx;
  F.data ??= data;
  if (!F.seasons.length) F.seasons = activeSeasons(data.rows);
}

// -------------------------------------------------------------------------
// Formulario común (plegable)
// -------------------------------------------------------------------------
const LEVELS = [["city", "Madrid"], ["district", "Distrito"], ["barrio", "Barrio"], ["cp", "C.P."], ["section", "Sección"], ["area", "Área"]];

/**
 * Formulario de filtros sincronizado. Mismo aspecto y valores en todas las herramientas.
 * @param {{ key: string, open?: boolean, omit?: string[], extraActions?: HTMLElement[] }} opts
 */
export function filterForm(ctx, data, { key, open = false, omit = [], extraActions = [] } = {}) {
  initFilters(ctx, data);
  const box = el("section", "ff");
  const head = el("div", "ff__head");
  const toggle = el("button", "ff__toggle", null, { type: "button", "aria-expanded": "false" });
  const badge = el("b", "ff__badge");
  toggle.append(icon("sliders-horizontal"), el("span", null, "Filtros"), badge, icon("chevron-down"));
  const resume = el("span", "ff__summary");
  const clear = el("button", "ff__clear", "Limpiar", { type: "button" });
  clear.addEventListener("click", resetFilters);
  head.append(toggle, resume, clear);
  const bodyWrap = el("div", "ff__body");
  const inner = el("div");
  bodyWrap.append(inner);
  box.append(head, bodyWrap);

  const storeKey = `amv:ff:${key}`;
  // Siempre plegado al abrir la herramienta (menos desplazamiento): se despliega a demanda
  let isOpen = open;
  try { localStorage.removeItem(storeKey); } catch { /* modo privado */ } // limpia el estado que se recordaba antes
  const setOpen = (on) => { isOpen = on; box.classList.toggle("is-open", on); toggle.setAttribute("aria-expanded", String(on)); };
  toggle.addEventListener("click", () => setOpen(!isOpen));
  setOpen(isOpen);

  const audOptions = [...new Set(data.rows.flatMap((r) => r.audience))].sort((a, b) => (a === "Sin especificar") - (b === "Sin especificar") || a.localeCompare(b, "es"));
  const seg = (options, current, onPick) => {
    const s = el("div", "seg");
    for (const [id, label] of options) {
      const b = el("button", null, label, { type: "button", "aria-pressed": String(id === current) });
      b.addEventListener("click", () => onPick(id));
      s.append(b);
    }
    return s;
  };
  const select = (opts, current, onPick, label) => {
    const s = el("select", "an-select", null, { "aria-label": label });
    for (const [v, t] of opts) s.append(new Option(t, v, false, v === current));
    s.addEventListener("change", () => onPick(s.value));
    return s;
  };

  // Lista buscable para añadir zonas (sin ventanas: se despliega bajo el campo)
  let refocus = false;
  function unitPicker(sc) {
    const wrap = el("div", "ffzone__add");
    const input = el("input", "an-select", null, { type: "search", placeholder: `Añadir ${UNIT_TXT[sc.level][0]}…`, "aria-label": `Añadir ${UNIT_TXT[sc.level][0]}`, autocomplete: "off" });
    const menu = el("ul", "ffzone__menu", null, { role: "listbox" });
    menu.hidden = true;
    let opts = [];
    const fold = (t) => String(t ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    async function fill() {
      const q = fold(input.value.trim());
      const all = await unitsOf(sc.level);
      opts = all.filter((u) => !sc.keys.has(u.key) && (!q || fold(`${u.name} ${u.sub ?? ""}`).includes(q)))
        .sort((a, b) => a.name.localeCompare(b.name, "es", { numeric: true })).slice(0, 60);
      menu.replaceChildren(...opts.map((u, i) => {
        const li = el("li", i === 0 ? "is-first" : null, null, { role: "option" });
        li.append(el("b", null, u.name));
        if (u.sub) li.append(el("span", null, u.sub));
        li.addEventListener("mousedown", (e) => { e.preventDefault(); add(u); });
        return li;
      }));
      if (!opts.length) menu.append(el("li", "is-empty", "Sin coincidencias"));
      menu.hidden = false;
    }
    const add = (u) => { refocus = true; toggleUnit(u); };
    input.addEventListener("focus", fill);
    input.addEventListener("input", fill);
    input.addEventListener("blur", () => { menu.hidden = true; });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && opts[0]) { e.preventDefault(); add(opts[0]); }
      if (e.key === "Escape") { input.blur(); }
    });
    wrap.append(input, menu);
    if (refocus) { refocus = false; requestAnimationFrame(() => input.focus()); }
    return wrap;
  }

  function render() {
    const s = F.state;
    // Cabecera plegada: resumen y nº de filtros
    const parts = summary(omit);
    badge.textContent = parts.length ? String(parts.length) : "";
    badge.hidden = !parts.length;
    const n = selection(data.rows, omit).length;
    resume.textContent = parts.length ? `${parts.join(" · ")} · ${nf.format(n)}` : `Sin filtros · ${nf.format(n)} actividades`;
    clear.hidden = !parts.length;

    const fields = [];
    let whereField = null, whenField = null;
    // Ámbito
    if (!omit.includes("scope")) {
      const sc = s.scope;
      const levelSeg = seg(LEVELS, sc.level, async (id) => {
        if (id === sc.level) return;
        if (id === "city") { stopPick(); return setScope("city", []); }
        if (id === "area") { await setScope("area", []); return startPick("rectangle"); }
        // Al cambiar de nivel se parte de la zona del centro de la vista
        const u = await unitAtCenter(id);
        await setScope(id, u ? [u] : []);
        if (P.on) startPick("click");
      });
      const scopeCtl = el("div", "ffzone");
      if (sc.level !== "city") {
        // Zonas elegidas (chips con ×)
        if (sc.units.length) {
          const tags = el("div", "ffzone__tags");
          for (const u of sc.units) {
            const t = el("span", "ffzone__tag", null, { title: u.sub ? `${u.name} · ${u.sub}` : u.name });
            const x = el("button", null, null, { type: "button", "aria-label": `Quitar ${u.name}` });
            x.append(icon("x"));
            x.addEventListener("click", () => toggleUnit(u));
            t.append(el("span", null, u.name), x);
            tags.append(t);
          }
          scopeCtl.append(tags);
        }
        // Añadir desde la lista (buscable)
        if (sc.level !== "area") scopeCtl.append(unitPicker(sc));
        const acts = el("div", "ffzone__acts");
        const pick = el("button", `lyr__action ffzone__pick${P.on ? " is-on" : ""}`, null, { type: "button", "aria-pressed": String(P.on) });
        pick.append(icon(sc.level === "area" ? "pencil" : "cursor-click"), el("span", null, P.on ? "Seleccionando en la escena…" : sc.level === "area" ? "Dibujar en la escena" : "Seleccionar en la escena"));
        pick.addEventListener("click", () => (P.on ? stopPick() : startPick()));
        acts.append(pick);
        if (sc.units.length) {
          const none = el("button", "lyr__action", null, { type: "button", title: "Quitar todas las zonas" });
          none.append(icon("erase"), el("span", null, "Vaciar"));
          none.addEventListener("click", () => setScope(sc.level, []));
          acts.append(none);
        }
        scopeCtl.append(acts);
      }
      whereField = formField("Dónde", [levelSeg, scopeCtl], { full: true });
    }
    // Cuándo
    if (!omit.includes("when")) {
      const custom = el("div", "srch__dates");
      const dFrom = el("input", "an-select", null, { type: "date", "aria-label": "Desde" });
      const dTo = el("input", "an-select", null, { type: "date", "aria-label": "Hasta" });
      if (s.from) dFrom.valueAsNumber = s.from;
      if (s.to) dTo.valueAsNumber = s.to;
      custom.append(dFrom, el("span", null, "→"), dTo);
      custom.hidden = s.when !== "custom";
      // Día concreto (también lo fija la Agenda al elegir un día)
      const dayBox = el("div", "srch__dates srch__day");
      const dDay = el("input", "an-select", null, { type: "date", "aria-label": "Día" });
      if (s.day != null) { const d = new Date(s.day); dDay.value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }
      dayBox.append(dDay);
      dayBox.hidden = s.when !== "day";
      dDay.addEventListener("change", () => { if (dDay.value) { const [y, m, d] = dDay.value.split("-").map(Number); setFilters({ when: "day", day: new Date(y, m - 1, d).getTime() }); } });
      // El selector de fecha se abre al pulsar en cualquier parte del campo
      for (const inp of [dFrom, dTo, dDay]) {
        inp.classList.add("ff__date");
        inp.addEventListener("click", () => { try { inp.showPicker?.(); } catch { /* navegador sin showPicker */ } });
      }
      dFrom.addEventListener("change", () => setFilters({ from: dFrom.valueAsNumber || null }));
      dTo.addEventListener("change", () => setFilters({ to: dTo.valueAsNumber || null }));
      // Tres grupos para encontrar antes la opción: rápidas, por fecha y temporadas
      const onWhen = (id) => setFilters(id === "day" ? { when: "day", day: s.day ?? startOfDay(Date.now()) } : { when: id });
      const sub = (t) => el("span", "ff__sub", t);
      const quick = chips([
        { id: "all", title: "Todo" }, { id: "now", title: "Ahora" }, { id: "today", title: "Hoy" }, { id: "tomorrow", title: "Mañana" },
        { id: "weekend", title: "Este finde" }, { id: "week", title: "7 días" }, { id: "month", title: "30 días" },
      ], s.when, onWhen);
      const byDate = chips([{ id: "day", title: "Un día concreto" }, { id: "custom", title: "Entre dos fechas" }], s.when, onWhen);
      const parts = [quick, sub("Por fecha"), byDate, dayBox, custom];
      if (F.seasons.length) parts.push(sub("Temporadas"), chips(F.seasons.map((x) => ({ id: `season:${x.id}`, title: x.title, count: x.n })), s.when, onWhen));
      whenField = formField("Cuándo", parts, { full: true });
    }
    // Orden: cuándo → dónde → qué → precio → horario
    if (whenField) fields.push(whenField);
    if (whereField) fields.push(whereField);
    fields.push(formField("Temática", select([["all", "Todas las temáticas"], ...THEMES.map((t) => [t.id, t.title])], s.theme, (v) => setFilters({ theme: v }), "Temática")));
    fields.push(formField("Público", select([["all", "Todo el público"], ...audOptions.map((a) => [a, a])], s.audience, (v) => setFilters({ audience: v }), "Público")));
    fields.push(formField("Precio", seg([["all", "Todas"], ["free", "Gratis"], ["paid", "De pago"]], s.acceso, (v) => setFilters({ acceso: v })), { full: true }));
    fields.push(formField("Horario", seg([["all", "Cualquiera"], ["Mañana", "Mañana"], ["Tarde", "Tarde"], ["Noche", "Noche"]], s.franja, (v) => setFilters({ franja: v })), { full: true }));

    const count = el("span", "sm-count");
    count.append(el("b", null, nf.format(n)), document.createTextNode(` actividad${n === 1 ? "" : "es"}${s.scope.units.length && !omit.includes("scope") ? ` en ${s.scope.name}` : " en todo Madrid"}`));
    const reset = el("button", "lyr__action", null, { type: "button" });
    reset.append(icon("reset"), el("span", null, "Restablecer"));
    reset.addEventListener("click", resetFilters);

    const panel = el("div", "an-filters an-filters--form");
    const grid = el("div", "an-filters__grid");
    grid.append(...fields);
    const bar = el("div", "an-filters__actions");
    bar.append(count, ...extraActions, reset);
    panel.append(grid, bar);
    inner.replaceChildren(panel);
  }
  render();
  const off = subscribe(() => { if (!box.isConnected && off) { off(); return; } render(); });
  box.refresh = render;
  return box;
}
