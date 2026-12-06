/* =========================================================================
   perf.js — Rendimiento de la escena
   -------------------------------------------------------------------------
   Un RenderNode que llama a requestRender() en cada fotograma obliga al SDK
   a redibujar TODA la escena (edificios LOD2 incluidos) 60 veces por
   segundo, aunque la cámara esté quieta. Aquí se limita la cadencia de las
   animaciones propias (anillos, viento, columnas, volumen) y se pausan con
   la pestaña oculta. Mientras la cámara se mueve el SDK ya dibuja cada
   fotograma, así que la animación sigue siendo fluida.
   ========================================================================= */
const conf = { markerFps: 12, effectsFps: 30 };

export function setPerfConfig(c = {}) { Object.assign(conf, c); }
export const perfConfig = () => conf;

/** Pide el siguiente fotograma de un RenderNode a una cadencia máxima (fps). */
export function scheduleRender(node, fps = conf.effectsFps) {
  if (node.__amvPending || !fps) return;
  node.__amvPending = true;
  setTimeout(() => {
    node.__amvPending = false;
    if (node.destroyed) return;
    if (document.hidden) { document.addEventListener("visibilitychange", () => scheduleRender(node, fps), { once: true }); return; }
    node.requestRender();
  }, 1000 / fps);
}

/** Perfil de calidad del SDK según el dispositivo ("auto") o el configurado. */
export function qualityFor(setting) {
  if (setting && setting !== "auto") return setting;
  const mobile = window.matchMedia("(max-width: 760px)").matches || /Android|iPhone|iPad/i.test(navigator.userAgent);
  if (mobile) return "low";
  const cores = navigator.hardwareConcurrency ?? 4, mem = navigator.deviceMemory ?? 8;
  return cores >= 8 && mem >= 8 ? "high" : "medium";
}
