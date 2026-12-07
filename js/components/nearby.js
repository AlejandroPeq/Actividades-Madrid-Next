/* =========================================================================
   nearby.js — Tilo «Cerca de ti»
   -------------------------------------------------------------------------
   Con «Mi ubicación» activa:
   · Tilo avisa con una franja discreta de las actividades que hay alrededor
     (y de nuevo cuando te has movido y hay novedades).
   · Un botón de Tilo aparece en los controles de la escena: al pulsarlo abre
     la ventana completa «Cerca de ti», ordenada por tiempo a pie. El botón
     sólo existe mientras la ubicación está activa.
   Todo se calcula en el dispositivo con los datos ya cargados: la posición
   no se envía a ningún servicio.
   ========================================================================= */
import { el, icon, nf } from "./dom.js";
import { getAnalysisData } from "./analysis.js";
import { favButton, meters, fmtM } from "./favorites.js";
import { themeIcon } from "./themeicons.js";
import { tiloAvatar } from "./tilo.js";

const N = { ctx: null, card: null, win: null, btn: null, pos: null, last: null, seen: new Set(), muted: false, radius: 600, step: 150 };
const ll = (g) => ({ lon: g.longitude ?? g.x, lat: g.latitude ?? g.y });
const priceTxt = (r) => (r.free ? "Gratis" : r.priceNum != null ? `${nf.format(r.priceNum)} €` : "De pago");
// Tramos por tiempo a pie (mismo criterio orientativo que el resto del visor: 1,3 × línea recta a 75 m/min)
const BANDS = [[5, "A menos de 5 min a pie"], [10, "De 5 a 10 min"], [15, "De 10 a 15 min"], [Infinity, "Algo más lejos"]];
const walkMin = (m) => (m * 1.3) / 75;

function closeCard() { if (!N.card) return; const c = N.card; N.card = null; clearTimeout(c.__t); c.classList.remove("is-in"); setTimeout(() => c.remove(), 260); }
function closeWin() { if (!N.win) return; const w = N.win; N.win = null; w.classList.remove("is-in"); setTimeout(() => w.remove(), 260); }

/** Actividades vigentes ordenadas por distancia a un punto. */
async function around(p) {
  const data = await getAnalysisData(N.ctx);
  const all = data.rows.filter((r) => r.geometry && r.estado !== "Finalizada").map((r) => ({ r, d: meters(p, ll(r.geometry)) })).sort((a, b) => a.d - b.d);
  return { all, near: all.filter((x) => x.d <= N.radius) };
}

async function onPosition(e) {
  if (!e.detail) return;
  const p = { lon: e.detail.longitude, lat: e.detail.latitude };
  N.pos = p;
  showButton(true);
  if (N.muted || N.win) return;
  if (N.last && meters(N.last, p) < N.step) return;
  const first = !N.last;
  N.last = p;
  const { all, near } = await around(p);
  // Sólo se avisa si hay algo nuevo respecto al último aviso (o la primera vez)
  const fresh = near.filter((x) => !N.seen.has(x.r.oid));
  if (!first && !fresh.length) return;
  for (const x of near) N.seen.add(x.r.oid);
  // En escritorio lo cuenta Tilo volando sobre el mapa (flytilo.js); si no lo recoge, el aviso habitual
  const ev = new CustomEvent("amv:nearby", { cancelable: true, detail: { near, all, first, radius: N.radius } });
  if (!window.dispatchEvent(ev)) { for (const x of near) N.seen.add(x.r.oid); return; }
  notice(near, all[0], first);
}

/** Franja discreta: resumen y acceso a la ventana completa. */
function notice(near, closest, first) {
  N.card?.remove();
  window.dispatchEvent(new CustomEvent("amv:overlay", { detail: "nearby" }));
  const c = el("aside", "nearby", null, { role: "status", "aria-live": "polite", "aria-label": "Actividades cerca de ti" });
  const head = el("div", "nearby__head");
  const av = el("span", "nearby__av"); av.append(tiloAvatar(50));
  const txt = el("div", "nearby__txt");
  txt.append(el("small", null, first ? "Tilo · cerca de ti" : "Tilo · novedades por aquí"));
  if (near.length) txt.append(el("strong", null, `${nf.format(near.length)} actividad${near.length === 1 ? "" : "es"} a menos de ${fmtM(N.radius)}`), el("span", null, `La más cercana, a ${fmtM(near[0].d)}`));
  else txt.append(el("strong", null, "No hay actividades justo aquí"), el("span", null, closest ? `La más cercana está a ${fmtM(closest.d)}` : "No hay actividades con ubicación"));
  const open = el("button", "nearby__open", null, { type: "button", "aria-label": "Ver las actividades cercanas", title: "Ver las actividades cercanas" });
  open.append(el("span", null, "Ver"), icon("chevron-right"));
  open.addEventListener("click", () => { closeCard(); openNearby(); });
  const x = el("button", "icon-btn", null, { type: "button", "aria-label": "Cerrar aviso", title: "Cerrar" });
  x.append(icon("x", "m"));
  x.addEventListener("click", closeCard);
  head.append(av, txt, open, x);
  c.append(head);
  document.getElementById("sceneContainer").append(c);
  N.card = c;
  requestAnimationFrame(() => c.classList.add("is-in"));
  // Discreto: si no se toca, se retira solo
  c.__t = setTimeout(() => { if (N.card === c) closeCard(); }, 20000);
  c.addEventListener("pointerenter", () => clearTimeout(c.__t));
}

/** Ventana completa «Cerca de ti», ordenada por tiempo a pie. */
export async function openNearby() {
  const ctx = N.ctx;
  if (N.win) return closeWin();
  if (!N.pos) return ctx.toast?.("Activa «Mi ubicación» para que Tilo te diga qué tienes cerca");
  closeCard();
  window.dispatchEvent(new CustomEvent("amv:overlay", { detail: "nearby" }));
  if (ctx.isMobile?.() && ctx.app.activePanel) ctx.openPanel(null); // en móvil no convive con las herramientas
  const { all, near } = await around(N.pos);
  // Si no hay nada en el radio, se enseñan las cinco más próximas
  const list = near.length ? near.slice(0, 60) : all.slice(0, 5);
  for (const v of near) N.seen.add(v.r.oid);
  N.last = N.pos;

  const w = el("section", "nbw", null, { role: "dialog", "aria-label": "Actividades cerca de ti" });
  const head = el("header", "nbw__head");
  const who = el("div", "nbw__who");
  who.append(el("small", null, "Tilo · cerca de ti"),
    el("strong", null, near.length ? `${nf.format(near.length)} actividad${near.length === 1 ? "" : "es"} a menos de ${fmtM(N.radius)}` : "No hay actividades justo aquí"),
    el("span", null, near.length ? `${nf.format(near.filter((v) => v.r.estado === "En curso").length)} en curso · ${nf.format(near.filter((v) => v.r.free).length)} gratis` : "Éstas son las más próximas a ti"));
  const x = el("button", "nbw__x", null, { type: "button", "aria-label": "Cerrar", title: "Cerrar" });
  x.append(icon("x", "m"));
  x.addEventListener("click", closeWin);
  head.append(tiloAvatar(54), who, x);

  const body = el("div", "nbw__body");
  const openOne = async (oid) => { closeWin(); const { openFromList } = await import("./detail.js"); openFromList(ctx, oid); };
  let from = 0;
  for (const [max, label] of BANDS) {
    const items = list.filter((v) => walkMin(v.d) >= from && walkMin(v.d) < max);
    from = max;
    if (!items.length) continue;
    const sec = el("section", "nbw__band");
    const h = el("h4", "nbw__bandh");
    h.append(el("span", null, label), el("b", null, nf.format(items.length)));
    const ul = el("ul", "nbw__list");
    for (const { r, d } of items) {
      const li = el("li", "nbw__item", null, { role: "button", tabindex: "0" });
      const t = el("div", "nbw__it");
      const meta = el("small");
      meta.append(el("b", null, fmtM(d)), ` · ${priceTxt(r)}${r.estado === "Próxima" ? " · Próxima" : ""}`);
      t.append(el("strong", null, r.title || "Actividad"), el("span", null, [r.venue, r.barrio].filter(Boolean).join(" · ")), meta);
      li.append(themeIcon(r.theme, 38), t, favButton(r.oid));
      li.addEventListener("click", () => openOne(r.oid));
      li.addEventListener("keydown", (e) => { if (e.key === "Enter") openOne(r.oid); });
      ul.append(li);
    }
    sec.append(h, ul);
    body.append(sec);
  }
  if (!list.length) body.append(el("p", "nbw__empty", "No hay actividades con ubicación en este momento."));

  const foot = el("footer", "nbw__foot");
  const see = el("button", "nbw__see", null, { type: "button" });
  see.append(icon("globe"), el("span", null, `Ver ${list.length === 1 ? "la actividad" : `las ${nf.format(list.length)}`} en el mapa`));
  see.addEventListener("click", async () => {
    closeWin();
    ctx.highlightActivities?.(list.map((v) => v.r.oid));
    const { focusResults } = await import("./focus.js");
    focusResults(ctx, list.map((v) => v.r), { delay: 0 });
  });
  const mute = el("button", "nbw__mute", null, { type: "button", "aria-pressed": String(N.muted) });
  const paintMute = () => { mute.textContent = N.muted ? "Volver a avisarme" : "No avisarme al moverme"; mute.setAttribute("aria-pressed", String(N.muted)); };
  mute.addEventListener("click", () => { N.muted = !N.muted; paintMute(); });
  paintMute();
  foot.append(see, mute);

  w.append(head, body, foot);
  w.addEventListener("keydown", (e) => { if (e.key === "Escape") closeWin(); });
  document.getElementById("sceneContainer").append(w);
  N.win = w;
  requestAnimationFrame(() => w.classList.add("is-in"));
}

/** Botón de Tilo en los controles de la escena: sólo con la ubicación activa. */
function showButton(on) {
  if (on && !N.btn) {
    const loc = document.querySelector(".scnav__btn--locate");
    const host = loc?.closest(".scnav__group");
    if (!host) return;
    const g = el("div", "scnav__group scnav__group--tilo");
    const b = el("button", "scnav__btn scnav__btn--tilo", null, { type: "button", "aria-label": "Tilo: qué tengo cerca", "data-tip": "Tilo: qué tengo cerca" });
    b.append(tiloAvatar(28));
    b.addEventListener("click", () => openNearby());
    g.append(b);
    host.after(g);
    N.btn = g;
    requestAnimationFrame(() => g.classList.add("is-in"));
  } else if (!on && N.btn) { N.btn.remove(); N.btn = null; }
}

export function initNearby(ctx) {
  const cfg = ctx.conf.ui?.nearby ?? {};
  if (cfg.enabled === false) return;
  N.ctx = ctx; N.radius = cfg.radius ?? N.radius; N.step = cfg.step ?? N.step;
  window.addEventListener("amv:position", onPosition);
  // Al apagar el seguimiento se olvida la posición y desaparece el botón de Tilo
  window.addEventListener("amv:position-off", () => { N.pos = N.last = null; N.seen.clear(); closeCard(); closeWin(); showButton(false); });
  window.addEventListener("amv:overlay", (e) => { if (e.detail !== "nearby") { closeCard(); closeWin(); } });
}
