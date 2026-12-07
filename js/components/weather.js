/* =========================================================================
   weather.js — El tiempo en Madrid y su representación en la escena
   -------------------------------------------------------------------------
   · Fuentes:
       - AEMET OpenData (oficial) si hay clave en conf.weather.aemet.apiKey:
         previsión horaria y diaria del municipio de Madrid (28079).
       - Open-Meteo (sin clave): situación actual y respaldo de la
         previsión (combina modelos de servicios nacionales: ECMWF,
         Météo-France AROME/ARPEGE, DWD ICON…).
   · Escena "en vivo" desde el inicio: el tiempo del SDK (soleado, nublado,
     lluvia, nieve, niebla) emula la situación actual y se refresca cada
     30 min. Desactivable en todo momento desde el panel; al
     desactivarlo se restauran el tiempo y la luz originales de la escena.
   · Viento: estelas animadas con la dirección y la velocidad reales
     (RenderNode del SDK, todo en GPU). Automático si sopla con fuerza.
   ========================================================================= */
import { el, icon, nf, toggleSwitch, rangeSlider } from "./dom.js";
import { scheduleRender, perfConfig } from "./perf.js";

const W = {
  data: null, source: "", hour: 0, live: true, windOn: null, node: null, ctx: null,
  orig: null, timer: 0, listeners: new Set(),
};
const emit = () => W.listeners.forEach((f) => f());

// Códigos WMO → descripción, tipo de tiempo del SDK e icono
function wmo(code) {
  if (code === 0) return { t: "Despejado", type: "sunny", ic: "sun" };
  if (code <= 2) return { t: code === 1 ? "Poco nuboso" : "Intervalos nubosos", type: "sunny", ic: "partly" };
  if (code === 3) return { t: "Nublado", type: "cloudy", ic: "cloud" };
  if (code === 45 || code === 48) return { t: "Niebla", type: "foggy", ic: "fog" };
  if (code >= 51 && code <= 57) return { t: "Llovizna", type: "rainy", ic: "rain" };
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return { t: code >= 80 ? "Chubascos" : "Lluvia", type: "rainy", ic: "rain" };
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return { t: "Nieve", type: "snowy", ic: "snow" };
  if (code >= 95) return { t: "Tormenta", type: "rainy", ic: "storm" };
  return { t: "Variable", type: "cloudy", ic: "cloud" };
}

/** Iconos meteorológicos propios (SVG, animados con CSS). */
function wIcon(kind, size = 40) {
  const sun = '<g class="wi-sun"><circle cx="32" cy="32" r="11" fill="#FFC857"/><g stroke="#FFC857" stroke-width="3" stroke-linecap="round"><path d="M32 8v7M32 49v7M8 32h7M49 32h7M15 15l5 5M44 44l5 5M15 49l5-5M44 20l5-5"/></g></g>';
  const cloud = (x = 0, y = 0, c = "#C9D6E8") => `<path transform="translate(${x} ${y})" d="M20 46h26a10 10 0 0 0 0-20 14 14 0 0 0-27-3 11 11 0 0 0 1 23z" fill="${c}"/>`;
  const drops = '<g class="wi-rain" stroke="#6E9BFF" stroke-width="3" stroke-linecap="round"><path d="M22 52l-3 7M32 52l-3 7M42 52l-3 7"/></g>';
  const flakes = '<g class="wi-snow" fill="#FFFFFF"><circle cx="22" cy="55" r="2.5"/><circle cx="32" cy="58" r="2.5"/><circle cx="42" cy="55" r="2.5"/></g>';
  const fog = '<g stroke="#C9D6E8" stroke-width="3" stroke-linecap="round" class="wi-fog"><path d="M12 44h40M16 51h32M12 58h40"/></g>';
  const bolt = '<path d="M33 46l-6 10h6l-3 8 9-12h-6l4-6z" fill="#FFC857"/>';
  const moon = '<g class="wi-moon"><path d="M36 10a22 22 0 1 0 18 34A18 18 0 1 1 36 10z" fill="#E6EAF7" stroke="#B9C2E0" stroke-width="1.5"/></g><g class="wi-stars" fill="#9FB0E0"><circle cx="13" cy="14" r="1.8"/><circle cx="22" cy="6" r="1.2"/><circle cx="8" cy="28" r="1.2"/></g>';
  const body = {
    sun, partly: `<g transform="translate(-6 -6) scale(.85)">${sun}</g>${cloud(4, 4)}`, cloud: cloud(0, -2),
    moon, "moon-partly": `<g transform="translate(-4 -6) scale(.8)">${moon}</g>${cloud(4, 4, "#B9C4D8")}`,
    rain: cloud(0, -6, "#9FB0C8") + drops, snow: cloud(0, -6) + flakes, fog: cloud(0, -10, "#9FB0C8") + fog, storm: cloud(0, -8, "#7F8EA6") + bolt,
  }[kind] ?? cloud();
  return `<svg class="wi" viewBox="0 0 64 64" width="${size}" height="${size}" aria-hidden="true">${body}</svg>`;
}

/** ¿Es de noche en Madrid a esa hora? (orto y ocaso del día) */
function isNight(t) {
  const { rise, set } = sunTimes(t);
  const d = new Date(t), h = d.getHours() + d.getMinutes() / 60;
  return h < rise || h > set;
}
/** Icono y texto según el código WMO y la hora: de noche, luna en lugar de sol. */
function skyLook(code, t = Date.now()) {
  const k = wmo(code);
  if (!isNight(t)) return k;
  if (k.ic === "sun") return { ...k, ic: "moon", t: "Noche despejada", night: true };
  if (k.ic === "partly") return { ...k, ic: "moon-partly", night: true };
  return { ...k, night: true };
}

const compass = (deg) => ["N", "NE", "E", "SE", "S", "SO", "O", "NO"][Math.round(((deg % 360) / 45)) % 8];

// -------------------------------------------------------------------------
// Fuentes de datos
// -------------------------------------------------------------------------
async function loadOpenMeteo(c) {
  const lat = c.latitude ?? 40.4168, lon = c.longitude ?? -3.7038;
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}`
    + "&current=temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m"
    + "&hourly=temperature_2m,precipitation_probability,precipitation,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m"
    + "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max"
    + "&timezone=Europe%2FMadrid&forecast_days=7&wind_speed_unit=kmh";
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Open-Meteo no disponible (${r.status})`);
  return r.json();
}

// AEMET: estado del cielo → código WMO equivalente y nubosidad aproximada (%)
function aemetSky(v) {
  const c = parseInt(String(v ?? ""), 10);
  if (c === 11) return [0, 0];
  if (c === 12) return [1, 20];
  if (c === 13 || c === 17) return [2, 45];
  if (c === 14) return [3, 70];
  if (c === 15 || c === 16) return [3, 95];
  if (c >= 23 && c <= 26) return [80, 75];
  if (c >= 43 && c <= 46) return [c === 43 ? 51 : 61, 85];
  if ((c >= 33 && c <= 36) || (c >= 71 && c <= 74)) return [71, 90];
  if ((c >= 51 && c <= 54) || (c >= 61 && c <= 64)) return [95, 90];
  if (c === 81 || c === 82) return [45, 80];
  if (c === 83) return [3, 40];
  return [3, 60];
}
const DIRS = { N: 0, NE: 45, E: 90, SE: 135, S: 180, SO: 225, O: 270, NO: 315 };
const num = (v) => { const n = parseFloat(String(v ?? "").replace(",", ".")); return Number.isFinite(n) ? n : 0; };

async function aemetGet(path, key) {
  const r = await fetch(`https://opendata.aemet.es/opendata/api${path}?api_key=${encodeURIComponent(key)}`);
  const meta = await r.json();
  if (!meta?.datos) throw new Error(meta?.descripcion ?? "AEMET sin datos");
  const d = await fetch(meta.datos);
  // AEMET sirve los datos en ISO-8859-15
  return JSON.parse(new TextDecoder("iso-8859-15").decode(await d.arrayBuffer()));
}

async function loadAemet(c) {
  const key = c.aemet?.apiKey, mun = c.aemet?.municipio ?? "28079";
  const [hor, dia] = await Promise.all([
    aemetGet(`/prediccion/especifica/municipio/horaria/${mun}`, key),
    aemetGet(`/prediccion/especifica/municipio/diaria/${mun}`, key),
  ]);
  const hourly = { time: [], temperature_2m: [], precipitation_probability: [], precipitation: [], weather_code: [], cloud_cover: [], wind_speed_10m: [], wind_direction_10m: [] };
  for (const d of hor[0].prediccion.dia) {
    const day = d.fecha.slice(0, 10);
    const pick = (arr, h) => arr?.find((x) => x.periodo === h);
    const prob6 = (h) => {
      const x = (d.probPrecipitacion ?? []).find((p) => { const a = +p.periodo.slice(0, 2), b = +p.periodo.slice(2, 4) || 24; return +h >= a && +h < b; });
      return x ? num(x.value) : null;
    };
    const winds = (d.vientoAndRachaMax ?? []).filter((x) => x.direccion);
    for (const sk of d.estadoCielo ?? []) {
      const h = sk.periodo;
      if (!/^\d\d$/.test(h ?? "")) continue;
      const [code, cloud] = aemetSky(sk.value);
      const w = winds.find((x) => x.periodo === h);
      const pr = pick(d.precipitacion, h)?.value;
      hourly.time.push(`${day}T${h}:00`);
      hourly.temperature_2m.push(num(pick(d.temperatura, h)?.value));
      hourly.precipitation.push(pr === "Ip" ? 0.05 : num(pr));
      hourly.precipitation_probability.push(prob6(h));
      hourly.weather_code.push(code);
      hourly.cloud_cover.push(cloud);
      hourly.wind_speed_10m.push(num(w?.velocidad?.[0]));
      hourly.wind_direction_10m.push(DIRS[w?.direccion?.[0]] ?? 0);
    }
  }
  const daily = { time: [], weather_code: [], temperature_2m_max: [], temperature_2m_min: [], precipitation_probability_max: [], wind_speed_10m_max: [] };
  for (const d of dia[0].prediccion.dia.slice(0, 7)) {
    const skies = (d.estadoCielo ?? []).filter((x) => x.value);
    const sky = skies.find((x) => x.periodo === "00-24" || !x.periodo) ?? skies[0];
    daily.time.push(d.fecha.slice(0, 10));
    daily.weather_code.push(aemetSky(sky?.value)[0]);
    daily.temperature_2m_max.push(num(d.temperatura?.maxima));
    daily.temperature_2m_min.push(num(d.temperatura?.minima));
    daily.precipitation_probability_max.push(Math.max(0, ...(d.probPrecipitacion ?? []).map((x) => num(x.value))));
    daily.wind_speed_10m_max.push(Math.max(0, ...(d.viento ?? []).map((x) => num(x.velocidad))));
  }
  return { hourly, daily };
}

async function load(conf) {
  const c = conf.weather ?? {};
  const useAemet = c.provider !== "open-meteo" && !!c.aemet?.apiKey;
  const [om, ae] = await Promise.allSettled([loadOpenMeteo(c), useAemet ? loadAemet(c) : Promise.reject(new Error("sin clave AEMET"))]);
  if (om.status !== "fulfilled" && ae.status !== "fulfilled") throw new Error("Servicio meteorológico no disponible");
  if (useAemet && ae.status !== "fulfilled") console.warn("[weather] AEMET no disponible, se usa Open-Meteo", ae.reason);
  const data = om.status === "fulfilled" ? om.value : null;
  if (ae.status === "fulfilled") {
    const a = ae.value;
    // Estado del cielo de la hora en curso según AEMET (oficial)
    const i = Math.max(0, a.hourly.time.findIndex((t) => new Date(t).getTime() > Date.now()) - 1);
    const cur = data?.current ?? {};
    W.source = data ? "AEMET (previsión oficial) · Open-Meteo (situación actual)" : "AEMET (previsión oficial)";
    return {
      current: {
        time: cur.time ?? a.hourly.time[i],
        temperature_2m: cur.temperature_2m ?? a.hourly.temperature_2m[i],
        apparent_temperature: cur.apparent_temperature,
        relative_humidity_2m: cur.relative_humidity_2m,
        precipitation: Math.max(cur.precipitation ?? 0, a.hourly.precipitation[i] ?? 0),
        weather_code: a.hourly.weather_code[i],
        cloud_cover: a.hourly.cloud_cover[i],
        wind_speed_10m: cur.wind_speed_10m ?? a.hourly.wind_speed_10m[i],
        wind_direction_10m: cur.wind_direction_10m ?? a.hourly.wind_direction_10m[i],
        wind_gusts_10m: cur.wind_gusts_10m,
      },
      hourly: a.hourly, daily: a.daily,
    };
  }
  W.source = "Open-Meteo (modelos ECMWF, AROME, ICON…)";
  return data;
}

/** Estado para una hora: actual (0) o índice horario. */
function stateAt(i) {
  const d = W.data;
  if (!i) {
    const c = d.current;
    return { time: new Date(c.time).getTime(), temp: c.temperature_2m, code: c.weather_code, cloud: c.cloud_cover, precip: c.precipitation, wind: c.wind_speed_10m, dir: c.wind_direction_10m, gust: c.wind_gusts_10m, feels: c.apparent_temperature, hum: c.relative_humidity_2m };
  }
  const h = d.hourly;
  return { time: new Date(h.time[i]).getTime(), temp: h.temperature_2m[i], code: h.weather_code[i], cloud: h.cloud_cover[i], precip: h.precipitation[i], wind: h.wind_speed_10m[i], dir: h.wind_direction_10m[i], prob: h.precipitation_probability[i] };
}

// -------------------------------------------------------------------------
// Escena: tiempo del SDK + sol
// -------------------------------------------------------------------------
function sdkWeather(s) {
  const k = wmo(s.code);
  const cloudCover = Math.min(1, Math.max(0, (s.cloud ?? 50) / 100));
  let type = k.type;
  if (type === "sunny" && cloudCover >= 0.75) type = "cloudy";
  const w = { type };
  if (type === "sunny" || type === "cloudy") w.cloudCover = cloudCover;
  if (type === "rainy") { w.cloudCover = Math.max(0.6, cloudCover); w.precipitation = Math.min(1, 0.3 + (s.precip ?? 0.5) / 4 + (s.code >= 95 ? 0.3 : 0)); }
  if (type === "snowy") { w.cloudCover = Math.max(0.6, cloudCover); w.precipitation = Math.min(1, 0.3 + (s.precip ?? 0.5) / 3); w.snowCover = "enabled"; }
  if (type === "foggy") w.fogStrength = s.code === 48 ? 0.8 : 0.55;
  return w;
}

function applyScene(ctx, { light = false } = {}) {
  const env = ctx.view.environment;
  if (!W.data) return;
  if (!W.live) {
    // Sin tiempo real: luz, meteorología y viento del ajuste manual
    applyManual(ctx);
    if (windWanted()) windOn(ctx); else windOff();
    return;
  }
  const s = stateAt(W.hour);
  try { env.weather = sdkWeather(s); } catch (err) { console.warn("[weather] tiempo del SDK", err); }
  // Sol a la hora consultada: al activar o al elegir una hora (no pisa luego la herramienta Iluminación)
  if (light && document.body.dataset.mapMode !== "light") { // el modo claro del mapa usa luz uniforme
    const date = new Date(W.hour ? s.time : Date.now());
    try {
      if (env.lighting?.type === "sun") { env.lighting.date = date; env.lighting.directShadowsEnabled = perfConfig().shadows === true; }
      else env.lighting = { type: "sun", date, directShadowsEnabled: perfConfig().shadows === true };
    } catch { /* iluminación no disponible */ }
  }
  if (windWanted()) windOn(ctx); else windOff();
}

function setLive(on) {
  if (!on && W.live) { seedManual(); saveManual(); } // se parte de lo que se veía, con sombras; el ajuste manual sigue plegado
  W.live = on;
  try { localStorage.setItem("amv:wxLive", on ? "1" : "0"); } catch { /* modo privado */ }
  if (on) W.hour = 0;
  if (W.ctx) applyScene(W.ctx, { light: true });
  emit();
}

// -------------------------------------------------------------------------
// Ajuste manual (sin tiempo real), con las propiedades del SDK:
//   · Luz: SunLighting (date + directShadowsEnabled), con el sol en un arco
//     que se arrastra, orto y ocaso de Madrid y reproducción del día.
//   · Tiempo: Sunny/Cloudy/Rainy/Snowy/FoggyWeather y sus propiedades
//     (nubosidad, precipitación, nieve acumulada, niebla).
// Al desmarcar «Tiempo real» se parte de lo que se veía, con sombras
// activadas; el ajuste se recuerda entre visitas.
// -------------------------------------------------------------------------
const M = { date: null, shadows: true, weather: null, wind: { on: false, speed: 15, dir: 270 }, open: false, seeded: false };
try { Object.assign(M, JSON.parse(localStorage.getItem("amv:wxManual2") ?? "{}")); } catch { /* sin preferencias */ }
M.open = false; // «Ajuste manual» siempre empieza plegado
if (window.matchMedia?.("(max-width: 760px)").matches) M.wind = { ...M.wind, on: false }; // móvil: sin viento por defecto
const saveManual = () => { try { localStorage.setItem("amv:wxManual2", JSON.stringify(M)); } catch { /* modo privado */ } };

/** Parte del tiempo real que se estaba emulando (sin saltos al desmarcar). */
function seedManual() {
  if (!W.data) return;
  const s = stateAt(W.hour);
  const wind = { on: W.live ? windWanted() : M.wind?.on ?? false, speed: Math.round(s.wind ?? 15), dir: Math.round(s.dir ?? 270) };
  Object.assign(M, { date: W.hour ? s.time : Date.now(), weather: sdkWeather(s), wind, shadows: true, seeded: true });
  saveManual();
}
/** El tiempo y la luz con los que se abrió la escena. */
function seedOriginal() {
  const o = W.orig?.weather;
  Object.assign(M, { weather: o?.toJSON ? { type: o.type, ...o.toJSON() } : o ?? M.weather, date: W.orig?.date ?? M.date, seeded: true });
  saveManual();
}
function setSun(env, date, shadows) {
  if (document.body.dataset.mapMode === "light") return; // el modo claro del mapa usa luz uniforme
  try {
    if (env.lighting?.type === "sun") { env.lighting.date = date; env.lighting.directShadowsEnabled = shadows; }
    else env.lighting = { type: "sun", date, directShadowsEnabled: shadows };
  } catch { /* iluminación no disponible */ }
}
function applyManual(ctx) {
  const env = ctx.view.environment;
  if (!M.seeded) seedManual();
  if (M.weather?.type) { try { env.weather = { ...M.weather }; } catch (err) { console.warn("[weather] ajuste manual", err); } }
  setSun(env, new Date(M.date ?? Date.now()), M.shadows !== false);
}

/** Orto y ocaso aproximados en Madrid para un día (horas locales decimales). */
function sunTimes(ms) {
  const d = new Date(ms);
  const doy = Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(d.getFullYear(), 0, 0)) / 864e5);
  const lat = 40.4168 * Math.PI / 180, lon = -3.7038;
  const decl = 23.44 * Math.PI / 180 * Math.sin((2 * Math.PI * (284 + doy)) / 365);
  const h0 = Math.acos(Math.max(-1, Math.min(1, (Math.sin(-0.833 * Math.PI / 180) - Math.sin(lat) * Math.sin(decl)) / (Math.cos(lat) * Math.cos(decl)))));
  const b = (2 * Math.PI * (doy - 81)) / 364, eot = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b); // min
  const offset = -new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12).getTimezoneOffset() / 60;
  const noon = 12 - lon / 15 - eot / 60 + offset;
  const half = (h0 * 180 / Math.PI) / 15;
  return { rise: noon - half, set: noon + half, noon };
}
const hm = (h) => { const m = Math.round(((h % 24) + 24) % 24 * 60); return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; };
const WTYPES = [["sunny", "sun", "Despejado"], ["cloudy", "cloud", "Nublado"], ["rainy", "rain", "Lluvia"], ["snowy", "snow", "Nieve"], ["foggy", "fog", "Niebla"]];

/** Plegable «Ajuste manual»: plegado por defecto; se puede abrir con el tiempo real desmarcado. */
function manualPanel(ctx) {
  const box = el("section", "wxm");
  const head = el("button", "wxm__head", null, { type: "button", "aria-expanded": "false" });
  const sub = el("small");
  const htxt = el("span", "wxm__htxt");
  htxt.append(el("b", null, "Ajuste manual"), sub);
  head.append(icon("sliders-horizontal"), htxt, icon("chevron-down"));
  const body = el("div", "wxm__body");
  const inner = el("div", "wxm__inner");
  body.append(inner);
  box.append(head, body);
  head.addEventListener("click", () => { if (W.live) return; M.open = !M.open; saveManual(); sync(); });
  function sync() {
    const on = !W.live && M.open;
    box.classList.toggle("is-open", on);
    box.classList.toggle("is-off", W.live);
    head.setAttribute("aria-expanded", String(on));
    head.setAttribute("aria-disabled", String(W.live));
    sub.textContent = W.live ? "Desmarca «Tiempo real en la escena» para ajustar la luz y el tiempo" : "Luz del día, sombras y meteorología de la escena";
  }

  // Aplicación a la escena agrupada por fotograma (arrastres fluidos)
  let raf = 0;
  const push = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { applyManual(ctx); saveManual(); }); };

  // ------------------------------------------------------------- Luz del día
  const sky = el("div", "wxsky", null, { role: "slider", tabindex: "0", "aria-label": "Hora del día", "aria-valuemin": "0", "aria-valuemax": "1440" });
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 300 120");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.classList.add("wxsky__svg");
  svg.innerHTML = '<path class="wxsky__arc" d=""/><line class="wxsky__hz" x1="0" y1="96" x2="300" y2="96"/>';
  const orb = el("span", "wxsky__orb"); // el sol (fuera del SVG para que no se deforme)
  const clock = el("strong", "wxsky__clock");
  const when = el("span", "wxsky__when");
  const riseSet = el("span", "wxsky__rs");
  const play = el("button", "wxsky__play", null, { type: "button", title: "Recorrer el día", "aria-label": "Recorrer el día" });
  const playIco = icon("play-f");
  play.append(playIco);
  const top = el("div", "wxsky__top");
  const tl = el("div");
  tl.append(clock, when);
  top.append(tl, play);
  sky.title = "Arrastra para mover el sol · ← → para ajustar la hora";
  sky.append(svg, orb, top, riseSet);

  const dayOf = () => new Date(M.date ?? Date.now());
  const minutes = () => { const d = dayOf(); return d.getHours() * 60 + d.getMinutes(); };
  const setMinutes = (m) => { const d = dayOf(); d.setHours(0, 0, 0, 0); M.date = d.getTime() + Math.round(((m % 1440) + 1440) % 1440) * 6e4; };
  const fmtDay = new Intl.DateTimeFormat("es-ES", { weekday: "long", day: "numeric", month: "long" });

  function paintSky() {
    const m = minutes(), h = m / 60, { rise, set } = sunTimes(M.date ?? Date.now());
    const X = (hh) => (hh / 24) * 300;
    // Arco del sol entre orto y ocaso (y su continuación bajo el horizonte)
    const pts = [];
    for (let k = 0; k <= 48; k++) {
      const hh = (k / 48) * 24;
      const day = Math.sin(Math.PI * (hh - rise) / (set - rise));
      pts.push(`${k ? "L" : "M"}${X(hh).toFixed(1)} ${(96 - Math.max(-0.25, day) * 78).toFixed(1)}`);
    }
    svg.querySelector(".wxsky__arc").setAttribute("d", pts.join(" "));
    const alt = Math.sin(Math.PI * (h - rise) / (set - rise));
    const up = h > rise && h < set;
    const cx = X(h), cy = 96 - (up ? alt : Math.max(-0.25, alt)) * 78;
    orb.style.left = `${(cx / 300) * 100}%`;
    orb.style.top = `${(cy / 120) * 100}%`;
    // Cielo según el momento: noche, alba, día, ocaso
    const phase = !up ? "night" : h - rise < 1.2 ? "dawn" : set - h < 1.4 ? "dusk" : "day";
    sky.dataset.phase = phase;
    clock.textContent = hm(h);
    when.textContent = fmtDay.format(dayOf());
    riseSet.replaceChildren();
    const r1 = el("span"); r1.append(icon("sun"), document.createTextNode(` Amanece ${hm(rise)}`));
    const r2 = el("span"); r2.append(icon("moon"), document.createTextNode(` Anochece ${hm(set)}`));
    riseSet.append(r1, r2);
    sky.setAttribute("aria-valuenow", String(m));
    sky.setAttribute("aria-valuetext", hm(h));
  }
  const fromPointer = (e) => {
    const r = sky.getBoundingClientRect();
    setMinutes(Math.max(0, Math.min(1439, ((e.clientX - r.left) / r.width) * 1440)));
    paintSky(); push();
  };
  sky.addEventListener("pointerdown", (e) => {
    if (e.target.closest(".wxsky__play")) return;
    stopPlay(); sky.setPointerCapture(e.pointerId); sky.classList.add("is-drag"); fromPointer(e);
  });
  sky.addEventListener("pointermove", (e) => { if (sky.hasPointerCapture(e.pointerId)) fromPointer(e); });
  sky.addEventListener("pointerup", () => sky.classList.remove("is-drag"));
  sky.addEventListener("keydown", (e) => {
    const step = e.shiftKey ? 60 : 15;
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); stopPlay(); setMinutes(minutes() + (e.key === "ArrowRight" ? step : -step)); paintSky(); push(); }
  });
  let playT = 0;
  const stopPlay = () => { if (!playT) return; clearInterval(playT); playT = 0; playIco.icon = "play-f"; play.classList.remove("is-on"); };
  play.addEventListener("click", () => {
    if (playT) return stopPlay();
    playIco.icon = "pause-f"; play.classList.add("is-on");
    playT = setInterval(() => { if (!box.isConnected || W.live) return stopPlay(); setMinutes(minutes() + 5); paintSky(); push(); }, 60);
  });

  // Día: anterior / siguiente, selector y fechas con sombras muy distintas
  const days = el("div", "wxdays");
  const dIn = el("input", "wxdays__input", null, { type: "date", "aria-label": "Elegir día" });
  const shift = (n) => { const d = dayOf(); d.setDate(d.getDate() + n); M.date = d.getTime(); paintAll(); push(); };
  const arrow = (ic, label, n) => { const b = el("button", "wxdays__arrow", null, { type: "button", title: label, "aria-label": label }); b.append(icon(ic)); b.addEventListener("click", () => shift(n)); return b; };
  const dayBtn = el("button", "wxdays__pick", null, { type: "button" });
  const dayTxt = el("span");
  dayBtn.append(icon("calendar"), dayTxt, dIn);
  dayBtn.addEventListener("click", () => { try { dIn.showPicker(); } catch { dIn.focus(); } });
  dIn.addEventListener("change", () => { if (!dIn.value) return; const [y, mo, dd] = dIn.value.split("-").map(Number); const d = dayOf(); d.setFullYear(y, mo - 1, dd); M.date = d.getTime(); paintAll(); push(); });
  const presets = el("div", "wxdays__presets");
  const preset = (label, fn) => { const b = el("button", null, label, { type: "button" }); b.addEventListener("click", () => { const d = dayOf(); fn(d); M.date = d.getTime(); paintAll(); push(); }); return b; };
  presets.append(
    preset("Hoy", (d) => { const t = new Date(); d.setFullYear(t.getFullYear(), t.getMonth(), t.getDate()); }),
    preset("Verano", (d) => d.setMonth(5, 21)),
    preset("Invierno", (d) => d.setMonth(11, 21)),
  );
  days.append(arrow("chevron-left", "Día anterior", -1), dayBtn, arrow("chevron-right", "Día siguiente", 1));

  const shadowRow = el("label", "wxm__switch");
  const shadowTxt = el("span");
  shadowTxt.append(el("b", null, "Sombras"), el("small", null, "Los edificios proyectan sombra según el sol"));
  const shadowSw = toggleSwitch(M.shadows !== false, "Sombras", (v) => { M.shadows = v; push(); });
  shadowRow.append(icon("brightness"), shadowTxt, shadowSw);

  // ---------------------------------------------------------- Meteorología
  const tiles = el("div", "wxtiles", null, { role: "radiogroup", "aria-label": "Meteorología" });
  const props = el("div", "wxprops");
  const W0 = () => (M.weather ??= { type: "sunny", cloudCover: 0.2 });
  const slider = (label, key, def) => {
    const f = el("div", "wxprops__row");
    f.append(el("span", null, label), rangeSlider(Math.round((W0()[key] ?? def) * 100), label, (x) => { W0()[key] = x; push(); }));
    return f;
  };
  function paintWeather() {
    const w = W0();
    tiles.querySelectorAll("button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.type === w.type)));
    const list = [];
    if (w.type !== "foggy") list.push(slider("Nubosidad", "cloudCover", 0.5));
    if (w.type === "rainy") list.push(slider("Intensidad de la lluvia", "precipitation", 0.5));
    if (w.type === "snowy") list.push(slider("Intensidad de la nevada", "precipitation", 0.5));
    if (w.type === "foggy") list.push(slider("Densidad de la niebla", "fogStrength", 0.5));
    if (w.type === "snowy") {
      const r = el("label", "wxm__switch wxm__switch--sm");
      const t = el("span"); t.append(el("b", null, "Nieve acumulada"), el("small", null, "Cubre el suelo y los tejados"));
      r.append(icon("snow"), t, toggleSwitch(w.snowCover !== "disabled", "Nieve acumulada", (v) => { W0().snowCover = v ? "enabled" : "disabled"; push(); }));
      list.push(r);
    }
    props.replaceChildren(...list);
  }
  for (const [id, ic, label] of WTYPES) {
    const b = el("button", null, null, { type: "button", role: "radio", "data-type": id, title: label });
    const i = el("span", "wxtiles__ic"); i.innerHTML = wIcon(ic, 34);
    b.append(i, el("small", null, label));
    b.addEventListener("click", () => {
      const prev = W0();
      const w = { type: id };
      // Valores coherentes con el tipo (lluvia o nieve sin nubes no tienen sentido)
      if (id !== "foggy") w.cloudCover = Math.max(prev.cloudCover ?? 0.3, { sunny: 0, cloudy: 0.6, rainy: 0.75, snowy: 0.75 }[id]);
      if (id === "sunny") w.cloudCover = Math.min(w.cloudCover, 0.4);
      if (id === "rainy" || id === "snowy") w.precipitation = prev.precipitation ?? 0.5;
      if (id === "snowy") w.snowCover = prev.snowCover ?? "enabled";
      if (id === "foggy") w.fogStrength = prev.fogStrength ?? 0.5;
      M.weather = w;
      paintWeather(); push();
    });
    tiles.append(b);
  }

  // ------------------------------------------------------------- Viento
  const windBox = el("div", "wxwind");
  const dial = el("div", "wxwind__dial", null, { role: "slider", tabindex: "0", "aria-label": "Dirección del viento", "aria-valuemin": "0", "aria-valuemax": "359", title: "Arrastra para orientar el viento" });
  dial.innerHTML = `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="44" class="r"/><g class="t">${Array.from({ length: 16 }, (_, i) => `<line x1="50" y1="8" x2="50" y2="${i % 4 ? 12 : 16}" transform="rotate(${i * 22.5} 50 50)"/>`).join("")}</g><text x="50" y="27">N</text><text x="75" y="54">E</text><text x="50" y="81">S</text><text x="25" y="54">O</text><g class="a"><path d="M50 14 L58 40 L50 35 L42 40 Z"/><line x1="50" y1="36" x2="50" y2="86"/></g></svg>`;
  const windTxt = el("div", "wxwind__txt");
  const wTitle = el("b"), wSub = el("small");
  const wTop = el("div", "wxwind__top");
  const wSw = toggleSwitch(!!M.wind?.on, "Viento", (v) => { M.wind = { ...M.wind, on: v }; windChanged(true); });
  const wHead = el("span");
  wHead.append(wTitle, wSub);
  wTop.append(wHead, wSw);
  const speed = rangeSlider(Math.round(((M.wind?.speed ?? 15) / 60) * 100), "Fuerza del viento", (x) => {
    M.wind = { ...M.wind, speed: Math.max(1, Math.round(x * 60)), on: true }; paintWindLabel(); windChanged();
  });
  const speedOut = speed.querySelector("output");
  speed.querySelector("input").addEventListener("input", () => paintWindLabel());
  windTxt.append(wTop, speed);
  windBox.append(dial, windTxt);
  let tWind = 0;
  function windChanged(now = false) {
    saveManual(); paintWind();
    clearTimeout(tWind);
    tWind = setTimeout(() => { if (W.live) return; if (windWanted()) windOn(ctx); else windOff(); emit(); }, now ? 0 : 220);
  }
  function paintWindLabel() { if (speedOut) speedOut.textContent = `${M.wind?.speed ?? 0} km/h`; }
  function paintWind() {
    const w = M.wind ?? { on: false, speed: 15, dir: 270 };
    dial.querySelector(".a").style.transform = `rotate(${(w.dir + 180) % 360}deg)`;
    dial.setAttribute("aria-valuenow", String(w.dir));
    dial.setAttribute("aria-valuetext", `Del ${compass(w.dir)}`);
    windBox.classList.toggle("is-off", !w.on);
    wTitle.textContent = "Viento";
    wSub.textContent = w.on ? `Sopla del ${compass(w.dir)} hacia el ${compass((w.dir + 180) % 360)}` : "Sin estelas en la escena";
    const cb = wSw.querySelector("input"); if (cb) cb.checked = !!w.on;
    speed.set?.(Math.round(((w.speed ?? 15) / 60) * 100));
    paintWindLabel();
  }
  const dirFrom = (e) => {
    const r = dial.getBoundingClientRect();
    const to = (Math.atan2(e.clientX - (r.left + r.width / 2), -(e.clientY - (r.top + r.height / 2))) * 180) / Math.PI;
    M.wind = { ...M.wind, dir: Math.round((to + 180 + 360) % 360), on: true };
    windChanged();
  };
  dial.addEventListener("pointerdown", (e) => { dial.setPointerCapture(e.pointerId); dial.classList.add("is-drag"); dirFrom(e); });
  dial.addEventListener("pointermove", (e) => { if (dial.hasPointerCapture(e.pointerId)) dirFrom(e); });
  dial.addEventListener("pointerup", () => dial.classList.remove("is-drag"));
  dial.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    M.wind = { ...M.wind, dir: ((M.wind?.dir ?? 270) + (e.key === "ArrowRight" ? 22.5 : -22.5) + 360) % 360, on: true };
    windChanged();
  });

  // ------------------------------------------------------------- Partida
  const acts = el("div", "wxm__acts");
  const link = (ic, label, title, fn) => { const b = el("button", "wxm__link", null, { type: "button", title }); b.append(icon(ic), el("span", null, label)); b.addEventListener("click", () => { stopPlay(); fn(); paintAll(); applyScene(ctx); emit(); }); return b; };
  acts.append(
    link("clock", "Partir de ahora", "El tiempo y la hora reales de ahora", () => { const h = W.hour; W.hour = 0; seedManual(); W.hour = h; }),
    link("reset", "Escena original", "El tiempo y la luz con los que se abrió la escena", seedOriginal),
  );

  const sec = (ic, label) => { const t = el("span", "wxm__label"); t.append(icon(ic), el("span", null, label)); return t; };
  inner.append(sec("brightness", "Luz del día"), sky, days, presets, shadowRow, sec("partly-cloudy", "Meteorología"), tiles, props, sec("wind", "Viento"), windBox, acts);

  function paintAll() {
    paintSky();
    const d = dayOf();
    dayTxt.textContent = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short", year: "numeric" }).format(d);
    dIn.value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const cb = shadowSw.querySelector("input"); if (cb) cb.checked = M.shadows !== false;
    paintWeather();
    paintWind();
  }
  box.refresh = () => { sync(); if (!W.live) { if (!M.seeded) seedManual(); paintAll(); } };
  box.stop = stopPlay;
  if (!M.seeded && W.data) seedManual();
  paintAll();
  sync();
  return box;
}

/** Viento a dibujar: el de la previsión (tiempo real) o el del ajuste manual. */
function windState() {
  if (W.live) return stateAt(W.hour);
  return { wind: M.wind?.speed ?? 0, dir: M.wind?.dir ?? 270 };
}
function windWanted() {
  if (!W.data) return false;
  if (!W.live) return !!M.wind?.on && (M.wind.speed ?? 0) >= 1;
  const s = stateAt(W.hour);
  if (W.windOn === false || !s.wind || s.wind < 1) return false;
  if (W.windOn === true) return true;
  return s.wind >= (W.ctx?.conf.weather?.windAutoKmh ?? 12);
}

// -------------------------------------------------------------------------
// Viento: estelas animadas
// -------------------------------------------------------------------------
const VS = `#version 300 es
in vec3 a_seed; // x,y en [0,1], z altura
uniform mat4 u_mv, u_p;
uniform float u_t, u_speed, u_size, u_tail;
uniform vec2 u_dir;
out float v_a;
void main() {
  int corner = gl_VertexID % 2; // 0 cabeza, 1 cola
  float travel = fract(a_seed.x + u_t * u_speed);
  vec2 perp = vec2(-u_dir.y, u_dir.x);
  vec2 p = (u_dir * (travel - 0.5) + perp * (a_seed.y - 0.5)) * u_size;
  if (corner == 1) p -= u_dir * u_tail;
  v_a = sin(travel * 3.14159) * (corner == 0 ? 1.0 : 0.0);
  vec4 mv = u_mv * vec4(p, a_seed.z, 1.0);
  gl_Position = u_p * mv;
}`;
const FS = `#version 300 es
precision highp float;
in float v_a;
out vec4 o;
void main() { float a = v_a * 0.55; o = vec4(vec3(0.85, 0.95, 1.0) * a, a); }`;

let windToken = 0;
async function windOn(ctx) {
  windOff();
  const token = ++windToken;
  if (!W.data) return;
  const s = windState();
  if (!s.wind || s.wind < 1) return;
  const [RenderNode, webgl] = await $arcgis.import(["@arcgis/core/views/3d/webgl/RenderNode.js", "@arcgis/core/views/3d/webgl.js"]);
  if (token !== windToken) return; // otra llamada posterior manda
  const c = ctx.conf.weather ?? {};
  const local = new Float64Array(16);
  webgl.renderCoordinateTransformAt(ctx.view, [c.longitude ?? -3.7038, c.latitude ?? 40.4168, 650], { wkid: 4326 }, local);
  // El viento sopla DESDE "dir": las estelas avanzan hacia dir + 180º
  const toRad = ((s.dir + 180) % 360) * Math.PI / 180;
  const dir = [Math.sin(toRad), Math.cos(toRad)];
  const N = 2600;
  const seeds = new Float32Array(N * 2 * 3);
  for (let i = 0; i < N; i++) {
    const a = Math.random(), b = Math.random(), z = 40 + Math.random() * 520;
    seeds.set([a, b, z, a, b, z], i * 6);
  }
  const speed = 0.012 + s.wind / 900;        // fracción del recorrido por segundo
  const tail = 90 + s.wind * 9;              // metros de estela
  const mv = new Float32Array(16);
  const Node = RenderNode.createSubclass({
    constructor() { this.consumes.required.push("composite-color"); this.produces = "composite-color"; },
    initialize() {
      const gl = this.gl;
      const sh = (t, src) => { const x = gl.createShader(t); gl.shaderSource(x, src); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
      this.p = gl.createProgram();
      gl.attachShader(this.p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(this.p, sh(gl.FRAGMENT_SHADER, FS));
      gl.bindAttribLocation(this.p, 0, "a_seed");
      gl.linkProgram(this.p);
      this.u = Object.fromEntries(["u_mv", "u_p", "u_t", "u_speed", "u_size", "u_tail", "u_dir"].map((k) => [k, gl.getUniformLocation(this.p, k)]));
      this.vao = gl.createVertexArray();
      gl.bindVertexArray(this.vao);
      this.buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
      gl.bufferData(gl.ARRAY_BUFFER, seeds, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      gl.bindVertexArray(null);
      this.t0 = performance.now();
    },
    dispose() { const gl = this.gl; if (!gl) return; gl.deleteBuffer(this.buf); gl.deleteVertexArray(this.vao); gl.deleteProgram(this.p); },
    render() {
      const out = this.bindRenderTarget();
      const gl = this.gl;
      const v = this.camera.viewMatrix;
      for (let r = 0; r < 4; r++) for (let cc = 0; cc < 4; cc++) { let sum = 0; for (let k = 0; k < 4; k++) sum += v[k * 4 + r] * local[cc * 4 + k]; mv[cc * 4 + r] = sum; }
      gl.enable(gl.DEPTH_TEST); gl.depthMask(false);
      gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(this.p);
      gl.uniformMatrix4fv(this.u.u_mv, false, mv);
      gl.uniformMatrix4fv(this.u.u_p, false, this.camera.projectionMatrix);
      gl.uniform1f(this.u.u_t, (performance.now() - this.t0) / 1000);
      gl.uniform1f(this.u.u_speed, speed);
      gl.uniform1f(this.u.u_size, 22000);
      gl.uniform1f(this.u.u_tail, tail);
      gl.uniform2f(this.u.u_dir, dir[0], dir[1]);
      gl.bindVertexArray(this.vao);
      gl.drawArrays(gl.LINES, 0, N * 2);
      gl.bindVertexArray(null);
      gl.depthMask(true);
      scheduleRender(this);
      return out;
    },
  });
  W.node = new Node({ view: ctx.view });
}
function windOff() { windToken++; W.node?.dispose?.(); W.node?.destroy(); W.node = null; }

/** Arranque: aplica el tiempo real a la escena (si está activado) y lo refresca. */
export async function initWeather(ctx) {
  W.ctx = ctx;
  const c = ctx.conf.weather ?? {};
  let pref = null;
  try { pref = localStorage.getItem("amv:wxLive"); } catch { /* modo privado */ }
  W.live = pref == null ? c.liveByDefault === true : pref === "1"; // desactivado salvo que se pida en conf o lo active el usuario
  // Móvil: viento animado desactivado por defecto (rendimiento); se puede activar en el panel
  if (ctx.isMobile?.() && W.windOn === null) W.windOn = false;
  const env = ctx.view.environment;
  W.orig = { weather: env.weather?.clone?.() ?? env.weather, date: env.lighting?.date ? new Date(env.lighting.date).getTime() : null };
  W.ready = load(ctx.conf).then((d) => { W.data = d; }).catch((err) => { console.warn("[weather]", err); throw err; });
  await W.ready;
  // Sin tiempo real y sin ajuste previo: la escena conserva su tiempo y su luz originales
  if (!W.live && !M.seeded) { seedOriginal(); M.shadows = perfConfig().shadows === true; saveManual(); }
  applyScene(ctx, { light: W.live });
  emit();
  clearInterval(W.timer);
  W.timer = setInterval(async () => {
    if (document.hidden) return;
    try {
      W.data = await load(ctx.conf);
      if (W.live && !W.hour) applyScene(ctx);
      emit();
    } catch { /* se reintenta en el siguiente ciclo */ }
  }, (c.refreshMinutes ?? 30) * 60e3);
}

// -------------------------------------------------------------------------
// Panel
// -------------------------------------------------------------------------
export async function mount(root, ctx) {
  W.ctx = ctx;
  root.append(el("div", "panel__loading", "Consultando la previsión…"));
  try {
    if (!W.ready) initWeather(ctx).catch(() => {});
    await W.ready;
    if (!W.data) throw new Error("Servicio meteorológico no disponible");
  } catch (err) { root.replaceChildren(el("p", "panel__error", err.message)); return null; }
  const fmtH = new Intl.DateTimeFormat("es-ES", { hour: "2-digit", minute: "2-digit" });
  const fmtD = new Intl.DateTimeFormat("es-ES", { weekday: "short", day: "numeric" });

  const wrap = el("div", "wx");
  root.replaceChildren(wrap);
  const manual = manualPanel(ctx); // persiste entre repintados (no corta un arrastre)

  function render() {
    const s = stateAt(W.hour);
    const k = skyLook(s.code, s.time);
    const now = el("section", `wx__now${k.night ? " is-night" : ""}`);
    const ic = el("div", "wx__icon"); ic.innerHTML = wIcon(k.ic, 84);
    const main = el("div", "wx__main");
    main.append(el("span", "wx__when", W.hour ? `Previsión · ${fmtD.format(s.time)} ${fmtH.format(s.time)}` : "Ahora en Madrid"),
      el("strong", "wx__temp", `${Math.round(s.temp)}°`), el("span", "wx__desc", k.t));
    now.append(ic, main);
    if (W.hour) {
      const back = el("button", "wx__back", null, { type: "button" });
      back.append(icon("reset"), el("span", null, "Volver a ahora"));
      back.addEventListener("click", () => { W.hour = 0; applyScene(ctx, { light: true }); emit(); });
      now.append(back);
    }

    const facts = el("div", "wx__facts");
    const fact = (ico, label, value) => { const f = el("div"); f.append(icon(ico), el("small", null, label), el("b", null, value)); facts.append(f); };
    if (s.feels != null) fact("thermometer", "Sensación", `${Math.round(s.feels)}°`);
    fact("rain", s.prob != null ? "Prob. lluvia" : "Lluvia", s.prob != null ? `${s.prob} %` : `${nf.format(s.precip ?? 0)} mm`);
    fact("cloud", "Nubes", `${s.cloud ?? "—"} %`);
    if (s.hum != null) fact("partly-cloudy", "Humedad", `${s.hum} %`);

    // Brújula de viento animada
    const wind = el("div", "wx__wind");
    const rose = el("div", "wx__rose");
    rose.innerHTML = `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="44" class="r"/><g class="ticks">${Array.from({ length: 16 }, (_, i) => `<line x1="50" y1="8" x2="50" y2="${i % 4 ? 12 : 16}" transform="rotate(${i * 22.5} 50 50)"/>`).join("")}</g><text x="50" y="25">N</text><g class="arrow" style="transform: rotate(${(s.dir + 180) % 360}deg)"><path d="M50 18 L58 56 L50 50 L42 56 Z"/></g></svg>`;
    const wtxt = el("div");
    wtxt.append(el("small", null, "Viento"), el("strong", null, `${Math.round(s.wind)} km/h`), el("span", null, `desde el ${compass(s.dir)}${s.gust ? ` · rachas ${Math.round(s.gust)} km/h` : ""}`));
    wind.append(rose, wtxt);

    // Escena
    const sdk = sdkWeather(s);
    const sceneBox = el("div", "an-filters wx__scene");
    const row = (label, sub, ctrl) => { const r = el("div", "lyr-ground__row"); const t = el("span"); t.append(el("b", null, label), el("small", null, sub)); r.append(t, ctrl); sceneBox.append(r); };
    const typeTxt = { sunny: k.night ? "noche despejada" : "soleado", cloudy: "nublado", rainy: "lluvia", snowy: "nieve", foggy: "niebla" }[sdk.type];
    row("Tiempo real en la escena", W.live ? `Emulando: ${typeTxt}${sdk.cloudCover != null ? ` · nubes ${Math.round(sdk.cloudCover * 100)} %` : ""}` : "Escena con su tiempo original",
      toggleSwitch(W.live, "Tiempo real en la escena", (v) => setLive(v)));
    const ws = windState();
    row("Viento animado", windWanted() ? `Estelas hacia el ${compass((ws.dir + 180) % 360)} · ${Math.round(ws.wind)} km/h${W.live ? "" : " (ajuste manual)"}`
      : W.live && W.windOn === null ? `Automático a partir de ${ctx.conf.weather?.windAutoKmh ?? 12} km/h` : "Desactivado",
      toggleSwitch(windWanted(), "Viento animado", (v) => {
        if (W.live) W.windOn = v;
        else { M.wind = { ...M.wind, on: v }; if (v && (M.wind.speed ?? 0) < 1) M.wind.speed = 15; saveManual(); }
        applyScene(ctx); emit();
      }));

    // Próximas 24 h
    const hours = el("div", "wx__hours");
    const h = W.data.hourly;
    const start = h.time.findIndex((t) => new Date(t).getTime() >= Date.now() - 3600e3);
    const hb = (i, label) => {
      const st = stateAt(i);
      const b = el("button", `wx__h${W.hour === i ? " is-on" : ""}`, null, { type: "button" });
      const look = skyLook(st.code, st.time);
      const ico = el("span"); ico.innerHTML = wIcon(look.ic, 28);
      if (look.night) b.classList.add("is-night");
      const bar = el("i"); bar.style.setProperty("--p", `${st.prob ?? (st.precip ? 60 : 0)}%`);
      b.append(el("small", null, label), ico, el("b", null, `${Math.round(st.temp)}°`), bar);
      b.addEventListener("click", () => { W.hour = i; W.live = true; applyScene(ctx, { light: true }); emit(); });
      return b;
    };
    hours.append(hb(0, "Ahora"));
    for (let i = Math.max(0, start) + 1; i < start + 24 && i < h.time.length; i++) hours.append(hb(i, fmtH.format(new Date(h.time[i]))));

    // 7 días
    const days = el("ol", "wx__days");
    const dd = W.data.daily;
    const tmin = Math.min(...dd.temperature_2m_min), tmax = Math.max(...dd.temperature_2m_max);
    dd.time.forEach((t, i) => {
      const li = el("li");
      const ico = el("span"); ico.innerHTML = wIcon(wmo(dd.weather_code[i]).ic, 26);
      const rng = el("span", "wx__range");
      const fill = el("i");
      fill.style.left = `${((dd.temperature_2m_min[i] - tmin) / (tmax - tmin || 1)) * 100}%`;
      fill.style.right = `${100 - ((dd.temperature_2m_max[i] - tmin) / (tmax - tmin || 1)) * 100}%`;
      rng.append(fill);
      li.append(el("b", null, i ? fmtD.format(new Date(t)) : "Hoy"), ico, el("small", null, `${Math.round(dd.temperature_2m_min[i])}°`), rng, el("small", null, `${Math.round(dd.temperature_2m_max[i])}°`), el("em", null, `${dd.precipitation_probability_max[i] ?? 0} %`));
      days.append(li);
    });

    const aemetHint = ctx.conf.weather?.aemet?.apiKey ? "" : " Añade una clave gratuita de AEMET OpenData en conf.json (weather.aemet.apiKey) para usar la previsión oficial.";
    manual.refresh();
    wrap.replaceChildren(now, el("div", "section-title", "En la escena"), sceneBox, manual, facts, wind,
      el("div", "section-title", "Próximas 24 horas · pulsa una hora para verla"), hours, el("div", "section-title", "Próximos 7 días"), days,
      el("p", "viz__note", `Fuente: ${W.source}.${aemetHint}`));
  }

  render();
  W.listeners.add(render);
  return {
    onShow() { render(); },
    onHide() { manual.stop(); /* el tiempo se mantiene en la escena */ },
  };
}


/**
 * Resumen meteorológico de hoy para otros componentes (p. ej. la portada de Descubre).
 * Devuelve null si la previsión no está disponible.
 */
export async function daySummary() {
  if (!W.ready) return null;
  try { await W.ready; } catch { return null; }
  if (!W.data?.daily) return null;
  const d = W.data.daily, c = W.data.current ?? {};
  const k = wmo(d.weather_code[0]);
  const max = Math.round(d.temperature_2m_max[0]), min = Math.round(d.temperature_2m_min[0]);
  const rain = d.precipitation_probability_max?.[0] ?? null;
  const wind = d.wind_speed_10m_max?.[0] ?? 0;
  let tip = "Buen día para planes al aire libre", indoor = false;
  if ((rain ?? 0) >= 50 || k.type === "rainy" || k.type === "snowy") { tip = "Probable lluvia: mejor planes a cubierto"; indoor = true; }
  else if (k.type === "foggy") tip = "Niebla: mejor planes cercanos o a cubierto";
  else if (wind >= 35) tip = "Día de viento: mejor a cubierto o al resguardo";
  else if (max >= 32) tip = "Calor: planes de tarde y a la sombra";
  else if (max <= 9) tip = "Día frío: abrígate si sales a pasear";
  const look = skyLook(d.weather_code[0], Date.now());
  return { svg: wIcon(look.ic, 44), desc: look.night && look.ic.startsWith("moon") ? `${k.t} · ahora de noche` : k.t, now: c.temperature_2m != null ? Math.round(c.temperature_2m) : null, max, min, rain, tip, indoor };
}

/** Fuente de la previsión en uso (para la ventana «Fuentes de datos»). */
export async function weatherSource() {
  try { await W.ready; } catch { /* sin datos */ }
  return W.source || null;
}
