/* =========================================================================
   themeicons.js — Icono propio de cada categoría de actividad
   -------------------------------------------------------------------------
   Trazo fino sobre una ficha con el color de la categoría. Iconos dibujados
   a mano (24×24) para que todas las categorías tengan el mismo estilo.
   ========================================================================= */
import { themeById } from "./analysis.js";

const P = {
  musica: '<path d="M9 17.5V6l10-2.2v11.4"/><circle cx="6.6" cy="17.5" r="2.4"/><circle cx="16.6" cy="15.2" r="2.4"/><path d="M9 9.6l10-2.2"/>',
  escena: '<path d="M4 4.5h16v6.2a8 8 0 0 1-16 0z"/><path d="M8 9.2h2M14 9.2h2"/><path d="M8.6 13.4c1.9 1.9 4.9 1.9 6.8 0"/>',
  expo: '<rect x="3.5" y="4.5" width="17" height="15" rx="1.6"/><circle cx="9" cy="9.6" r="1.6"/><path d="M4 17l4.6-4.4 3.2 3 3.4-3.8L20 16.6"/>',
  cine: '<rect x="3" y="7.5" width="12.5" height="10.5" rx="2"/><path d="M15.5 11.2L21 8v9.5l-5.5-3.2"/><circle cx="7.3" cy="11.4" r="1.2"/>',
  taller: '<path d="M4.2 19.8l1-4.6L15.6 4.8a1.9 1.9 0 0 1 2.7 0l.9.9a1.9 1.9 0 0 1 0 2.7L8.8 18.8z"/><path d="M13.6 6.8l3.6 3.6"/><path d="M13 20h7"/>',
  letras: '<path d="M12 6.4C10 5 7 4.4 3.6 4.4v13.4c3.4 0 6.4.6 8.4 2 2-1.400 5-2 8.400-2V4.400C17 4.400 14 5 12 6.400z"/><path d="M12 6.400v13.400"/>',
  peques: '<path d="M12 2.800a6 6.600 0 0 1 6 6.600c0 3.600-2.700 6.400-6 6.400s-6-2.800-6-6.400a6 6.600 0 0 1 6-6.600z"/><path d="M12 15.800l-1.200 2h2.400z"/><path d="M12 17.800c0 1.700-1.800 1.700-1.800 3.400"/><path d="M9.600 7.200a3 3 0 0 1 2-1.400"/>',
  visitas: '<circle cx="12" cy="12" r="8.800"/><path d="M15.800 8.200l-2.300 5.300-5.300 2.300 2.300-5.300z"/><circle cx="12" cy="12" r=".6"/>',
  ciencia: '<path d="M9 3.200h6"/><path d="M10 3.200v5.600l-5 8.600a2.200 2.200 0 0 0 1.900 3.400h10.200a2.200 2.200 0 0 0 1.900-3.400l-5-8.600V3.200"/><path d="M7.400 14.600h9.200"/><circle cx="10.600" cy="17.400" r=".5"/>',
  deporte: '<path d="M12 20s-7.500-4.400-7.500-9.800A4.200 4.200 0 0 1 12 7.600a4.200 4.200 0 0 1 7.500 2.600c0 5.400-7.500 9.800-7.500 9.800z"/><path d="M4.800 12.200h3.600l1.400-2.600 2.400 4.800 1.400-2.200h5.600"/>',
  charla: '<path d="M3.500 4.500h11.500v8.500H9.200l-3.700 3v-3h-2z"/><path d="M17.500 9h3v8h-1.500v3l-3.600-3H11"/>',
  fiesta: '<path d="M11 3.200l1.700 4.900 4.900 1.700-4.900 1.700L11 16.400l-1.700-4.900-4.900-1.700 4.900-1.700z"/><path d="M18 15l.8 2.200 2.200.8-2.200.8L18 21l-.8-2.200-2.200-.8 2.200-.8z"/>',
  otros: '<circle cx="6" cy="12" r="1.400"/><circle cx="12" cy="12" r="1.400"/><circle cx="18" cy="12" r="1.400"/>',
};

/** Ficha con el icono de la categoría (id de tema). */
export function themeIcon(id, size = 34) {
  const box = document.createElement("span");
  box.className = "thico";
  box.style.setProperty("--c", themeById(id).color);
  box.style.setProperty("--s", `${size}px`);
  box.setAttribute("aria-hidden", "true");
  box.innerHTML = `<svg viewBox="0 0 24 24">${P[id] ?? P.otros}</svg>`;
  return box;
}
