/* =========================================================================
   feedback.js — Opinión rápida sobre el visor
   -------------------------------------------------------------------------
   · Escritura en una VISTA PÚBLICA de un servicio alojado (sólo "añadir"),
     configurada en conf.feedback (itemId o url). Modelo en
     docs/feedback-modelo.md.
   · Flujo breve (menos de dos minutos): valoración (5 caras animadas) → categoría y
     comentario opcionales → enviar → confirmación animada.
   · Anónimo: no se guarda ningún dato personal. Contexto técnico mínimo:
     herramienta abierta, dispositivo, versión y el punto central de la
     vista (si la capa es de puntos).
   ========================================================================= */
import { el, icon, toast } from "./dom.js";
import { tiloAvatar, tiloSvg } from "./tilo.js";

const FB = { layer: null, box: null, ctx: null, rating: 0, cat: null, sending: false };

const FACES = [
  { v: 1, label: "Muy mal", color: "#FF5577", mouth: "M9 17 Q12 13 15 17", brow: "M8 8.5 L10.5 9.5 M16 8.5 L13.5 9.5" },
  { v: 2, label: "Mal", color: "#FF9A6B", mouth: "M9 16.5 Q12 14.5 15 16.5", brow: "" },
  { v: 3, label: "Normal", color: "#FFC857", mouth: "M9 16 L15 16", brow: "" },
  { v: 4, label: "Bien", color: "#3CF2C4", mouth: "M9 15 Q12 17.5 15 15", brow: "" },
  { v: 5, label: "Me encanta", color: "#6E9BFF", mouth: "M8.5 14.5 Q12 19 15.5 14.5 Z", brow: "" },
];
// Temas: cada uno con su icono y con la pregunta que Tilo hace en el comentario
const CATS = [
  { id: "general", label: "En general", ask: "Cuéntame qué te ha parecido (opcional)", d: "M12 3l2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5z" },
  { id: "encontrar", label: "Buscar planes", ask: "¿Encontraste lo que buscabas? ¿Qué echaste en falta?", d: "M4 4h12v12H4zM16 16l4.5 4.5" },
  { id: "descubre", label: "Descubre", ask: "¿Te encajó el plan que te propuse?", d: "M5 19h9v-6H8V7h11M3.5 17.5h3v3h-3zM17.5 5.5h3v3h-3z" },
  { id: "llegar", label: "Cómo llegar", ask: "¿Te sirvieron las rutas y el transporte cercano?", d: "M5 20v-9h12M12.5 6.5L17 11l-4.5 4.5" },
  { id: "mapa", label: "El mapa", ask: "¿Se entiende el mapa? ¿Te mueves con comodidad?", d: "M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14" },
  { id: "datos", label: "Actividades", ask: "¿Algún dato incorrecto o que falte en una actividad?", d: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4" },
  { id: "tilo", label: "Tilo", ask: "¿Te ayudo bien? ¿Molesto o me quedo corto?", d: "M5 9h14v10H5zM12 9V5M10 5h4M9.5 13v2M14.5 13v2" },
  { id: "error", label: "Algo falla", ask: "¿Qué estabas haciendo cuando falló o iba lento?", d: "M12 4l9 16H3zM12 10v5M12 17v.5" },
  { id: "idea", label: "Una idea", ask: "¿Qué te gustaría que hiciera el visor?", d: "M8 4h8l2 5-3 5v3H9v-3L6 9zM10 20.5h4" },
];
const catSvg = (d) => `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.600" stroke-linecap="square" stroke-linejoin="miter"/></svg>`;

const faceSvg = (f) => `<svg viewBox="0 0 24 24" width="34" height="34" aria-hidden="true">
  <circle cx="12" cy="12" r="10.5" class="fb-face__bg"/>
  <circle cx="9" cy="10.5" r="1.3" class="fb-face__eye"/><circle cx="15" cy="10.5" r="1.3" class="fb-face__eye"/>
  ${f.brow ? `<path d="${f.brow}" class="fb-face__line"/>` : ""}
  <path d="${f.mouth}" class="fb-face__line${f.v === 5 ? " is-fill" : ""}"/></svg>`;

async function layer(ctx) {
  if (FB.layer) return FB.layer;
  const c = ctx.conf.feedback ?? {};
  if (!c.itemId && !c.url) return null;
  const FeatureLayer = await $arcgis.import("@arcgis/core/layers/FeatureLayer.js");
  const l = c.itemId
    ? new FeatureLayer({ portalItem: { id: c.itemId, portal: { url: ctx.conf.portal?.url } }, layerId: c.layerId ?? 0 })
    : new FeatureLayer({ url: c.url });
  await l.load();
  FB.layer = l;
  return l;
}

/** Atributos según los campos que existan realmente en la capa. */
async function buildFeature(ctx, comment) {
  const l = await layer(ctx);
  const map = { rating: "puntuacion", category: "categoria", comment: "comentario", tool: "herramienta", device: "dispositivo", version: "version", screen: "pantalla", ...(ctx.conf.feedback?.fields ?? {}) };
  const has = (n) => l.fields.some((f) => f.name.toLowerCase() === n.toLowerCase());
  const len = (n) => l.fields.find((f) => f.name.toLowerCase() === n.toLowerCase())?.length ?? 255;
  const values = {
    rating: FB.rating,
    category: FB.cat ?? "general",
    comment: comment ? comment.slice(0, len(map.comment)) : null,
    tool: ctx.app.activePanel ?? "escena",
    device: ctx.isMobile() ? "movil" : "escritorio",
    version: ctx.conf.app?.version ?? "",
    screen: `${innerWidth}x${innerHeight}`,
  };
  const attributes = {};
  for (const [k, v] of Object.entries(values)) if (map[k] && has(map[k]) && v != null) attributes[map[k]] = v;
  const feature = { attributes };
  if (l.geometryType === "point") feature.geometry = ctx.view.center.clone();
  return { l, feature };
}

function close() {
  if (!FB.box) return;
  const b = FB.box;
  b.classList.remove("is-in");
  setTimeout(() => b.remove(), 260);
  FB.box = null;
}

// Vista limpia: si se abre la ficha de una actividad, la opinión se cierra
window.addEventListener("amv:overlay", (e) => { if (e.detail !== "feedback") close(); });

export async function openFeedback(ctx) {
  FB.ctx = ctx;
  if (FB.box) return close();
  window.dispatchEvent(new CustomEvent("amv:overlay", { detail: "feedback" }));
  if (ctx.isMobile?.() && ctx.app.activePanel) ctx.openPanel(null); // en móvil, opinión y herramientas no conviven
  FB.rating = 0; FB.cat = "general"; // «En general» marcado por defecto
  const configured = !!(ctx.conf.feedback?.itemId || ctx.conf.feedback?.url);

  const box = el("section", "fb", null, { role: "dialog", "aria-label": "Tu opinión sobre el visor" });
  const head = el("div", "fb__head");
  const x = el("button", "fb__x", null, { type: "button", "aria-label": "Cerrar" });
  x.append(icon("x"));
  // Tilo recibe la opinión
  const who = el("div", "fb__who");
  who.append(el("strong", null, "¿Qué te parece el visor?"), el("small", null, "Soy Tilo. Cuéntamelo con confianza: me ayuda a mejorar."));
  head.append(tiloAvatar(54), who, x);
  const body = el("div", "fb__body");

  const faces = el("div", "fb__faces", null, { role: "radiogroup", "aria-label": "Valoración" });
  for (const f of FACES) {
    const b = el("button", "fb-face", null, { type: "button", role: "radio", "aria-checked": "false", "aria-label": f.label, "data-v": f.v });
    b.style.setProperty("--c", f.color);
    b.innerHTML = faceSvg(f);
    b.append(el("small", null, f.label));
    faces.append(b);
  }

  // Detalle: se despliega al valorar
  const more = el("div", "fb__more");
  const inner = el("div");
  const chips = el("div", "fb__cats", null, { role: "radiogroup", "aria-label": "Sobre qué" });
  for (const c of CATS) {
    const b = el("button", "fb-cat", null, { type: "button", "data-id": c.id, "aria-pressed": String(c.id === FB.cat) });
    b.innerHTML = catSvg(c.d);
    b.append(el("span", null, c.label), el("i", "fb-cat__chk"));
    chips.append(b);
  }
  const ta = el("textarea", "fb__text", null, { rows: "3", maxlength: "1000", placeholder: CATS[0].ask, "aria-label": "Comentario" });
  const counter = el("span", "fb__count", "0/1000");
  const foot = el("div", "fb__foot");
  const note = el("span", "fb__note", configured ? "Anónimo · sin datos personales" : "Modo de prueba: falta configurar el servicio");
  const send = el("button", "fb__send", null, { type: "button", disabled: "" });
  send.append(el("span", null, "Enviar"), icon("send"));
  const hint = el("span", "fb__hint", "Elige una cara para valorar");
  foot.append(note, send);
  inner.append(el("span", "fb__label", "¿De qué quieres hablarme?"), chips, ta, counter, foot);
  more.append(inner);

  const done = el("div", "fb__done", null, { "aria-live": "polite" });
  done.innerHTML = `<span class="tilo fb__tilo" style="--s:84px">${tiloSvg()}</span>
    ${Array.from({ length: 10 }, (_, i) => `<i style="--a:${i * 36}deg"></i>`).join("")}<strong>¡Muchas gracias!</strong><span>Tilo ha recibido tu opinión. Nos ayuda a mejorar el visor.</span>`;

  body.append(faces, hint, more, done);
  box.append(head, body);
  // Móvil: «Enviar» siempre visible, fijo al pie de la hoja
  if (ctx.isMobile()) { foot.classList.add("is-pinned"); box.append(foot); }
  (document.getElementById("sceneContainer") ?? document.body).append(box);
  FB.box = box;
  requestAnimationFrame(() => box.classList.add("is-in"));

  x.addEventListener("click", close);
  box.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
  faces.addEventListener("click", (e) => {
    const b = e.target.closest(".fb-face");
    if (!b) return;
    FB.rating = Number(b.dataset.v);
    faces.querySelectorAll(".fb-face").forEach((f) => { const on = f === b; f.setAttribute("aria-checked", String(on)); f.classList.toggle("is-on", on); });
    box.style.setProperty("--c", b.style.getPropertyValue("--c"));
    box.classList.add("is-rated");
    send.disabled = false;
    hint.textContent = `${FACES[FB.rating - 1].label} · añade un comentario si quieres`;
    if (!ctx.isMobile()) setTimeout(() => ta.focus({ preventScroll: true }), 300);
  });
  chips.addEventListener("click", (e) => {
    const b = e.target.closest(".fb-cat");
    if (!b) return;
    FB.cat = b.dataset.id; // siempre hay una opción elegida («En general» por defecto)
    chips.querySelectorAll(".fb-cat").forEach((c) => c.setAttribute("aria-pressed", String(c.dataset.id === FB.cat)));
    ta.placeholder = CATS.find((c) => c.id === FB.cat)?.ask ?? CATS[0].ask; // la pregunta acompaña al tema
  });
  ta.addEventListener("input", () => { counter.textContent = `${ta.value.length}/1000`; });
  ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) send.click(); });

  send.addEventListener("click", async () => {
    if (FB.sending || !FB.rating) return;
    // Evita envíos repetidos seguidos
    const last = Number(localStorage.getItem("amv:fbLast") || 0);
    if (Date.now() - last < 20000) { toast("Ya hemos recibido tu opinión, ¡gracias!"); return close(); }
    if (!configured) { box.classList.add("is-error"); setTimeout(() => box.classList.remove("is-error"), 500); toast("Configura feedback.itemId en conf.json para guardar las opiniones"); return; }
    FB.sending = true;
    box.classList.add("is-sending");
    try {
      const { l, feature } = await buildFeature(ctx, ta.value.trim());
      const Graphic = await $arcgis.import("@arcgis/core/Graphic.js");
      const res = await l.applyEdits({ addFeatures: [new Graphic(feature)] });
      const r = res.addFeatureResults?.[0];
      if (!r || r.error) throw new Error(r?.error?.message ?? "No se pudo guardar");
      try { localStorage.setItem("amv:fbLast", String(Date.now())); } catch { /* modo privado */ }
      box.classList.add("is-done");
      setTimeout(close, 3400);
    } catch (err) {
      console.error("[feedback]", err);
      box.classList.add("is-error");
      setTimeout(() => box.classList.remove("is-error"), 500);
      toast("No se pudo enviar tu opinión. Inténtalo de nuevo.");
    } finally {
      FB.sending = false;
      box.classList.remove("is-sending");
    }
  });
}
