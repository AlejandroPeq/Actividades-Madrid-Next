/* =========================================================================
   discover-help.js — «¿Cómo funciona?» de Descubre qué hacer
   -------------------------------------------------------------------------
   Explica la lógica de las recomendaciones dentro del propio panel (se
   desliza sobre el contenido: no abre ventanas nuevas). Cinco pasos con
   ilustraciones animadas en CSS: entender la petición (IA o intérprete
   local), filtrar candidatas, puntuarlas, encadenar la ruta y límites.
   ========================================================================= */
import { el, icon } from "./dom.js";
import { aiStatus } from "./ai.js";

const STEPS = [
  {
    id: "entender", n: "1", title: "Entiende lo que pides",
    text: "Tu frase (o la tarjeta que pulses) se traduce en criterios: día, con quién vas, qué te apetece, presupuesto, franja horaria, barrio y temporada.",
    demo: '<div class="dh-bubble"><span class="dh-type">gratis con niños el sábado</span></div><div class="dh-chips"><i>sábado</i><i>gratis</i><i>con niños</i></div>',
  },
  {
    id: "filtrar", n: "2", title: "Filtra las candidatas",
    text: "Sólo entran actividades reales que ocurren ese día, encajan con el presupuesto y el público, están en la zona visible (si la tienes activada) y, en fechas señaladas, pertenecen a la temporada.",
    demo: '<div class="dh-funnel"><span></span>' + Array.from({ length: 10 }, (_, i) => `<b style="--i:${i}"></b>`).join("") + "</div>",
  },
  {
    id: "puntuar", n: "3", title: "Las puntúa",
    text: "Cada candidata suma puntos por lo que la hace atractiva ese día: gratis, últimos días, empieza ese día, tiene hora concreta, encaja con tus gustos, tu franja o tu barrio.",
    demo: '<div class="dh-bars"><p><em>Gratis</em><i style="--w:55%"></i></p><p><em>Últimos días</em><i style="--w:70%"></i></p><p><em>Empieza ese día</em><i style="--w:45%"></i></p><p><em>Tus gustos</em><i style="--w:95%"></i></p></div>',
  },
  {
    id: "ruta", n: "4", title: "Encadena la ruta",
    text: "Desde el punto de salida elige parada a parada la mejor puntuación menos la distancia: hasta 2 km a pie (6 km en transporte), sin repetir espacio y respetando horarios (≈ 1 h 30 por parada).",
    demo: '<svg class="dh-route" viewBox="0 0 220 90" aria-hidden="true"><circle class="dh-ring" cx="30" cy="60" r="10"/><path class="dh-path" d="M30 60 L90 30 L150 52 L196 24"/><circle class="dh-start" cx="30" cy="60" r="6"/><g class="dh-stops"><circle cx="90" cy="30" r="7"/><circle cx="150" cy="52" r="7"/><circle cx="196" cy="24" r="7"/></g></svg>',
  },
  {
    id: "limites", n: "5", title: "Lo que conviene saber",
    text: "Las distancias son en línea recta (el tiempo se estima con un margen), sólo se usa la hora de inicio publicada y los datos se muestran tal como los publica el Ayuntamiento de Madrid. «Otra propuesta» explora alternativas.",
    demo: '<div class="dh-limits"><span><b>↗</b>Línea recta</span><span><b>⏱</b>Hora de inicio</span><span><b>◇</b>Datos abiertos</span></div>',
  },
];

export async function openDiscoverHelp(ctx, focus = null) {
  const panel = document.getElementById("sidePanel");
  panel.querySelector(".adetail")?.remove();
  const d = el("section", "adetail dhelp", null, { role: "dialog", "aria-label": "Cómo funciona Descubre qué hacer" });
  const head = el("div", "adetail__head");
  const back = el("button", "adetail__back", null, { type: "button" });
  back.append(icon("chevron-left"), el("span", null, "Volver"));
  head.append(back);

  const body = el("div", "adetail__body dhelp__body");
  const hero = el("div", "dhelp__hero");
  hero.append(el("small", null, "Descubre qué hacer"), el("h3", null, "¿Cómo elegimos tu plan?"), el("p", null, "La ruta se calcula siempre con actividades reales de los datos abiertos del Ayuntamiento de Madrid. Así funciona:"));
  body.append(hero);

  // Índice rápido (saltar a un paso)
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

  // Inteligencia artificial: cuándo se usa y qué se envía
  const st = await aiStatus(ctx);
  const ai = el("article", `dhelp__ai${st.ok ? " is-on" : ""}`);
  const lanes = el("div", "dh-lanes", null, { "aria-hidden": "true" });
  lanes.innerHTML = `<div class="dh-lane"><span class="dh-dot"></span><b>Sin sesión</b><small>Intérprete local por palabras clave</small></div>
    <div class="dh-lane is-ai"><span class="dh-spark"></span><b>Con sesión de ArcGIS</b><small>Modelo de IA alojado en ArcGIS</small></div>`;
  const aitxt = el("div", "dhelp__txt");
  aitxt.append(
    el("span", "dhelp__n", "IA"),
    el("strong", null, "Inteligencia artificial"),
    el("p", null, "Al iniciar sesión, «Pídelo con tus palabras» usa un modelo de lenguaje alojado en ArcGIS (servicios de IA de tu organización) para entender tu petición y redactar la presentación del plan. Sin sesión, un intérprete local hace esa parte."),
    el("p", null, "La IA no elige ni inventa actividades: la ruta siempre sale de los datos. Sólo se envía el texto que escribes y, para la presentación, el título, hora y lugar de las paradas propuestas."),
    el("span", `dhelp__state${st.ok ? " is-on" : ""}`, st.ok ? `Ahora: ${st.label}` : `Ahora: modo automático${st.reason ? ` · ${st.reason}` : ""}`),
  );
  ai.append(lanes, aitxt);
  body.append(ai);

  d.append(head, body);
  panel.append(d);
  requestAnimationFrame(() => {
    d.classList.add("is-in");
    body.scrollTop = 0; // siempre desde el principio
    if (focus) body.querySelector(`[data-step="${focus}"]`)?.scrollIntoView({ block: "start" });
  });
  const close = () => { d.classList.add("is-out"); setTimeout(() => d.remove(), 200); }; // fundido: sin desplazarse
  back.addEventListener("click", close);
  d.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
}
