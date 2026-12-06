/* =========================================================================
   scenecontrols.js — Controles de navegación sobre la escena
   -------------------------------------------------------------------------
   Bloque flotante y achaflanado con la estética del visor (sin widgets):
   · Acercar / alejar
   · Brújula: la aguja gira con la cámara; al pulsarla mira al norte
   · Vista cenital ↔ perspectiva 3D
   · Vista inicial
   · Mi ubicación (geolocalización del navegador; no se guarda ni se envía)
   Configurable en conf.ui.sceneControls.
   ========================================================================= */
import { el, icon, toast } from "./dom.js";

const ALL = ["zoom", "compass", "tilt", "home", "locate", "feedback"];

export async function initSceneControls(ctx) {
  const view = ctx.view;
  const list = ctx.conf.ui?.sceneControls ?? ALL;
  const host = document.getElementById("sceneContainer");
  if (!host || !list.length) return;
  const reactiveUtils = await $arcgis.import("@arcgis/core/core/reactiveUtils.js");
  const home = (ctx.map.initialViewProperties?.viewpoint ?? view.viewpoint)?.clone?.();
  const dur = { duration: 450, easing: "out-cubic" };

  const box = el("div", "scnav", null, { role: "toolbar", "aria-label": "Navegación de la escena", "aria-orientation": "vertical" });
  const btn = (id, ic, label, onClick) => {
    const b = el("button", `scnav__btn scnav__btn--${id}`, null, { type: "button", "aria-label": label, "data-tip": label });
    if (typeof ic === "string") b.append(icon(ic, "m")); else b.append(ic);
    b.addEventListener("click", onClick);
    return b;
  };
  const group = (...items) => { const g = el("div", "scnav__group"); g.append(...items); box.append(g); return g; };

  if (list.includes("zoom")) {
    group(
      btn("in", "plus", "Acercar", () => view.goTo({ zoom: view.zoom + 1 }, dur).catch(() => {})),
      btn("out", "minus", "Alejar", () => view.goTo({ zoom: view.zoom - 1 }, dur).catch(() => {})),
    );
  }

  const nav = [];
  if (list.includes("compass")) {
    const needle = el("span", "scnav__needle");
    needle.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 2 L15.5 12 L12 10.8 L8.5 12 Z" class="n"/><path d="M12 22 L8.5 12 L12 13.2 L15.5 12 Z" class="s"/><circle cx="12" cy="12" r="1.6" class="c"/></svg>';
    const b = btn("compass", needle, "Orientar al norte", () => view.goTo({ heading: 0 }, dur).catch(() => {}));
    reactiveUtils.watch(() => view.camera?.heading, (h) => {
      needle.style.transform = `rotate(${-(h ?? 0)}deg)`;
      b.classList.toggle("is-off-north", Math.abs((((h ?? 0) + 180) % 360) - 180) > 1);
    }, { initial: true });
    nav.push(b);
  }
  if (list.includes("tilt")) {
    const b = btn("tilt", "layer-3d", "Vista cenital / 3D", () => {
      const flat = view.camera.tilt < 15;
      view.goTo({ tilt: flat ? 60 : 0 }, { duration: 700 }).catch(() => {});
    });
    const label = el("b", "scnav__tag");
    b.append(label);
    reactiveUtils.watch(() => view.camera?.tilt, (t) => {
      const flat = (t ?? 0) < 15;
      label.textContent = flat ? "2D" : "3D";
      b.dataset.tip = flat ? "Ver en perspectiva 3D" : "Vista cenital (2D)";
      b.setAttribute("aria-label", b.dataset.tip);
    }, { initial: true });
    nav.push(b);
  }
  if (nav.length) group(...nav);

  const extra = [];
  if (list.includes("home") && home) extra.push(btn("home", "home", "Vista inicial", () => view.goTo(home, { duration: 1200 }).catch(() => {})));
  if (list.includes("locate") && navigator.geolocation) {
    const b = btn("locate", "gps-on", "Mi ubicación", () => {
      b.classList.add("is-busy");
      navigator.geolocation.getCurrentPosition((p) => {
        b.classList.remove("is-busy");
        view.goTo({ target: [p.coords.longitude, p.coords.latitude], zoom: 16, tilt: 55 }, { duration: 1400 }).catch(() => {});
      }, () => { b.classList.remove("is-busy"); toast("No se pudo obtener tu ubicación"); }, { enableHighAccuracy: true, timeout: 10000 });
    });
    extra.push(b);
  }
  if (extra.length) group(...extra);
  // Opinión rápida: siempre a mano, también en móvil
  if (list.includes("feedback")) {
    const b = btn("feedback", "speech-bubble-social", "Tu opinión", async () => (await import("./feedback.js")).openFeedback(ctx));
    b.append(el("i", "scnav__dot", null, { "aria-hidden": "true" }));
    group(b).classList.add("scnav__group--fb");
  }

  host.append(box);
  requestAnimationFrame(() => box.classList.add("is-in"));
}
