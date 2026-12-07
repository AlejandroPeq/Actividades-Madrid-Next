/* =========================================================================
   scene_arcgis.js — Carga de la escena 3D y orquestación de la interfaz
   -------------------------------------------------------------------------
   100 % ArcGIS Maps SDK for JavaScript basado en COMPONENTES
   (<arcgis-scene>, <arcgis-chart>, …) y Calcite.
   Sin widgets.

   · Paneles con dos tamaños (normal / amplio) y hoja
     deslizante en móvil. Su contenido son módulos de js/components/
     que se cargan sólo la primera vez que se abren.
   · Barra inferior: índice (TOC) interactivo único. Sus grupos (Datos,
     Ambiente, Analizar, Ayuda) se despliegan para mostrar
     sus n elementos; paneles y herramientas se abren en el panel lateral.
     Se alimenta de conf.panels / conf.tools / conf.toolGroups.
   · Guía interactiva (components/guide.js) y Red Viva dentro de Smart
     Mapping (components/volume.js).
   · Inicio de sesión OAuth de ArcGIS (js/auth.js).
   · Paleta de comandos (Ctrl/⌘ + K).

   Todo lo configurable vive en js/conf.json.
   ========================================================================= */

import { el, icon, iconButton, toast, norm } from "./components/dom.js";
import { initAuth, auth, signIn } from "./auth.js";
import { qualityFor, setPerfConfig } from "./components/perf.js";

const CONF_URL = new URL("./conf.json", import.meta.url);
const SCENE_ID = "scene";
const mqMobile = window.matchMedia("(max-width: 760px)");
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Estado público (útil para depurar y para los módulos). */
const app = (window.app = {
  conf: null,
  sceneEl: null,
  view: null,
  activitiesLayer: null,
  panels: new Map(),
  tools: new Map(),
  activePanel: null,
  activeTool: null,
  ready: null, // promesa: escena + capa de actividades disponibles
});
let resolveReady;
app.ready = new Promise((r) => (resolveReady = r));

const $ = (id) => document.getElementById(id);
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(`amv:${k}`)) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(`amv:${k}`, JSON.stringify(v)); } catch { /* modo privado */ } },
};

// -------------------------------------------------------------------------
// Utilidades
// -------------------------------------------------------------------------
async function loadConfig() {
  const res = await fetch(CONF_URL, { cache: "no-cache" });
  if (!res.ok) throw new Error(`No se pudo leer conf.json (${res.status})`);
  return res.json();
}


function setStatus(state, text) {
  $("statusChip").dataset.state = state;
  $("statusText").textContent = text;
}

function setLoader(text, hide = false) {
  if (text) $("loaderText").textContent = text;
  if (hide) $("sceneLoader").classList.add("is-hidden");
}

// -------------------------------------------------------------------------
// Branding
// -------------------------------------------------------------------------
function applyBranding(conf) {
  const { app: a = {}, branding: b = {} } = conf;
  if (a.title) document.title = `Visor 3D · ${a.title}`;
  if (a.lang) document.documentElement.lang = a.lang;
  if (a.copyright) $("copyright").textContent = a.copyright;
  if (a.dataCredits) { $("dataCredits").replaceChildren(icon("information"), document.createTextNode(a.dataCredits)); }
  if (a.version) $("appVersion").textContent = `v${a.version}`;
  $("year").textContent = new Date().getFullYear();
  if (b.logoLeft) { $("logoLeft").src = b.logoLeft; $("logoLeft").alt = b.logoLeftAlt ?? ""; }
  if (b.logoLeftHref) $("logoLeftLink").href = b.logoLeftHref;
  buildSectionsMenu(a.sections);
}

/** Menú desplegable de secciones de la cabecera (configurable en conf.json → app.sections). */
function buildSectionsMenu(sections = []) {
  const btn = $("sectionsBtn"), list = $("sectionsList");
  if (!btn || !list) return;
  const current = sections.find((s) => s.current);
  if (current) $("sectionsLabel").textContent = current.label;
  list.replaceChildren(...sections.map((s) => {
    const item = el(s.href && !s.soon ? "a" : "div", `nav-menu__item${s.current ? " is-current" : ""}${s.soon ? " is-soon" : ""}`, null,
      { role: "menuitem", ...(s.href && !s.soon ? { href: s.href } : { "aria-disabled": "true" }), ...(s.current ? { "aria-current": "page" } : {}) });
    const ic = el("span", "nav-menu__ic"); ic.append(icon(s.icon ?? "apps"));
    const t = el("span", "nav-menu__t");
    t.append(el("b", null, s.label));
    if (s.description) t.append(el("small", null, s.description));
    item.append(ic, t);
    if (s.current) item.append(icon("check"));
    if (s.soon) item.append(el("em", null, "Próximamente"));
    return item;
  }));
  const setOpen = (on) => { list.hidden = !on; btn.setAttribute("aria-expanded", String(on)); $("sectionsMenu").classList.toggle("is-open", on); };
  btn.addEventListener("click", (e) => { e.stopPropagation(); setOpen(list.hidden); });
  document.addEventListener("click", (e) => { if (!$("sectionsMenu").contains(e.target)) setOpen(false); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !list.hidden) { setOpen(false); btn.focus(); } });
}

// -------------------------------------------------------------------------
// Escena
// -------------------------------------------------------------------------
async function configurePortal(conf) {
  const esriConfig = await $arcgis.import("@arcgis/core/config.js");
  if (conf.portal?.url) esriConfig.portalUrl = conf.portal.url;
  if (conf.portal?.apiKey) esriConfig.apiKey = conf.portal.apiKey;
}

function createScene(conf) {
  const sceneEl = document.createElement("arcgis-scene");
  sceneEl.id = SCENE_ID;
  sceneEl.setAttribute("item-id", conf.scene.itemId);
  sceneEl.setAttribute("quality-profile", qualityFor(conf.scene.qualityProfile));
  $("sceneContainer").prepend(sceneEl);
  // Sin contorno de foco al pulsar con ratón o dedo; con teclado se mantiene
  sceneEl.addEventListener("pointerdown", () => sceneEl.classList.add("is-pointer"), true);
  window.addEventListener("keydown", (e) => { if (e.key === "Tab") sceneEl.classList.remove("is-pointer"); }, true);
  return sceneEl;
}

let highlightHandle = null;
/** Destaca actividades en la escena (y opcionalmente encuadra). */
async function highlightActivities(oids, { zoom = false } = {}) {
  const { highlightMarkers } = await import("./components/beacons.js");
  highlightMarkers(oids);
  if (!oids?.length || !app.activitiesLayer) return;
  if (zoom) {
    // Mismo encuadre que el resto de filtros (deja libre la zona del panel)
    const res = await app.activitiesLayer.queryFeatures({ objectIds: oids, returnGeometry: true, outSpatialReference: { wkid: 4326 }, outFields: [] }).catch(() => null);
    if (res?.features?.length) {
      const { focusResults } = await import("./components/focus.js");
      focusResults(moduleContext(), res.features.map((f) => ({ geometry: f.geometry })), { delay: 0 });
    }
  }
}

/** Contexto que reciben los módulos de panel. */
function moduleContext() {
  return {
    app, conf: app.conf, sceneId: SCENE_ID, ready: app.ready,
    get view() { return app.view; },
    get map() { return app.sceneEl?.map; },
    get activitiesLayer() { return app.activitiesLayer; },
    auth, signIn, toast, openPanel, setPanelSize, isMobile: () => mqMobile.matches,
    dock, openCommand: () => cmdk.open(), highlightActivities,
  };
}

// =========================================================================
// PANELES (tamaños en escritorio, hoja deslizante en móvil)
// =========================================================================
const SIZES = ["normal", "wide"];
const SIZE_LABEL = { normal: "Ampliar panel", wide: "Volver al tamaño por defecto" };

function buildPanels(conf) {
  const host = $("panelsHost");
  const make = (def, kicker) => {
    const section = el("section", "panel", null, { id: `panel-${def.id}`, role: "tabpanel", "aria-label": def.title });
    section.hidden = true;
    const head = el("header", "panel__head");
    const titles = el("div", "panel__titles");
    titles.append(el("span", "panel__kicker", kicker ?? ""), el("h2", "panel__title", def.title));
    const actions = el("div", "panel__actions");
    const sizeBtn = iconButton("chevrons-right", SIZE_LABEL.normal, "icon-btn panel__size");
    sizeBtn.addEventListener("click", () => setPanelSize("next"));
    const close = iconButton("x", def.kind === "tool" ? "Cerrar herramienta" : "Cerrar panel");
    close.addEventListener("click", () => openPanel(null));
    actions.append(sizeBtn, close);
    head.append(titles, actions);
    const body = el("div", "panel__body");
    section.append(head, body);
    host.append(section);
    const saved = store.get(`size:${def.id}`, def.size ?? "normal");
    app.panels.set(def.id, { def, section, body, sizeBtn, mounted: false, api: null, comp: null, size: SIZES.includes(saved) ? saved : "wide" });
  };
  for (const p of conf.panels ?? []) make(p, conf.app?.title);
  // Las herramientas también se abren en el panel lateral
  for (const t of conf.tools ?? []) if (!t.action) make({ ...t, kind: "tool", size: "normal" }, `Herramienta · ${t.group}`);

  document.querySelectorAll("[data-panel-link]").forEach((a) =>
    a.addEventListener("click", (e) => { e.preventDefault(); openPanel(a.dataset.panelLink); })
  );

  initSheetGestures();

  // La barra inferior se centra en el espacio que deja libre el panel
  const side = $("sidePanel");
  const syncDock = () => {
    const open = side.classList.contains("is-open") && !mqMobile.matches;
    $("sceneContainer").style.setProperty("--panel-w", `${open ? side.offsetWidth : 0}px`);
    dock.fit();
  };
  new ResizeObserver(syncDock).observe(side);
  new MutationObserver(syncDock).observe(side, { attributes: true, attributeFilter: ["class", "data-size"] });
}

async function openPanel(id) {
  const side = $("sidePanel");
  const openDetail = side.querySelector(".adetail"); // ficha de detalle (móvil) abierta sobre una lista
  if (openDetail) { openDetail.remove(); window.dispatchEvent(new CustomEvent("amv:selected", { detail: { oid: null } })); }
  if (id && !app.panels.has(id)) return;
  const prev = app.panels.get(app.activePanel);
  if (prev && prev.def.id !== id) prev.api?.onHide?.();
  app.activePanel = id;
  app.activeTool = id && app.panels.get(id).def.kind === "tool" ? id : null;
  dock.setActive(id);

  for (const [pid, entry] of app.panels) entry.section.hidden = pid !== id;
  side.classList.toggle("is-open", !!id);
  side.setAttribute("aria-hidden", String(!id));
  if (!id) { side.style.removeProperty("--sheet-h"); side.style.removeProperty("--sheet-f"); return; }
  // En móvil, al abrir una herramienta se cierran las ventanas flotantes (opinión, fuentes…)
  if (mqMobile.matches) window.dispatchEvent(new CustomEvent("amv:overlay", { detail: "panel" }));

  const entry = app.panels.get(id);
  // En móvil, Descubre se abre siempre a pantalla completa (desde arriba)
  if (mqMobile.matches && (id === "discover" || id === "favorites")) entry.size = "wide";
  applySize(entry.size);
  if (mqMobile.matches) setSheet(entry.size === "normal" ? 0.58 : 0.92);
  if (!entry.mounted) await mountPanel(entry);
  entry.api?.onShow?.();
}

/** Altura de la hoja en móvil, como fracción del hueco libre entre la cabecera y la barra inferior. */
function setSheet(f) {
  const side = $("sidePanel");
  side.style.setProperty("--sheet-f", String(f));
  side.style.setProperty("--sheet-h", `${f * 100}%`);
}

function applySize(size) {
  const side = $("sidePanel");
  side.dataset.size = size;
  const entry = app.panels.get(app.activePanel);
  if (!entry) return;
  const nextIcon = size === "wide" ? "chevrons-left" : "chevrons-right";
  entry.sizeBtn.querySelector("calcite-icon").icon = mqMobile.matches ? (size === "normal" ? "chevron-up" : "chevron-down") : nextIcon;
  entry.sizeBtn.setAttribute("aria-label", mqMobile.matches ? (size === "normal" ? "Expandir" : "Reducir") : SIZE_LABEL[size]);
  entry.sizeBtn.title = entry.sizeBtn.getAttribute("aria-label");
  // Avisar al módulo cuando termine la transición (p. ej. para re-maquetar gráficos)
  // Durante la transición de anchura se ocultan los gráficos: se re-maquetan una sola vez al final
  if (side.dataset.prevSize && side.dataset.prevSize !== size) side.classList.add("is-resizing");
  side.dataset.prevSize = size;
  clearTimeout(applySize.t);
  applySize.t = setTimeout(() => { side.classList.remove("is-resizing"); entry.api?.onResize?.(size); }, 480);
}

/** "next" recorre normal → amplio → completo → normal. En móvil alterna media/completa. */
function setPanelSize(size) {
  const entry = app.panels.get(app.activePanel);
  if (!entry) return;
  if (size === "next") {
    size = mqMobile.matches
      ? (entry.size === "normal" ? "wide" : "normal")
      : SIZES[(SIZES.indexOf(entry.size) + 1) % SIZES.length];
  }
  entry.size = size;
  store.set(`size:${entry.def.id}`, size);
  if (mqMobile.matches) setSheet(size === "normal" ? 0.58 : 0.92);
  applySize(size);
}

async function mountPanel(entry) {
  const { def, body } = entry;
  entry.mounted = true;
  if (def.type === "info") { body.append(renderInfo()); return; }
  if (!def.module) return;
  body.append(el("div", "panel__loading", "Cargando…"));
  try {
    const mod = await import(`./components/${def.module}.js`);
    body.replaceChildren();
    entry.api = await mod.mount(body, moduleContext(), def);
    entry.api?.onResize?.(entry.size);
  } catch (err) {
    console.error(`[panel ${def.id}]`, err);
    body.replaceChildren(el("p", "panel__error", `No se pudo cargar el panel: ${err.message ?? err}`));
  }
}

/**
 * Arrastre de la hoja inferior en móvil, como en una app nativa:
 * · mientras se arrastra sólo cambia un transform (GPU): la altura se fija una
 *   vez al soltar, así el contenido no se re-maqueta en cada movimiento;
 * · se puede tirar del asa o de la cabecera del panel;
 * · un gesto rápido (flick) sube, baja o cierra la hoja aunque el recorrido sea corto.
 */
function initSheetGestures() {
  const side = $("sidePanel");
  const MAX = 0.96, WIDE = 0.92, HALF = 0.58;
  let st = null, raf = 0;

  side.addEventListener("pointerdown", (e) => {
    if (!mqMobile.matches || st || !side.classList.contains("is-open")) return;
    const handle = e.target.closest(".sheet-grip, .panel__head, .adetail__head");
    if (!handle || e.target.closest("button, a, input, select, textarea")) return;
    // Hueco libre: desde el borde superior del contenedor hasta el pie de la hoja (encima de la barra inferior)
    const box = side.getBoundingClientRect();
    const pH = box.bottom - side.parentElement.getBoundingClientRect().top;
    const h0 = box.height, maxH = pH * MAX;
    st = { id: e.pointerId, y0: e.clientY, h0, maxH, pH, off: maxH - h0, y: e.clientY, t: e.timeStamp, v: 0 };
    side.classList.add("is-dragging");
    setSheet(MAX); // altura máxima una sola vez; lo que sobra queda bajo la barra
    side.style.transform = `translate3d(0, ${st.off}px, 0)`;
    side.setPointerCapture(e.pointerId);
  });
  side.addEventListener("pointermove", (e) => {
    if (!st || e.pointerId !== st.id) return;
    const dt = e.timeStamp - st.t;
    if (dt > 0) st.v = 0.7 * ((e.clientY - st.y) / dt) + 0.3 * st.v; // px/ms, positivo hacia abajo
    st.y = e.clientY; st.t = e.timeStamp;
    st.off = Math.max(0, Math.min(st.maxH - 56, st.maxH - (st.h0 + (st.y0 - e.clientY))));
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (st) side.style.transform = `translate3d(0, ${st.off}px, 0)`; });
  });
  const end = (e) => {
    if (!st || (e && e.pointerId !== st.id)) return;
    const s = st;
    st = null;
    cancelAnimationFrame(raf); raf = 0;
    const ratio = (s.maxH - s.off) / s.pH, was = s.h0 / s.pH;
    let target; // "wide" | "normal" | null (cerrar)
    if (Math.abs(s.y - s.y0) < 4) target = was > 0.75 ? "wide" : "normal"; // toque sin arrastre
    else if (s.v > 0.55) target = was > 0.75 && ratio > 0.4 ? "normal" : null;
    else if (s.v < -0.55) target = "wide";
    else target = ratio < 0.24 ? null : ratio > 0.75 ? "wide" : "normal";
    const targetH = target === "wide" ? s.pH * WIDE : target === "normal" ? s.pH * HALF : 0;
    // Asentamiento animado (transform) y, al terminar, altura definitiva sin salto
    side.classList.remove("is-dragging");
    side.classList.add("is-settling");
    side.style.transform = `translate3d(0, ${s.maxH - targetH}px, 0)`;
    setTimeout(() => {
      side.classList.remove("is-settling");
      side.classList.add("is-dragging"); // sin transición durante el cambio de altura
      if (target) setPanelSize(target); else openPanel(null);
      side.style.transform = "";
      void side.offsetHeight;
      requestAnimationFrame(() => side.classList.remove("is-dragging"));
    }, 260);
  };
  side.addEventListener("pointerup", end);
  side.addEventListener("pointercancel", end);
  $("sheetGrip").addEventListener("dblclick", () => setPanelSize("next"));
}

function renderInfo() {
  const { conf, sceneEl } = app;
  const item = sceneEl?.map?.portalItem;
  const wrap = el("div", "info-card");
  wrap.append(el("h3", null, item?.title || conf.app?.title || "Escena"));
  if (item?.thumbnailUrl) {
    const img = el("img", "thumb", null, { alt: "", loading: "lazy" });
    img.src = item.thumbnailUrl;
    wrap.append(img);
  }
  wrap.append(el("p", null, item?.snippet || conf.app?.description || ""));
  const dl = el("dl");
  for (const [k, v] of [
    ["Web scene", conf.scene.itemId],
    ["Portal", conf.portal?.url ?? "—"],
    ["Capas", String(sceneEl?.map?.allLayers?.length ?? "—")],
    ["Actividades", app.activitiesLayer?.title ?? "—"],
    ["Versión", conf.app?.version ?? "—"],
  ]) dl.append(el("dt", null, k), el("dd", null, v));
  wrap.append(dl);

  const keys = el("div", "info-keys");
  keys.append(el("h4", null, "Atajos de teclado"));
  const list = el("ul");
  const rows = [["Ctrl K", "Buscar panel, herramienta o distrito"], ["Esc", "Cerrar herramienta / panel"]];
  for (const p of conf.panels) if (p.shortcut) rows.push([p.shortcut, p.title]);
  for (const t of conf.tools ?? []) if (t.shortcut) rows.push([t.shortcut, t.title]);
  for (const [k, d] of rows) { const li = el("li"); li.append(el("kbd", null, k), el("span", null, d)); list.append(li); }
  keys.append(list);
  wrap.append(keys);
  return wrap;
}

// =========================================================================
// BARRA INFERIOR: índice (TOC) interactivo de herramientas
// =========================================================================
const dock = {
  groups: new Map(),

  build(conf) {
    const inner = $("dockInner");
    // "dock": false → fuera de la barra (siguen en cabecera, paleta, atajos y barra móvil)
    const all = [...(conf.panels ?? []), ...(conf.tools ?? [])].filter((x) => x.group);
    const items = all.filter((x) => x.dock !== false);
    for (const grp of conf.toolGroups ?? []) {
      const name = grp.id;
      const list = items.filter((x) => x.group === name).sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
      if (!list.length) continue;
      // Grupo protagonista: un único botón destacado que abre directamente su herramienta
      if (grp.cta && list.length === 1) {
        const t = list[0];
        const cta = el("button", "dock__cta", null, { type: "button", "data-tool": t.id, "aria-pressed": "false", "aria-label": t.title, "data-tip": t.title, "data-hint": t.hint ?? "", "data-key": t.shortcut ?? "" });
        cta.append(icon(grp.icon ?? t.icon, "m"), el("span", null, t.title));
        if (t.shortcut) cta.append(el("kbd", null, t.shortcut));
        inner.append(cta);
        continue;
      }
      // Grupo con una sola herramienta: botón directo (sin desplegar)
      if (list.length === 1) {
        const t = list[0];
        const label = grp.label ?? t.title; // p. ej. «Datos» abre directamente Capas
        const solo = el("button", "dock__parent dock__solo", null, { type: "button", "data-tool": t.id, "aria-pressed": "false", "aria-label": label, "data-tip": label, "data-hint": t.hint ?? "", "data-key": t.shortcut ?? "" });
        if (t.action) solo.dataset.action = t.action;
        solo.append(icon(grp.icon ?? t.icon, "m"), el("span", "dock__label", label));
        const g1 = el("div", "dock__group dock__group--solo", null, { role: "group", "aria-label": name });
        g1.append(solo);
        inner.append(g1);
        continue;
      }
      const g = el("div", "dock__group", null, { role: "group", "aria-label": name });
      const parent = el("button", "dock__parent", null, { type: "button", "aria-expanded": "false", "aria-label": name, "data-tip": name, "data-hint": `${list.length} herramienta${list.length === 1 ? "" : "s"}` });
      parent.append(icon(grp.icon ?? "apps", "m"), el("span", "dock__label", name));
      parent.append(el("span", "dock__count", String(list.length)));
      const kids = el("div", "dock__children");
      const track = el("div", "dock__track");
      kids.append(track);
      for (const t of list) {
        const b = el("button", "dock__tool", null, { type: "button", "data-tool": t.id, "aria-pressed": "false", "aria-label": t.title, "data-tip": t.title, "data-hint": t.hint ?? "", "data-key": t.shortcut ?? "" });
        if (t.action) b.dataset.action = t.action;
        b.append(icon(t.icon, "m"), el("span", "dock__tlabel", t.title));
        if (t.shortcut) b.append(el("kbd", null, t.shortcut));
        track.append(b);
      }
      g.append(parent, kids);
      inner.append(g);
      this.groups.set(name, { g, parent });
      parent.addEventListener("click", () => this.toggle(name));
    }

    this.bindTips(inner);
    // Ajuste al ancho disponible: si no cabe, se ocultan textos por niveles
    const dockEl = $("toolDock");
    new ResizeObserver(() => this.fit()).observe($("sceneContainer"));
    dockEl.addEventListener("transitionend", (e) => { if (e.target.classList?.contains("dock__children") || e.target === dockEl) this.fit(); });
    requestAnimationFrame(() => this.fit());

    this.buildMobile(conf, all);

    inner.addEventListener("click", (e) => {
      const b = e.target.closest("[data-tool]");
      if (!b) return;
      if (b.dataset.action) runAction(b.dataset.action);
      else activateTool(b.dataset.tool);
    });
  },

  /**
   * Nivel de compactación según el espacio libre:
   * 0 = todo visible · 1 = sin textos de herramientas ni atajos ·
   * 2 = sólo iconos (también grupos y botón destacado).
   * Los textos ocultos se muestran en un tooltip al pasar o enfocar.
   */
  fit() {
    const d = $("toolDock"), inner = $("dockInner");
    if (!d || !inner) return;
    const wrap = $("sceneContainer");
    const avail = wrap.clientWidth - (parseFloat(getComputedStyle(wrap).getPropertyValue("--panel-w")) || 0) - 24;
    let level = 0;
    for (; level < 2; level++) {
      d.dataset.compact = String(level);
      if (inner.scrollWidth <= avail) break;
    }
    d.dataset.compact = String(level);
  },

  bindTips(inner) {
    const tip = el("div", "dock-tip", null, { role: "tooltip", hidden: "" });
    document.body.append(tip);
    let cur = null;
    const show = (b) => {
      cur = b;
      tip.replaceChildren(el("strong", null, b.dataset.tip));
      if (b.dataset.key) tip.append(el("kbd", null, b.dataset.key));
      if (b.dataset.hint) tip.append(el("small", null, b.dataset.hint));
      tip.hidden = false;
      const r = b.getBoundingClientRect();
      const w = tip.offsetWidth;
      tip.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2))}px`;
      tip.style.top = `${r.top - tip.offsetHeight - 12}px`;
      tip.style.setProperty("--ax", `${r.left + r.width / 2 - parseFloat(tip.style.left)}px`);
    };
    const hide = () => { cur = null; tip.hidden = true; };
    inner.addEventListener("pointerover", (e) => { const b = e.target.closest("[data-tip]"); if (b && b !== cur) show(b); });
    inner.addEventListener("pointerleave", hide);
    inner.addEventListener("focusin", (e) => { const b = e.target.closest("[data-tip]"); if (b) show(b); });
    inner.addEventListener("focusout", hide);
    inner.addEventListener("click", hide);
    inner.addEventListener("scroll", hide, { passive: true });
  },

  /** Despliega un grupo (acordeón: sólo uno abierto a la vez). */
  toggle(name, force) {
    let changed = false;
    for (const [n, x] of this.groups) {
      const open = n === name ? (force ?? !x.g.classList.contains("is-open")) : false;
      if (x.g.classList.contains("is-open") !== open) changed = true;
      x.g.classList.toggle("is-open", open);
      x.parent.setAttribute("aria-expanded", String(open));
      // Si la barra no cabe (móvil), centrar el grupo desplegado
      if (open) setTimeout(() => {
        const inner = $("dockInner");
        if (inner.scrollWidth > inner.clientWidth) inner.scrollTo({ left: x.g.offsetLeft - (inner.clientWidth - x.g.offsetWidth) / 2, behavior: reduceMotion ? "auto" : "smooth" });
      }, 400);
    }
    if (changed && !reduceMotion) {
      const d = $("toolDock");
      d.classList.remove("is-sweep");
      void d.offsetWidth;
      d.classList.add("is-sweep");
    }
  },

  closeAll() { this.toggle(null); },

  /**
   * Móvil: experiencia focalizada en buscar y encontrar. Barra inferior tipo
   * app con sólo las herramientas de conf.mobile.tools (Buscar, Descubre,
   * Agenda y Guía); la barra completa se oculta en pantallas estrechas.
   */
  buildMobile(conf, items) {
    const defs = (conf.mobile?.tools ?? []).map((m) => { const d = items.find((x) => x.id === m.id); return d && { ...d, label: m.label ?? d.title, icon: m.icon ?? d.icon }; }).filter(Boolean);
    if (!defs.length) return;
    const nav = el("nav", "mtabs", null, { id: "mobileTabs", "aria-label": "Herramientas principales" });
    defs.forEach((d, i) => {
      const b = el("button", `mtabs__btn${i === 0 ? " mtabs__btn--cta" : ""}`, null, { type: "button", "data-tool": d.id, "aria-pressed": "false" });
      if (d.action) b.dataset.action = d.action;
      b.append(el("span", "mtabs__ico"), el("span", "mtabs__lbl", d.label));
      b.firstChild.append(icon(d.icon, "m"));
      nav.append(b);
    });
    nav.addEventListener("click", (e) => {
      const b = e.target.closest("[data-tool]");
      if (!b) return;
      if (b.dataset.action) runAction(b.dataset.action);
      else activateTool(b.dataset.tool);
    });
    $("sceneContainer").append(nav);
  },

  setActive(id) {
    for (const b of document.querySelectorAll("#mobileTabs [data-tool]:not([data-action])")) {
      const on = b.dataset.tool === id;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-pressed", String(on));
    }
    for (const b of $("dockInner").querySelectorAll("[data-tool]:not([data-action])")) {
      const on = b.dataset.tool === id;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-pressed", String(on));
    }
    for (const x of this.groups.values()) x.g.classList.toggle("has-active", !!x.g.querySelector(".dock__tool.is-active"));
    const group = id ? app.panels.get(id)?.def.group : null;
    if (group) this.toggle(group, true);
  },
};

/** Abre (o cierra si ya está abierta) un panel o herramienta en el panel lateral. */
function activateTool(id) {
  openPanel(id && app.activePanel === id ? null : id);
}

async function runAction(action) {
  if (action === "guide") {
    const { startGuide } = await import("./components/guide.js");
    startGuide(moduleContext());
  } else if (action === "feedback") {
    const { openFeedback } = await import("./components/feedback.js");
    openFeedback(moduleContext());
  }
}

// =========================================================================
// PALETA DE COMANDOS
// =========================================================================
const cmdk = {
  items: [], filtered: [], index: 0,

  build() {
    const root = $("cmdk");
    const input = $("cmdkInput");
    root.addEventListener("click", (e) => { if (e.target.closest("[data-close]")) this.close(); });
    input.addEventListener("input", () => this.filter(input.value));
    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") { e.preventDefault(); this.move(1); }
      else if (e.key === "ArrowUp") { e.preventDefault(); this.move(-1); }
      else if (e.key === "Enter") { e.preventDefault(); this.run(this.filtered[this.index]); }
      else if (e.key === "Escape") { e.preventDefault(); this.close(); }
    });
    $("cmdkList").addEventListener("click", (e) => {
      const li = e.target.closest("[data-i]");
      if (li) this.run(this.filtered[Number(li.dataset.i)]);
    });
    $("btnCommand").addEventListener("click", () => this.open());
  },

  async collect() {
    const items = [];
    for (const [id, p] of app.panels) if (p.def.kind !== "tool") items.push({ group: "Paneles", icon: p.def.icon, title: p.def.title, hint: `Abrir panel`, key: p.def.shortcut, run: () => openPanel(id) });
    for (const g of app.conf.google3d?.items ?? []) items.push({ group: "Mapas base", icon: "globe", title: `Google ${g.title}`, hint: auth.user ? g.hint : "Requiere iniciar sesión", run: () => applyGoogle3D(g.id) });
    for (const t of app.conf.tools ?? []) items.push({ group: t.action ? "Ayuda" : "Herramientas", icon: t.icon, title: t.title, hint: t.hint, key: t.shortcut, run: () => (t.action ? runAction(t.action) : openPanel(t.id)) });
    items.push(
      { group: "Vista", icon: "home", title: "Volver a la vista inicial", run: () => goHome() },
    );
    // Distritos (cargados por el módulo de análisis; se pide en segundo plano)
    try {
      const { getDistricts } = await import("./components/analysis.js");
      const districts = await getDistricts(moduleContext());
      for (const d of districts) items.push({ group: "Distritos", icon: "map-pin", title: d.name, hint: "Ir al distrito", run: () => app.view.goTo({ target: d.geometry, tilt: 45 }, { duration: 1400 }) });
    } catch { /* sin distritos disponibles */ }
    const recent = store.get("recentTools", []);
    items.sort((a, b) => (recent.includes(b.title) ? 1 : 0) - (recent.includes(a.title) ? 1 : 0));
    return items;
  },

  async open() {
    $("cmdk").hidden = false;
    $("cmdkInput").value = "";
    $("cmdkInput").focus();
    this.items = await this.collect();
    this.filter("");
  },

  close() { $("cmdk").hidden = true; },

  filter(q) {
    const tokens = norm(q).split(/\s+/).filter(Boolean);
    this.filtered = this.items.filter((it) => {
      const hay = norm(`${it.title} ${it.group} ${it.hint ?? ""}`);
      return tokens.every((t) => hay.includes(t));
    }).slice(0, 40);
    this.index = 0;
    this.render();
  },

  render() {
    const list = $("cmdkList");
    let lastGroup = null;
    list.replaceChildren(...this.filtered.flatMap((it, i) => {
      const out = [];
      if (it.group !== lastGroup) { out.push(el("li", "cmdk__group", it.group)); lastGroup = it.group; }
      const li = el("li", `cmdk__item${i === this.index ? " is-active" : ""}`, null, { "data-i": i, role: "option", "aria-selected": String(i === this.index) });
      li.append(icon(it.icon, "s"), el("span", "cmdk__title", it.title));
      if (it.hint) li.append(el("span", "cmdk__hint", it.hint));
      if (it.key) li.append(el("kbd", null, it.key));
      out.push(li);
      return out;
    }));
    if (!this.filtered.length) list.append(el("li", "cmdk__empty", "Sin resultados"));
    list.querySelector(".is-active")?.scrollIntoView({ block: "nearest" });
  },

  move(d) {
    if (!this.filtered.length) return;
    this.index = (this.index + d + this.filtered.length) % this.filtered.length;
    this.render();
  },

  run(it) {
    if (!it) return;
    this.close();
    it.run();
  },
};

/** Aplica un mapa base Google Photorealistic 3D (requiere sesión y que la organización lo tenga habilitado). */
async function applyGoogle3D(id) {
  const { applyGoogle3D: apply } = await import("./components/basemaps.js");
  return apply(moduleContext(), id);
}

function goHome() {
  const vp = app.sceneEl?.map?.initialViewProperties?.viewpoint;
  if (vp) app.view.goTo(vp, { duration: 1600 });
}

// =========================================================================
// Atajos de teclado
// =========================================================================
function bindShortcuts(conf) {
  document.addEventListener("keydown", (e) => {
    const typing = e.target.closest?.("input, textarea, select, [contenteditable], calcite-input, calcite-input-text");
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); cmdk.open(); return; }
    if (e.key === "/" && !typing) { e.preventDefault(); $("headerSearch").focus(); return; }
    if (e.key === "Escape") {
      if (!$("cmdk").hidden) return cmdk.close();
      if (app.activePanel) return openPanel(null);
      return dock.closeAll();
    }
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toUpperCase();
    const p = conf.panels.find((x) => x.shortcut === k);
    if (p) return openPanel(app.activePanel === p.id ? null : p.id);
    const t = (conf.tools ?? []).find((x) => x.shortcut === k);
    if (t) (t.action ? runAction(t.action) : activateTool(t.id));
  });
}

// =========================================================================
// Capa de actividades, pie y cabecera
// =========================================================================
function findActivitiesLayer(conf, map) {
  const cfg = conf.scene?.activitiesLayer ?? {};
  const layers = map.allLayers;
  // Capas de apoyo que nunca son las actividades (p. ej. el callejero de «Cómo llegar»)
  const support = new Set([conf.transport?.streets?.layerTitle ?? "TramosCalleMadrid"]);
  const usable = (l) => ["feature", "geojson", "csv"].includes(l.type) && !support.has(l.title);
  return (cfg.id && layers.find((l) => l.id === cfg.id)) ||
    (cfg.title && layers.find((l) => l.title === cfg.title)) ||
    layers.find((l) => usable(l) && /actividad/i.test(l.title ?? "")) ||
    map.layers.find(usable) ||
    layers.find((l) => usable(l) || (l.type === "scene" && !support.has(l.title)));
}

/**
 * Evita el "parpadeo" de la simbología original: en cuanto la escena expone
 * sus capas, la de actividades recibe un renderer vacío (no dibuja nada)
 * hasta que beacons.js aplica la simbología propia.
 */
function muteActivitiesLayer(conf, map) {
  const layer = findActivitiesLayer(conf, map);
  if (!layer || layer.type !== "feature" || layer.__amvMuted) return;
  layer.__amvMuted = true;
  layer.renderer = { type: "unique-value", field: layer.objectIdField || "OBJECTID", uniqueValueInfos: [], defaultSymbol: null };
}

async function resolveActivitiesLayer(conf, map) {
  const layer = findActivitiesLayer(conf, map);
  if (!layer) return null;
  await layer.load().catch(() => {});
  app.activitiesLayer = layer;
  showDataDate(layer);
  try {
    const n = await layer.queryFeatureCount();
    setStatus("ready", `${n.toLocaleString("es-ES")} actividades`);
  } catch { setStatus("ready", "Escena lista"); }
  return layer;
}

async function showDataDate(layer) {
  const out = $("dataUpdated");
  let t = layer.editingInfo?.lastEditDate?.getTime?.() ?? layer.editingInfo?.lastEditDate;
  if (!t) {
    try {
      const r = await layer.queryFeatures({ where: "1=1", outStatistics: [{ statisticType: "max", onStatisticField: "EditDate", outStatisticFieldName: "m" }] });
      t = r.features[0]?.attributes?.m;
    } catch { /* sin campo de edición */ }
  }
  out.textContent = t ? `Datos actualizados: ${new Intl.DateTimeFormat("es-ES", { dateStyle: "medium", timeStyle: "short" }).format(t)}` : "Fecha de actualización no disponible";
  if (t) { try { localStorage.setItem("amv:dataDate", String(new Date(t).getTime())); } catch { /* modo privado */ } } // la portada la muestra al instante
  // En móvil (sin pie) la fecha va, discreta, en la cabecera
  const m = $("dataUpdatedM");
  if (m && t) {
    const d = new Date(t);
    const day = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short" }).format(d).replace(".", "");
    const hour = new Intl.DateTimeFormat("es-ES", { hour: "2-digit", minute: "2-digit" }).format(d);
    m.replaceChildren(el("small", null, "Datos al día"), el("b", null, `${day} · ${hour}`));
    m.title = out.textContent;
    m.hidden = false;
  }
}

async function bindCameraFooter(view) {
  const reactiveUtils = await $arcgis.import("@arcgis/core/core/reactiveUtils.js");
  $("cameraInfo").hidden = false;
  let pending = false;
  const render = () => {
    pending = false;
    const cam = view.camera;
    if (!cam) return;
    const pos = cam.position;
    $("camLat").textContent = pos.latitude?.toFixed(5) ?? "—";
    $("camLon").textContent = pos.longitude?.toFixed(5) ?? "—";
    const z = pos.z ?? 0;
    $("camAlt").textContent = z >= 1000 ? `${(z / 1000).toFixed(2)} km` : `${z.toFixed(0)} m`;
    $("camHeading").textContent = `${cam.heading.toFixed(0)}°`;
    $("camTilt").textContent = `${cam.tilt.toFixed(0)}°`;
  };
  // Texto del pie: como mucho 8 veces por segundo (no en cada fotograma)
  reactiveUtils.watch(() => view.camera, () => { if (!pending) { pending = true; setTimeout(render, 120); } }, { initial: true });
}

function bindHeaderSearch() {
  const input = $("headerSearch");
  // El buscador de la cabecera sólo es la puerta de entrada: al pulsarlo (o con «/») se abre el panel
  // de búsqueda y el cursor pasa a su buscador, para escribir en un único sitio. Si se llega a teclear
  // algo aquí antes de que el panel esté listo, ese texto viaja al panel.
  const go = async () => {
    if (!app.panels.get("search")) return;
    const typed = input.value;
    input.value = "";
    if (app.activePanel !== "search") {
      if (typed) app.pendingSearch = typed;
      await openPanel("search");
    }
    const api = app.panels.get("search")?.api;
    if (typed) api?.setQuery?.(typed);
    input.blur();
    api?.focus?.();
  };
  input.addEventListener("focus", go);
  input.addEventListener("input", go);
  input.addEventListener("click", go);
}

function bindHeaderTools() {
  // Bloque derecho: calendario con la fecha de hoy
  const now = new Date();
  $("calBlockDay").textContent = String(now.getDate());
  $("calBlockDow").textContent = new Intl.DateTimeFormat("es-ES", { weekday: "short" }).format(now).replace(".", "");
  $("calBlockMonth").textContent = new Intl.DateTimeFormat("es-ES", { month: "short" }).format(now).replace(".", "");
  $("btnCalendar").addEventListener("click", () => activateTool("calendar"));
  // Pie: «Datos y escena» abre la ventana de fuentes de datos
  $("dataCredits")?.addEventListener("click", async () => {
    await app.ready;
    const { toggleSources } = await import("./components/sources.js");
    toggleSources(moduleContext());
  });
  // Al cambiar entre móvil y escritorio, reajustar paneles y tarjeta
  mqMobile.addEventListener("change", () => {
    if (app.activePanel) openPanel(app.activePanel);
  });
}

// =========================================================================
// Arranque
// =========================================================================
async function init() {
  bindHeaderTools();
  // Como una app: sin zoom de página con pellizco o doble toque (Safari); la escena usa sus propios gestos
  for (const ev of ["gesturestart", "gesturechange"]) document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
  window.addEventListener("amv:auth-needed", (e) => {
    toast(`La escena tiene contenido privado (${e.detail.length}). Inicia sesión para verlo.`);
  });
  try {
    const conf = (app.conf = await loadConfig());
    applyBranding(conf);

    setLoader("Conectando con ArcGIS Online");
    await configurePortal(conf);
    await initAuth(conf); // registra OAuth antes de cargar contenido privado o premium

    setLoader("Cargando escena web");
    const sceneEl = (app.sceneEl = createScene(conf));
    buildPanels(conf);
    dock.build(conf);
    cmdk.build();
    bindShortcuts(conf);

    // Silenciar la capa de actividades lo antes posible (antes de que pinte)
    sceneEl.addEventListener("arcgisViewReadyChange", () => { if (sceneEl.map) muteActivitiesLayer(conf, sceneEl.map); }, { once: true });
    await sceneEl.viewOnReady();
    app.view = sceneEl.view;
    // Rendimiento: cadencia de animaciones propias y sombras (lo más costoso con edificios 3D)
    setPerfConfig(conf.performance);
    try { if (app.view.environment.lighting && conf.performance?.shadows === false) app.view.environment.lighting.directShadowsEnabled = false; } catch { /* sin iluminación */ }
    muteActivitiesLayer(conf, sceneEl.map);

    setLoader("Renderizando la escena");
    setStatus("loading", "Cargando capas");
    const reactiveUtils = await $arcgis.import("@arcgis/core/core/reactiveUtils.js");
    await Promise.race([
      reactiveUtils.whenOnce(() => !app.view.updating),
      new Promise((r) => setTimeout(r, conf.ui?.loaderMaxWaitMs ?? 12000)),
    ]);
    setLoader(null, true);

    if (conf.ui?.showCameraInFooter) bindCameraFooter(app.view);
    await resolveActivitiesLayer(conf, sceneEl.map);
    resolveReady(app);
    bindHeaderSearch();

    // Resaltado con el color del visor
    const hl = app.view.highlights?.find?.((h) => h.name === "default");
    if (hl) { hl.color = "#3CF2C4"; hl.haloOpacity = 0.95; hl.fillOpacity = 0.25; }

    const ctx = moduleContext();
    import("./components/symbology.js").then((m) => m.applySymbology(ctx)).catch((e) => console.error("[symbology]", e));
    import("./components/boundaries.js").then((m) => m.addBoundaries(ctx)).catch((e) => console.error("[boundaries]", e));
    // Controles de navegación flotantes sobre la escena (zoom, brújula, 2D/3D, inicio, ubicación)
    import("./components/scenecontrols.js").then((m) => m.initSceneControls(ctx)).catch((e) => console.error("[scenecontrols]", e));
    // Modo noche / claro del mapa base y nombres de calles
    import("./components/mapmode.js").then((m) => m.initMapMode(ctx)).catch((e) => console.error("[mapmode]", e));
    // Favoritas de la sesión (corazón de la cabecera) y asistente «Cerca de ti»
    import("./components/favorites.js").then((m) => m.initFavorites(ctx)).catch((e) => console.error("[favorites]", e));
    import("./components/nearby.js").then((m) => m.initNearby(ctx)).catch((e) => console.error("[nearby]", e));
    import("./components/tilo.js").then((m) => m.initTiloReminders(ctx)).catch((e) => console.error("[tilo]", e));
    import("./components/flytilo.js").then((m) => m.initFlyTilo(ctx)).catch((e) => console.error("[flytilo]", e));
    // El tiempo real se aplica a la escena desde el inicio (desactivable)
    import("./components/weather.js").then((m) => m.initWeather(ctx)).catch((e) => console.error("[weather]", e));
    // Smart Mapping inicial: ninguno salvo que se configure (el mapa de calor es opcional)
    if (conf.visualization?.defaultMode) import("./components/viz.js").then((m) => m.setVizMode(ctx, conf.visualization.defaultMode)).catch((e) => console.error("[viz]", e));
    // Precarga de datos en tiempo ocioso: los paneles abren al instante
    const idle = window.requestIdleCallback ?? ((f) => setTimeout(f, 1200));
    idle(() => import("./components/analysis.js").then((m) => m.getAnalysisData(ctx)).catch(() => {}));
    // …y los gráficos de Indicadores: se precalientan fuera de pantalla (su primera carga era lo más lento)
    idle(() => import("./components/analysis.js").then((m) => m.warmCharts(ctx)).catch(() => {}), { timeout: 8000 });

    // Mapa base pendiente tras volver del inicio de sesión (p. ej. Google 3D)
    const pending = sessionStorage.getItem("amv:pendingBasemap");
    if (pending && auth.user) { sessionStorage.removeItem("amv:pendingBasemap"); applyGoogle3D(pending); }

    const wanted = new URLSearchParams(location.search).get("panel");
    if (wanted === "basemaps") openPanel("layers").then(() => app.panels.get("layers")?.api?.selectTab?.("basemaps")); // enlace antiguo
    else if (wanted && app.panels.has(wanted)) openPanel(wanted);
    else if (conf.ui?.defaultPanel) openPanel(conf.ui.defaultPanel);
    // Guía interactiva automática en la primera visita
    let seen = false;
    try { seen = !!localStorage.getItem("amv:guideSeen"); } catch { /* modo privado */ }
    if (!seen) setTimeout(() => runAction("guide"), 900);
    const info = app.panels.get("info");
    if (info?.mounted) info.body.replaceChildren(renderInfo());
  } catch (err) {
    console.error("[scene_arcgis]", err);
    setStatus("error", "Error al cargar");
    setLoader(`No se pudo cargar la escena: ${err.message ?? err}`);
    resolveReady(app);
  }
}

init();
