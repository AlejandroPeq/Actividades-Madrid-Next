/* =========================================================================
   detail.js — Ficha completa de una actividad dentro del panel (móvil)
   -------------------------------------------------------------------------
   En móvil no hay fichas flotantes sobre la escena: al tocar una actividad
   (en la escena, en Buscar, en la Agenda…) se abre aquí, dentro del panel,
   con estilo claro y las mismas animaciones (cuenta atrás y línea
   temporal). Si en el punto hay varias actividades, un desplegable permite
   recorrerlas. «Ver en la escena» reduce la hoja a media altura (si estaba
   completa) y centra la actividad, resaltada, en la parte superior.
   ========================================================================= */
import { el, icon, nf } from "./dom.js";
import { getAnalysisData, themeById } from "./analysis.js";
import { openActivityCard, urgencyColor } from "./symbology.js";
import { groupOfActivity } from "./beacons.js";
import { favButton, setFavTarget } from "./favorites.js";
import { themeIcon } from "./themeicons.js";

const DAY = 864e5;
const fmtLong = new Intl.DateTimeFormat("es-ES", { weekday: "long", day: "numeric", month: "long" });
const fmtShort = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short" });

/** ¿Hay que mostrar la ficha en el panel en vez de volar directamente? */
const useDetail = (ctx) => !!ctx.isMobile?.();

function countUp(node, to, ms = 900) {
  const t0 = performance.now();
  const step = (t) => {
    const k = Math.min(1, (t - t0) / ms);
    node.textContent = nf.format(Math.round(to * (1 - Math.pow(1 - k, 3))));
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/**
 * Abre la ficha de una actividad en el panel.
 * @param {object} ctx
 * @param {number} oid
 * @param {{group?: number[], panel?: string, listOpen?: boolean}} [opts]
 *   group: actividades del mismo punto · panel: panel donde abrirla si no hay
 *   ninguno abierto (o si se fuerza desde la escena) · listOpen: desplegable abierto
 */
export async function showActivityDetail(ctx, oid, { group = null, panel = null, listOpen = false } = {}) {
  const data = await getAnalysisData(ctx);
  if (!data.byOid.get(oid)) return;
  const want = panel ?? ctx.app.activePanel ?? "search";
  if (ctx.app.activePanel !== want) await ctx.openPanel(want);
  const side = document.getElementById("sidePanel");
  side.querySelector(".adetail")?.remove();

  const siblings = group ?? groupOfActivity(oid)?.rows.map((x) => x.oid) ?? [oid];
  const d = el("section", "adetail", null, { role: "dialog" });
  const head = el("div", "adetail__head");
  const back = el("button", "adetail__back", null, { type: "button" });
  back.append(icon("chevron-left"), el("span", null, "Volver a la lista"));
  // Arriba a la derecha, como en el resto de paneles: expandir / reducir y cerrar
  const tools = el("div", "adetail__tools");
  const sizeBtn = el("button", "icon-btn", null, { type: "button" });
  const paintSize = () => {
    const wide = side.dataset.size === "wide";
    const label = wide ? "Reducir" : "Expandir";
    sizeBtn.replaceChildren(icon(wide ? "chevron-down" : "chevron-up", "m"));
    sizeBtn.title = label; sizeBtn.setAttribute("aria-label", label);
  };
  sizeBtn.addEventListener("click", () => { ctx.setPanelSize("next"); paintSize(); });
  const sizeWatch = new MutationObserver(paintSize);
  sizeWatch.observe(side, { attributes: true, attributeFilter: ["data-size"] });
  paintSize();
  const shut = el("button", "icon-btn", null, { type: "button", "aria-label": "Cerrar", title: "Cerrar" });
  shut.append(icon("x", "m"));
  shut.addEventListener("click", () => { sizeWatch.disconnect(); ctx.highlightActivities?.([]); ctx.openPanel(null); });
  const fav = favButton(oid, "icon-btn");
  tools.append(fav, sizeBtn, shut);
  head.append(back, tools);
  const body = el("div", "adetail__body");
  const actions = el("div", "adetail__actions");
  d.append(head, body, actions); // acciones fijas al pie, siempre visibles
  side.append(d);
  requestAnimationFrame(() => d.classList.add("is-in"));

  const close = () => { sizeWatch.disconnect(); d.classList.remove("is-in"); setTimeout(() => d.remove(), 260); ctx.highlightActivities?.([]); window.dispatchEvent(new CustomEvent("amv:selected", { detail: { oid: null } })); };
  back.addEventListener("click", close);

  const S = { oid, listOpen: listOpen && siblings.length > 1 };
  const render = () => {
    const r = data.byOid.get(S.oid);
    const idx = Math.max(0, siblings.indexOf(S.oid));
    const now = Date.now();
    const daysLeft = r.end ? Math.max(0, Math.ceil((r.end - now) / DAY)) : null;
    const upcoming = r.start && r.start > now;
    const countDays = upcoming ? Math.ceil((r.start - now) / DAY) : daysLeft;
    const elapsed = r.start && r.end && r.end > r.start ? Math.min(1, Math.max(0, (now - r.start) / (r.end - r.start))) : 0;
    const total = r.start && r.end ? Math.max(1, Math.round((r.end - r.start) / DAY)) : null;
    const th = themeById(r.theme);
    d.style.setProperty("--urg", urgencyColor(daysLeft));
    d.setAttribute("aria-label", r.title || "Actividad");
    setFavTarget(fav, S.oid);
    window.dispatchEvent(new CustomEvent("amv:selected", { detail: { oid: S.oid } }));
    ctx.highlightActivities?.([S.oid]);
    // Para ubicarse: vista en planta (2D) sobre el callejero, centrada encima de la hoja
    if (r.geometry && S.flown !== `${r.geometry.x},${r.geometry.y}`) {
      S.flown = `${r.geometry.x},${r.geometry.y}`;
      import("./focus.js").then((m) => m.focusPointMobile(ctx, r.geometry, { span: 600, tilt: 0 })).catch(() => {});
    }

    // Varias actividades en el mismo punto: paginador + desplegable
    let stack = null;
    if (siblings.length > 1) {
      stack = el("div", "adetail__stack");
      const nav = (ic, label, k) => {
        const b = el("button", "adetail__nav", null, { type: "button", "aria-label": label, title: label });
        b.append(icon(ic));
        b.addEventListener("click", () => { S.oid = siblings[(k + siblings.length) % siblings.length]; S.listOpen = false; render(); });
        return b;
      };
      const lbl = el("button", `adetail__stacklbl${S.listOpen ? " is-open" : ""}`, null, { type: "button", "aria-expanded": String(S.listOpen) });
      lbl.append(el("b", null, `${idx + 1} / ${siblings.length}`), el("span", null, "actividades aquí"), icon("chevron-down"));
      lbl.addEventListener("click", () => { S.listOpen = !S.listOpen; render(); });
      stack.append(nav("chevron-left", "Actividad anterior", idx - 1), lbl, nav("chevron-right", "Actividad siguiente", idx + 1));
      if (S.listOpen) {
        const ul = el("ol", "adetail__list");
        siblings.forEach((so) => {
          const sr = data.byOid.get(so);
          if (!sr) return;
          const dl = sr.end ? Math.max(0, Math.ceil((sr.end - now) / DAY)) : null;
          const li = el("li", so === S.oid ? "is-current" : "", null, { tabindex: "0", role: "button" });
          li.style.setProperty("--urg", urgencyColor(dl));
          li.append(el("span", null, sr.title), el("small", null, sr.free ? "Gratis" : (sr.priceNum != null ? `${nf.format(sr.priceNum)} €` : "De pago")));
          const pick = () => { S.oid = so; S.listOpen = false; render(); };
          li.addEventListener("click", pick);
          li.addEventListener("keydown", (e) => { if (e.key === "Enter") pick(); });
          ul.append(li);
        });
        stack.append(ul);
      }
    }

    const kicker = el("div", "adetail__kicker");
    const tag = el("span", "adetail__theme", th.title);
    tag.style.setProperty("--c", th.color);
    kicker.append(themeIcon(r.theme, 28), tag, el("span", "adetail__state", r.estado ?? ""));
    const title = el("h3", "adetail__title", r.title || "Actividad");

    // Cuenta atrás animada + fechas
    const hero = el("div", "adetail__hero");
    const ring = el("div", "adetail__ring");
    const C = 2 * Math.PI * 30;
    ring.innerHTML = `<svg viewBox="0 0 72 72" aria-hidden="true"><circle cx="36" cy="36" r="34.5" class="tick"/><circle cx="36" cy="36" r="30" class="bg"/><circle cx="36" cy="36" r="30" class="fg" stroke-dasharray="${C}" stroke-dashoffset="${C}"/></svg>`;
    const ringTxt = el("div", "adetail__ringtxt");
    const big = el("strong", null, "0");
    ringTxt.append(big, el("small", null, countDays == null ? "sin fin" : upcoming ? "para empezar" : countDays === 0 ? "termina hoy" : "para terminar"));
    ring.append(ringTxt);
    const dates = el("div", "adetail__dates");
    dates.append(
      el("strong", null, r.start ? fmtLong.format(r.start) : "Sin fecha"),
      el("span", null, r.end && fmtShort.format(r.end) !== fmtShort.format(r.start ?? 0) ? `hasta el ${fmtLong.format(r.end)}` : "un solo día"),
      el("small", null, [total ? `${nf.format(total)} día${total === 1 ? "" : "s"} de duración` : "", r.time ? `${r.time} h` : ""].filter(Boolean).join(" · ")),
    );
    hero.append(ring, dates);

    // Línea temporal
    const tl = el("div", "adetail__timeline");
    const track = el("div", "adetail__track");
    const fill = el("span", "adetail__fill");
    const today = el("i", "adetail__today");
    track.append(fill, today);
    const tlLabels = el("div", "adetail__tl-labels");
    tlLabels.append(el("span", null, r.start ? fmtShort.format(r.start) : "—"), el("span", null, "hoy"), el("span", null, r.end ? fmtShort.format(r.end) : "—"));
    tlLabels.children[1].style.left = `${elapsed * 100}%`;
    if (elapsed < 0.16 || elapsed > 0.84) tlLabels.children[1].textContent = ""; // no pisar las fechas de los extremos
    tl.append(track, tlLabels);

    const facts = el("dl", "adetail__facts");
    const fact = (ic, label, value) => { if (!value) return; const dt = el("dt"); dt.append(icon(ic), el("span", null, label)); facts.append(dt, el("dd", null, value)); };
    fact("map-pin", "Dónde", [r.venue, r.barrio, r.district].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(" · "));
    fact("tag", "Precio", r.free ? "Gratis" : r.priceNum != null ? `${nf.format(r.priceNum)} €` : (r.price || "De pago"));
    fact("users", "Público", (r.audience ?? []).filter((a) => a !== "Sin especificar").join(", ") || "Todos los públicos");

    body.replaceChildren(...[stack, kicker, title, hero, tl, facts].filter(Boolean));
    body.scrollTop = 0;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      ring.querySelector(".fg").style.strokeDashoffset = String(C * (1 - (countDays == null ? 1 : Math.min(1, countDays / 90))));
      fill.style.width = `${elapsed * 100}%`;
      today.style.left = `${elapsed * 100}%`;
    }));
    if (countDays != null) countUp(big, countDays); else big.textContent = "∞";

    // Acciones
    const see = el("button", "adetail__see", null, { type: "button" });
    see.append(icon("globe"), el("span", null, "Ver en la escena"));
    see.addEventListener("click", () => seeInScene(ctx, r));
    const btns = [see];
    if (r.geometry) {
      const go = el("button", "adetail__go", null, { type: "button", "aria-label": "Cómo llegar" });
      go.append(icon("find-path"), el("span", null, "Cómo llegar"));
      go.addEventListener("click", () => import("./transit.js").then((m) => m.openTransit(ctx, r.oid)));
      btns.push(go);
    }
    if (r.link) {
      const a = el("a", "adetail__link", null, { href: r.link, target: "_blank", rel: "noopener" });
      a.append(el("span", null, "Más información"), icon("launch"));
      btns.push(a);
    }
    actions.replaceChildren(...btns);
  };
  render();
}

/**
 * «Ver en la escena»: si la hoja está completa se reduce a media altura;
 * después la actividad queda centrada (y resaltada), en vista en planta, en
 * la franja superior que deja libre la hoja.
 */
async function seeInScene(ctx, r) {
  ctx.highlightActivities?.([r.oid]);
  if (!r.geometry || !ctx.view) return;
  const side = document.getElementById("sidePanel");
  if (side.dataset.size === "wide") {
    ctx.setPanelSize("normal");
    await new Promise((res) => setTimeout(res, 340)); // fin de la transición de la hoja
  }
  // Vista en planta (2D), con altura suficiente para ver la actividad y su entorno
  // (~600 m de ancho) y centrada en la franja visible encima de la hoja
  const { focusPointMobile } = await import("./focus.js");
  await focusPointMobile(ctx, r.geometry, { span: 600, tilt: 0 });
}

/** Abre una actividad desde una lista: ficha en el panel (móvil) o vuelo + ficha (escritorio). */
export function openFromList(ctx, oid) {
  if (useDetail(ctx)) return showActivityDetail(ctx, oid);
  return openActivityCard(ctx, oid, { fly: true });
}
