/* =========================================================================
   sw.js — Service worker de la app instalable (PWA)
   -------------------------------------------------------------------------
   · Sólo atiende los archivos de la propia app (mismo origen): HTML, CSS, JS,
     configuración, iconos y fuentes. El SDK de ArcGIS, los mapas y los
     servicios de datos van siempre directos a la red, sin pasar por aquí.
   · «Red primero»: cada archivo se pide al servidor (revalidando), de modo que
     una publicación nueva se ve en la siguiente apertura; la copia guardada
     sólo se usa si no hay conexión.
   · Sin conexión se abre el armazón de la app; los datos necesitan red.
   ========================================================================= */
const VERSION = "0.3.0";            // subir al publicar: limpia las copias anteriores
const CACHE = `amv-${VERSION}`;
const SHELL = ["./", "index.html", "actividades.html", "css/style.css", "js/conf.json", "manifest.webmanifest",
  "resources/icons/favicon.svg", "resources/icons/icon-192.png", "resources/images/logos/logo-actividades.svg"];

const OFFLINE = `<!DOCTYPE html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Actividades Madrid · Sin conexión</title>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0f17;color:#e8edf4;font:16px/1.5 system-ui,sans-serif;text-align:center">
<div style="padding:24px;max-width:320px"><h1 style="font-size:20px;margin:0 0 8px;color:#3CF2C4">Sin conexión</h1>
<p style="margin:0 0 20px;color:#8a96a5">El mapa y las actividades necesitan conexión a Internet.</p>
<button onclick="location.reload()" style="background:none;border:1px solid #3CF2C4;color:#3CF2C4;padding:10px 18px;font:inherit;cursor:pointer">Reintentar</button></div></body></html>`;

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith("amv-") && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;           // ArcGIS, datos, tiempo…: directos
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fetch(req, { cache: "no-cache" });    // revalida: nunca una versión vieja
      if (res.ok && res.type === "basic") cache.put(req, res.clone());
      return res;
    } catch {
      const hit = await cache.match(req, { ignoreSearch: req.mode === "navigate" });
      if (hit) return hit;
      if (req.mode === "navigate") return new Response(OFFLINE, { headers: { "Content-Type": "text/html; charset=utf-8" } });
      return Response.error();
    }
  })());
});
