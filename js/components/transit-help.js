/* =========================================================================
   transit-help.js — «¿Cómo se calcula?» de Cómo llegar
   -------------------------------------------------------------------------
   Se desliza dentro del propio panel (como la ayuda de Descubre): qué es
   dato oficial, cómo se busca una forma de llegar, cómo se miden los
   caminos a pie y qué conviene tener en cuenta. Ilustraciones en CSS.
   ========================================================================= */
import { el, icon } from "./dom.js";

const STEPS = [
  {
    id: "datos", n: "1", title: "Datos oficiales del Consorcio",
    text: "Líneas, estaciones, accesos (con su horario y accesibilidad), paradas de autobús, bases de BiciMAD, aparcabicis y zonas tarifarias salen de los servicios ArcGIS del Consorcio Regional de Transportes de Madrid.",
    demo: '<div class="dh-bubble">Consorcio Regional de Transportes</div><div class="dh-chips"><i>Metro</i><i>Cercanías</i><i>Autobús EMT</i><i>BiciMAD</i></div>',
  },
  {
    id: "red", n: "2", title: "La red, tramo a tramo",
    text: "Sólo se calculan los medios que eliges en la primera pregunta, cada uno por separado (Metro con Metro Ligero, Cercanías y autobús EMT). Con el orden de paradas de cada línea, la longitud y la velocidad media de cada tramo se busca la forma de llegar con menor tiempo estimado, sumando una espera media y los transbordos. Si eliges varios y combinarlos es más rápido, aparece también «Combinado».",
    demo: '<svg class="dh-route" viewBox="0 0 220 90" aria-hidden="true"><circle class="dh-ring" cx="30" cy="60" r="10"/><path class="dh-path" d="M30 60 L90 30 L150 52 L196 24"/><circle class="dh-start" cx="30" cy="60" r="6"/><g class="dh-stops"><circle cx="90" cy="30" r="7"/><circle cx="150" cy="52" r="7"/><circle cx="196" cy="24" r="7"/></g></svg>',
  },
  {
    id: "calles", n: "3", title: "Caminos por las calles",
    text: "Los tramos a pie, en bici y en coche siguen el callejero TramosCalleMadrid (en coche sin sentidos de circulación ni tráfico). Si falta algún cruce (grandes avenidas), se sigue por las calles hasta donde se puede y el último tramo va directo.",
    demo: '<div class="dh-bars"><p><em>Hasta la estación</em><i style="--w:38%"></i></p><p><em>En la línea</em><i style="--w:92%"></i></p><p><em>Transbordo</em><i style="--w:22%"></i></p><p><em>Hasta la puerta</em><i style="--w:30%"></i></p></div>',
  },
  {
    id: "saber", n: "4", title: "Lo que conviene saber",
    text: "No se usan horarios ni incidencias en tiempo real: el tiempo es sólo un intervalo orientativo y no se recomienda una opción sobre otra. Para horarios y avisos, consulta los canales oficiales del Consorcio.",
    demo: '<div class="dh-limits"><span><b>⏱</b>Sin tiempo real</span><span><b>≈</b>Intervalo orientativo</span><span><b>◇</b>Datos abiertos</span></div>',
  },
];

export function openTransitHelp() {
  const panel = document.getElementById("sidePanel");
  panel.querySelector(".adetail")?.remove();
  const d = el("section", "adetail dhelp", null, { role: "dialog", "aria-label": "Cómo se calcula «Cómo llegar»" });
  const head = el("div", "adetail__head");
  const back = el("button", "adetail__back", null, { type: "button" });
  back.append(icon("chevron-left"), el("span", null, "Volver"));
  head.append(back);

  const body = el("div", "adetail__body dhelp__body");
  const hero = el("div", "dhelp__hero");
  hero.append(el("small", null, "Cómo llegar"), el("h3", null, "¿Cómo se calcula?"), el("p", null, "Distinguimos lo que es dato oficial de lo que es estimación. Así funciona:"));
  body.append(hero);
  const nav = el("div", "dhelp__nav");
  for (const s of STEPS) {
    const b = el("button", null, s.n, { type: "button", title: s.title });
    b.addEventListener("click", () => body.querySelector(`[data-step="${s.id}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" }));
    nav.append(b);
  }
  body.append(nav);
  for (const s of STEPS) {
    const card = el("article", "dhelp__step", null, { "data-step": s.id });
    const demo = el("div", "dhelp__demo", null, { "aria-hidden": "true" });
    demo.innerHTML = s.demo;
    const txt = el("div", "dhelp__txt");
    txt.append(el("span", "dhelp__n", s.n), el("strong", null, s.title), el("p", null, s.text));
    card.append(demo, txt);
    body.append(card);
  }
  d.append(head, body);
  panel.append(d);
  requestAnimationFrame(() => { d.classList.add("is-in"); body.scrollTop = 0; });
  const close = () => { d.classList.add("is-out"); setTimeout(() => d.remove(), 200); }; // fundido: sin desplazarse
  back.addEventListener("click", close);
  d.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
}
