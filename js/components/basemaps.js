/* =========================================================================
   basemaps.js — Galería de mapas base propia
   · Mapa base activo con sus capas (base y referencia): visibilidad y
     opacidad de cada una.
   · Buscador + filtros rápidos (oscuros, claros, imagen, callejero,
     relieve, 3D) con recuento.
   · Rejilla de miniaturas; un clic aplica el mapa base.
   · Destacado: Google Photorealistic 3D (requiere iniciar sesión en una
     organización de ArcGIS que tenga habilitado ese mapa base).
   Fuente: galería de mapas base del portal configurado (incluye 3D).
   ========================================================================= */
import { el, icon, toggleSwitch, rangeSlider, chips, norm, skeleton, toast } from "./dom.js";
import { auth, signIn } from "../auth.js";

/**
 * Aplica un mapa base Google Photorealistic 3D desde su elemento del portal.
 * Sin sesión, guarda la intención y lanza el inicio de sesión.
 */
export async function applyGoogle3D(ctx, id) {
  await ctx.ready;
  const g = (ctx.conf.google3d?.items ?? []).find((x) => x.id === id);
  if (!auth.user) {
    if (!auth.configured) { toast("Configura el inicio de sesión (portal.oauth.appId) para usar Google 3D"); signIn(); return false; }
    sessionStorage.setItem("amv:pendingBasemap", id);
    toast("Inicia sesión para usar Google Photorealistic 3D");
    const ok = await signIn(); // con redirección la página se recarga y se aplica a la vuelta
    if (!ok) return false;
    sessionStorage.removeItem("amv:pendingBasemap");
  }
  try {
    const Basemap = await $arcgis.import("@arcgis/core/Basemap.js");
    const bm = new Basemap({ portalItem: { id, portal: { url: ctx.conf.google3d?.portalUrl ?? ctx.conf.portal?.url } } });
    auth.allowPrompt = true; // la malla de Google pide su propia sesión al portal
    await bm.load();
    // La malla de Google va en groundLayers del mapa base. El SDK sólo pide la
    // clave de Google al portal cuando reconoce la capa como parte del mapa
    // base, y al cargarla desde el elemento no siempre lo hace: se pide aquí
    // (portals/self/modules/g3dtiles, requiere sesión y g3dTilesEnabled) y se
    // pasa como customParameters.key.
    const [request, Portal] = await $arcgis.import(["@arcgis/core/request.js", "@arcgis/core/portal/Portal.js"]);
    const portal = bm.portalItem?.portal ?? Portal.getDefault();
    await portal.load();
    if (!portal.g3dTilesEnabled) throw new Error("Google 3D no está habilitado en tu organización");
    let key = ctx.conf.google3d?.googleApiKey || null;
    if (!key) {
      const { data } = await request(`${portal.restUrl}/portals/self/modules/g3dtiles`, { responseType: "json", query: { f: "json" } });
      key = data?.keyString;
    }
    if (!key) throw new Error("El portal no devolvió la clave de Google 3D");
    // Comprobación previa: Google responde 403 si la clave no tiene acceso a Map Tiles API
    const probe = await fetch(`https://tile.googleapis.com/v1/3dtiles/root.json?key=${encodeURIComponent(key)}`, { method: "GET" });
    if (probe.status === 403) {
      const e = new Error(ctx.conf.google3d?.googleApiKey
        ? "Google rechaza la clave configurada (403): habilita Map Tiles API y revisa sus restricciones"
        : "Google rechaza la clave de tu organización (403 · Permission denied). Revísalo en ArcGIS Online o usa una clave propia de Google en conf.json → google3d.googleApiKey");
      e.name = "google3d:forbidden";
      throw e;
    }
    bm.groundLayers?.forEach((l) => { if (/googleapis\.com/.test(l.url ?? "")) l.customParameters = { ...(l.customParameters ?? {}), key }; });
    const previous = ctx.map.basemap;
    ctx.map.basemap = bm;
    try {
      await Promise.all(bm.groundLayers?.map?.((l) => l.load()).toArray?.() ?? []);
    } catch (err) {
      ctx.map.basemap = previous; // si falla, se vuelve al mapa base anterior
      throw err;
    }
    // El terreno de la escena taparía la malla (ella ya incluye el relieve)
    for (const l of ctx.map.ground.layers) { l.__amvWasVisible ??= l.visible; l.visible = false; }
    if (!ctx.map.__amvGroundWatch) {
      const reactiveUtils = await $arcgis.import("@arcgis/core/core/reactiveUtils.js");
      ctx.map.__amvGroundWatch = reactiveUtils.watch(() => ctx.map.basemap, (b) => {
        const google = (ctx.conf.google3d?.items ?? []).some((g) => g.id === b?.portalItem?.id);
        if (!google) for (const l of ctx.map.ground.layers) l.visible = l.__amvWasVisible ?? true;
      });
    }
    toast(`Mapa base: Google ${g?.title ?? "3D"}`);
    return true;
  } catch (err) {
    console.error("[google3d]", err);
    const msg = err?.name === "google3d:forbidden" ? err.message
      : /sign-in|auth|token|403|499/i.test(`${err?.name} ${err?.message}`)
      ? "Google 3D: tu sesión no tiene acceso (revisa que la organización tenga habilitado el mapa base y el dominio en referentes permitidos)"
      : `Google 3D no se pudo cargar: ${err?.message ?? err}`;
    toast(msg);
    return false;
  }
}

const CATS = [
  { id: "all", title: "Todos" },
  { id: "dark", title: "Oscuros", kw: ["oscur", "dark", "noche", "night", "negro", "black", "midnight"] },
  { id: "light", title: "Claros", kw: ["claro", "light", "blanco", "white", "papel", "paper"] },
  { id: "imagery", title: "Imagen", kw: ["imagen", "imagery", "satel", "hibrid", "hybrid", "ortofoto", "firefly"] },
  { id: "streets", title: "Callejero", kw: ["calle", "street", "navegac", "navigation", "openstreetmap", "osm", "urban", "carretera"] },
  { id: "topo", title: "Relieve", kw: ["topogr", "terreno", "terrain", "relieve", "sombread", "hillshade", "ocean", "natural", "geographic"] },
  { id: "3d", title: "3D", kw: ["3d"] },
];

export async function mount(root, ctx) {
  await ctx.ready;
  const { map, conf } = ctx;
  const [Portal, reactiveUtils] = await $arcgis.import([
    "@arcgis/core/portal/Portal.js",
    "@arcgis/core/core/reactiveUtils.js",
  ]);

  // ---------------------------------------------------------- Activo
  const current = el("div");
  root.append(el("div", "section-title", "Mapa base activo"), current);

  async function renderCurrent() {
    const bm = map.basemap;
    if (!bm) { current.replaceChildren(el("p", "empty", "Sin mapa base.")); return; }
    await bm.load().catch(() => {});
    const head = el("div", "bm-current");
    const img = el("img", null, null, { alt: "", loading: "lazy" });
    img.src = bm.thumbnailUrl || bm.portalItem?.thumbnailUrl || "resources/images/logos/logo-actividades-mark.svg";
    const txt = el("div");
    const n = bm.baseLayers.length + bm.referenceLayers.length;
    txt.append(el("strong", null, bm.portalItem?.title || bm.title || "Mapa base"), el("span", null, `${n} capa${n === 1 ? "" : "s"} · ajusta cada una abajo`));
    head.append(img, txt);

    const subs = el("div", "bm-sublayers");
    const add = (layer, kind) => {
      const s = el("div", "bm-sub");
      const name = el("div", "bm-sub__name");
      name.append(el("small", null, kind), document.createTextNode(layer.title || "Capa"));
      s.append(name, toggleSwitch(layer.visible, `Mostrar ${layer.title}`, (v) => (layer.visible = v)));
      s.append(rangeSlider((layer.opacity ?? 1) * 100, `Opacidad de ${layer.title}`, (v) => (layer.opacity = v)));
      subs.append(s);
    };
    bm.baseLayers.forEach((l) => add(l, "Base"));
    bm.referenceLayers.forEach((l) => add(l, "Referencia"));
    current.replaceChildren(head, subs);
  }

  // ---------------------------------------------------------- Google 3D
  const gItems = ctx.conf.google3d?.items ?? [];
  const gBox = el("div", "g3d");
  function renderGoogle() {
    const curId = map.basemap?.portalItem?.id;
    gBox.replaceChildren(...gItems.map((g) => {
      const b = el("button", `g3d__card${curId === g.id ? " is-active" : ""}${auth.user ? "" : " is-locked"}`, null, { type: "button", "aria-pressed": String(curId === g.id) });
      const art = el("span", "g3d__art", null, { "aria-hidden": "true" });
      const txt = el("span", "g3d__txt");
      txt.append(el("strong", null, g.title), el("small", null, auth.user ? g.hint : "Inicia sesión con ArcGIS para usarlo"));
      b.append(art, txt, icon(auth.user ? (curId === g.id ? "check" : "chevron-right") : "lock"));
      b.addEventListener("click", async () => {
        b.classList.add("is-loading");
        await applyGoogle3D(ctx, g.id);
        b.classList.remove("is-loading");
      });
      return b;
    }));
  }
  if (gItems.length) {
    root.append(el("div", "section-title", "Google Photorealistic 3D Tiles"), gBox);
    renderGoogle();
    window.addEventListener("amv:auth", renderGoogle);
  }

  // ---------------------------------------------------------- Galería
  const toolsBox = el("div", "bm-tools");
  const search = el("label", "search-box");
  const input = el("input", null, null, { type: "search", placeholder: "Buscar mapa base…", "aria-label": "Buscar mapa base" });
  search.append(icon("search"), input);
  const state = { q: "", cat: "all" };
  const chipBar = chips(CATS.map((c) => ({ id: c.id, title: c.title })), "all", (id) => { state.cat = id; renderGrid(); });
  toolsBox.append(search, chipBar);
  const grid = el("div", "bm-grid");
  grid.append(skeleton(4));
  root.append(el("div", "section-title", "Galería"), toolsBox, grid);
  input.addEventListener("input", () => { state.q = norm(input.value.trim()); renderGrid(); });

  let items = [];
  try {
    const portal = new Portal({ url: conf.portal?.url });
    await portal.load();
    const basemaps = await portal.fetchBasemaps(undefined, { include3d: true });
    items = basemaps.map((bm) => {
      const title = bm.portalItem?.title || bm.title || "Mapa base";
      const hay = norm(`${title} ${(bm.portalItem?.tags ?? []).join(" ")} ${bm.portalItem?.snippet ?? ""}`);
      const cats = CATS.filter((c) => c.kw && c.kw.some((k) => hay.includes(k))).map((c) => c.id);
      if (cats.includes("dark")) { const i = cats.indexOf("light"); if (i >= 0 && !/claro|light/.test(norm(title))) cats.splice(i, 1); }
      return { bm, title, hay, cats, thumb: bm.portalItem?.thumbnailUrl || bm.thumbnailUrl };
    });
  } catch (err) {
    grid.replaceChildren(el("p", "panel__error", `No se pudo cargar la galería: ${err.message ?? err}`));
  }

  const isActive = (it) => {
    const cur = map.basemap;
    return !!cur && ((it.bm.portalItem?.id && cur.portalItem?.id === it.bm.portalItem.id) || norm(cur.title) === norm(it.title));
  };

  function renderGrid() {
    if (!items.length) return;
    chipBar.update(CATS.map((c) => ({ id: c.id, title: c.title, count: c.id === "all" ? items.length : items.filter((i) => i.cats.includes(c.id)).length })), state.cat);
    const shown = items.filter((i) => (state.cat === "all" || i.cats.includes(state.cat)) && (!state.q || i.hay.includes(state.q)));
    grid.replaceChildren(...shown.map((it) => {
      const b = el("button", `bm${isActive(it) ? " is-active" : ""}`, null, { type: "button", title: it.title, "aria-pressed": String(isActive(it)) });
      const th = el("div", "bm__thumb");
      if (it.thumb) { const img = el("img", null, null, { alt: "", loading: "lazy", decoding: "async" }); img.src = it.thumb; th.append(img); }
      b.append(th, el("span", "bm__name", it.title));
      const tag = CATS.find((c) => c.id !== "all" && it.cats.includes(c.id));
      if (it.cats.includes("3d")) b.append(el("span", "bm__tag", "3D"));
      else if (tag) b.append(el("span", "bm__tag", tag.title));
      b.addEventListener("click", async () => {
        b.classList.add("is-loading");
        try {
          await it.bm.load();
          map.basemap = it.bm;
          toast(`Mapa base: ${it.title}`);
        } catch (err) {
          toast(`No se pudo aplicar «${it.title}»`);
          console.error(err);
        } finally { b.classList.remove("is-loading"); }
      });
      return b;
    }));
    if (!shown.length) grid.append(el("p", "empty", "Ningún mapa base coincide con la búsqueda."));
  }

  await renderCurrent();
  renderGrid();
  const h = reactiveUtils.watch(() => map.basemap, () => { renderCurrent(); renderGrid(); if (gItems.length) renderGoogle(); });
  return { destroy() { h.remove(); window.removeEventListener("amv:auth", renderGoogle); } };
}
