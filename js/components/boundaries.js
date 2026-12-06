/* =========================================================================
   boundaries.js — Halo de los límites administrativos (Ayto. Madrid)
   -------------------------------------------------------------------------
   El halo es el RENDERER de cada capa del grupo "Límites administrativos…"
   de la propia web scene (sin capas añadidas): cada polígono se dibuja
   con su contorno sobre el terreno y una cortina de luz baja y translúcida
   (extrusión del SDK con bordes luminosos). Jerarquía visual:
   · Término municipal: cortina más alta, azul.
   · Distritos: cortina media + etiquetas a escala ciudad.
   · Barrios: cortina baja y tenue.
   · Secciones censales: mínima y oculta por defecto (demasiado densas).
   Si la escena no tiene el grupo, se añade desde conf.boundaries.url.
   ========================================================================= */
import { norm } from "./dom.js";

const TEAL = [60, 242, 196];
const BLUE = [110, 155, 255];

/**
 * Halo como símbolo de polígono: contorno sobre el suelo + cortina extruida.
 * @param {number} height altura de la cortina (m)
 */
const haloSymbol = (color, { height, fill = 0, wall = 0.05, edge = 0.5, line = 0.85, lineSize = 1.4 }) => ({
  type: "polygon-3d",
  symbolLayers: [
    { type: "fill", material: { color: [...color, fill] }, outline: { color: [...color, line], size: lineSize } },
    { type: "extrude", size: height, castShadows: false, material: { color: [...color, wall] }, edges: { type: "solid", color: [...color, edge], size: 1.4 } },
  ],
});

const labels = (field) => [{
  labelExpressionInfo: { expression: `Upper($feature.${field})` },
  labelPlacement: "above-center",
  minScale: 260000,
  maxScale: 28000,
  symbol: {
    type: "label-3d",
    symbolLayers: [{ type: "text", material: { color: [...TEAL, 0.95] }, halo: { color: [5, 8, 14, 0.85], size: 1.4 }, size: 9, font: { family: "Inter, sans-serif", weight: "bold" } }],
    verticalOffset: { screenLength: 46, maxWorldLength: 1800, minWorldLength: 120 },
    callout: { type: "line", size: 0.8, color: [...TEAL, 0.6], border: { color: [5, 8, 14, 0] } },
  },
}];

export async function addBoundaries(ctx) {
  const cfg = ctx.conf.boundaries;
  if (!cfg?.enabled) return null;
  const [FeatureLayer, GroupLayer] = await $arcgis.import(["@arcgis/core/layers/FeatureLayer.js", "@arcgis/core/layers/GroupLayer.js"]);
  const map = ctx.map;
  const h = cfg.wallHeight ?? 36; // altura base del halo (distritos)

  // 1) Grupo de la propia escena (por título) …
  let group = map.layers.find((l) => l.type === "group" && norm(l.title).includes("limites administrativos"));
  const pick = (kw) => group?.layers.find((l) => norm(l.title).includes(kw));

  if (group) {
    await Promise.all(group.layers.map((l) => l.load().catch(() => {})));
    const termino = pick("termino"), distritos = pick("distrito"), barrios = pick("barrio"), secciones = pick("seccion");
    for (const l of group.layers) { l.popupEnabled = false; l.elevationInfo = { mode: "on-the-ground" }; }
    // El halo acompaña también a escala de calle (la escena los ocultaba al acercarse)
    if (cfg.showWhenClose !== false) for (const l of [termino, distritos, barrios]) if (l) l.maxScale = 0;
    if (termino) termino.renderer = { type: "simple", symbol: haloSymbol(BLUE, { height: h * 1.8, wall: 0.03, edge: 0.95, line: 0.95, lineSize: 2.4 }) };
    if (distritos) {
      distritos.renderer = { type: "simple", symbol: haloSymbol(TEAL, { height: h, fill: 0.015, wall: 0.025, edge: 0.85, line: 0.9, lineSize: 1.6 }) };
      const nameField = distritos.fields.find((f) => /^(NOMBRE|NOMDIS)$/i.test(f.name))?.name;
      if (nameField) { distritos.labelingInfo = labels(nameField); distritos.labelsVisible = true; }
    }
    if (barrios) barrios.renderer = { type: "simple", symbol: haloSymbol(TEAL, { height: h * 0.45, wall: 0.012, edge: 0.45, line: 0.45, lineSize: 0.8 }) };
    if (secciones) {
      secciones.renderer = { type: "simple", symbol: haloSymbol(TEAL, { height: h * 0.2, wall: 0, edge: 0.12, line: 0.2, lineSize: 0.5 }) };
      secciones.visible = false;
    }
  } else if (cfg.url) {
    // 2) … o, si no existe, capa de distritos desde la configuración
    const areas = new FeatureLayer({
      url: cfg.url, title: "Distritos", popupEnabled: false, elevationInfo: { mode: "on-the-ground" },
      renderer: { type: "simple", symbol: haloSymbol(TEAL, { height: h, fill: 0.03, wall: 0.05, edge: 0.45, line: 0.85, lineSize: 1.6 }) },
      labelingInfo: labels(cfg.nameField ?? "NOMBRE"),
    });
    group = new GroupLayer({ title: cfg.title ?? "Límites administrativos", layers: [areas] });
    map.add(group, 0);
  }
  return group;
}
