/* =========================================================================
   Pantalla de bienvenida — fondo interactivo de partículas
   -------------------------------------------------------------------------
   · Malla urbana 3D en perspectiva (wireframe + nodos) que "vuela" hacia
     el norte y ondula como un terreno vivo.
   · El cursor actúa como pozo gravitatorio que eleva la malla y une las
     partículas flotantes cercanas (constelación).
   · Clic en el fondo = onda expansiva que recorre la malla.
   · "Entrar" = pantalla de carga con el logo (la misma que abre el visor).
   Rendimiento: Canvas 2D, toda la malla en 2 llamadas de dibujo con
   degradado compartido, DPR limitado, pausa en pestañas ocultas y
   respeto a prefers-reduced-motion.
   ========================================================================= */

import { initAuth } from "./auth.js";

const TARGET_URL = "actividades.html";
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const finePointer = window.matchMedia("(pointer: fine)").matches;

const canvas = document.getElementById("particles");
const ctx = canvas.getContext("2d", { alpha: false });

const COLORS = { bg: "#05080e", a: "60,242,196", b: "110,155,255" };

// ---- Estado -------------------------------------------------------------
let W = 0, H = 0, DPR = 1;
let cols = 0, rows = 0;
const SPACING = 46;
const Z_NEAR = 40;
let depth = 0;          // profundidad total de la malla
let zOffset = 0;        // desplazamiento hacia el norte
let speed = 38;         // unidades/seg
let targetSpeed = 38;
let time = 0;
let leaving = false;

const mouse = { x: -9999, y: -9999, sx: -9999, sy: -9999, active: false };
const ripples = [];     // { x, y, t }
let motes = [];
let screenX, screenY, lift; // buffers por nodo
let rowOrder = [];

// Sprite de brillo pre-renderizado (mucho más rápido que shadowBlur)
const glow = (() => {
  const c = document.createElement("canvas");
  const s = 64; c.width = c.height = s;
  const g = c.getContext("2d");
  const grd = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  grd.addColorStop(0, "rgba(255,255,255,1)");
  grd.addColorStop(0.18, `rgba(${COLORS.a},0.85)`);
  grd.addColorStop(0.5, `rgba(${COLORS.a},0.2)`);
  grd.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grd; g.fillRect(0, 0, s, s);
  return c;
})();

// ---- Inicialización / redimensionado ------------------------------------
function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 1.5);
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = Math.round(W * DPR);
  canvas.height = Math.round(H * DPR);
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);

  // Densidad adaptativa a la pantalla
  cols = Math.min(80, Math.max(36, Math.round(W / 22)));
  rows = Math.min(48, Math.max(26, Math.round(H / 18)));
  depth = rows * SPACING;
  const n = cols * rows;
  screenX = new Float32Array(n);
  screenY = new Float32Array(n);
  lift = new Float32Array(n);
  rowOrder = Array.from({ length: rows }, (_, i) => i);

  const moteCount = Math.round(Math.min(120, Math.max(40, (W * H) / 14000)));
  motes = Array.from({ length: moteCount }, () => newMote(true));
}

function newMote(randomY) {
  return {
    x: Math.random() * W,
    y: randomY ? Math.random() * H : H + 10,
    vx: (Math.random() - 0.5) * 6,
    vy: -(6 + Math.random() * 16),
    r: 0.6 + Math.random() * 1.8,
    p: Math.random() * Math.PI * 2,
  };
}

// ---- Terreno ---------------------------------------------------------------
function terrain(x, zw, t) {
  return (
    26 * Math.sin(x * 0.0055 + t * 0.5) * Math.cos(zw * 0.0075 - t * 0.35) +
    12 * Math.sin((x + zw) * 0.013 + t * 0.9) +
    6 * Math.cos(x * 0.021 - zw * 0.017 + t * 1.3)
  );
}

// ---- Bucle -------------------------------------------------------------------
let last = performance.now();
let raf = 0;

function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  time += dt;

  speed += (targetSpeed - speed) * Math.min(1, dt * (leaving ? 2.2 : 3));
  zOffset += speed * dt;

  // Suavizado del cursor
  mouse.sx += (mouse.x - mouse.sx) * Math.min(1, dt * 8);
  mouse.sy += (mouse.y - mouse.sy) * Math.min(1, dt * 8);

  draw(dt);
  raf = requestAnimationFrame(frame);
}

function draw(dt) {
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, W, H);

  // Cámara con parallax según cursor
  const nx = mouse.active ? (mouse.sx / W - 0.5) : 0;
  const ny = mouse.active ? (mouse.sy / H - 0.5) : 0;
  const camX = nx * 120;
  const camH = 150 + ny * -40;
  const horizon = H * 0.34 + ny * 20;
  const f = Math.max(W, H) * 0.62;
  const halfW = (cols - 1) * SPACING * 0.5;
  const sigma2 = 2 * 140 * 140;

  // Orden de filas de lejos a cerca (las filas "dan la vuelta")
  for (let r = 0; r < rows; r++) rowOrder[r] = r;
  const rowZ = (r) => ((r * SPACING - zOffset) % depth + depth) % depth + Z_NEAR;
  rowOrder.sort((a, b) => rowZ(b) - rowZ(a));

  // Proyección
  for (let r = 0; r < rows; r++) {
    const z = rowZ(r);
    const zw = z + zOffset;
    const k = f / z;
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const x = c * SPACING - halfW;
      let y = terrain(x, zw, time);

      const px = W / 2 + (x - camX) * k;
      const pyBase = horizon + (camH - y) * k;

      // Pozo gravitatorio del cursor (en espacio de pantalla)
      let l = 0;
      if (mouse.active && !leaving) {
        const dx = px - mouse.sx, dy = pyBase - mouse.sy;
        l = Math.exp(-(dx * dx + dy * dy) / sigma2);
      }
      // Ondas expansivas
      let rp = 0;
      for (let j = 0; j < ripples.length; j++) {
        const R = ripples[j];
        const age = time - R.t;
        const front = age * 700;
        const dx = px - R.x, dy = pyBase - R.y;
        const d = Math.sqrt(dx * dx + dy * dy);
        const band = d - front;
        rp += Math.exp(-(band * band) / 6000) * Math.exp(-age * 0.9);
      }
      y += l * 70 + rp * 55;
      lift[i] = Math.min(1, l + rp);
      screenX[i] = px;
      screenY[i] = horizon + (camH - y) * k;
    }
  }

  // Degradado vertical compartido: lejos azul transparente → cerca turquesa
  const grad = ctx.createLinearGradient(0, horizon - 20, 0, H);
  grad.addColorStop(0, `rgba(${COLORS.b},0)`);
  grad.addColorStop(0.25, `rgba(${COLORS.b},0.22)`);
  grad.addColorStop(1, `rgba(${COLORS.a},0.5)`);

  // Wireframe: una sola ruta para filas + columnas
  ctx.beginPath();
  for (let o = 0; o < rows; o++) {
    const base = rowOrder[o] * cols;
    ctx.moveTo(screenX[base], screenY[base]);
    for (let c = 1; c < cols; c++) ctx.lineTo(screenX[base + c], screenY[base + c]);
  }
  for (let c = 0; c < cols; c += 2) {
    // columnas en orden de profundidad, cortando en el salto de envoltura
    let prevZ = -1;
    for (let o = 0; o < rows; o++) {
      const r = rowOrder[o];
      const z = rowZ(r);
      const i = r * cols + c;
      if (o === 0 || z > prevZ) ctx.moveTo(screenX[i], screenY[i]);
      else ctx.lineTo(screenX[i], screenY[i]);
      prevZ = z;
    }
  }
  ctx.strokeStyle = grad;
  ctx.lineWidth = 0.6;
  ctx.stroke();

  // Nodos: una sola ruta
  ctx.beginPath();
  for (let o = 0; o < rows; o++) {
    const r = rowOrder[o];
    const s = Math.max(0.7, Math.min(2.6, (f / rowZ(r)) * 1.4));
    const base = r * cols;
    for (let c = 0; c < cols; c++) {
      const i = base + c;
      ctx.rect(screenX[i] - s / 2, screenY[i] - s / 2, s, s);
    }
  }
  ctx.fillStyle = grad;
  ctx.fill();

  // Nodos activados por cursor/ondas: brillo aditivo
  ctx.globalCompositeOperation = "lighter";
  for (let i = 0, n = cols * rows; i < n; i++) {
    const l = lift[i];
    if (l < 0.18) continue;
    const s = 6 + l * 16;
    ctx.globalAlpha = l * 0.75;
    ctx.drawImage(glow, screenX[i] - s / 2, screenY[i] - s / 2, s, s);
  }
  ctx.globalAlpha = 1;

  drawMotes(dt);
  ctx.globalCompositeOperation = "source-over";

  // Limpieza de ondas
  for (let j = ripples.length - 1; j >= 0; j--) if (time - ripples[j].t > 3.2) ripples.splice(j, 1);
}

function drawMotes(dt) {
  const linkR = 170, linkR2 = linkR * linkR;

  ctx.lineWidth = 0.8;
  for (const m of motes) {
    m.p += dt;
    m.x += (m.vx + Math.sin(m.p * 0.7) * 6) * dt;
    m.y += m.vy * dt;

    // Atracción suave hacia el cursor
    if (mouse.active) {
      const dx = mouse.sx - m.x, dy = mouse.sy - m.y;
      const d2 = dx * dx + dy * dy;
      if (d2 < linkR2) {
        const a = 1 - d2 / linkR2;
        m.x += dx * a * dt * 0.6; m.y += dy * a * dt * 0.6;
        ctx.strokeStyle = `rgba(${COLORS.a},${a * 0.45})`;
        ctx.beginPath(); ctx.moveTo(m.x, m.y); ctx.lineTo(mouse.sx, mouse.sy); ctx.stroke();
      }
    }

    if (m.y < -20 || m.x < -20 || m.x > W + 20) Object.assign(m, newMote(false));

    const s = m.r * 7;
    ctx.globalAlpha = 0.35 + 0.35 * Math.sin(m.p * 1.7) ** 2;
    ctx.drawImage(glow, m.x - s / 2, m.y - s / 2, s, s);
  }
  ctx.globalAlpha = 1;

  // Núcleo del cursor
  if (mouse.active && !leaving) {
    ctx.globalAlpha = 0.9;
    ctx.drawImage(glow, mouse.sx - 14, mouse.sy - 14, 28, 28);
    ctx.globalAlpha = 1;
  }
}

// ---- Interacción -------------------------------------------------------------
window.addEventListener("pointermove", (e) => {
  mouse.x = e.clientX; mouse.y = e.clientY;
  if (!mouse.active) { mouse.sx = mouse.x; mouse.sy = mouse.y; mouse.active = true; }
}, { passive: true });

document.documentElement.addEventListener("pointerleave", () => { mouse.active = false; });

window.addEventListener("pointerdown", (e) => {
  if (e.target.closest(".welcome-card, a, button")) return;
  ripples.push({ x: e.clientX, y: e.clientY, t: time });
  if (ripples.length > 6) ripples.shift();
});

// Tarjeta: inclinación 3D sutil + borde luminoso que sigue al cursor
const card = document.getElementById("welcomeCard");
if (finePointer && !reduceMotion) {
  window.addEventListener("pointermove", (e) => {
    if (leaving) return;
    const r = card.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width;
    const py = (e.clientY - r.top) / r.height;
    card.style.setProperty("--mx", `${px * 100}%`);
    card.style.setProperty("--my", `${py * 100}%`);
    const rx = Math.max(-1, Math.min(1, (e.clientY / H - 0.5) * 2)) * -4;
    const ry = Math.max(-1, Math.min(1, (e.clientX / W - 0.5) * 2)) * 6;
    card.style.transform = `perspective(1000px) rotateX(${rx}deg) rotateY(${ry}deg)`;
  }, { passive: true });
}

// Entrar al visor: se muestra la pantalla de carga (idéntica a la del visor)
// y se navega en cuanto ha aparecido, para que la transición sea continua.
const loader = document.getElementById("pageLoader");
function enter() {
  if (leaving) return;
  leaving = true;
  card.style.transform = "";
  loader.hidden = false;
  void loader.offsetWidth; // fuerza el reflow para que la transición de opacidad se aplique
  document.body.classList.add("is-leaving");
  setTimeout(() => { window.location.href = TARGET_URL; }, reduceMotion ? 0 : 420);
}

document.getElementById("btnEnter").addEventListener("click", enter);
window.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.target.closest?.("button, a, input, [role='menu']")) return;
  enter();
});

// Al volver con el botón "atrás" (bfcache) restaurar el estado
window.addEventListener("pageshow", (e) => {
  if (e.persisted) {
    leaving = false;
    document.body.classList.remove("is-leaving");
    loader.hidden = true;
    motes = motes.map(() => newMote(true));
  }
});

// Pausa en segundo plano
document.addEventListener("visibilitychange", () => {
  if (document.hidden) cancelAnimationFrame(raf);
  else if (!reduceMotion) { last = performance.now(); raf = requestAnimationFrame(frame); }
});

let resizeTimer = 0;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { resize(); if (reduceMotion) draw(0); }, 120);
});

document.getElementById("year").textContent = new Date().getFullYear();

resize();
if (reduceMotion) draw(0);
else raf = requestAnimationFrame(frame);

// Sesión de ArcGIS en la cabecera (compartida con el visor)
initAuth();

// Bloque del calendario en la cabecera: fecha de hoy
{
  const now = new Date();
  document.getElementById("calBlockDay").textContent = String(now.getDate());
  document.getElementById("calBlockDow").textContent = new Intl.DateTimeFormat("es-ES", { weekday: "short" }).format(now).replace(".", "");
  document.getElementById("calBlockMonth").textContent = new Intl.DateTimeFormat("es-ES", { month: "short" }).format(now).replace(".", "");
}
