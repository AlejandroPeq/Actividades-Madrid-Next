/* =========================================================================
   auth.js — Inicio de sesión con ArcGIS (OAuth 2.0, usuario)
   -------------------------------------------------------------------------
   Compartido por index.html y actividades.html. Pinta el botón de
   sesión en el elemento #authSlot de la cabecera.

   · OAuthInfo + IdentityManager (redirección, flowType "auto" = PKCE).
   · Configuración en conf.json → portal.oauth.appId (Client ID de unas
     credenciales OAuth 2.0 registradas en tu organización de ArcGIS,
     con las URL de redirección de la app).
   · Emite el evento "amv:auth" en window cuando cambia la sesión.
   ========================================================================= */

const CONF_URL = new URL("./conf.json", import.meta.url);

const state = {
  configured: false,
  portalUrl: "https://www.arcgis.com",
  info: null,
  esriId: null,
  portal: null,
  user: null,
  hasSession: false,        // hay credencial válida (tras volver del portal o sesión previa)
  ready: null,
  allowPrompt: false,       // sólo se redirige al portal cuando lo pide el usuario
  secured: new Set(),       // recursos privados que han pedido credenciales
};

export const auth = state;

const h = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text) n.textContent = text;
  return n;
};
const ico = (name) => { const i = document.createElement("calcite-icon"); i.icon = name; i.scale = "s"; i.setAttribute("aria-hidden", "true"); return i; };

/** Inicializa la sesión (una sola vez) y pinta el botón. */
export function initAuth(conf) {
  if (state.ready) return state.ready;
  state.ready = (async () => {
    render("loading");
    try {
      conf ??= await fetch(CONF_URL, { cache: "no-cache" }).then((r) => r.json());
      const o = conf.portal?.oauth ?? {};
      state.portalUrl = (conf.portal?.url ?? state.portalUrl).replace(/\/$/, "");
      state.configured = !!o.appId;
      const [OAuthInfo, esriId, Portal] = await $arcgis.import([
        "@arcgis/core/identity/OAuthInfo.js",
        "@arcgis/core/identity/IdentityManager.js",
        "@arcgis/core/portal/Portal.js",
      ]);
      state.esriId = esriId;
      installGuard(esriId);
      if (state.configured) {
        state.info = new OAuthInfo({
          appId: o.appId,
          portalUrl: state.portalUrl,
          popup: !!o.popup,
          flowType: o.flowType ?? "auto",
          preserveUrlHash: true,
          ...(o.popup && o.popupCallbackUrl ? { popupCallbackUrl: o.popupCallbackUrl } : {}),
        });
        esriId.registerOAuthInfos([state.info]);
        try {
          await esriId.checkSignInStatus(`${state.portalUrl}/sharing`);
          state.hasSession = true;
          await loadUser(Portal);
        } catch { /* sin sesión activa */ }
      }
    } catch (err) {
      console.warn("[auth]", err);
    }
    render();
    window.dispatchEvent(new CustomEvent("amv:auth", { detail: state }));
    return state;
  })();
  return state.ready;
}

/**
 * Evita la redirección automática al portal cuando la escena contiene
 * contenido privado: el contenido público se carga igualmente y el botón
 * de sesión avisa. Sólo se redirige cuando el usuario pulsa "Iniciar sesión".
 */
function installGuard(esriId) {
  if (esriId.__amvGuard) return;
  const original = esriId.getCredential.bind(esriId);
  esriId.__amvOriginalGetCredential = original;
  esriId.getCredential = (url, options = {}) => {
    // Con sesión válida (o credencial ya guardada para ese servidor) no hay que bloquear nada
    if (options.prompt === false || state.allowPrompt || state.user || state.hasSession || esriId.findCredential?.(url)) return original(url, options);
    if (!state.secured.has(url)) {
      state.secured.add(url);
      clearTimeout(installGuard.t);
      installGuard.t = setTimeout(() => {
        render();
        window.dispatchEvent(new CustomEvent("amv:auth-needed", { detail: [...state.secured] }));
      }, 400);
    }
    const err = new Error("Se necesita iniciar sesión para este contenido");
    err.name = "identity-manager:user-aborted";
    return Promise.reject(err);
  };
  esriId.__amvGuard = true;
}

async function loadUser(Portal) {
  Portal ??= await $arcgis.import("@arcgis/core/portal/Portal.js");
  const portal = new Portal({ url: state.portalUrl, authMode: "immediate" });
  await portal.load();
  state.portal = portal;
  state.user = portal.user ?? null;
}

/** Inicia sesión (redirige al portal; con popup, vuelve aquí sin recargar). */
export async function signIn() {
  if (!state.configured) { render("notice"); return false; }
  try {
    state.allowPrompt = true;
    await state.esriId.getCredential(`${state.portalUrl}/sharing`);
    await loadUser();
    render();
    window.dispatchEvent(new CustomEvent("amv:auth", { detail: state }));
    return true;
  } catch (err) {
    console.warn("[auth] inicio de sesión cancelado", err);
    return false;
  }
}

function signOut() {
  state.esriId?.destroyCredentials();
  window.location.reload();
}

// -------------------------------------------------------------------------
// Interfaz: botón + menú
// -------------------------------------------------------------------------
function placeMenu(btn, menu) {
  const r = btn.getBoundingClientRect();
  menu.style.top = `${r.bottom + 10}px`;
  menu.style.right = `${Math.max(8, window.innerWidth - r.right)}px`;
}

// Cierre del menú al pulsar fuera o Esc (registrado una sola vez)
let currentMenu = null;
document.addEventListener("click", (e) => {
  if (currentMenu && !document.getElementById("authSlot")?.contains(e.target) && !currentMenu.contains(e.target)) currentMenu.hidden = true;
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && currentMenu) currentMenu.hidden = true; });

function render(mode) {
  const slot = document.getElementById("authSlot");
  if (!slot) return;
  slot.replaceChildren();

  const btn = h("button", "auth-btn");
  btn.type = "button";
  const menu = h("div", "auth-menu");
  menu.hidden = true;
  menu.setAttribute("role", "menu");

  if (mode === "loading") {
    btn.disabled = true;
    btn.append(ico("user"), h("span", "auth-btn__label", "Sesión…"));
    slot.append(btn);
    return;
  }

  const u = state.user;
  if (u) {
    const av = h("span", "auth-avatar");
    if (u.thumbnailUrl) { const img = h("img"); img.alt = ""; img.src = u.thumbnailUrl; av.append(img); }
    else av.textContent = (u.fullName || u.username || "?").split(/\s+/).map((s) => s[0]).slice(0, 2).join("").toUpperCase();
    btn.append(av, h("span", "auth-btn__label", (u.fullName || u.username).split(" ")[0]), ico("caret-down"));
    btn.setAttribute("aria-label", `Sesión de ${u.fullName || u.username}`);

    const head = h("div", "auth-menu__head");
    head.append(h("strong", null, u.fullName || u.username), h("span", null, u.username));
    if (state.portal?.name) head.append(h("small", null, state.portal.name));
    const profile = h("a", "auth-menu__item");
    profile.href = `${state.portal?.url ?? state.portalUrl}/home/user.html?user=${encodeURIComponent(u.username)}`;
    profile.target = "_blank";
    profile.rel = "noopener";
    profile.append(ico("launch"), h("span", null, "Mi perfil en ArcGIS"));
    const out = h("button", "auth-menu__item");
    out.type = "button";
    out.append(ico("sign-out"), h("span", null, "Cerrar sesión"));
    out.addEventListener("click", signOut);
    menu.append(head, profile, out);
  } else {
    btn.append(ico("sign-in"), h("span", "auth-btn__label", "Iniciar sesión"));
    btn.setAttribute("aria-label", "Iniciar sesión con ArcGIS");
    if (state.secured.size) {
      btn.classList.add("has-secured");
      btn.title = "Esta escena tiene contenido privado: inicia sesión para verlo";
    }
    if (!state.configured || mode === "notice") {
      const note = h("div", "auth-menu__note");
      note.append(
        h("strong", null, "Inicio de sesión no configurado"),
        h("span", null, "Registra unas credenciales OAuth 2.0 en tu organización de ArcGIS y copia su Client ID en js/conf.json → portal.oauth.appId."),
      );
      menu.append(note);
    }
  }

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!u && state.configured) { signIn(); return; }
    menu.hidden = !menu.hidden;
    btn.setAttribute("aria-expanded", String(!menu.hidden));
    if (!menu.hidden) placeMenu(btn, menu);
  });
  currentMenu = menu;
  // El menú va en <body> con posición fija: la cabecera recorta su contenido
  document.querySelectorAll("body > .auth-menu").forEach((m) => m.remove());
  slot.append(btn);
  document.body.append(menu);
  if (mode === "notice") { menu.hidden = false; placeMenu(btn, menu); }
}
