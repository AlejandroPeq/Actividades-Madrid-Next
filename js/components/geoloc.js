/* =========================================================================
   geoloc.js — Ubicación del usuario
   -------------------------------------------------------------------------
   · La posición sólo se usa en el dispositivo: no se envía a ningún servicio.
   · getPosition(): una lectura, con reintento sin alta precisión (en
     interiores el GPS suele agotar el tiempo) y mensajes de error claros.
   · toggleTracking(): seguimiento continuo (watchPosition) con un símbolo
     animado sobre la escena —punto con pulso y halo de precisión— que se
     mueve según nos desplazamos.
   ========================================================================= */
import { el, toast } from "./dom.js";

const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

/** Detalle técnico breve para poder diagnosticar el fallo (protocolo y código del navegador). */
const diag = (err) => ` [${location.protocol.replace(":", "")}${err?.code ? ` · código ${err.code}` : ""}]`;

/** Mensaje comprensible para cada fallo de geolocalización. */
export function geoError(err) { return geoMessage(err) + diag(err); }
function geoMessage(err) {
  if (!navigator.geolocation) return "Este navegador no permite obtener la ubicación";
  if (!window.isSecureContext) return "El navegador sólo da la ubicación en páginas https://. Esta dirección es http://, así que no puede pedirla";
  switch (err?.code) {
    case 1: return IOS
      ? "Ubicación no permitida. Revisa Ajustes › Privacidad y seguridad › Localización: debe estar activada y «Sitios web de Safari» en «Al usar la app»"
      : "Permiso de ubicación denegado: actívalo en los ajustes del navegador";
    case 2: return "No se pudo determinar tu ubicación: activa el GPS o la ubicación del dispositivo";
    case 3: return "La ubicación tarda demasiado: inténtalo de nuevo al aire libre";
    default: return "No se pudo obtener tu ubicación";
  }
}

/** Última posición conocida mientras el seguimiento está activo (o null). */
export const lastPosition = () => (T.pos ? { longitude: T.pos.coords.longitude, latitude: T.pos.coords.latitude } : null);

const read = (opts) => new Promise((res, rej) => navigator.geolocation.getCurrentPosition(res, rej, opts));

/** Una lectura de posición: primero precisa; si agota el tiempo o no hay señal, aproximada. */
export async function getPosition() {
  if (!navigator.geolocation || !window.isSecureContext) throw new Error(geoError());
  try { return await read({ enableHighAccuracy: true, timeout: 8000, maximumAge: 15000 }); }
  catch (e) {
    if (e.code === 1) throw new Error(geoError(e));
    try { return await read({ enableHighAccuracy: false, timeout: 12000, maximumAge: 120000 }); }
    catch (e2) { throw new Error(geoError(e2)); }
  }
}

// -------------------------------------------------------------------------
// Seguimiento con símbolo animado
// -------------------------------------------------------------------------
const T = { watch: null, dot: null, pos: null, pt: null, handle: null, raf: 0, first: true, btn: null, ctx: null };

function ensureDot() {
  if (T.dot) return T.dot;
  const d = el("div", "me-dot", null, { "aria-hidden": "true" });
  d.append(el("i", "me-dot__acc"), el("i", "me-dot__pulse"), el("i", "me-dot__pulse me-dot__pulse--2"), el("b", "me-dot__core"));
  d.hidden = true;
  document.getElementById("sceneContainer").append(d);
  T.dot = d;
  return d;
}

/** Coloca el símbolo sobre la escena (se llama al moverse la cámara o la posición). */
function place() {
  T.raf = 0;
  const view = T.ctx?.view;
  if (!view || !T.pt || !T.dot) return;
  const p = view.toScreen(T.pt);
  const ok = p && Number.isFinite(p.x) && p.x > -60 && p.y > -60 && p.x < view.width + 60 && p.y < view.height + 60;
  T.dot.hidden = !ok;
  if (!ok) return;
  T.dot.style.transform = `translate3d(${p.x}px, ${p.y}px, 0)`;
  // Halo de precisión, en píxeles según la escala actual
  const mPerPx = view.resolution || (view.scale ? view.scale / 3780 : 1);
  const r = Math.max(0, Math.min(160, (T.pos?.coords.accuracy ?? 0) / mPerPx));
  T.dot.style.setProperty("--acc", `${Math.round(r * 2)}px`);
}
const schedule = () => { if (!T.raf) T.raf = requestAnimationFrame(place); };

async function onPosition(p) {
  const ctx = T.ctx, view = ctx.view;
  T.pos = p;
  // Aviso local (asistente «Cerca de ti», itinerario): la posición no sale del dispositivo
  window.dispatchEvent(new CustomEvent("amv:position", { detail: { longitude: p.coords.longitude, latitude: p.coords.latitude, accuracy: p.coords.accuracy } }));
  const Point = await $arcgis.import("@arcgis/core/geometry/Point.js");
  const pt = new Point({ longitude: p.coords.longitude, latitude: p.coords.latitude });
  let z = 650;
  try { z = view.groundView?.elevationSampler?.queryElevation(pt)?.z ?? z; } catch { /* altura media */ }
  pt.z = z + 1;
  T.pt = pt;
  ensureDot();
  T.btn?.classList.remove("is-busy");
  T.btn?.classList.add("is-on");
  if (T.first) { T.first = false; center(); }
  schedule();
}

/** Centra la escena en la posición (en móvil, en la franja visible encima de la hoja). */
async function center() {
  const ctx = T.ctx;
  if (!T.pos) return;
  const pt = { x: T.pos.coords.longitude, y: T.pos.coords.latitude };
  if (ctx.isMobile?.()) { const { focusPointMobile } = await import("./focus.js"); return focusPointMobile(ctx, pt, { span: 500, tilt: 0 }); }
  return ctx.view.goTo({ target: [pt.x, pt.y], zoom: 16, tilt: 45 }, { duration: 1300 }).catch(() => {});
}

function stop() {
  if (T.watch != null) navigator.geolocation.clearWatch(T.watch);
  T.watch = null;
  T.handle?.remove(); T.handle = null;
  if (T.dot) T.dot.hidden = true;
  T.pos = T.pt = null;
  T.btn?.classList.remove("is-on", "is-busy");
  window.dispatchEvent(new CustomEvent("amv:position-off"));
}

/**
 * Botón «Mi ubicación»: la primera pulsación activa el seguimiento y centra;
 * con el seguimiento activo, vuelve a centrar si la posición no está a la
 * vista y, si ya lo está, lo desactiva.
 */
export async function toggleTracking(ctx, btn) {
  T.ctx = ctx; T.btn = btn;
  if (T.watch != null) {
    const p = T.pt && ctx.view.toScreen(T.pt);
    const near = p && Math.hypot(p.x - ctx.view.width / 2, p.y - ctx.view.height * (ctx.isMobile?.() ? 0.3 : 0.5)) < 140;
    if (!T.pos || near) { stop(); toast("Seguimiento de ubicación desactivado"); }
    else center();
    return;
  }
  if (!navigator.geolocation || !window.isSecureContext) return toast(geoError());
  btn?.classList.add("is-busy");
  T.first = true;
  // La petición se lanza ya, sin esperas, dentro del gesto del usuario (Safari)
  $arcgis.import("@arcgis/core/core/reactiveUtils.js").then((reactiveUtils) => {
    if (T.watch != null) T.handle = reactiveUtils.watch(() => ctx.view.camera, schedule);
  });
  let retried = false;
  const start = (high) => {
    T.watch = navigator.geolocation.watchPosition(onPosition, (err) => {
      // Sin señal precisa (interiores): se reintenta una vez con posición aproximada
      if (err.code !== 1 && high && !retried && !T.pos) { retried = true; navigator.geolocation.clearWatch(T.watch); return start(false); }
      if (T.pos) return; // ya hay posición: un fallo puntual no interrumpe el seguimiento
      stop();
      console.warn("[geoloc]", err.code, err.message);
      toast(geoError(err));
    }, { enableHighAccuracy: high, timeout: high ? 10000 : 20000, maximumAge: 5000 });
  };
  start(true);
}
