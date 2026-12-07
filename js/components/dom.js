/* =========================================================================
   dom.js — Utilidades de interfaz compartidas por los componentes
   ========================================================================= */

/** Crea un elemento con clase, texto y atributos opcionales. */
export function el(tag, className, text, attrs) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null && text !== "") node.textContent = text;
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v === true) node.setAttribute(k, "");
    else if (v !== false && v != null) node.setAttribute(k, String(v));
  }
  return node;
}

/** Icono de Calcite. */
export function icon(name, scale = "s") {
  const i = document.createElement("calcite-icon");
  i.icon = name;
  i.scale = scale;
  i.setAttribute("aria-hidden", "true");
  return i;
}

/** Botón icono cuadrado. */
export function iconButton(name, label, className = "icon-btn") {
  const b = el("button", className, null, { type: "button", "aria-label": label, title: label });
  b.append(icon(name));
  return b;
}

/**
 * Ejecuta un repintado conservando la posición de scroll del contenedor:
 * al vaciar y volver a llenar un bloque, el navegador saltaría al principio.
 */
export function keepScroll(node, fn) {
  let sc = node;
  while (sc && !(sc.scrollHeight > sc.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
  const y = sc?.scrollTop ?? 0;
  const out = fn();
  if (sc && y) {
    sc.scrollTop = y;
    requestAnimationFrame(() => { if (Math.abs(sc.scrollTop - y) > 1) sc.scrollTop = y; });
  }
  return out;
}

/**
 * Navegación por pasos, igual en todo el visor: ‹ [ 2 / 5 · texto ] ›.
 * onPrev / onNext nulos dejan la flecha desactivada.
 */
export function stepNav({ pos, total, text = "", onPrev = null, onNext = null, prevLabel = "Anterior", nextLabel = "Siguiente" }) {
  const nav = el("div", "stepnav", null, { role: "group", "aria-label": `${text} ${pos} de ${total}`.trim() });
  const arrow = (ic, label, fn) => {
    const b = el("button", "stepnav__btn", null, { type: "button", "aria-label": label, title: label });
    b.append(icon(ic));
    if (fn) b.addEventListener("click", fn); else b.disabled = true;
    return b;
  };
  const lbl = el("div", "stepnav__lbl");
  lbl.append(el("b", null, `${pos} / ${total}`), el("span", null, text));
  nav.append(arrow("chevron-left", prevLabel, onPrev), lbl, arrow("chevron-right", nextLabel, onNext));
  return nav;
}

/** Interruptor (checkbox estilizado). */
export function toggleSwitch(checked, label, onChange) {
  const wrap = el("label", "switch", null, { title: label });
  const input = el("input", null, null, { type: "checkbox", "aria-label": label });
  input.checked = !!checked;
  input.addEventListener("change", () => onChange(input.checked));
  wrap.append(input, el("span", "switch__track"));
  wrap.input = input;
  return wrap;
}

/** Deslizador con relleno y valor en %. */
export function rangeSlider(value, label, onInput) {
  const wrap = el("div", "range");
  const input = el("input", null, null, { type: "range", min: 0, max: 100, step: 1, "aria-label": label });
  const out = el("output", "range__value");
  const paint = (v) => { wrap.style.setProperty("--p", `${v}%`); out.textContent = `${v}%`; };
  input.value = Math.round(value);
  paint(input.value);
  input.addEventListener("input", () => { paint(input.value); onInput(Number(input.value) / 100); });
  wrap.append(input, out);
  wrap.set = (v) => { input.value = Math.round(v); paint(input.value); };
  // Dentro de tarjetas arrastrables (orden de capas), arrastrar el deslizador
  // no debe iniciar el arrastre de la tarjeta: se desactiva mientras se usa.
  wrap.addEventListener("pointerdown", (e) => {
    e.stopPropagation();
    const card = wrap.closest('[draggable="true"]');
    if (!card) return;
    card.draggable = false;
    window.addEventListener("pointerup", () => { card.draggable = true; }, { once: true });
    window.addEventListener("pointercancel", () => { card.draggable = true; }, { once: true });
  });
  wrap.addEventListener("dragstart", (e) => { e.preventDefault(); e.stopPropagation(); });
  return wrap;
}

/** Pestañas con indicador deslizante. Devuelve { root, panes, select }. */
export function tabs(defs, onChange) {
  const root = el("div", "tabs");
  const bar = el("div", "tabs__bar", null, { role: "tablist" });
  const ink = el("span", "tabs__ink");
  const panes = {};
  const buttons = {};
  for (const d of defs) {
    const b = el("button", "tabs__tab", null, { type: "button", role: "tab", "data-tab": d.id });
    if (d.icon) b.append(icon(d.icon));
    b.append(el("span", null, d.title));
    bar.append(b);
    buttons[d.id] = b;
    panes[d.id] = el("div", "tabs__pane", null, { role: "tabpanel" });
  }
  bar.append(ink);
  root.append(bar, ...Object.values(panes));
  const select = (id) => {
    for (const d of defs) {
      const on = d.id === id;
      buttons[d.id].setAttribute("aria-selected", String(on));
      panes[d.id].hidden = !on;
    }
    requestAnimationFrame(() => {
      const b = buttons[id];
      ink.style.transform = `translateX(${b.offsetLeft}px)`;
      ink.style.width = `${b.offsetWidth}px`;
    });
    onChange?.(id);
  };
  bar.addEventListener("click", (e) => {
    const b = e.target.closest("[data-tab]");
    if (b) select(b.dataset.tab);
  });
  return { root, panes, select };
}

/** Chips de filtro (selección única). */
export function chips(defs, active, onChange) {
  const root = el("div", "chips", null, { role: "radiogroup" });
  const render = (current) => {
    root.replaceChildren(...defs.map((d) => {
      const b = el("button", "chip-btn", null, { type: "button", role: "radio", "aria-checked": String(d.id === current), "data-id": d.id });
      b.append(el("span", null, d.title));
      if (d.count != null) b.append(el("span", "chip-btn__count", String(d.count)));
      return b;
    }));
  };
  render(active);
  root.addEventListener("click", (e) => {
    const b = e.target.closest("[data-id]");
    if (!b) return;
    render(b.dataset.id);
    onChange(b.dataset.id);
  });
  root.update = (newDefs, current) => { defs = newDefs; render(current); };
  return root;
}

/** Mensaje flotante breve. */
let toastTimer = 0;
export function toast(message) {
  const t = document.getElementById("toast");
  if (!t) return;
  t.textContent = message;
  t.hidden = false;
  t.classList.remove("is-out");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    t.classList.add("is-out");
    setTimeout(() => (t.hidden = true), 300);
  }, 2400);
}

export const nf = new Intl.NumberFormat("es-ES");

/** Normaliza texto para búsquedas (minúsculas, sin acentos). */
export const norm = (s) => (s ?? "").toString().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

/** Esqueleto de carga. */
export function skeleton(lines = 3) {
  const s = el("div", "skeleton");
  for (let i = 0; i < lines; i++) s.append(el("span"));
  return s;
}

// -------------------------------------------------------------------------
// Formularios de herramientas: mismo criterio en todos los paneles
//   · etiqueta encima de cada control
//   · campos en rejilla (dos columnas cuando caben; "full" ocupa toda la fila)
//   · barra de acciones al pie (interruptores y botones)
// -------------------------------------------------------------------------
export function formField(label, control, { full = false } = {}) {
  const f = el("div", `an-field${full ? " an-field--full" : ""}`);
  f.append(el("span", "an-filters__label", label), ...(Array.isArray(control) ? control : [control]));
  return f;
}
export function formPanel(fields, actions = []) {
  const box = el("div", "an-filters an-filters--form");
  const grid = el("div", "an-filters__grid");
  grid.append(...fields);
  box.append(grid);
  if (actions.length) {
    const bar = el("div", "an-filters__actions");
    bar.append(...actions);
    box.append(bar);
  }
  return box;
}
