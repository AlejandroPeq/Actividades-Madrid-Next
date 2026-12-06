/* =========================================================================
   detail.js — Ficha completa de una actividad dentro del panel (móvil)
   -------------------------------------------------------------------------
   Al tocar un elemento de Buscar o Agenda en móvil se abre aquí, sobre la
   lista, con toda la información. «Ver en la escena» cierra la hoja,
   vuela hasta el lugar y muestra la ficha sobre el mapa.
   ========================================================================= */
import { el, icon, nf } from "./dom.js";
import { getAnalysisData, themeById } from "./analysis.js";
import { openActivityCard, urgencyColor } from "./symbology.js";

const DAY = 864e5;
const fmtLong = new Intl.DateTimeFormat("es-ES", { weekday: "long", day: "numeric", month: "long" });

/** ¿Hay que mostrar la ficha en el panel en vez de volar directamente? */
const useDetail = (ctx) => !!ctx.isMobile?.();

async function showActivityDetail(ctx, oid) {
  const { byOid } = await getAnalysisData(ctx);
  const r = byOid.get(oid);
  if (!r) return;
  const panel = document.getElementById("sidePanel");
  panel.querySelector(".adetail")?.remove();
  const now = Date.now();
  const days = r.end ? Math.max(0, Math.ceil((r.end - now) / DAY)) : null;
  const color = urgencyColor(days);
  const th = themeById(r.theme);

  const d = el("section", "adetail", null, { role: "dialog", "aria-label": r.title });
  d.style.setProperty("--urg", color);
  const head = el("div", "adetail__head");
  const back = el("button", "adetail__back", null, { type: "button" });
  back.append(icon("chevron-left"), el("span", null, "Volver a la lista"));
  head.append(back);

  const body = el("div", "adetail__body");
  const kicker = el("div", "adetail__kicker");
  const tag = el("span", "adetail__theme", th.title);
  tag.style.setProperty("--c", th.color);
  kicker.append(tag, el("span", "adetail__state", r.estado ?? ""));
  body.append(kicker, el("h3", "adetail__title", r.title || "Actividad"));

  const count = el("div", "adetail__count");
  count.append(el("b", null, days == null ? "∞" : nf.format(days)), el("span", null, days == null ? "sin fecha de fin" : days === 0 ? "termina hoy" : `día${days === 1 ? "" : "s"} para que termine`));
  body.append(count);

  const facts = el("dl", "adetail__facts");
  const fact = (ic, label, value) => { if (!value) return; const dt = el("dt"); dt.append(icon(ic), el("span", null, label)); facts.append(dt, el("dd", null, value)); };
  const span = r.start ? (r.end && r.end - r.start > DAY ? `Del ${fmtLong.format(r.start)} al ${fmtLong.format(r.end)}` : fmtLong.format(r.start)) : "";
  fact("calendar", "Cuándo", span);
  fact("clock", "Hora", r.time);
  fact("map-pin", "Dónde", [r.venue, r.barrio, r.district].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(" · "));
  fact("tag", "Precio", r.free ? "Gratis" : r.priceNum != null ? `${nf.format(r.priceNum)} €` : (r.price || "De pago"));
  fact("users", "Público", (r.audience ?? []).join(", "));
  body.append(facts);

  const actions = el("div", "adetail__actions");
  const see = el("button", "adetail__see", null, { type: "button" });
  see.append(icon("globe"), el("span", null, "Ver en la escena"));
  actions.append(see);
  if (r.geometry) {
    const go = el("button", "adetail__go", null, { type: "button", "aria-label": "Cómo llegar" });
    go.append(icon("find-path"), el("span", null, "Cómo llegar"));
    go.addEventListener("click", () => import("./transit.js").then((m) => m.openTransit(ctx, r.oid)));
    actions.append(go);
  }
  if (r.link) {
    const a = el("a", "adetail__link", null, { href: r.link, target: "_blank", rel: "noopener" });
    a.append(el("span", null, "Más información"), icon("launch"));
    actions.append(a);
  }
  d.append(head, body, actions); // acciones fijas al pie, siempre visibles
  panel.append(d);
  requestAnimationFrame(() => d.classList.add("is-in"));

  const close = () => { d.classList.remove("is-in"); setTimeout(() => d.remove(), 260); };
  back.addEventListener("click", close);
  see.addEventListener("click", async () => {
    close();
    await ctx.openPanel(null); // cierra la hoja: se ve la escena completa
    openActivityCard(ctx, oid, { fly: true });
  });
}

/** Abre una actividad desde una lista: ficha en el panel (móvil) o vuelo + ficha (escritorio). */
export function openFromList(ctx, oid) {
  if (useDetail(ctx)) return showActivityDetail(ctx, oid);
  return openActivityCard(ctx, oid, { fly: true });
}
