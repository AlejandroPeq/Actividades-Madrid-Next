/* =========================================================================
   ai.js — Inteligencia para "Descubre" (configurable)
   -------------------------------------------------------------------------
   · Proveedor "arcgis": servicios de IA de ArcGIS Online de la organización
     (helperServices.aiUtilityServices → text_analyze). Requiere sesión
     iniciada en una organización con los asistentes de IA habilitados.
   · Proveedor "openai-chat": cualquier endpoint compatible (p. ej. un proxy
     propio hacia el LLM corporativo) indicado en conf.discover.ai.endpoint.
   · Sin IA disponible: intérprete local por palabras clave (siempre).
   La IA sólo interpreta la petición y redacta la narrativa: la ruta se
   calcula SIEMPRE con los datos reales (sin inventar actividades).
   ========================================================================= */
import { auth } from "../auth.js";
import { THEMES } from "./analysis.js";

const DAY = 864e5;
const startOfDay = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const norm = (s) => (s ?? "").toString().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

const cfg = (ctx) => ctx.conf.discover?.ai ?? {};

/** Token de la sesión de ArcGIS (si la hay). */
function sessionToken() {
  const id = auth.esriId;
  if (!id || !auth.user) return null;
  return id.findCredential?.(`${auth.portalUrl}/sharing`)?.token ?? id.credentials?.[0]?.token ?? null;
}

/** ¿Hay un LLM utilizable ahora mismo? */
export async function aiStatus(ctx) {
  const c = cfg(ctx);
  if (!c.enabled) return { ok: false, label: "Interpretación automática", reason: "IA desactivada en la configuración" };
  if (c.provider === "openai-chat") return c.endpoint ? { ok: true, label: "IA" } : { ok: false, label: "Interpretación automática", reason: "Falta el endpoint" };
  if (!sessionToken()) return { ok: false, label: "Interpretación automática", reason: "Inicia sesión para usar la IA de ArcGIS" };
  const hs = auth.portal?.helperServices?.aiUtilityServices;
  if (!hs?.url) return { ok: false, label: "Interpretación automática", reason: "Tu organización no tiene servicios de IA" };
  return { ok: true, label: "IA de ArcGIS" };
}

/** Llamada al LLM. Devuelve texto. */
async function complete(ctx, system, user) {
  const c = cfg(ctx);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), c.timeoutMs ?? 20000);
  try {
    if (c.provider === "openai-chat") {
      const r = await fetch(c.endpoint, {
        method: "POST", signal: ctrl.signal, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: c.model, temperature: 0.3, messages: [{ role: "system", content: system }, { role: "user", content: user }] }),
      });
      const j = await r.json();
      return j.choices?.[0]?.message?.content ?? j.output_text ?? "";
    }
    // ArcGIS AI utility services (text_analyze)
    const hs = auth.portal.helperServices.aiUtilityServices;
    const url = c.endpoint || `${hs.url}${hs.api?.text_analyze ?? "/api/text/analyze"}`;
    const r = await fetch(url, {
      method: "POST", signal: ctrl.signal,
      headers: { "Content-Type": "application/json", "X-Esri-Authorization": `Bearer ${sessionToken()}`, "X-Esri-Request-Source": "ActividadesMadrid", "X-Esri-Portal-Host": new URL(auth.portalUrl).host },
      body: JSON.stringify({ text: user, prompt: system, instructions: system, language: "es" }),
    });
    const j = await r.json();
    if (!r.ok || j.success === false) throw new Error(j.error?.description ?? `IA ${r.status}`);
    return j.result ?? j.output ?? j.text ?? j.content ?? j.data?.result ?? j.data?.text ?? (typeof j === "string" ? j : JSON.stringify(j));
  } finally {
    clearTimeout(timer);
  }
}

const parseJson = (txt) => { const m = /\{[\s\S]*\}/.exec(txt ?? ""); return m ? JSON.parse(m[0]) : null; };

// -------------------------------------------------------------------------
// Intérprete local (sin IA)
// -------------------------------------------------------------------------
function parseLocal(text, data) {
  const t = norm(text);
  const out = { likes: [] };
  const now = Date.now();
  const dow = new Date().getDay();
  if (/pasado manana/.test(t)) out.when = startOfDay(now + 2 * DAY);
  else if (/\bmanana\b(?! por)/.test(t) && !/por la manana/.test(t)) out.when = startOfDay(now + DAY);
  else if (/\bhoy\b|esta tarde|esta noche|ahora/.test(t)) out.when = startOfDay(now);
  else if (/sabado|finde|fin de semana/.test(t)) out.when = startOfDay(now + ((6 - dow + 7) % 7) * DAY);
  else if (/domingo/.test(t)) out.when = startOfDay(now + ((7 - dow) % 7) * DAY);
  if (/nin[oa]s|peques|familia|hij[oa]s|bebe/.test(t)) out.who = "ninos";
  else if (/pareja|novi[oa]|cita/.test(t)) out.who = "pareja";
  else if (/amig/.test(t)) out.who = "amigos";
  else if (/mayores|abuel|jubilad/.test(t)) out.who = "mayores";
  else if (/\bsol[oa]\b/.test(t)) out.who = "solo";
  if (/gratis|gratuit|sin gastar|sin dinero/.test(t)) out.budget = 0;
  else if (/barat|economic/.test(t)) out.budget = 10;
  if (/por la manana|mananero/.test(t)) out.franja = "Mañana";
  else if (/tarde/.test(t)) out.franja = "Tarde";
  else if (/noche|nocturn/.test(t)) out.franja = "Noche";
  if (/rato|par de horas|poco tiempo/.test(t)) out.stops = 2;
  else if (/todo el dia|dia entero|dia completo|jornada completa/.test(t)) out.stops = 5;
  if (/metro|bus|transporte|coche|bici/.test(t)) out.mode = "transit";
  else if (/a pie|andando|paseando|caminando/.test(t)) out.mode = "walk";
  for (const th of THEMES) if (th.kw?.some((k) => t.includes(norm(k))) || t.includes(norm(th.title))) out.likes.push(th.id);
  const place = [...(data.hoods ?? []), ...(data.districts ?? [])].find((p) => p.name && t.includes(norm(p.name)));
  if (place) out.place = place.name;
  return out;
}

// -------------------------------------------------------------------------
// Con IA
// -------------------------------------------------------------------------
const SYSTEM_INTENT = (themes, today) => `Eres el asistente de un visor de actividades culturales de Madrid. Hoy es ${today}.
Convierte la petición del usuario en un JSON con EXACTAMENTE estas claves (omite las que no se deduzcan):
{"cuando":"hoy|manana|sabado|domingo|AAAA-MM-DD","con":"solo|pareja|ninos|amigos|mayores","temas":[ids],"gratis":true|false,"presupuesto":número en euros,"franja":"Mañana|Tarde|Noche","paradas":2|3|5,"modo":"walk|transit","lugar":"barrio o distrito de Madrid"}
Ids de temas válidos: ${themes}. Responde SOLO con el JSON.`;

const SYSTEM_STORY = `Eres un guía cultural de Madrid, cercano y breve. Te doy un plan ya calculado con actividades REALES.
No inventes actividades, horarios, precios ni lugares: usa sólo los datos dados.
Devuelve SOLO un JSON: {"titulo":"máx. 7 palabras","intro":"1 frase","paradas":["1 frase por parada, en orden"]}`;

/** Interpreta la petición: IA si está disponible, si no (o si falla) intérprete local. */
export async function interpret(ctx, text, data) {
  const local = parseLocal(text, data);
  const st = await aiStatus(ctx);
  if (!st.ok) return { intent: local, source: "local", reason: st.reason };
  try {
    const today = new Intl.DateTimeFormat("es-ES", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(Date.now());
    const j = parseJson(await complete(ctx, SYSTEM_INTENT(THEMES.map((x) => x.id).join(", "), today), text));
    if (!j) throw new Error("Respuesta sin JSON");
    const now = Date.now(), dow = new Date().getDay();
    const when = { hoy: startOfDay(now), manana: startOfDay(now + DAY), sabado: startOfDay(now + ((6 - dow + 7) % 7) * DAY), domingo: startOfDay(now + ((7 - dow) % 7) * DAY) }[norm(j.cuando)]
      ?? (/^\d{4}-\d{2}-\d{2}$/.test(j.cuando ?? "") ? startOfDay(new Date(`${j.cuando}T12:00:00`).getTime()) : undefined);
    const ai = {
      when, who: j.con, likes: (j.temas ?? []).filter((x) => THEMES.some((t) => t.id === x)),
      budget: j.gratis ? 0 : (typeof j.presupuesto === "number" ? j.presupuesto : undefined),
      franja: j.franja, stops: [2, 3, 5].includes(j.paradas) ? j.paradas : undefined, mode: j.modo, place: j.lugar,
    };
    // Lo que la IA no aporte lo completa el intérprete local
    const merged = { ...local };
    for (const [k, v] of Object.entries(ai)) if (v != null && !(Array.isArray(v) && !v.length)) merged[k] = v;
    return { intent: merged, source: "ai", label: st.label };
  } catch (err) {
    console.warn("[ai] interpretación", err);
    return { intent: local, source: "local", reason: "La IA no respondió: interpretación automática" };
  }
}

/** Narrativa del plan (sólo con IA). Devuelve null si no hay IA o falla. */
export async function narrate(ctx, request, dayLabel, stops) {
  if (cfg(ctx).narrative === false || !(await aiStatus(ctx)).ok) return null;
  try {
    const plan = stops.map((s, i) => `${i + 1}. ${s.r.title} — ${s.r.time || "sin hora"} — ${s.r.venue}${s.r.barrio ? ` (${s.r.barrio})` : ""} — ${s.r.free ? "gratis" : (s.r.price || "de pago")}`).join("\n");
    const j = parseJson(await complete(ctx, SYSTEM_STORY, `Petición: ${request}\nDía: ${dayLabel}\nPlan:\n${plan}`));
    if (!j?.titulo) return null;
    return { title: String(j.titulo).slice(0, 80), intro: String(j.intro ?? "").slice(0, 240), stops: (j.paradas ?? []).map((x) => String(x).slice(0, 200)) };
  } catch (err) {
    console.warn("[ai] narrativa", err);
    return null;
  }
}
