/* =========================================================================
   sources.js — Ventana «Fuentes de datos» (desde el pie: Datos y escena)
   -------------------------------------------------------------------------
   Reúne de dónde sale cada cosa que se ve en el visor: actividades (datos
   abiertos del Ayuntamiento de Madrid), límites administrativos, escena 3D,
   mapa base y previsión meteorológica. Ventana flotante exclusiva con las
   demás (ficha de actividad, opinión).
   ========================================================================= */
import { el, icon, nf } from "./dom.js";

let box = null;
const fmtDate = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });

function close() {
  if (!box) return;
  const b = box;
  box = null;
  b.classList.remove("is-in");
  setTimeout(() => b.remove(), 220);
  document.getElementById("dataCredits")?.setAttribute("aria-expanded", "false");
}
window.addEventListener("amv:overlay", (e) => { if (e.detail !== "sources") close(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
document.addEventListener("pointerdown", (e) => { if (box && !box.contains(e.target) && !e.target.closest("#dataCredits")) close(); });

export async function toggleSources(ctx) {
  if (box) return close();
  window.dispatchEvent(new CustomEvent("amv:overlay", { detail: "sources" }));
  const conf = ctx.conf;
  const layer = ctx.activitiesLayer;
  const src = conf.dataSource ?? {};

  box = el("section", "srcwin", null, { role: "dialog", "aria-label": "Fuentes de datos" });
  const head = el("div", "srcwin__head");
  const x = el("button", "srcwin__x", null, { type: "button", "aria-label": "Cerrar" });
  x.append(icon("x"));
  x.addEventListener("click", close);
  const ttl = el("div");
  ttl.append(el("small", null, "De dónde salen los datos"), el("strong", null, "Fuentes de datos"));
  head.append(ttl, x);

  const list = el("div", "srcwin__list");
  const item = ({ ic, kind, title, desc, meta, href, linkTxt, main }) => {
    const it = el("article", `srcwin__item${main ? " is-main" : ""}`);
    const mark = el("span", "srcwin__ic"); mark.append(icon(ic, "m"));
    const body = el("div", "srcwin__body");
    body.append(el("small", null, kind), el("strong", null, title));
    if (desc) body.append(el("p", null, desc));
    if (meta) body.append(el("span", "srcwin__meta", meta));
    if (href) {
      const a = el("a", "srcwin__link", null, { href, target: "_blank", rel: "noopener" });
      a.append(el("span", null, linkTxt ?? "Abrir"), icon("launch"));
      body.append(a);
    }
    it.append(mark, body);
    list.append(it);
    return it;
  };

  // 1) Actividades: datos abiertos del Ayuntamiento de Madrid (fuente principal)
  const upd = layer?.editingInfo?.lastEditDate;
  const actItem = item({
    main: true, ic: "calendar", kind: "Actividades · datos abiertos", title: src.name ?? "Ayuntamiento de Madrid",
    desc: "Agenda de actividades y eventos culturales de la ciudad, publicada en el portal de datos abiertos del Ayuntamiento de Madrid.",
    meta: upd ? `Actualizado el ${fmtDate.format(upd)}` : null,
    href: src.url ?? "https://datos.madrid.es", linkTxt: "Portal de datos abiertos",
  });
  layer?.queryFeatureCount?.().then((n) => {
    const m = actItem.querySelector(".srcwin__meta") ?? actItem.querySelector(".srcwin__body").appendChild(el("span", "srcwin__meta"));
    m.textContent = `${nf.format(n)} actividades${upd ? ` · actualizado el ${fmtDate.format(upd)}` : ""}`;
  }).catch(() => {});

  // 2) Límites administrativos
  const group = ctx.map.layers.find((l) => l.type === "group" && /limites|límites/i.test(l.title ?? ""));
  item({
    ic: "polygon-vertices", kind: "Límites administrativos", title: "Ayuntamiento de Madrid",
    desc: "Término municipal, distritos, barrios y secciones censales oficiales.",
    meta: group ? `Capa: ${group.title}` : null,
    href: conf.boundaries?.url ? conf.boundaries.url.replace(/\/\d+$/, "") : null, linkTxt: "Servicio de límites",
  });

  // 3) Escena 3D
  const portal = (conf.portal?.url ?? "https://www.arcgis.com").replace(/\/$/, "");
  const sceneTitle = ctx.map.portalItem?.title;
  item({
    ic: "layer-3d", kind: "Escena 3D", title: sceneTitle ?? "Escena web de ArcGIS Online",
    desc: "Edificios 3D, terreno y capas de la escena web en ArcGIS Online.",
    href: conf.scene?.itemId ? `${portal}/home/item.html?id=${conf.scene.itemId}` : null, linkTxt: "Elemento en ArcGIS Online",
  });

  // 4) Mapa base
  const bm = ctx.map.basemap;
  item({
    ic: "basemap", kind: "Mapa base", title: bm?.portalItem?.title ?? bm?.title ?? "Mapa base",
    desc: "Cartografía base de Esri y sus colaboradores (la atribución completa aparece en la esquina inferior de la escena).",
    href: bm?.portalItem?.id ? `${portal}/home/item.html?id=${bm.portalItem.id}` : null, linkTxt: "Elemento del mapa base",
  });

  // 5) Transporte público y callejero (Cómo llegar)
  item({
    ic: "bus", kind: "Transporte público · Cómo llegar", title: "Consorcio Regional de Transportes de Madrid",
    desc: "Líneas, estaciones, accesos, paradas de autobús, bases de BiciMAD, aparcamientos disuasorios y zonas tarifarias (servicios ArcGIS del Consorcio).",
    href: "https://datos-movilidad.crtm.es", linkTxt: "Datos abiertos del Consorcio",
  });
  item({
    ic: "route", kind: "Callejero · Cómo llegar", title: ctx.conf.transport?.streets?.layerTitle ?? "TramosCalleMadrid",
    desc: "Tramos de calle de la propia escena, con los que se calculan los caminos a pie, en bici y en coche.",
  });
  if (ctx.conf.analysis?.postalCodes?.url) item({
    ic: "envelope", kind: "Códigos postales · Filtros", title: ctx.conf.analysis.postalCodes.source ?? "Códigos postales",
    desc: "Zonas postales del municipio de Madrid (CNIG) para filtrar las actividades por código postal.",
  });

  // 6) Tiempo
  const wxItem = item({ ic: "partly-cloudy", kind: "Previsión meteorológica", title: "Open-Meteo / AEMET", desc: "Situación actual y previsión de Madrid para el tiempo de la escena." });
  import("./weather.js").then((m) => m.weatherSource?.()).then((txt) => { if (txt) wxItem.querySelector("strong").textContent = txt; }).catch(() => {});

  box.append(head, list, el("p", "srcwin__foot", "Las actividades se muestran tal como las publica su fuente. Si detectas un error, cuéntanoslo desde «Tu opinión»."));
  document.body.append(box);
  // Colocación: justo encima del enlace del pie
  const anchor = document.getElementById("dataCredits");
  const r = anchor?.getBoundingClientRect();
  if (r) { box.style.left = `${Math.max(8, Math.min(r.left, innerWidth - box.offsetWidth - 8))}px`; box.style.bottom = `${innerHeight - r.top + 10}px`; }
  anchor?.setAttribute("aria-expanded", "true");
  requestAnimationFrame(() => box?.classList.add("is-in"));
}
