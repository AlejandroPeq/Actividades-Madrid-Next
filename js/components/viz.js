/* =========================================================================
   viz.js — Smart Mapping
   -------------------------------------------------------------------------
   Pestaña «Representaciones»: el render de la capa de actividades se amolda
   en directo a tres bloques fijos que se combinan:
   · Ámbito: todo Madrid, un distrito, un barrio o una sección censal
     (se encuadra y se resalta su contorno).
   · Criterios: cuándo (ahora, hoy, 7 días, 30 días, temporadas como Navidad),
     acceso, temática y público.
   · Representación: marcadores, columnas 3D (SDK), mapa de calor o zonas 3D
     (por distrito, barrio o sección, dentro del ámbito), y «color por»
     urgencia, cuándo empieza, temática o precio.
   Todo se dibuja sobre la capa original (filtro de su vista + renderer); las
   zonas 3D son la única capa auxiliar (polígonos agregados, oculta en la lista).
   Pestaña «Red Viva»: volume.js.
   ========================================================================= */
import { el, nf, tabs, chips, formField, formPanel } from "./dom.js";
import { getAnalysisData, themeById } from "./analysis.js";
import { setBeaconStyle, resetBeaconStyle } from "./beacons.js";
import { focusExtent } from "./focus.js";
import { openActivityCard } from "./symbology.js";
import { getFilters, subscribe, selection as sharedSelection, filterForm, resetFilters, sectionOfRows, getSections, initFilters } from "./filters.js";

const DAY = 864e5;
const now = () => Date.now();

const V = {
  ctx: null, data: null, lv: null, listeners: new Set(),
  render: "markers", colorBy: "urgency", zoneLevel: "barrio",
  zones: null, anim: 0, heatOpacity: null, xray: null, secOf: null,
};
const emit = () => V.listeners.forEach((f) => f());

async function ensure(ctx) {
  if (V.data) return;
  V.ctx = ctx;
  V.data = await getAnalysisData(ctx);
  V.lv = await ctx.view.whenLayerView(ctx.activitiesLayer);
  await initFilters(ctx, V.data);
  // Filtros comunes: al cambiar en cualquier herramienta, se redibuja la representación
  subscribe(() => apply());
}

const scopeOf = () => getFilters().scope;
const selection = () => sharedSelection(V.data.rows).filter((r) => r.geometry);

// -------------------------------------------------------------------------
// Color por…
// -------------------------------------------------------------------------
const START_STOPS = [[0, "#3CF2C4", "En curso"], [2, "#FFFFFF", "Empieza en ≤ 2 días"], [7, "#6E9BFF", "3–7 días"], [30, "#3F63E0", "8–30 días"], [Infinity, "#8C9BB0", "Más adelante"]];
const COLOR_BY = {
  urgency: { title: "Urgencia", legend: [["#FF5577", "Termina en ≤ 3 días"], ["#FFC857", "≤ 10 días"], ["#3CF2C4", "≤ 45 días"], ["#6E9BFF", "Más de 45 días"]], fn: null },
  start: {
    title: "Cuándo empieza", legend: START_STOPS.map(([, c, l]) => [c, l]),
    fn: (r) => { if (r.estado === "En curso") return START_STOPS[0][1]; const d = r.start ? (r.start - now()) / DAY : Infinity; return (START_STOPS.find(([lim], i) => i > 0 && d <= lim) ?? START_STOPS[4])[1]; },
  },
  theme: { title: "Temática", legend: null, fn: (r) => themeById(r.theme).color },
  price: { title: "Precio", legend: [["#3CF2C4", "Gratis"], ["#FFC857", "De pago"]], fn: (r) => (r.free ? "#3CF2C4" : "#FFC857") },
};
/** Color dominante de un punto con varias actividades. */
const dominant = (fn) => (list) => { const c = new Map(); for (const r of list) { const k = fn(r); c.set(k, (c.get(k) ?? 0) + 1); } return [...c.entries()].sort((a, b) => b[1] - a[1])[0][0]; };

// -------------------------------------------------------------------------
// Render
// -------------------------------------------------------------------------
function heatRenderer() {
  const t = now();
  const w = {};
  for (const r of V.data.rows) {
    const p = r.estado === "En curso" ? 1 : r.start && r.start > t && r.start - t < 7 * DAY ? 0.65 : null;
    if (p) w[r.oid] = p;
  }
  const oidField = V.ctx.activitiesLayer.objectIdField;
  return {
    type: "heatmap", radius: !scopeOf().units.length ? 42 : 60, maxDensity: !scopeOf().units.length ? 0.008 : 0.02, minDensity: 0,
    valueExpression: `var w = Dictionary(${JSON.stringify(JSON.stringify(w))}); var k = Text($feature.${oidField}); return IIf(HasKey(w, k), w[k], 0.3);`,
    valueExpressionTitle: "Peso (en curso / esta semana / resto)",
    colorStops: [
      { ratio: 0, color: "rgba(60, 242, 196, 0)" }, { ratio: 0.15, color: "rgba(60, 242, 196, 0.35)" },
      { ratio: 0.45, color: "rgba(60, 242, 196, 0.75)" }, { ratio: 0.7, color: "rgba(110, 155, 255, 0.9)" },
      { ratio: 1, color: "rgba(255, 255, 255, 1)" },
    ],
  };
}

/** Zonas 3D dentro del ámbito, al nivel elegido (distrito, barrio o sección). */
async function zonesLayer(sel) {
  const [FeatureLayer, Graphic] = await $arcgis.import(["@arcgis/core/layers/FeatureLayer.js", "@arcgis/core/Graphic.js"]);
  const lvl = V.zoneLevel;
  let polys;
  if (lvl === "district") polys = V.data.districts.map((d) => ({ key: d.name, name: d.name, geometry: d.geometry }));
  else if (lvl === "barrio") polys = (V.data.hoods ?? []).map((h) => ({ key: h.name, name: h.name, geometry: h.geometry, district: V.data.rows.find((r) => r.barrio === h.name)?.district }));
  else { V.secOf = await sectionOfRows(); polys = (await getSections()).map((s) => ({ key: s.code, name: `Sección ${s.code}`, geometry: s.geometry, district: s.district, barrio: s.barrio })); }
  // Sólo las unidades del ámbito
  const sc = scopeOf();
  const K = sc.keys;
  if (sc.units.length) {
    if (sc.level === "district") polys = polys.filter((p) => (lvl === "district" ? K.has(p.name) : K.has(p.district) || (lvl === "barrio" && sel.some((r) => r.barrio === p.name))));
    if (sc.level === "barrio") polys = polys.filter((p) => (lvl === "barrio" ? K.has(p.name) : K.has(p.barrio)));
    if (sc.level === "section") polys = polys.filter((p) => K.has(p.key));
    if (sc.level === "area") {
      const intersects = await $arcgis.import("@arcgis/core/geometry/operators/intersectsOperator.js");
      polys = polys.filter((p) => sc.units.some((u) => u.geometry.extent.intersects(p.geometry.extent) && intersects.execute(p.geometry, u.geometry)));
    }
  }
  const keyOf = (r) => (lvl === "district" ? r.district : lvl === "barrio" ? r.barrio : V.secOf.get(r.oid));
  const counts = new Map();
  for (const r of sel) { const k = keyOf(r); if (k) counts.set(k, (counts.get(k) ?? 0) + 1); }
  const max = Math.max(1, ...counts.values());
  const top = { district: 2200, barrio: 1300, section: 600 }[lvl] * (!sc.units.length ? 1 : 0.6);
  const graphics = polys.map((p, i) => new Graphic({ geometry: p.geometry, attributes: { OID: i + 1, nombre: p.name, n: counts.get(p.key) ?? 0 } }));
  if (V.zones) V.ctx.map.remove(V.zones);
  V.zones = new FeatureLayer({
    title: "Zonas 3D", source: graphics, objectIdField: "OID", geometryType: "polygon", spatialReference: { wkid: 4326 },
    fields: [{ name: "OID", type: "oid" }, { name: "nombre", type: "string" }, { name: "n", type: "integer" }],
    listMode: "hide", popupEnabled: false, elevationInfo: { mode: "on-the-ground" },
    renderer: {
      type: "simple",
      symbol: { type: "polygon-3d", symbolLayers: [{ type: "extrude", material: { color: [60, 242, 196, 0.8] }, edges: { type: "solid", color: [255, 255, 255, 0.35], size: 0.6 } }] },
      visualVariables: [
        { type: "size", field: "n", stops: [{ value: 0, size: 0 }, { value: max, size: top }] },
        { type: "color", field: "n", stops: [{ value: 0, color: [20, 40, 60, 0.25] }, { value: max * 0.25, color: [60, 242, 196, 0.75] }, { value: max * 0.6, color: [110, 155, 255, 0.85] }, { value: max, color: [255, 255, 255, 0.95] }] },
        { type: "opacity", field: "n", stops: [{ value: 0, opacity: 0.15 }, { value: max * 0.1, opacity: 0.85 }] },
      ],
    },
    labelingInfo: [{
      labelExpressionInfo: { expression: `IIf($feature.n >= ${Math.max(1, Math.round(max * 0.15))}, $feature.nombre + '  ' + Text($feature.n), '')` },
      symbol: { type: "label-3d", symbolLayers: [{ type: "text", material: { color: "white" }, halo: { color: [5, 8, 14, 0.9], size: 1.2 }, size: 9 }] },
    }],
  });
  V.ctx.map.add(V.zones);
  growZones(V.zones, top);
  V.zoneRank = polys.map((p) => ({ name: p.name, n: counts.get(p.key) ?? 0, geometry: p.geometry })).filter((z) => z.n).sort((a, b) => b.n - a.n);
}

/** Extrusión que crece desde el suelo. */
function growZones(layer, maxSize) {
  clearTimeout(V.anim);
  const t0 = performance.now();
  const base = layer.renderer.clone();
  const step = () => {
    if (V.zones !== layer) return;
    const k = Math.min(1, (performance.now() - t0) / 1200);
    const e = 1 - Math.pow(1 - k, 3);
    const r = base.clone();
    const vv = r.visualVariables.find((v) => v.type === "size");
    vv.stops = [{ value: 0, size: 0 }, { value: vv.stops[1].value, size: Math.max(1, maxSize * e) }];
    layer.renderer = r;
    if (k < 1) V.anim = setTimeout(step, 70);
  };
  step();
}

function clearRender() {
  clearInterval(V.pulse);
  clearTimeout(V.anim);
  if (V.heatOpacity != null) { V.ctx.activitiesLayer.opacity = V.heatOpacity; V.heatOpacity = null; }
  V.xray?.forEach(([l, o]) => { l.opacity = o; });
  V.xray = null;
  if (V.zones) { V.ctx.map.remove(V.zones); V.zones = null; }
  V.zoneRank = null;
}

/** Aplica la representación sobre la selección común (ámbito + criterios). */
async function apply() {
  await ensure(V.ctx);
  if (V.zoneLevel === "section" || scopeOf().level === "section") V.secOf = await sectionOfRows();
  clearRender();
  const sel = selection();
  V.sel = sel;
  const cb = COLOR_BY[V.colorBy];
  if (V.render === "markers" || V.render === "columns") {
    const columns = V.render === "columns";
    if (cb.fn) setBeaconStyle({ color: cb.fn, groupColor: dominant(cb.fn), columns, heat: null, visible: true });
    else { resetBeaconStyle(); if (columns) setBeaconStyle({ columns: true }); } // urgencia: color por defecto
  }
  if (V.render === "heat") {
    setBeaconStyle({ heat: heatRenderer(), columns: false });
    V.heatOpacity = V.ctx.activitiesLayer.opacity;
    // Edificios semitransparentes: el calor se dibuja sobre el suelo
    V.xray = V.ctx.map.allLayers.filter((l) => ["scene", "building-scene", "integrated-mesh"].includes(l.type) && l.visible).toArray().map((l) => [l, l.opacity]);
    V.xray.forEach(([l]) => { l.opacity = 0.3; });
  }
  if (V.render === "zones") { setBeaconStyle({ visible: false, columns: false, heat: null }); await zonesLayer(sel); }
  emit();
}

/** Compatibilidad: representación inicial desde la configuración. */
export async function setVizMode(ctx, id) {
  V.ctx = ctx;
  await ensure(ctx);
  if (["markers", "columns", "heat", "zones"].includes(id)) V.render = id;
  await apply();
}

/** Representación por defecto (marcadores por urgencia) y sin filtros. */
async function resetAll() {
  V.render = "markers"; V.colorBy = "urgency";
  clearRender();
  resetBeaconStyle();
  await resetFilters();
}

// -------------------------------------------------------------------------
// Panel
// -------------------------------------------------------------------------
const RENDERS = [
  { id: "markers", title: "Marcadores", sub: "Lugares con su nº de actividades", pv: "markers" },
  { id: "columns", title: "Columnas 3D", sub: "Altura = nº de actividades", pv: "zones" },
  { id: "heat", title: "Mapa de calor", sub: "Dónde se concentra la actividad", pv: "heat" },
  { id: "zones", title: "Zonas 3D", sub: "Distritos, barrios o secciones", pv: "blocks" },
];
const ZONE_LEVELS = { city: ["district", "barrio", "section"], district: ["barrio", "section"], barrio: ["section"], section: ["section"], area: ["district", "barrio", "section"] };
const ZONE_TXT = { district: "Distritos", barrio: "Barrios", section: "Secciones" };

export async function mount(root, ctx) {
  V.ctx = ctx;
  await ensure(ctx);
  // Pestañas: Representaciones y Red Viva
  let liveApi = null;
  const t = tabs(
    [{ id: "modes", title: "Representaciones", icon: "heat-chart" }, { id: "live", title: "Red Viva", icon: "graph-moving-average" }],
    (id) => {
      if (id === "live" && !liveApi) {
        liveApi = {};
        t.panes.live.append(el("div", "panel__loading", "Cargando Red Viva…"));
        import("./volume.js").then(async (m) => { t.panes.live.replaceChildren(); liveApi = (await m.mount(t.panes.live, ctx)) ?? {}; })
          .catch((err) => { console.error("[red viva]", err); t.panes.live.replaceChildren(el("p", "panel__error", "No se pudo cargar la Red Viva.")); });
      } else if (id === "live") liveApi.onShow?.();
    },
  );
  root.append(t.root);
  const pane = t.panes.modes;
  const body = el("div", "sm");
  pane.append(body);
  t.select("modes");

  // Filtros comunes (los mismos y sincronizados en Buscar, Indicadores y Agenda)
  const resetBtn = el("button", "lyr__action", null, { type: "button", title: "Representación por defecto y sin filtros" });
  resetBtn.append(el("span", null, "Todo por defecto"));
  resetBtn.addEventListener("click", resetAll);
  // Comunes a Representaciones y Red Viva: van encima de las pestañas
  const form = filterForm(ctx, V.data, { key: "smart" });
  root.insertBefore(form, t.root);

  function render() {
    // ------------------------------------------------ Representación
    const grid = el("div", "viz__grid");
    for (const m of RENDERS) {
      const b = el("button", `viz__tile${V.render === m.id ? " is-active" : ""}`, null, { type: "button", "aria-pressed": String(V.render === m.id) });
      const pv = el("span", `viz__pv viz__pv--${m.pv}`, null, { "aria-hidden": "true" });
      pv.innerHTML = "<i></i><i></i><i></i><i></i><i></i><i></i>";
      b.append(pv, el("strong", null, m.title), el("small", null, m.sub));
      b.addEventListener("click", () => { V.render = m.id; const lv = scopeOf().level; if (m.id === "zones" && !ZONE_LEVELS[lv].includes(V.zoneLevel)) V.zoneLevel = ZONE_LEVELS[lv][0]; apply(); });
      grid.append(b);
    }
    let sub = null;
    if (V.render === "markers" || V.render === "columns") {
      sub = formField("Color por", chips(Object.entries(COLOR_BY).map(([id, c]) => ({ id, title: c.title })), V.colorBy, (id) => { V.colorBy = id; apply(); }), { full: true });
    } else if (V.render === "zones") {
      if (!ZONE_LEVELS[scopeOf().level].includes(V.zoneLevel)) V.zoneLevel = ZONE_LEVELS[scopeOf().level][0];
      sub = formField("Zonas por", chips(ZONE_LEVELS[scopeOf().level].map((id) => ({ id, title: ZONE_TXT[id] })), V.zoneLevel, (id) => { V.zoneLevel = id; apply(); }), { full: true });
    }

    // ------------------------------------------------ Leyenda y ranking
    const legend = el("div", "viz__legend");
    const lg = (color, label, n) => { const r = el("div", "viz__lg"); const sw = el("i"); sw.style.background = color; r.append(sw, el("span", null, label)); if (n != null) r.append(el("b", null, nf.format(n))); legend.append(r); };
    const selRows = V.sel ?? [];
    if (V.render === "heat") lg("linear-gradient(90deg, rgba(60,242,196,.2), #3CF2C4, #6E9BFF, #fff)", "Menos → más actividad");
    else if (V.render === "zones") lg("linear-gradient(90deg, rgba(20,40,60,.4), #3CF2C4, #6E9BFF, #fff)", `Altura y color = nº de actividades por ${ZONE_TXT[V.zoneLevel].toLowerCase().replace(/s$/, "")}`);
    else {
      if (V.render === "columns") lg("linear-gradient(0deg, rgba(60,242,196,.3), #3CF2C4)", "Altura = nº de actividades en el lugar");
      const cb = COLOR_BY[V.colorBy];
      if (cb.legend) for (const [c, l] of cb.legend) lg(c, l, cb.fn ? selRows.filter((r) => cb.fn(r) === c).length : null);
      else {
        const counts = new Map();
        for (const r of selRows) counts.set(r.theme, (counts.get(r.theme) ?? 0) + 1);
        for (const [id, n] of [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)) lg(themeById(id).color, themeById(id).title, n);
      }
    }
    const rank = el("ol", "rank");
    if (V.render === "zones" && V.zoneRank) {
      for (const z of V.zoneRank.slice(0, 8)) {
        const li = el("li", null, null, { tabindex: "0", role: "button" });
        li.append(el("span", null, z.name), el("b", null, nf.format(z.n)));
        li.addEventListener("click", () => focusExtent(ctx, z.geometry.extent));
        rank.append(li);
      }
    } else {
      const byVenue = new Map();
      for (const r of selRows) { const k = r.venue; if (!byVenue.has(k)) byVenue.set(k, []); byVenue.get(k).push(r); }
      for (const [venue, list] of [...byVenue.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 8)) {
        const li = el("li", null, null, { tabindex: "0", role: "button" });
        li.append(el("span", null, venue), el("b", null, nf.format(list.length)));
        li.addEventListener("click", () => openActivityCard(ctx, list[0].oid, { fly: true }));
        rank.append(li);
      }
    }

    body.replaceChildren(
      el("div", "section-title", "Representación"), grid,
      ...(sub ? [formPanel([sub])] : []),
      el("div", "section-title", "Leyenda"), legend,
      el("div", "section-title", V.render === "zones" ? "Zonas con más actividades" : "Lugares con más actividades"), rank,
      resetBtn,
    );
  }

  V.listeners.add(render);
  render();
  return {
    onShow() { render(); liveApi?.onShow?.(); },
    /** Abre una pestaña (p. ej. «live» desde la guía). */
    selectTab: (id) => t.select(id),
  };
}
