/* =========================================================================
   mapmode.js — Modo noche / modo claro del mapa y etiquetas para ubicarse
   -------------------------------------------------------------------------
   · Botón de la cabecera: alterna entre el mapa base oscuro (el de la
     escena, por defecto) y uno claro (lona gris claro 3D de Esri).
   · Los lugares de interés del mapa base sólo se muestran, atenuados, al
     estar muy cerca; al identificar una actividad se añaden los nombres de las calles
     (callejero de la propia escena) y se quitan las sombras para leer el plano.
   ========================================================================= */
import { icon } from "./dom.js";

const KEY = "amv:mapMode";
const M = { mode: "dark", dark: null, light: null, streets: null, btn: null, shadows: null, busy: false, near: false, lighting: null, bld: null, bldRenderer: null };

// Edificios en modo claro: gris muy claro, sin aristas (dibujarlas ralentiza la escena)
const LIGHT_BUILDINGS = { type: "simple", symbol: { type: "mesh-3d", symbolLayers: [{ type: "fill", material: { color: [232, 236, 241], colorMixMode: "replace" } }] } };

let LABEL_OPACITY = 0.55; // conf.ui.mapModes.labelOpacity
let LABEL_SCALE = 4000;   // conf.ui.mapModes.labelScale: las etiquetas del mapa base sólo se ven más cerca de 1:4.000

const STREET_TXT = {
  dark: { color: "#ffffff", halo: [8, 12, 19, 1] },
  light: { color: "#1c2530", halo: [255, 255, 255, 1] },
};

/**
 * Atenúa los textos de una capa de etiquetas 3D (la opacidad de la capa no les
 * afecta): se rebaja el alfa del texto y del halo de cada clase de etiqueta.
 */
async function fadeLabels(layer) {
  if (layer.__amvFaded) return;
  layer.__amvFaded = true;
  try {
    await layer.load();
    if (!layer.labelingInfo?.length) return;
    layer.labelingInfo = layer.labelingInfo.map((lc) => {
      const c = lc.clone();
      c.symbol?.symbolLayers?.forEach((sl) => {
        if (sl.material?.color) { const k = sl.material.color.clone(); k.a = (k.a ?? 1) * LABEL_OPACITY; sl.material = { color: k }; }
        if (sl.halo?.color) { const h = sl.halo.color.clone(); h.a = (h.a ?? 1) * LABEL_OPACITY; sl.halo = { color: h, size: sl.halo.size }; }
      });
      return c;
    });
  } catch (err) { console.warn("[mapmode] etiquetas del mapa base", err); }
}

/** Sólo etiquetas y lugares: los edificios del mapa base sobran (la escena tiene los suyos). */
function tuneBasemap(bm) {
  bm?.referenceLayers?.forEach((l) => {
    const t = `${l.title ?? ""} ${l.url ?? ""}`;
    // Lugares de interés: ocultos; sólo de cerca (y atenuados): el protagonismo es de las actividades
    if (/label|etiqueta|lugares|places/i.test(t)) { l.__amvLabels = true; l.visible = M.near; fadeLabels(l); }
    else if (/building|edificio/i.test(t)) l.visible = false;
  });
}

function streetLabels(mode) {
  const c = STREET_TXT[mode];
  return [{
    labelExpressionInfo: { expression: "Proper(Lower($feature.Texto))" },
    symbol: { type: "label-3d", symbolLayers: [{ type: "text", material: { color: c.color }, halo: { color: c.halo, size: 1.6 }, size: 8.5, font: { family: "Arial", weight: "bold" } }] },
  }];
}

/** Nombres de calle: capa del callejero de la escena, sin dibujar las líneas. */
async function addStreets(ctx) {
  const cfg = ctx.conf.ui?.streetLabels ?? {};
  if (cfg.enabled === false) return;
  const title = ctx.conf.transport?.streets?.layerTitle ?? "TramosCalleMadrid";
  const src = ctx.map.allLayers.find((l) => l.title === title);
  if (!src?.url) return;
  const FeatureLayer = await $arcgis.import("@arcgis/core/layers/FeatureLayer.js");
  M.streets = new FeatureLayer({
    url: `${src.url}/${src.layerId ?? 0}`, title: "Nombres de calles", listMode: "hide", popupEnabled: false, legendEnabled: false,
    outFields: ["Texto"], minScale: cfg.minScale ?? 9000, definitionExpression: `Shape__Length > ${cfg.minLength ?? 110}`,
    elevationInfo: { mode: "on-the-ground" },
    renderer: { type: "simple", symbol: { type: "simple-line", color: [0, 0, 0, 0], width: 0 } },
    labelingInfo: streetLabels(M.mode), labelsVisible: true, visible: M.near || !!M.identifying, // al identificar una actividad o muy de cerca
  });
  ctx.map.add(M.streets, 0);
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
    tuneBasemap(bm);
    ctx.map.basemap = bm;
    M.mode = mode;
    document.body.dataset.mapMode = mode;
    dress(ctx, mode);
    if (M.streets) M.streets.labelingInfo = streetLabels(mode);
    try { localStorage.setItem(KEY, mode); } catch { /* modo privado */ }
  } catch (err) {
    console.error("[mapmode]", err);
    ctx.toast?.("No se pudo cambiar el mapa base");
  }
  M.busy = false; paintBtn();
}

/** Al identificar una actividad: callejero con nombres y sin sombras (se restauran al cerrar la ficha). */
function identify(ctx, on) {
  M.identifying = on;
  if (M.streets) M.streets.visible = on || M.near; // callejero con nombres para ubicarse
  const light = ctx.view?.environment?.lighting;
  if (!light) return;
  try {
    if (on) { if (M.shadows == null) M.shadows = !!light.directShadowsEnabled; light.directShadowsEnabled = false; }
    else if (M.shadows != null) { light.directShadowsEnabled = M.shadows; M.shadows = null; }
  } catch { /* iluminación no disponible */ }
}

export async function initMapMode(ctx) {
  LABEL_OPACITY = ctx.conf.ui?.mapModes?.labelOpacity ?? LABEL_OPACITY;
  LABEL_SCALE = ctx.conf.ui?.mapModes?.labelScale ?? LABEL_SCALE;
  M.dark = ctx.map.basemap;
  tuneBasemap(M.dark);
  // Etiquetas del mapa base: sólo al estar muy cerca
  const reactiveUtils = await $arcgis.import("@arcgis/core/core/reactiveUtils.js");
  reactiveUtils.watch(() => ctx.view.scale > 0 && ctx.view.scale <= LABEL_SCALE, (near) => {
    M.near = near;
    if (M.streets) M.streets.visible = near || !!M.identifying; // nombres de calles, nítidos, también de cerca
    ctx.map.basemap?.referenceLayers?.forEach((l) => { if (l.__amvLabels) l.visible = near; });
  }, { initial: true });
  document.body.dataset.mapMode = "dark";
  M.btn = document.getElementById("btnMapMode");
  if (M.btn) { M.btn.hidden = false; M.btn.addEventListener("click", () => setMapMode(ctx, M.mode === "dark" ? "light" : "dark")); }
  paintBtn();
  window.addEventListener("amv:selected", (e) => identify(ctx, e.detail?.oid != null));
  await addStreets(ctx).catch((err) => console.warn("[mapmode] nombres de calles", err));
  let saved = null;
  try { saved = localStorage.getItem(KEY); } catch { /* modo privado */ }
  if (saved === "light") setMapMode(ctx, "light");
}
