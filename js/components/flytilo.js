/* =========================================================================
   flytilo.js — Tilo volador: el asistente señala sobre el mapa (sólo escritorio)
   -------------------------------------------------------------------------
   Tilo vuela hasta un punto de la escena, lo resalta y dice una frase corta:
     · Tras una búsqueda o un filtro: la zona con más resultados (y las demás).
     · Con «Mi ubicación» activa: el foco de actividades más cercano.
     · Al explorar de cerca: una peculiaridad de lo que se ve (algo que
       termina hoy, el sitio con más oferta, una zona casi toda gratuita).
   Reglas para no molestar:
     · Sugiere, no conduce: la cámara sólo se mueve si se pulsa «Acercar».
     · Sólo habla tras una acción del usuario y se retira solo a los pocos segundos.
     · Se cierra con un toque y se puede callar durante la visita.
     · Es una figura anclada al mapa (como el punto de ubicación): no añade
       nada al render 3D. La posición del usuario no sale del dispositivo.
   ========================================================================= */
import { el, icon, nf } from "./dom.js";
import { tiloSvg } from "./tilo.js";
import { getAnalysisData } from "./analysis.js";
import { focusResults } from "./focus.js";
import { highlightMarkers } from "./beacons.js";
import { fmtM } from "./favorites.js";
import { openNearby } from "./nearby.js";

const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const MUTE_KEY = "amv:flyMuted";
const DAY = 864e5;

const F = {
  ctx: null, Point: null, box: null, parts: null, pt: null, raf: 0, cur: null, hideT: 0, flyT: 0,
  muted: false, hl: false, sig: "", said: new Set(), lastPec: 0, moved: false, selected: false, venues: null,
  cfg: { stay: 16000, peculiarEvery: 75000, peculiarScale: 45000 },
};

const plural = (n, one, many) => `${nf.format(n)} ${n === 1 ? one : many}`;

/** ¿Puede hablar ahora? Sólo en escritorio, sin callar y sin otra ventana encima. */
function canSpeak() {
  const host = document.getElementById("sceneContainer");
  const free = host.clientWidth - (parseFloat(getComputedStyle(host).getPropertyValue("--panel-w")) || 0);
  if (free < 480) return false; // con el panel ampliado casi no queda mapa: no hay sitio para señalar
  return !!F.ctx?.view && !F.ctx.isMobile?.() && !F.muted && !F.selected && !document.querySelector(".guide, .fb, .nbw, #sceneLoader:not(.is-hidden)");
}

// -------------------------------------------------------------------------
// Figura sobre el mapa
// -------------------------------------------------------------------------
function ensure() {
  if (F.box) return F.box;
  const box = el("div", "ftilo", null, { hidden: "" });
  const ring = el("i", "ftilo__ring", null, { "aria-hidden": "true" });
  const beam = el("i", "ftilo__beam", null, { "aria-hidden": "true" });
  const bot = el("button", "ftilo__bot", null, { type: "button", "aria-label": "Tilo: acercar a esta zona", title: "Acercar a esta zona" });
  bot.innerHTML = `<span class="tilo" style="--s:56px">${tiloSvg()}</span>`;
  const say = el("div", "ftilo__say", null, { role: "status", "aria-live": "polite" });
  const kicker = el("small", "ftilo__kicker");
  const text = el("p", "ftilo__text");
  const acts = el("div", "ftilo__acts");
  const x = el("button", "ftilo__x", null, { type: "button", "aria-label": "Cerrar", title: "Cerrar" });
  x.append(icon("x", "s"));
  x.addEventListener("click", () => hide());
  say.append(kicker, text, acts, x);
  bot.addEventListener("click", () => F.cur?.actions?.[0]?.fn());
  // Mientras se lee, no se retira
  box.addEventListener("pointerenter", () => clearTimeout(F.hideT));
  box.addEventListener("pointerleave", () => { if (F.cur) F.hideT = setTimeout(() => hide(), 6000); });
  box.append(ring, beam, bot, say);
  document.getElementById("sceneContainer").append(box);
  F.box = box;
  F.parts = { kicker, text, acts };
  return box;
}

/** Zona de la escena que no tapa el panel lateral ni los bordes. */
function frame() {
  const host = document.getElementById("sceneContainer");
  const panelW = parseFloat(getComputedStyle(host).getPropertyValue("--panel-w")) || 0;
  return { x0: panelW + 60, x1: host.clientWidth - 76, y0: 240, y1: host.clientHeight - 96, w: host.clientWidth, h: host.clientHeight };
}

/** Coloca la figura sobre su punto (o en el borde más cercano si queda fuera de la vista). */
function place() {
  F.raf = 0;
  const view = F.ctx?.view;
  if (!view || !F.pt || !F.box || F.box.hidden) return;
  const p = view.toScreen(F.pt);
  if (!p || !Number.isFinite(p.x)) return;
  const fr = frame();
  let x = Math.max(fr.x0, Math.min(fr.x1, p.x));
  const y = Math.max(fr.y0, Math.min(fr.y1, p.y));
  // El bocadillo va a la derecha; si no cabe, a la izquierda; y si tampoco, Tilo se aparta lo justo
  let left = false;
  if (x > fr.w - 420) { if (x - 350 >= fr.x0 - 50) left = true; else x = Math.max(fr.x0, fr.w - 420); }
  const edge = Math.abs(x - p.x) > 2 || Math.abs(y - p.y) > 2;
  // Fuera de la vista no dice «aquí»: el texto cambia con la situación
  if (F.cur && F.cur.away !== edge) { F.cur.away = edge; F.parts.text.textContent = typeof F.cur.text === "function" ? F.cur.text(edge) : F.cur.text; }
  F.box.classList.toggle("is-edge", edge);
  F.box.classList.toggle("is-left", left);
  F.box.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
}
const schedule = () => { if (!F.raf) F.raf = requestAnimationFrame(place); };

/**
 * Tilo vuela a un punto y lo comenta.
 * @param {{kind:string, kicker:string, text:string, lon:number, lat:number, oids?:number[], actions:{label:string, fn:Function}[]}} m
 */
function show(m) {
  const view = F.ctx.view;
  const box = ensure();
  const pt = new F.Point({ longitude: m.lon, latitude: m.lat });
  let z = 650;
  try { z = view.groundView?.elevationSampler?.queryElevation(pt)?.z ?? z; } catch { /* altura media */ }
  pt.z = z + 2;
  F.pt = pt;
  F.cur = m;

  F.parts.kicker.textContent = m.kicker;
  m.away = false;
  F.parts.text.textContent = typeof m.text === "function" ? m.text(false) : m.text;
  F.parts.acts.replaceChildren();
  m.actions.forEach((a, i) => {
    const b = el("button", `ftilo__btn${i === 0 ? " is-primary" : ""}`, a.label, { type: "button" });
    b.addEventListener("click", a.fn);
    F.parts.acts.append(b);
  });
  const mute = el("button", "ftilo__mute", "Callar por ahora", { type: "button", title: "Tilo no comentará más en el mapa durante esta visita" });
  mute.addEventListener("click", () => {
    F.muted = true;
    try { sessionStorage.setItem(MUTE_KEY, "1"); } catch { /* modo privado */ }
    hide();
    F.ctx.toast?.("Tilo no comentará más en el mapa durante esta visita");
  });
  F.parts.acts.append(mute);

  highlightMarkers(m.oids?.length ? m.oids : null);
  F.hl = !!m.oids?.length;

  // Vuelo: la primera vez entra desde el borde derecho; después, desde donde estaba
  clearTimeout(F.flyT);
  if (box.hidden) {
    const fr = frame();
    box.hidden = false;
    box.classList.remove("is-flying", "is-in");
    box.style.transform = `translate3d(${fr.w + 90}px, ${Math.round(fr.h * 0.28)}px, 0)`;
    void box.offsetWidth;
  }
  box.classList.add("is-in");
  if (!reduceMotion) box.classList.add("is-flying");
  place();
  F.flyT = setTimeout(() => box.classList.remove("is-flying"), reduceMotion ? 0 : 980);

  clearTimeout(F.hideT);
  F.hideT = setTimeout(() => hide(), F.cfg.stay);
}

function hide() {
  clearTimeout(F.hideT); clearTimeout(F.flyT);
  if (F.hl) { highlightMarkers(null); F.hl = false; }
  F.cur = null;
  const box = F.box;
  if (!box || box.hidden) return;
  box.classList.remove("is-in", "is-flying");
  setTimeout(() => { if (!F.cur) box.hidden = true; }, 320);
}

/** Espera a que la cámara termine de moverse (un encuadre en marcha, por ejemplo). */
async function settled(extra = 350) {
  const view = F.ctx.view;
  if (!view.stationary) {
    const reactiveUtils = await $arcgis.import("@arcgis/core/core/reactiveUtils.js");
    await Promise.race([reactiveUtils.whenOnce(() => view.stationary), new Promise((r) => setTimeout(r, 4000))]);
  }
  await new Promise((r) => setTimeout(r, extra));
}

const zoomTo = (rows) => () => { focusResults(F.ctx, rows, { delay: 0 }); clearTimeout(F.hideT); F.hideT = setTimeout(() => hide(), F.cfg.stay); };

/** El lugar (mismas coordenadas) con más actividades de una lista: ahí se posa Tilo. */
function busiest(rows) {
  const m = new Map();
  for (const r of rows) {
    const k = `${r.geometry.x.toFixed(5)},${r.geometry.y.toFixed(5)}`;
    (m.get(k) ?? m.set(k, []).get(k)).push(r);
  }
  return [...m.values()].sort((a, b) => b.length - a.length)[0];
}

// -------------------------------------------------------------------------
// 1 · Resultados de una búsqueda o de un filtro
// -------------------------------------------------------------------------
function zonesOf(rows) {
  const by = (key) => {
    const m = new Map();
    for (const r of rows) { const k = key(r); if (k) (m.get(k) ?? m.set(k, []).get(k)).push(r); }
    return [...m].map(([name, list]) => ({ name, list })).sort((a, b) => b.list.length - a.list.length);
  };
  // De lo general a lo concreto: distritos; si todo cae en uno, barrios; si no, lugares
  let z = by((r) => r.district);
  if (z.length < 2) { const b = by((r) => r.barrio); z = b.length >= 2 ? b : by((r) => r.venue); }
  return z.slice(0, 5);
}

async function onResults(d) {
  if (!canSpeak()) return;
  const data = await getAnalysisData(F.ctx);
  const rows = d.oids.map((o) => data.byOid.get(o)).filter((r) => r?.geometry);
  const located = data.rows.filter((r) => r.geometry).length;
  if (rows.length < 1 || rows.length >= located * 0.98) return; // sin filtro real no hay nada que señalar
  const sig = `${d.source}|${rows.length}|${rows[0].oid}|${rows[rows.length - 1].oid}`;
  if (sig === F.sig) return;
  F.sig = sig;
  await settled(); // el filtro suele encuadrar los resultados: Tilo llega cuando la cámara se detiene
  if (!canSpeak() || F.sig !== sig) return;
  const zones = zonesOf(rows), total = rows.length;
  const talk = (i) => {
    const z = zones[i], k = z.list.length, spot = busiest(z.list);
    const text = (away) => {
      const where = (name) => (away ? `en ${name}, fuera de lo que ves` : `aquí, en ${name}`);
      return total === 1 ? `«${rows[0].title}» está ${where(rows[0].venue)}.`
        : zones.length === 1 ? `Las ${nf.format(k)} están ${where(z.name)}.`
        : i === 0 ? `${nf.format(k)} de las ${nf.format(total)} ${k === 1 ? "está" : "están"} ${where(z.name)}.`
        : `Y ${k === 1 ? "otra" : `otras ${nf.format(k)}`} ${where(z.name)}.`;
    };
    const actions = [{ label: "Acercar", fn: zoomTo(z.list) }];
    if (zones.length > 1) actions.push({ label: `Otra zona · ${((i + 1) % zones.length) + 1}/${zones.length}`, fn: () => talk((i + 1) % zones.length) });
    show({ kind: "results", kicker: "Tilo · resultados", text, lon: spot[0].geometry.x, lat: spot[0].geometry.y, oids: z.list.map((r) => r.oid), actions });
  };
  talk(0);
}

// -------------------------------------------------------------------------
// 2 · Lo más cercano, con «Mi ubicación» activa
// -------------------------------------------------------------------------
function onNearby(e) {
  if (!canSpeak()) return; // en móvil (o callado) lo cuenta el aviso habitual
  e.preventDefault();
  const { near, all, radius } = e.detail;
  const closest = all[0];
  if (!closest) return;
  if (!near.length) {
    return show({
      kind: "nearby", kicker: "Tilo · cerca de ti", lon: closest.r.geometry.x, lat: closest.r.geometry.y, oids: [closest.r.oid],
      text: `No hay nada justo donde estás. Lo más cercano queda a ${fmtM(closest.d)}, en ${closest.r.venue}.`,
      actions: [{ label: "Acercar", fn: zoomTo([closest.r]) }],
    });
  }
  const spot = busiest(near.map((x) => x.r));
  const dist = Math.min(...near.filter((x) => spot.includes(x.r)).map((x) => x.d));
  show({
    kind: "nearby", kicker: "Tilo · cerca de ti", lon: spot[0].geometry.x, lat: spot[0].geometry.y, oids: spot.map((r) => r.oid),
    text: `A ${fmtM(dist)} tienes ${plural(spot.length, "actividad", "actividades")}, en ${spot[0].venue}. En total hay ${nf.format(near.length)} a menos de ${fmtM(radius)}.`,
    actions: [{ label: "Ver cuáles", fn: () => { hide(); openNearby(); } }, { label: "Acercar", fn: zoomTo(spot) }],
  });
}

// -------------------------------------------------------------------------
// 3 · Peculiaridades de lo que se está viendo (de cerca y tras mover el mapa)
// -------------------------------------------------------------------------
async function venues() {
  if (F.venues) return F.venues;
  const data = await getAnalysisData(F.ctx);
  const m = new Map();
  for (const r of data.rows) {
    if (!r.geometry || r.estado === "Finalizada") continue;
    const k = `${r.geometry.x.toFixed(5)},${r.geometry.y.toFixed(5)}`;
    let v = m.get(k);
    if (!v) { v = { key: k, name: r.venue, rows: [], pt: new F.Point({ longitude: r.geometry.x, latitude: r.geometry.y, z: 660 }) }; m.set(k, v); }
    v.rows.push(r);
  }
  F.venues = [...m.values()];
  return F.venues;
}

async function peculiar() {
  const view = F.ctx.view;
  if (!canSpeak() || F.cur || !view.stationary) return;
  if (Date.now() - F.lastPec < F.cfg.peculiarEvery || !(view.scale > 0 && view.scale <= F.cfg.peculiarScale)) return;
  const fr = frame();
  const seen = (await venues()).filter((v) => {
    const p = view.toScreen(v.pt);
    return p && p.x > fr.x0 - 40 && p.x < fr.x1 + 40 && p.y > 70 && p.y < fr.h - 60;
  });
  if (seen.length < 3 || !canSpeak() || F.cur) return;
  const today = new Date().toDateString();
  const fresh = (key) => !F.said.has(key);
  let m = null;

  // a) Algo termina hoy
  const ending = seen.map((v) => ({ v, rows: v.rows.filter((r) => r.end && new Date(r.end).toDateString() === today) })).filter((x) => x.rows.length && fresh(`end:${x.v.key}`)).sort((a, b) => b.rows.length - a.rows.length)[0];
  if (ending) {
    m = { key: `end:${ending.v.key}`, v: ending.v, rows: ending.rows,
      text: ending.rows.length === 1 ? `Hoy es el último día de «${ending.rows[0].title}», aquí en ${ending.v.name}.` : `Aquí terminan hoy ${nf.format(ending.rows.length)} actividades, en ${ending.v.name}.` };
  }
  // b) El lugar con más oferta de lo que se ve
  if (!m) {
    const top = [...seen].sort((a, b) => b.rows.length - a.rows.length)[0];
    if (top.rows.length >= 6 && fresh(`top:${top.key}`)) {
      m = { key: `top:${top.key}`, v: top, rows: top.rows, text: `El sitio con más oferta de lo que ves: ${top.name}, con ${nf.format(top.rows.length)} actividades.` };
    }
  }
  // c) Zona casi toda gratuita
  if (!m) {
    const all = seen.flatMap((v) => v.rows), free = all.filter((r) => r.free);
    const zone = all[0]?.barrio ?? all[0]?.district ?? "";
    if (all.length >= 12 && free.length / all.length >= 0.8 && fresh(`free:${zone}`)) {
      const v = [...seen].sort((a, b) => b.rows.filter((r) => r.free).length - a.rows.filter((r) => r.free).length)[0];
      m = { key: `free:${zone}`, v, rows: free, text: `Por aquí casi todo es gratis: ${nf.format(free.length)} de las ${nf.format(all.length)} actividades que ves.` };
    }
  }
  if (!m) return;
  F.said.add(m.key);
  F.lastPec = Date.now();
  const g = m.v.rows[0].geometry;
  show({ kind: "peculiar", kicker: "Tilo · por aquí", text: m.text, lon: g.x, lat: g.y, oids: m.rows.map((r) => r.oid), actions: [{ label: "Acercar", fn: zoomTo(m.v.rows) }] });
}

// -------------------------------------------------------------------------
export async function initFlyTilo(ctx) {
  // Configurable por escena: conf.json › scene.flyingTilo (enabled: false lo desactiva)
  const cfg = ctx.conf.scene?.flyingTilo ?? ctx.conf.ui?.flyTilo ?? {};
  if (cfg.enabled === false) return;
  F.ctx = ctx;
  Object.assign(F.cfg, { stay: cfg.stay ?? F.cfg.stay, peculiarEvery: cfg.peculiarEvery ?? F.cfg.peculiarEvery, peculiarScale: cfg.peculiarScale ?? F.cfg.peculiarScale });
  try { F.muted = sessionStorage.getItem(MUTE_KEY) === "1"; } catch { /* modo privado */ }
  const [Point, reactiveUtils] = await $arcgis.import(["@arcgis/core/geometry/Point.js", "@arcgis/core/core/reactiveUtils.js"]);
  F.Point = Point;
  const view = ctx.view;

  // Sigue a su punto al mover la cámara
  reactiveUtils.watch(() => view.camera, schedule);
  window.addEventListener("resize", schedule);

  // 1 · Resultados (Buscar, Agenda y filtros comunes pasan por el filtro del mapa)
  let resT = 0;
  window.addEventListener("amv:results", (e) => {
    clearTimeout(resT);
    const d = e.detail;
    if (!d?.oids) { F.sig = ""; if (F.cur?.kind === "results") hide(); return; }
    resT = setTimeout(() => onResults(d).catch((err) => console.warn("[flytilo] resultados", err)), 1500);
  });

  // 2 · Cerca de ti
  window.addEventListener("amv:nearby", onNearby);
  window.addEventListener("amv:position-off", () => { if (F.cur?.kind === "nearby") hide(); });

  // 3 · Peculiaridades: sólo después de que el usuario mueva el mapa
  let pecT = 0;
  reactiveUtils.watch(() => view.interacting, (on) => { if (on) F.moved = true; });
  reactiveUtils.watch(() => view.stationary, (still) => {
    clearTimeout(pecT);
    if (!still || !F.moved) return;
    F.moved = false;
    pecT = setTimeout(() => peculiar().catch((err) => console.warn("[flytilo] zona", err)), 1400);
  });

  // Se aparta cuando se abre una ficha u otra ventana, y al pasar a móvil
  window.addEventListener("amv:selected", (e) => { F.selected = e.detail?.oid != null; if (F.selected) hide(); });
  window.addEventListener("amv:overlay", (e) => { if (e.detail === "feedback" || e.detail === "sources") hide(); });
  window.matchMedia("(max-width: 760px)").addEventListener("change", (e) => { if (e.matches) hide(); });
}
