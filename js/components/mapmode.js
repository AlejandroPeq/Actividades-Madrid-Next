/* =========================================================================
   mapmode.js — Modo noche / modo claro del mapa y etiquetas para ubicarse
   -------------------------------------------------------------------------
   · Botón de la cabecera: alterna entre el mapa base oscuro (el de la
     escena, por defecto) y uno claro (lona gris claro 3D de Esri).
   · No se añade ninguna capa ni se cambia lo que la escena muestra u oculta:
     la visibilidad de las capas del mapa base (lugares y etiquetas,
     edificios) es la guardada en la escena; el mapa claro copia esa misma.
   · Sólo se enfatiza el texto de las etiquetas del mapa base según el mapa:
     blanco sobre el oscuro, oscuro sobre el claro.
   · Al identificar una actividad se quitan las sombras para leer el plano.
   ========================================================================= */
import { icon } from "./dom.js";

const KEY = "amv:mapMode";
const M = { mode: "dark", dark: null, light: null, btn: null, shadows: null, busy: false, lighting: null, bld: null, bldRenderer: null };

// Edificios en modo claro: gris muy claro, sin aristas (dibujarlas ralentiza la escena)
const LIGHT_BUILDINGS = { type: "simple", symbol: { type: "mesh-3d", symbolLayers: [{ type: "fill", material: { color: [232, 236, 241], colorMixMode: "replace" } }] } };

let LABEL_OPACITY = 1;  // conf.ui.mapModes.labelOpacity (1 = texto pleno)

/** Texto y halo de las etiquetas según el mapa: blanco sobre oscuro, oscuro sobre claro. */
const LABEL_TXT = {
  dark: { color: [255, 255, 255], halo: [8, 12, 19] },
  light: { color: [28, 37, 48], halo: [255, 255, 255] },
};

/**
 * Enfatiza los textos de la capa de etiquetas del mapa base (la opacidad de la
 * capa no les afecta): un único color de texto y de halo para todas sus clases,
 * a partir de las etiquetas originales (que se guardan la primera vez).
 */
async function styleLabels(layer, mode) {
  if (layer.__amvMode === mode) return;
  layer.__amvMode = mode;
  try {
    await layer.load();
    layer.__amvOrig ??= layer.labelingInfo ?? [];
    if (!layer.__amvOrig.length) return;
    const t = LABEL_TXT[mode];
    layer.labelingInfo = layer.__amvOrig.map((lc) => {
      const c = lc.clone();
      c.symbol?.symbolLayers?.forEach((sl) => {
        if (sl.material) sl.material = { color: [...t.color, LABEL_OPACITY] };
        sl.halo = { color: [...t.halo, LABEL_OPACITY], size: Math.max(1.4, sl.halo?.size ?? 0) };
      });
      return c;
    });
  } catch (err) { console.warn("[mapmode] etiquetas del mapa base", err); }
}

/**
 * Nombres de calle: van en el propio mapa base (teselas vectoriales). Se les da
 * el mismo énfasis cambiando sólo el color del texto en su estilo.
 */
async function styleStreetNames(layer, mode) {
  if (layer.__amvMode === mode) return;
  layer.__amvMode = mode;
  try {
    await layer.load();
    const t = LABEL_TXT[mode], rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
    for (const sl of layer.currentStyleInfo?.style?.layers ?? []) {
      if (sl.type !== "symbol" || !sl.layout?.["text-field"]) continue;
      layer.setPaintProperties(sl.id, { ...layer.getPaintProperties(sl.id), "text-color": rgba(t.color, LABEL_OPACITY), "text-halo-color": rgba(t.halo, 0.9), "text-halo-width": 1.2 });
    }
  } catch (err) { console.warn("[mapmode] nombres de calle del mapa base", err); }
}

const kindOf = (l) => { const t = `${l.title ?? ""} ${l.url ?? ""}`; return /label|etiqueta|lugares|places/i.test(t) ? "labels" : /building|edificio/i.test(t) ? "buildings" : /tree|arbol|árbol/i.test(t) ? "trees" : null; };

/**
 * Sólo estilo de texto; la visibilidad de cada capa del mapa base se hereda de
 * la escena. El mapa claro no está en la escena: sus capas copian la visibilidad
 * de la capa equivalente del mapa base de la escena (si allí está oculta, aquí también).
 */
function tuneBasemap(bm, mode) {
  bm?.baseLayers?.forEach((l) => { if (l.type === "vector-tile") styleStreetNames(l, mode); });
  bm?.referenceLayers?.forEach((l) => {
    const kind = kindOf(l);
    if (bm !== M.dark && kind) { const twin = M.dark?.referenceLayers?.find((x) => kindOf(x) === kind); if (twin) l.visible = twin.visible; }
    if (kind === "labels" && l.visible) styleLabels(l, mode); // oculta en la escena: no se toca ni se carga
  });
}

function paintBtn() {
  if (!M.btn) return;
  const toLight = M.mode === "dark";
  const label = toLight ? "Cambiar a modo claro" : "Cambiar a modo noche";
  M.btn.replaceChildren(icon(toLight ? "brightness" : "moon", "m"));
  M.btn.title = label;
  M.btn.setAttribute("aria-label", label);
  M.btn.setAttribute("aria-pressed", String(!toLight));
  M.btn.classList.toggle("is-busy", M.busy);
}

/**
 * El modo claro necesita luz uniforme de día (con el sol real, de noche el mapa
 * claro se vería gris oscuro) y edificios claros; el modo noche recupera la
 * iluminación y los edificios de la escena.
 */
function dress(ctx, mode) {
  const env = ctx.view?.environment;
  M.bld ??= ctx.map.layers.find((l) => l.type === "scene" && /edificio|building/i.test(l.title ?? ""));
  try {
    if (mode === "light") {
      M.lighting ??= env.lighting?.clone?.() ?? null;
      env.lighting = { type: "virtual", directShadowsEnabled: false };
      if (M.bld) { M.bldRenderer ??= M.bld.renderer; M.bld.renderer = LIGHT_BUILDINGS; }
    } else {
      if (M.lighting) { env.lighting = M.lighting; M.lighting = null; }
      if (M.bld && M.bldRenderer) { M.bld.renderer = M.bldRenderer; M.bldRenderer = null; }
    }
  } catch (err) { console.warn("[mapmode] iluminación", err); }
}

export async function setMapMode(ctx, mode) {
  if (M.busy || !["dark", "light"].includes(mode)) return;
  M.busy = true; paintBtn();
  try {
    if (mode === "light" && !M.light) {
      const Basemap = await $arcgis.import("@arcgis/core/Basemap.js");
      M.light = Basemap.fromId(ctx.conf.ui?.mapModes?.light ?? "gray-3d");
      await M.light.load();
    }
    const bm = mode === "light" ? M.light : M.dark;
    tuneBasemap(bm, mode);
    ctx.map.basemap = bm;
    M.mode = mode;
    document.body.dataset.mapMode = mode;
    dress(ctx, mode);
    try { localStorage.setItem(KEY, mode); } catch { /* modo privado */ }
  } catch (err) {
    console.error("[mapmode]", err);
    ctx.toast?.("No se pudo cambiar el mapa base");
  }
  M.busy = false; paintBtn();
}

/** Al identificar una actividad: sin sombras, para leer el plano (se restauran al cerrar la ficha). */
function identify(ctx, on) {
  const light = ctx.view?.environment?.lighting;
  if (!light) return;
  try {
    if (on) { if (M.shadows == null) M.shadows = !!light.directShadowsEnabled; light.directShadowsEnabled = false; }
    else if (M.shadows != null) { light.directShadowsEnabled = M.shadows; M.shadows = null; }
  } catch { /* iluminación no disponible */ }
}

export async function initMapMode(ctx) {
  LABEL_OPACITY = ctx.conf.ui?.mapModes?.labelOpacity ?? LABEL_OPACITY;
  M.dark = ctx.map.basemap;
  tuneBasemap(M.dark, "dark");
  document.body.dataset.mapMode = "dark";
  M.btn = document.getElementById("btnMapMode");
  if (M.btn) { M.btn.hidden = false; M.btn.addEventListener("click", () => setMapMode(ctx, M.mode === "dark" ? "light" : "dark")); }
  paintBtn();
  window.addEventListener("amv:selected", (e) => identify(ctx, e.detail?.oid != null));
  let saved = null;
  try { saved = localStorage.getItem(KEY); } catch { /* modo privado */ }
  if (saved === "light") setMapMode(ctx, "light");
}
