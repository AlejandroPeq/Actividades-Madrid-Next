/* =========================================================================
   layers.js — Gestor de capas propio (estilo CMNN)
   · Pestaña "Capas": jerarquía con arrastrar y soltar, visibilidad,
     opacidad, acercar, aislar, subir/bajar y etiquetas.
   · Pestaña "Mapas base": galería, filtros y Google 3D (basemaps.js,
     se carga la primera vez que se abre la pestaña).
   · Pestaña "Leyenda": construida a partir del renderer de cada capa
     visible; si el renderer es complejo se delega en <arcgis-legend>.
   · Sección "Terreno": relieve, opacidad del suelo y navegación bajo él.
   ========================================================================= */
import { el, icon, toggleSwitch, rangeSlider, tabs, nf, toast } from "./dom.js";

const TYPE_LABEL = {
  feature: "Entidades", scene: "Escena 3D", "building-scene": "Edificio BIM", "integrated-mesh": "Malla 3D",
  "point-cloud": "Nube de puntos", tile: "Teselas", "vector-tile": "Teselas vectoriales", imagery: "Imagen",
  "imagery-tile": "Imagen", group: "Grupo", graphics: "Gráficos", geojson: "GeoJSON", csv: "CSV",
  elevation: "Elevación", "map-image": "Servicio de mapa", wms: "WMS", "web-tile": "Teselas web",
};

export async function mount(root, ctx) {
  await ctx.ready;
  const { view, map } = ctx;
  const [reactiveUtils, symbolUtils] = await $arcgis.import([
    "@arcgis/core/core/reactiveUtils.js",
    "@arcgis/core/symbols/support/symbolUtils.js",
  ]);

  let activeTab = "layers";
  let basemapsApi = null;
  const t = tabs(
    [{ id: "layers", title: "Capas", icon: "layers" }, { id: "basemaps", title: "Mapas base", icon: "basemap" }, { id: "legend", title: "Leyenda", icon: "legend" }],
    (id) => {
      activeTab = id;
      if (id === "legend") renderLegend();
      if (id === "basemaps" && !basemapsApi) {
        basemapsApi = {};
        t.panes.basemaps.append(el("div", "panel__loading", "Cargando mapas base…"));
        import("./basemaps.js")
          .then(async (m) => { t.panes.basemaps.replaceChildren(); basemapsApi = (await m.mount(t.panes.basemaps, ctx)) ?? {}; })
          .catch((err) => { console.error("[basemaps]", err); t.panes.basemaps.replaceChildren(el("p", "panel__error", "No se pudo cargar la galería de mapas base.")); });
      }
    }
  );
  root.append(t.root);

  // ---------------------------------------------------------------- Capas
  const pane = t.panes.layers;
  pane.append(el("p", "lyr-hint", "Pulsa una capa para ver su opacidad y opciones; arrástrala para cambiar el orden (la de arriba se dibuja encima)."));
  const list = el("div", "lyr-list");
  pane.append(list);

  const counts = new Map();
  const expanded = new Set(); // tarjetas desplegadas (se recuerda al redibujar)
  let cardHandles = [];

  function render() {
    cardHandles.forEach((h) => h.remove());
    cardHandles = [];
    const layers = map.layers.toArray().reverse();
    list.replaceChildren(...layers.map((l, i) => card(l, i, layers.length, 0)));
    if (!layers.length) list.append(el("p", "empty", "La escena no tiene capas operativas."));
    if (activeTab === "legend") renderLegend();
  }

  function card(layer, index, total, depth) {
    const c = el("div", "lyr");
    c.dataset.uid = layer.uid;
    if (depth === 0) c.draggable = true;

    const rank = el("div", "lyr__rank", null, { title: depth === 0 ? "Arrastra para reordenar" : "" });
    if (depth === 0) rank.append(icon("handle-vertical"));
    rank.append(el("span", null, String(total - index).padStart(2, "0")));

    const main = el("div", "lyr__main");
    const meta = el("div", "lyr__meta");
    meta.append(el("span", "lyr__badge", TYPE_LABEL[layer.type] ?? layer.type));
    const count = el("span");
    meta.append(count);
    main.append(el("div", "lyr__title", layer.title || "Sin título"), meta);
    if (typeof layer.queryFeatureCount === "function") {
      const paint = (n) => (count.textContent = `${nf.format(n)} entidades`);
      if (counts.has(layer.uid)) paint(counts.get(layer.uid));
      else layer.queryFeatureCount().then((n) => { counts.set(layer.uid, n); paint(n); }).catch(() => {});
    }

    const controls = el("div", "lyr__controls");
    const sw = toggleSwitch(layer.visible, "Mostrar u ocultar capa", (v) => (layer.visible = v));
    // Tarjeta plegable: por defecto sólo nombre, tipo y visibilidad;
    // al desplegar, opacidad, acciones y (en grupos) sus subcapas.
    const kidsN = layer.type === "group" ? layer.layers?.length ?? 0 : 0;
    const more = el("button", "icon-btn lyr__fold", null, { type: "button", "aria-label": "Desplegar opciones", title: kidsN ? `Desplegar (${kidsN} capas)` : "Desplegar opciones", "aria-expanded": "false" });
    more.append(icon("chevron-down"));
    const setOpen = (open) => {
      c.classList.toggle("is-open", open);
      more.setAttribute("aria-expanded", String(open));
      if (open) expanded.add(layer.uid); else expanded.delete(layer.uid);
    };
    more.addEventListener("click", (e) => { e.stopPropagation(); setOpen(!c.classList.contains("is-open")); });
    main.addEventListener("click", () => setOpen(!c.classList.contains("is-open")));
    if (kidsN) meta.append(el("span", "lyr__kids", `${kidsN} capas`));
    controls.append(sw, more);

    const op = el("div", "lyr__opacity");
    op.append(el("span", "lyr__meta", "Opacidad"));
    op.append(rangeSlider((layer.opacity ?? 1) * 100, `Opacidad de ${layer.title}`, (v) => (layer.opacity = v)));

    const actions = el("div", "lyr__more");
    const action = (ic, label, fn) => {
      const b = el("button", "lyr__action", null, { type: "button" });
      b.append(icon(ic), el("span", null, label));
      b.addEventListener("click", fn);
      actions.append(b);
    };
    action("zoom-to-object", "Acercar", async () => {
      await layer.load().catch(() => {});
      if (layer.fullExtent) view.goTo(layer.fullExtent, { duration: 1400 }).catch(() => {});
    });
    action("view-visible", "Solo esta", () => {
      for (const l of map.layers) l.visible = l === layer || (depth > 0 && l.type === "group" && l.layers?.includes(layer));
      layer.visible = true;
      toast(`Mostrando solo «${layer.title}»`);
    });
    if (depth === 0) {
      action("chevron-up", "Subir", () => moveBy(layer, +1));
      action("chevron-down", "Bajar", () => moveBy(layer, -1));
    }
    if ("labelsVisible" in layer) {
      action("legend", layer.labelsVisible ? "Ocultar etiquetas" : "Mostrar etiquetas", (e) => {
        layer.labelsVisible = !layer.labelsVisible;
        e.currentTarget.querySelector("span").textContent = layer.labelsVisible ? "Ocultar etiquetas" : "Mostrar etiquetas";
      });
    }

    c.append(rank, main, controls, op, actions);
    if (expanded.has(layer.uid)) setOpen(true);

    // Subcapas de grupos
    if (layer.type === "group" && layer.layers?.length) {
      const kids = el("div", "lyr__children");
      const arr = layer.layers.toArray().reverse();
      kids.append(...arr.map((k, i) => card(k, i, arr.length, depth + 1)));
      c.append(kids);
    }

    const sync = () => {
      c.classList.toggle("is-visible", layer.visible);
      c.classList.toggle("is-hidden-layer", !layer.visible);
      sw.input.checked = layer.visible;
    };
    sync();
    cardHandles.push(reactiveUtils.watch(() => layer.visible, () => { sync(); if (activeTab === "legend") renderLegend(); }));
    return c;
  }

  function moveBy(layer, delta) {
    const i = map.layers.indexOf(layer);
    const j = Math.max(0, Math.min(map.layers.length - 1, i + delta));
    if (i !== j) map.reorder(layer, j);
  }

  // Arrastrar y soltar (escritorio). En táctil se usan Subir/Bajar.
  let dragUid = null;
  list.addEventListener("dragstart", (e) => {
    const c = e.target.closest(".lyr[draggable]");
    if (!c) return;
    dragUid = c.dataset.uid;
    c.classList.add("is-dragging");
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", dragUid);
  });
  list.addEventListener("dragend", () => {
    dragUid = null;
    list.querySelectorAll(".is-dragging, .is-over-top, .is-over-bottom").forEach((n) => n.classList.remove("is-dragging", "is-over-top", "is-over-bottom"));
  });
  list.addEventListener("dragover", (e) => {
    const c = e.target.closest(".lyr[draggable]");
    if (!c || !dragUid || c.dataset.uid === dragUid) return;
    e.preventDefault();
    const r = c.getBoundingClientRect();
    const above = e.clientY < r.top + r.height / 2;
    list.querySelectorAll(".is-over-top, .is-over-bottom").forEach((n) => n.classList.remove("is-over-top", "is-over-bottom"));
    c.classList.add(above ? "is-over-top" : "is-over-bottom");
  });
  list.addEventListener("drop", (e) => {
    const c = e.target.closest(".lyr[draggable]");
    if (!c || !dragUid) return;
    e.preventDefault();
    const src = map.layers.find((l) => l.uid === dragUid);
    const target = map.layers.find((l) => l.uid === c.dataset.uid);
    if (!src || !target || src === target) return;
    const above = c.classList.contains("is-over-top");
    const rest = map.layers.toArray().filter((l) => l !== src);
    const ti = rest.indexOf(target);
    map.reorder(src, above ? ti + 1 : ti); // arriba en la lista = índice mayor (se dibuja encima)
  });

  // ---------------------------------------------------------------- Terreno
  pane.append(el("div", "section-title", "Terreno"));
  const ground = el("div", "lyr-ground");
  const g = map.ground;
  const row = (label, control) => { const r = el("div", "lyr-ground__row"); r.append(el("span", null, label), control); ground.append(r); };
  if (g?.layers?.length) {
    row("Relieve del terreno", toggleSwitch(g.layers.some((l) => l.visible), "Relieve del terreno", (v) => g.layers.forEach((l) => (l.visible = v))));
  }
  row("Navegar bajo el suelo", toggleSwitch(g?.navigationConstraint?.type === "none", "Navegar bajo el suelo", (v) => {
    g.navigationConstraint = { type: v ? "none" : "stay-above" };
  }));
  const opRow = el("div", "lyr-ground__row");
  opRow.append(el("span", null, "Opacidad del suelo"));
  ground.append(opRow, rangeSlider((g?.opacity ?? 1) * 100, "Opacidad del suelo", (v) => (g.opacity = v)));
  pane.append(ground);

  // ---------------------------------------------------------------- Leyenda
  let legendToken = 0;
  async function renderLegend() {
    const token = ++legendToken;
    const box = el("div", "lg");
    const flat = [];
    const walk = (coll) => coll.toArray().reverse().forEach((l) => {
      if (!l.visible) return;
      if (l.type === "group") walk(l.layers);
      else flat.push(l);
    });
    walk(map.layers);

    for (const layer of flat) {
      await layer.load().catch(() => {});
      const r = layer.renderer;
      const section = el("div", "lg-layer");
      section.append(el("h4", null, layer.title));
      const items = el("div", "lg-items");
      let entries = layer.__amvLegend?.() ?? null; // leyenda propia (p. ej. actividades agrupadas)
      if (!entries && r && !r.visualVariables?.length) {
        if (r.type === "simple") entries = [{ symbol: r.symbol, label: r.label || layer.title }];
        else if (r.type === "unique-value") {
          entries = (r.uniqueValueInfos ?? []).map((i) => ({ symbol: i.symbol, label: i.label || String(i.value) }));
          if (r.defaultSymbol) entries.push({ symbol: r.defaultSymbol, label: r.defaultLabel || "Otros" });
        } else if (r.type === "class-breaks") {
          entries = (r.classBreakInfos ?? []).map((i) => ({ symbol: i.symbol, label: i.label || `${nf.format(i.minValue)} – ${nf.format(i.maxValue)}` }));
        }
      }
      if (entries?.length) {
        for (const e of entries) {
          const it = el("div", "lg-item");
          const sw = el("span", "lg-swatch");
          try { sw.append(await symbolUtils.renderPreviewHTML(e.symbol, { size: 22 })); } catch { /* símbolo no representable */ }
          it.append(sw, el("span", null, e.label));
          items.append(it);
        }
      } else {
        // Renderer complejo (variables visuales, mapa de calor…): componente oficial
        const lg = document.createElement("arcgis-legend");
        lg.setAttribute("reference-element", ctx.sceneId);
        lg.layerInfos = [{ layer }];
        items.append(lg);
      }
      section.append(items);
      box.append(section);
    }
    if (token !== legendToken) return;
    t.panes.legend.replaceChildren(flat.length ? box : el("p", "empty", "No hay capas visibles con leyenda."));
  }

  // ---------------------------------------------------------------- Ciclo de vida
  t.select("layers");
  render();
  const h = map.layers.on("change", render);
  return {
    /** Abre una pestaña concreta (p. ej. desde la guía o la paleta). */
    selectTab: (id) => t.select(id),
    destroy() { h.remove(); cardHandles.forEach((x) => x.remove()); basemapsApi?.destroy?.(); },
  };
}
