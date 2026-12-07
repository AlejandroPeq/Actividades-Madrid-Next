/* =========================================================================
   guide.js — Guía interactiva paso a paso
   -------------------------------------------------------------------------
   · Foco (spotlight) que se desliza hasta cada control.
   · Cursor animado que viaja hasta el control y "pulsa" con una onda,
     en bucle mientras el paso está activo.
   · Tarjeta con progreso y navegación (botones o ← → Esc).
   · En móvil la tarjeta es grande y cada paso muestra el proceso animado
     en un teléfono en miniatura, con sus pasos numerados.
   · Se lanza sola en la primera visita y desde Ayuda → Guía interactiva.
   ========================================================================= */
import { el, icon } from "./dom.js";
import { tiloSvg, tiloAvatar } from "./tilo.js";
import { badgeSvg } from "./beacons.js";

const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Guía para móvil, en el orden en que se usa el visor: moverse, tocar una
 * actividad, la hoja inferior, las cinco herramientas de la barra (de
 * izquierda a derecha), cómo llegar y los controles de la escena.
 * Cada paso lleva una demostración animada del proceso (un teléfono en miniatura).
 */
function mobileSteps(ctx) {
  const close = () => ctx.openPanel(null);
  const tab = (id) => `#mobileTabs [data-tool="${id}"]`;
  return [
    { section: "Empezar", title: "Hola, soy Tilo", text: "Tu guía en Actividades Madrid. Te enseño lo esencial en un minuto y, cuando actives tu ubicación, te avisaré de lo que tengas cerca. Avanza con «Siguiente» o salta a cualquier paso desde el índice.", demo: "tilo", before: close },
    { section: "Empezar", title: "Muévete por la ciudad", text: "Con los dedos, como en cualquier mapa del móvil.", demo: "m-touch", before: close },
    { section: "Empezar", title: "Cómo leer el mapa", text: "Cada símbolo es un lugar con actividades. Te cuento qué significan su forma, su número y su color.", demo: "symbols", before: close },
    { section: "Empezar", title: "Toca una actividad", text: "Al tocar un símbolo, la ficha se abre abajo y el mapa se centra en planta con los nombres de las calles.", demo: "m-marker", before: close },
    { section: "Empezar", title: "La hoja inferior", text: "Todo se abre en una hoja que puedes arrastrar con el dedo. Arriba a la derecha tiene los botones de ampliar o reducir y de cerrar.", demo: "m-sheet", before: close },
    { section: "Herramientas", target: tab("discover"), title: "Descubre", text: "Te proponemos un plan con actividades reales de ese día, ordenadas por horario y cercanía.", anim: "pulse", demo: "m-discover", before: close },
    { section: "Herramientas", target: tab("search"), title: "Buscar", text: "Los filtros (cuándo, dónde, temática, precio y horario) son los mismos en todas las herramientas.", anim: "pulse", demo: "m-search", before: close },
    { section: "Herramientas", target: tab("calendar"), title: "Agenda", text: "El día que elijas queda como filtro común: también lo verás en Buscar.", anim: "pulse", demo: "m-calendar", before: close },
    { section: "Herramientas", target: tab("weather"), title: "Tiempo", text: "La previsión de Madrid por horas y por días, emulada sobre la ciudad.", anim: "pulse", demo: "m-weather", before: close },
    { section: "Herramientas", target: "#btnFavs", title: "Marcados", text: "Pulsa el marcador con «+» de cualquier actividad para guardarla. Arriba, en el icono de marcadores, tendrás tu itinerario: ordenado por cercanía, con el transporte y lo que hay cerca de cada parada. Se borra al cerrar la pestaña.", anim: "pulse", demo: "m-marks", before: close },
    { section: "Llegar", title: "Cómo llegar", text: "Desde la ficha de cualquier actividad. Los tiempos son orientativos.", demo: "m-route", before: close },
    { section: "Llegar", target: ".scnav", title: "Controles de la escena", text: "A la derecha del mapa: acercar y alejar, brújula, 2D o 3D, vista inicial, tu ubicación y tu opinión. Al activar tu ubicación te digo qué actividades tienes cerca. El modo claro o noche está arriba, en la cabecera.", anim: "pulse", demo: "m-tools", before: close },
    { section: "Llegar", target: tab("guide"), title: "¡Listo!", text: "No te dejo solo: seguiré contigo durante toda la visita. Activa «Mi ubicación» y mi radar de actividades te dirá qué tienes cerca. Vuelve a esta ayuda cuando quieras desde aquí.", anim: "pulse", demo: "radar", before: close },
  ];
}

function steps(ctx) {
  if (ctx.isMobile?.()) return mobileSteps(ctx);
  const dock = ctx.dock;
  const open = (id) => () => ctx.openPanel(id);
  return [
    // 1 · Lo básico: escena, marcadores, barra y panel
    { section: "Empezar", title: "Hola, soy Tilo", text: "Tu guía en el visor 3D. Cuando actives tu ubicación te avisaré de lo que tengas cerca. Te enseño a manejarlo en un minuto. Avanza con los botones o con ← →, o salta a cualquier paso desde el índice.", demo: "tilo" },
    { section: "Empezar", title: "Muévete por la escena", text: "Arrastra para desplazarte, arrastra con el botón derecho para girar e inclinar, y usa la rueda para acercarte.", demo: "navigate", before: () => dock.closeAll() },
    { section: "Empezar", title: "Cómo leer el mapa", text: "Cada símbolo es un lugar con actividades. Te cuento qué significan su forma, su número y su color.", demo: "symbols", before: () => dock.closeAll() },
    { section: "Empezar", title: "Abre una actividad", text: "Haz clic en un símbolo para ver la ficha de ese lugar y recorrer sus actividades; con la chincheta la anclas arriba a la derecha.", demo: "popup" },
    { section: "Empezar", target: "#toolDock", title: "La barra de herramientas", text: "Todo se maneja desde aquí: Descubre, Escena 3D, El tiempo, Analizar (Indicadores y Smart Mapping) y Ayuda.", anim: "pulse", demo: "dock", before: () => dock.closeAll() },
    { section: "Empezar", target: "#sidePanel", title: "El panel lateral", text: "Las herramientas se abren aquí, en blanco para leer mejor. » lo amplía, « lo devuelve a su tamaño y la X lo cierra.", anim: "pulse", demo: "layers", before: async () => { dock.closeAll(); await ctx.openPanel("layers"); } },
    // 2 · Encontrar planes y actividades
    { section: "Encontrar", target: ".dock__cta", title: "Descubre qué hacer", text: "Escribe lo que te apetece, elige un plan rápido o una fecha señalada, y te proponemos una ruta con actividades reales de ese día, ordenadas por horario y cercanía. «¿Por qué estas paradas?» te explica el criterio.", anim: "click", demo: "discover", before: () => dock.closeAll() },
    { section: "Encontrar", target: ".search-trigger", title: "Busca actividades", text: "Pulsa aquí (o /) y escribe. Los resultados se reflejan en el mapa y la cámara los encuadra.", anim: "click", demo: "search", before: () => dock.closeAll() },
    { section: "Encontrar", target: "#btnCalendar", title: "Calendario", text: "Pulsa la fecha de la cabecera: el río del tiempo, el mes que brilla según la actividad y la agenda del día. Reproducir muestra la ciudad cambiar día a día.", anim: "click", demo: "calendar", before: () => dock.closeAll() },
    { section: "Encontrar", target: "#btnFavs", title: "Marcados", text: "Pulsa el marcador con «+» de cualquier actividad para guardarla. Arriba, en el icono de marcadores, tendrás tu itinerario: ordenado por cercanía, con el transporte y lo que hay cerca de cada parada. Se borra al cerrar la pestaña.", anim: "pulse", demo: "m-marks" },
    { section: "Encontrar", title: "Filtros comunes", text: "Buscar, Calendario, Indicadores y Smart Mapping comparten los mismos filtros: lo que elijas en uno se aplica en todos. En «Ámbito» puedes elegir varios distritos, barrios o secciones, o dibujar un área; con «Seleccionar en la escena» los pulsas o rodeas directamente en el mapa.", demo: "filters", before: () => dock.closeAll() },
    { section: "Cómo llegar", title: "Cómo llegar · dos preguntas", text: "En la ficha de cada actividad pulsa «Cómo llegar». Como en Descubre, te hacemos dos preguntas: con qué medios quieres moverte (Metro, Cercanías, Autobús EMT, BiciMAD o Coche; puedes elegir varios) y desde dónde sales (tu ubicación, una estación o un punto que pulses en la escena). Recordamos tus respuestas para la próxima vez.", demo: "trquiz", before: () => dock.closeAll() },
    { section: "Cómo llegar", title: "Compara y sigue la ruta", text: "Debajo aparece una fila por medio con su tiempo orientativo y una barra a escala: a pie (punteado), esperas (gris) y cada línea con su color. Si combinar medios es más rápido, verás también «Combinado». Elige una fila para ver su itinerario y pulsa cualquier tramo para destacarlo en la escena. Arriba puedes cambiar los medios o la salida sin empezar de cero.", demo: "trcompare", before: () => dock.closeAll() },
    { section: "Cómo llegar", title: "Transporte cercano", text: "La segunda pestaña reúne lo que hay alrededor de la actividad, agrupado por medio (Metro, Cercanías, Bus EMT, Interurbano, BiciMAD) con cuántas hay y a qué distancia está la más cercana. Abre sólo el bloque que te interese y pulsa una estación o parada: verás sus líneas, el acceso y el camino por las calles hasta la actividad. Datos del Consorcio Regional de Transportes.", demo: "trnear", before: () => dock.closeAll() },
    // 3 · La escena
    { section: "Escena 3D", target: '[data-tool="layers"]', title: "Capas, mapas base y leyenda", text: "Pulsa «Escena 3D»: ordena las capas arrastrándolas y ajusta su transparencia, cambia el mapa base (con sesión, también Google Photorealistic 3D) y consulta la leyenda.", anim: "click", demo: "layers", before: () => dock.closeAll() },
    { section: "Escena 3D", target: '[data-tool="weather"]', title: "El tiempo", text: "La escena emula el tiempo real de Madrid: sol, nubes, lluvia, nieve o niebla, y el viento como estelas en su dirección. Aquí tienes la previsión por horas y días; pulsa una hora para verla en la ciudad.", anim: "click", demo: "weather", before: () => dock.closeAll() },
    { section: "Escena 3D", target: ".scnav", title: "Controles de la escena", text: "Arriba a la derecha: acercar y alejar, brújula, vista cenital o 3D, vista inicial, tu ubicación y el botón para darnos tu opinión.", anim: "pulse", before: () => dock.closeAll() },
    // 4 · Analizar
    { section: "Analizar", target: '[data-tool="analysis"]', title: "Indicadores", text: "Cifras y gráficos de las actividades filtradas. Selecciona una celda del calendario de calor y sus actividades se destacan en la escena; exporta la selección a CSV.", anim: "click", demo: "heat", before: () => dock.toggle("Analizar", true) },
    { section: "Analizar", target: '[data-tool="viz"]', title: "Smart Mapping", text: "Con los filtros comunes arriba, elige cómo representar las actividades: marcadores, columnas 3D, mapa de calor o zonas 3D por distrito, barrio o sección.", anim: "click", demo: "columns", before: () => dock.toggle("Analizar", true) },
    { section: "Analizar", target: '[data-tool="viz"]', title: "Red Viva", text: "Pestaña de Smart Mapping: una red de partículas cuya altura muestra dónde se concentran las actividades. Se genera sobre el ámbito de los filtros (elige un barrio y la malla se calcula para él) y puedes ajustar altura, suavizado, estilo, paleta y animación.", anim: "click", demo: "mesh", before: () => dock.toggle("Analizar", true) },
    // 5 · Más
    { section: "Más", target: "#btnCommand", title: "Paleta de comandos", text: "Ctrl K abre cualquier panel, herramienta o distrito al instante.", anim: "click", before: () => dock.closeAll() },
    { section: "Más", target: "#authSlot", title: "Tu sesión", text: "Inicia sesión con ArcGIS para acceder al contenido de tu organización, a Google 3D y a la IA de ArcGIS en Descubre.", anim: "pulse" },
    { section: "Más", title: "¡Listo!", text: "No te dejo solo: seguiré contigo durante toda la visita. Activa «Mi ubicación» y mi radar de actividades te dirá qué tienes cerca. Repite la guía cuando quieras desde Ayuda → Cómo se usa o con la tecla G.", demo: "radar", before: () => dock.closeAll() },
  ];
}

/**
 * Animaciones en lienzo que imitan lo que se ve en la escena:
 *  · mesh: la malla de Red Viva (nodos + líneas, cumbres que respiran y una onda)
 *  · columns: columnas 3D de Smart Mapping que crecen sobre el plano
 * Vista en perspectiva oblicua que gira despacio. Sólo se anima mientras está en pantalla.
 */
function canvasDemo(kind) {
  const d = el("div", `gdemo gdemo--${kind}`, null, { "aria-hidden": "true" });
  const cv = el("canvas", "gd-canvas");
  d.append(cv);
  const g = cv.getContext("2d");
  const lerp = (a, b, t) => a + (b - a) * t;
  const mix = (c1, c2, t) => c1.map((v, i) => Math.round(lerp(v, c2[i], t)));
  const TEAL = [60, 242, 196], BLUE = [110, 155, 255], WHITE = [242, 255, 255];
  const ramp = (h) => (h < 0.5 ? mix(TEAL, BLUE, h * 2) : mix(BLUE, WHITE, (h - 0.5) * 2));
  const peaks = [[-0.35, -0.2, 1, 0.22], [0.3, 0.25, 0.75, 0.18], [0.45, -0.4, 0.5, 0.15], [-0.25, 0.45, 0.4, 0.14]];
  const cols = [[-0.55, -0.4, 0.55], [-0.15, -0.5, 0.35], [0.3, -0.35, 0.8], [-0.45, 0.05, 0.45], [0.05, 0.0, 1], [0.5, 0.1, 0.6], [-0.3, 0.45, 0.3], [0.2, 0.45, 0.7], [0.6, 0.5, 0.4]];
  let W = 0, H = 0, t0 = performance.now();

  function size() {
    const r = d.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1);
    W = r.width; H = r.height;
    cv.width = Math.max(1, W * dpr); cv.height = Math.max(1, H * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  // Proyección: giro lento + inclinación de cámara
  function proj(x, y, z, yaw) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const xr = x * c - y * s, yr = x * s + y * c;
    const S = Math.min(W * 0.5, H * 0.95);
    return [W / 2 + xr * S, H * 0.6 + yr * S * 0.42 - z * S * 0.55, yr];
  }

  function mesh(t, yaw) {
    const N = 26;
    const h = (x, y) => {
      let v = 0;
      for (const [px, py, a, sg] of peaks) v += a * Math.exp(-((x - px) ** 2 + (y - py) ** 2) / (2 * sg * sg));
      v *= 1 + 0.07 * Math.sin(t * 1.25 + x * 3 + y * 2);                       // respiración
      const ring = (t * 0.45) % 1.6, dd = Math.hypot(x, y);
      v += 0.08 * (0.3 + v) * Math.exp(-((dd - ring) ** 2) / 0.006);           // onda
      return Math.min(1.2, v);
    };
    const P = [];
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const x = -1 + (2 * i) / (N - 1), y = -1 + (2 * j) / (N - 1), z = h(x, y) * Math.min(1, t / 1.6);
      P.push([...proj(x * 0.95, y * 0.95, z * 0.55, yaw), Math.min(1, z)]);
    }
    g.globalCompositeOperation = "lighter";
    g.lineWidth = 1;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const a = P[j * N + i];
      for (const b of [i < N - 1 ? P[j * N + i + 1] : null, j < N - 1 ? P[(j + 1) * N + i] : null]) {
        if (!b) continue;
        const hv = (a[3] + b[3]) / 2, c = ramp(hv);
        g.strokeStyle = `rgba(${c},${0.06 + 0.5 * hv})`;
        g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
      }
    }
    for (const p of P) {
      const hv = p[3], c = ramp(hv), r = 0.6 + 2.2 * hv;
      g.fillStyle = `rgba(${c},${0.18 + 0.8 * hv})`;
      g.beginPath(); g.arc(p[0], p[1], r, 0, 6.283); g.fill();
    }
    g.globalCompositeOperation = "source-over";
  }

  function columns(t, yaw) {
    // Plano con rejilla tenue
    g.strokeStyle = "rgba(255,255,255,.07)";
    for (let k = -1; k <= 1.001; k += 0.25) {
      let a = proj(k, -1, 0, yaw), b = proj(k, 1, 0, yaw);
      g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
      a = proj(-1, k, 0, yaw); b = proj(1, k, 0, yaw);
      g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
    }
    const cyc = (t % 5) / 5; // crece, se mantiene y vuelve a crecer
    const grow = cyc < 0.35 ? 1 - Math.pow(1 - cyc / 0.35, 3) : cyc > 0.9 ? 1 - (cyc - 0.9) / 0.1 : 1;
    const w = 0.07;
    const list = cols.map(([x, y, v], k) => {
      const gk = Math.max(0, Math.min(1, grow * 1.25 - k * 0.03));
      return { x, y, v, z: v * 0.9 * gk, depth: proj(x, y, 0, yaw)[2] };
    }).sort((a, b) => a.depth - b.depth);
    for (const c of list) {
      const corners = [[-w, -w], [w, -w], [w, w], [-w, w]].map(([dx, dy]) => [c.x + dx, c.y + dy]);
      const base = corners.map(([x, y]) => proj(x, y, 0, yaw));
      const top = corners.map(([x, y]) => proj(x, y, c.z, yaw));
      const col = ramp(c.v);
      // Caras laterales (las más cercanas al final) y tapa
      const faces = [0, 1, 2, 3].map((k) => ({ k, d: (base[k][2] + base[(k + 1) % 4][2]) / 2 })).sort((a, b) => a.d - b.d);
      for (const { k } of faces) {
        const n = (k + 1) % 4, shade = 0.45 + 0.3 * (k % 2);
        g.fillStyle = `rgba(${mix(col, [10, 18, 32], 1 - shade)},.95)`;
        g.beginPath(); g.moveTo(base[k][0], base[k][1]); g.lineTo(base[n][0], base[n][1]); g.lineTo(top[n][0], top[n][1]); g.lineTo(top[k][0], top[k][1]); g.closePath(); g.fill();
      }
      g.fillStyle = `rgb(${col})`;
      g.beginPath(); top.forEach(([x, y], k) => (k ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.fill();
      g.shadowColor = `rgba(${col},.8)`; g.shadowBlur = 8; g.fill(); g.shadowBlur = 0;
    }
  }

  function frame(now) {
    if (!d.isConnected) return; // la guía cambió de paso: se detiene
    if (!W || d.getBoundingClientRect().width !== W) size();
    const t = (now - t0) / 1000;
    g.clearRect(0, 0, W, H);
    const yaw = -0.5 + Math.sin(t * 0.18) * 0.35;
    (kind === "mesh" ? mesh : columns)(t, yaw);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame((n) => { t0 = n; requestAnimationFrame(frame); });
  return d;
}

/**
 * Demostraciones para móvil: un teléfono en miniatura que reproduce el proceso
 * (dedo, hoja inferior, mapa) y, al lado, los pasos numerados que se van
 * iluminando al compás. Todo con CSS: sin coste para la escena.
 */
const PHONE = {
  "m-touch": { finger2: true, steps: ["Un dedo: desplázate", "Dos dedos: gira e inclina", "Pellizca: acerca o aleja"] },
  "m-marker": { sheet: '<b class="t"></b><p class="ring"></p><i></i><i class="s"></i><span class="btns"><em></em><em></em></span>', steps: ["Toca un marcador", "La ficha se abre abajo", "Recorre las actividades de ese punto"] },
  "m-sheet": { sheet: '<b class="t"></b><i></i><i class="s"></i><i></i><i class="s"></i><i></i>', steps: ["Arrastra hacia arriba: hoja completa", "Hacia abajo: más mapa", "Suéltala abajo del todo para cerrarla"] },
  "m-discover": { tab: 0, sheet: '<span class="inp"><s></s></span><i></i><i class="s"></i>', map: '<svg class="route" viewBox="0 0 132 110"><path pathLength="100" d="M22 78 Q 48 30 70 58 T 112 30"/></svg><i class="stop s1"></i><i class="stop s2"></i><i class="stop s3"></i>', steps: ["Pulsa «Descubre»", "Escribe lo que te apetece", "Recibe una ruta con paradas"] },
  "m-search": { tab: 1, sheet: '<span class="inp"><s></s></span><span class="chips"><em></em><em></em><em></em></span><i class="row"></i><i class="row"></i>', steps: ["Pulsa «Buscar»", "Escribe o abre «Filtros»", "El mapa encuadra los resultados"] },
  "m-calendar": { tab: 2, sheet: '<span class="grid">' + Array.from({ length: 14 }, (_, i) => `<em${i === 9 ? ' class="d"' : ""}></em>`).join("") + '</span><i class="row"></i>', steps: ["Pulsa «Agenda»", "Elige un día", "Verás sólo lo de ese día"] },
  "m-weather": { tab: 3, sheet: '<b class="t"></b><span class="hours"><em></em><em></em><em class="h"></em><em></em><em></em></span>', map: '<span class="rain"></span>', steps: ["Pulsa «Tiempo»", "Mira la previsión por horas", "Pulsa una hora: la ciudad la emula"] },
  "m-route": { sheet: '<b class="t"></b><span class="btns"><em></em><em class="go"></em></span><span class="chips"><em></em><em></em><em></em></span><i class="row"></i>', map: '<svg class="route" viewBox="0 0 132 110"><path pathLength="100" d="M18 86 L 40 70 Q 62 40 84 50 T 108 26"/></svg><i class="stop s3"></i>', steps: ["En la ficha, pulsa «Cómo llegar»", "Elige medios y desde dónde sales", "Compara los tiempos orientativos"] },
  "m-marks": { head: '<i class="favs"><s></s></i>', sheet: '<i class="row mkr"><b></b></i><i class="row mkr"><b></b></i><i class="row mkr"><b></b></i><span class="itin"><em class="n1"></em><s></s><em class="n2"></em><s></s><em class="n3"></em></span>', steps: ["Pulsa el marcador «+» de una actividad", "Abre «Marcados», arriba", "Tu itinerario, ordenado por cercanía"] },
  "m-tools": { map: '<span class="me"></span><span class="fbcard"><em></em><em></em><em></em></span>', steps: ["Tu ubicación, en vivo", "Modo claro o noche", "Cuéntanos tu opinión"] },
};

function phoneDemo(kind) {
  const P = PHONE[kind];
  const d = el("div", `gdemo gdemo--phone gph--${kind.slice(2)}`, null, { "aria-hidden": "true" });
  const tabs = Array.from({ length: 5 }, (_, i) => `<i class="${i === 0 ? "cta" : ""}${i === P.tab ? " on" : ""}"></i>`).join("");
  d.innerHTML = `<div class="gph" style="--tab:${P.tab ?? 0}">
    <div class="gph__head"><b></b>${P.head ?? ""}<i class="mode"></i></div>
    <div class="gph__map"><div class="gph__city"><i class="mk a">3</i><i class="mk b">8</i><i class="mk c">5</i>${P.map ?? ""}</div></div>
    <div class="gph__ctl"><i></i><i></i><i class="loc"></i><i class="fb"></i></div>
    ${P.sheet != null ? `<div class="gph__sheet"><u></u>${P.sheet}</div>` : ""}
    <div class="gph__tabs">${tabs}</div>
    <span class="gph__finger"></span>${P.finger2 ? '<span class="gph__finger gph__finger--2"></span>' : ""}
  </div>
  <ol class="gph__steps">${P.steps.map((t) => `<li>${t}</li>`).join("")}</ol>`;
  return d;
}

/**
 * Tilo explica la simbología con los mismos símbolos que dibuja la escena
 * (badgeSvg de beacons.js): forma y número = cuántas hay; color y latido =
 * cuánto falta para que termine la que antes acaba.
 */
function symbolsDemo() {
  const d = el("div", "gdemo gdemo--symbols");
  const fig = (n, color, size, cap, extra = "") => {
    const f = el("figure", `gsym__fig ${extra}`.trim());
    const b = el("span", "gsym__b");
    b.style.setProperty("--s", `${size}px`);
    b.style.setProperty("--c", color);
    b.append(el("img", null, null, { src: badgeSvg(n, color, false), alt: "", width: size, height: size }));
    f.append(b, el("figcaption", null, cap));
    return f;
  };
  const block = (num, kicker, title, cls, figs) => {
    const b = el("section", `gsym__blk ${cls}`);
    const h = el("h6");
    h.append(el("em", null, num), el("b", null, kicker), el("span", null, title));
    const row = el("div", "gsym__row");
    row.append(...figs);
    b.append(h, row);
    return b;
  };
  const say = el("p", "gsym__say");
  say.append(tiloAvatar(34), el("span", null, "Si en un lugar hay varias, manda la que antes termina. Y cuanto antes termina, más rápido late el símbolo."));
  d.append(
    block("1", "Forma y número", "cuántas actividades hay", "gsym__blk--shape", [
      fig(1, "#3CF2C4", 24, "Una sola"), fig(3, "#3CF2C4", 32, "De 2 a 5"), fig(8, "#3CF2C4", 38, "De 6 a 15"), fig(20, "#3CF2C4", 44, "16 o más"),
    ]),
    block("2", "Color", "cuánto falta para que termine", "gsym__blk--color", [
      fig(1, "#FF5577", 26, "3 días o menos", "is-pulse p1"), fig(1, "#FFC857", 26, "Hasta 10 días", "is-pulse p2"), fig(1, "#3CF2C4", 26, "Hasta 45 días", "is-pulse p3"), fig(1, "#6E9BFF", 26, "Más de 45", "is-pulse p3"),
    ]),
    say,
  );
  return d;
}

/** Pequeñas animaciones ilustrativas (CSS puro, sin coste para la escena). */
function demo(kind) {
  if (!kind) return null;
  if (kind === "symbols") return symbolsDemo();
  if (kind === "mesh" || kind === "columns") return canvasDemo(kind);
  if (PHONE[kind]) return phoneDemo(kind);
  const d = el("div", `gdemo gdemo--${kind}`, null, { "aria-hidden": "true" });
  const cells = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)).join("");
  const html = {
    intro: '<span class="gd-logo"></span><span class="gd-orbit"></span>',
    radar: `<span class="gd-radar"><i class="r1"></i><i class="r2"></i><i class="r3"></i><b class="sweep"></b><em class="p1"></em><em class="p2"></em><em class="p3"></em><em class="p4"></em><em class="p5"></em></span><span class="gd-tilo tilo">${tiloSvg()}</span>`,
    tilo: `<span class="gd-orbit"></span><span class="gd-tilo tilo">${tiloSvg()}</span><span class="gd-bubble">¡Hola!</span>`,
    navigate: '<div class="gd-map"></div><div class="gd-mouse"><b class="l"></b><b class="r"></b><b class="w"></b></div><span class="gd-label"><em class="a">arrastrar</em><em class="b">girar</em><em class="c">zoom</em></span>',
    popup: '<div class="gd-map"></div><span class="gd-pin c"></span><span class="gd-pin k"></span><span class="gd-pin c2"></span><span class="gd-card"><i></i><i></i><i></i></span><span class="gd-hand"></span>',
    dock: '<div class="gd-dock"><span></span><span class="o"><i></i><i></i><i></i></span><span></span><span></span></div>',
    search: '<div class="gd-input"><span class="gd-type">concierto gratis</span></div><div class="gd-results"><i></i><i></i><i></i></div>',
    calendar: '<div class="gd-cal">' + cells(21, (i) => `<i style="--k:${i}"></i>`) + '</div>',
    layers: '<div class="gd-layers"><i></i><i class="m"></i><i></i></div>',
    heat: '<div class="gd-heat">' + cells(24, (i) => `<i style="--k:${(i * 7) % 10}"></i>`) + '</div><span class="gd-arrow"></span><div class="gd-map sm"><span class="gd-dot"></span><span class="gd-dot"></span><span class="gd-dot"></span></div>',
    weather: '<span class="gd-sun2"></span><span class="gd-cloud"></span>' + cells(9, (i) => `<i class="gd-drop" style="--k:${i}"></i>`) + '<span class="gd-wind a"></span><span class="gd-wind b"></span>',
    discover: '<div class="gd-map"></div><svg class="gd-route" viewBox="0 0 200 100" preserveAspectRatio="none"><defs><linearGradient id="gdRouteG" x1="0" x2="1"><stop offset="0" stop-color="#3CF2C4"/><stop offset="1" stop-color="#6E9BFF"/></linearGradient></defs><path pathLength="100" d="M20 80 Q 60 20 95 55 T 175 25"/></svg><span class="gd-stop" style="--x:.1;--y:.8;--k:0"></span><span class="gd-stop" style="--x:.47;--y:.55;--k:1"></span><span class="gd-stop" style="--x:.87;--y:.25;--k:2"></span>',
    filters: '<div class="gd-zones">' + cells(12, (i) => `<i style="--k:${i}"></i>`) + '</div><span class="gd-hand gd-hand--zones"></span><div class="gd-tags"><b>Centro</b><b>Retiro</b><b>Arganzuela</b></div>',
    outro: '<span class="gd-check"></span>',
    // Cómo llegar: 1) se eligen medios y salida  2) se comparan y se destaca un tramo  3) transporte cercano plegable
    trquiz: '<div class="gt-card gt-card--a"><b class="gt-h">¿Cómo quieres moverte?</b><div class="gt-opts">'
      + [["Metro", "#E4002B", 0], ["Cercanías", "#D6001C", -1], ["Autobús", "#2F6FD8", 1], ["BiciMAD", "#00A0E3", -1], ["Coche", "#22A447", 2]].map(([t, c, k]) => `<i class="${k < 0 ? "" : "on"}" style="--c:${c};--k:${Math.max(0, k)}">${t}</i>`).join("")
      + '</div><span class="gt-next">Continuar</span></div>'
      + '<div class="gt-card gt-card--b"><b class="gt-h">¿Desde dónde sales?</b><div class="gt-rows"><i>Mi ubicación</i><i class="on">Una estación</i><i>Un punto de la escena</i></div><span class="gt-search">Arturo Soria</span></div>'
      + '<span class="gd-hand gt-hand"></span>',
    trcompare: '<div class="gt-cmp">'
      + [["#E4002B", "52%", "55–60 min", "on"], ["#2F6FD8", "86%", "1 h 35"], ["#00A0E3", "58%", "1 h 00"], ["#22A447", "36%", "35–40 min"]].map(([c, w, t, on], k) => `<p class="${on ?? ""}" style="--c:${c};--w:${w};--k:${k}"><i></i><span><em></em></span><b>${t}</b></p>`).join("")
      + '</div><svg class="gt-map" viewBox="0 0 120 100" aria-hidden="true"><path class="w" d="M12 82 L30 70"/><path class="r1" d="M30 70 Q48 40 70 46"/><path class="r2" d="M70 46 Q86 50 96 26"/><path class="hl" d="M70 46 Q86 50 96 26"/><path class="w" d="M96 26 L108 18"/><circle cx="12" cy="82" r="3.5"/><circle class="d" cx="108" cy="18" r="4"/></svg>'
      + '<span class="gt-tag">Tramo destacado</span>',
    trnear: '<div class="gt-groups">'
      + [["#E4002B", "Metro", 2], ["#2F6FD8", "Bus EMT", 6, "open"], ["#00A0E3", "BiciMAD", 1]].map(([c, t, n, o]) => `<div class="gt-g ${o ?? ""}" style="--c:${c}"><p><i></i><b>${t}</b><em>${n}</em><s></s></p>${o ? '<ul><li class="sel"><u></u></li><li><u></u></li><li><u></u></li></ul>' : ""}</div>`).join("")
      + '</div><div class="gt-near"><span class="gt-dest"></span>' + cells(7, (i) => `<i style="--a:${i * 51}deg;--r:${28 + (i % 3) * 9}px;--c:${["#E4002B", "#2F6FD8", "#2F6FD8", "#00A0E3", "#2F6FD8", "#8BC34A", "#2F6FD8"][i]}"></i>`) + '<svg viewBox="-60 -60 120 120"><path d="M0 0 Q 14 -8 26 -16"/></svg></div>',
  }[kind];
  d.innerHTML = html ?? "";
  return d;
}

let active = null;

export function startGuide(ctx) {
  if (active) return;
  const list = steps(ctx);
  // Pasos ya vistos (se recuerdan entre visitas, por título): el índice los marca con un check
  const SEEN_KEY = "amv:guideSteps";
  let seen = new Set();
  try { seen = new Set(JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]")); } catch { /* modo privado */ }
  const markSeen = (st) => {
    if (seen.has(st.title)) return;
    seen.add(st.title);
    try { localStorage.setItem(SEEN_KEY, JSON.stringify([...seen])); } catch { /* modo privado */ }
  };
  let i = 0;
  let loop = 0;

  const root = el("div", "guide", null, { role: "dialog", "aria-modal": "false", "aria-label": "Guía interactiva" });
  const hole = el("div", "guide__hole");
  const ring = el("div", "guide__ring");
  const cursor = el("div", "guide__cursor", null, { "aria-hidden": "true" });
  cursor.innerHTML = '<svg viewBox="0 0 24 24" width="26" height="26"><path d="M4 2l15 9-7 1.6L8.6 20z" fill="#fff" stroke="#05080e" stroke-width="1.4" stroke-linejoin="round"/></svg>';
  const ripple = el("span", "guide__ripple");
  cursor.append(ripple);

  const card = el("section", "guide__card", null, { "aria-live": "polite" });
  const progress = el("div", "guide__progress");
  const bar = el("span");
  progress.append(bar);
  const badge = el("span", "guide__badge");
  const title = el("h3", "guide__title");
  const text = el("p", "guide__text");
  const demoBox = el("div", "guide__demo");
  const indexBtn = el("button", "guide__skip guide__indexbtn", null, { type: "button", "aria-expanded": "false" });
  indexBtn.append(icon("list"), el("span", null, "Índice"));
  const indexBox = el("nav", "guide__index", null, { "aria-label": "Índice de la guía" });
  indexBox.hidden = true;
  const actions = el("div", "guide__actions");
  const prev = el("button", "guide__btn", "Anterior", { type: "button" });
  const next = el("button", "guide__btn guide__btn--primary", "Siguiente", { type: "button" });
  const skip = el("button", "guide__skip", "Saltar guía", { type: "button" });
  actions.append(prev, next);
  const top = el("div", "guide__top");
  // Tilo conduce la guía: su avatar acompaña cada paso
  const host = el("span", "guide__tilo");
  host.append(tiloAvatar(26), el("b", null, "Tilo"));
  top.append(host, badge, indexBtn, skip);
  card.append(progress, top, indexBox, demoBox, title, text, actions);

  // Índice agrupado por secciones: salto directo a cualquier paso
  const buildIndex = () => {
    indexBox.replaceChildren();
    let sec = null, ol = null;
    list.forEach((st, k) => {
      if (st.section !== sec) { sec = st.section; indexBox.append(el("h5", null, sec)); ol = el("ol"); indexBox.append(ol); }
      const li = el("li");
      const done = seen.has(st.title);
      const b = el("button", `${k === i ? "is-current" : ""}${done ? " is-seen" : ""}`.trim(), null, { type: "button" });
      b.append(el("span", null, String(k + 1).padStart(2, "0")), el("b", null, st.title), el("i", "guide__chk", null, { role: "img", "aria-label": done ? "Visto" : "Sin ver" }));
      b.addEventListener("click", () => { toggleIndex(false); show(k); });
      li.append(b);
      ol.append(li);
    });
  };
  const toggleIndex = (on) => {
    indexBox.hidden = !on;
    indexBtn.setAttribute("aria-expanded", String(on));
    card.classList.toggle("is-index", on);
    if (on) buildIndex();
    place();
  };
  indexBtn.addEventListener("click", () => toggleIndex(indexBox.hidden));
  root.append(hole, ring, cursor, card);
  document.body.append(root);

  const rectOf = (sel) => {
    const n = sel && document.querySelector(sel);
    if (!n) return null;
    const r = n.getBoundingClientRect();
    return r.width && r.height ? r : null;
  };

  let placed = false;
  function place() {
    // Primera colocación: sin transición, para que aparezca ya centrada (y no viaje desde la esquina)
    if (!placed) root.classList.add("is-snap");
    const s = list[i];
    const r = rectOf(s.target);
    const pad = 8;
    if (r) {
      Object.assign(hole.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
      Object.assign(ring.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
      root.classList.remove("is-center");
    } else {
      Object.assign(hole.style, { left: "50%", top: "50%", width: "0px", height: "0px" });
      root.classList.add("is-center");
    }
    // Tarjeta: encima del objetivo si está en la mitad inferior, debajo si no
    const vw = innerWidth, vh = innerHeight;
    const mobile = !!ctx.isMobile?.();
    card.classList.toggle("is-mobile", mobile);
    const cw = mobile ? vw - 16 : Math.min(640, vw - 24);
    card.style.width = `${cw}px`;
    let left, topPx, ch;
    if (mobile) {
      // Protagonista: ocupa toda la pantalla entre la cabecera y la barra inferior
      // (que queda a la vista para señalar cada herramienta)
      const head = document.querySelector(".app-header")?.getBoundingClientRect();
      const tabs = document.getElementById("mobileTabs")?.getBoundingClientRect();
      left = 8; topPx = (head?.bottom ?? 0) + 8;
      ch = Math.max(320, (tabs?.top ?? vh) - 10 - topPx);
      // Con el índice abierto, la tarjeta ocupa la pantalla completa
      // (el relleno superior de la tarjeta deja libre el notch: ver «.guide__card.is-mobile.is-index» en el CSS)
      if (card.classList.contains("is-index")) { left = 0; topPx = 0; ch = vh; card.style.width = `${vw}px`; }
      card.style.height = `${ch}px`;
      // El teléfono de la demostración crece hasta llenar el hueco disponible
      const ph = demoBox.querySelector(".gph");
      if (ph) {
        ph.style.zoom = "1";
        const stepsH = demoBox.querySelector(".gph__steps")?.offsetHeight ?? 0;
        const free = demoBox.clientHeight - stepsH - 44;
        ph.style.zoom = String(Math.max(1, Math.min(1.9, free / 214, (cw - 60) / 132)).toFixed(2));
      }
    } else {
      card.style.height = "";
      ch = card.offsetHeight;
    }
    if (mobile) { /* ya colocada */ }
    else if (!r) { left = (vw - cw) / 2; topPx = (vh - ch) / 2; }
    else {
      left = Math.max(12, Math.min(vw - cw - 12, r.left + r.width / 2 - cw / 2));
      topPx = r.top > vh / 2 ? r.top - ch - 26 : r.bottom + 26;
      topPx = Math.max(12, Math.min(vh - ch - 12, topPx));
    }
    card.style.left = `${left}px`;
    card.style.top = `${topPx}px`;
    if (!placed) { placed = true; card.classList.add("is-placed"); void card.offsetWidth; requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove("is-snap"))); }
    return { r, cardBox: { x: left + cw / 2, y: topPx + ch / 2 } };
  }

  function animateCursor(r, from) {
    clearInterval(loop);
    cursor.getAnimations().forEach((a) => a.cancel());
    if (!r || reduceMotion) { cursor.style.opacity = "0"; return; }
    const tx = r.left + r.width / 2, ty = r.top + r.height / 2;
    const play = () => {
      cursor.style.opacity = "1";
      cursor.animate(
        [{ transform: `translate(${from.x}px, ${from.y}px)`, opacity: 0 },
         { transform: `translate(${from.x}px, ${from.y}px)`, opacity: 1, offset: 0.1 },
         { transform: `translate(${tx}px, ${ty}px)`, opacity: 1, offset: 0.6 },
         { transform: `translate(${tx}px, ${ty}px) scale(.85)`, opacity: 1, offset: 0.68 },
         { transform: `translate(${tx}px, ${ty}px)`, opacity: 1, offset: 0.76 },
         { transform: `translate(${tx}px, ${ty}px)`, opacity: 0 }],
        { duration: 2600, easing: "cubic-bezier(.45,.05,.25,1)", fill: "forwards" }
      );
      setTimeout(() => { ripple.classList.remove("is-on"); void ripple.offsetWidth; ripple.classList.add("is-on"); ring.classList.remove("is-hit"); void ring.offsetWidth; ring.classList.add("is-hit"); }, 2600 * 0.66);
    };
    play();
    loop = setInterval(play, 3600);
  }

  // Cambio de paso inmediato: el contenido se pinta al pulsar. Sólo si el paso
  // prepara algo (cerrar un panel, abrir la barra) se vuelve a medir el foco
  // cuando termina esa transición, sin hacer esperar a la tarjeta.
  let turn = 0;
  function show(n) {
    const my = ++turn;
    i = Math.max(0, Math.min(list.length - 1, n));
    const s = list[i];
    markSeen(s);
    root.dataset.anim = s.anim ?? "";
    badge.textContent = `${String(i + 1).padStart(2, "0")} / ${String(list.length).padStart(2, "0")}`;
    title.textContent = s.title;
    text.textContent = s.text;
    bar.style.width = `${((i + 1) / list.length) * 100}%`;
    prev.disabled = i === 0;
    next.textContent = i === list.length - 1 ? "Terminar" : "Siguiente";
    const dm = demo(s.demo);
    demoBox.replaceChildren(...(dm ? [dm] : []));
    demoBox.hidden = !dm;
    if (!indexBox.hidden) buildIndex();
    card.classList.remove("is-in");
    void card.offsetWidth;
    card.classList.add("is-in");
    ring.classList.toggle("is-pulse", s.anim === "pulse");
    let key = null;
    const settle = () => {
      if (my !== turn || !active) return;
      const { r, cardBox } = place();
      const k = r ? `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)},${Math.round(r.height)}` : "";
      if (k === key) return; // nada se ha movido: no se reinicia el cursor
      key = k;
      animateCursor(s.anim === "click" ? r : null, cardBox);
    };
    let pending = null;
    try { pending = s.before?.(); } catch (err) { console.warn("[guide]", err); }
    settle();
    if (s.before && s.target) Promise.resolve(pending).catch(() => {}).then(() => setTimeout(settle, 380));
  }

  function close() {
    clearInterval(loop);
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("resize", onResize);
    root.classList.add("is-out");
    setTimeout(() => root.remove(), 300);
    ctx.dock.closeAll();
    try { localStorage.setItem("amv:guideSeen", "1"); } catch { /* modo privado */ }
    active = null;
  }

  const onKey = (e) => {
    if (e.key === "ArrowRight" || e.key === "Enter") { e.preventDefault(); e.stopPropagation(); i === list.length - 1 ? close() : show(i + 1); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); e.stopPropagation(); show(i - 1); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
  };
  let rt = 0;
  const onResize = () => { clearTimeout(rt); rt = setTimeout(() => { const { r, cardBox } = place(); animateCursor(list[i].anim === "click" ? r : null, cardBox); }, 120); };

  prev.addEventListener("click", () => show(i - 1));
  next.addEventListener("click", () => (i === list.length - 1 ? close() : show(i + 1)));
  skip.addEventListener("click", close);
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("resize", onResize);

  active = { close };
  requestAnimationFrame(() => root.classList.add("is-on"));
  show(0);
}
