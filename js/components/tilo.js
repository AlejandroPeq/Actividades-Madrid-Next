/* =========================================================================
   tilo.js — Tilo, el asistente del visor
   -------------------------------------------------------------------------
   Tilo es un robot pequeño y amable: presenta la guía, avisa de lo que hay
   cerca cuando «Mi ubicación» está activa, acompaña la ventana de opinión y,
   pasado un rato, recuerda con educación que se puede opinar.
   Sus avisos son compactos: se ven bien pero no tapan la aplicación.
   ========================================================================= */
import { el, icon } from "./dom.js";

export const TILO_NAME = "Tilo";
let uid = 0;

/** Dibujo de Tilo (SVG). Cada copia lleva su propio degradado (id único). */
export function tiloSvg() {
  const g = `tilo-g${++uid}`;
  return `<svg viewBox="0 0 32 32" aria-hidden="true">
    <defs><linearGradient id="${g}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3CF2C4"/><stop offset="1" stop-color="#6E9BFF"/></linearGradient></defs>
    <path d="M16 3.500V7.500" fill="none" stroke="#6E9BFF" stroke-width="1.600"/>
    <circle cx="16" cy="3.200" r="1.900" fill="#3CF2C4" class="tilo__ant"/>
    <path d="M2.500 14h3v6h-3zM26.500 14h3v6h-3z" fill="#6E9BFF"/>
    <path d="M8 7h16l3.500 3.500V23L24 26.500H8L4.500 23V10.500z" fill="url(#${g})"/>
    <path d="M9.200 11.500h13.600l1.700 1.700v5.600l-1.700 1.700H9.200l-1.700-1.700v-5.600z" fill="#0a1420"/>
    <rect x="10.800" y="13.800" width="3.200" height="3.800" fill="#8dffe4" class="tilo__eye"/>
    <rect x="18" y="13.800" width="3.200" height="3.800" fill="#8dffe4" class="tilo__eye"/>
    <path d="M13.200 22.800q2.800 1.700 5.600 0" fill="none" stroke="#0a1420" stroke-width="1.400" stroke-linecap="round"/>
    <rect x="12" y="26.500" width="8" height="2.500" fill="#6E9BFF"/>
  </svg>`;
}
/** Compatibilidad: cadena SVG lista para incrustar. */
export const TILO_SVG = tiloSvg();

/** Avatar de Tilo. */
export function tiloAvatar(size = 40) {
  const a = document.createElement("span");
  a.className = "tilo";
  a.style.setProperty("--s", `${size}px`);
  a.setAttribute("aria-hidden", "true");
  a.innerHTML = tiloSvg();
  return a;
}

// -------------------------------------------------------------------------
// Aviso compacto de Tilo (una línea de texto y, como mucho, dos acciones)
// -------------------------------------------------------------------------
let note = null;
export function closeTiloNote() {
  if (!note) return;
  const n = note; note = null;
  clearTimeout(n.__t);
  n.classList.remove("is-in");
  setTimeout(() => n.remove(), 260);
}

/**
 * @param {{kicker?: string, text: string, actions?: {label: string, fn: Function, primary?: boolean}[], timeout?: number}} o
 */
export function tiloSay({ kicker = TILO_NAME, text, actions = [], timeout = 22000 }) {
  closeTiloNote();
  const n = el("aside", "tilo-note", null, { role: "status", "aria-live": "polite" });
  const txt = el("div", "tilo-note__txt");
  txt.append(el("small", null, kicker), el("p", null, text));
  const x = el("button", "tilo-note__x", null, { type: "button", "aria-label": "Cerrar aviso", title: "Cerrar" });
  x.append(icon("x"));
  x.addEventListener("click", closeTiloNote);
  n.append(tiloAvatar(38), txt, x);
  if (actions.length) {
    const row = el("div", "tilo-note__acts");
    for (const a of actions) {
      const b = el("button", `tilo-note__btn${a.primary ? " is-primary" : ""}`, a.label, { type: "button" });
      b.addEventListener("click", () => { closeTiloNote(); a.fn?.(); });
      row.append(b);
    }
    n.append(row);
  }
  (document.getElementById("sceneContainer") ?? document.body).append(n);
  note = n;
  requestAnimationFrame(() => n.classList.add("is-in"));
  if (timeout) n.__t = setTimeout(closeTiloNote, timeout);
  // Si el usuario está encima, no se va sola
  n.addEventListener("pointerenter", () => clearTimeout(n.__t));
  return n;
}

/**
 * Recordatorio educado para opinar: una sola vez por sesión, pasado un rato,
 * y nunca si ya se ha opinado en los últimos 30 días.
 */
export function initTiloReminders(ctx) {
  const cfg = ctx.conf.ui?.tilo ?? {};
  if (cfg.feedbackReminder === false || !(ctx.conf.feedback?.itemId || ctx.conf.feedback?.url)) return;
  const wait = (cfg.feedbackAfter ?? 240) * 1000;
  const ask = () => {
    let last = 0, asked = false;
    try { last = Number(localStorage.getItem("amv:fbLast") || 0); asked = sessionStorage.getItem("amv:fbAsked") === "1"; } catch { /* modo privado */ }
    if (asked || Date.now() - last < 30 * 864e5) return;
    // Mejor no interrumpir: guía u opinión abiertas, o pestaña en segundo plano → se reintenta más tarde
    if (document.hidden || document.querySelector(".guide__card, .fb, .nearby")) { setTimeout(ask, 60000); return; }
    try { sessionStorage.setItem("amv:fbAsked", "1"); } catch { /* modo privado */ }
    tiloSay({
      text: "Si tienes un momento, me encantaría saber qué te parece el visor. Son diez segundos y me ayuda mucho a mejorar. ¡Gracias!",
      actions: [
        { label: "Dar mi opinión", primary: true, fn: () => import("./feedback.js").then((m) => m.openFeedback(ctx)) },
        { label: "Ahora no", fn: () => {} },
      ],
      timeout: 30000,
    });
  };
  setTimeout(ask, wait);
  window.addEventListener("amv:overlay", (e) => { if (e.detail !== "tilo") closeTiloNote(); });
}
