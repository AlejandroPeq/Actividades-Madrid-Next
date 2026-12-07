/* =========================================================================
   beacons.js — Simbología de actividades agrupadas por ubicación
   -------------------------------------------------------------------------
   · Las actividades que comparten ubicación se agrupan: un solo marcador
     por punto con el número de actividades.
   · Marcador = símbolo del SDK (IconSymbol3DLayer) con un SVG generado:
     insignia hexagonal con el recuento, color por la actividad más urgente
     del grupo y tamaño según el número de actividades. Línea de llamada.
   · Animación: anillos que laten bajo cada marcador (RenderNode del SDK,
     en GPU), más rápidos cuanto más urgente.
   · Todo se pinta sobre la CAPA ORIGINAL de actividades (sin capas
     duplicadas): UniqueValueRenderer por OBJECTID en el que sólo la
     actividad representante de cada punto tiene símbolo; el resto no se
     dibuja. El mapa de calor es otro renderer de esa misma capa.
   · Respeta los filtros de la capa (filtro de la vista) y los modos de
     visualización (color / énfasis / calor).
   ========================================================================= */
import { getAnalysisData } from "./analysis.js";
import { scheduleRender, perfConfig } from "./perf.js";

const DAY = 864e5;

export function urgency(days) {
  if (days == null) return "#6E9BFF";
  if (days <= 3) return "#FF5577";
  if (days <= 10) return "#FFC857";
  if (days <= 45) return "#3CF2C4";
  return "#6E9BFF";
}
const defaultColor = (r) => urgency(r.end ? Math.ceil((r.end - Date.now()) / DAY) : null);
const URG_RANK = { "#FF5577": 0, "#FFC857": 1, "#3CF2C4": 2, "#6E9BFF": 3 };

const B = {
  ctx: null, rows: [], elev: new Map(), visibleOids: null,
  layer: null, lv: null, groups: [], byGroupOid: new Map(), groupOfOid: new Map(),
  node: null,
  style: { color: defaultColor, groupColor: null, emphasis: null, dim: 0.35, visible: true, heat: null, columns: false },
};

// -------------------------------------------------------------------------
// SVG de la insignia
// -------------------------------------------------------------------------
const svgCache = new Map();
export function badgeSvg(n, color, dim) {
  const key = `${n}|${color}|${dim ? 1 : 0}`;
  if (svgCache.has(key)) return svgCache.get(key);
  const op = dim ? 0.45 : 1;
  let svg;
  if (n === 1) {
    svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64" opacity="${op}">
      <circle cx="32" cy="32" r="26" fill="${color}" fill-opacity=".18" stroke="${color}" stroke-width="2.5"/>
      <circle cx="32" cy="32" r="15" fill="#0B1220" stroke="${color}" stroke-width="4"/>
      <circle cx="32" cy="32" r="6" fill="#FFFFFF"/>
    </svg>`;
  } else {
    const label = n > 99 ? "99+" : String(n);
    const fs = label.length >= 3 ? 20 : label.length === 2 ? 25 : 29;
    svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64" opacity="${op}">
      <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${color}"/><stop offset="1" stop-color="${color}" stop-opacity=".55"/></linearGradient></defs>
      <path d="M32 2 L58 17 L58 47 L32 62 L6 47 L6 17 Z" fill="#0B1220" fill-opacity=".94" stroke="url(#g)" stroke-width="4"/>
      <path d="M32 10 L51 21 L51 43 L32 54 L13 43 L13 21 Z" fill="none" stroke="${color}" stroke-opacity=".45" stroke-width="1.5"/>
      <text x="32" y="${32 + fs * 0.36}" text-anchor="middle" font-family="Inter, Segoe UI, Arial, sans-serif" font-weight="800" font-size="${fs}" fill="#FFFFFF">${label}</text>
      <circle cx="54" cy="12" r="5" fill="${color}"/>
    </svg>`;
  }
  const url = `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;
  svgCache.set(key, url);
  return url;
}
const sizeFor = (n) => (n === 1 ? 20 : n <= 5 ? 28 : n <= 15 ? 34 : 40);
function hexRgb(h) { return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]; }

function symbolFor(n, color, dim) {
  return {
    type: "point-3d",
    symbolLayers: [{ type: "icon", resource: { href: badgeSvg(n, color, dim) }, size: sizeFor(n), anchor: "center" }],
    verticalOffset: { screenLength: n === 1 ? 22 : 30, maxWorldLength: 260, minWorldLength: 20 },
    callout: { type: "line", size: 1.2, color: [...hexRgb(color), dim ? 0.3 : 0.85], border: { color: [5, 8, 14, 0.5] } },
  };
}

// -------------------------------------------------------------------------
// Agrupación y capa
// -------------------------------------------------------------------------
function buildGroups() {
  const map = new Map();
  for (const r of B.rows) {
    if (!r.geometry || (B.visibleOids && !B.visibleOids.has(r.oid))) continue;
    const k = `${r.geometry.x.toFixed(4)}|${r.geometry.y.toFixed(4)}`; // ≈ 10 m
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(r);
  }
  const groups = [];
  for (const list of map.values()) {
    list.sort((a, b) => (URG_RANK[defaultColor(a)] ?? 9) - (URG_RANK[defaultColor(b)] ?? 9) || (a.end ?? Infinity) - (b.end ?? Infinity));
    // Color del punto: el más urgente (por defecto) o el dominante del criterio elegido
    const color = B.style.groupColor ? B.style.groupColor(list) : list.map((r) => B.style.color(r)).sort((a, b) => (URG_RANK[a] ?? 5) - (URG_RANK[b] ?? 5))[0];
    const emph = B.style.emphasis ? list.some((r) => B.style.emphasis(r)) : true;
    groups.push({ gid: list[0].oid, rows: list, n: list.length, color, dim: !emph, x: list[0].geometry.x, y: list[0].geometry.y, venue: list[0].venue });
  }
  return groups;
}

let refreshing = null;
async function refreshLayer() {
  // Si llegan varios cambios seguidos, se procesa sólo el último
  if (refreshing) { refreshing.again = true; return; }
  refreshing = { again: false };
  try {
    B.groups = buildGroups();
    B.byGroupOid = new Map(B.groups.map((g) => [g.gid, g]));
    B.groupOfOid = new Map();
    for (const g of B.groups) for (const r of g.rows) B.groupOfOid.set(r.oid, g.gid);
    const layer = B.layer;
    if (B.style.heat) {
      layer.renderer = B.style.heat;
    } else if (B.style.columns && B.style.visible) {
      // Columnas 3D (SDK): una por lugar, altura = nº de actividades, color = criterio
      const colH = (n) => 40 + Math.sqrt(n) * 60;
      layer.renderer = {
        type: "unique-value", field: layer.objectIdField, defaultSymbol: null,
        uniqueValueInfos: B.groups.map((g) => ({
          value: g.gid,
          symbol: {
            type: "point-3d",
            symbolLayers: [
              { type: "object", resource: { primitive: "cylinder" }, width: 26, depth: 26, height: colH(g.n), anchor: "bottom", material: { color: [...hexRgb(g.color), g.dim ? 0.25 : 0.92] } },
              { type: "object", resource: { primitive: "cylinder" }, width: 46, depth: 46, height: 3, anchor: "bottom", material: { color: [...hexRgb(g.color), g.dim ? 0.12 : 0.45] } },
            ],
          },
        })),
      };
    } else if (!B.style.visible) {
      // Sin marcadores (p. ej. zonas): renderer sin clases → no se dibuja nada
      layer.renderer = { type: "unique-value", field: layer.objectIdField, uniqueValueInfos: [], defaultSymbol: null };
    } else {
      // Una clase por combinación (nº, color, atenuado) con los OBJECTID representantes
      const classes = new Map();
      for (const g of B.groups) {
        const key = `${g.n}|${g.color}|${g.dim ? 1 : 0}`;
        if (!classes.has(key)) classes.set(key, { symbol: symbolFor(g.n, g.color, g.dim), values: [] });
        classes.get(key).values.push(g.gid);
      }
      layer.renderer = {
        type: "unique-value", field: layer.objectIdField, defaultSymbol: null,
        uniqueValueInfos: [...classes.values()].flatMap((c) => c.values.map((value) => ({ value, symbol: c.symbol }))),
      };
    }
    await rebuildRings();
  } finally {
    const again = refreshing.again;
    refreshing = null;
    if (again) refreshLayer();
  }
}

/** Leyenda compacta para el panel de capas (urgencia + recuento). */
function legendEntries() {
  if (B.style.heat || !B.style.visible || B.style.columns || B.style.groupColor) return null;
  return [
    { symbol: symbolFor(1, "#FF5577", false), label: "Termina en ≤ 3 días" },
    { symbol: symbolFor(1, "#FFC857", false), label: "Termina en ≤ 10 días" },
    { symbol: symbolFor(1, "#3CF2C4", false), label: "Termina en ≤ 45 días" },
    { symbol: symbolFor(1, "#6E9BFF", false), label: "Más de 45 días" },
    { symbol: symbolFor(12, "#3CF2C4", false), label: "Varias actividades en el mismo lugar (número)" },
  ];
}

// -------------------------------------------------------------------------
// Anillos animados (RenderNode)
// -------------------------------------------------------------------------
const VS = `#version 300 es
in vec3 a_pos; in vec4 a_col; in vec2 a_meta;
uniform mat4 u_mv, u_p;
out vec4 v_col; out vec2 v_meta;
void main() {
  v_col = a_col; v_meta = a_meta;
  vec4 mv = u_mv * vec4(a_pos, 1.0);
  gl_Position = u_p * mv;
  gl_PointSize = clamp(34000.0 / -mv.z, 14.0, 96.0) * (0.75 + 0.25 * min(a_col.a * 3.0, 1.0));
}`;
const FS = `#version 300 es
precision highp float;
in vec4 v_col; in vec2 v_meta;
uniform float u_t;
out vec4 o;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c) * 2.0;
  if (d > 1.0) discard;
  float ph = fract(u_t * 0.5 * v_meta.x + v_meta.y);
  float r1 = smoothstep(0.08, 0.0, abs(d - ph)) * (1.0 - ph);
  float ph2 = fract(ph + 0.5);
  float r2 = smoothstep(0.06, 0.0, abs(d - ph2)) * (1.0 - ph2) * 0.6;
  float a = (r1 + r2) * min(v_col.a, 1.0);
  o = vec4(v_col.rgb * a, a);
}`;

async function rebuildRings() {
  B.node?.dispose?.();
  B.node?.destroy();
  B.node = null;
  if (!B.style.visible || B.style.heat || B.style.columns || !B.layer?.visible || !B.groups.length) return;
  const [RenderNode, webgl] = await $arcgis.import(["@arcgis/core/views/3d/webgl/RenderNode.js", "@arcgis/core/views/3d/webgl.js"]);
  const view = B.ctx.view;
  const n = B.groups.length;
  const geo = new Float64Array(n * 3);
  B.groups.forEach((g, i) => geo.set([g.x, g.y, (B.elev.get(g.rows[0].oid) ?? 650) + 2], i * 3));
  const rc = new Float64Array(n * 3);
  webgl.toRenderCoordinates(view, geo, 0, { wkid: 4326 }, rc, 0, n);
  const origin = [rc[0], rc[1], rc[2]];
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 4), meta = new Float32Array(n * 2);
  const now = Date.now();
  B.groups.forEach((g, i) => {
    for (let k = 0; k < 3; k++) pos[i * 3 + k] = rc[i * 3 + k] - origin[k];
    const c = hexRgb(g.color).map((v) => v / 255);
    col.set([...c, g.dim ? 0.18 : Math.min(1.6, 0.7 + g.n * 0.05)], i * 4);
    const soonest = Math.min(...g.rows.map((r) => (r.end ? (r.end - now) / DAY : 90)));
    meta.set([soonest <= 3 ? 2.2 : soonest <= 10 ? 1.5 : 0.9, (g.gid * 0.618) % 1], i * 2);
  });
  const mv = new Float32Array(16);
  const Node = RenderNode.createSubclass({
    constructor() { this.consumes.required.push("composite-color"); this.produces = "composite-color"; },
    initialize() {
      const gl = this.gl;
      const sh = (t, src) => { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
      const p = gl.createProgram();
      gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS));
      ["a_pos", "a_col", "a_meta"].forEach((a, i) => gl.bindAttribLocation(p, i, a));
      gl.linkProgram(p);
      this.p = p;
      this.u = Object.fromEntries(["u_mv", "u_p", "u_t"].map((k) => [k, gl.getUniformLocation(p, k)]));
      this.vao = gl.createVertexArray();
      gl.bindVertexArray(this.vao);
      this.bufs = [[pos, 3], [col, 4], [meta, 2]].map(([data, size], i) => {
        const b = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, b);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, size, gl.FLOAT, false, 0, 0);
        return b;
      });
      gl.bindVertexArray(null);
      this.t0 = performance.now();
    },
    dispose() {
      const gl = this.gl;
      if (!gl) return;
      this.bufs?.forEach((b) => gl.deleteBuffer(b));
      gl.deleteVertexArray(this.vao);
      gl.deleteProgram(this.p);
    },
    render() {
      const out = this.bindRenderTarget();
      const gl = this.gl;
      const v = this.camera.viewMatrix;
      for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 3; c++) mv[c * 4 + r] = v[c * 4 + r];
        mv[12 + r] = v[r] * origin[0] + v[4 + r] * origin[1] + v[8 + r] * origin[2] + v[12 + r];
      }
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(this.p);
      gl.uniformMatrix4fv(this.u.u_mv, false, mv);
      gl.uniformMatrix4fv(this.u.u_p, false, this.camera.projectionMatrix);
      gl.uniform1f(this.u.u_t, (performance.now() - this.t0) / 1000);
      gl.bindVertexArray(this.vao);
      gl.drawArrays(gl.POINTS, 0, n);
      gl.bindVertexArray(null);
      gl.depthMask(true);
      scheduleRender(this, perfConfig().markerFps); // latido a baja cadencia: no redibuja la escena 60 veces/s
      return out;
    },
  });
  B.node = new Node({ view });
}

// -------------------------------------------------------------------------
// API
// -------------------------------------------------------------------------
/** Consulta mínima (id, punto y fecha de fin) para pintar los marcadores cuanto antes. */
async function quickRows(ctx) {
  const layer = ctx.activitiesLayer;
  const f = ctx.conf.analysis?.fields ?? {};
  const oid = layer.objectIdField;
  const out = [oid, f.end ?? "dtend", f.venue ?? "event_location"].filter(Boolean);
  const res = await layer.queryFeatures({ where: "1=1", outFields: out, returnGeometry: true, outSpatialReference: { wkid: 4326 } });
  return res.features.map((g) => {
    const a = g.attributes;
    const end = a[f.end ?? "dtend"];
    return { oid: a[oid], geometry: g.geometry, end: end == null ? null : new Date(end).getTime(), venue: a[f.venue ?? "event_location"] };
  });
}

async function loadElevation(ctx) {
  try {
    const Multipoint = await $arcgis.import("@arcgis/core/geometry/Multipoint.js");
    const pts = B.rows.filter((r) => r.geometry);
    const res = await ctx.map.ground.queryElevation(new Multipoint({ points: pts.map((r) => [r.geometry.x, r.geometry.y]), spatialReference: { wkid: 4326 } }));
    res.geometry.points.forEach((p, i) => B.elev.set(pts[i].oid, p[2]));
  } catch (err) { console.warn("[beacons] elevación por defecto", err); }
}

export async function initBeacons(ctx) {
  B.ctx = ctx;
  // 1) Pintado inmediato con la consulta ligera (la capa estaba silenciada)
  try { B.rows = await quickRows(ctx); }
  catch (err) { console.warn("[beacons] consulta rápida", err); B.rows = (await getAnalysisData(ctx)).rows; }

  // La simbología se aplica sobre la capa original (no hay capa duplicada)
  const src = ctx.activitiesLayer;
  B.layer = src;
  src.elevationInfo = { mode: "relative-to-scene" };
  src.popupEnabled = false;
  src.listMode = "show";
  src.visible = true;
  src.__amvLegend = legendEntries;
  const srcLv = await ctx.view.whenLayerView(src);
  B.lv = srcLv;
  const reactiveUtils = await $arcgis.import("@arcgis/core/core/reactiveUtils.js");
  reactiveUtils.watch(() => srcLv.filter, (f) => {
    B.visibleOids = f?.objectIds ? new Set(f.objectIds) : null;
    refreshLayer();
  });
  // Los anillos siguen la visibilidad de la capa
  reactiveUtils.watch(() => src.visible, () => rebuildRings());
  await refreshLayer();
  // 2) En segundo plano: datos completos (estado, temática…) y cota del terreno para los anillos
  getAnalysisData(ctx).then(async (data) => {
    B.rows = data.rows;
    await loadElevation(ctx);
    refreshLayer();
  }).catch((err) => console.warn("[beacons] datos completos", err));
}

export function setBeaconStyle(patch) {
  Object.assign(B.style, patch);
  if (B.ctx) refreshLayer();
}
export function resetBeaconStyle() {
  setBeaconStyle({ color: defaultColor, groupColor: null, emphasis: null, dim: 0.35, visible: true, heat: null, columns: false });
}

/** Capa de marcadores (la original, para hitTest) y grupo de un marcador (por OBJECTID representante). */
export const markerLayer = () => B.layer;
export const groupByGid = (gid) => B.byGroupOid.get(gid);
export const groupOfActivity = (oid) => B.byGroupOid.get(B.groupOfOid.get(oid));

/** Resalta actividades (OBJECTID original) resaltando sus marcadores. */
let hl = null;
export function highlightMarkers(oids) {
  hl?.remove();
  hl = null;
  if (!B.lv || !oids?.length) return;
  const gids = [...new Set(oids.map((o) => B.groupOfOid.get(o)).filter(Boolean))];
  if (gids.length) hl = B.lv.highlight(gids);
}


