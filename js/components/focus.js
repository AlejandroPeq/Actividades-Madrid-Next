/* =========================================================================
   focus.js — Encuadre de resultados
   -------------------------------------------------------------------------
   Regla de la aplicación: toda acción que filtre actividades (Buscar,
   Agenda, Indicadores, Smart Mapping…) lleva la cámara a la extensión de los
   resultados, dejando libre la zona que tapa el panel lateral (escritorio)
   o la hoja inferior (móvil). Con antirrebote para no encadenar vuelos.
   ========================================================================= */
let timer = 0, Extent = null;

/**
 * Móvil: cámara calculada para que un punto quede centrado en la franja de
 * escena visible encima de la hoja inferior (sin padding, que desplaza la
 * imagen y no la cámara). span: tamaño en metros de lo que debe caber.
 */
export async function focusPointMobile(ctx, pt, { span = 0, lift = 0, tilt = 50, duration = 1200 } = {}) {
  const view = ctx.view;
  if (!view || !pt) return;
  const hostR = document.getElementById("sceneContainer").getBoundingClientRect();
  const side = document.getElementById("sidePanel");
  const open = side?.classList.contains("is-open");
  const bottom = open ? Math.max(0, Math.min(hostR.height * 0.9, Math.round(hostR.bottom - side.getBoundingClientRect().top))) : 0;
  // Altura del terreno (la geometría no la trae; Madrid está a ~650 m)
  let z = 0;
  try {
    const Point = await $arcgis.import("@arcgis/core/geometry/Point.js");
    const p = new Point({ longitude: pt.x, latitude: pt.y });
    z = view.groundView?.elevationSampler?.queryElevation(p)?.z ?? (await view.map.ground.queryElevation(p)).geometry.z ?? 0;
  } catch { z = 650; /* altura media de Madrid */ }
  const H = hostR.height, W = hostR.width, stripH = H - bottom;
  const f = (1.08 * Math.hypot(W, H)) / 2 / Math.tan(((view.camera.fov || 55) * Math.PI) / 360); // ajuste empírico
  const delta = Math.atan((H / 2 - (stripH / 2 + lift)) / f); // subir el punto al centro de la franja
  const heading = view.camera.heading;
  const ray = (tilt * Math.PI) / 180 + delta; // rayo al punto, desde la vertical
  const dim = Math.max(120, Math.min(W, stripH * 1.5));
  const R = Math.max(500, Math.min(40000, span ? (span * f) / (0.8 * dim) : 700));
  const back = R * Math.sin(ray), up = R * Math.cos(ray);
  const hr = (heading * Math.PI) / 180;
  const mLat = 111320, mLon = 111320 * Math.cos((pt.y * Math.PI) / 180);
  const position = { type: "point", spatialReference: { wkid: 4326 }, x: pt.x - (back * Math.sin(hr)) / mLon, y: pt.y - (back * Math.cos(hr)) / mLat, z: z + up };
  return view.goTo({ position, heading, tilt }, { duration }).catch(() => {});
}

/** Móvil: encuadra una extensión (WGS84) en la franja visible encima de la hoja. */
function focusBoxMobile(ctx, xmin, ymin, xmax, ymax) {
  const cy = (ymin + ymax) / 2;
  const span = Math.max((xmax - xmin) * 111320 * Math.cos((cy * Math.PI) / 180), (ymax - ymin) * 111320);
  return focusPointMobile(ctx, { x: (xmin + xmax) / 2, y: cy }, { span, tilt: span > 4000 ? 40 : 50 });
}

/**
 * @param {object} ctx contexto del visor
 * @param {Array<{geometry?:{x:number,y:number}}>} rows actividades (geometría WGS84)
 * @param {{delay?:number}} [opts] espera antes de mover la cámara (ms)
 */
export function focusResults(ctx, rows, { delay = 650 } = {}) {
  clearTimeout(timer);
  timer = setTimeout(() => go(ctx, rows), delay);
}

async function go(ctx, rows) {
  const pts = (rows ?? []).filter((r) => r?.geometry).map((r) => [r.geometry.x, r.geometry.y]);
  if (!pts.length || !ctx.view) return;
  const view = ctx.view;
  // Con muchos resultados se descartan los extremos (percentiles 3–97): una
  // actividad lejana no debe alejar la cámara de todas las demás
  const xs = pts.map((p) => p[0]).sort((a, b) => a - b), ys = pts.map((p) => p[1]).sort((a, b) => a - b);
  const q = (arr, p) => arr[Math.min(arr.length - 1, Math.max(0, Math.round(p * (arr.length - 1))))];
  const trim = pts.length >= 20 ? 0.03 : 0;
  let xmin = q(xs, trim), xmax = q(xs, 1 - trim), ymin = q(ys, trim), ymax = q(ys, 1 - trim);
  if (ctx.isMobile?.()) {
    if (xmax - xmin < 0.003 && ymax - ymin < 0.003) return focusPointMobile(ctx, { x: (xmin + xmax) / 2, y: (ymin + ymax) / 2 }, { span: 300 });
    return focusBoxMobile(ctx, xmin, ymin, xmax, ymax);
  }
  // Un solo lugar (o muy juntos): acercar al punto
  if (xmax - xmin < 0.003 && ymax - ymin < 0.003) {
    return view.goTo({ target: [(xmin + xmax) / 2, (ymin + ymax) / 2], zoom: 16 }, { duration: 1100 }).catch(() => {});
  }
  const w = xmax - xmin, h = ymax - ymin;
  xmin -= w * 0.12; xmax += w * 0.12; ymin -= h * 0.15; ymax += h * 0.12;
  const host = document.getElementById("sceneContainer");
  const panelW = parseFloat(getComputedStyle(host).getPropertyValue("--panel-w")) || 0;
  if (panelW && host.clientWidth > panelW) {
    const f = panelW / host.clientWidth; // fracción tapada por el panel a la izquierda
    xmin -= (xmax - xmin) * f / (1 - f);
  }
  Extent ??= await $arcgis.import("@arcgis/core/geometry/Extent.js");
  view.goTo(new Extent({ xmin, ymin, xmax, ymax, spatialReference: { wkid: 4326 } }), { duration: 1200 }).catch(() => {});
}

/** Encuadra una extensión (p. ej. el distrito, barrio o sección elegidos) dejando libre el panel. */
export async function focusExtent(ctx, extent) {
  if (!extent || !ctx.view) return;
  Extent ??= await $arcgis.import("@arcgis/core/geometry/Extent.js");
  const e = extent;
  let { xmin, ymin, xmax, ymax } = e;
  if (ctx.isMobile?.() && e.spatialReference?.wkid === 4326) return focusBoxMobile(ctx, xmin, ymin, xmax, ymax);
  const w = xmax - xmin, h = ymax - ymin;
  xmin -= w * 0.08; xmax += w * 0.08; ymin -= h * 0.12; ymax += h * 0.08;
  const host = document.getElementById("sceneContainer");
  const panelW = parseFloat(getComputedStyle(host).getPropertyValue("--panel-w")) || 0;
  if (!ctx.isMobile?.() && panelW && host.clientWidth > panelW) { const f = panelW / host.clientWidth; xmin -= (xmax - xmin) * f / (1 - f); }
  else if (ctx.isMobile?.()) ymin -= (ymax - ymin) * 1.2;
  ctx.view.goTo(new Extent({ xmin, ymin, xmax, ymax, spatialReference: e.spatialReference }), { duration: 1300 }).catch(() => {});
}
