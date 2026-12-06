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
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  let xmin = Math.min(...xs), xmax = Math.max(...xs), ymin = Math.min(...ys), ymax = Math.max(...ys);
  // Un solo lugar (o muy juntos): acercar al punto
  if (xmax - xmin < 0.003 && ymax - ymin < 0.003) {
    return view.goTo({ target: [(xmin + xmax) / 2, (ymin + ymax) / 2], zoom: 16 }, { duration: 1100 }).catch(() => {});
  }
  const w = xmax - xmin, h = ymax - ymin;
  xmin -= w * 0.12; xmax += w * 0.12; ymin -= h * 0.15; ymax += h * 0.12;
  const host = document.getElementById("sceneContainer");
  const panelW = parseFloat(getComputedStyle(host).getPropertyValue("--panel-w")) || 0;
  if (!ctx.isMobile?.() && panelW && host.clientWidth > panelW) {
    const f = panelW / host.clientWidth; // fracción tapada por el panel a la izquierda
    xmin -= (xmax - xmin) * f / (1 - f);
  } else if (ctx.isMobile?.()) {
    ymin -= (ymax - ymin) * 1.2; // la hoja inferior tapa media pantalla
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
  const w = xmax - xmin, h = ymax - ymin;
  xmin -= w * 0.08; xmax += w * 0.08; ymin -= h * 0.12; ymax += h * 0.08;
  const host = document.getElementById("sceneContainer");
  const panelW = parseFloat(getComputedStyle(host).getPropertyValue("--panel-w")) || 0;
  if (!ctx.isMobile?.() && panelW && host.clientWidth > panelW) { const f = panelW / host.clientWidth; xmin -= (xmax - xmin) * f / (1 - f); }
  else if (ctx.isMobile?.()) ymin -= (ymax - ymin) * 1.2;
  ctx.view.goTo(new Extent({ xmin, ymin, xmax, ymax, spatialReference: e.spatialReference }), { duration: 1300 }).catch(() => {});
}
