/* =========================================================================
   fx.js — Efectos 3D en GPU para la herramienta de visualización
   -------------------------------------------------------------------------
   Flujo de luz a lo largo de la ruta de Descubre (RenderNode del SDK):
   pulsos que recorren el itinerario en el sentido de la marcha.
   ========================================================================= */

import { scheduleRender } from "./perf.js";

// =========================================================================
// Flujo animado a lo largo de una ruta (sentido de la marcha)
// =========================================================================
const FLOW_VS = `#version 300 es
in vec3 a_pos; in vec3 a_dir; in vec2 a_prm; // prm: lado (-1/1), distancia recorrida (m)
uniform mat4 u_mv, u_p;
uniform float u_width;
out float v_side; out float v_along;
void main() {
  vec4 p = u_mv * vec4(a_pos, 1.0);
  vec3 t = normalize(mat3(u_mv) * a_dir);
  vec3 side = normalize(cross(t, p.xyz));
  p.xyz += side * a_prm.x * u_width * max(1.0, -p.z / 700.0); // grosor visible también de lejos
  gl_Position = u_p * p;
  v_side = a_prm.x; v_along = a_prm.y;
}`;
const FLOW_FS = `#version 300 es
precision highp float;
in float v_side; in float v_along;
uniform float u_t, u_spacing, u_total;
out vec4 o;
void main() {
  float u = fract(v_along / u_spacing - u_t * 0.55);
  float comet = smoothstep(0.35, 0.96, u) * (1.0 - smoothstep(0.96, 1.0, u));
  float core = 1.0 - v_side * v_side;
  float k = clamp(v_along / max(u_total, 1.0), 0.0, 1.0);
  vec3 col = mix(vec3(0.235, 0.949, 0.769), vec3(0.431, 0.608, 1.0), k);
  float a = core * (0.18 + 1.1 * comet);
  o = vec4(mix(col, vec3(1.0), comet * core * 0.6) * a, a);
}`;

/**
 * Flujo de luz que recorre una ruta en su sentido.
 * @param {object} view SceneView
 * @param {number[][]} path puntos [lon, lat, z] (z absoluta, m)
 */
export async function createFlow(view, path, { width = 5, spacing = 140 } = {}) {
  if (path.length < 2) return { remove() {} };
  const [RenderNode, webgl] = await $arcgis.import(["@arcgis/core/views/3d/webgl/RenderNode.js", "@arcgis/core/views/3d/webgl.js"]);
  const n = path.length;
  const geo = new Float64Array(path.flat());
  const rc = new Float64Array(n * 3);
  webgl.toRenderCoordinates(view, geo, 0, { wkid: 4326 }, rc, 0, n);
  const origin = [rc[0], rc[1], rc[2]];
  // Tira de triángulos: 2 vértices por punto (lado -1 / +1)
  const pos = new Float32Array(n * 2 * 3), dir = new Float32Array(n * 2 * 3), prm = new Float32Array(n * 2 * 2);
  let along = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
    const d = [rc[b * 3] - rc[a * 3], rc[b * 3 + 1] - rc[a * 3 + 1], rc[b * 3 + 2] - rc[a * 3 + 2]];
    if (i > 0) along += Math.hypot(rc[i * 3] - rc[i * 3 - 3], rc[i * 3 + 1] - rc[i * 3 - 2], rc[i * 3 + 2] - rc[i * 3 - 1]);
    for (let s = 0; s < 2; s++) {
      const v = i * 2 + s;
      for (let k = 0; k < 3; k++) { pos[v * 3 + k] = rc[i * 3 + k] - origin[k]; dir[v * 3 + k] = d[k]; }
      prm[v * 2] = s ? 1 : -1;
      prm[v * 2 + 1] = along;
    }
  }
  const total = along;
  const mv = new Float32Array(16);
  const Node = RenderNode.createSubclass({
    constructor() { this.consumes.required.push("composite-color"); this.produces = "composite-color"; },
    initialize() {
      const gl = this.gl;
      const sh = (t, src) => { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
      const p = gl.createProgram();
      gl.attachShader(p, sh(gl.VERTEX_SHADER, FLOW_VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FLOW_FS));
      ["a_pos", "a_dir", "a_prm"].forEach((a, i) => gl.bindAttribLocation(p, i, a));
      gl.linkProgram(p);
      this.p = p;
      this.u = Object.fromEntries(["u_mv", "u_p", "u_t", "u_width", "u_spacing", "u_total"].map((k) => [k, gl.getUniformLocation(p, k)]));
      this.vao = gl.createVertexArray();
      gl.bindVertexArray(this.vao);
      this.bufs = [[pos, 3], [dir, 3], [prm, 2]].map(([data, size], i) => {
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
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(this.p);
      gl.uniformMatrix4fv(this.u.u_mv, false, mv);
      gl.uniformMatrix4fv(this.u.u_p, false, this.camera.projectionMatrix);
      gl.uniform1f(this.u.u_t, (performance.now() - this.t0) / 1000);
      gl.uniform1f(this.u.u_width, width);
      gl.uniform1f(this.u.u_spacing, spacing);
      gl.uniform1f(this.u.u_total, total);
      gl.bindVertexArray(this.vao);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, n * 2);
      gl.bindVertexArray(null);
      gl.depthMask(true);
      scheduleRender(this);
      return out;
    },
  });
  const node = new Node({ view });
  return { remove() { node.dispose?.(); node.destroy(); } };
}

// =========================================================================
// Destellos de dirección a lo largo de un trayecto
//   Trazos finos de luz con estela que se deslizan por la línea en el sentido
//   de la marcha. Grosor constante en pantalla (px) en todo el recorrido.
// =========================================================================
const STREAK_VS = `#version 300 es
in vec3 a_pos; in vec3 a_dir; in vec2 a_prm; in vec3 a_col; // prm: lado (-1/1), distancia recorrida (m)
uniform mat4 u_mv, u_p;
uniform float u_px, u_vh;
out float v_side; out float v_along; out vec3 v_col;
void main() {
  vec4 p = u_mv * vec4(a_pos, 1.0);
  vec3 t = normalize(mat3(u_mv) * a_dir);
  vec3 side = normalize(cross(t, p.xyz));
  // Ancho constante en píxeles: tamaño de un píxel a la profundidad del vértice
  float pix = 2.0 * -p.z / (u_p[1][1] * u_vh);
  p.xyz += side * a_prm.x * u_px * pix;
  gl_Position = u_p * p;
  v_side = a_prm.x; v_along = a_prm.y; v_col = a_col;
}`;
const STREAK_FS = `#version 300 es
precision highp float;
in float v_side; in float v_along; in vec3 v_col;
uniform float u_t, u_period, u_speed, u_len;
out vec4 o;
void main() {
  float u = fract((v_along - u_t * u_speed) / u_period);   // 0 = cola … u_len = cabeza
  if (u > u_len) discard;
  float k = u / u_len;                                       // la estela se apaga hacia atrás
  float s = abs(v_side);
  float edge = 1.0 - smoothstep(0.35, 1.0, s);
  float a = pow(k, 1.6) * edge;
  vec3 col = mix(v_col, vec3(1.0), 0.45 + 0.45 * pow(k, 6.0));
  o = vec4(col * a, a);
}`;

/**
 * @param {object} view SceneView
 * @param {{lon:number, lat:number, z:number, color:number[]}[]} pts puntos en orden de marcha (z absoluta)
 */
export async function createStreaks(view, pts, { px = 2.2, period = 120, speed = 60, len = 0.28 } = {}) {
  if (pts.length < 2) return { remove() {} };
  const [RenderNode, webgl] = await $arcgis.import(["@arcgis/core/views/3d/webgl/RenderNode.js", "@arcgis/core/views/3d/webgl.js"]);
  const n = pts.length;
  const geo = new Float64Array(n * 3);
  pts.forEach((p, i) => { geo[i * 3] = p.lon; geo[i * 3 + 1] = p.lat; geo[i * 3 + 2] = p.z; });
  const rc = new Float64Array(n * 3);
  webgl.toRenderCoordinates(view, geo, 0, { wkid: 4326 }, rc, 0, n);
  const origin = [rc[0], rc[1], rc[2]];
  const pos = new Float32Array(n * 6), dir = new Float32Array(n * 6), prm = new Float32Array(n * 4), col = new Float32Array(n * 6);
  let along = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
    const d = [rc[b * 3] - rc[a * 3], rc[b * 3 + 1] - rc[a * 3 + 1], rc[b * 3 + 2] - rc[a * 3 + 2]];
    if (i > 0) along += Math.hypot(rc[i * 3] - rc[i * 3 - 3], rc[i * 3 + 1] - rc[i * 3 - 2], rc[i * 3 + 2] - rc[i * 3 - 1]);
    for (let s2 = 0; s2 < 2; s2++) {
      const v = i * 2 + s2;
      for (let k = 0; k < 3; k++) { pos[v * 3 + k] = rc[i * 3 + k] - origin[k]; dir[v * 3 + k] = d[k]; col[v * 3 + k] = pts[i].color[k] / 255; }
      prm[v * 2] = s2 ? 1 : -1;
      prm[v * 2 + 1] = along;
    }
  }
  const mv = new Float32Array(16);
  const Node = RenderNode.createSubclass({
    constructor() { this.consumes.required.push("composite-color"); this.produces = "composite-color"; },
    initialize() {
      const gl = this.gl;
      const sh = (t, src) => { const x = gl.createShader(t); gl.shaderSource(x, src); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
      const p = gl.createProgram();
      gl.attachShader(p, sh(gl.VERTEX_SHADER, STREAK_VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, STREAK_FS));
      ["a_pos", "a_dir", "a_prm", "a_col"].forEach((a, i) => gl.bindAttribLocation(p, i, a));
      gl.linkProgram(p);
      this.p = p;
      this.u = Object.fromEntries(["u_mv", "u_p", "u_t", "u_px", "u_vh", "u_period", "u_speed", "u_len"].map((k) => [k, gl.getUniformLocation(p, k)]));
      this.vao = gl.createVertexArray();
      gl.bindVertexArray(this.vao);
      this.bufs = [[pos, 3], [dir, 3], [prm, 2], [col, 3]].map(([data, size], i) => {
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
      // Siempre visible (también entre edificios): la dirección se lee desde cualquier vista
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(this.p);
      gl.uniformMatrix4fv(this.u.u_mv, false, mv);
      gl.uniformMatrix4fv(this.u.u_p, false, this.camera.projectionMatrix);
      gl.uniform1f(this.u.u_t, (performance.now() - this.t0) / 1000);
      gl.uniform1f(this.u.u_px, px * (window.devicePixelRatio || 1));
      gl.uniform1f(this.u.u_vh, gl.drawingBufferHeight);
      gl.uniform1f(this.u.u_period, period);
      gl.uniform1f(this.u.u_speed, speed);
      gl.uniform1f(this.u.u_len, len);
      gl.bindVertexArray(this.vao);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, n * 2);
      gl.bindVertexArray(null);
      gl.depthMask(true);
      gl.enable(gl.DEPTH_TEST);
      scheduleRender(this);
      return out;
    },
  });
  const node = new Node({ view });
  return { remove() { node.dispose?.(); node.destroy(); } };
}
