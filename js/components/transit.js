/* =========================================================================
   transit.js — «Cómo llegar» con los datos del Consorcio de Transportes
   -------------------------------------------------------------------------
   Todo procede de los servicios públicos ArcGIS del Consorcio Regional de
   Transportes de Madrid (CRTM); no se usan servicios de rutas ni créditos.
   · Planificador propio de Metro, Metro Ligero y Cercanías: con los tramos
     de cada itinerario (orden de paradas, longitud y velocidad) se monta un
     grafo y se busca el camino más rápido (Dijkstra) con esperas y
     transbordos. Se calcula en el navegador: la ubicación del usuario no
     sale del dispositivo.
   · Accesos de cada estación (nombre, dirección, horario, accesibilidad).
   · Cerca de la actividad: estaciones, paradas de EMT e interurbanos con
     sus líneas, BiciMAD, aparcabicis, aparcamientos disuasorios, zona
     tarifaria y distancia a pie al Metro (isócronas del Consorcio).
   · Autobuses: EMT completa y, fuera de la capital, interurbanos y urbanos
     de la zona (M8 y M9 del Consorcio).
   · Coche (y tramos a pie fuera de la capital): red viaria de la Comunidad,
     servicio de ArcGIS Online con las vías de OpenStreetMap.
   · Caminos a pie y en bici por las calles: callejero TramosCalleMadrid
     (capa de la escena), con A* sobre los tramos de la zona.
   · En la escena: estética de plano de transporte (color oficial de cada
     línea con filete, caminos a pie en puntos, salida y destino marcados).
   ========================================================================= */
import { el, icon as calciteIcon, toast, stepNav, keepScroll } from "./dom.js";

/**
 * Iconos: Calcite no tiene metro, tren ni tranvía (y algunos otros nombres no
 * existen): se usan pictogramas propios en SVG y equivalentes que sí existen.
 */
const MODE_SVG = {
  subway: '<path d="M4 1.5h8A2.5 2.5 0 0 1 14.5 4v6.5A2.5 2.5 0 0 1 12 13H4a2.5 2.5 0 0 1-2.5-2.5V4A2.5 2.5 0 0 1 4 1.5zM3 4.5v3.2h10V4.5zm1.6 4.9a1.1 1.1 0 1 0 2.2 0 1.1 1.1 0 0 0-2.2 0zm4.6 0a1.1 1.1 0 1 0 2.2 0 1.1 1.1 0 0 0-2.2 0zM4.2 13.6h1.9l-1.2 2H3.1zm5.7 0h1.9l1.1 2h-1.8z"/>',
  train: '<path d="M5.2 1h5.6l1.4 1.3A3.2 3.2 0 0 1 14.5 5.4V11a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2V5.4a3.2 3.2 0 0 1 2.3-3.1zM3 5.6v2.6h10V5.6zM6.5 2.4v1.4h3V2.4zM4.5 9.8a1 1 0 1 0 2 0 1 1 0 0 0-2 0zm5 0a1 1 0 1 0 2 0 1 1 0 0 0-2 0zM4.2 13.6h1.9l-1.2 2H3.1zm5.7 0h1.9l1.1 2h-1.8z"/>',
  tram: '<path d="M6 0h4v1.2H8.7l-.4 1.3h2.2A2.5 2.5 0 0 1 13 5v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2.5 2.5 0 0 1 2.5-2.5h1.6l.4-1.3H6zM4.5 5.2v3h7v-3zm.6 4.7a.95.95 0 1 0 1.9 0 .95.95 0 0 0-1.9 0zm4 0a.95.95 0 1 0 1.9 0 .95.95 0 0 0-1.9 0zM4.6 13.6h1.8L5.3 15.6H3.6zm5 0h1.8l1 2h-1.7z"/>',
};
const ALIAS = { bicycle: "biking", locate: "gps-on", route: "find-path", ticket: "tag", transit: "find-path" };
function icon(name, scale = "s") {
  if (MODE_SVG[name]) {
    const span = el("span", "tr-ico", null, { "aria-hidden": "true" });
    span.innerHTML = `<svg viewBox="0 0 16 16" width="${scale === "m" ? 24 : 16}" height="${scale === "m" ? 24 : 16}" fill="currentColor">${MODE_SVG[name]}</svg>`;
    return span;
  }
  return calciteIcon(ALIAS[name] ?? name, scale);
}
import { getAnalysisData } from "./analysis.js";
import { focusExtent } from "./focus.js";
import { createStreaks } from "./fx.js";

const WALK = 75;     // m/min a pie (4,5 km/h)
const CAR = 375;     // m/min en coche por ciudad (≈ 22 km/h de media, orientativo)
const DETOUR = 1.3;  // las calles no van en línea recta
const BIKE = 230;    // m/min en bici (≈14 km/h)
const M_LAT = 110540;
const mLon = (lat) => 111320 * Math.cos((lat * Math.PI) / 180);
const dist = (a, b) => Math.hypot((a.lon - b.lon) * mLon((a.lat + b.lat) / 2), (a.lat - b.lat) * M_LAT);
const walkMin = (m) => (m * DETOUR) / WALK;

/** Modos ferroviarios (grafo) y su aspecto. */
const RAIL = [
  { id: "metro", modo: 4, name: "Metro", ic: "subway", wait: 3.5, brand: "#E4002B" },
  { id: "ligero", modo: 10, name: "Metro Ligero", ic: "tram", wait: 5, brand: "#3A7DC1" },
  { id: "cercanias", modo: 5, name: "Cercanías", ic: "train", wait: 7, brand: "#D6001C" },
];
const BUS = [
  { id: "emt", name: "Autobús EMT", short: "EMT", ic: "bus", color: "#1D4E9F" },
  { id: "inter", name: "Interurbanos", short: "Interurbano", ic: "bus", color: "#7AB51D" },
];
const METRO_COLORS = { 1: "#38A3DC", 2: "#E4002B", 3: "#FFD100", 4: "#943F07", 5: "#96BF0D", 6: "#9A9999", 7: "#F28C00", 8: "#F373B7", 9: "#9B1B88", 10: "#1E3E92", 11: "#16702E", 12: "#A49A2E", R: "#FFFFFF" };
const CERC_COLORS = { 1: "#66AEDE", 2: "#009B3A", 3: "#9F2E8A", 4: "#004E9E", 5: "#FDBC00", 7: "#E71D36", 8: "#7F7F7F", 9: "#F18800", 10: "#B6CE21" };
const ML_COLORS = { 1: "#3A7DC1", 2: "#B5338A", 3: "#E3051B", 4: "#8DB63C" };

/** Etiqueta y color oficiales de una línea. */
function lineLook(mode, raw) {
  const s = String(raw ?? "").trim().toUpperCase().replace(/^L(?=\d)/, "").replace(/^C-?/, "").replace(/^ML/, "");
  const n = (/^(\d+|R)/.exec(s) ?? [s])[0];
  if (mode === "metro") return { label: n === "R" ? "R" : s.replace(/^(\d+)([AB])$/i, (_, a, b) => a + b.toLowerCase()), color: METRO_COLORS[n] ?? "#E4002B", dark: n === "3" || n === "R" || n === "6" };
  if (mode === "cercanias") return { label: `C${s.replace(/^(\d+)([AB])$/i, (_, a, b) => a + b.toLowerCase())}`, color: CERC_COLORS[n] ?? "#D6001C", dark: n === "5" || n === "10" };
  return { label: `ML${n}`, color: ML_COLORS[n] ?? "#3A7DC1", dark: false };
}
const linePill = (look, extra = "") => {
  const b = el("b", `tr-line${look.dark ? " is-dark" : ""}${extra}`, look.label);
  b.style.setProperty("--lc", look.color);
  return b;
};
/** «PLAZA DE CASTILLA» → «Plaza de Castilla». */
const SMALL = new Set(["de", "del", "la", "las", "el", "los", "y", "a", "en"]);
const nice = (t) => String(t ?? "").toLowerCase().replace(/(^|[\s\-/(.])([\p{L}])/gu, (m, a, c) => a + c.toUpperCase())
  .split(" ").map((w, i) => (i && SMALL.has(w.toLowerCase()) ? w.toLowerCase() : w)).join(" ");

// -------------------------------------------------------------------------
// Consultas a los servicios del Consorcio
// -------------------------------------------------------------------------
let BASE = "";
/**
 * Servicios del Consorcio y número de capa de cada dato. Son los valores por
 * defecto: conf.json › transport.services puede cambiar cualquiera (p. ej. si
 * el Consorcio renombra un servicio o reordena sus capas).
 */
const SVC = {
  metro: { service: "M4_Red", stations: 0, accesses: 1, segments: 4, stops: 5 },
  ligero: { service: "Red_MetroLigero", stations: 0, accesses: 1, segments: 4, stops: 5 },
  cercanias: { service: "M5_Red", stations: 0, accesses: 1, segments: 4, stops: 5 },
  emt: { service: "M6_Red", stations: 0, segments: 2, stops: 3 },
  inter: { service: "M8_Red", stations: 0, segments: 2, stops: 3 },
  urbano: { service: "M9_Red", stations: 0, segments: 2, stops: 3 },
  bikes: { service: "Bici_Publica_TP", stations: 2, racks: 3 },
  parkings: { service: "AparcamientosCM", layer: 0 },
  fareZones: { service: "CoronasTarifarias_Vigentes_CRTM", layer: 0 },
  metroWalk: { service: "Viaje de Red de Metro - Estaciones (5 10 15 Minutos)", layer: 0 },
};
let CONFIGURED = false;
function configure(ctx) {
  if (CONFIGURED) return;
  CONFIGURED = true;
  const T = ctx.conf.transport ?? {};
  BASE = T.base ?? "https://services5.arcgis.com/UxADft6QPcvFyDU1/arcgis/rest/services/";
  for (const [k, v] of Object.entries(T.services ?? {})) if (SVC[k] && v && typeof v === "object") Object.assign(SVC[k], v);
}
/** Consulta a una capa del registro: ask("emt", "stops", {…}). */
const ask = (id, what, params) => query(SVC[id].service, SVC[id][what], params);
/** Petición JSON con un reintento si el servicio pide ir más despacio (429/503). */
async function getJson(url, init) {
  let r = await fetch(url, init);
  if (r.status === 429 || r.status === 503) { await new Promise((ok) => setTimeout(ok, 900)); r = await fetch(url, init); }
  return r.json();
}
async function query(svc, layer, params = {}) {
  const out = [];
  let offset = 0;
  for (;;) {
    const p = new URLSearchParams({ f: "json", where: "1=1", outSR: "4326", returnGeometry: "true", resultOffset: String(offset), resultRecordCount: "2000", ...params });
    const url = `${BASE}${svc}/FeatureServer/${layer}/query`;
    // Las listas largas de códigos no caben en la dirección: van por POST
    const j = await (p.toString().length > 1700 ? getJson(url, { method: "POST", body: p }) : getJson(`${url}?${p}`));
    // Algún servicio no tiene todos los campos: se repite pidiendo todos
    if (j.error && params.outFields && params.outFields !== "*" && /outFields/i.test(JSON.stringify(j.error))) return query(svc, layer, { ...params, outFields: "*" });
    if (j.error) throw new Error(j.error.message ?? "Servicio del Consorcio no disponible");
    out.push(...(j.features ?? []));
    if (!j.exceededTransferLimit || !j.features?.length) break;
    offset += j.features.length;
  }
  return out;
}
const near = (lon, lat, meters) => ({
  geometry: JSON.stringify({ x: lon, y: lat, spatialReference: { wkid: 4326 } }), geometryType: "esriGeometryPoint",
  inSR: "4326", spatialRel: "esriSpatialRelIntersects", distance: String(meters), units: "esriSRUnit_Meter",
});
const ptOf = (f) => ({ lon: f.geometry?.x, lat: f.geometry?.y });

// -------------------------------------------------------------------------
// Red ferroviaria (se carga una vez)
// -------------------------------------------------------------------------
let NET = null;
function loadNetwork() {
  NET ??= (async () => {
    const nodes = new Map(), adj = new Map(), its = new Map();
    await Promise.all(RAIL.map(async (m) => { try {
      const [st, ac, tr, seq] = await Promise.all([
        ask(m.id, "stations", { outFields: "CODIGOESTACION,DENOMINACION,LINEAS,GRADOACCESIBILIDAD,CORONATARIFARIA" }),
        ask(m.id, "accesses", { outFields: "CODIGOESTACION,DENOMINACION,TIPOVIA,PARTICULA,NOMBREVIA,NUMEROPORTAL,HORAAPERTURA,HORACIERRE,ACCESOMINUSVALIDOS" }).catch(() => []),
        ask(m.id, "segments", { outFields: "CODIGOITINERARIO,NUMEROLINEAUSUARIO,SENTIDO,CODIGOESTACION,NUMEROORDEN,LONGITUDTRAMOANTERIOR,VELOCIDADTRAMOANTERIOR", maxAllowableOffset: "0.00002" }),
        // Paradas por itinerario: incluye la cabecera (los tramos empiezan en la 2.ª parada)
        ask(m.id, "stops", { outFields: "CODIGOITINERARIO,NUMEROLINEAUSUARIO,SENTIDO,CODIGOESTACION,NUMEROORDEN,LONGITUDTRAMOANTERIOR,VELOCIDADTRAMOANTERIOR", returnGeometry: "false" }).catch(() => null),
      ]);
      const geomOf = new Map(tr.map((f) => [`${f.attributes.CODIGOITINERARIO}_${f.attributes.NUMEROORDEN}`, f.geometry?.paths ?? []]));
      for (const f of st) {
        const a = f.attributes, key = `${m.modo}_${a.CODIGOESTACION}`;
        if (!f.geometry) continue;
        const n = nodes.get(key) ?? { key, mode: m.id, m, code: a.CODIGOESTACION, name: nice(a.DENOMINACION), lines: new Set(), acc: a.GRADOACCESIBILIDAD, zone: a.CORONATARIFARIA, ...ptOf(f), accesses: [] };
        for (const l of String(a.LINEAS ?? "").split(/[,;]\s*/).filter(Boolean)) n.lines.add(l.trim());
        nodes.set(key, n);
      }
      for (const f of ac) {
        const a = f.attributes, n = nodes.get(`${m.modo}_${a.CODIGOESTACION}`);
        if (!n || !f.geometry) continue;
        const street = [a.TIPOVIA, a.PARTICULA, a.NOMBREVIA].filter(Boolean).join(" ") + (a.NUMEROPORTAL ? `, ${a.NUMEROPORTAL}` : "");
        n.accesses.push({ name: nice(a.DENOMINACION), street, open: a.HORAAPERTURA, close: a.HORACIERRE, step: a.ACCESOMINUSVALIDOS === "S", ...ptOf(f) });
      }
      // Itinerarios: paradas ordenadas con el tramo que llega a cada una
      const byIt = new Map();
      for (const f of seq ?? tr) {
        const a = f.attributes;
        if (!byIt.has(a.CODIGOITINERARIO)) byIt.set(a.CODIGOITINERARIO, []);
        byIt.get(a.CODIGOITINERARIO).push({ ...a, paths: geomOf.get(`${a.CODIGOITINERARIO}_${a.NUMEROORDEN}`) ?? [] });
      }
      for (const [id, list] of byIt) {
        list.sort((x, y) => x.NUMEROORDEN - y.NUMEROORDEN);
        const look = lineLook(m.id, list[0].NUMEROLINEAUSUARIO);
        const last = nodes.get(`${m.modo}_${list.at(-1).CODIGOESTACION}`);
        const it = { id: `${m.modo}_${id}`, mode: m.id, m, look, headsign: last?.name ?? "" };
        its.set(it.id, it);
        for (let i = 1; i < list.length; i++) {
          const from = `${m.modo}_${list[i - 1].CODIGOESTACION}`, to = `${m.modo}_${list[i].CODIGOESTACION}`;
          if (!nodes.has(from) || !nodes.has(to) || from === to) continue;
          const len = list[i].LONGITUDTRAMOANTERIOR || dist(nodes.get(from), nodes.get(to));
          const vel = list[i].VELOCIDADTRAMOANTERIOR > 5 ? list[i].VELOCIDADTRAMOANTERIOR : 30;
          const e = { type: "ride", to, it: it.id, min: len / ((vel * 1000) / 60) + 0.4, paths: list[i].paths };
          if (!adj.has(from)) adj.set(from, []);
          adj.get(from).push(e);
        }
      }
    } catch (e) { console.warn(`[cómo llegar] ${m.name} no disponible`, e); } }));
    if (!nodes.size) throw new Error("Red del Consorcio no disponible");
    // Transbordos a pie entre estaciones cercanas (también entre modos)
    const arr = [...nodes.values()];
    for (let i = 0; i < arr.length; i++) for (let j = i + 1; j < arr.length; j++) {
      const d = dist(arr[i], arr[j]);
      if (d > 320) continue;
      const min = walkMin(d) + 2;
      for (const [a, b] of [[arr[i], arr[j]], [arr[j], arr[i]]]) {
        if (!adj.has(a.key)) adj.set(a.key, []);
        adj.get(a.key).push({ type: "walk", to: b.key, min, m: d });
      }
    }
    return { nodes, adj, its, list: arr };
  })().catch((e) => { NET = null; throw e; });
  return NET;
}

// -------------------------------------------------------------------------
// Red de autobuses (se carga aparte y sin geometría: es grande; el trazado
// sólo se pide para los tramos de la ruta elegida). La EMT entera; de los
// interurbanos y urbanos de otros municipios, sólo las líneas de la zona.
// -------------------------------------------------------------------------
const EMT = { id: "emt", modo: 6, name: "Autobús EMT", ic: "bus", wait: 7, color: "#2F6FD8", vel: 12 };
/** Autobuses de fuera de la capital: interurbanos y urbanos de otros municipios. */
const REGIONAL = [
  { id: "inter", modo: 8, name: "Autobús interurbano", ic: "bus", wait: 10, color: "#5E9A12", vel: 26 },
  { id: "urbano", modo: 9, name: "Autobús urbano", ic: "bus", wait: 9, color: "#C2570C", vel: 16 },
];
const BUS_MODES = new Set(["emt", "inter", "urbano"]);
const ST_FIELDS = "CODIGOESTACION,DENOMINACION,LINEAS,GRADOACCESIBILIDAD,CORONATARIFARIA";
const SEQ_FIELDS = "CODIGOITINERARIO,NUMEROLINEAUSUARIO,CODIGOESTACION,NUMEROORDEN,LONGITUDTRAMOANTERIOR,VELOCIDADTRAMOANTERIOR";

/** Cambios a pie entre paradas cercanas de dos listas (rejilla para no comparar todas con todas). */
function linkStops(adj, A, B, max, extra) {
  const grid = new Map(), cell = 0.004, gk = (x, y) => `${x},${y}`;
  for (const n of B) { const k = gk(Math.floor(n.lon / cell), Math.floor(n.lat / cell)); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(n); }
  for (const n of A) {
    const cx = Math.floor(n.lon / cell), cy = Math.floor(n.lat / cell);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const o of grid.get(gk(cx + dx, cy + dy)) ?? []) {
      if (o === n) continue;
      const d = dist(n, o);
      if (d > max) continue;
      if (!adj.has(n.key)) adj.set(n.key, []);
      adj.get(n.key).push({ type: "walk", to: o.key, min: walkMin(d) + extra, m: d });
      if (A !== B) { if (!adj.has(o.key)) adj.set(o.key, []); adj.get(o.key).push({ type: "walk", to: n.key, min: walkMin(d) + extra, m: d }); }
    }
  }
}
/** Grafo de autobús a partir de las paradas y del orden de paradas de cada itinerario. */
function busGraph(parts) {
  const nodes = new Map(), adj = new Map(), its = new Map();
  for (const { m, st, seq } of parts) {
    for (const f of st) {
      const a = f.attributes, key = `${m.modo}_${a.CODIGOESTACION}`;
      if (!f.geometry) continue;
      nodes.set(key, { key, mode: m.id, m, code: a.CODIGOESTACION, name: nice(a.DENOMINACION), lines: new Set(String(a.LINEAS ?? "").split(/[,;]\s*/).filter(Boolean)), acc: a.GRADOACCESIBILIDAD, zone: a.CORONATARIFARIA, ...ptOf(f), accesses: [] });
    }
    const byIt = new Map();
    for (const f of seq) {
      const a = f.attributes;
      if (!byIt.has(a.CODIGOITINERARIO)) byIt.set(a.CODIGOITINERARIO, []);
      byIt.get(a.CODIGOITINERARIO).push(a);
    }
    for (const [code, list] of byIt) {
      list.sort((x, y) => x.NUMEROORDEN - y.NUMEROORDEN);
      const label = String(list[0].NUMEROLINEAUSUARIO ?? "").trim().replace(/^0+(?=\w)/, "");
      if (/^N\s?\d/i.test(label)) continue; // búhos (nocturnos): no sirven para un plan de día
      const last = nodes.get(`${m.modo}_${list.at(-1).CODIGOESTACION}`);
      const it = { id: `${m.modo}_${code}`, code, mode: m.id, m, look: { label, color: m.color, dark: false }, headsign: last?.name ?? "" };
      its.set(it.id, it);
      for (let i = 1; i < list.length; i++) {
        const from = `${m.modo}_${list[i - 1].CODIGOESTACION}`, to = `${m.modo}_${list[i].CODIGOESTACION}`;
        if (!nodes.has(from) || !nodes.has(to) || from === to) continue;
        const len = list[i].LONGITUDTRAMOANTERIOR || dist(nodes.get(from), nodes.get(to)) * 1.3;
        const vel = list[i].VELOCIDADTRAMOANTERIOR > 3 ? list[i].VELOCIDADTRAMOANTERIOR : m.vel;
        if (!adj.has(from)) adj.set(from, []);
        adj.get(from).push({ type: "ride", to, it: it.id, min: len / ((vel * 1000) / 60) + 0.3, paths: [], ord: list[i].NUMEROORDEN });
      }
    }
  }
  const list = [...nodes.values()];
  linkStops(adj, list, list, 250, 1);
  return { nodes, adj, its, list };
}
let BUSNET = null;
function loadBus() {
  BUSNET ??= (async () => {
    const [st, seq] = await Promise.all([
      ask("emt", "stations", { outFields: ST_FIELDS }),
      ask("emt", "stops", { outFields: SEQ_FIELDS, returnGeometry: "false" }),
    ]);
    return busGraph([{ m: EMT, st, seq }]);
  })().catch((e) => { BUSNET = null; throw e; });
  return BUSNET;
}

/**
 * Zona aproximada alrededor de un punto: un recuadro ajustado a una rejilla de
 * ~1 km. A los servicios sólo se les pide «lo que hay en esta zona»; el punto
 * exacto (p. ej. la ubicación del usuario) no sale del dispositivo.
 */
function zoneOf(p, meters) {
  const dLon = meters / mLon(p.lat), dLat = meters / M_LAT, g = 0.01;
  const lo = (v) => Math.floor(v / g) * g, hi = (v) => Math.ceil(v / g) * g;
  return { xmin: +lo(p.lon - dLon).toFixed(2), ymin: +lo(p.lat - dLat).toFixed(2), xmax: +hi(p.lon + dLon).toFixed(2), ymax: +hi(p.lat + dLat).toFixed(2) };
}
const inZone = (z) => ({ geometry: `${z.xmin},${z.ymin},${z.xmax},${z.ymax}`, geometryType: "esriGeometryEnvelope", inSR: "4326", spatialRel: "esriSpatialRelIntersects" });
const chunks = (arr, n) => { const out = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out; };

/**
 * Autobuses interurbanos y urbanos de otros municipios (Consorcio) que pasan
 * cerca de los puntos dados. Sólo se cargan las líneas de esas paradas, con
 * todo su recorrido: así se puede salir de (o llegar a) fuera de la capital y
 * enlazar con Metro, Cercanías o EMT.
 */
const REG_CACHE = new Map();
function loadRegional(pts) {
  const zones = pts.map((p) => zoneOf(p, 1000));
  const key = zones.map((z) => Object.values(z).join(",")).join("|");
  if (!REG_CACHE.has(key)) REG_CACHE.set(key, (async () => {
    const parts = await Promise.all(REGIONAL.map(async (m) => {
      try {
        const nearSt = (await Promise.all(zones.map((z) => ask(m.id, "stations", { outFields: "CODIGOESTACION", returnGeometry: "false", ...inZone(z) })))).flat();
        const codes = [...new Set(nearSt.map((f) => String(f.attributes.CODIGOESTACION)))];
        if (!codes.length) return null;
        const inList = (xs, q = "'") => xs.map((x) => `${q}${String(x).replace(/'/g, "")}${q}`).join(",");
        const itRows = (await Promise.all(chunks(codes, 300).map((c) => ask(m.id, "stops", { where: `CODIGOESTACION IN (${inList(c)})`, outFields: "CODIGOITINERARIO", returnGeometry: "false", returnDistinctValues: "true" })))).flat();
        const itCodes = [...new Set(itRows.map((f) => f.attributes.CODIGOITINERARIO))].filter((x) => Number.isFinite(+x)).slice(0, 260);
        if (!itCodes.length) return null;
        const seq = (await Promise.all(chunks(itCodes, 120).map((c) => ask(m.id, "stops", { where: `CODIGOITINERARIO IN (${c.join(",")})`, outFields: SEQ_FIELDS, returnGeometry: "false" })))).flat();
        const stCodes = [...new Set(seq.map((f) => String(f.attributes.CODIGOESTACION)))];
        const st = (await Promise.all(chunks(stCodes, 300).map((c) => ask(m.id, "stations", { where: `CODIGOESTACION IN (${inList(c)})`, outFields: ST_FIELDS })))).flat();
        return { m, st, seq };
      } catch (e) { console.warn(`[cómo llegar] ${m.name} no disponible`, e); return null; }
    }));
    return busGraph(parts.filter(Boolean));
  })().catch((e) => { REG_CACHE.delete(key); throw e; }));
  return REG_CACHE.get(key);
}
/** Red de autobuses completa: EMT + líneas regionales, con cambios a pie entre paradas cercanas. */
let BUSALL = null;
function joinBus(emt, reg) {
  if (!reg?.list.length) return emt;
  if (BUSALL?.emt === emt && BUSALL?.reg === reg) return BUSALL.net;
  const adj = new Map();
  for (const [k, v] of emt.adj) adj.set(k, [...v]);
  for (const [k, v] of reg.adj) adj.set(k, [...v]);
  linkStops(adj, reg.list, emt.list, 300, 1);
  const net = { nodes: new Map([...emt.nodes, ...reg.nodes]), adj, its: new Map([...emt.its, ...reg.its]), list: [...emt.list, ...reg.list] };
  BUSALL = { emt, reg, net };
  return net;
}
/** Red combinada ferrocarril + autobús, con cambios a pie entre estaciones y paradas cercanas. */
let MIXNET = null;
function mixNetwork(rail, bus) {
  if (MIXNET?.rail === rail && MIXNET?.bus === bus) return MIXNET.net;
  const adj = new Map();
  for (const [k, v] of rail.adj) adj.set(k, [...v]);
  for (const [k, v] of bus.adj) adj.set(k, [...v]);
  const grid = new Map(), cell = 0.005, gk = (x, y) => `${x},${y}`;
  for (const n of bus.list) { const k = gk(Math.floor(n.lon / cell), Math.floor(n.lat / cell)); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(n); }
  for (const r of rail.list) {
    const cx = Math.floor(r.lon / cell), cy = Math.floor(r.lat / cell);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const b of grid.get(gk(cx + dx, cy + dy)) ?? []) {
      const acc = nearestAccess(r, b), d = acc ? dist(acc, b) : dist(r, b);
      if (d > (b.mode === "emt" ? 250 : 400)) continue;
      const min = walkMin(d) + 3; // salir o entrar en la estación
      for (const [x, y] of [[r, b], [b, r]]) { if (!adj.has(x.key)) adj.set(x.key, []); adj.get(x.key).push({ type: "walk", to: y.key, min, m: d }); }
    }
  }
  const net = { nodes: new Map([...rail.nodes, ...bus.nodes]), adj, its: new Map([...rail.its, ...bus.its]), list: [...rail.list, ...bus.list] };
  MIXNET = { rail, bus, net };
  return net;
}

/** Trazado de los tramos de autobús de una ruta (sólo los que se recorren). */
async function busGeometry(l) {
  if (!l.ords?.length) return;
  const lo = Math.min(...l.ords), hi = Math.max(...l.ords);
  const fs = await ask(l.it.mode, "segments", { where: `CODIGOITINERARIO=${l.it.code} AND NUMEROORDEN>=${lo} AND NUMEROORDEN<=${hi}`, outFields: "NUMEROORDEN", maxAllowableOffset: "0.00002" });
  fs.sort((a, b) => a.attributes.NUMEROORDEN - b.attributes.NUMEROORDEN);
  l.paths = fs.flatMap((f) => f.geometry?.paths ?? []);
}

let BIKES = null;
const loadBikes = () => (BIKES ??= ask("bikes", "stations", { outFields: "DS_STATI_1,NM_TOTAL_B" })
  .then((fs) => fs.filter((f) => f.geometry).map((f) => ({ name: nice(f.attributes.DS_STATI_1), docks: f.attributes.NM_TOTAL_B, ...ptOf(f) })))
  .catch(() => { BIKES = null; return []; }));
let PARKS = null;
const loadParks = () => (PARKS ??= ask("parkings", "layer", { outFields: "EMPLAZAMIENTO,PLAZAS,PAGO,MUNICIPIO" })
  .then((fs) => fs.filter((f) => f.geometry).map((f) => ({ name: f.attributes.EMPLAZAMIENTO, spots: f.attributes.PLAZAS, pay: f.attributes.PAGO, town: f.attributes.MUNICIPIO, ...ptOf(f) })))
  .catch(() => { PARKS = null; return []; }));

const nearestAccess = (n, p) => n.accesses.length ? n.accesses.reduce((b, a) => (dist(a, p) < dist(b, p) ? a : b)) : null;

// -------------------------------------------------------------------------
// Planificador (Dijkstra sobre estados estación × itinerario)
// -------------------------------------------------------------------------
class Heap {
  constructor() { this.a = []; }
  push(x) { const a = this.a; a.push(x); let i = a.length - 1; while (i) { const p = (i - 1) >> 1; if (a[p].c <= a[i].c) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } }
  pop() { const a = this.a, top = a[0], end = a.pop(); if (a.length) { a[0] = end; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < a.length && a[l].c < a[m].c) m = l; if (r < a.length && a[r].c < a[m].c) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } } return top; }
  get size() { return this.a.length; }
}

/**
 * Ruta más rápida por la red entre dos puntos (o null si no hay).
 *   allow: modos que se pueden usar · need: modo por el que hay que pasar
 *   (p. ej. Cercanías, combinable con Metro) · reach/goalReach/k: estaciones
 *   candidatas a pie en la salida y la llegada.
 */
function plan(net, from, to, { allow = null, need = null, reach = 1600, goalReach = 1300, k: K = 8 } = {}) {
  const ok = (n) => !allow || allow.has(n.mode);
  const ends = (p, max) => {
    const per = new Map();
    // Las paradas de autobús se buscan más cerca que las estaciones (fuera de la capital, algo más lejos)
    const cap = (n) => (n.mode === "emt" ? Math.min(max, 700) : BUS_MODES.has(n.mode) ? Math.min(max, 1000) : max);
    return net.list.filter(ok).map((n) => ({ n, d: dist(n, p) })).filter((x) => x.d <= cap(x.n))
      .sort((a, b) => a.d - b.d).filter((x) => { const c = per.get(x.n.mode) ?? 0; per.set(x.n.mode, c + 1); return c < (BUS_MODES.has(x.n.mode) ? 20 : K); });
  };
  const starts = ends(from, reach), goals = new Map(ends(to, goalReach).map((x) => [x.n.key, x]));
  if (!starts.length || !goals.size) return null;
  const best = new Map(), prev = new Map(), heap = new Heap();
  const sk = (node, it, f) => `${node}|${it ?? ""}|${f}`;
  const f0 = need ? 0 : 1;
  for (const { n, d } of starts) {
    const acc = nearestAccess(n, from), dd = acc ? dist(acc, from) : d;
    const c = walkMin(dd);
    const k = sk(n.key, null, f0);
    if (c < (best.get(k) ?? Infinity)) { best.set(k, c); prev.set(k, { start: true, acc, m: dd }); heap.push({ c, node: n.key, it: null, f: f0 }); }
  }
  let bestEnd = null;
  while (heap.size) {
    const { c, node, it, f } = heap.pop();
    const k = sk(node, it, f);
    if (c > (best.get(k) ?? Infinity)) continue;
    if (bestEnd && c >= bestEnd.c) break;
    if (!it && f && goals.has(node)) {
      const g = goals.get(node), acc = nearestAccess(g.n, to), dd = acc ? dist(acc, to) : g.d;
      const total = c + walkMin(dd);
      if (!bestEnd || total < bestEnd.c) bestEnd = { c: total, k, acc, m: dd };
    }
    const relax = (n2, it2, f2, c2, how) => { const k2 = sk(n2, it2, f2); if (c2 < (best.get(k2) ?? Infinity)) { best.set(k2, c2); prev.set(k2, { from: k, ...how }); heap.push({ c: c2, node: n2, it: it2, f: f2 }); } };
    if (it) {
      relax(node, null, f, c, { alight: true }); // bajarse
      for (const e of net.adj.get(node) ?? []) if (e.type === "ride" && e.it === it) relax(e.to, it, f, c + e.min, { ride: e });
    } else {
      const transfer = prev.get(k)?.alight ? 2 : 0; // cambio de andén
      const boarded = new Set();
      for (const e of net.adj.get(node) ?? []) {
        if (e.type === "walk") { if (ok(net.nodes.get(e.to))) relax(e.to, null, f, c + e.min, { walk: e }); continue; }
        if (boarded.has(e.it)) continue;
        boarded.add(e.it);
        const I = net.its.get(e.it);
        if (allow && !allow.has(I.mode)) continue;
        relax(node, e.it, f || I.mode === need ? 1 : 0, c + transfer + I.m.wait, { board: e.it, wait: I.m.wait + transfer });
      }
    }
  }
  if (!bestEnd) return null;
  // Reconstrucción en tramos legibles
  const chain = [];
  for (let k = bestEnd.k; k; k = prev.get(k)?.from) chain.unshift({ k, p: prev.get(k) });
  const nodeOf = (k) => net.nodes.get(k.split("|")[0]);
  const legs = [];
  const first = chain[0];
  legs.push({ type: "walk", from: { ...from }, to: first.p.acc ?? nodeOf(first.k), toNode: nodeOf(first.k), m: first.p.m, min: walkMin(first.p.m), acc: first.p.acc });
  let ride = null;
  for (const { k, p } of chain.slice(1)) {
    if (p.board) { ride = { type: "ride", it: net.its.get(p.board), from: nodeOf(k), stops: [], min: 0, wait: p.wait, paths: [], ords: [] }; legs.push(ride); }
    else if (p.ride) { ride.stops.push(nodeOf(k)); ride.min += p.ride.min; ride.paths.push(...p.ride.paths); ride.ords.push(p.ride.ord); ride.to = nodeOf(k); }
    else if (p.walk) legs.push({ type: "transfer", from: nodeOf(p.from), to: nodeOf(k), m: p.walk.m, min: p.walk.min });
  }
  const lastNode = nodeOf(bestEnd.k);
  legs.push({ type: "walk", from: bestEnd.acc ?? lastNode, fromNode: lastNode, to: { ...to }, m: bestEnd.m, min: walkMin(bestEnd.m), acc: bestEnd.acc });
  const rides = legs.filter((l) => l.type === "ride");
  if (!rides.length) return null;
  return { total: bestEnd.c, legs, rides: rides.length };
}

/** Alternativa en BiciMAD: base cercana al origen y al destino. */
function bikePlan(bikes, from, to) {
  if (!bikes.length) return null;
  const nearest = (p) => bikes.reduce((b, x) => (dist(x, p) < dist(b, p) ? x : b));
  const a = nearest(from), b = nearest(to);
  if (dist(a, from) > 600 || dist(b, to) > 600 || a === b) return null;
  const ride = (dist(a, b) * 1.25) / BIKE;
  return { a, b, total: walkMin(dist(a, from)) + ride + walkMin(dist(b, to)) + 2, ride };
}

// -------------------------------------------------------------------------
// Callejero: TramosCalleMadrid (capa de la propia escena)
//   Los caminos a pie y en bici siguen las calles: se consulta el callejero
//   de la zona de cada tramo y se busca el camino más corto (A*).
// -------------------------------------------------------------------------
let STREETS = null;
const AVOID = /^(AUTOVIA|AUTOPISTA|CARRETERA|TUNEL|ENLACE)|\bM-?(30|40|45|50)\b/i;
async function streetsLayer(ctx) {
  if (STREETS !== null) return STREETS;
  const cfg = ctx.conf.transport?.streets ?? {};
  const L = ctx.map.allLayers.find((l) => l.type === "feature" && l.title === (cfg.layerTitle ?? "TramosCalleMadrid"));
  if (!L) return (STREETS = false);
  try { await L.load(); } catch { return (STREETS = false); }
  // Capa de apoyo para calcular caminos: no hace falta dibujarla (configurable)
  if (cfg.showLayer !== true) { L.visible = false; L.listMode = "hide"; }
  return (STREETS = { L, name: cfg.nameField ?? "Texto" });
}

/** Camino por las calles entre dos puntos: { coords, m, streets } o null. */
async function streetPath(ctx, a, b, { max = 4500, car = false } = {}) {
  const S = await streetsLayer(ctx);
  const d = dist(a, b);
  if (!S || d < 35 || d > max) return null;
  // Primero la zona justa; si las calles no conectan (grandes vías, enlaces), una más amplia
  const first = await streetSearch(S, a, b, d, 1, car);
  if (first && !first.partial) return first;
  const wide = await streetSearch(S, a, b, d, car ? 2 : 3, car).catch(() => null);
  // Un rodeo enorme suele indicar un cruce que falta en el callejero (grandes avenidas):
  // entonces se sigue por calles hasta donde se puede y el último cruce va directo
  if (wide && !wide.partial && wide.m <= d * 2.5 + 150) return wide;
  return first ?? (wide && !wide.partial ? wide : null);
}
async function streetSearch(S, a, b, d, grow, car = false) {
  // A pie se evitan autovías y túneles; en coche, al contrario, se prefieren las vías rápidas
  const wOf = (name) => (AVOID.test(name) ? (car ? 0.7 : 4) : 1);
  const pad = Math.max(220, d * (d > 4000 ? 0.18 : 0.3)) * grow, lat0 = (a.lat + b.lat) / 2;
  const dLon = pad / mLon(lat0), dLat = pad / M_LAT;
  const extent = { type: "extent", xmin: Math.min(a.lon, b.lon) - dLon, xmax: Math.max(a.lon, b.lon) + dLon, ymin: Math.min(a.lat, b.lat) - dLat, ymax: Math.max(a.lat, b.lat) + dLat, spatialReference: { wkid: 4326 } };
  const feats = [];
  for (let start = 0; ; start += 2000) {
    const q = S.L.createQuery();
    Object.assign(q, { geometry: extent, spatialRelationship: "intersects", outFields: [S.name], returnGeometry: true, outSpatialReference: { wkid: 4326 }, start, num: 2000, where: "1=1" });
    if (d > 4000) q.maxAllowableOffset = 0.00004; // tramos largos: geometría simplificada (≈4 m)
    const r = await S.L.queryFeatures(q);
    feats.push(...r.features);
    if (!r.exceededTransferLimit || feats.length >= (car ? 34000 : 24000)) break;
  }
  if (!feats.length) return null;
  // Grafo: nodos en los extremos de cada tramo (los tramos se cortan en los cruces)
  const key = (p) => `${p[0].toFixed(6)},${p[1].toFixed(6)}`;
  const pt = (p) => ({ lon: p[0], lat: p[1] });
  const len = (path) => { let s = 0; for (let i = 1; i < path.length; i++) s += dist(pt(path[i - 1]), pt(path[i])); return s; };
  const adj = new Map(), coordOf = new Map();
  const add = (k1, k2, w, m, coords, name) => { if (!adj.has(k1)) adj.set(k1, []); adj.get(k1).push({ to: k2, w, m, coords, name }); };
  const paths = [];
  for (const f of feats) {
    const name = nice(f.attributes?.[S.name] ?? "");
    for (const p of f.geometry?.paths ?? []) {
      if (p.length < 2) continue;
      const k0 = key(p[0]), k1 = key(p.at(-1)), m = len(p), w = m * wOf(name);
      coordOf.set(k0, p[0]); coordOf.set(k1, p.at(-1));
      add(k0, k1, w, m, p, name);
      add(k1, k0, w, m, [...p].reverse(), name);
      paths.push({ p, name });
    }
  }
  // Enganche de los puntos al tramo más cercano (se parte el tramo en ese punto)
  const snap = (q) => {
    let best = null;
    for (const s of paths) {
      const p = s.p;
      for (let i = 1; i < p.length; i++) {
        const A = pt(p[i - 1]), B = pt(p[i]);
        const kx = mLon(q.lat), ax = (A.lon - q.lon) * kx, ay = (A.lat - q.lat) * M_LAT, bx = (B.lon - q.lon) * kx, by = (B.lat - q.lat) * M_LAT;
        const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
        const t = L2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2)) : 0;
        const px = ax + t * dx, py = ay + t * dy, dd = Math.hypot(px, py);
        if (!best || dd < best.d) best = { d: dd, s, i, P: [A.lon + t * (B.lon - A.lon), A.lat + t * (B.lat - A.lat)] };
      }
    }
    return best;
  };
  const sa = snap(a), sb = snap(b);
  if (!sa || !sb || sa.d > 400 || sb.d > 400) return null;
  const hook = (sn, id) => {
    const p = sn.s.p, before = [sn.P, ...p.slice(0, sn.i).reverse()], after = [sn.P, ...p.slice(sn.i)];
    coordOf.set(id, sn.P);
    const k0 = key(p[0]), k1 = key(p.at(-1)), w = wOf(sn.s.name);
    add(id, k0, len(before) * w, len(before), before, sn.s.name); add(k0, id, len(before) * w, len(before), [...before].reverse(), sn.s.name);
    add(id, k1, len(after) * w, len(after), after, sn.s.name); add(k1, id, len(after) * w, len(after), [...after].reverse(), sn.s.name);
  };
  hook(sa, "A"); hook(sb, "B");
  if (sa.s === sb.s) { // mismo tramo: camino directo por él
    const p = sa.s.p, [i, j] = sa.i <= sb.i ? [sa, sb] : [sb, sa];
    const mid = [i.P, ...p.slice(i.i, j.i), j.P], co = sa.i <= sb.i ? mid : [...mid].reverse();
    add("A", "B", len(co), len(co), co, sa.s.name);
  }
  // A* hasta B
  const goal = pt(sb.P);
  const g = new Map([["A", 0]]), prev = new Map(), heap = new Heap();
  heap.push({ c: dist(a, goal), k: "A" });
  while (heap.size) {
    const { k } = heap.pop();
    if (k === "B") break;
    for (const e of adj.get(k) ?? []) {
      const c = g.get(k) + e.w;
      if (c < (g.get(e.to) ?? Infinity)) { g.set(e.to, c); prev.set(e.to, { from: k, e }); heap.push({ c: c + dist(pt(coordOf.get(e.to)), goal), k: e.to }); }
    }
  }
  let endKey = "B", partial = false;
  if (!prev.has("B")) {
    let bestK = null, bestD = Infinity;
    for (const k of prev.keys()) { const dd = dist(pt(coordOf.get(k)), goal); if (dd < bestD) { bestD = dd; bestK = k; } }
    if (!bestK || bestD > d * 0.6) return null;
    endKey = bestK; partial = true;
  }
  const chain = [];
  for (let k = endKey; k !== "A"; k = prev.get(k).from) chain.unshift(prev.get(k).e);
  const coords = [[a.lon, a.lat]];
  const streets = [];
  let m = sa.d + sb.d;
  for (const e of chain) {
    coords.push(...e.coords);
    m += e.m;
    const last = streets.at(-1);
    if (last && last.name === e.name) last.m += e.m; else streets.push({ name: e.name, m: e.m });
  }
  if (partial) { const last = coords.at(-1); m += dist(pt(last), b) - sb.d; }
  coords.push([b.lon, b.lat]);
  // Si el rodeo es absurdo (callejero incompleto en la zona), mejor la línea recta
  if (m > d * 4 + 400) return null;
  return { coords, m, streets: streets.filter((s) => s.name), partial };
}
/** «por Calle Mayor y Calle de Toledo» (las calles con más recorrido, en orden). */
function viaTxt(streets, longest = false) {
  if (!streets?.length) return "";
  const main = streets.filter((s) => s.m >= 60);
  let names = [];
  for (const s of (main.length ? main : streets)) if (!names.includes(s.name)) names.push(s.name);
  if (longest && names.length > 3) {
    // Trayectos largos (coche): las tres vías con más recorrido, en el orden en que se toman
    const len = new Map();
    for (const s of streets) len.set(s.name, (len.get(s.name) ?? 0) + s.m);
    const keep = new Set([...names].sort((x, y) => len.get(y) - len.get(x)).slice(0, 3));
    names = names.filter((n) => keep.has(n));
  }
  const top = names.slice(0, 3);
  return top.length ? ` por ${top.length > 1 ? `${top.slice(0, -1).join(", ")} y ${top.at(-1)}` : top[0]}` : "";
}

// -------------------------------------------------------------------------
// Red viaria de la Comunidad (servicio de ArcGIS Online con las vías de
// OpenStreetMap): para el coche y para los tramos a pie fuera de la capital,
// donde no llega el callejero municipal.
//   · En coche respeta los sentidos de circulación y prefiere las vías
//     rápidas (el coste es el tiempo según el tipo de vía).
//   · Sólo se piden las vías de una zona redondeada (rejilla de ~1 km), nunca
//     un punto exacto.
// -------------------------------------------------------------------------
const ROAD_KMH = { motorway: 95, motorway_link: 45, trunk: 75, trunk_link: 40, primary: 42, primary_link: 30, secondary: 36, secondary_link: 28, tertiary: 30, tertiary_link: 25, unclassified: 24, residential: 20, living_street: 9, service: 10 };
const ROAD_MAJOR = ["motorway", "motorway_link", "trunk", "trunk_link", "primary", "primary_link", "secondary", "secondary_link"];
const ROAD_CAR = Object.keys(ROAD_KMH);
const ROAD_FOOT = ["primary", "primary_link", "secondary", "secondary_link", "tertiary", "tertiary_link", "unclassified", "residential", "living_street", "service", "pedestrian", "footway", "path", "steps", "cycleway", "track"];
const FAST = new Set(["motorway", "motorway_link", "trunk", "trunk_link"]);
/**
 * Red viaria: la capa de la propia escena (localizada por su título, como el
 * callejero municipal) y, si no está en la escena, la dirección de conf.json.
 */
let ROADS;
function roadsCfg(ctx) {
  if (ROADS !== undefined) return ROADS;
  const c = ctx.conf.transport?.roads ?? {};
  if (c.enabled === false) return (ROADS = null);
  const L = ctx.map?.allLayers?.find((l) => l.type === "feature" && l.title === (c.layerTitle ?? "OpenStreetMap Highways for Europe"));
  const fromScene = L?.url ? `${String(L.url).replace(/\/+$/, "")}${L.layerId != null && !/\/\d+$/.test(L.url) ? `/${L.layerId}` : ""}` : null;
  const url = fromScene ?? c.url ?? null;
  return (ROADS = url ? { ...c, url } : null);
}

async function roadFeatures(cfg, classes, z, cap = 8000) {
  const out = [];
  for (let offset = 0; out.length < cap; ) {
    const p = new URLSearchParams({
      f: "json", where: `highway IN (${classes.map((c) => `'${c}'`).join(",")})`, outFields: "highway,name,ref,oneway,junction",
      geometry: `${z.xmin},${z.ymin},${z.xmax},${z.ymax}`, geometryType: "esriGeometryEnvelope", inSR: "4326", spatialRel: "esriSpatialRelIntersects",
      outSR: "4326", geometryPrecision: "6", returnGeometry: "true", resultOffset: String(offset), resultRecordCount: "2000",
    });
    // Tope de tiempo por petición: si el servicio va lento se renuncia (y se usa el callejero o la recta)
    const j = await getJson(`${cfg.url}/query?${p}`, { signal: AbortSignal.timeout(cfg.timeoutMs ?? 12000) });
    if (j.error) throw new Error(j.error.message ?? "Red viaria no disponible");
    out.push(...(j.features ?? []));
    if (!j.exceededTransferLimit || !j.features?.length) break;
    offset += j.features.length;
  }
  return out;
}
/**
 * Vías de un corredor entre dos puntos, pedidas por teselas de una rejilla fija
 * y todas a la vez: el servicio responde rápido a zonas pequeñas y muy lento a
 * una grande paginada (y las teselas, al ser siempre las mismas, se reutilizan
 * desde la caché del navegador).
 */
async function roadCorridor(cfg, classes, a, b, pad) {
  const cell = 0.05, lat0 = (a.lat + b.lat) / 2, kx = mLon(lat0);
  const box = boxOf(a, b, pad);
  const ax = a.lon * kx, ay = a.lat * M_LAT, bx = b.lon * kx, by = b.lat * M_LAT, dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1;
  const half = Math.hypot(cell * kx, cell * M_LAT) / 2;
  const jobs = [];
  for (let x = Math.floor(box.xmin / cell); x * cell < box.xmax; x++) for (let y = Math.floor(box.ymin / cell); y * cell < box.ymax; y++) {
    // Sólo las teselas que tocan el corredor (no todo el rectángulo que lo envuelve)
    const cx = (x + 0.5) * cell * kx, cy = (y + 0.5) * cell * M_LAT;
    const t = Math.max(0, Math.min(1, ((cx - ax) * dx + (cy - ay) * dy) / L2));
    if (Math.hypot(cx - (ax + t * dx), cy - (ay + t * dy)) > pad + half) continue;
    jobs.push(roadFeatures(cfg, classes, { xmin: +(x * cell).toFixed(2), ymin: +(y * cell).toFixed(2), xmax: +((x + 1) * cell).toFixed(2), ymax: +((y + 1) * cell).toFixed(2) }));
  }
  return (await Promise.all(jobs)).flat();
}
/** Vías de una zona amplia alrededor de un punto, también por teselas. */
async function roadAround(cfg, classes, p, meters) {
  const cell = 0.05, dLon = meters / mLon(p.lat), dLat = meters / M_LAT, jobs = [];
  for (let x = Math.floor((p.lon - dLon) / cell); x * cell < p.lon + dLon; x++) for (let y = Math.floor((p.lat - dLat) / cell); y * cell < p.lat + dLat; y++)
    jobs.push(roadFeatures(cfg, classes, { xmin: +(x * cell).toFixed(2), ymin: +(y * cell).toFixed(2), xmax: +((x + 1) * cell).toFixed(2), ymax: +((y + 1) * cell).toFixed(2) }));
  return (await Promise.all(jobs)).flat();
}
const boxOf = (a, b, pad) => {
  const lat0 = (a.lat + b.lat) / 2, dLon = pad / mLon(lat0), dLat = pad / M_LAT, g = 0.01;
  const lo = (v) => +(Math.floor(v / g) * g).toFixed(2), hi = (v) => +(Math.ceil(v / g) * g).toFixed(2);
  return { xmin: lo(Math.min(a.lon, b.lon) - dLon), ymin: lo(Math.min(a.lat, b.lat) - dLat), xmax: hi(Math.max(a.lon, b.lon) + dLon), ymax: hi(Math.max(a.lat, b.lat) + dLat) };
};

/** Identidad de una vía (la misma puede llegar en dos teselas): extremos y número de vértices. */
const featKey = (f) => { const p = f.geometry?.paths?.[0] ?? []; return `${p[0]}|${p.at(-1)}|${p.length}|${f.geometry?.paths?.length ?? 0}`; };

/** Camino por la red viaria regional: { coords, m, min, streets, osm } o null. */
async function roadPath(ctx, a, b, { car = false, max = car ? 70000 : 2600 } = {}) {
  const cfg = roadsCfg(ctx);
  const d = dist(a, b);
  if (!cfg || d < 35 || d > max) return null;
  let feats;
  if (!car) feats = await roadFeatures(cfg, ROAD_FOOT, boxOf(a, b, Math.max(250, d * 0.35)));
  else if (d <= 3500) feats = await roadFeatures(cfg, ROAD_CAR, boxOf(a, b, Math.max(500, d * 0.35)));
  else {
    // Trayecto largo: vías principales en todo el corredor, las secundarias de barrio o de pueblo
    // (terciarias) sólo en el entorno de cada extremo y todas las calles sólo junto a cada uno
    const near = d <= 8000;
    const parts = await Promise.all([
      roadCorridor(cfg, near ? [...ROAD_MAJOR, "tertiary", "tertiary_link"] : ROAD_MAJOR, a, b, Math.max(1500, d * 0.22)),
      roadFeatures(cfg, ROAD_CAR, zoneOf(a, 900)), roadFeatures(cfg, ROAD_CAR, zoneOf(b, 900)),
      ...(near ? [] : [a, b].map((q) => roadAround(cfg, ["tertiary", "tertiary_link", "unclassified"], q, 3500))),
    ]);
    const seen = new Set();
    feats = parts.flat().filter((f) => { const id = featKey(f); if (seen.has(id)) return false; seen.add(id); return true; });
  }
  const key = (p) => `${p[0].toFixed(6)},${p[1].toFixed(6)}`;
  const pt = (p) => ({ lon: p[0], lat: p[1] });
  // Un extremo lejos de cualquier vía (un punto marcado en el campo, un parque…): se amplía
  // la zona de ese extremo hasta dar con la vía más cercana; el enlace hasta ella va directo
  const SNAP = car ? 3500 : 500;
  if (car) {
    const off = (q) => !feats.some((f) => !FAST.has(f.attributes.highway) && (f.geometry?.paths ?? []).some((path) => path.some((v) => Math.abs(v[1] - q.lat) < 0.006 && dist(pt(v), q) < 600)));
    const far = [a, b].filter(off);
    if (far.length) {
      const extra = (await Promise.all(far.map((q) => roadAround(cfg, ROAD_CAR, q, SNAP)))).flat();
      const seen = new Set(feats.map(featKey));
      for (const f of extra) { const id = featKey(f); if (!seen.has(id)) { seen.add(id); feats.push(f); } }
    }
  }
  if (!feats.length) return null;
  const wLon = (SNAP * 1.1) / mLon(a.lat), wLat = (SNAP * 1.1) / M_LAT;
  // 1) Cruces: vértices compartidos por más de una vía; y el vértice más cercano a cada extremo
  const uses = new Map();
  const ways = [];
  let sa = null, sb = null;
  for (const f of feats) {
    const at = f.attributes, hw = at.highway;
    for (const path of f.geometry?.paths ?? []) {
      if (path.length < 2) continue;
      ways.push({ path, at });
      const snapOk = !car || !FAST.has(hw); // no se «sale» ni se «llega» desde una autovía
      for (let i = 0; i < path.length; i++) {
        const k = key(path[i]);
        uses.set(k, (uses.get(k) ?? 0) + (i === 0 || i === path.length - 1 ? 2 : 1));
        if (!snapOk) continue;
        const q = pt(path[i]);
        // primer filtro barato en grados antes de medir
        if (Math.abs(q.lon - a.lon) < wLon && Math.abs(q.lat - a.lat) < wLat) { const dd = dist(q, a); if (!sa || dd < sa.d) sa = { d: dd, k, p: path[i] }; }
        if (Math.abs(q.lon - b.lon) < wLon && Math.abs(q.lat - b.lat) < wLat) { const dd = dist(q, b); if (!sb || dd < sb.d) sb = { d: dd, k, p: path[i] }; }
      }
    }
  }
  if (!sa || !sb || sa.d > SNAP || sb.d > SNAP) return null;
  uses.set(sa.k, 9); uses.set(sb.k, 9);
  // 2) Grafo: un arco por cada trozo de vía entre dos cruces
  const adj = new Map(), coordOf = new Map();
  const add = (k1, k2, w, m, coords, name) => { if (!adj.has(k1)) adj.set(k1, []); adj.get(k1).push({ to: k2, w, m, coords, name }); };
  for (const { path, at } of ways) {
    const hw = at.highway, ow = String(at.oneway ?? "").toLowerCase();
    const fwd = !car || ow !== "-1", back = !car || (ow === "-1" || !(ow === "yes" || ow === "true" || ow === "1" || at.junction === "roundabout" || hw === "motorway"));
    const speed = car ? ((ROAD_KMH[hw] ?? 20) * 1000) / 60 : WALK / (hw === "steps" ? 1.6 : 1);
    const name = nice(at.name ?? "") || (at.ref ? String(at.ref).split(";")[0] : "");
    let start = 0, m = 0;
    for (let i = 1; i < path.length; i++) {
      m += dist(pt(path[i - 1]), pt(path[i]));
      if (i < path.length - 1 && (uses.get(key(path[i])) ?? 0) < 2) continue;
      const k0 = key(path[start]), k1 = key(path[i]), co = path.slice(start, i + 1), w = m / speed;
      coordOf.set(k0, path[start]); coordOf.set(k1, path[i]);
      if (k0 !== k1) { if (fwd) add(k0, k1, w, m, co, name); if (back) add(k1, k0, w, m, [...co].reverse(), name); }
      start = i; m = 0;
    }
  }
  // 3) A* por tiempo
  const vmax = car ? (95 * 1000) / 60 : WALK, goal = pt(sb.p);
  const search = (startK, startP) => {
    const g = new Map([[startK, 0]]), prev = new Map(), heap = new Heap();
    heap.push({ c: dist(pt(startP), goal) / vmax, k: startK });
    while (heap.size) {
      const { c, k } = heap.pop();
      if (k === sb.k) break;
      const gk = g.get(k);
      if (c - dist(pt(coordOf.get(k) ?? startP), goal) / vmax > gk + 1e-9) continue;
      for (const e of adj.get(k) ?? []) {
        const c2 = gk + e.w;
        if (c2 < (g.get(e.to) ?? Infinity)) { g.set(e.to, c2); prev.set(e.to, { from: k, e }); heap.push({ c: c2 + dist(pt(coordOf.get(e.to)), goal) / vmax, k: e.to }); }
      }
    }
    return { g, prev };
  };
  let res = search(sa.k, sa.p);
  // La vía más cercana a la salida puede ser un tramo suelto (un camino o un acceso sin
  // conexión): se prueba desde el siguiente cruce más cercano que no pertenezca a ese trozo
  const dead = new Set();
  for (let tries = 0; tries < 4 && sa.k !== sb.k && !res.prev.has(sb.k) && res.g.size < 400; tries++) {
    for (const k of res.g.keys()) dead.add(k);
    let alt = null;
    for (const [k, v] of coordOf) { if (dead.has(k) || !adj.has(k)) continue; const dd = dist(pt(v), a); if (dd <= SNAP && (!alt || dd < alt.d)) alt = { d: dd, k, p: v }; }
    if (!alt) break;
    sa = alt;
    res = search(sa.k, sa.p);
  }
  const { prev } = res;
  let endK = sb.k, endD = sb.d;
  if (sa.k !== sb.k && !prev.has(sb.k)) {
    // No se llega justo al destino (acceso sin conexión, sentido único…): hasta el cruce alcanzado más cercano
    let near = null;
    for (const k of prev.keys()) { const dd = dist(pt(coordOf.get(k)), b); if (!near || dd < near.d) near = { d: dd, k }; }
    if (!near || near.d > (car ? 2500 : 400)) return null;
    endK = near.k; endD = near.d;
  }
  const chain = [];
  for (let k = endK; k !== sa.k; k = prev.get(k).from) chain.unshift(prev.get(k).e);
  const coords = [[a.lon, a.lat]], streets = [];
  let m = sa.d + endD, min = car ? (sa.d + endD) / ((15 * 1000) / 60) : (sa.d + endD) / WALK;
  for (const e of chain) {
    coords.push(...e.coords); m += e.m; min += e.w;
    const last = streets.at(-1);
    if (last && last.name === e.name) last.m += e.m; else streets.push({ name: e.name, m: e.m });
  }
  coords.push([b.lon, b.lat]);
  if (m > d * 4 + 800) return null;
  // En coche: semáforos, cruces e incorporaciones (tiempo orientativo, sin tráfico)
  return { coords, m, min: car ? min * 1.25 + 1 : min, streets: streets.filter((x) => x.name), partial: false, osm: true };
}

// -------------------------------------------------------------------------
// Escena: trayecto con estética de plano de transporte
// -------------------------------------------------------------------------
let layer = null, pins = null, trail = null, pulse = null, trailTok = 0;
function clearScene(ctx) {
  trailTok++;
  hlGraphics = [];
  trail?.remove(); trail = null;
  pulse?.remove(); pulse = null;
  if (layer) { ctx.map.remove(layer); layer = null; }
  if (pins) { ctx.map.remove(pins); pins = null; }
}

/**
 * Destellos de luz que recorren el trayecto en el sentido de la marcha
 * (cada tramo con su color). segs: [{ coords: [[lon, lat]…], color: [r, g, b] }] en orden.
 */
async function startTrail(ctx, segs) {
  const tok = ++trailTok;
  trail?.remove(); trail = null;
  let total = 0;
  for (const sg of segs) for (let i = 1; i < sg.coords.length; i++) total += dist({ lon: sg.coords[i - 1][0], lat: sg.coords[i - 1][1] }, { lon: sg.coords[i][0], lat: sg.coords[i][1] });
  if (total < 20) return;
  const step = Math.max(3, Math.min(14, total / 1400));
  const pts = [];
  for (const sg of segs) {
    for (let i = 1; i < sg.coords.length; i++) {
      const a = { lon: sg.coords[i - 1][0], lat: sg.coords[i - 1][1] }, b = { lon: sg.coords[i][0], lat: sg.coords[i][1] };
      const n = Math.max(1, Math.ceil(dist(a, b) / step));
      for (let k = 0; k < n; k++) pts.push({ lon: a.lon + ((b.lon - a.lon) * k) / n, lat: a.lat + ((b.lat - a.lat) * k) / n, color: sg.color });
    }
    const last = sg.coords.at(-1);
    pts.push({ lon: last[0], lat: last[1], color: sg.color });
  }
  try {
    const Multipoint = await $arcgis.import("@arcgis/core/geometry/Multipoint.js");
    for (let i = 0; i < pts.length; i += 2500) {
      const chunk = pts.slice(i, i + 2500);
      const r = await ctx.map.ground.queryElevation(new Multipoint({ points: chunk.map((q) => [q.lon, q.lat]), spatialReference: { wkid: 4326 } }));
      r.geometry.points.forEach((q, j) => { chunk[j].z = (q[2] ?? 650) + 3; });
    }
  } catch { for (const q of pts) q.z ??= 653; }
  if (tok !== trailTok) return;
  // Destellos proporcionados a la longitud del trayecto (unos 6–10 a la vez, deslizándose con calma)
  const period = Math.max(60, Math.min(900, total / 8));
  const c = await createStreaks(ctx.view, pts, { px: 2.2, period, speed: period * 0.35, len: 0.3 }).catch((e) => { console.warn("[cómo llegar] destellos", e); return null; });
  if (tok !== trailTok) { c?.remove(); return; }
  trail = c;
}

/** Aro animado que rodea la actividad de destino (sigue a la cámara). */
async function pulseAt(ctx, p) {
  pulse?.remove(); pulse = null;
  const host = document.getElementById("sceneContainer");
  if (!host) return;
  const ring = el("div", "trv-pulse", null, { "aria-hidden": "true" });
  ring.append(el("i"), el("i"), el("i"));
  ring.style.display = "none";
  host.append(ring);
  const handle = { remove() { this.h?.remove(); ring.remove(); } };
  pulse = handle;
  const [Point, reactiveUtils] = await $arcgis.import(["@arcgis/core/geometry/Point.js", "@arcgis/core/core/reactiveUtils.js"]);
  let z = 650;
  try { const r = await ctx.map.ground.queryElevation(new Point({ longitude: p.lon, latitude: p.lat, spatialReference: { wkid: 4326 } })); z = r.geometry.z ?? z; } catch { /* cota por defecto */ }
  if (pulse !== handle) return;
  const P = new Point({ longitude: p.lon, latitude: p.lat, z, spatialReference: { wkid: 4326 } });
  const place = () => {
    const sc = ctx.view.toScreen(P);
    if (!sc) { ring.style.display = "none"; return; }
    ring.style.display = "";
    ring.style.transform = `translate(${sc.x}px, ${sc.y}px)`;
  };
  handle.h = reactiveUtils.watch(() => [ctx.view.camera, ctx.view.size], place, { initial: true });
}
/** Ordena las piezas de una línea en el sentido de la marcha desde un punto. */
function orient(paths, start) {
  const out = [];
  let cur = start;
  for (const pth of paths) {
    if (!pth.length) continue;
    const a = { lon: pth[0][0], lat: pth[0][1] }, b = { lon: pth.at(-1)[0], lat: pth.at(-1)[1] };
    const seg = dist(a, cur) <= dist(b, cur) ? pth : [...pth].reverse();
    out.push(...seg);
    cur = { lon: seg.at(-1)[0], lat: seg.at(-1)[1] };
  }
  return out;
}
const WALK_RGB = [60, 242, 196], BIKE_RGB = [0, 160, 227], CAR_RGB = [52, 199, 89];
const rgb = (hex) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
const svgUri = (s) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(s)}`;
/**
 * Marcador de salida en 3D (primitivas del SDK, con volumen y sombreado):
 * disco en el suelo, cono invertido y esfera, a escala del trayecto.
 */
function originMarker(Graphic, p, h) {
  const g = (z, layer) => new Graphic({ geometry: { type: "point", longitude: p.lon, latitude: p.lat, z, spatialReference: { wkid: 4326 } }, symbol: { type: "point-3d", symbolLayers: [layer] } });
  return [
    g(0, { type: "object", resource: { primitive: "cylinder" }, width: h * 0.9, depth: h * 0.9, height: 0.6, anchor: "bottom", material: { color: [60, 242, 196, 0.32] } }),
    g(0, { type: "object", resource: { primitive: "inverted-cone" }, width: h * 0.34, depth: h * 0.34, height: h, anchor: "bottom", material: { color: [15, 184, 148, 1] } }),
    g(h, { type: "object", resource: { primitive: "sphere" }, width: h * 0.56, depth: h * 0.56, height: h * 0.56, anchor: "center", material: { color: [60, 242, 196, 1] } }),
  ];
}
function textAt(Graphic, p, z, text, size = 11) {
  return new Graphic({
    geometry: { type: "point", longitude: p.lon, latitude: p.lat, z, spatialReference: { wkid: 4326 } },
    symbol: { type: "point-3d", symbolLayers: [{ type: "text", text, size, material: { color: [255, 255, 255, 1] }, background: { color: [11, 18, 32, 0.92] }, font: { family: "Inter", weight: "bold" } }], verticalOffset: { screenLength: 18, maxWorldLength: 120, minWorldLength: 4 } },
  });
}
const stationSvg = (hex) => svgUri(`<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><circle cx="20" cy="20" r="15" fill="#fff" stroke="${hex}" stroke-width="7"/><circle cx="20" cy="20" r="15" fill="none" stroke="#0B1220" stroke-width="1" stroke-opacity=".5"/></svg>`);

async function drawTrip(ctx, legs, origin, dest, originLabel) {
  clearScene(ctx);
  const [GraphicsLayer, Graphic, Extent] = await $arcgis.import(["@arcgis/core/layers/GraphicsLayer.js", "@arcgis/core/Graphic.js", "@arcgis/core/geometry/Extent.js"]);
  layer = new GraphicsLayer({ title: "Cómo llegar", listMode: "hide", elevationInfo: { mode: "on-the-ground" } });
  // Marcadores y etiquetas en una capa propia sobre la escena: así se elevan con su línea de llamada
  pins = new GraphicsLayer({ title: "Cómo llegar · marcadores", listMode: "hide", elevationInfo: { mode: "relative-to-scene" } });
  ctx.map.addMany([layer, pins]);
  const all = [];
  const line = (paths, color, width, style = "solid") => layer.add(new Graphic({
    geometry: { type: "polyline", paths, spatialReference: { wkid: 4326 } },
    symbol: { type: "simple-line", color, width, cap: "round", join: "round", style },
  }));
  const label = (p, text, size = 10.5, lift = 62) => pins.add(new Graphic({
    geometry: { type: "point", longitude: p.lon, latitude: p.lat, spatialReference: { wkid: 4326 } },
    symbol: {
      type: "point-3d",
      symbolLayers: [{ type: "text", text, size, material: { color: [255, 255, 255, 1] }, background: { color: [11, 18, 32, 0.92] }, font: { family: "Inter", weight: "bold" } }],
      verticalOffset: { screenLength: lift, maxWorldLength: 400, minWorldLength: 30 },
    },
  }));
  const icon3d = (p, href, size, offset = 0, callout = false) => pins.add(new Graphic({
    geometry: { type: "point", longitude: p.lon, latitude: p.lat, spatialReference: { wkid: 4326 } },
    symbol: {
      type: "point-3d",
      symbolLayers: [{ type: "icon", resource: { href }, size, anchor: offset ? "bottom" : "center" }],
      ...(offset ? { verticalOffset: { screenLength: offset, maxWorldLength: 300, minWorldLength: 10 } } : {}),
      ...(callout ? { callout: { type: "line", size: 1.5, color: [255, 255, 255, 0.85], border: { color: [11, 18, 32, 0.6] } } } : {}),
    },
  }));
  // Tramos: un único trazo continuo por tramo y el mismo grosor en todos los modos
  // (las piezas sueltas de cada línea se unían con solapes que engordaban la ruta)
  for (const l of legs) {
    if (l.type === "ride") {
      const co = orient(l.paths, l.from);
      l._co = co; l._rgb = rgb(l.it.look.color);
      line([co], [11, 18, 32, 0.6], 6);            // contorno oscuro fino
      line([co], [...rgb(l.it.look.color), 1], 3.2); // color oficial de la línea
      all.push(...co);
    } else {
      const co = l.street?.coords ?? [[l.from.lon, l.from.lat], [l.to.lon, l.to.lat]];
      l._co = co; l._rgb = l.type === "bike" ? BIKE_RGB : l.type === "car" ? CAR_RGB : WALK_RGB;
      if (l.type === "car") { line([co], [11, 18, 32, 0.6], 6); line([co], [...CAR_RGB, 1], 3.2); }
      else {
        line([co], [11, 18, 32, 0.55], 5);
        line([co], l.type === "bike" ? [...BIKE_RGB, 1] : [60, 242, 196, 1], 2.6, l.type === "bike" ? "short-dash" : "dot");
      }
      all.push(...co);
    }
  }
  // Estaciones de subida, transbordo y bajada
  // (sin etiqueta si coinciden con la salida o el destino: ya se nombran allí)
  const busy = (p) => dist(p, origin) < 400 || dist(p, dest) < 400;
  for (const l of legs.filter((x) => x.type === "ride")) {
    for (const s of [l.from, l.to]) icon3d(s, stationSvg(l.it.look.color), 18);
    if (!busy(l.from)) label(l.from, `${l.it.m.name} ${l.it.look.label} · ${l.from.name}`, 9.5, 34);
    if (!busy(l.to)) label(l.to, l.to.name, 9.5, 34);
  }
  // Salida y destino (con la línea o el modo con el que se empieza)
  const firstRide = legs.find((x) => x.type === "ride");
  const h = Math.max(10, Math.min(32, dist(origin, dest) / 120));
  pins.addMany(originMarker(Graphic, origin, h));
  pins.add(textAt(Graphic, origin, h * 1.35, `Salida · ${originLabel}${firstRide && dist(firstRide.from, origin) < 400 ? ` · ${firstRide.it.m.name} ${firstRide.it.look.label}` : ""}`, 11.5));
  // Destellos en el sentido de la marcha (cada tramo con su color) y ondas en el destino
  const segs = [];
  let cur = { lon: origin.lon, lat: origin.lat };
  for (const l of legs) {
    if (l.type === "ride") {
      const co = orient(l.paths, cur);
      if (co.length > 1) { segs.push({ coords: co, color: rgb(l.it.look.color) }); cur = { lon: co.at(-1)[0], lat: co.at(-1)[1] }; }
    } else {
      const co = l.street?.coords ?? [[l.from.lon, l.from.lat], [l.to.lon, l.to.lat]];
      segs.push({ coords: co, color: l.type === "bike" ? BIKE_RGB : l.type === "car" ? CAR_RGB : WALK_RGB });
      cur = { lon: co.at(-1)[0], lat: co.at(-1)[1] };
    }
  }
  startTrail(ctx, segs);
  pulseAt(ctx, dest);
  label(dest, `Destino · ${dest.r.title.length > 34 ? `${dest.r.title.slice(0, 33)}…` : dest.r.title}`, 11.5, 64);
  all.push([origin.lon, origin.lat], [dest.lon, dest.lat]);
  const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
  const pad = 0.0012;
  focusExtent(ctx, new Extent({ xmin: Math.min(...xs) - pad, xmax: Math.max(...xs) + pad, ymin: Math.min(...ys) - pad, ymax: Math.max(...ys) + pad, spatialReference: { wkid: 4326 } }));
}

/**
 * Destaca un tramo del itinerario: halo suave de su color bajo el trazo y
 * acercamiento sin perder de vista el contexto. Sin tramo, se quita.
 */
let hlGraphics = [];
async function highlightLeg(ctx, l) {
  if (layer && hlGraphics.length) layer.removeMany(hlGraphics);
  hlGraphics = [];
  if (!l?._co || !layer) return;
  const [Graphic, Extent] = await $arcgis.import(["@arcgis/core/Graphic.js", "@arcgis/core/geometry/Extent.js"]);
  const g = (color, width, style = "solid") => new Graphic({ geometry: { type: "polyline", paths: [l._co], spatialReference: { wkid: 4326 } }, symbol: { type: "simple-line", color, width, cap: "round", join: "round", style } });
  const walk = l.type !== "ride" && l.type !== "car";
  hlGraphics = [g([...l._rgb, 0.28], 16), g([...l._rgb, 0.45], 10), g([255, 255, 255, 0.95], walk ? 3 : 4.4, walk ? "dot" : "solid"), g([...l._rgb, 1], walk ? 2.4 : 3, walk ? "dot" : "solid")];
  layer.addMany(hlGraphics);
  const xs = l._co.map((q) => q[0]), ys = l._co.map((q) => q[1]), pad = 0.0015;
  focusExtent(ctx, new Extent({ xmin: Math.min(...xs) - pad, xmax: Math.max(...xs) + pad, ymin: Math.min(...ys) - pad, ymax: Math.max(...ys) + pad, spatialReference: { wkid: 4326 } }));
}

/** Entorno de la actividad en la escena: estaciones y paradas cercanas. */
let focusGraphics = [];
async function drawAround(ctx, dest, items) {
  clearScene(ctx);
  const [GraphicsLayer, Graphic, Extent] = await $arcgis.import(["@arcgis/core/layers/GraphicsLayer.js", "@arcgis/core/Graphic.js", "@arcgis/core/geometry/Extent.js"]);
  layer = new GraphicsLayer({ title: "Cómo llegar", listMode: "hide", elevationInfo: { mode: "on-the-ground" } });
  // Marcadores y etiquetas en una capa propia sobre la escena: así se elevan con su línea de llamada
  pins = new GraphicsLayer({ title: "Cómo llegar · marcadores", listMode: "hide", elevationInfo: { mode: "relative-to-scene" } });
  ctx.map.addMany([layer, pins]);
  focusGraphics = [];
  for (const it of items) {
    pins.add(new Graphic({
      geometry: { type: "point", longitude: it.p.lon, latitude: it.p.lat, spatialReference: { wkid: 4326 } },
      symbol: { type: "point-3d", symbolLayers: [{ type: "icon", resource: { href: stationSvg(it.color) }, size: it.rail ? 15 : 11 }] },
    }));
    if (it.rail) pins.add(new Graphic({
      geometry: { type: "point", longitude: it.p.lon, latitude: it.p.lat, spatialReference: { wkid: 4326 } },
      symbol: { type: "point-3d", symbolLayers: [{ type: "text", text: it.title, size: 9.5, material: { color: [255, 255, 255, 1] }, background: { color: [11, 18, 32, 0.88] }, font: { family: "Inter", weight: "bold" } }], verticalOffset: { screenLength: 30, maxWorldLength: 300, minWorldLength: 20 } },
    }));
  }
  pulseAt(ctx, dest); // el destino es la propia actividad, rodeada por las ondas
  const xs = items.map((i) => i.p.lon).concat(dest.lon), ys = items.map((i) => i.p.lat).concat(dest.lat), pad = 0.001;
  focusExtent(ctx, new Extent({ xmin: Math.min(...xs) - pad, xmax: Math.max(...xs) + pad, ymin: Math.min(...ys) - pad, ymax: Math.max(...ys) + pad, spatialReference: { wkid: 4326 } }));
}

/** Camino por las calles desde la actividad hasta una estación o parada (sobre el entorno). */
async function drawNear(ctx, dest, p, color, label) {
  const [Graphic, Extent] = await $arcgis.import(["@arcgis/core/Graphic.js", "@arcgis/core/geometry/Extent.js"]);
  if (!layer || !pins) return null;
  layer.removeMany(focusGraphics); pins.removeMany(focusGraphics);
  focusGraphics = [];
  const sp = await streetPath(ctx, dest, p).catch(() => null);
  const co = sp?.coords ?? [[dest.lon, dest.lat], [p.lon, p.lat]];
  const add = (g) => { focusGraphics.push(g); (g.geometry.type === "point" ? pins : layer).add(g); };
  add(new Graphic({ geometry: { type: "polyline", paths: [co], spatialReference: { wkid: 4326 } }, symbol: { type: "simple-line", color: [11, 18, 32, 0.65], width: 7, cap: "round", join: "round" } }));
  add(new Graphic({ geometry: { type: "polyline", paths: [co], spatialReference: { wkid: 4326 } }, symbol: { type: "simple-line", color: [60, 242, 196, 1], width: 4.5, cap: "round", join: "round", style: "dot" } }));
  const h = 12;
  for (const g of originMarker(Graphic, p, h)) add(g);
  add(textAt(Graphic, p, h * 1.35, [label, sp ? `${fmtM(sp.m)} por calles` : ""].filter(Boolean).join(" · ") || label, 10.5));
  // Destellos desde la estación hacia la actividad
  startTrail(ctx, [{ coords: [...co].reverse(), color: rgb(color) }]);
  const xs = co.map((q) => q[0]), ys = co.map((q) => q[1]), pad = 0.0012;
  focusExtent(ctx, new Extent({ xmin: Math.min(...xs) - pad, xmax: Math.max(...xs) + pad, ymin: Math.min(...ys) - pad, ymax: Math.max(...ys) + pad, spatialReference: { wkid: 4326 } }));
  return sp;
}

// -------------------------------------------------------------------------
// Apertura desde cualquier componente
// -------------------------------------------------------------------------
let pendingOid = null;
/** Abre «Cómo llegar» para una actividad (ficha, detalle móvil, Descubre…). */
let backPanel = null; // panel desde el que se abrió (para volver a la ficha en móvil)
/** Estaciones de metro, metro ligero y Cercanías más próximas a un punto {lon, lat}. */
export async function nearestRail(ctx, p, { max = 700, k = 2 } = {}) {
  configure(ctx);
  const net = await loadNetwork();
  const seen = new Set();
  return net.list.map((n) => ({ n, d: dist(n, p) })).filter((x) => x.d <= max).sort((a, b) => a.d - b.d)
    .filter((x) => (seen.has(x.n.name) ? false : seen.add(x.n.name))).slice(0, k)
    .map(({ n, d }) => ({ name: n.name, mode: n.mode, d, lines: [...n.lines].map((l) => lineLook(n.mode, l)) }));
}

export async function openTransit(ctx, oid) {
  pendingOid = oid;
  if (ctx.app.activePanel && ctx.app.activePanel !== "transit") backPanel = ctx.app.activePanel;
  // Vista limpia: la ficha flotante se cierra para dejar ver el entorno
  window.dispatchEvent(new CustomEvent("amv:overlay", { detail: "transit" }));
  await ctx.openPanel("transit");
  window.dispatchEvent(new CustomEvent("amv:transit", { detail: { oid } }));
}

// -------------------------------------------------------------------------
// Panel: pestañas «Planificar» (primera) y «Transporte cercano» (estaciones y paradas)
//   Se muestra lo que dicen los datos (líneas, estaciones, accesos, metros
//   por las calles); los tiempos son sólo orientativos y en intervalos.
// -------------------------------------------------------------------------
const ORIGIN_KEY = "amv:trOrigin";
const fmtM = (m) => (m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(1).replace(".", ",")} km`);
/** Intervalo orientativo de 5 en 5 minutos («≈ 25–30 min»). */
const fmtRange = (m) => {
  if (m < 5) return "≈ menos de 5 min";
  const lo = Math.floor(m / 5) * 5, hi = lo + 5;
  if (lo >= 60) return `≈ ${Math.floor(lo / 60)} h ${String(lo % 60).padStart(2, "0")} – ${Math.floor(hi / 60)} h ${String(hi % 60).padStart(2, "0")}`;
  return `≈ ${lo}–${hi} min`;
};

/** Intervalo compacto para la comparativa («25–30 min», «1 h 35–40», «55 min–1 h»). */
const fmtShort = (m) => {
  if (m < 5) return "< 5 min";
  const lo = Math.floor(m / 5) * 5, hi = lo + 5, h = (x) => Math.floor(x / 60), mm = (x) => String(x % 60).padStart(2, "0");
  if (hi <= 60) return `${lo}–${hi} min`;
  if (lo < 60) return `${lo} min–1 h`;
  if (h(lo) === h(hi)) return `${h(lo)} h ${mm(lo)}–${mm(hi)}`;
  return `${h(lo)} h ${mm(lo)}–${h(hi)} h${hi % 60 ? ` ${mm(hi)}` : ""}`;
};

/** Carga animada: un trayecto que se dibuja y una fila esbozada por cada medio. */
function loadingView(modes, title, sub) {
  const box = el("div", "trv-load", null, { role: "status", "aria-live": "polite" });
  const head = el("div", "trv-load__h");
  const route = el("span", "trv-load__route", null, { "aria-hidden": "true" });
  route.append(el("i"), el("i"), el("i"));
  const txt = el("span", "trv-load__txt");
  txt.append(el("b", null, title), el("small", null, sub));
  head.append(route, txt);
  const rows = el("div", "trv-load__rows", null, { "aria-hidden": "true" });
  modes.forEach(([ic], i) => {
    const r = el("div", "trv-load__row");
    r.style.setProperty("--d", `${i * 120}ms`);
    const c = el("span", "trv-load__ic"); c.append(icon(ic));
    const lines = el("span", "trv-load__lines");
    lines.append(el("i"), el("i"));
    r.append(c, lines, el("em"));
    rows.append(r);
  });
  box.append(head, rows);
  return box;
}

export async function mount(root, ctx) {
  await ctx.ready;
  const T = ctx.conf.transport ?? {};
  configure(ctx);
  const data = await getAnalysisData(ctx);
  const wrap = el("div", "tr");
  root.append(wrap);

  const MODES_KEY = "amv:trModes";
  const ALL_MODES = ["metro", "cercanias", "bus", "bike", "car"];
  let savedModes = null;
  try { savedModes = JSON.parse(localStorage.getItem(MODES_KEY) ?? "null"); } catch { /* sin preferencias */ }
  const S = { modes: new Set(Array.isArray(savedModes) && savedModes.some((m) => ALL_MODES.includes(m)) ? savedModes.filter((m) => ALL_MODES.includes(m)) : ALL_MODES), oid: null, origin: null, net: null, token: 0, picking: null, items: [], filter: "all", selected: null, tab: "plan", options: [], sel: null, openGroups: new Set(), step: "modes", draftModes: null, searchOpen: false };
  try { S.origin = JSON.parse(localStorage.getItem(ORIGIN_KEY) ?? "null"); } catch { /* sin preferencia */ }
  streetsLayer(ctx); // se prepara el callejero en paralelo

  const backBar = el("div", "trv-backbar"); // «Volver a la ficha»: arriba del todo, donde se espera
  const head = el("section", "trv-head");
  const around = el("section", "trv-around");
  const planBox = el("section", "trv-plan");
  const tabsBar = el("div", "trv-tabs", null, { role: "tablist", "aria-label": "Cómo llegar" });
  const TABS = [["plan", "route", "Planificar"], ["around", "pin-tear", "Transporte cercano"]];
  for (const [id, ic, label] of TABS) {
    const b = el("button", "trv-tab", null, { type: "button", role: "tab", "data-tab": id, "aria-selected": String(S.tab === id) });
    b.append(icon(ic), el("span", null, label));
    b.addEventListener("click", () => setTab(id));
    tabsBar.append(b);
  }
  wrap.append(backBar, head, tabsBar, planBox, around);
  function setTab(id) {
    S.tab = id;
    tabsBar.querySelectorAll("[data-tab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === id)));
    planBox.hidden = id !== "plan";
    around.hidden = id !== "around";
    const d = dest();
    if (!d) return;
    // La escena acompaña a la pestaña: el trayecto o el entorno de la actividad
    if (id === "plan" && S.options.length) renderResult();
    else if (id === "around" && S.items.length) { drawAround(ctx, d, S.items).then(() => { if (S.selected) drawNear(ctx, d, S.selected.p, S.selected.color, S.selected.title); }).catch(() => {}); }
  }

  const dest = () => { const r = data.byOid.get(S.oid); return r?.geometry ? { lon: r.geometry.x, lat: r.geometry.y, r } : null; };
  const originLabel = () => (!S.origin ? "Elige desde dónde sales" : S.origin.type === "here" ? "Mi ubicación" : S.origin.label ?? "Punto elegido");

  // ------------------------------------------------------------- Cabecera: el destino
  function renderHead() {
    const d = dest();
    head.replaceChildren();
    backBar.replaceChildren();
    // El «volver» vive en la cabecera del panel, en la línea superior al título (como una miga de pan)
    const kicker = root.closest(".panel")?.querySelector(".panel__kicker");
    if (kicker) { kicker.dataset.txt ??= kicker.textContent; kicker.replaceChildren(kicker.dataset.txt); }
    if (!d) { head.append(el("p", "empty", "Elige una actividad y pulsa «Cómo llegar» en su ficha.")); return; }
    // Volver a la ficha de la actividad (en el panel en móvil; flotante en escritorio)
    const back = el("button", kicker ? "panel__crumb" : "trv-back", null, { type: "button" });
    back.append(icon("chevron-left"), el("span", null, "Ficha de la actividad"));
    back.title = "Volver a la ficha de la actividad";
    back.addEventListener("click", async () => {
      if (ctx.isMobile?.()) { const { showActivityDetail } = await import("./detail.js"); showActivityDetail(ctx, d.r.oid, { panel: backPanel ?? "search" }); }
      else { const { openActivityCard } = await import("./symbology.js"); openActivityCard(ctx, d.r.oid, { fly: true }); }
    });
    if (kicker) kicker.replaceChildren(back); else backBar.append(back);
    const main = el("div", "trv-head__main");
    const t = el("div", "trv-head__t");
    const place = el("span", "trv-head__place");
    place.append(icon("map-pin"), el("span", null, `${d.r.venue}${d.r.barrio ? ` · ${d.r.barrio}` : ""}`));
    t.append(el("small", null, "Cómo llegar a"), el("b", null, d.r.title), place);
    main.append(t);
    const x = S.extra ?? {};
    if (x.zone) { const z = el("div", "trv-zone", null, { title: "Zona tarifaria del Consorcio" }); z.append(el("small", null, "Zona"), el("b", null, x.zone)); main.append(z); }
    head.append(main);
    // Datos de un vistazo (sólo los que hay)
    const meta = el("ul", "trv-meta");
    const fact = (ic, txt) => { const li = el("li"); li.append(icon(ic), el("span", null, txt)); meta.append(li); };
    if (x.iso) fact("walking", `A menos de ${x.iso} min a pie del Metro`);
    if (S.items.some((i) => i.rail && i.accessible)) fact("wheelchair", "Estación accesible cerca");
    if (x.racks?.length) fact("bicycle", `${x.racks.length} aparcabicis a menos de 250 m`);
    if (meta.childElementCount) head.append(meta);
  }

  // ------------------------------------------------------------- Transporte cercano: estaciones y paradas
  async function loadAround() {
    const d = dest();
    around.replaceChildren(loadingView([["subway", "Metro"], ["bus", "Bus EMT"], ["bicycle", "BiciMAD"]], "Consultando el entorno", "Estaciones y paradas del Consorcio"));
    const token = (S.aTok = (S.aTok ?? 0) + 1);
    const items = [];
    for (const m of RAIL) {
      const seen = new Set();
      S.net.list.filter((n) => n.mode === m.id).map((n) => ({ n, d: dist(n, d) })).filter((x) => x.d <= (T.nearRail ?? 900))
        .sort((a, b) => a.d - b.d).filter((x) => (seen.has(x.n.name) ? false : seen.add(x.n.name))).slice(0, 5).forEach(({ n }) => {
          const acc = nearestAccess(n, d);
          const looks = [...n.lines].map((l) => lineLook(m.id, l));
          items.push({ mode: m.id, modeName: m.name, ic: m.ic, rail: true, title: n.name, lines: looks, acc, accessible: n.acc === "T" || acc?.step, p: acc ?? n, color: m.id === "metro" ? "#E4002B" : m.id === "cercanias" ? "#D6001C" : "#3A7DC1", lineColor: looks[0]?.color });
        });
    }
    const [buses, racks, zone, iso, bikes] = await Promise.all([
      Promise.all(BUS.map((b) => ask(b.id, "stations", { ...near(d.lon, d.lat, T.nearBus ?? 350), outFields: "DENOMINACION,LINEAS" }).then((fs) => ({ b, fs })).catch(() => ({ b, fs: [] })))),
      ask("bikes", "racks", { ...near(d.lon, d.lat, 250), outFields: "CAPACIDAD" }).catch(() => []),
      ask("fareZones", "layer", { ...near(d.lon, d.lat, 0), outFields: "CCORONATAR", returnGeometry: "false" }).catch(() => []),
      ask("metroWalk", "layer", { ...near(d.lon, d.lat, 0), outFields: "ToBreak", returnGeometry: "false" }).catch(() => []),
      loadBikes(),
    ]);
    if (token !== S.aTok) return;
    const sortLine = (x, y) => (parseInt(x, 10) || 1e4) - (parseInt(y, 10) || 1e4) || x.localeCompare(y);
    for (const { b, fs } of buses) {
      const byName = new Map();
      for (const f of fs.filter((x) => x.geometry).map((x) => ({ x, d: dist(ptOf(x), d) })).sort((p, q) => p.d - q.d)) {
        const name = nice(f.x.attributes.DENOMINACION);
        const lines = String(f.x.attributes.LINEAS ?? "").split(/[,;]\s*/).filter(Boolean);
        const prev = byName.get(name);
        if (prev) { for (const l of lines) if (!prev.busLines.includes(l)) prev.busLines.push(l); continue; }
        byName.set(name, { mode: b.id, modeName: b.short === "EMT" ? "Bus EMT" : "Interurbano", ic: b.ic, title: name, busLines: lines, p: ptOf(f.x), color: b.color });
      }
      for (const it of [...byName.values()].slice(0, 6)) items.push({ ...it, busLines: it.busLines.sort(sortLine) });
    }
    for (const x of bikes.map((x) => ({ x, d: dist(x, d) })).filter((x) => x.d <= (T.nearBike ?? 500)).sort((a, b) => a.d - b.d).slice(0, 4)) {
      items.push({ mode: "bike", modeName: "BiciMAD", ic: "bicycle", title: x.x.name, sub: `${x.x.docks ?? "—"} anclajes`, p: x.x, color: "#00A0E3" });
    }
    for (const it of items) it.d = dist(it.p, d);
    S.items = items;
    S.extra = { racks, zone: zone[0]?.attributes?.CCORONATAR, iso: iso.map((f) => f.attributes.ToBreak).filter(Boolean).sort((a, b) => a - b)[0] };
    renderHead();
    renderAround();
    if (S.tab === "around") drawAround(ctx, d, items).catch((e) => console.warn("[cómo llegar]", e));
  }

  const ORDER = ["metro", "cercanias", "ligero", "emt", "inter", "bike"];
  // Los repintados conservan el scroll: pulsar una opción no devuelve al principio del panel
  function renderAround() { return keepScroll(around, renderAroundNow); }
  function renderAroundNow() {
    around.replaceChildren();
    if (!S.items.length) { around.append(el("p", "empty", "No hay transporte público registrado en el entorno inmediato.")); return; }
    const intro = el("p", "trv-around__intro", "Pulsa un medio para ver sus estaciones o paradas, y una de ellas para ver el camino por las calles.");
    const groups = el("div", "trv-groups");
    const present = ORDER.filter((m) => S.items.some((i) => i.mode === m));
    for (const mode of present) {
      const its = S.items.filter((i) => i.mode === mode).sort((a, b) => a.d - b.d);
      // Bloque plegable por medio: cerrado de inicio (abierto si sólo hay uno o tiene la parada elegida)
      const open = S.openGroups.has(mode) || its.includes(S.selected) || present.length === 1;
      const sec = el("section", `trv-group${open ? " is-open" : ""}`);
      sec.style.setProperty("--mc", its[0].color);
      const gh = el("button", "trv-group__h", null, { type: "button", "aria-expanded": String(open) });
      const ic = el("span", "trv-group__ic"); ic.append(icon(its[0].ic));
      gh.append(ic, el("b", null, its[0].modeName), el("em", "trv-group__n", String(its.length)), el("small", null, `la más cercana a ${fmtM(its[0].d)}`), icon("chevron-down"));
      gh.addEventListener("click", () => { if (open) S.openGroups.delete(mode); else S.openGroups.add(mode); renderAround(); });
      sec.append(gh);
      if (open) { const ol = el("ol", "trv-items"); for (const it of its) ol.append(itemRow(it)); sec.append(ol); }
      groups.append(sec);
    }
    around.append(intro, groups);
  }

  /** Fila de estación o parada: se despliega con sus datos y el camino por las calles. */
  function itemRow(it) {
    const open = S.selected === it;
    const li = el("li", `trv-item${open ? " is-open" : ""}`);
    li.style.setProperty("--lc", it.lineColor ?? it.color);
    const btn = el("button", "trv-item__btn", null, { type: "button", "aria-expanded": String(open) });
    const top = el("span", "trv-item__top");
    top.append(el("b", null, it.title), el("span", "trv-item__d", open && S.selStreet ? `${fmtM(S.selStreet.m)} por calles` : `a ${fmtM(it.d)}`), icon("chevron-down"));
    btn.append(top);
    if (it.lines?.length) { const ls = el("span", "tr-lines"); for (const lk of it.lines) ls.append(linePill(lk)); btn.append(ls); }
    if (it.busLines?.length) {
      const ls = el("span", "tr-lines");
      for (const l of it.busLines.slice(0, open ? 40 : 8)) { const b = el("b", "tr-line tr-line--bus", l); b.style.setProperty("--lc", it.color); ls.append(b); }
      if (!open && it.busLines.length > 8) ls.append(el("small", null, `+${it.busLines.length - 8}`));
      btn.append(ls);
    }
    if (it.sub) btn.append(el("small", "trv-item__sub", it.sub));
    btn.addEventListener("click", () => select(it));
    li.append(btn);
    if (open) {
      const det = el("div", "trv-item__det");
      const row = (ic, txt) => { const r = el("p"); r.append(icon(ic), el("span", null, txt)); det.append(r); };
      if (it.acc) row("sign-in", `Acceso «${it.acc.name}»${it.acc.street ? `, ${it.acc.street}` : ""}${it.acc.open ? ` · abierto ${it.acc.open}–${it.acc.close}` : ""}`);
      if (it.accessible) row("wheelchair", "Accesible");
      row("walking", S.selStreet === null ? "Calculando el camino por las calles…" : S.selStreet ? `${fmtM(S.selStreet.m)} a pie${viaTxt(S.selStreet.streets)}` : `a ${fmtM(it.d)} en línea recta`);
      li.append(det);
    }
    return li;
  }
  async function select(it) {
    const d = dest();
    if (S.selected === it) { S.selected = null; S.selStreet = null; renderAround(); drawAround(ctx, d, S.items).catch(() => {}); return; }
    S.selected = it; S.selStreet = null;
    renderAround();
    // Las estaciones ya llevan su nombre en la escena: la etiqueta del camino sólo da la distancia
    const sp = await drawNear(ctx, d, it.p, it.color, it.rail ? "" : it.title).catch(() => null);
    if (S.selected === it) { S.selStreet = sp ?? false; renderAround(); }
  }

  // ------------------------------------------------------------- Planificar (primera pestaña)
  //   Como Descubre: dos preguntas (medios y salida) y, al responder, el resultado.
  const MODE_Q = [
    ["metro", "Metro", "subway", "Con Metro Ligero"],
    ["cercanias", "Cercanías", "train", "Trenes Renfe"],
    ["bus", "Autobús", "bus", "EMT e interurbanos"],
    ["bike", "BiciMAD", "bicycle", "De base a base"],
    ["car", "Coche", "car", "Por calles y carreteras"],
  ];
  const NAMES = Object.fromEntries(MODE_Q.map(([id, label]) => [id, label]));
  /** Navegación entre las dos preguntas, con la misma interfaz que el resto del visor. */
  function qHead(n) {
    return stepNav({
      pos: n + 1, total: 2, text: "preguntas",
      onPrev: n === 1 ? () => { stopPicking(); S.step = "modes"; renderPlan(); } : null, prevLabel: "Pregunta anterior",
      onNext: n === 0 && (S.draftModes ?? S.modes)?.size && S.origin ? () => { S.modes = new Set(S.draftModes ?? S.modes); S.draftModes = null; S.step = "origin"; renderPlan(); } : null, nextLabel: "Pregunta siguiente",
    });
  }
  const qOpt = (ic, title, sub, sel, fn, cls = "") => {
    const b = el("button", `disc__opt${sel ? " is-sel" : ""}${cls}`, null, { type: "button" });
    b.append(icon(ic, "m"));
    const t = el("span", "disc__opttxt");
    t.append(el("strong", null, title));
    if (sub) t.append(el("small", null, sub));
    b.append(t);
    b.addEventListener("click", fn);
    return b;
  };
  function renderPlan() { return keepScroll(planBox, renderPlanNow); }
  function renderPlanNow() {
    planBox.replaceChildren();
    if (S.step === "modes") return planBox.append(askModes());
    if (S.step === "origin") return planBox.append(askOrigin());
    // Resultado: resumen de las respuestas (se pueden cambiar) y, debajo, las opciones
    const sum = el("div", "trv-sum");
    const edit = (ic, small, txt, step) => {
      const b = el("button", "trv-sum__item", null, { type: "button", title: "Cambiar" });
      const t = el("span");
      t.append(el("small", null, small), el("b", null, txt));
      b.title = `Cambiar · ${txt}`;
      b.append(icon(ic), t, icon("pencil"));
      b.addEventListener("click", () => { stopPicking(); S.step = step; renderPlan(); });
      return b;
    };
    sum.append(edit("route", "Te mueves en", MODE_Q.filter(([m]) => S.modes.has(m)).map(([, n]) => n).join(" · "), "modes"), edit("pin-tear", "Sales desde", originLabel(), "origin"));
    planBox.append(sum, el("div", "trv-plan__res"));
  }
  function askModes() {
    const box = el("div", "disc__q trv-q");
    const opts = el("div", "disc__opts is-multi");
    const sel = S.draftModes ?? (S.draftModes = new Set(S.modes));
    const next = el("button", "disc__next", null, { type: "button" });
    const nextTxt = el("span");
    next.append(nextTxt, icon("arrow-right"));
    let head = qHead(0), canNext = !!sel.size;
    // Al marcar un medio sólo cambia lo necesario (sin repintar la pregunta: no parpadea)
    const sync = () => {
      nextTxt.textContent = sel.size ? "Continuar" : "Elige al menos uno";
      next.disabled = !sel.size;
      if (canNext !== !!sel.size) { canNext = !!sel.size; const h = qHead(0); head.replaceWith(h); head = h; }
    };
    for (const [id, label, ic, sub] of MODE_Q) {
      const b = qOpt(ic, label, sub, sel.has(id), () => { if (sel.has(id)) sel.delete(id); else sel.add(id); b.classList.toggle("is-sel", sel.has(id)); b.setAttribute("aria-pressed", String(sel.has(id))); sync(); });
      b.setAttribute("aria-pressed", String(sel.has(id)));
      opts.append(b);
    }
    sync();
    next.addEventListener("click", () => {
      S.modes = new Set(sel); S.draftModes = null;
      try { localStorage.setItem(MODES_KEY, JSON.stringify([...S.modes])); } catch { /* modo privado */ }
      if (S.options.length && S.origin) { S.step = "result"; renderPlan(); compute(); } // cambio desde el resultado
      else { S.step = "origin"; renderPlan(); }
    });
    box.append(head, el("h3", "disc__title", "¿Cómo quieres moverte?"), el("p", "trv-q__hint", "Elige uno o varios: se calcula cada uno por separado y, si combinarlos es más rápido, también juntos."), opts, next);
    return box;
  }
  function askOrigin() {
    const box = el("div", "disc__q trv-q");
    const opts = el("div", "disc__opts");
    const search = stationSearch();
    search.hidden = !S.searchOpen;
    if (S.origin && S.origin.type !== "here") opts.append(qOpt("reset", `Desde ${originLabel()}`, "Tu última salida", false, () => setOrigin(S.origin), " disc__opt--zone"));
    opts.append(
      qOpt("locate", "Mi ubicación", "Se usa sólo en tu dispositivo", false, useHere),
      qOpt("subway", "Una estación", "Metro, Cercanías o Metro Ligero", S.searchOpen, () => { S.searchOpen = true; renderPlan(); planBox.querySelector(".tr-search input")?.focus(); }),
      qOpt("cursor-click", S.picking ? "Pulsa en la escena…" : "Un punto de la escena", S.picking ? "Pulsa otra vez aquí para cancelar" : "Pulsa en el mapa el punto de salida", !!S.picking, pickOnScene),
    );
    box.append(qHead(1), el("h3", "disc__title", "¿Desde dónde sales?"), opts, search);
    return box;
  }
  const resBox = () => planBox.querySelector(".trv-plan__res");

  /**
   * Carga de Planificar: un trayecto animado que recorre los medios elegidos,
   * las etapas reales del cálculo (se marcan al terminar) y las filas esbozadas.
   */
  function planLoading(modes) {
    const box = el("div", "trv-load2", null, { role: "status", "aria-live": "polite" });
    const stage = el("div", "trv-load2__stage", null, { "aria-hidden": "true" });
    const track = el("div", "trv-load2__track");
    modes.forEach(([, label, ic], i) => {
      const st = el("span", "trv-load2__stop");
      st.style.setProperty("--k", i);
      st.style.setProperty("--n", modes.length);
      const b = el("span", "trv-load2__ic"); b.append(icon(ic));
      st.append(b, el("small", null, label));
      track.append(st);
    });
    track.append(el("i", "trv-load2__runner"));
    stage.append(track);
    const STEPS = ["Preparando la red de los medios elegidos", "Buscando la forma más rápida en cada medio", "Trazando los caminos por las calles", "Comparando los tiempos"];
    const list = el("ol", "trv-load2__steps");
    const lis = STEPS.map((t, i) => { const li = el("li", i === 0 ? "is-on" : null); li.append(el("i"), el("span", null, t)); list.append(li); return li; });
    const rows = el("div", "trv-load__rows", null, { "aria-hidden": "true" });
    modes.forEach(([, , ic], i) => {
      const r = el("div", "trv-load__row");
      r.style.setProperty("--d", `${i * 120}ms`);
      const c = el("span", "trv-load__ic"); c.append(icon(ic));
      const lines = el("span", "trv-load__lines"); lines.append(el("i"), el("i"));
      r.append(c, lines, el("em"));
      rows.append(r);
    });
    box.append(stage, list, rows);
    return {
      el: box,
      step(n) { lis.forEach((li, i) => { li.classList.toggle("is-done", i < n); li.classList.toggle("is-on", i === n); }); },
    };
  }

  function stationSearch() {
    const search = el("div", "tr-search is-open");
    const input = el("input", "an-select", null, { type: "search", placeholder: "Escribe el nombre de la estación…", "aria-label": "Estación de salida" });
    const menu = el("ul", "tr-search__menu");
    const fold = (t) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9 ]/g, "");
    input.addEventListener("input", () => {
      const q = fold(input.value.trim());
      if (!S.net || q.length < 2) { menu.replaceChildren(); return; }
      const seen = new Set();
      const hits = S.net.list.filter((n) => fold(n.name).includes(q)).sort((a, b) => a.name.localeCompare(b.name, "es"))
        .filter((n) => { const k = `${n.mode}|${n.name}`; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 12);
      menu.replaceChildren(...hits.map((n) => {
        const li = el("li", null, null, { role: "option", tabindex: "0" });
        const lines = el("span", "tr-lines");
        for (const l of [...n.lines].slice(0, 6)) lines.append(linePill(lineLook(n.mode, l)));
        li.append(icon(n.m.ic), el("span", null, n.name), lines);
        const pick = () => setOrigin({ type: "station", key: n.key, label: n.name, lon: n.lon, lat: n.lat });
        li.addEventListener("click", pick);
        li.addEventListener("keydown", (e) => { if (e.key === "Enter") pick(); });
        return li;
      }));
    });
    search.append(input, menu);
    return search;
  }
  function setOrigin(o) {
    S.origin = o;
    if (o.type !== "here") { try { localStorage.setItem(ORIGIN_KEY, JSON.stringify(o)); } catch { /* modo privado */ } }
    S.searchOpen = false;
    S.step = "result";
    renderPlan(); compute();
  }
  function useHere() {
    toast("Obteniendo tu ubicación (no sale de tu dispositivo)…");
    import("./geoloc.js").then((m) => m.getPosition())
      .then((p) => setOrigin({ type: "here", lon: p.coords.longitude, lat: p.coords.latitude, label: "Mi ubicación" }))
      .catch((e) => toast(e.message));
  }
  function stopPicking() { S.picking?.remove(); S.picking = null; document.body.classList.remove("is-picking"); }
  function pickOnScene() {
    if (S.picking) { stopPicking(); renderPlan(); return; }
    document.body.classList.add("is-picking");
    S.picking = ctx.view.on("click", (e) => {
      e.stopPropagation();
      stopPicking();
      const p = { lon: e.mapPoint.longitude, lat: e.mapPoint.latitude };
      const n = S.net?.list.reduce((b, x) => (dist(x, p) < dist(b, p) ? x : b));
      setOrigin({ type: "point", ...p, label: n && dist(n, p) < 800 ? `Cerca de ${n.name}` : "Punto elegido en la escena" });
    });
    renderPlan();
    toast("Pulsa en la escena el punto de salida");
  }

  async function compute() {
    const d = dest();
    if (!d) return;
    if (!S.origin) {
      const def = T.defaultOrigin ?? { mode: "metro", name: "SOL" };
      const n = S.net?.list.find((x) => x.mode === def.mode && x.name.toUpperCase() === nice(def.name).toUpperCase());
      if (!n) return;
      S.origin = { type: "station", key: n.key, label: n.name, lon: n.lon, lat: n.lat };
      renderPlan();
    }
    const token = ++S.token;
    const prog = planLoading(MODE_Q.filter(([m]) => S.modes.has(m)));
    resBox()?.replaceChildren(prog.el);
    const from = { lon: S.origin.lon, lat: S.origin.lat };
    const M = S.modes;
    const [bikes, bus, parks] = await Promise.all([
      M.has("bike") ? loadBikes() : [],
      M.has("bus") ? loadBus().catch((e) => { console.warn("[cómo llegar] autobús", e); return null; }) : null,
      M.has("car") ? loadParks() : [],
    ]);
    if (token !== S.token) return;
    // Fuera de la capital (sin paradas de EMT cerca): se suman los interurbanos y los urbanos de la zona
    let busAll = bus;
    if (bus) {
      const far = [from, d].filter((p) => !bus.list.some((n) => Math.abs(n.lat - p.lat) < 0.006 && dist(n, p) < 600));
      if (far.length) {
        const reg = await loadRegional(far).catch((e) => { console.warn("[cómo llegar] interurbanos", e); return null; });
        if (token !== S.token) return;
        busAll = joinBus(bus, reg);
      }
    }
    prog.step(1);
    // Cada medio por separado: Metro (con Metro Ligero), Cercanías y autobús EMT…
    const plans = {
      metro: M.has("metro") ? plan(S.net, from, d, { allow: new Set(["metro", "ligero"]) }) : null,
      cercanias: M.has("cercanias") ? plan(S.net, from, d, { allow: new Set(["cercanias"]) }) : null,
      bus: busAll ? plan(busAll, from, d, { reach: 1000, goalReach: 1000, k: 24 }) : null,
    };
    // …y, si se eligen varios, el recorrido que los combina
    const netModes = ["metro", "cercanias", "bus"].filter((m) => M.has(m));
    if (netModes.length > 1) {
      const allow = new Set(netModes.flatMap((m) => (m === "metro" ? ["metro", "ligero"] : m === "bus" ? [...BUS_MODES] : [m])));
      const mix = plan(busAll && M.has("bus") ? mixNetwork(S.net, busAll) : S.net, from, d, { allow });
      // Sólo cuenta como combinado si de verdad usa más de un medio
      if (mix && new Set(mix.legs.filter((l) => l.type === "ride").map((l) => (l.it.mode === "ligero" ? "metro" : BUS_MODES.has(l.it.mode) ? "bus" : l.it.mode))).size > 1) plans.mix = mix;
    }
    const bike = M.has("bike") ? bikePlan(bikes, from, d) : null;
    prog.step(2);
    // A pie: callejero municipal y, donde no llega (fuera de la capital), la red viaria regional
    const walkLeg = async (l) => { const sp = (await streetPath(ctx, l.from, l.to).catch(() => null)) ?? (await roadPath(ctx, l.from, l.to).catch(() => null)); if (sp) { l.street = sp; l.m = sp.m; l.min = sp.m / WALK + (l.type === "transfer" ? 2 : 0); } };
    const jobs = [];
    for (const pl of Object.values(plans)) if (pl) for (const l of pl.legs) {
      if ((l.type === "walk" && l.m >= 40) || (l.type === "transfer" && l.from.name !== l.to.name)) jobs.push(walkLeg(l));
      if (l.type === "ride" && BUS_MODES.has(l.it.mode)) jobs.push(busGeometry(l).catch(() => {}));
    }
    let bikeLegs = null;
    if (bike) {
      bikeLegs = [{ type: "walk", from, to: bike.a, m: dist(from, bike.a), min: walkMin(dist(from, bike.a)) }, { type: "bike", from: bike.a, to: bike.b, m: dist(bike.a, bike.b) * 1.25, min: bike.ride }, { type: "walk", from: bike.b, to: d, m: dist(bike.b, d), min: walkMin(dist(bike.b, d)) }];
      jobs.push(walkLeg(bikeLegs[0]), walkLeg(bikeLegs[2]), streetPath(ctx, bike.a, bike.b, { max: 10000 }).then((sp) => { if (sp) { bikeLegs[1].street = sp; bikeLegs[1].m = sp.m; bikeLegs[1].min = sp.m / BIKE; } }).catch(() => {}));
    }
    // En coche: por el callejero hasta la actividad (y el aparcamiento disuasorio del Consorcio si hay uno cerca)
    const carLeg = { type: "car", from, to: d, m: dist(from, d) * 1.35 };
    // Red viaria regional (con sentidos de circulación); si no responde, el callejero municipal
    if (M.has("car")) jobs.push((async () => {
      const sp = (await roadPath(ctx, from, d, { car: true }).catch((e) => { console.warn("[cómo llegar] red viaria", e); return null; }))
        ?? (await streetPath(ctx, from, d, { max: 40000, car: true }).catch(() => null));
      if (sp) { carLeg.street = sp; carLeg.m = sp.m; if (sp.min) carLeg.tmin = sp.min; }
    })());
    await Promise.all(jobs);
    if (token !== S.token) return;
    prog.step(3);
    const sum = (legs) => legs.reduce((s, l) => s + (l.min ?? 0) + (l.wait ?? 0), 0);
    const km = (legs) => legs.reduce((s, l) => s + l.m, 0);
    const park = parks.map((x) => ({ x, d: dist(x, d) })).filter((x) => x.d < 1200).sort((a, b) => a.d - b.d)[0]?.x ?? null;
    const net = (id) => (plans[id] ? { total: sum(plans[id].legs), legs: plans[id].legs } : { none: true });
    // El combinado sólo se ofrece si aporta algo: más rápido que cualquier medio por separado
    if (plans.mix && ["metro", "cercanias", "bus"].some((m) => plans[m] && sum(plans[m].legs) <= sum(plans.mix.legs))) delete plans.mix;
    S.options = [
      ...(plans.mix ? [{ id: "mix", ...net("mix") }] : []),
      { id: "metro", ...net("metro") },
      { id: "cercanias", ...net("cercanias") },
      { id: "bus", ...net("bus") },
      { id: "bike", ...(bikeLegs ? { legs: bikeLegs, km: km(bikeLegs), total: sum(bikeLegs) + 2 } : { none: true }) },
      // Coche: velocidad media urbana orientativa (sin tráfico) y unos minutos para aparcar
      { id: "car", legs: [Object.assign(carLeg, { min: carLeg.tmin ?? carLeg.m / CAR })], km: carLeg.m, total: (carLeg.tmin ?? carLeg.m / CAR) + 4, park },
    ].filter((o) => o.id === "mix" || M.has(o.id));
    // Sin recomendación: se mantiene el modo que eligió la persona (o el primero disponible)
    const avail = S.options.filter((o) => !o.none);
    if (!avail.length) { renderResult(); return; }
    S.sel = avail.find((o) => o.id === S.mode)?.id ?? avail[0].id;
    renderResult();
  }

  const OPT = { mix: ["find-path", "Combinado"], metro: ["subway", "Metro"], cercanias: ["train", "Cercanías"], bus: ["bus", "Autobús"], bike: ["bicycle", "BiciMAD"], car: ["car", "Coche"] };
  const NET_MODES = new Set(["mix", "metro", "cercanias", "bus"]);
  /** Distintivo de la línea en el itinerario (un pictograma si el número es largo). */
  const markOf = (it) => (it.look.label.length <= 3 ? it.look.label : it.m.ic);
  const MODE_COLOR = { mix: "#6E9BFF", metro: "#E4002B", cercanias: "#D6001C", bus: "#2F6FD8", bike: "#00A0E3", car: "#22A447" };
  /** Resumen breve de cada opción: líneas y transbordos, o distancia. */
  function optSub(o) {
    if (NET_MODES.has(o.id)) {
      const rides = o.legs.filter((l) => l.type === "ride");
      const walk = o.legs.filter((l) => l.type !== "ride").reduce((s, l) => s + (l.m ?? 0), 0);
      const lines = [...new Set(rides.map((l) => l.it.look.label))].slice(0, 4).join(" · ");
      const tr = rides.length - 1;
      return `${lines}${tr ? ` · ${tr} transbordo${tr > 1 ? "s" : ""}` : " · directo"} · ${fmtM(walk)} a pie`;
    }
    const streets = o.legs.some((l) => l.street);
    if (o.id === "car") return `${fmtM(o.km)}${streets ? " por calles" : " aprox."} · sin tráfico`;
    if (o.id === "bike") return `${fmtM(o.legs[1].m)} en bici · ${fmtM(o.legs[0].m + o.legs[2].m)} a pie`;
    return `${fmtM(o.km)}${streets ? " por calles" : " aprox."}`;
  }
  /** Partes de la barra: [minutos, color, tipo] por tramo (a pie, espera, línea…). */
  function barParts(o) {
    const out = [];
    for (const l of o.legs) {
      if (l.wait) out.push([l.wait, null, "wait"]);
      if (l.type === "ride") out.push([l.min, l.it.look.color, "ride"]);
      else if (l.type === "bike") out.push([l.min, "#00A0E3", "ride"]);
      else if (l.type === "car") out.push([l.min, "#22A447", "ride"]);
      else out.push([l.min ?? 0, null, "walk"]);
    }
    if (o.id === "bike") out.splice(1, 0, [2, null, "wait"]);
    if (o.id === "car") out.push([4, null, "wait"]);
    return out.filter((p) => p[0] > 0);
  }
  function renderResult() { return keepScroll(planBox, renderResultNow); }
  function renderResultNow() {
    const box = resBox();
    if (!box) return;
    box.replaceChildren();
    const d = dest();
    // Comparativa: una fila por medio con su tiempo orientativo y una barra (a escala) de lo que lo compone
    const tabs = el("div", "trv-cmp", null, { role: "tablist", "aria-label": "Tiempo orientativo por medio" });
    const maxT = Math.max(1, ...S.options.filter((o) => !o.none).map((o) => o.total));
    for (const o of S.options) {
      const b = el("button", "trv-cmp__row", null, { type: "button", role: "tab", "aria-selected": String(o.id === S.sel) });
      b.style.setProperty("--mc", MODE_COLOR[o.id]);
      const ico = el("span", "trv-cmp__ico"); ico.append(icon(OPT[o.id][0]));
      const name = el("span", "trv-cmp__name");
      name.append(el("b", null, OPT[o.id][1]), el("small", null, o.none ? "Sin opción cerca" : optSub(o)));
      const time = el("span", "trv-cmp__time", o.none ? "—" : fmtShort(o.total));
      if (!o.none) time.title = fmtRange(o.total);
      const bar = el("span", "trv-cmp__bar", null, { "aria-hidden": "true" });
      if (!o.none) {
        const fill = el("span", "trv-cmp__fill");
        fill.style.width = `${Math.max(6, (o.total / maxT) * 100)}%`;
        for (const [min, color, kind] of barParts(o)) {
          const seg = el("i", kind ? `is-${kind}` : null);
          seg.style.flexGrow = String(Math.max(min, 0.3));
          if (color) seg.style.setProperty("--sc", color);
          fill.append(seg);
        }
        bar.append(fill);
      }
      b.append(ico, name, time, bar);
      if (o.none) { b.disabled = true; b.title = `${OPT[o.id][1]}: no hay una opción razonable cerca de la salida y del destino`; }
      else b.addEventListener("click", () => { S.sel = S.mode = o.id; renderResult(); });
      tabs.append(b);
    }
    const opt = S.options.find((o) => o.id === S.sel);
    if (!opt) {
      const empty = el("div", "trv-empty");
      empty.append(el("b", null, "Sin opción con estos medios"), el("span", null, "No hay estaciones o paradas útiles cerca de la salida y de la actividad. Prueba a añadir otro medio (BiciMAD o coche) o cambia la salida."));
      box.append(tabs, empty);
      clearScene(ctx);
      return;
    }

    // Itinerario con la misma estructura que las rutas de Descubre: paradas unidas por tramos
    const route = el("ol", "disc__route trv-route");
    let k = 0;
    const stop = (mark, title, sub, theme, dark) => {
      const li = el("li", "disc__stop trv-stop");
      li.style.setProperty("--theme", theme);
      li.style.setProperty("--d", `${k++ * 90}ms`);
      const num = el("span", `disc__num${dark ? " is-dark" : ""}`);
      if (typeof mark === "string") num.append(mark.length <= 3 && mark !== "bus" && mark !== "car" ? document.createTextNode(mark) : icon(mark)); else num.append(mark);
      const body = el("div");
      body.append(el("strong", null, title));
      if (sub) body.append(el("small", null, sub));
      li.append(num, body);
      route.append(li);
    };
    const leg = (txt, look, extra, data) => {
      const li = el("li", `disc__leg trv-leg${look ? " is-ride" : ""}`);
      // Al pulsar un tramo se destaca su trazo en la escena (otra pulsación lo quita)
      if (data) {
        li.classList.add("is-pick");
        li.tabIndex = 0;
        li.title = "Ver este tramo en la escena";
        const pick = (e) => {
          if (e.target.closest("details")) return;
          const on = !li.classList.contains("is-hl");
          route.querySelectorAll(".is-hl").forEach((x) => x.classList.remove("is-hl"));
          li.classList.toggle("is-hl", on);
          highlightLeg(ctx, on ? data : null).catch(() => {});
        };
        li.addEventListener("click", pick);
        li.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(e); } });
      }
      if (look) { li.style.setProperty("--lc", look.color); li.append(linePill(look, " tr-line--sm"), " "); }
      li.append(document.createTextNode(txt));
      if (extra) li.append(extra);
      route.append(li);
    };
    const legs = opt.legs;
    const ORIGIN = "#0B1220", DEST = "#0fb894";
    if (NET_MODES.has(opt.id)) {
      const rides = legs.filter((l) => l.type === "ride");
      const first = legs[0];
      if (first.m < 80) stop(markOf(rides[0].it), first.toNode.name, `Salida${first.acc ? ` · entra por «${first.acc.name}»` : ""}`, rides[0].it.look.color, rides[0].it.look.dark);
      else {
        stop("pin-tear", originLabel(), "Salida", ORIGIN);
        leg(`A pie · ${fmtM(first.m)}${viaTxt(first.street?.streets)}`, null, null, first);
        stop(markOf(rides[0].it), first.toNode.name, first.acc ? `Entra por «${first.acc.name}»${first.acc.step ? " · accesible" : ""}` : rides[0].it.m.name, rides[0].it.look.color, rides[0].it.look.dark);
      }
      legs.forEach((l, i) => {
        if (l.type !== "ride") return;
        const look = l.it.look;
        const stops = el("details", "tr-stops");
        stops.append(el("summary", null, `${l.stops.length} parada${l.stops.length === 1 ? "" : "s"}`));
        const ol = el("ol"); for (const s2 of l.stops) ol.append(el("li", null, s2.name)); stops.append(ol);
        leg(`${l.it.m.name} · dirección ${l.it.headsign} · `, look, stops, l);
        const next = legs[i + 1];
        const nextRide = legs.slice(i + 1).find((x) => x.type === "ride");
        if (next?.type === "transfer") {
          const same = next.from.name === next.to.name;
          stop(markOf(l.it), l.to.name, same ? `Transbordo · ${next.from.m.name} → ${next.to.m.name}` : "Baja aquí", look.color, look.dark);
          if (!same) { leg(`A pie · ${fmtM(next.m)}${viaTxt(next.street?.streets)}`, null, null, next); stop(markOf(nextRide.it), next.to.name, `Transbordo · ${next.to.m.name}`, nextRide.it.look.color, nextRide.it.look.dark); }
        } else {
          const last = legs.at(-1);
          stop(markOf(l.it), l.to.name, last.acc ? `Sal por «${last.acc.name}»${last.acc.step ? " · accesible" : ""}` : "Baja aquí", look.color, look.dark);
        }
      });
      const last = legs.at(-1);
      leg(`A pie · ${fmtM(last.m)}${viaTxt(last.street?.streets)}`, null, null, last);
    } else if (opt.id === "bike") {
      const [w1, b, w2] = legs;
      stop("pin-tear", originLabel(), "Salida", ORIGIN);
      leg(`A pie · ${fmtM(w1.m)}${viaTxt(w1.street?.streets)}`, null, null, w1);
      stop("bicycle", b.from.name, `Base BiciMAD · ${b.from.docks ?? "—"} anclajes`, "#00A0E3");
      leg(`En bici · ${fmtM(b.m)}${viaTxt(b.street?.streets)}`, { label: "Bici", color: "#00A0E3" }, null, b);
      stop("bicycle", b.to.name, "Deja la bici", "#00A0E3");
      leg(`A pie · ${fmtM(w2.m)}${viaTxt(w2.street?.streets)}`, null, null, w2);
    } else if (opt.id === "car") {
      const l = legs[0];
      stop("pin-tear", originLabel(), "Salida", ORIGIN);
      leg(`En coche · ${fmtM(l.m)}${l.street ? viaTxt(l.street.streets, true) : " aprox."}`, { label: "Coche", color: "#22A447" }, null, l);
      if (opt.park) {
        const pay = String(opt.park.pay ?? "").toLowerCase() === "libre" ? "gratuito" : (opt.park.pay ?? "");
        stop("P", opt.park.name, `Aparcamiento disuasorio · ${opt.park.spots ?? "—"} plazas${pay ? ` · ${pay}` : ""} · a ${fmtM(dist(opt.park, d))} de la actividad`, "#22A447");
      }
    } else {
      const l = legs[0];
      stop("pin-tear", originLabel(), "Salida", ORIGIN);
      leg(`A pie · ${fmtM(l.m)}${l.street ? viaTxt(l.street.streets) : " aprox."}`, null, null, l);
    }
    stop("star", d.r.title, d.r.venue, DEST);
    const note = {
      car: legs[0]?.street?.osm
        ? "Recorrido por la red viaria (© colaboradores de OpenStreetMap): respeta los sentidos de circulación, pero no el tráfico, las zonas de bajas emisiones ni el estacionamiento regulado."
        : "Recorrido por el callejero: no tiene en cuenta sentidos de circulación, tráfico, zonas de bajas emisiones ni estacionamiento regulado.",
      bus: "Red de la EMT y, fuera de la capital, interurbanos y urbanos del Consorcio: sin horarios ni frecuencias en tiempo real.",
      mix: "Combina los medios elegidos con cambios a pie entre estaciones y paradas cercanas (sin horarios en tiempo real).",
    }[opt.id];

    // Transparencia: explicación en un panel de detalle (como en Descubre)
    const how = el("button", "trv-howbtn", null, { type: "button" });
    how.append(icon("lightbulb"), el("span", null, "¿Cómo se calcula?"), el("small", null, "Fuentes y criterio"), icon("chevron-right"));
    how.addEventListener("click", () => import("./transit-help.js").then((m) => m.openTransitHelp()));
    const reset = el("button", "trv-reset", null, { type: "button" });
    reset.append(icon("trash"), el("span", null, "Borrar la ruta y empezar de nuevo"));
    reset.addEventListener("click", clearPlan);
    const key = el("div", "trv-cmp__key", null, { "aria-hidden": "true" });
    key.append(el("span", "is-walk", "A pie"), el("span", "is-wait", "Espera"), el("span", "is-ride", "En marcha"), el("small", null, "Tiempos orientativos"));
    box.append(tabs, key, route);
    if (note) box.append(el("p", "trv-note", note));
    box.append(how, reset);
    if (S.tab === "plan") drawTrip(ctx, legs, S.origin, d, originLabel()).catch((e) => console.warn("[cómo llegar]", e));
  }

  /** Quita la ruta de la escena y deja el planificador listo para otra salida. */
  function clearPlan() {
    S.token++;
    S.options = []; S.sel = null;
    clearScene(ctx);
    // Se vuelve a las preguntas (con las respuestas anteriores ya marcadas)
    S.step = "modes"; S.draftModes = null;
    renderPlan();
  }

  // ------------------------------------------------------------- Carga para una actividad
  async function load(oid) {
    S.oid = oid ?? S.oid;
    S.items = []; S.selected = null; S.selStreet = null; S.options = []; S.token++;
    S.step = "modes"; S.draftModes = null; S.searchOpen = false; S.openGroups = new Set();
    const d = dest();
    renderHead();
    if (!d) { around.replaceChildren(); planBox.replaceChildren(); return; }
    around.replaceChildren(el("div", "panel__loading", "Cargando la red de transporte…"));
    planBox.replaceChildren();
    if (S.modes.has("bus")) loadBus().catch(() => {}); // la red de autobuses se va cargando mientras tanto
    try { S.net = await loadNetwork(); }
    catch (e) { console.error("[cómo llegar]", e); around.replaceChildren(el("p", "panel__error", "No se pudo consultar la red del Consorcio de Transportes.")); return; }
    renderPlan();
    setTab(S.tab);
    loadAround();
  }

  window.addEventListener("amv:transit", (e) => { if (e.detail?.oid !== S.oid) load(e.detail?.oid); });
  load(pendingOid);
  return {
    onShow() { if (pendingOid && pendingOid !== S.oid) load(pendingOid); },
    onHide() { stopPicking(); },
  };
}
