/* =========================================================================
   seasons.js — Temporadas y fechas señaladas
   -------------------------------------------------------------------------
   Navidad y Reyes, Carnaval, Semana Santa, San Isidro, Orgullo, Veranos,
   Fiestas de agosto y Halloween. Una actividad pertenece a una temporada si
   ocurre dentro de su ventana de fechas (la actual o la próxima) Y su título
   lo indica (palabras clave completas).
   Sólo se ofrecen las temporadas con actividades en los datos.
   Lo usan Buscar, Descubre y Smart Mapping.
   ========================================================================= */
const DAY = 864e5;
const norm = (s) => (s ?? "").toString().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

/** Domingo de Pascua (algoritmo de Meeus/Butcher). */
function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(y, month - 1, day).getTime();
}

// Ventanas por año: [inicio, fin] (fin incluido). kw: raíces o frases (palabra completa al inicio)
const SEASONS = [
  { id: "navidad", title: "Navidad y Reyes", icon: "star", color: "#0FB894",
    win: (y) => [new Date(y, 11, 1).getTime(), new Date(y + 1, 0, 7, 23, 59).getTime()],
    kw: ["navidad", "navideñ", "belen", "belenes", "villancico", "papa noel", "campanadas", "nochevieja", "fin de año", "reyes magos", "cabalgata", "roscon", "christmas", "adviento", "nacimiento viviente", "portal de belen"] },
  { id: "carnaval", title: "Carnaval", icon: "smile", color: "#3F63E0",
    win: (y) => [new Date(y, 1, 1).getTime(), new Date(y, 2, 10, 23, 59).getTime()],
    kw: ["carnaval", "disfraz", "comparsa", "chirigota", "entierro de la sardina", "murga"] },
  { id: "semanasanta", title: "Semana Santa", icon: "calendar", color: "#5B7CF0",
    win: (y) => { const e = easter(y); return [e - 10 * DAY, e + DAY]; },
    kw: ["semana santa", "procesion", "torrija", "saeta"] },
  { id: "sanisidro", title: "San Isidro", icon: "users", color: "#1E9FB8",
    win: (y) => [new Date(y, 4, 8).getTime(), new Date(y, 4, 20, 23, 59).getTime()],
    kw: ["san isidro", "isidro", "chotis", "chulapo", "pradera", "rosquilla"] },
  { id: "orgullo", title: "Orgullo", icon: "heart", color: "#3F63E0",
    win: (y) => [new Date(y, 5, 25).getTime(), new Date(y, 6, 10, 23, 59).getTime()],
    kw: ["orgullo", "lgtb", "pride", "diversidad"] },
  { id: "verano", title: "Veranos en Madrid", icon: "brightness", color: "#0FB894",
    win: (y) => [new Date(y, 5, 21).getTime(), new Date(y, 8, 15, 23, 59).getTime()],
    kw: ["veranos de la villa", "verano", "cine de verano", "noches de verano", "al fresco"] },
  { id: "agosto", title: "Fiestas de agosto", icon: "star", color: "#1E9FB8",
    win: (y) => [new Date(y, 7, 1).getTime(), new Date(y, 7, 20, 23, 59).getTime()],
    kw: ["paloma", "san cayetano", "san lorenzo", "verbena"] },
  { id: "halloween", title: "Halloween", icon: "information", color: "#5B7CF0",
    win: (y) => [new Date(y, 9, 24).getTime(), new Date(y, 10, 2, 23, 59).getTime()],
    kw: ["halloween", "terror", "miedo", "zombi", "difuntos", "todos los santos", "calabaza"] },
];

// Coincidencia por palabra (no dentro de otras: "reyes" no casa con "exploradores")
const matchers = new Map(SEASONS.map((s) => [s.id, new RegExp(`(^|[^a-z0-9])(${s.kw.map((k) => norm(k).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`)]));

/** Ventana actual o próxima de una temporada respecto a «now». */
export function seasonWindow(season, now = Date.now()) {
  const y = new Date(now).getFullYear();
  for (const yy of [y - 1, y, y + 1]) {
    const [a, b] = season.win(yy);
    if (b >= now - DAY) return [a, b];
  }
  return season.win(y + 1);
}

export function inSeason(season, r, win = seasonWindow(season)) {
  if (!r.start) return false;
  const s = r.start, e = r.end ?? r.start;
  if (s > win[1] || e < win[0]) return false;
  return matchers.get(season.id).test(norm(r.title));
}

/** Temporadas con actividades (ordenadas por cercanía), con sus filas. */
export function activeSeasons(rows, now = Date.now()) {
  return SEASONS.map((s) => {
    const win = seasonWindow(s, now);
    const list = rows.filter((r) => inSeason(s, r, win));
    return { ...s, start: win[0], end: win[1], rows: list, n: list.length, current: win[0] <= now && now <= win[1] };
  }).filter((s) => s.n > 0).sort((a, b) => a.start - b.start);
}

export const seasonById = (id) => SEASONS.find((s) => s.id === id);
