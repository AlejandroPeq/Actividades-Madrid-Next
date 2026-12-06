/* =========================================================================
   volume.js — Red Viva: red de partículas sobre la escena según la concentración
   -------------------------------------------------------------------------
   · Superficie de densidad (núcleo gaussiano) de las actividades sobre una
     malla regular: cuantas más actividades, más alta la "montaña".
   · Hereda los filtros comunes: la malla se genera sobre el ámbito elegido
     (todo Madrid, distritos, barrios, secciones o áreas dibujadas) y con
     las actividades que cumplen el resto de criterios. La resolución se
     adapta sola al tamaño del ámbito; al restablecer vuelve a la ciudad.
   · Se dibuja directamente en la escena con un RenderNode de WebGL2
     (nodos como partículas luminosas + malla de líneas), con mezcla
     aditiva y respetando la profundidad (los edificios la ocultan).
   · Todo lo visual (estilo, paleta, tamaño, brillo, velocidad) va en
     uniforms: cambiarlo no recalcula la malla.
   · El volumen sigue activo aunque se cierre el panel.
   ========================================================================= */
import { el, toggleSwitch, rangeSlider, chips, nf, toast, formField, formPanel } from "./dom.js";
import { getAnalysisData } from "./analysis.js";
import { getFilters, subscribe } from "./filters.js";
import { scheduleRender } from "./perf.js";

const M_LAT = 110540;

const PALETTES = {
  app: { title: "Escena", c: [[0.235, 0.949, 0.769], [0.431, 0.608, 1.0], [0.95, 1.0, 1.0]], css: "linear-gradient(90deg, rgba(60,242,196,.25), #3cf2c4, #6e9bff, #f2ffff)" },
  heat: { title: "Calor", c: [[1.0, 0.78, 0.25], [1.0, 0.33, 0.47], [1.0, 0.95, 0.9]], css: "linear-gradient(90deg, rgba(255,199,64,.25), #ffc740, #ff5577, #fff2e6)" },
  ice: { title: "Hielo", c: [[0.35, 0.55, 1.0], [0.55, 0.9, 1.0], [1.0, 1.0, 1.0]], css: "linear-gradient(90deg, rgba(90,140,255,.25), #5a8cff, #8ce6ff, #ffffff)" },
};
const RES = { low: 70, mid: 110, high: 160 };

// Estado compartido (sobrevive al cierre del panel)
const S = {
  node: null, data: null,
  visible: false, animate: true,
  heightPct: 55, smoothPct: 40,          // forma (recalculan la malla)
  res: "mid",                            // resolución de la malla
  style: "both", palette: "app",         // aspecto (sólo uniforms)
  sizePct: 50, glowPct: 50, speedPct: 50,
  peaks: [], stats: null, filterIds: null, scope: null,
};

// -------------------------------------------------------------------------
// Sincronización con los filtros comunes (ámbito + criterios)
// -------------------------------------------------------------------------
let watching = false, tRebuild = 0;
const notify = () => window.dispatchEvent(new CustomEvent("amv:volume", { detail: { visible: S.visible } }));
function scheduleRebuild(ctx, ms = 300) {
  if (!S.visible) return;
  clearTimeout(tRebuild);
  tRebuild = setTimeout(async () => { await rebuild(ctx); notify(); }, ms);
}
async function watchFilters(ctx) {
  if (watching || !ctx.activitiesLayer) return;
  watching = true;
  // Filtro de la capa (lo pone cualquier herramienta: filtros comunes, texto de Buscar, Agenda…)
  const [lv, reactiveUtils] = await Promise.all([ctx.view.whenLayerView(ctx.activitiesLayer), $arcgis.import("@arcgis/core/core/reactiveUtils.js")]);
  reactiveUtils.watch(() => lv.filter, (f) => {
    S.filterIds = f?.objectIds?.length ? new Set(f.objectIds) : null;
    scheduleRebuild(ctx);
  }, { initial: true });
  // Ámbito: define la extensión de la malla
  let sig = "";
  subscribe((st) => {
    const s = `${st.scope.level}|${[...st.scope.keys].join(",")}`;
    if (s !== sig) { sig = s; scheduleRebuild(ctx); }
  });
}

// -------------------------------------------------------------------------
// Superficie de densidad
// -------------------------------------------------------------------------
const lerp = (a, b, t) => a + (b - a) * t;
const mode = (arr, key) => { const c = new Map(); for (const r of arr) if (r[key]) c.set(r[key], (c.get(r[key]) ?? 0) + 1); return [...c.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]; };

async function buildSurface(rows, districts, scope) {
  // Extensión: la del ámbito o, sin ámbito, la de todos los distritos
  let xmin = Infinity, ymin = Infinity, xmax = -Infinity, ymax = -Infinity;
  const grow = (x, y) => { xmin = Math.min(xmin, x); xmax = Math.max(xmax, x); ymin = Math.min(ymin, y); ymax = Math.max(ymax, y); };
  if (scope?.extent) { grow(scope.extent.xmin, scope.extent.ymin); grow(scope.extent.xmax, scope.extent.ymax); }
  else for (const d of districts) { const e = d.geometry.extent; grow(e.xmin, e.ymin); grow(e.xmax, e.ymax); }
  if (!Number.isFinite(xmin)) for (const r of rows) grow(r.geometry.x, r.geometry.y);
  const lon0 = (xmin + xmax) / 2, lat0 = (ymin + ymax) / 2;
  const mLon = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const W = Math.max(400, (xmax - xmin) * mLon * 1.06), H = Math.max(400, (ymax - ymin) * M_LAT * 1.06);

  // Resolución adaptada al ámbito: de ~12 m (una sección) a 240 m (la ciudad)
  const cell = Math.max(12, Math.min(240, Math.max(W, H) / RES[S.res]));
  const f = Math.min(1, cell / 240); // 1 = escala ciudad
  const nx = Math.round(W / cell) + 1, ny = Math.round(H / cell) + 1;
  // En ámbitos pequeños se suaviza más (pocas actividades → cumbres menos puntiagudas)
  const sigma = cell * (1.2 + (S.smoothPct / 100) * 5) * lerp(2, 1, f);
  const reach = Math.ceil((3 * sigma) / cell);
  const dens = new Float32Array(nx * ny);
  const x0 = -W / 2, y0 = -H / 2;

  for (const r of rows) {
    const px = (r.geometry.x - lon0) * mLon, py = (r.geometry.y - lat0) * M_LAT;
    const ci = Math.round((px - x0) / cell), cj = Math.round((py - y0) / cell);
    for (let j = Math.max(0, cj - reach); j <= Math.min(ny - 1, cj + reach); j++) {
      const dy = y0 + j * cell - py;
      for (let i = Math.max(0, ci - reach); i <= Math.min(nx - 1, ci + reach); i++) {
        const dx = x0 + i * cell - px;
        dens[j * nx + i] += Math.exp(-(dx * dx + dy * dy) / (2 * sigma * sigma));
      }
    }
  }
  let max = 0;
  for (const v of dens) if (v > max) max = v;
  // Ámbitos pequeños: montañas más bajas, se lee el interior sin tapar la ciudad
  const maxH = lerp(60, 300, f) + lerp(420, 1700, f) * (S.heightPct / 100) * 1.6;

  // Recorte a la forma del ámbito (o del término municipal): los nodos de fuera no se dibujan.
  // Barrido por filas (par-impar): cruces de cada fila con los bordes → tramos interiores.
  const shapes = (scope?.units?.length ? scope.units : districts).map((u) => u.geometry).filter((g) => g?.rings);
  const mask = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    const lat = lat0 + (y0 + j * cell) / M_LAT;
    for (const g of shapes) {
      const e = g.extent;
      if (e && (lat < e.ymin || lat > e.ymax)) continue;
      const xs = [];
      for (const ring of g.rings) {
        for (let k = 0, n = ring.length; k < n; k++) {
          const [x1, y1] = ring[k], [x2, y2] = ring[(k + 1) % n];
          if ((y1 > lat) !== (y2 > lat)) xs.push(x1 + ((lat - y1) * (x2 - x1)) / (y2 - y1));
        }
      }
      xs.sort((p, q) => p - q);
      for (let p = 0; p + 1 < xs.length; p += 2) {
        const ia = Math.max(0, Math.ceil(((xs[p] - lon0) * mLon - x0) / cell));
        const ib = Math.min(nx - 1, Math.floor(((xs[p + 1] - lon0) * mLon - x0) / cell));
        for (let i = ia; i <= ib; i++) mask[j * nx + i] = 1;
      }
    }
  }
  const pos = new Float32Array(nx * ny * 3);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i;
    pos[k * 3] = x0 + i * cell;
    pos[k * 3 + 1] = y0 + j * cell;
    pos[k * 3 + 2] = !mask[k] ? -1 : max ? Math.pow(dens[k] / max, 1.1) * maxH : 0;
  }
  const idx = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i;
    if (i < nx - 1) idx.push(k, k + 1);
    if (j < ny - 1) idx.push(k, k + nx);
  }

  // Cumbres: máximos locales
  const peaks = [];
  for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const k = j * nx + i, v = dens[k];
    if (v < max * (f < 1 ? 0.05 : 0.18)) continue;
    let top = true;
    for (let dj = -2; dj <= 2 && top; dj++) for (let di = -2; di <= 2; di++) {
      const jj = j + dj, ii = i + di;
      if ((di || dj) && jj >= 0 && jj < ny && ii >= 0 && ii < nx && dens[jj * nx + ii] > v) { top = false; break; }
    }
    if (top) peaks.push({ v, lon: lon0 + (x0 + i * cell) / mLon, lat: lat0 + (y0 + j * cell) / M_LAT });
  }
  peaks.sort((a, b) => b.v - a.v);
  // Nombre de cada cumbre según la escala del ámbito
  const lvl = scope?.units?.length ? scope.level : "city";
  const top = peaks.slice(0, lvl === "city" ? 6 : 8).map((p) => {
    const near = rows.filter((r) => Math.hypot((r.geometry.x - p.lon) * mLon, (r.geometry.y - p.lat) * M_LAT) < sigma * 1.5);
    if (lvl === "city") return { ...p, n: near.length, label: mode(near, "district") ?? "—", venue: null };
    if (lvl === "barrio" || lvl === "section") return { ...p, n: near.length, label: mode(near, "venue") ?? "—", venue: mode(near, "barrio") };
    return { ...p, n: near.length, label: mode(near, "barrio") ?? "—", venue: mode(near, "venue") };
  }).filter((p) => p.n).sort((a, b) => b.n - a.n);

  return { lon0, lat0, pos, idx: new Uint32Array(idx), maxH, peaks: top, nx, ny, scale: f, cell: Math.round(cell) };
}

// -------------------------------------------------------------------------
// Nodo de render (WebGL2)
// -------------------------------------------------------------------------
const VS = `#version 300 es
in vec3 a_pos;
uniform mat4 u_mv, u_p;
uniform float u_t, u_grow, u_anim, u_maxH, u_point, u_scale, u_size;
out float v_h;
void main() {
  float outside = a_pos.z < -0.5 ? 1.0 : 0.0;
  float nh = max(a_pos.z, 0.0) / u_maxH;
  float h = max(a_pos.z, 0.0) * u_grow;
  // Respiración suave de las montañas
  h *= 1.0 + u_anim * 0.07 * sin(u_t * 1.25 + (a_pos.x * 0.0011 + a_pos.y * 0.0008) / u_scale);
  // Onda que recorre el ámbito desde el centro
  float d = length(a_pos.xy);
  float ring = mod(u_t * 1100.0 * u_scale, 22000.0 * u_scale);
  float wv = 500.0 * u_scale;
  h += u_anim * 70.0 * min(1.0, u_scale * 1.6) * (0.25 + nh) * exp(-pow(d - ring, 2.0) / (2.0 * wv * wv));
  v_h = outside > 0.5 ? -1.0 : clamp(nh, 0.0, 1.0);
  vec4 mv = u_mv * vec4(a_pos.xy, h + 12.0, 1.0);
  gl_Position = u_p * mv;
  gl_PointSize = u_point > 0.5 ? clamp(90000.0 * max(u_scale, 0.45) / -mv.z, 2.0, 22.0) * (0.45 + 1.1 * v_h) * u_size : 1.0;
}`;

const FS_POINT = `#version 300 es
precision highp float;
in float v_h;
uniform vec3 u_c0, u_c1, u_c2;
uniform float u_glow;
out vec4 o;
void main() {
  if (v_h < -0.01) discard; // fuera del ámbito
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  if (d > 0.5) discard;
  float a = smoothstep(0.5, 0.0, d);
  vec3 col = v_h < 0.5 ? mix(u_c0, u_c1, v_h * 2.0) : mix(u_c1, u_c2, (v_h - 0.5) * 2.0);
  float alpha = v_h < 0.01 ? 0.05 : 0.22 + 0.78 * smoothstep(0.0, 0.6, v_h);
  o = vec4(col * a * u_glow, a * alpha);
}`;

const FS_LINE = `#version 300 es
precision highp float;
in float v_h;
uniform vec3 u_c0, u_c1, u_c2;
uniform float u_glow;
out vec4 o;
void main() {
  if (v_h < -0.01) discard; // fuera del ámbito
  vec3 col = mix(u_c0, u_c1, v_h);
  float a = (v_h < 0.01 ? 0.012 : 0.04 + 0.5 * smoothstep(0.0, 0.7, v_h)) * u_glow;
  o = vec4(col * a, a);
}`;

const UNIFORMS = ["u_mv", "u_p", "u_t", "u_grow", "u_anim", "u_maxH", "u_point", "u_scale", "u_size", "u_c0", "u_c1", "u_c2", "u_glow"];

async function createNode(view, surf) {
  const [RenderNode, webgl] = await $arcgis.import([
    "@arcgis/core/views/3d/webgl/RenderNode.js",
    "@arcgis/core/views/3d/webgl.js",
  ]);

  // Cota base: elevación del terreno en el centro del ámbito
  let base = 650;
  try {
    const Point = await $arcgis.import("@arcgis/core/geometry/Point.js");
    const r = await view.map.ground.queryElevation(new Point({ longitude: surf.lon0, latitude: surf.lat0 }));
    if (Number.isFinite(r?.geometry?.z)) base = r.geometry.z;
  } catch { /* se usa la cota por defecto */ }

  const local = new Float64Array(16);
  webgl.renderCoordinateTransformAt(view, [surf.lon0, surf.lat0, base], { wkid: 4326 }, local);
  const mv = new Float32Array(16);

  const Node = RenderNode.createSubclass({
    constructor() {
      this.consumes.required.push("composite-color");
      this.produces = "composite-color";
    },
    initialize() {
      const gl = this.gl;
      const compile = (type, src) => {
        const sh = gl.createShader(type);
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
        return sh;
      };
      const program = (fs) => {
        const p = gl.createProgram();
        gl.attachShader(p, compile(gl.VERTEX_SHADER, VS));
        gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
        gl.bindAttribLocation(p, 0, "a_pos");
        gl.linkProgram(p);
        const u = {};
        for (const n of UNIFORMS) u[n] = gl.getUniformLocation(p, n);
        return { p, u };
      };
      this.points = program(FS_POINT);
      this.lines = program(FS_LINE);
      this.vao = gl.createVertexArray();
      gl.bindVertexArray(this.vao);
      this.vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
      gl.bufferData(gl.ARRAY_BUFFER, surf.pos, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      this.ibo = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, surf.idx, gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      this.count = surf.pos.length / 3;
      this.lineCount = surf.idx.length;
      this.t0 = this.last = performance.now();
      this.tAnim = 0;
    },
    dispose() {
      const gl = this.gl;
      if (gl) { gl.deleteBuffer(this.vbo); gl.deleteBuffer(this.ibo); gl.deleteVertexArray(this.vao); gl.deleteProgram(this.points.p); gl.deleteProgram(this.lines.p); }
    },
    render() {
      const out = this.bindRenderTarget();
      const gl = this.gl;
      const v = this.camera.viewMatrix;
      for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
        let s = 0;
        for (let k = 0; k < 4; k++) s += v[k * 4 + r] * local[c * 4 + k];
        mv[c * 4 + r] = s;
      }
      const now = performance.now();
      const grow = Math.min(1, (now - this.t0) / 2200);
      const eased = 1 - Math.pow(1 - grow, 3);
      // Tiempo de animación con velocidad regulable (0,25× – 2,5×)
      if (S.animate) this.tAnim += ((now - this.last) / 1000) * (0.25 + (S.speedPct / 100) * 2.25);
      this.last = now;
      const pal = PALETTES[S.palette].c;
      const size = 0.4 + (S.sizePct / 100) * 1.6;
      const glow = 0.25 + (S.glowPct / 100) * 1.5; // 50 % = aspecto original

      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindVertexArray(this.vao);
      const passes = [];
      if (S.style !== "points") passes.push([this.lines, 0]);
      if (S.style !== "mesh") passes.push([this.points, 1]);
      for (const [prog, isPoint] of passes) {
        gl.useProgram(prog.p);
        gl.uniformMatrix4fv(prog.u.u_mv, false, mv);
        gl.uniformMatrix4fv(prog.u.u_p, false, this.camera.projectionMatrix);
        gl.uniform1f(prog.u.u_t, this.tAnim);
        gl.uniform1f(prog.u.u_grow, eased);
        gl.uniform1f(prog.u.u_anim, S.animate ? 1 : 0);
        gl.uniform1f(prog.u.u_maxH, surf.maxH);
        gl.uniform1f(prog.u.u_point, isPoint);
        gl.uniform1f(prog.u.u_scale, Math.max(0.05, surf.scale));
        gl.uniform1f(prog.u.u_size, size);
        gl.uniform1f(prog.u.u_glow, glow);
        gl.uniform3fv(prog.u.u_c0, pal[0]);
        gl.uniform3fv(prog.u.u_c1, pal[1]);
        gl.uniform3fv(prog.u.u_c2, pal[2]);
        if (isPoint) gl.drawArrays(gl.POINTS, 0, this.count);
        else gl.drawElements(gl.LINES, this.lineCount, gl.UNSIGNED_INT, 0);
      }
      gl.bindVertexArray(null);
      gl.depthMask(true);
      if (S.animate || grow < 1) scheduleRender(this);
      return out;
    },
  });
  return new Node({ view });
}

// -------------------------------------------------------------------------
// Control
// -------------------------------------------------------------------------
async function rebuild(ctx) {
  S.node?.dispose?.();
  S.node?.destroy();
  S.node = null;
  if (!S.visible) return;
  watchFilters(ctx);
  const data = (S.data ??= await getAnalysisData(ctx));
  const scope = getFilters().scope;
  S.scope = scope.units.length ? scope : null;
  // Actividades: las del filtro activo en la capa (ya incluye el ámbito y los criterios)
  const rows = data.rows.filter((r) => r.geometry && (!S.filterIds || S.filterIds.has(r.oid)));
  const seq = (S.seq = (S.seq ?? 0) + 1);
  const surf = await buildSurface(rows, data.districts, S.scope);
  if (seq !== S.seq) return; // ya hay una reconstrucción más reciente
  S.peaks = surf.peaks;
  S.stats = { rows: rows.length, nodes: surf.nx * surf.ny, cell: surf.cell };
  const node = await createNode(ctx.view, surf);
  if (seq !== S.seq || !S.visible) { node.dispose?.(); node.destroy(); return; }
  S.node?.dispose?.(); S.node?.destroy();
  S.node = node;
}
const repaint = () => S.node?.requestRender?.();

/** API para la guía y la paleta: activar el volumen sin abrir el panel. */
export async function showVolume(ctx, on = true) {
  S.visible = on;
  await rebuild(ctx);
  notify();
}

export async function mount(root, ctx) {
  await ctx.ready;
  const intro = el("p", "tool-intro");
  intro.append(el("span", null, "La altura indica cuántas actividades se concentran en cada zona. Se genera sobre el ámbito y los criterios de los filtros: elige un barrio y la malla se calcula para él; restablece y vuelve a toda la ciudad."));
  root.append(intro);

  const box = el("div", "vol");
  const busy = (on) => box.classList.toggle("is-busy", on);
  const sw = (label, checked, onChange) => { const l = el("label", "an-mapsync"); l.append(toggleSwitch(checked, label, onChange), el("span", null, label)); return l; };

  const visSwitch = sw("Mostrar Red Viva", S.visible, async (v) => {
    S.visible = v; busy(true);
    try { await rebuild(ctx); renderInfo(); if (v) toast("Red Viva activada"); }
    catch (e) { console.error("[volume]", e); toast("No se pudo crear la Red Viva"); }
    finally { busy(false); }
  });
  const debounce = (fn, ms) => { let t = 0; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  const reshape = debounce(() => rebuild(ctx).then(renderInfo), 240);

  const legend = el("div", "vol-legend");
  const legendBar = el("i");
  legend.append(el("span", null, "Menos"), legendBar, el("span", null, "Más actividades"));
  const paintLegend = () => { legendBar.style.background = PALETTES[S.palette].css; };
  paintLegend();

  // Forma de la malla
  const shape = [
    formField("Altura de las montañas", rangeSlider(S.heightPct, "Altura", (v) => { S.heightPct = Math.round(v * 100); reshape(); }), { full: true }),
    formField("Suavizado", rangeSlider(S.smoothPct, "Suavizado", (v) => { S.smoothPct = Math.round(v * 100); reshape(); }), { full: true }),
    formField("Resolución de la malla", chips([{ id: "low", title: "Gruesa" }, { id: "mid", title: "Media" }, { id: "high", title: "Fina" }], S.res, (id) => { S.res = id; reshape(); }), { full: true }),
  ];
  // Aspecto (instantáneo: no recalcula)
  const look = [
    formField("Estilo", chips([{ id: "both", title: "Partículas y malla" }, { id: "points", title: "Partículas" }, { id: "mesh", title: "Malla" }], S.style, (id) => { S.style = id; repaint(); }), { full: true }),
    formField("Paleta", chips(Object.entries(PALETTES).map(([id, p]) => ({ id, title: p.title })), S.palette, (id) => { S.palette = id; paintLegend(); repaint(); }), { full: true }),
    formField("Tamaño de las partículas", rangeSlider(S.sizePct, "Tamaño", (v) => { S.sizePct = Math.round(v * 100); repaint(); }), { full: true }),
    formField("Brillo", rangeSlider(S.glowPct, "Brillo", (v) => { S.glowPct = Math.round(v * 100); repaint(); }), { full: true }),
    formField("Velocidad de la animación", rangeSlider(S.speedPct, "Velocidad", (v) => { S.speedPct = Math.round(v * 100); repaint(); }), { full: true }),
    formField("Leyenda", legend, { full: true }),
  ];
  box.append(formPanel([...shape, ...look], [visSwitch, sw("Animación", S.animate, (v) => { S.animate = v; repaint(); })]));

  const info = el("div");
  const infoTitle = el("div", "section-title", "Cumbres de actividad");
  box.append(infoTitle, info);
  function renderInfo() {
    if (!S.visible || !S.peaks.length) { info.replaceChildren(el("p", "empty", S.visible ? "No hay actividades con estos filtros." : "Activa la Red Viva para ver las cumbres.")); return; }
    infoTitle.textContent = S.scope ? `Zonas más activas · ${S.scope.name}` : "Cumbres de actividad";
    const ol = el("ol", "rank");
    for (const p of S.peaks) {
      const li = el("li", null, null, { tabindex: "0", role: "button" });
      const name = el("span", null, p.label);
      if (p.venue) name.append(el("small", "vol-venue", p.venue));
      li.append(name, el("b", null, `${nf.format(p.n)}`));
      const go = () => ctx.view.goTo({ target: [p.lon, p.lat], zoom: S.scope ? 16 : 14, tilt: 62 }, { duration: 1600 }).catch(() => {});
      li.addEventListener("click", go);
      li.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
      ol.append(li);
    }
    const note = el("p", "an-card__note", `${S.scope ? `Ámbito: ${S.scope.name}` : "Toda la ciudad"} · malla de ${S.stats.cell} m · ${nf.format(S.stats.rows)} actividades · ${nf.format(S.stats.nodes)} partículas`);
    info.replaceChildren(ol, note);
  }
  renderInfo();
  root.append(box);
  watchFilters(ctx);
  const syncSwitch = () => { const i = visSwitch.querySelector("input"); if (i) i.checked = S.visible; };
  window.addEventListener("amv:volume", () => { syncSwitch(); renderInfo(); });
  return { onShow: () => { syncSwitch(); renderInfo(); } };
}
