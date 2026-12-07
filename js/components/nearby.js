/* =========================================================================
   nearby.js — Asistente «Cerca de ti»
   -------------------------------------------------------------------------
   Con «Mi ubicación» activa, avisa de las actividades que hay alrededor y
   vuelve a avisar cuando te has movido lo suficiente y hay novedades.
   Todo se calcula en el dispositivo con los datos ya cargados: la posición
   no se envía a ningún servicio.
   ========================================================================= */
import { el, icon, nf } from "./dom.js";
import { getAnalysisData, themeById } from "./analysis.js";
import { favButton, meters, fmtM, walkTxt } from "./favorites.js";
import { themeIcon } from "./themeicons.js";
import { tiloAvatar } from "./tilo.js";

const N = { ctx: null, card: null, last: null, seen: new Set(), muted: false, radius: 600, step: 150 };
const ll = (g) => ({ lon: g.longitude ?? g.x, lat: g.latitude ?? g.y });

function close() { if (!N.card) return; const c = N.card; N.card = null; c.classList.remove("is-in"); setTimeout(() => c.remove(), 260); }

async function onPosition(e) {
  if (N.muted || !e.detail) return;
  const p = { lon: e.detail.longitude, lat: e.detail.latitude };
  if (N.last && meters(N.last, p) < N.step) return;
  const first = !N.last;
  N.last = p;
  const data = await getAnalysisData(N.ctx);
  const all = data.rows.filter((r) => r.geometry && r.estado !== "Finalizada").map((r) => ({ r, d: meters(p, ll(r.geometry)) })).sort((a, b) => a.d - b.d);
  const near = all.filter((x) => x.d <= N.radius);
  // Sólo se avisa si hay algo nuevo respecto al último aviso (o la primera vez)
  const fresh = near.filter((x) => !N.seen.has(x.r.oid));
  if (!first && !fresh.length) return;
  for (const x of near) N.seen.add(x.r.oid);
  show(near, all[0], first);
}

function show(near, closest, first) {
  const ctx = N.ctx;
  N.card?.remove();
  window.dispatchEvent(new CustomEvent("amv:overlay", { detail: "nearby" }));
  const c = el("aside", "nearby", null, { role: "status", "aria-live": "polite", "aria-label": "Actividades cerca de ti" });
  const head = el("div", "nearby__head");
  const av = el("span", "nearby__av"); av.append(tiloAvatar(40));
  const txt = el("div", "nearby__txt");
  const inProgress = near.filter((x) => x.r.estado === "En curso").length;
  txt.append(el("small", null, first ? "Tilo · cerca de ti" : "Tilo · novedades por aquí"));
  if (near.length) txt.append(el("strong", null, `${nf.format(near.length)} actividad${near.length === 1 ? "" : "es"} a menos de ${fmtM(N.radius)}`), el("span", null, `${nf.format(inProgress)} en curso · la más cercana a ${fmtM(near[0].d)}`));
  else txt.append(el("strong", null, "No hay actividades justo aquí"), el("span", null, closest ? `La más cercana está a ${fmtM(closest.d)}` : "No hay actividades con ubicación"));
  const x = el("button", "icon-btn", null, { type: "button", "aria-label": "Cerrar aviso", title: "Cerrar" });
  x.append(icon("x", "m"));
  x.addEventListener("click", close);
  // Compacto por defecto: el detalle sólo se despliega si se pide
  const more = el("div", "nearby__more");
  more.hidden = true;
  const tog = el("button", "nearby__open", null, { type: "button", "aria-expanded": "false" });
  tog.append(el("span", null, "Ver"), icon("chevron-down"));
  tog.addEventListener("click", () => {
    const open = more.hidden;
    more.hidden = !open;
    c.classList.toggle("is-open", open);
    tog.setAttribute("aria-expanded", String(open));
    tog.firstChild.textContent = open ? "Ocultar" : "Ver";
    clearTimeout(c.__t);
  });
  head.append(av, txt, tog, x);
  c.append(head, more);

  // Tres propuestas de lugares distintos (un mismo espacio suele tener varias)
  const venues = new Set();
  const items = near.length ? near.filter((v) => (venues.has(v.r.venue) ? false : venues.add(v.r.venue))).slice(0, 3) : closest ? [closest] : [];
  const open = async (oid) => { close(); const { openFromList } = await import("./detail.js"); openFromList(ctx, oid); };
  if (items.length) {
    const ul = el("ul", "nearby__list");
    for (const { r, d } of items) {
      const li = el("li", null, null, { role: "button", tabindex: "0" });
      li.style.setProperty("--theme", themeById(r.theme).color);
      const t = el("span", "nearby__it");
      t.append(el("strong", null, r.title || "Actividad"), el("small", null, `${fmtM(d)} · a pie ≈ ${walkTxt(d)} · ${r.free ? "Gratis" : r.priceNum != null ? `${nf.format(r.priceNum)} €` : "De pago"}`));
      li.append(themeIcon(r.theme, 26), t, favButton(r.oid));
      li.addEventListener("click", () => open(r.oid));
      li.addEventListener("keydown", (e) => { if (e.key === "Enter") open(r.oid); });
      ul.append(li);
    }
    more.append(ul);
  }
  const foot = el("div", "nearby__foot");
  if (near.length > 1) {
    const all = el("button", "nearby__all", null, { type: "button" });
    all.append(icon("globe"), el("span", null, `Ver las ${nf.format(near.length)} en el mapa`));
    all.addEventListener("click", async () => {
      close();
      ctx.highlightActivities?.(near.map((v) => v.r.oid));
      const { focusResults } = await import("./focus.js");
      focusResults(ctx, near.map((v) => v.r), { delay: 0 });
    });
    foot.append(all);
  }
  const mute = el("button", "nearby__mute", "No avisar más", { type: "button" });
  mute.addEventListener("click", () => { N.muted = true; close(); });
  foot.append(mute);
  more.append(foot);
  if (!items.length) tog.hidden = true;
  document.getElementById("sceneContainer").append(c);
  N.card = c;
  requestAnimationFrame(() => c.classList.add("is-in"));
  // Discreto: si no se toca, se retira solo
  c.__t = setTimeout(() => { if (N.card === c && more.hidden) close(); }, 25000);
  c.addEventListener("pointerenter", () => clearTimeout(c.__t));
}

export function initNearby(ctx) {
  const cfg = ctx.conf.ui?.nearby ?? {};
  if (cfg.enabled === false) return;
  N.ctx = ctx; N.radius = cfg.radius ?? N.radius; N.step = cfg.step ?? N.step;
  window.addEventListener("amv:position", onPosition);
  // Al apagar el seguimiento se olvida la posición: la próxima vez vuelve a avisar
  window.addEventListener("amv:position-off", () => { N.last = null; N.seen.clear(); close(); });
  window.addEventListener("amv:overlay", (e) => { if (e.detail !== "nearby") close(); });
}
