/* =========================================================================
   pwa.js — Registra el service worker (app instalable). Ver sw.js.
   ========================================================================= */
if ("serviceWorker" in navigator && window.isSecureContext) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch((err) => console.warn("[pwa] service worker", err));
  });
}
