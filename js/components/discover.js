/* =========================================================================
   discover.js — "Descubre": ¿qué hago hoy? → ruta por Madrid
   -------------------------------------------------------------------------
   Asistente de preguntas (cuándo, con quién, qué te apetece, presupuesto,
   tiempo y punto de partida) que, a partir de los datos reales de las
   actividades, propone un itinerario ordenado:
   · Candidatas: actividades que ocurren ese día, encajan con el público,
     el presupuesto y los gustos.
   · Puntuación: temática, gratuidad, "últimos días", estreno, horario.
   · Ruta voraz por cercanía respetando horarios y la distancia máxima
     entre paradas según el modo de desplazamiento.
   · Dibujo 3D animado de la ruta y recorrido con la cámara.
   · Con IA (configurable, ai.js): pide el plan con tus palabras; el LLM de
     ArcGIS interpreta la petición y redacta la narrativa del plan. La ruta
     se calcula siempre con los datos reales.
   ========================================================================= */
import { el, icon, nf, toast, stepNav, keepScroll } from "./dom.js";
import { themeIcon } from "./themeicons.js";
import { getAnalysisData, THEMES, themeById } from "./analysis.js";
import { openActivityCard } from "./symbology.js";
import { interpret, narrate, aiStatus } from "./ai.js";
import { openDiscoverHelp } from "./discover-help.js";
import { createFlow } from "./fx.js";
import { activeSeasons, inSeason, seasonById, seasonWindow } from "./seasons.js";

const DAY = 864e5;
const fmtDay = new Intl.DateTimeFormat("es-ES", { weekday: "long", day: "numeric", month: "long" });
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const startOfDay = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const SOL = { lon: -3.7038, lat: 40.4168, label: "Puerta del Sol" };

function km(a, b) {
  const R = 6371, toR = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toR, dLon = (b.lon - a.lon) * toR;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const minutesOf = (t) => { const m = /^(\d{1,2})[:.](\d{2})/.exec(t || ""); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };

// -------------------------------------------------------------------------
// Preguntas
// -------------------------------------------------------------------------
function questions(data) {
  const sat = (() => { const d = new Date(); const add = (6 - d.getDay() + 7) % 7; return startOfDay(Date.now() + add * DAY); })();
  return [
    { id: "when", q: "¿Cuándo quieres salir?", options: [
      { v: startOfDay(Date.now()), t: "Hoy", ic: "clock" },
      { v: startOfDay(Date.now() + DAY), t: "Mañana", ic: "calendar" },
      { v: sat, t: "Este sábado", ic: "star" },
      { v: "pick", t: "Otro día", ic: "calendar" },
    ] },
    { id: "who", q: "¿Con quién vas?", options: [
      { v: "solo", t: "Solo/a", ic: "user" }, { v: "pareja", t: "En pareja", ic: "users" },
      { v: "ninos", t: "Con niños", ic: "smile" }, { v: "amigos", t: "Con amigos", ic: "users" }, { v: "mayores", t: "Con mayores", ic: "user" },
    ] },
    { id: "likes", q: "¿Qué te apetece?", multi: true, options: [
      ...THEMES.map((t) => ({ v: t.id, t: t.title, color: t.color })),
      { v: "any", t: "Sorpréndeme", ic: "star" },
    ] },
    { id: "budget", q: "¿Cuánto quieres gastar?", options: [
      { v: 0, t: "Solo gratis", ic: "tag" }, { v: 10, t: "Hasta 10 €", ic: "tag" }, { v: 25, t: "Hasta 25 €", ic: "tag" }, { v: Infinity, t: "Me da igual", ic: "tag" },
    ] },
    { id: "time", q: "¿Cuánto tiempo tienes?", options: [
      { v: 2, t: "Un par de horas", sub: "2 paradas", ic: "clock" }, { v: 3, t: "Media jornada", sub: "3 paradas", ic: "clock" }, { v: 5, t: "Día completo", sub: "5 paradas", ic: "clock" },
    ] },
    { id: "from", q: "¿Desde dónde sales y cómo te mueves?", options: [
      { v: "sol-walk", t: "Desde el centro, a pie", sub: "Puerta del Sol · ≤ 2 km entre paradas", ic: "map-pin" },
      { v: "sol-transit", t: "Desde el centro, en transporte", sub: "≤ 6 km entre paradas", ic: "map-pin" },
      { v: "me-walk", t: "Desde donde estoy, a pie", sub: "Usa tu ubicación", ic: "map-pin" },
      { v: "me-transit", t: "Desde donde estoy, en transporte", sub: "Usa tu ubicación", ic: "map-pin" },
    ], extra: data.districts.length ? "district" : null },
  ];
}

// -------------------------------------------------------------------------
// Motor de recomendación
// -------------------------------------------------------------------------
function plan(data, A, seed = 0) {
  const day0 = A.when, day1 = A.when + DAY - 1;
  const likes = A.likes?.filter((x) => x !== "any") ?? [];
  const aud = { ninos: /Niños|Familias/, mayores: /Mayores|Población general/ }[A.who];
  const maxHop = A.mode === "transit" ? 6 : 2;
  const cands = data.rows.filter((r) => {
    if (!r.geometry || !r.start) return false;
    if (A.zone && km(A.zone, { lon: r.geometry.x, lat: r.geometry.y }) > A.zone.r) return false; // zona visible
    if (A.season && !inSeason(seasonById(A.season), r, seasonWindow(seasonById(A.season)))) return false; // temporada
    if (r.start > day1 || (r.end ?? r.start) < day0) return false;
    if (A.budget === 0 && !r.free) return false;
    if (A.budget !== Infinity && !r.free && (r.priceNum == null || r.priceNum > A.budget)) return false;
    if (aud && !r.audience.some((a) => aud.test(a)) && r.theme !== "peques" && A.who === "ninos") return false;
    return true;
  }).map((r) => {
    const why = [];
    let s = 1;
    if (likes.includes(r.theme)) { s += 3; why.push(themeById(r.theme).title); }
    if (r.free) { s += 0.8; why.push("Gratis"); }
    if (r.end && r.end - day0 <= 7 * DAY) { s += 1; why.push("Últimos días"); }
    if (startOfDay(r.start) === day0) { s += 0.8; why.push("Empieza ese día"); }
    if (minutesOf(r.time) != null) { s += 0.4; why.push(`${r.time} h`); }
    if (aud && r.audience.some((a) => aud.test(a))) { s += 1.2; why.push(A.who === "ninos" ? "Para familias" : "Para mayores"); }
    if (A.franja && r.franja === A.franja) { s += 1; why.push(`Por la ${A.franja.toLowerCase()}`); }
    if (A.place && (r.barrio === A.place || r.district === A.place)) { s += 1.5; why.push(A.place); }
    // pequeña variación para "otra propuesta"
    s += ((r.oid * 9301 + seed * 49297) % 233) / 233 * (seed ? 1.2 : 0.15);
    return { r, s, why, pos: { lon: r.geometry.x, lat: r.geometry.y } };
  });

  const stops = [];
  const usedVenue = new Set();
  let cur = A.origin, clock = { "Mañana": 9 * 60, Tarde: 16 * 60, Noche: 19 * 60 + 30 }[A.franja] ?? 10 * 60; // inicio según la franja
  for (let k = 0; k < A.stops; k++) {
    let best = null, bestScore = -Infinity;
    for (const c of cands) {
      if (usedVenue.has(c.r.venue)) continue;
      const d = km(cur, c.pos);
      if (d > maxHop * (k === 0 ? 1.6 : 1)) continue;
      const tm = minutesOf(c.r.time);
      if (tm != null && tm < clock) continue; // ya habría empezado
      const score = c.s - d * (A.mode === "transit" ? 0.25 : 0.9);
      if (score > bestScore) { bestScore = score; best = { ...c, d }; }
    }
    if (!best) break;
    stops.push(best);
    usedVenue.add(best.r.venue);
    const tm = minutesOf(best.r.time);
    clock = Math.max(clock, tm ?? clock) + 90; // ~1 h 30 por parada
    cur = best.pos;
  }
  return { stops, candidates: cands.length };
}

// -------------------------------------------------------------------------
// Ruta en 3D
// -------------------------------------------------------------------------
let routeLayer = null, routeFlow = null, routeMap = null;

/** Quita la ruta (arcos, etiquetas y flujo) de la escena. */
function clearRoute() {
  if (routeLayer) { routeMap?.remove(routeLayer); routeLayer.destroy(); routeLayer = null; } // fuera también de la lista de capas
  routeFlow?.remove();
  routeFlow = null;
}

/** Etiquetas SVG de la ruta (salida y paradas numeradas), con la estética del visor. */
const svgUrl = (svg) => `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;
function stopIcon(n) {
  return svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3CF2C4"/><stop offset="1" stop-color="#6E9BFF"/></linearGradient></defs>
    <path d="M14 4 H60 V48 L50 58 H4 V14 Z" fill="#0B1220" stroke="url(#g)" stroke-width="4"/>
    <path d="M14 10 H54 V45 L47 52 H10 V17 Z" fill="url(#g)"/>
    <text x="32" y="${n > 9 ? 41 : 43}" text-anchor="middle" font-family="Inter, Segoe UI, Arial, sans-serif" font-weight="800" font-size="${n > 9 ? 24 : 30}" fill="#03140F">${n}</text>
  </svg>`);
}
const START_ICON = svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
  <circle cx="32" cy="32" r="27" fill="#0B1220" stroke="#FFFFFF" stroke-width="4"/>
  <circle cx="32" cy="32" r="18" fill="none" stroke="#3CF2C4" stroke-width="2" stroke-dasharray="4 4"/>
  <path d="M27 21 L44 32 L27 43 Z" fill="#3CF2C4"/>
</svg>`);

async function drawRoute(ctx, origin, stops, legs) {
  const [GraphicsLayer, Graphic, Multipoint] = await $arcgis.import(["@arcgis/core/layers/GraphicsLayer.js", "@arcgis/core/Graphic.js", "@arcgis/core/geometry/Multipoint.js"]);
  clearRoute();
  routeMap = ctx.map;
  routeLayer = new GraphicsLayer({ title: "Tu ruta", elevationInfo: { mode: "absolute-height" }, listMode: "show" });
  ctx.map.add(routeLayer);

  // Cotas del terreno en salida y paradas
  const pts = [[origin.lon, origin.lat], ...stops.map((s) => [s.pos.lon, s.pos.lat])];
  let zs = pts.map(() => 650);
  try {
    const res = await ctx.map.ground.queryElevation(new Multipoint({ points: pts, spatialReference: { wkid: 4326 } }));
    zs = res.geometry.points.map((p) => p[2]);
  } catch { /* cota por defecto */ }

  // Cada tramo es un arco elevado (se lee por encima de los edificios)
  const path = [];
  const N = 48;
  const toM = (a, b) => km({ lon: a[0], lat: a[1] }, { lon: b[0], lat: b[1] }) * 1000;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const len = toM(a, b);
    const h = Math.max(16, Math.min(80, len * 0.09)); // arco bajo: se eleva lo justo sobre los edificios
    const seg = [];
    for (let k = 0; k <= N; k++) {
      const t = k / N;
      const z = zs[i] + (zs[i + 1] - zs[i]) * t + 6 + h * 4 * t * (1 - t);
      seg.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, z]);
    }
    // Arco: núcleo + halo, con flecha del SDK al final (sentido de la marcha)
    routeLayer.add(new Graphic({
      geometry: { type: "polyline", paths: [seg], hasZ: true, spatialReference: { wkid: 4326 } },
      symbol: {
        type: "line-3d",
        symbolLayers: [
          { type: "line", size: 9, material: { color: [60, 242, 196, 0.12] }, cap: "round", join: "round" },
          { type: "line", size: 2.5, material: { color: [60, 242, 196, 0.85] }, cap: "round", join: "round",
            marker: { type: "style", style: "arrow", placement: "end", color: [255, 255, 255, 1] } },
        ],
      },
    }));
    // Sombra del tramo sobre el suelo (discontinua)
    routeLayer.add(new Graphic({
      geometry: { type: "polyline", paths: [[[a[0], a[1], zs[i] + 1], [b[0], b[1], zs[i + 1] + 1]]], hasZ: true, spatialReference: { wkid: 4326 } },
      symbol: { type: "line-3d", symbolLayers: [{ type: "line", size: 1.5, material: { color: [255, 255, 255, 0.35] }, pattern: { type: "style", style: "dash" } }] },
    }));
    // Distancia y tiempo en la cima del arco
    if (legs?.[i] && len >= 150) { // en tramos muy cortos la etiqueta se solaparía con las paradas
      const m = seg[N / 2];
      routeLayer.add(new Graphic({
        geometry: { type: "point", longitude: m[0], latitude: m[1], z: m[2] + 14, spatialReference: { wkid: 4326 } },
        symbol: { type: "point-3d", symbolLayers: [{ type: "text", text: legs[i], size: 10, material: { color: [235, 255, 250, 1] }, halo: { color: [5, 8, 14, 0.85], size: 1.4 }, font: { family: "Inter", weight: "bold" } }] },
      }));
    }
    path.push(...(i ? seg.slice(1) : seg));
  }

  // Salida y paradas: etiquetas SVG sobre el suelo con línea de llamada
  const marker = (p, z, href, size) => new Graphic({
    geometry: { type: "point", longitude: p[0], latitude: p[1], z, spatialReference: { wkid: 4326 } },
    symbol: {
      type: "point-3d",
      symbolLayers: [{ type: "icon", resource: { href }, size, anchor: "center" }],
      verticalOffset: { screenLength: 46, maxWorldLength: 260, minWorldLength: 26 },
      callout: { type: "line", size: 1.5, color: [255, 255, 255, 0.85], border: { color: [5, 8, 14, 0.5] } },
    },
  });
  routeLayer.add(marker(pts[0], zs[0], START_ICON, 30));
  stops.forEach((s, k) => routeLayer.add(marker(pts[k + 1], zs[k + 1], stopIcon(k + 1), 34)));

  // Flujo de luz en el sentido de la ruta (GPU)
  try { routeFlow = await createFlow(ctx.view, path, { width: 4, spacing: 160 }); } catch (err) { console.warn("[ruta] flujo", err); }

  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const Extent = await $arcgis.import("@arcgis/core/geometry/Extent.js");
  let xmin = Math.min(...xs), xmax = Math.max(...xs), ymin = Math.min(...ys), ymax = Math.max(...ys);
  const w = Math.max(xmax - xmin, 0.004), h = Math.max(ymax - ymin, 0.003);
  xmin -= w * 0.25; xmax += w * 0.25; ymin -= h * 0.35; ymax += h * 0.25;
  // Deja libre la zona que tapa el panel (izquierda) o la hoja inferior (móvil)
  const host = document.getElementById("sceneContainer");
  const panelW = parseFloat(getComputedStyle(host).getPropertyValue("--panel-w")) || 0;
  if (!ctx.isMobile?.() && panelW && host.clientWidth > panelW) { const f = panelW / host.clientWidth; xmin -= (xmax - xmin) * f / (1 - f); }
  else if (ctx.isMobile?.()) ymin -= (ymax - ymin) * 1.2;
  await ctx.view.goTo({ target: new Extent({ xmin, xmax, ymin, ymax, spatialReference: { wkid: 4326 } }), tilt: 50 }, { duration: 1500 }).catch(() => {});
}

async function tour(ctx, stops, btn) {
  btn.disabled = true;
  for (let k = 0; k < stops.length; k++) {
    const s = stops[k];
    await ctx.view.goTo({ target: [s.pos.lon, s.pos.lat], zoom: 17, tilt: 68, heading: (k * 70) % 360 }, { duration: 2200 }).catch(() => {});
    toast(`${k + 1}. ${s.r.title}`);
    await new Promise((r) => setTimeout(r, 1600));
  }
  btn.disabled = false;
}

/** Texto que se escribe solo (efecto máquina de escribir). */
function typeText(node, text, delay = 0) {
  node.textContent = "";
  let i = 0;
  setTimeout(() => {
    const t = setInterval(() => { node.textContent = text.slice(0, ++i); if (i >= text.length) clearInterval(t); }, 14);
  }, delay);
}

// -------------------------------------------------------------------------
// Panel
// -------------------------------------------------------------------------
export async function mount(root, ctx) {
  const data = await getAnalysisData(ctx);
  const Q = questions(data);
  const A = { when: null, who: null, likes: [], budget: null, stops: null, mode: "walk", origin: SOL, originLabel: SOL.label, zone: null };

  // ------------------------------------------------ Zona visible de la escena
  // Con el control activado, todo Descubre (planes rápidos, IA, preguntas y
  // ruta) se limita a la zona que se está viendo y sale desde su centro.
  // Por defecto: activado en escritorio y desactivado en móvil (la vista es pequeña);
  // cada dispositivo recuerda su propia elección
  const ZONE_KEY = ctx.isMobile?.() ? "amv:discZoneM" : "amv:discZone";
  let useZone = !ctx.isMobile?.();
  try { const v = localStorage.getItem(ZONE_KEY); if (v != null) useZone = v !== "0"; } catch { /* modo privado */ }
  let zone = null;
  const [Point, containsOperator] = await $arcgis.import(["@arcgis/core/geometry/Point.js", "@arcgis/core/geometry/operators/containsOperator.js"]);
  /** Centro de la vista y radio útil (km): según la altura de la cámara y lo que cabe en pantalla. */
  function computeZone() {
    const v = ctx.view;
    const c = v.center;
    if (!c) return null;
    const lon = c.longitude, lat = c.latitude;
    const alt = Math.max(150, (v.camera?.position?.z ?? 1500) - 650);
    let r = Math.min(8, Math.max(0.6, (alt * 1.3) / 1000));
    const e = v.extent;
    if (e) {
      const half = (e.width + e.height) / 4 * Math.cos((lat * Math.PI) / 180) / 1000; // Web Mercator → km
      if (half > 0) r = Math.min(r, Math.max(0.5, half));
    }
    // Barrio (o distrito) en el centro de la vista, para el texto
    const pt = new Point({ longitude: lon, latitude: lat });
    const inside = (p) => p.geometry?.extent?.contains?.(pt) && containsOperator.execute(p.geometry, pt);
    const place = (data.hoods ?? []).find(inside) ?? data.districts.find(inside);
    return { lon, lat, r, name: place?.name ?? "zona visible" };
  }
  /** Actualiza la zona (si el control está activo) y la aplica al plan. */
  function syncZone() {
    zone = useZone ? computeZone() : null;
    A.zone = zone ? { lon: zone.lon, lat: zone.lat, r: zone.r } : null;
  }
  const inZone = (r) => !zone || (r.geometry && km(zone, { lon: r.geometry.x, lat: r.geometry.y }) <= zone.r);
  const kmTxt = (k) => (k < 1 ? `${Math.round(k * 1000)} m` : `${k.toFixed(1).replace(".", ",")} km`);
  let step = 0, seed = 0;

  const wrap = el("div", "disc");
  root.append(wrap);

  // Plan rápido o fecha señalada en curso: fija algunas respuestas (las que dice su título)
  // y el resto se pregunta, para que el plan se ajuste a cada persona
  let preset = null; // { label, skip: Set<id de pregunta> }
  const skipped = (k) => !!preset?.skip.has(Q[k].id);
  const asked = () => Q.map((_, k) => k).filter((k) => !skipped(k));
  /** Avanza o retrocede a la siguiente pregunta que haya que hacer (antes de la primera: portada). */
  function stepBy(d) {
    let k = step + d;
    while (k >= 0 && k < Q.length && skipped(k)) k += d;
    if (k < 0) return renderHome();
    step = Math.min(Q.length - 1, k);
    renderStep();
  }

  /** Navegación entre preguntas: ‹ atrás (o portada) · n / total · › adelante si ya está respondida. */
  function header() {
    const list = asked();
    const q = Q[step];
    const answered = q.multi ? true : q.id === "from" ? false : fromQ && { when: A.when, who: A.who, budget: A.budget, time: A.stops }[q.id] != null;
    return stepNav({
      pos: list.indexOf(step) + 1, total: list.length, text: "preguntas",
      onPrev: () => stepBy(-1), prevLabel: list.indexOf(step) === 0 ? "Volver al inicio de Descubre" : "Pregunta anterior",
      onNext: answered && step < Q.length - 1 ? () => stepBy(1) : null, nextLabel: "Pregunta siguiente",
    });
  }

  // Cambia el contenido del panel. Si es la misma vista que se repinta (otra pregunta, otra versión
  // del plan), se conserva el scroll; al pasar a una vista distinta se empieza desde arriba.
  function swap(box) {
    const same = wrap.firstElementChild && wrap.firstElementChild.className.split(" ")[0] === box.className.split(" ")[0];
    if (same) keepScroll(wrap, () => wrap.replaceChildren(box));
    else wrap.replaceChildren(box);
  }
  function renderStep() {
    const q = Q[step];
    const box = el("div", "disc__q");
    const opts = el("div", `disc__opts${q.multi ? " is-multi" : ""}`);
    for (const o of q.options) {
      // Al volver atrás se ve marcada la respuesta que se dio
      const prevAns = { when: A.when, who: A.who, budget: A.budget, time: A.stops }[q.id];
      const selected = q.multi ? A.likes.includes(o.v) : fromQ && prevAns != null && prevAns === o.v;
      const b = el("button", `disc__opt${selected ? " is-sel" : ""}`, null, { type: "button", "data-v": String(o.v), "aria-pressed": String(!!selected) });
      if (o.color) b.append(themeIcon(o.v));
      else if (o.ic) b.append(icon(o.ic, "m"));
      const t = el("span", "disc__opttxt");
      t.append(el("strong", null, o.t));
      if (o.sub) t.append(el("small", null, o.sub));
      b.append(t);
      b.addEventListener("click", () => choose(q, o, b));
      opts.append(b);
    }
    if (q.id === "from" && zone) {
      // Primera opción: la zona que se está viendo
      const zb = el("button", "disc__opt disc__opt--zone", null, { type: "button" });
      const zt = el("span", "disc__opttxt");
      zt.append(el("strong", null, `Desde la zona visible · ${zone.name}`), el("small", null, `Planes en ${kmTxt(zone.r)} a la redonda · a pie`));
      zb.append(icon("map-pin", "m"), zt);
      zb.addEventListener("click", () => choose(q, { v: "zone-walk" }, zb));
      opts.prepend(zb);
    }
    box.append(header());
    if (preset) { const pl = el("p", "disc__preset"); pl.append(icon("star"), el("span", null, preset.label)); box.append(pl); }
    box.append(el("h3", "disc__title", q.q), opts);
    if (q.multi) {
      const next = el("button", "disc__next", null, { type: "button" });
      next.append(el("span", null, "Continuar"), icon("arrow-right"));
      next.addEventListener("click", () => stepBy(1));
      box.append(next);
    }
    if (q.id === "when") {
      const pick = el("input", "an-select disc__date", null, { type: "date", "aria-label": "Elegir día" });
      pick.hidden = true;
      pick.addEventListener("change", () => { if (pick.valueAsNumber) { A.when = startOfDay(pick.valueAsNumber + new Date().getTimezoneOffset() * 60000); stepBy(1); } });
      box.append(pick);
    }
    if (q.id === "from" && q.extra === "district") {
      const pickDistrict = (d) => {
        const c = d.geometry.extent.center;
        A.origin = { lon: c.x, lat: c.y };
        A.originLabel = d.name;
        A.mode = "walk";
        finish();
      };
      // Una opción más que, al pulsarla, despliega los distritos dentro del propio panel
      const row = el("button", "disc__opt disc__district", null, { type: "button", "aria-expanded": "false" });
      const rt = el("span", "disc__opttxt");
      rt.append(el("strong", null, "Desde un distrito, a pie"), el("small", null, "Elige un distrito"));
      row.append(icon("map-pin", "m"), rt, icon("chevron-down"));
      const dl = el("div", "disc__dlist", null, { role: "listbox", "aria-label": "Distritos" });
      dl.hidden = true;
      for (const d of [...data.districts].sort((a, b) => a.name.localeCompare(b.name, "es"))) {
        const b = el("button", "disc__dopt", d.name, { type: "button", role: "option" });
        b.addEventListener("click", () => pickDistrict(d));
        dl.append(b);
      }
      row.addEventListener("click", () => {
        const open = dl.hidden;
        dl.hidden = !open;
        row.classList.toggle("is-open", open);
        row.setAttribute("aria-expanded", String(open));
        if (open) dl.scrollIntoView({ block: "nearest", behavior: "smooth" });
      });
      box.append(row, dl);
    }
    swap(box);
  }

  // ------------------------------------------------ Con tus palabras (IA)
  function aiBox() {
    const EXAMPLES = [
      "Gratis con niños, sábado por la tarde",
      "Exposiciones en pareja esta tarde",
      "Hoy por la mañana, a pie por Centro",
      "Teatro con amigos este finde",
    ];
    const b = el("form", "disc-ai");
    const top = el("div", "disc-ai__top");
    // «¿Cómo funciona?»: explica la lógica y el uso de IA (el punto indica si la IA está activa)
    const badge = el("button", "disc-ai__badge disc-howto", null, { type: "button" });
    badge.append(el("i"), el("span", null, "¿Cómo funciona?"));
    badge.addEventListener("click", () => openDiscoverHelp(ctx));
    top.append(el("span", "disc-ai__spark", null, { "aria-hidden": "true" }), el("strong", null, "Pídelo con tus palabras"), badge);
    aiStatus(ctx).then((st) => {
      badge.title = st.ok ? `${st.label}: la IA interpreta tu petición y redacta el plan` : `Modo automático${st.reason ? ` · ${st.reason}` : ""}`;
      b.classList.toggle("is-ai", st.ok);
    });

    const field = el("div", "disc-ai__field");
    const ta = el("textarea", "disc-ai__input", null, { rows: "1", maxlength: "300", placeholder: EXAMPLES[0], "aria-label": "Describe tu plan" });
    const go = el("button", "disc-ai__go", null, { type: "submit", "aria-label": "Proponer plan", title: "Proponer plan (Intro)" });
    go.append(icon("arrow-right", "m"));
    field.append(ta, go);
    const status = el("div", "disc-ai__status", "Entendiendo tu plan…", { "aria-live": "polite" });
    b.append(top, field, status);

    // Crece con el texto (sin barra de desplazamiento)
    const grow = () => { ta.style.height = "auto"; ta.style.height = `${Math.min(120, ta.scrollHeight)}px`; field.classList.toggle("has-text", !!ta.value.trim()); };
    ta.addEventListener("input", grow);
    // Ejemplos que se alternan en el marcador de posición
    let ex = 0;
    const rot = setInterval(() => {
      if (!b.isConnected) return clearInterval(rot);
      if (ta.value) return;
      ex = (ex + 1) % EXAMPLES.length;
      ta.classList.add("is-swap");
      setTimeout(() => { ta.placeholder = EXAMPLES[ex]; ta.classList.remove("is-swap"); }, 220);
    }, 3800);
    ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); b.requestSubmit(); } });
    b.addEventListener("submit", async (e) => {
      e.preventDefault();
      const text = ta.value.trim();
      if (text.length < 3) { ta.focus(); field.classList.add("is-shake"); setTimeout(() => field.classList.remove("is-shake"), 450); return; }
      b.classList.add("is-thinking");
      go.disabled = true;
      ta.readOnly = true;
      const { intent, source, reason } = await interpret(ctx, text, data);
      if (reason && source === "local") toast(reason);
      applyIntent(intent, { request: text, source });
    });
    return b;
  }

  /** Rellena las respuestas a partir de una intención (IA, intérprete o plan rápido) y calcula el plan. */
  function applyIntent(intent, { request = null, source = "local" } = {}) {
    fromQ = false; preset = null;
    syncZone(); // la cámara pudo moverse desde que se abrió la portada
    Object.assign(A, {
      when: intent.when ?? startOfDay(Date.now()), who: intent.who ?? "solo",
      likes: intent.likes?.length ? intent.likes : ["any"], budget: intent.budget ?? Infinity,
      stops: intent.stops ?? 3, mode: intent.mode === "transit" ? "transit" : "walk",
      franja: intent.franja ?? null, place: intent.place ?? null, season: intent.season ?? null, request, source,
    });
    // Punto de partida: el barrio o distrito mencionado (si lo hay)
    const p = intent.place && [...(data.hoods ?? []), ...data.districts].find((x) => x.name === intent.place);
    if (p) { const c = p.geometry.extent.center; A.origin = { lon: c.x, lat: c.y }; A.originLabel = p.name; }
    else if (zone) { A.origin = { lon: zone.lon, lat: zone.lat }; A.originLabel = `Zona visible · ${zone.name}`; }
    else { A.origin = SOL; A.originLabel = SOL.label; }
    finish();
  }

  /**
   * Plan rápido o fecha señalada: en vez de calcular siempre el mismo plan de tres
   * paradas, deja fijado lo que dice su título y pregunta el resto (con quién, qué
   * apetece, presupuesto, cuánto tiempo —nº de paradas— y desde dónde se sale).
   */
  function startPreset(label, intent) {
    syncZone();
    Object.assign(A, {
      when: intent.when ?? startOfDay(Date.now()), who: intent.who ?? null, likes: intent.likes?.length ? [...intent.likes] : [],
      budget: intent.budget ?? null, stops: null, mode: "walk", franja: intent.franja ?? null, season: intent.season ?? null,
      place: null, request: null, source: "local",
    });
    const skip = new Set(["when"]);
    if (intent.who) skip.add("who");
    if (intent.likes?.length) skip.add("likes");
    if (intent.budget != null) skip.add("budget");
    preset = { label, skip };
    fromQ = true;
    step = -1;
    stepBy(1);
  }

  // ------------------------------------------------ Portada
  const today = startOfDay(Date.now());
  const sat = startOfDay(Date.now() + ((6 - new Date().getDay() + 7) % 7) * DAY);
  const onDay = (r, d) => r.start && r.start <= d + DAY - 1 && (r.end ?? r.start) >= d;
  const kids = (r) => r.theme === "peques" || r.audience.some((a) => /Niños|Familias/.test(a));
  const PRESETS = [
    { t: "Gratis con niños", sub: "este fin de semana", ic: "smile", color: "#0FB894", intent: { when: sat, who: "ninos", budget: 0 },
      n: () => data.rows.filter((r) => inZone(r) && r.free && kids(r) && (onDay(r, sat) || onDay(r, sat + DAY))).length },
    { t: "Tarde en pareja", sub: "hoy", ic: "heart", color: "#3F63E0", intent: { when: today, who: "pareja", franja: "Tarde", likes: ["escena", "musica", "expo", "cine"] },
      n: () => data.rows.filter((r) => inZone(r) && onDay(r, today) && r.franja === "Tarde").length },
    { t: "Exposiciones", sub: "hoy", ic: "image", color: "#1E9FB8", intent: { when: today, likes: ["expo"] },
      n: () => data.rows.filter((r) => inZone(r) && onDay(r, today) && r.theme === "expo").length },
    { t: "Música", sub: "esta semana", ic: "headset", color: "#5B7CF0", intent: { when: today, likes: ["musica"], stops: 2 },
      n: () => data.rows.filter((r) => inZone(r) && r.theme === "musica" && [0, 1, 2, 3, 4, 5, 6].some((k) => onDay(r, today + k * DAY))).length },
  ];

  let stopZoneWatch = null;
  function renderHome() {
    const home = el("div", "disc-home");
    // Hero: el pulso de hoy en Madrid
    const dayRows = data.rows.filter((r) => onDay(r, today));
    const free = dayRows.filter((r) => r.free).length;
    const hero = el("section", "disc-hero");
    const big = el("b", "disc-hero__num", "0");
    const facts = el("div", "disc-hero__facts");
    for (const [v, l] of [[dayRows.length ? `${Math.round((free / dayRows.length) * 100)} %` : "—", "gratis"],
      [nf.format(dayRows.filter((r) => startOfDay(r.start) === today).length), "empiezan hoy"],
      [nf.format(dayRows.filter((r) => startOfDay(r.end ?? r.start) === today).length), "terminan hoy"]]) {
      const f = el("span"); f.append(el("strong", null, v), el("small", null, l)); facts.append(f);
    }
    // Cifra del día + previsión meteorológica (se rellena al llegar los datos del tiempo)
    const lead = el("div", "disc-hero__lead");
    const count = el("div", "disc-hero__count");
    count.append(big, el("span", "disc-hero__lbl", "actividades en marcha hoy"));
    const wx = el("button", "disc-hero__wx is-loading", null, { type: "button", title: "Ver la previsión completa", "aria-label": "Previsión de hoy" });
    lead.append(count, wx);
    const tip = el("p", "disc-hero__tip");
    hero.append(el("span", "disc-hero__kicker", `Hoy en Madrid · ${fmtDay.format(today)}`), lead, facts, tip);
    wx.addEventListener("click", () => ctx.openPanel("weather"));
    import("./weather.js").then((m) => m.daySummary()).then((w) => {
      if (!w) { wx.remove(); tip.remove(); return; }
      wx.classList.remove("is-loading");
      const ic = el("span", "disc-hero__wxic"); ic.innerHTML = w.svg;
      const t = el("span", "disc-hero__wxtxt");
      t.append(el("strong", null, `${w.now ?? w.max}°`), el("small", null, `${w.max}° / ${w.min}°`), el("em", null, `${w.desc}${w.rain != null ? ` · ${w.rain} % lluvia` : ""}`));
      wx.append(ic, t);
      tip.classList.toggle("is-indoor", w.indoor);
      tip.replaceChildren(icon(w.indoor ? "home" : "walking"), el("span", null, w.tip));
    }).catch(() => { wx.remove(); tip.remove(); });
    // Contador animado
    const to = dayRows.length, t0 = performance.now();
    const tick = (t) => { const k = Math.min(1, (t - t0) / 900); big.textContent = nf.format(Math.round(to * (1 - Math.pow(1 - k, 3)))); if (k < 1) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);

    // Zona visible: control + resumen
    const zbar = el("div", "disc-zone");
    const zsw = el("button", "disc-zone__sw", null, { type: "button", role: "switch" });
    zsw.append(el("i"));
    const ztxt = el("div", "disc-zone__txt");
    zbar.append(icon("map-pin", "m"), ztxt, zsw);
    const empty = el("p", "disc-zone__empty");

    // Planes rápidos
    const quick = el("div", "disc-quick");
    const tiles = PRESETS.map((pr) => {
      const b = el("button", "disc-tile", null, { type: "button" });
      b.style.setProperty("--c", pr.color);
      const ic = el("span", "disc-tile__ic"); ic.append(icon(pr.ic, "m"));
      const em = el("em");
      b.append(ic, el("strong", null, pr.t), el("small", null, pr.sub), em);
      b.addEventListener("click", () => startPreset(`${pr.t} · ${pr.sub}`, pr.intent));
      quick.append(b);
      return { b, em, pr };
    });

    /** Recalcula zona, recuentos y avisos (al abrir, al cambiar el control y al mover la cámara). */
    const refreshZone = () => {
      syncZone();
      zsw.setAttribute("aria-checked", String(useZone));
      zbar.classList.toggle("is-on", useZone);
      const todayN = data.rows.filter((r) => inZone(r) && onDay(r, today)).length;
      ztxt.replaceChildren(
        el("strong", null, useZone ? `Planes en la zona visible · ${zone?.name ?? ""}` : "Planes en todo Madrid"),
        el("small", null, useZone ? `Radio ${kmTxt(zone?.r ?? 0)} alrededor del centro de la vista · ${nf.format(todayN)} actividades hoy` : "Activa para limitar los planes a lo que estás viendo"),
      );
      let total = 0;
      for (const t of tiles) {
        const n = t.pr.n();
        total += n;
        t.em.textContent = n ? `${nf.format(n)} actividad${n === 1 ? "" : "es"}` : (useZone ? "Sin planes en esta zona" : "Sin actividades");
        t.b.disabled = !n;
      }
      empty.hidden = !(useZone && !total);
      paintSeasons();
      empty.replaceChildren(icon("information"), el("span", null, "No hay planes rápidos en la zona que estás viendo. Aleja la cámara, muévete a otra zona o desactiva «zona visible»."));
    };
    zsw.addEventListener("click", () => {
      useZone = !useZone;
      try { localStorage.setItem(ZONE_KEY, useZone ? "1" : "0"); } catch { /* modo privado */ }
      refreshZone();
    });
    // Al detenerse la cámara, la zona se actualiza (sólo mientras la portada está a la vista)
    stopZoneWatch?.();
    $arcgis.import("@arcgis/core/core/reactiveUtils.js").then((reactiveUtils) => {
      let t = 0;
      const h = reactiveUtils.watch(() => ctx.view.stationary, (st) => {
        if (!zbar.isConnected) { h.remove(); return; }
        if (st && useZone) { clearTimeout(t); t = setTimeout(refreshZone, 250); }
      });
      stopZoneWatch = () => h.remove();
    });

    // Fechas señaladas (Navidad, Carnaval…): sólo las que tienen actividades
    const seasons = activeSeasons(data.rows);
    const seasonBox = el("div", "disc-quick disc-quick--season");
    const seasonTiles = seasons.map((x) => {
      const b = el("button", "disc-tile disc-tile--season", null, { type: "button" });
      b.style.setProperty("--c", x.color);
      const ic = el("span", "disc-tile__ic"); ic.append(icon(x.icon, "m"));
      const em = el("em");
      const span = `${new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short" }).format(x.start)} – ${new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short" }).format(x.end)}`;
      b.append(ic, el("strong", null, x.title), el("small", null, x.current ? `Ahora · hasta el ${new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "long" }).format(x.end)}` : span), em);
      b.addEventListener("click", () => startPreset(x.title, { when: Math.max(today, startOfDay(x.start)), season: x.id }));
      seasonBox.append(b);
      return { b, em, x };
    });
    const paintSeasons = () => {
      for (const t of seasonTiles) {
        const n = t.x.rows.filter(inZone).length;
        t.em.textContent = n ? `${nf.format(n)} actividad${n === 1 ? "" : "es"}` : (useZone ? "Sin planes en esta zona" : "Sin actividades");
        t.b.disabled = !n;
      }
    };

    // Paso a paso
    const guided = el("button", "disc-guided", null, { type: "button" });
    const gtxt = el("span");
    gtxt.append(el("strong", null, "Prefiero que me preguntes"), el("small", null, `${Q.length} preguntas rápidas · cuándo, con quién, qué te apetece…`));
    guided.append(icon("list-check", "m"), gtxt, icon("chevron-right"));
    guided.addEventListener("click", () => { refreshZone(); preset = null; A.season = null; A.franja = null; A.place = null; step = 0; fromQ = true; renderStep(); });

    refreshZone(); // recuentos de planes rápidos y fechas señaladas (tras crear sus tarjetas)
    home.append(hero, aiBox(), zbar, el("div", "section-title", "Planes rápidos"), empty, quick,
      ...(seasons.length ? [el("div", "section-title", "Fechas señaladas"), seasonBox] : []), guided);
    wrap.replaceChildren(home);
  }


  let fromQ = false; // el plan viene de las preguntas (permite volver a ellas sin empezar de cero)
  function choose(q, o, btn) {
    fromQ = true;
    if (q.multi) {
      if (o.v === "any") A.likes = ["any"];
      else { A.likes = A.likes.filter((x) => x !== "any"); A.likes = A.likes.includes(o.v) ? A.likes.filter((x) => x !== o.v) : [...A.likes, o.v]; }
      // Se marca en el sitio, sin volver a pintar la pregunta (sin saltos ni animación)
      for (const x of wrap.querySelectorAll(".disc__opt[data-v]")) { const on = A.likes.includes(x.dataset.v); x.classList.toggle("is-sel", on); x.setAttribute("aria-pressed", String(on)); }
      return;
    }
    if (q.id === "when") {
      if (o.v === "pick") { wrap.querySelector(".disc__date").hidden = false; wrap.querySelector(".disc__date").showPicker?.(); return; }
      A.when = o.v;
    }
    if (q.id === "who") A.who = o.v;
    if (q.id === "budget") A.budget = o.v;
    if (q.id === "time") A.stops = o.v;
    if (q.id === "from") {
      A.mode = o.v.endsWith("transit") ? "transit" : "walk";
      if (o.v.startsWith("zone") && zone) { A.origin = { lon: zone.lon, lat: zone.lat }; A.originLabel = `Zona visible · ${zone.name}`; return finish(); }
      if (o.v.startsWith("me")) {
        btn.classList.add("is-loading");
        import("./geoloc.js").then((m) => m.getPosition())
          .then((p) => { A.origin = { lon: p.coords.longitude, lat: p.coords.latitude }; A.originLabel = "Tu ubicación"; finish(); })
          .catch((e) => { toast(`${e.message}. Salimos desde Sol`); A.origin = SOL; A.originLabel = SOL.label; finish(); });
        return;
      }
      A.origin = SOL; A.originLabel = SOL.label;
      return finish();
    }
    btn.classList.add("is-sel");
    setTimeout(() => stepBy(1), 160);
  }

  async function finish() {
    const res = plan(data, A, seed);
    const box = el("div", "disc__res");
    const actions = el("div", "disc__actions");
    if (!res.stops.length) {
      box.append(el("h3", "disc__title", A.zone ? "No hay planes en la zona que estás viendo" : "No hemos encontrado un plan con esas respuestas"),
        el("p", "viz__note", A.zone
          ? `En ${kmTxt(A.zone.r)} alrededor del centro de la vista hay ${nf.format(res.candidates)} actividades que encajan ese día. Aleja la cámara o muévete a otra zona, o desactiva «zona visible» en la portada de Descubre.`
          : `Hay ${nf.format(res.candidates)} actividades ese día que encajan con el presupuesto. Prueba a ampliar gustos, presupuesto o a moverte en transporte.`));
    } else {
      let total = 0, cost = 0, prev = A.origin;
      const legTxt = [];
      const hero = el("div", "disc__hero");
      const heroTitle = el("h3", "disc__title", cap(fmtDay.format(A.when)));
      const heroIntro = el("p", "disc__intro");
      // Pie de la tarjeta: enlace a la explicación del criterio (se abre desde el principio)
      const why = el("button", "disc-why", null, { type: "button" });
      why.append(icon("lightbulb"), el("span", null, "¿Por qué estas paradas?"), el("small", null, "Cómo se eligen"), icon("chevron-right"));
      why.addEventListener("click", () => openDiscoverHelp(ctx));
      const kick = el("div", "disc__kick");
      kick.append(el("span", "disc__step", "Tu plan"));
      hero.append(kick, heroTitle, el("p", "disc__from", `Salida: ${A.originLabel} · ${A.mode === "walk" ? "a pie" : "en transporte"}`), heroIntro, why);
      if (A.request) {
        const q = el("p", "disc__ask");
        q.append(icon("speech-bubble"), el("span", null, `«${A.request}»`));
        hero.prepend(q);
      }
      const ol = el("ol", "disc__route");
      res.stops.forEach((s, k) => {
        const d = km(prev, s.pos);
        total += d;
        prev = s.pos;
        if (!s.r.free && s.r.priceNum) cost += s.r.priceNum;
        const mins = Math.round((d / (A.mode === "walk" ? 4.5 : 18)) * 60 * 1.25) + (A.mode === "walk" ? 0 : 8);
        legTxt.push(`${d < 1 ? `${Math.round(d * 1000)} m` : `${d.toFixed(1)} km`} · ${mins} min`);
        const leg = el("li", "disc__leg", `${A.mode === "walk" ? "A pie" : "En transporte"} · ${d < 1 ? `${Math.round(d * 1000)} m` : `${d.toFixed(1)} km`} · ~${mins} min`);
        const li = el("li", "disc__stop");
        li.style.setProperty("--theme", themeById(s.r.theme).color);
        li.style.setProperty("--d", `${k * 120}ms`);
        const num = el("span", "disc__num", String(k + 1));
        const body = el("div");
        body.append(el("strong", null, s.r.title), el("small", null, `${s.r.time ? `${s.r.time} · ` : ""}${s.r.venue}${s.r.barrio ? ` · ${s.r.barrio}` : ""}`));
        const why = el("div", "disc__why");
        for (const w of s.why.slice(0, 4)) why.append(el("span", null, w));
        body.append(why);
        li.dataset.k = String(k);
        li.append(num, body, el("b", null, s.r.free ? "Gratis" : (s.r.priceNum != null ? `${nf.format(s.r.priceNum)} €` : "Pago")));
        li.addEventListener("click", () => openActivityCard(ctx, s.r.oid, { fly: true }));
        ol.append(leg, li);
      });
      const kpis = el("div", "disc__kpis");
      for (const [v, l] of [[res.stops.length, "paradas"], [total < 1 ? `${Math.round(total * 1000)} m` : `${total.toFixed(1)} km`, "recorrido"], [cost ? `${nf.format(cost)} €` : "0 €", "gasto"], [nf.format(res.candidates), "opciones ese día"]]) {
        const k = el("div"); k.append(el("b", null, String(v)), el("small", null, l)); kpis.append(k);
      }
      const tourBtn = el("button", "disc-act disc-act--primary", null, { type: "button" });
      tourBtn.append(icon("play", "m"), el("span", null, "Recorrer en 3D"), el("small", null, `${res.stops.length} parada${res.stops.length === 1 ? "" : "s"}`));
      tourBtn.addEventListener("click", () => tour(ctx, res.stops, tourBtn));
      const other = el("button", "disc-act", null, { type: "button" });
      other.append(icon("refresh"), el("span", null, "Otra"));
      other.title = "Otra propuesta";
      other.addEventListener("click", () => { seed++; finish(); });
      actions.append(tourBtn, other);
      box.append(hero, kpis, ol);
      drawRoute(ctx, A.origin, res.stops, legTxt);
      // Con IA: título, introducción y una frase por parada (sólo con los datos del plan)
      if (A.request && A.source === "ai") {
        hero.classList.add("is-writing");
        narrate(ctx, A.request, fmtDay.format(A.when), res.stops).then((n) => {
          hero.classList.remove("is-writing");
          if (!n) return;
          const badge = el("span", "disc-ai__badge is-ai", "IA de ArcGIS");
          heroTitle.replaceChildren(document.createTextNode(n.title), badge);
          typeText(heroIntro, n.intro);
          n.stops.forEach((t, k) => {
            const li = ol.querySelector(`.disc__stop[data-k="${k}"] > div`);
            if (li && t) { const p = el("p", "disc__aitxt"); li.append(p); typeText(p, t, 300 + k * 250); }
          });
        });
      }
    }
    // Volver a las preguntas conservando las respuestas (sin repetir todo)
    if (fromQ) {
      const edit = el("button", "disc-act", null, { type: "button", title: "Cambiar respuestas" });
      edit.append(icon("pencil"), el("span", null, "Cambiar"));
      edit.addEventListener("click", () => { step = Q.length - 1; renderStep(); });
      actions.append(edit);
    }
    const again = el("button", "disc-act", null, { type: "button" });
    again.title = "Crear nuevo plan";
    again.append(icon("plus"), el("span", null, "Nuevo"));
    again.addEventListener("click", () => { clearRoute(); step = 0; fromQ = false; preset = null; A.season = null; A.likes = []; A.request = null; A.franja = null; A.place = null; renderHome(); });
    actions.append(again);
    if (res.stops.length) {
      const clear = el("button", "disc-act disc-act--ghost", null, { type: "button", title: "Quitar ruta del mapa" });
      clear.append(icon("trash"), el("span", null, "Quitar ruta"));
      clear.addEventListener("click", () => {
        clearRoute();
        clear.disabled = true;
        clear.querySelector("span").textContent = "Quitada";
        toast("Ruta quitada del mapa");
      });
      actions.append(clear);
    }
    box.append(actions);
    swap(box);
  }

  renderHome();
  return {
    onHide() { /* la ruta se mantiene en el mapa hasta cambiar respuestas */ },
  };
}
