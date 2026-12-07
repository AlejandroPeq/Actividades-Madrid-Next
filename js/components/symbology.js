/* =========================================================================
   symbology.js — Simbología de actividades + ficha personalizada
   -------------------------------------------------------------------------
   · La capa conserva un punto base discreto (clic y resaltado); la parte
     visual la ponen las balizas animadas de beacons.js.
   · Ficha anclada a la actividad con un conector tipo HUD: retícula que
     gira sobre el punto, codo técnico, trazo discontinuo y una luz que
     recorre el conector. Contenido animado (cuenta atrás, línea temporal).
   ========================================================================= */
import { favButton } from "./favorites.js";
import { themeIcon } from "./themeicons.js";
import { el, icon, nf } from "./dom.js";
import { getAnalysisData, themeById } from "./analysis.js";
import { initBeacons, urgency, markerLayer, groupByGid, groupOfActivity } from "./beacons.js";

const DAY = 864e5;
const fmtShort = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short" });
const fmtLong = new Intl.DateTimeFormat("es-ES", { weekday: "short", day: "numeric", month: "short" });

/** Color de urgencia compartido por mapa, ficha y listas. */
export const urgencyColor = urgency;

export async function applySymbology(ctx) {
  const layer = ctx.activitiesLayer;
  if (!layer || !ctx.conf.symbology?.enabled) return;
  layer.outFields = ["*"];
  // Sin renderer intermedio: la simbología final la aplica beacons.js en cuanto tiene los puntos
  if (ctx.conf.symbology.customPopup) {
    layer.popupEnabled = false;
    bindCard(ctx);
  }
  initBeacons(ctx).catch((e) => console.error("[beacons]", e));
}

// =========================================================================
// Ficha
// =========================================================================
const PIN_SVG = `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" class="pin-ico">
  <path class="pin-ico__head" d="M9 3h6l-1 5 3.5 3.5V13H6.5v-1.5L10 8z"/>
  <path class="pin-ico__needle" d="M12 13v8"/></svg>`;

let card = null, link = null, follow = null, current = null, pinned = false, listOpen = false;

function ensureDom() {
  if (card) return;
  const host = document.getElementById("sceneContainer");
  const ns = "http://www.w3.org/2000/svg";
  link = document.createElementNS(ns, "svg");
  link.classList.add("acard-link");
  link.innerHTML = `
    <path class="acl-base" />
    <path class="acl-dash" />
    <path id="acLinkPath" class="acl-hidden" />
    <circle class="acl-run" r="2.6"><animateMotion dur="1.6s" repeatCount="indefinite"><mpath href="#acLinkPath"/></animateMotion></circle>
    <g class="acl-reticle"><g class="acl-spin"><rect x="-9" y="-9" width="18" height="18" /><path d="M-14 0h5M9 0h5M0 -14v5M0 9v5" /></g></g>
    <circle class="acl-ping" r="6" />
    <text class="acl-tag"></text>`;
  card = el("article", "acard", null, { role: "dialog", "aria-live": "polite" });
  card.hidden = true;
  link.style.display = "none";
  host.append(link, card);
}

function countUp(node, to, ms = 900) {
  const t0 = performance.now();
  const step = (t) => {
    const k = Math.min(1, (t - t0) / ms);
    node.textContent = nf.format(Math.round(to * (1 - Math.pow(1 - k, 3))));
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** Abre la ficha de una actividad (por OBJECTID de la capa). */
export async function openActivityCard(ctx, oid, { fly = false, group = null } = {}) {
  // Móvil: sin fichas flotantes sobre la escena; la ficha se abre en el panel
  if (ctx.isMobile?.()) {
    closeCard();
    const { showActivityDetail } = await import("./detail.js");
    return showActivityDetail(ctx, oid, { group });
  }
  ensureDom();
  const data = await getAnalysisData(ctx);
  const r = data.byOid.get(oid);
  if (!r) return;
  current = r;
  // Los listados (Buscar…) marcan la actividad seleccionada
  window.dispatchEvent(new CustomEvent("amv:selected", { detail: { oid } }));
  // Todas las actividades que comparten este punto
  const siblings = group ?? groupOfActivity(oid)?.rows.map((x) => x.oid) ?? [oid];
  const idx = Math.max(0, siblings.indexOf(oid));
  const now = Date.now();
  const daysLeft = r.end ? Math.max(0, Math.ceil((r.end - now) / DAY)) : null;
  const upcoming = r.start && r.start > now;
  const countDays = upcoming ? Math.ceil((r.start - now) / DAY) : daysLeft;
  const elapsed = r.start && r.end && r.end > r.start ? Math.min(1, Math.max(0, (now - r.start) / (r.end - r.start))) : 0;
  const total = r.start && r.end ? Math.max(1, Math.round((r.end - r.start) / DAY)) : null;
  const color = urgency(daysLeft);
  const theme = themeById(r.theme);

  card.style.setProperty("--urg", color);
  card.style.setProperty("--theme", theme.color);
  link.style.setProperty("--urg", color);

  // Cabecera
  const head = el("header", "acard__head");
  const kicker = el("div", "acard__kicker");
  kicker.append(themeIcon(r.theme, 24), el("span", "acard__theme", theme.title), el("span", null, `${r.district}${r.barrio ? ` · ${r.barrio}` : ""}`));
  const close = el("button", "acard__close", null, { type: "button", "aria-label": "Cerrar ficha", title: "Cerrar" });
  close.append(icon("x"));
  close.addEventListener("click", (e) => { e.stopPropagation(); closeCard(); ctx.highlightActivities?.([]); });
  const pin = el("button", `acard__close acard__pin${pinned ? " is-on" : ""}`, null, { type: "button", "aria-pressed": String(pinned), "aria-label": pinned ? "Desanclar ficha" : "Anclar arriba a la derecha", title: pinned ? "Desanclar" : "Anclar arriba a la derecha" });
  pin.innerHTML = PIN_SVG;
  pin.addEventListener("click", (e) => { e.stopPropagation(); setPinned(ctx, !pinned); });
  head.append(kicker, favButton(oid, "acard__close"), pin, close);

  // Varias actividades en el mismo punto: paginador + lista desplegable
  let stack = null;
  if (siblings.length > 1) {
    stack = el("div", "acard__stack");
    const prev = el("button", "acard__nav", null, { type: "button", "aria-label": "Anterior" });
    prev.append(icon("chevron-left"));
    const next = el("button", "acard__nav", null, { type: "button", "aria-label": "Siguiente" });
    next.append(icon("chevron-right"));
    const go = (k) => openActivityCard(ctx, siblings[(k + siblings.length) % siblings.length], { group: siblings });
    prev.addEventListener("click", () => go(idx - 1));
    next.addEventListener("click", () => go(idx + 1));
    const lbl = el("button", "acard__stacklbl", null, { type: "button", "aria-expanded": String(listOpen) });
    lbl.append(el("b", null, `${idx + 1} / ${siblings.length}`), el("span", null, `actividades en este punto`), icon(listOpen ? "chevron-up" : "chevron-down"));
    lbl.addEventListener("click", () => { listOpen = !listOpen; openActivityCard(ctx, oid, { group: siblings }); });
    stack.append(prev, lbl, next);
    if (listOpen) {
      const ul = el("ol", "acard__list");
      siblings.forEach((so, k) => {
        const sr = data.byOid.get(so);
        if (!sr) return;
        const dl = sr.end ? Math.max(0, Math.ceil((sr.end - now) / DAY)) : null;
        const li = el("li", k === idx ? "is-current" : "", null, { tabindex: "0", role: "button" });
        li.style.setProperty("--urg", urgency(dl));
        li.append(el("span", null, sr.title), el("small", null, sr.free ? "Gratis" : (sr.priceNum != null ? `${nf.format(sr.priceNum)} €` : "Pago")));
        li.addEventListener("click", () => { listOpen = false; openActivityCard(ctx, so, { group: siblings }); });
        ul.append(li);
      });
      stack.append(ul);
    }
  }
  const title = el("h3", "acard__title", r.title || "Actividad");

  // Bloque principal: cuenta atrás + fechas
  const hero = el("div", "acard__hero");
  const ring = el("div", "acard__ring");
  const C = 2 * Math.PI * 30;
  ring.innerHTML = `<svg viewBox="0 0 72 72"><circle cx="36" cy="36" r="34.5" class="tick"/><circle cx="36" cy="36" r="30" class="bg"/><circle cx="36" cy="36" r="30" class="fg" stroke-dasharray="${C}" stroke-dashoffset="${C}"/></svg>`;
  const ringTxt = el("div", "acard__ringtxt");
  const big = el("strong", null, "0");
  ringTxt.append(big, el("small", null, countDays == null ? "sin fin" : upcoming ? "para empezar" : "para terminar"));
  ring.append(ringTxt);
  const dates = el("div", "acard__dates");
  dates.append(
    el("span", "acard__state", r.estado),
    el("strong", null, r.start ? fmtLong.format(r.start) : "—"),
    el("span", "acard__until", r.end && fmtShort.format(r.end) !== fmtShort.format(r.start ?? 0) ? `hasta ${fmtLong.format(r.end)}` : "un solo día"),
    el("small", null, [total ? `${nf.format(total)} días de duración` : "", r.time ? `${r.time} h` : ""].filter(Boolean).join(" · ")),
  );
  hero.append(ring, dates);

  // Línea temporal
  const tl = el("div", "acard__timeline");
  const track = el("div", "acard__track");
  const fill = el("span", "acard__fill");
  const today = el("i", "acard__today");
  track.append(fill, today);
  const tlLabels = el("div", "acard__tl-labels");
  tlLabels.append(el("span", null, r.start ? fmtShort.format(r.start) : "—"), el("span", null, r.end ? fmtShort.format(r.end) : "—"));
  tl.append(track, tlLabels);

  // Datos clave en rejilla (texto completo, sin cortes)
  const facts = el("dl", "acard__facts");
  const fact = (ic, label, value, wide = false) => {
    const d = el("div", `acard__fact${wide ? " is-wide" : ""}`);
    const dt = el("dt");
    dt.append(icon(ic), el("span", null, label));
    d.append(dt, el("dd", null, value));
    facts.append(d);
  };
  fact("tag", "Precio", r.free ? "Gratis" : (r.price || "De pago"));
  fact("users", "Público", r.audience.filter((a) => a !== "Sin especificar").join(", ") || "Todos los públicos");
  fact("map-pin", "Espacio", r.venue, true);

  // Acciones
  const actions = el("div", "acard__actions");
  const mini = (ic, label, fn) => { const b = el("button", "acard__icon", null, { type: "button", title: label, "aria-label": label }); b.append(icon(ic)); b.addEventListener("click", fn); return b; };
  actions.append(
    mini("zoom-to-object", "Acercar", () => r.geometry && ctx.view.goTo({ target: r.geometry, zoom: 18, tilt: 65 }, { duration: 1400 }).catch(() => {})),
    mini("calendar", "Ver en el calendario", async () => { await ctx.openPanel("calendar"); window.dispatchEvent(new CustomEvent("amv:calendar-goto", { detail: { date: upcoming ? r.start : now } })); }),
  );
  // Cómo llegar: Metro, Cercanías, autobús y BiciMAD (datos del Consorcio de Transportes)
  if (r.geometry) {
    const go = el("button", "acard__go", null, { type: "button", title: "Cómo llegar en transporte público, bici o a pie" });
    go.append(icon("find-path"), el("span", null, "Cómo llegar"));
    go.addEventListener("click", () => import("./transit.js").then((m) => m.openTransit(ctx, r.oid)));
    actions.append(go);
  }
  if (r.link) {
    const a = el("a", "acard__btn acard__btn--primary", null, { href: r.link, target: "_blank", rel: "noopener" });
    a.append(el("span", null, "Más información"), icon("launch"));
    actions.append(a);
  }

  card.replaceChildren(...[head, stack, title, hero, tl, facts, actions].filter(Boolean));
  // Exclusiva con otras ventanas flotantes (p. ej. la opinión)
  window.dispatchEvent(new CustomEvent("amv:overlay", { detail: "card" }));
  // La ficha no se ve hasta estar en su sitio (junto al punto o anclada):
  // así no aparece arriba a la izquierda para luego saltar a la actividad.
  follow?.remove();
  follow = null;
  link.style.display = "none";
  card.classList.add("is-pending");
  card.hidden = false;
  link.querySelector(".acl-tag").textContent = `ACT·${String(r.oid).padStart(4, "0")}`;

  requestAnimationFrame(() => {
    const fg = ring.querySelector(".fg");
    const ratio = countDays == null ? 1 : Math.min(1, countDays / 90);
    fg.style.strokeDashoffset = String(C * (1 - ratio));
    fill.style.width = `${elapsed * 100}%`;
    today.style.left = `${elapsed * 100}%`;
  });
  if (countDays != null) countUp(big, countDays); else big.textContent = "∞";

  if (fly && r.geometry) await ctx.view.goTo({ target: r.geometry, zoom: 17, tilt: 62 }, { duration: 1300 }).catch(() => {});
  if (pinned) applyPinned(); else startFollow(ctx);
  ctx.highlightActivities?.([oid]);
}

/** Muestra la ficha (con su animación de entrada) una vez colocada. */
function reveal() {
  if (!card.classList.contains("is-pending")) return;
  card.classList.remove("is-pending", "is-in");
  void card.offsetWidth;
  card.classList.add("is-in");
}

/** Ficha anclada arriba a la derecha: sin conector ni seguimiento de cámara. */
function applyPinned({ animate = false } = {}) {
  follow?.remove();
  follow = null;
  link.style.display = "none";
  const from = animate && !card.classList.contains("is-pending") ? card.getBoundingClientRect() : null;
  card.classList.add("is-pinned");
  card.style.transform = "none";
  // Desplazamiento suave hasta la esquina (FLIP)
  if (from) {
    const to = card.getBoundingClientRect();
    card.animate([{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px)` }, { transform: "none" }], { duration: 420, easing: "cubic-bezier(.2,.8,.2,1)" });
  }
  reveal();
}
function setPinned(ctx, on) {
  pinned = on;
  const btn = card.querySelector(".acard__pin");
  btn?.classList.toggle("is-on", on);
  btn?.setAttribute("aria-pressed", String(on));
  btn?.setAttribute("aria-label", on ? "Desanclar ficha" : "Anclar arriba a la derecha");
  if (btn) btn.title = btn.getAttribute("aria-label");
  if (on) applyPinned({ animate: true });
  else { card.classList.remove("is-pinned"); startFollow(ctx); }
}

function closeCard() {
  if (!card || card.hidden) return;
  card.classList.remove("is-pending");
  card.hidden = true;
  link.style.display = "none";
  follow?.remove();
  follow = null;
  current = null;
  window.dispatchEvent(new CustomEvent("amv:selected", { detail: { oid: null } }));
}

/** Mantiene la ficha anclada al punto con un conector en codo. */
async function startFollow(ctx) {
  if (pinned) return applyPinned();
  follow?.remove();
  const reactiveUtils = await $arcgis.import("@arcgis/core/core/reactiveUtils.js");
  if (pinned || card.hidden) return; // pudo anclarse/cerrarse durante la carga
  follow?.remove();
  let raf = 0;
  const q = (s) => link.querySelector(s);
  const place = () => {
    raf = 0;
    if (!current?.geometry || card.hidden) return;
    const p = ctx.view.toScreen(current.geometry);
    const host = document.getElementById("sceneContainer").getBoundingClientRect();
    if (!p || ctx.isMobile()) { link.style.display = "none"; card.classList.add("is-docked"); reveal(); return; }
    card.classList.remove("is-docked");
    const w = card.offsetWidth, h = card.offsetHeight;
    const ax = p.x, ay = p.y;
    // Área libre del mapa: a la derecha del panel lateral y a la izquierda de los controles.
    // La ficha nunca se monta sobre ellos: se pone al lado del punto que quepa y, si no, se ajusta al borde
    const sceneEl = document.getElementById("sceneContainer");
    const panelW = parseFloat(getComputedStyle(sceneEl).getPropertyValue("--panel-w")) || 0;
    const x0 = panelW + 16, x1 = Math.max(x0 + w, host.width - 76);
    const fitsRight = ax + 90 + w <= x1, fitsLeft = ax - 90 - w >= x0;
    const right = fitsRight || !fitsLeft;
    const x = Math.max(x0, Math.min(x1 - w, right ? ax + 90 : ax - 90 - w));
    const y = Math.max(16, Math.min(host.height - h - 96, ay - 110));
    card.style.transform = `translate(${x}px, ${y}px)`;
    // Punto tapado por el panel (o por la propia ficha al ajustarla): sin conector
    if (ax < panelW + 4 || (ax > x - 30 && ax < x + w + 30 && ay > y && ay < y + h)) { link.style.display = "none"; reveal(); return; }
    // Codo: diagonal desde el punto y tramo horizontal hasta la ficha
    const ex = right ? ax + 46 : ax - 46;
    const ey = Math.max(y + 22, Math.min(y + h - 22, ay - 46));
    const cx = right ? x : x + w;
    const d = `M${ax} ${ay} L${ex} ${ey} L${cx} ${ey}`;
    for (const s of [".acl-base", ".acl-dash", "#acLinkPath"]) q(s).setAttribute("d", d);
    q(".acl-reticle").setAttribute("transform", `translate(${ax} ${ay})`);
    q(".acl-ping").setAttribute("cx", ax);
    q(".acl-ping").setAttribute("cy", ay);
    const tag = q(".acl-tag");
    tag.setAttribute("x", right ? ex + 8 : ex - 8);
    tag.setAttribute("y", ey - 7);
    tag.setAttribute("text-anchor", right ? "start" : "end");
    link.style.display = "block";
    reveal();
  };
  place();
  const again = () => { if (!raf) raf = requestAnimationFrame(place); };
  const cam = reactiveUtils.watch(() => ctx.view.camera, again);
  // También al abrir, cerrar o ensanchar el panel lateral y al cambiar el tamaño de la ventana
  const side = document.getElementById("sidePanel");
  const ro = side && "ResizeObserver" in window ? new ResizeObserver(() => setTimeout(again, 30)) : null;
  ro?.observe(side);
  window.addEventListener("resize", again);
  follow = { remove() { cam.remove(); ro?.disconnect(); window.removeEventListener("resize", again); } };
}

function bindCard(ctx) {
  // Vista limpia: si se abre otra ventana flotante (opinión…), la ficha se cierra
  window.addEventListener("amv:overlay", (e) => { if (e.detail !== "card" && current) { closeCard(); ctx.highlightActivities?.([]); } });
  ctx.view.on("click", async (e) => {
    // Selección de zonas en la escena (filtros): el clic es para elegir ámbito
    if (document.body.classList.contains("is-picking")) return;
    const layer = markerLayer();
    if (!layer) return;
    const hit = await ctx.view.hitTest(e, { include: [layer] });
    const g = hit.results.find((x) => x.graphic?.layer === layer)?.graphic;
    const grp = g && groupByGid(g.attributes[layer.objectIdField]);
    if (grp && ctx.isMobile?.()) {
      // Móvil: la actividad (y las demás del punto) se ven en el panel de Buscar
      const { showActivityDetail } = await import("./detail.js");
      return showActivityDetail(ctx, grp.rows[0].oid, { group: grp.rows.map((r) => r.oid), panel: "search", listOpen: grp.n > 1 && grp.n <= 6 });
    }
    if (grp) { listOpen = grp.n > 1 && grp.n <= 6; return openActivityCard(ctx, grp.rows[0].oid, { group: grp.rows.map((r) => r.oid) }); }
    if (ctx.isMobile?.()) return;
    if (current && !pinned) { closeCard(); ctx.highlightActivities?.([]); }
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && current) closeCard(); });
}
