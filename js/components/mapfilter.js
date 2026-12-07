/* =========================================================================
   mapfilter.js — Filtro de actividades en la escena compartido
   -------------------------------------------------------------------------
   · Buscar y Agenda filtran la capa de actividades (y con ella los
     marcadores agrupados) a través de este módulo.
   · El filtro se mantiene aunque se cierre el panel (en móvil se cierra
     la hoja para mirar el mapa): un chip en la escena indica cuántas
     actividades se muestran y permite volver a la lista o quitarlo.
   · Sólo hay un dueño a la vez: el último que filtra manda.
   ========================================================================= */
import { el, icon, nf } from "./dom.js";

const F = { ctx: null, lv: null, owner: null, chip: null };

async function layerView(ctx) {
  if (F.lv) return F.lv;
  F.lv = await ctx.view.whenLayerView(ctx.activitiesLayer).catch(() => null);
  return F.lv;
}

function chip(ctx) {
  if (F.chip) return F.chip;
  const host = document.getElementById("sceneContainer");
  const c = el("div", "mfilter", null, { role: "status", hidden: "" });
  const txt = el("button", "mfilter__txt", null, { type: "button", title: "Volver a la lista" });
  const close = el("button", "mfilter__x", null, { type: "button", "aria-label": "Quitar filtro" });
  close.append(icon("x"));
  txt.addEventListener("click", () => { if (F.owner?.panel) ctx.openPanel(F.owner.panel); });
  close.addEventListener("click", () => {
    const o = F.owner;
    clearMapFilter();
    o?.onClear?.();
  });
  c.append(txt, close);
  host.append(c);
  F.chip = { c, txt };
  return F.chip;
}

/**
 * Aplica un filtro por OBJECTID.
 * @param {object} ctx contexto del visor
 * @param {{source:string, oids:number[]|null, label?:string, panel?:string, onClear?:Function}} f
 */
export async function setMapFilter(ctx, f) {
  F.ctx = ctx;
  const lv = await layerView(ctx);
  if (!lv) return;
  if (!f.oids) { if (!F.owner || F.owner.source === f.source) clearMapFilter(); return; }
  F.owner = f;
  lv.filter = { objectIds: f.oids };
  const { c, txt } = chip(ctx);
  txt.replaceChildren(icon("filter"), el("b", null, nf.format(f.oids.length)), el("span", null, `actividad${f.oids.length === 1 ? "" : "es"}${f.label ? ` · ${f.label}` : ""}`));
  c.hidden = false;
  // Aviso local para el asistente (Tilo comenta los resultados sobre el mapa)
  window.dispatchEvent(new CustomEvent("amv:results", { detail: { source: f.source, oids: f.oids, label: f.label ?? "" } }));
}

export function clearMapFilter(source) {
  if (source && F.owner?.source !== source) return;
  if (F.lv) F.lv.filter = null;
  F.owner = null;
  if (F.chip) F.chip.c.hidden = true;
  window.dispatchEvent(new CustomEvent("amv:results", { detail: { source: null, oids: null } }));
}

