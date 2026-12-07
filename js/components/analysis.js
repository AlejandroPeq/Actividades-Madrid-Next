/* =========================================================================
   analysis.js — Panel de análisis de actividades
   -------------------------------------------------------------------------
   Datos
   · Descarga las actividades y los distritos oficiales (conf.analysis).
   · Si el campo distrito viene vacío, lo calcula por posición (punto en
     polígono). Deriva: acceso, público, franja horaria, duración,
     semana/mes de inicio y de fin, estado.
   · Construye una capa en memoria que alimenta los <arcgis-chart>.
   Visualizaciones
   · KPIs, heat chart (calendario de dtstart), series temporales por
     distrito (inicio y finalización), ranking de distritos (ArcGIS Charts)
     + donuts, barras y ranking de espacios propios.
   · Filtros comunes que pueden reflejarse en el mapa 3D. Exportación CSV.
   ========================================================================= */
import { el, icon, nf, norm, skeleton, toast } from "./dom.js";

const DAY = 864e5;
const PALETTE = ["#0FB894", "#3F63E0", "#FFC857", "#FF6B8B", "#B98CFF", "#4FD1FF", "#9BE564", "#FF9F5A", "#F7A8FF", "#7CF8D8", "#A9C4FF", "#FFE08A"];
const AUD_LABEL = { poblaciongeneral: "Población general", jovenes: "Jóvenes", ninos: "Niños", familias: "Familias", mayores: "Mayores", mujeres: "Mujeres" };

// =========================================================================
// Datos (cacheados: los comparte la paleta de comandos para "Ir a distrito")
// =========================================================================
let dataPromise = null;

/** Datos preparados (filas con distrito, capa en memoria, distritos). */
export const getAnalysisData = (ctx) => loadData(ctx);

export async function getDistricts(ctx) {
  const d = await loadData(ctx);
  return d.districts;
}

function loadData(ctx) {
  if (!dataPromise) dataPromise = buildData(ctx).catch((e) => { dataPromise = null; throw e; });
  return dataPromise;
}

async function queryAll(layer, params) {
  const out = [];
  const page = layer.capabilities?.query?.maxRecordCount ?? 2000;
  for (let start = 0; ; start += page) {
    const r = await layer.queryFeatures({ ...params, start, num: page });
    out.push(...r.features);
    if (!r.exceededTransferLimit || !r.features.length) break;
  }
  return out;
}

/**
 * Temáticas derivadas del título (la capa no trae categoría).
 * El orden importa: gana la primera coincidencia.
 */
export const THEMES = [
  { id: "musica", title: "Música", color: "#3CF2C4", icon: "headset", kw: ["concierto", "musica", "musical", "coro", "orquesta", "jazz", "piano", "banda", "flamenco", "opera", "recital", "zarzuela", "guitarra", "dj"] },
  { id: "escena", title: "Artes escénicas", color: "#FF6B8B", icon: "users", kw: ["teatro", "danza", "ballet", "circo", "titere", "marioneta", "magia", "monologo", "espectaculo", "clown", "improvisacion"] },
  { id: "expo", title: "Exposiciones", color: "#6E9BFF", icon: "image", kw: ["exposicion", "muestra", "galeria", "fotografia", "pintura", "escultura", "instalacion", "coleccion"] },
  { id: "cine", title: "Cine", color: "#B98CFF", icon: "video", kw: ["cine", "pelicula", "proyeccion", "cortometraje", "documental", "filmoteca", "cineteca", "film"] },
  { id: "taller", title: "Talleres", color: "#FFC857", icon: "wrench", kw: ["taller", "curso", "clase", "aprende", "formacion", "iniciacion", "workshop", "laboratorio"] },
  { id: "letras", title: "Literatura", color: "#F7A8FF", icon: "book", kw: ["libro", "lectura", "poesia", "poetic", "literari", "biblioteca", "tertulia", "escritura", "cuento", "novela", "autor"] },
  { id: "peques", title: "Infantil y familia", color: "#9BE564", icon: "smile", kw: ["infantil", "ninos", "familia", "bebe", "peque", "bebeteca", "juego"] },
  { id: "visitas", title: "Visitas y paseos", color: "#4FD1FF", icon: "walking", kw: ["visita", "ruta", "paseo", "recorrido", "itinerario", "guiada", "descubre"] },
  { id: "ciencia", title: "Ciencia y tecnología", color: "#7CF8D8", icon: "lightbulb", kw: ["ciencia", "tecnolog", "astronom", "robot", "cientif", "digital", "programacion"] },
  { id: "deporte", title: "Deporte y bienestar", color: "#FF9F5A", icon: "heart", kw: ["deporte", "yoga", "baile", "gimnasia", "salud", "bienestar", "pilates", "ajedrez", "marcha", "bici"] },
  { id: "charla", title: "Charlas y encuentros", color: "#A9C4FF", icon: "speech-bubbles", kw: ["conferencia", "charla", "coloquio", "mesa redonda", "debate", "jornada", "encuentro", "presentacion", "dialogo"] },
  { id: "fiesta", title: "Fiestas y tradiciones", color: "#FFE08A", icon: "star", kw: ["navidad", "fiesta", "festival", "belen", "mercado", "carnaval", "tradicion", "cabalgata", "reyes"] },
];
const OTHER_THEME = { id: "otros", title: "Otras actividades", color: "#8C9BB0" };
export const themeById = (id) => THEMES.find((t) => t.id === id) ?? OTHER_THEME;
function classify(title, venue, audience) {
  const h = norm(`${title} ${venue}`);
  for (const t of THEMES) if (t.kw.some((k) => h.includes(k))) return t.id;
  if (audience.some((a) => /Niños|Familias/.test(a))) return "peques";
  if (/museo|sala de exposiciones|centro de arte/.test(h)) return "expo";
  return OTHER_THEME.id;
}

/** Primer número del texto de precio ("4 euros por persona" → 4). */
function parsePrice(txt, free) {
  if (free) return 0;
  const m = /(\d+(?:[.,]\d+)?)/.exec((txt ?? "").toString());
  return m ? Number(m[1].replace(",", ".")) : null;
}

const pad = (n) => String(n).padStart(2, "0");
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
function mondayOf(ts) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
}
const weekKey = (ts) => (ts ? dayKey(mondayOf(ts)) : null);
const monthKey = (ts) => { if (!ts) return null; const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };

async function buildData(ctx) {
  await ctx.ready;
  const A = ctx.conf.analysis ?? {};
  const F = A.fields ?? {};
  const src = ctx.activitiesLayer;
  if (!src) throw new Error("No se encontró la capa de actividades");
  const [FeatureLayer, Graphic, containsOperator] = await $arcgis.import([
    "@arcgis/core/layers/FeatureLayer.js",
    "@arcgis/core/Graphic.js",
    "@arcgis/core/geometry/operators/containsOperator.js",
  ]);
  await src.load();
  const oidField = src.objectIdField;
  const wanted = [oidField, ...Object.values(F)].filter((f, i, a) => f && a.indexOf(f) === i && src.fields.some((x) => x.name === f));

  // Distritos y barrios: se leen del grupo «Límites administrativos» de la propia escena
  // (por título). Sólo si la escena no los trae se consulta la URL de la configuración.
  const group = ctx.map?.layers.find((l) => l.type === "group" && norm(l.title ?? "").includes("limites administrativos"));
  const boundary = async (cfg, kw) => {
    let layer = group?.layers.find((l) => l.type === "feature" && norm(l.title ?? "").includes(kw)) ?? null;
    if (!layer && cfg?.url) layer = new FeatureLayer({ url: cfg.url });
    if (!layer) return null;
    await layer.load();
    const has = (n) => n && layer.fields.some((f) => f.name === n);
    const nameField = has(cfg?.nameField) ? cfg.nameField : layer.fields.find((f) => /^(NOMBRE|NOMDIS|NOMBAR)$/i.test(f.name))?.name;
    return nameField ? { layer, nameField } : null;
  };
  const [dSrc, hSrc] = await Promise.all([boundary(A.districts, "distrito").catch(() => null), boundary(A.neighborhoods, "barrio").catch(() => null)]);
  const [dFeats, aFeats, hFeats] = await Promise.all([
    dSrc ? queryAll(dSrc.layer, { where: "1=1", outFields: [dSrc.nameField], returnGeometry: true, outSpatialReference: { wkid: 4326 } }) : [],
    queryAll(src, { where: "1=1", outFields: wanted, returnGeometry: true, outSpatialReference: { wkid: 4326 } }),
    hSrc ? queryAll(hSrc.layer, { where: "1=1", outFields: [hSrc.nameField], returnGeometry: true, outSpatialReference: { wkid: 4326 }, maxAllowableOffset: 0.00002 }).catch(() => []) : [],
  ]);
  // Barrios con su caja envolvente (descarte rápido antes del punto en polígono)
  const hoods = hFeats.map((f) => ({ name: f.attributes[hSrc.nameField], geometry: f.geometry, e: f.geometry.extent }));
  const inBox = (e, g) => g.x >= e.xmin && g.x <= e.xmax && g.y >= e.ymin && g.y <= e.ymax;

  const districts = dFeats
    .map((f) => ({ name: f.attributes[dSrc.nameField], geometry: f.geometry }))
    .sort((a, b) => a.name.localeCompare(b.name, "es"));

  const now = Date.now();
  const rows = aFeats.map((f) => {
    const a = f.attributes;
    const g = f.geometry && Number.isFinite(f.geometry.x) && (f.geometry.x !== 0 || f.geometry.y !== 0) ? f.geometry : null;
    let district = (F.district && a[F.district]) || null;
    if (!district) district = !g ? "Sin ubicación" : (districts.find((d) => inBox(d.geometry.extent, g) && containsOperator.execute(d.geometry, g))?.name ?? "Fuera del municipio");
    const barrio = g ? (hoods.find((b) => inBox(b.e, g) && containsOperator.execute(b.geometry, g))?.name ?? null) : null;

    const start = a[F.start] ?? null;
    const end = a[F.end] ?? null;
    const audRaw = (a[F.audience] ?? "").toString().split(/[,;]/).map((s) => s.trim()).filter(Boolean);
    const audience = audRaw.length ? audRaw.map((s) => AUD_LABEL[norm(s).replace(/\s/g, "")] ?? s) : ["Sin especificar"];
    const time = (a[F.time] ?? "").toString().trim();
    const h = /^(\d{1,2})[:.]/.exec(time) ? Number(/^(\d{1,2})/.exec(time)[1]) : null;
    const franja = h == null ? "Sin hora" : h < 14 ? "Mañana" : h < 20 ? "Tarde" : "Noche";
    const days = start && end ? (end - start) / DAY : null;
    const duracion = days == null ? "Sin fecha de fin" : days <= 1 ? "Un día" : days <= 7 ? "Hasta una semana" : days <= 31 ? "Hasta un mes" : "Más de un mes";
    const estado = start && start > now ? "Próxima" : end && end < now ? "Finalizada" : "En curso";

    return {
      oid: a[oidField], title: a[F.title] ?? "", link: a[F.link] ?? "", venue: (a[F.venue] ?? "").toString().trim() || "Sin espacio indicado",
      free: Number(a[F.free]) === 1, acceso: Number(a[F.free]) === 1 ? "Gratuita" : "De pago",
      price: (a[F.price] ?? "").toString().trim(), priceNum: parsePrice(a[F.price], Number(a[F.free]) === 1), time, barrio,
      theme: classify(a[F.title] ?? "", a[F.venue] ?? "", audience),
      audience, audTxt: `|${audience.join("|")}|`, franja, duracion, estado, district, start, end, geometry: g,
      semIni: weekKey(start), mesIni: monthKey(start), semFin: weekKey(end), mesFin: monthKey(end),
    };
  });

  // Capa en memoria para ArcGIS Charts (sólo filas con ubicación)
  const fields = [
    { name: "OID", type: "oid" }, { name: "src_oid", type: "integer" }, { name: "title", type: "string" },
    { name: "distrito", type: "string", alias: "Distrito" }, { name: "acceso", type: "string", alias: "Acceso" },
    { name: "audiencias", type: "string", alias: "Público" }, { name: "franja", type: "string", alias: "Franja horaria" },
    { name: "duracion", type: "string", alias: "Duración" }, { name: "estado", type: "string", alias: "Estado" },
    { name: "inicio", type: "date", alias: "Inicio" }, { name: "fin", type: "date", alias: "Fin" },
    { name: "sem_ini", type: "string", alias: "Semana de inicio" }, { name: "mes_ini", type: "string", alias: "Mes de inicio" },
    { name: "sem_fin", type: "string", alias: "Semana de finalización" }, { name: "mes_fin", type: "string", alias: "Mes de finalización" },
  ];
  const graphics = rows.filter((r) => r.geometry).map((r, i) => new Graphic({
    geometry: r.geometry,
    attributes: {
      OID: i + 1, src_oid: r.oid, title: r.title, distrito: r.district, acceso: r.acceso, audiencias: r.audTxt,
      franja: r.franja, duracion: r.duracion, estado: r.estado, inicio: r.start, fin: r.end,
      sem_ini: r.semIni, mes_ini: r.mesIni, sem_fin: r.semFin, mes_fin: r.mesFin,
    },
  }));
  const layer = new FeatureLayer({ source: graphics, fields, objectIdField: "OID", geometryType: "point", spatialReference: { wkid: 4326 }, title: "Análisis de actividades" });
  await layer.load();

  const byOid = new Map(rows.map((r) => [r.oid, r]));
  return { rows, byOid, layer, districts, hoods: hoods.map((h) => ({ name: h.name, geometry: h.geometry })), computedDistrict: !rows.some((r) => F.district && r.district && r.district !== "Sin ubicación"), sourceName: A.districts?.source };
}

// =========================================================================
// ArcGIS Charts: creación y tema oscuro
// =========================================================================
let createModelFn = null;
async function createModel(props) {
  if (!createModelFn) ({ createModel: createModelFn } = await $arcgis.import("@arcgis/charts-components/model/shared/setup-utils.js"));
  return createModelFn(props);
}

const rgba = (hex, a = 255) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16), a];

/** Recolorea la configuración del gráfico al tema del visor. */
function themeConfig(cfg, { colors = PALETTE, fillAlpha = 220 } = {}) {
  const TXT = [13, 27, 42, 200];   // panel blanco
  const LINE = [13, 27, 42, 40];
  const walk = (o, key) => {
    if (Array.isArray(o)) return o.forEach((v) => walk(v, key));
    if (!o || typeof o !== "object") return;
    if (o.type === "esriTS") { o.color = TXT; if (o.font) { o.font.family = "Inter, 'Segoe UI', system-ui, sans-serif"; } }
    if (o.type === "esriSLS" && key !== "lineSymbol") o.color = LINE;
    for (const [k, v] of Object.entries(o)) walk(v, k);
  };
  walk(cfg);
  cfg.background = [0, 0, 0, 0];
  cfg.colorMatch = false;
  if (cfg.title) cfg.title.visible = false;
  if (cfg.subtitle) cfg.subtitle.visible = false;
  for (const ax of cfg.axes ?? []) if (ax.lineSymbol) ax.lineSymbol.color = LINE;
  (cfg.series ?? []).forEach((s, i) => {
    const c = colors[i % colors.length];
    if (s.fillSymbol) { s.fillSymbol.color = rgba(c, fillAlpha); if (s.fillSymbol.outline) s.fillSymbol.outline.color = [0, 0, 0, 0]; }
    if (s.lineSymbol) { s.lineSymbol.color = rgba(c); s.lineSymbol.width = 2; }
    if (s.markerSymbol) { s.markerSymbol.color = rgba(c); s.markerSymbol.size = 5; if (s.markerSymbol.outline) s.markerSymbol.outline.color = [0, 0, 0, 0]; }
  });
  return cfg;
}

async function renderChart(host, layer, type, setup, themeOpts) {
  const m = await createModel({ layer, chartType: type });
  await setup(m);
  const chart = document.createElement("arcgis-chart");
  // Rendimiento: sin animaciones internas ni mensajes superpuestos
  chart.animationsEnabled = false;
  chart.useAnimatedCharts = false;
  chart.hideLicenseWatermark = true;
  host.replaceChildren(chart);
  // El tema se aplica una sola vez, antes de pintar (el modelo ya conoce sus series)
  try { m.config = themeConfig(structuredClone(m.config), themeOpts); } catch (e) { console.warn("[chart theme]", e); }
  chart.model = m;
  return { chart, model: m, async filter(where) { await m.setDataFilters({ where }); chart.refresh?.({ updateData: true }); } };
}

/**
 * Precalentamiento: dibuja fuera de pantalla un calendario y un gráfico de
 * líneas una sola vez, en tiempo ocioso. Así la descarga y compilación de los
 * módulos de ArcGIS Charts no ocurre al abrir Indicadores (era lo más lento).
 */
let warmed = false;
export async function warmCharts(ctx) {
  if (warmed) return;
  warmed = true;
  const { layer } = await loadData(ctx);
  const host = el("div", null, null, { "aria-hidden": "true" });
  host.style.cssText = "position:fixed;left:-10000px;top:0;width:360px;height:220px;visibility:hidden;pointer-events:none";
  document.body.append(host);
  const one = async (type, setup) => {
    const box = el("div");
    box.style.cssText = "width:360px;height:220px";
    host.append(box);
    const { chart } = await renderChart(box, layer, type, setup);
    await new Promise((res) => { chart.addEventListener("arcgisDataProcessComplete", res, { once: true }); setTimeout(res, 6000); });
  };
  try {
    await one("heatChart", async (m) => {
      m.xAxisField = "inicio"; m.yAxisField = "inicio";
      m.xTemporalBinning = { type: "calendarDateParts", unit: "monthOfYear" };
      m.yTemporalBinning = { type: "calendarDateParts", unit: "dayOfMonth" };
      m.aggregationType = "count";
    });
    await one("lineChart", async (m) => { m.xAxisField = "mes_ini"; m.splitByField = "distrito"; });
  } catch (e) { console.warn("[warm charts]", e); }
  finally { host.remove(); }
}

// =========================================================================
// Montaje del panel
// =========================================================================
export async function mount(root, ctx) {
  root.append(skeleton(5));
  let data;
  try {
    data = await loadData(ctx);
  } catch (err) {
    root.replaceChildren(el("p", "panel__error", `No se pudieron preparar los datos: ${err.message ?? err}`));
    return null;
  }
  const { rows, layer } = data;
  ctx.app.analysis = data; // disponible para otros módulos y para depurar
  const A = ctx.conf.analysis ?? {};
  const view = ctx.view;
  const src = ctx.activitiesLayer;
  const layerView = await view.whenLayerView(src).catch(() => null);

  const state = { startGrain: "sem", endGrain: "sem", top: "top" };
  const { filterForm, subscribe, matchesFilters, isActive } = await import("./filters.js");
  const wrap = el("div", "an");
  root.replaceChildren(wrap);

  // Botonera segmentada (selectores Semana/Mes y Top de los gráficos)
  const seg = (options, current, onPick) => {
    const g = el("div", "seg", null, { role: "group" });
    for (const [id, label] of options) g.append(el("button", null, label, { type: "button", "aria-pressed": String(id === current), "data-id": id }));
    g.addEventListener("click", (e) => {
      const b = e.target.closest("[data-id]");
      if (!b) return;
      g.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      onPick(b.dataset.id);
    });
    return g;
  };

  // ------------------------------------------------------------ Filtros comunes
  // Los mismos y sincronizados con Smart Mapping, Buscar y Agenda
  const csv = el("button", "lyr__action", null, { type: "button" });
  csv.append(icon("download"), el("span", null, "Exportar CSV"));
  csv.addEventListener("click", exportCsv);
  wrap.append(filterForm(ctx, data, { key: "analysis", open: false, extraActions: [csv] }));
  subscribe(() => update());

  // ------------------------------------------------------------ KPIs
  const kpis = el("div", "an-kpis");
  wrap.append(kpis);

  // ------------------------------------------------------------ Rejilla de tarjetas
  const grid = el("div", "an-grid");
  wrap.append(grid);
  const cardEl = (title, ic, sub, cls = "", tall = false) => {
    const c = el("section", `an-card ${cls}`);
    const head = el("div", "an-card__head");
    const t = el("div");
    const h = el("h3", "an-card__title");
    h.append(icon(ic), el("span", null, title));
    t.append(h, el("p", "an-card__sub", sub));
    const tools = el("div", "an-card__tools");
    head.append(t, tools);
    const body = el("div", `an-card__chart${tall ? " an-card__chart--tall" : ""}`);
    c.append(head, body);
    grid.append(c);
    return { c, tools, body };
  };

  const heatCard = cardEl("Calendario de inicio", "heat-chart", "Heat chart sobre la fecha de inicio (dtstart)", "an-card--wide", true);
  const startCard = cardEl("Inicio de actividades por distrito", "graph-time-series", "Actividades que comienzan en cada periodo", "an-card--wide", true);
  const endCard = cardEl("Finalización por distrito", "clock-down", "Actividades que terminan en cada periodo", "an-card--wide", true);
  const distCard = cardEl("Actividades por distrito", "graph-bar", data.computedDistrict ? `Distrito calculado por ubicación · ${data.sourceName ?? "límites oficiales"}` : "Según el campo distrito");
  const accessCard = cardEl("Acceso", "pie-chart", "Gratuitas frente a de pago");
  const audCard = cardEl("Público objetivo", "person-2", "Una actividad puede dirigirse a varios públicos");
  const timeCard = cardEl("Franja horaria", "clock-up", "Según la hora de comienzo");
  const durCard = cardEl("Duración", "pie-chart", "Días entre inicio y fin");
  const venueCard = cardEl("Espacios con más actividad", "map-pin", "Pulsa un espacio para verlo en el mapa", "an-card--wide");
  venueCard.body.style.height = "auto";
  for (const c of [accessCard, audCard, timeCard, durCard, distCard]) c.body.style.height = "auto";

  // Controles de las tarjetas temporales
  let heatMode = "month";
  heatCard.tools.append(seg([["month", "Mes × día"], ["week", "Mes × día semana"]], heatMode, (v) => { heatMode = v; buildHeat(); }));
  startCard.tools.append(
    seg([["sem", "Semana"], ["mes", "Mes"]], "sem", (v) => { state.startGrain = v; buildStart(); }),
    seg([["top", `Top ${A.topDistricts ?? 6}`], ["all", "Todos"]], "top", (v) => { state.top = v; buildStart(); buildEnd(); }),
  );
  endCard.tools.append(seg([["sem", "Semana"], ["mes", "Mes"]], "sem", (v) => { state.endGrain = v; buildEnd(); }));

  // ------------------------------------------------------------ Filtro común
  const esc = (s) => String(s).replace(/'/g, "''");
  const matches = (r) => matchesFilters(r);
  // Gráficos: la selección común como lista de identificadores
  const baseWhere = () => {
    if (!isActive()) return "1=1";
    const ids = rows.filter(matches).map((r) => r.oid);
    return ids.length ? `src_oid IN (${ids.join(",")})` : "1=0";
  };

  // Ventana temporal de las series: desde la semana actual, ~15 semanas
  const today = Date.now();
  const winFrom = dayKey(mondayOf(today));
  const winTo = dayKey(new Date(today + 105 * DAY));
  const monthFrom = monthKey(today);
  const monthTo = monthKey(today + 105 * DAY);

  const topDistricts = (key) => {
    const counts = new Map();
    for (const r of rows) if (matches(r) && r.geometry && r[key]) counts.set(r.district, (counts.get(r.district) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, A.topDistricts ?? 6).map(([d]) => d);
  };
  const timeWhere = (field, grain) => {
    const from = grain === "sem" ? winFrom : monthFrom;
    const to = grain === "sem" ? winTo : monthTo;
    return `${field} >= '${from}' AND ${field} <= '${to}'`;
  };

  // ------------------------------------------------------------ ArcGIS Charts
  let heat, startChart, endChart;
  const heatSel = el("button", "lyr__action an-heatsel", null, { type: "button", hidden: true });
  heatCard.tools.prepend(heatSel);
  heatSel.addEventListener("click", () => { heat?.chart?.clearSelection?.(); onHeatSelect([]); });

  /** Celdas seleccionadas en el calendario → actividades destacadas en la escena. */
  function onHeatSelect(items) {
    if (!items?.length) {
      heatSel.hidden = true;
      ctx.highlightActivities?.([]);
      return;
    }
    const keys = new Set(items.map((it) => `${it.arcgis_charts_heat_chart_x}|${it.arcgis_charts_heat_chart_y}`));
    const hits = rows.filter((r) => {
      if (!r.start || !matches(r) || !r.geometry) return false;
      const d = new Date(r.start);
      const y = heatMode === "month" ? d.getDate() : d.getDay() + 1; // 1 = domingo
      return keys.has(`${d.getMonth() + 1}|${y}`);
    });
    heatSel.hidden = false;
    heatSel.replaceChildren(icon("x"), el("span", null, `${nf.format(hits.length)} en el mapa · quitar`));
    ctx.highlightActivities?.(hits.map((r) => r.oid), { zoom: true });
    toast(hits.length ? `${nf.format(hits.length)} actividades destacadas en la escena` : "Sin actividades con ubicación en esa celda");
  }

  async function buildHeat() {
    heat = await renderChart(heatCard.body, layer, "heatChart", async (m) => {
      m.xAxisField = "inicio";
      m.yAxisField = "inicio";
      m.xTemporalBinning = { type: "calendarDateParts", unit: "monthOfYear" };
      m.yTemporalBinning = { type: "calendarDateParts", unit: heatMode === "month" ? "dayOfMonth" : "dayOfWeek" };
      m.aggregationType = "count";
      // Degradado de la paleta del visor (dos colores: así lo admite el modelo)
      m.gradientRules = { ...(m.gradientRules ?? {}), colorList: [[232, 241, 246, 255], [15, 184, 148, 255]] };
      m.gridLineColor = [255, 255, 255, 255];
      m.gridLineWidth = 2;
      await m.setDataFilters({ where: baseWhere() });
    });
    heat.chart.addEventListener("arcgisSelectionComplete", (e) => onHeatSelect(e.detail?.selectionData?.selectionItems ?? []));
  }

  const seriesWhere = (field, grain) => {
    const f = grain === "sem" ? `sem_${field}` : `mes_${field}`;
    const top = state.top === "top" ? topDistricts(grain === "sem" ? `sem${field === "ini" ? "Ini" : "Fin"}` : `mes${field === "ini" ? "Ini" : "Fin"}`) : null;
    let where = `${baseWhere()} AND ${timeWhere(f, grain)}`;
    if (top?.length) where += ` AND distrito IN (${top.map((d) => `'${esc(d)}'`).join(",")})`;
    return { f, where };
  };
  async function buildSeries(card, field, grain) {
    const { f, where } = seriesWhere(field, grain);
    return renderChart(card.body, layer, "lineChart", async (m) => {
      m.xAxisField = f;
      m.splitByField = "distrito";
      try { m.legendPosition = "bottom"; } catch { /* opcional */ }
      await m.setDataFilters({ where });
    });
  }
  const buildStart = async () => { startChart = await buildSeries(startCard, "ini", state.startGrain); };
  const buildEnd = async () => { endChart = await buildSeries(endCard, "fin", state.endGrain); };

  // ------------------------------------------------------------ Visualizaciones propias
  function hbars(entries, total) {
    const max = Math.max(1, ...entries.map((e) => e[1]));
    const box = el("div", "hbars");
    for (const [label, n] of entries) {
      const r = el("div", "hbar", null, { title: `${label}: ${nf.format(n)}${total ? ` (${Math.round((n / total) * 100)} %)` : ""}` });
      const track = el("div", "hbar__track");
      const fill = el("span", "hbar__fill");
      fill.style.setProperty("--w", `${(n / max) * 100}%`);
      track.append(fill);
      r.append(el("span", "hbar__label", label), track, el("span", "hbar__value", nf.format(n)));
      box.append(r);
    }
    return box;
  }

  function donut(entries, centerLabel) {
    const total = entries.reduce((s, e) => s + e[1], 0) || 1;
    const R = 60, C = 2 * Math.PI * R;
    const box = el("div", "donut");
    const center = el("div", "donut__center");
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 150 150");
    let offset = 0;
    entries.forEach(([, n], i) => {
      const c = document.createElementNS(ns, "circle");
      c.setAttribute("cx", 75); c.setAttribute("cy", 75); c.setAttribute("r", R);
      c.setAttribute("stroke", PALETTE[i % PALETTE.length]);
      const len = (n / total) * C;
      c.setAttribute("stroke-dasharray", `${Math.max(0, len - 2)} ${C}`);
      c.setAttribute("stroke-dashoffset", String(-offset));
      offset += len;
      svg.append(c);
    });
    const big = el("strong");
    big.append(document.createTextNode(`${Math.round((entries[0]?.[1] ?? 0) / total * 100)} %`), el("small", null, centerLabel ?? entries[0]?.[0] ?? ""));
    center.append(svg, big);
    const legend = el("div", "donut__legend");
    entries.forEach(([label, n], i) => {
      const s = el("span");
      const dot = el("i");
      dot.style.background = PALETTE[i % PALETTE.length];
      s.append(dot, document.createTextNode(label), el("b", null, nf.format(n)));
      legend.append(s);
    });
    box.append(center, legend);
    return box;
  }

  const countBy = (list, fn) => {
    const m = new Map();
    for (const r of list) for (const k of [].concat(fn(r))) m.set(k, (m.get(k) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  };

  function renderCustom(list) {
    const total = list.length;
    const start = mondayOf(today).getTime();
    const end = start + 7 * DAY;
    const k = (value, label, sub) => { const d = el("div", "kpi"); d.append(el("div", "kpi__value", value), el("div", "kpi__label", label)); if (sub) d.append(el("div", "kpi__sub", sub)); return d; };
    const free = list.filter((r) => r.free).length;
    kpis.replaceChildren(
      k(nf.format(total), "Actividades", isActive() ? `de ${nf.format(rows.length)} en total` : "en la capa"),
      k(nf.format(list.filter((r) => r.estado === "En curso").length), "En curso", "hoy"),
      k(nf.format(list.filter((r) => r.start >= start && r.start < end).length), "Empiezan", "esta semana"),
      k(nf.format(list.filter((r) => r.end >= start && r.end < end).length), "Terminan", "esta semana"),
      k(`${total ? Math.round((free / total) * 100) : 0} %`, "Gratuitas", `${nf.format(free)} actividades`),
      k(nf.format(new Set(list.map((r) => r.venue)).size), "Espacios", `${nf.format(new Set(list.filter((r) => r.geometry).map((r) => r.district)).size)} distritos`),
    );

    accessCard.body.replaceChildren(donut(countBy(list, (r) => r.acceso), "gratuitas"));
    distCard.body.replaceChildren(hbars(countBy(list.filter((r) => r.geometry), (r) => r.district), total));
    audCard.body.replaceChildren(hbars(countBy(list, (r) => r.audience), total));
    const order = ["Mañana", "Tarde", "Noche", "Sin hora"];
    timeCard.body.replaceChildren(hbars(countBy(list, (r) => r.franja).sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])), total));
    const dOrder = ["Un día", "Hasta una semana", "Hasta un mes", "Más de un mes", "Sin fecha de fin"];
    durCard.body.replaceChildren(donut(countBy(list, (r) => r.duracion).sort((a, b) => dOrder.indexOf(a[0]) - dOrder.indexOf(b[0])), "de un día"));

    const venues = countBy(list.filter((r) => r.venue !== "Sin espacio indicado"), (r) => r.venue).slice(0, 10);
    const ol = el("ol", "rank");
    for (const [name, n] of venues) {
      const li = el("li", null, null, { tabindex: "0", role: "button" });
      li.append(el("span", null, name), el("b", null, nf.format(n)));
      const go = () => focusVenue(name, list);
      li.addEventListener("click", go);
      li.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
      ol.append(li);
    }
    venueCard.body.replaceChildren(venues.length ? ol : el("p", "empty", "Sin espacios para los filtros actuales."));
    const noLoc = list.filter((r) => !r.geometry).length;
    venueCard.body.append(el("p", "an-card__note", noLoc ? `${nf.format(noLoc)} actividades no tienen ubicación y no aparecen en los gráficos por distrito.` : ""));
  }

  let highlight = null;
  async function focusVenue(name, list) {
    const hits = list.filter((r) => r.venue === name && r.geometry);
    if (!hits.length) return;
    highlight?.remove();
    if (layerView) highlight = layerView.highlight(hits.map((r) => r.oid));
    await view.goTo({ target: hits[0].geometry, zoom: 17, tilt: 60 }, { duration: 1600 }).catch(() => {});
    if (ctx.isMobile()) ctx.setPanelSize("normal");
    toast(`${name}: ${nf.format(hits.length)} actividades`);
  }

  // ------------------------------------------------------------ Mapa
  function exportCsv() {
    const list = rows.filter(matches);
    const cols = ["oid", "title", "district", "venue", "acceso", "estado", "franja", "duracion", "start", "end", "link"];
    const fmt = (v) => (v == null ? "" : typeof v === "number" && v > 1e11 ? new Date(v).toISOString() : String(v));
    const csvTxt = [cols.join(";"), ...list.map((r) => cols.map((c) => `"${fmt(r[c]).replace(/"/g, '""')}"`).join(";"))].join("\n");
    const a = el("a", null, null, { download: `actividades_${dayKey(new Date())}.csv` });
    a.href = URL.createObjectURL(new Blob(["﻿" + csvTxt], { type: "text/csv;charset=utf-8" }));
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast(`${nf.format(list.length)} actividades exportadas`);
  }

  // ------------------------------------------------------------ Actualización
  // Los gráficos ArcGIS se crean cuando su tarjeta entra en pantalla:
  // así tienen ya su tamaño definitivo y no se procesa lo que no se ve.
  const builders = { heat: buildHeat, start: buildStart, end: buildEnd };
  const built = new Set();
  // De uno en uno: no compiten entre sí ni con la animación del panel
  let chain = Promise.resolve();
  const build = (k) => {
    built.add(k);
    chain = chain.then(() => builders[k]()).catch((e) => console.error(`[chart ${k}]`, e));
  };
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const k = e.target.dataset.chart;
      if (e.isIntersecting && e.target.offsetHeight > 0 && !built.has(k)) build(k);
    }
  }, { root, rootMargin: "120px 0px" });
  for (const [k, c] of [["heat", heatCard], ["start", startCard], ["end", endCard]]) {
    c.body.dataset.chart = k;
    c.body.append(skeleton(1));
    io.observe(c.body);
  }
  // Precreación en tiempo ocioso, de uno en uno: al desplazarse ya están listos
  const idle = window.requestIdleCallback ?? ((f) => setTimeout(f, 300));
  const queue = ["heat", "start", "end"];
  const nextIdle = () => idle(() => {
    const k = queue.shift();
    if (!k) return;
    if (!built.has(k) && root.isConnected && root.offsetParent) build(k);
    setTimeout(nextIdle, 350);
  }, { timeout: 1500 });
  nextIdle();

  // Actualización con rebote: los cambios rápidos de filtros no encadenan repintados
  let updT = 0;
  function update() {
    renderCustom(rows.filter(matches));
    clearTimeout(updT);
    updT = setTimeout(() => {
      const where = baseWhere();
      for (const k of built) {
        const p = k === "heat" ? heat?.filter(where)
          : k === "start" ? startChart?.filter(seriesWhere("ini", state.startGrain).where)
          : endChart?.filter(seriesWhere("fin", state.endGrain).where);
        p?.catch?.((e) => console.error("[chart]", e));
      }
    }, 220);
  }

  update();

  return {
    onResize() { for (const c of [heat, startChart, endChart]) c?.chart?.refresh?.({ updateData: false }); },
    destroy() { io.disconnect(); highlight?.remove(); },
  };
}
