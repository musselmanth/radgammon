// Feel-good visual effects for the big moments (hits, doubles, bearing off, points, primes, wins):
// glowing sparks and shockwave rings, confetti and fireworks on one full-screen 2D canvas over the
// page, neon pop-up words, a board shake, a colour flash and a buzz on phones. Glow comes only
// from radial gradients (sprites drawn once per colour) and additive blending, never SVG filters.
// Everything is skipped or toned down for people who prefer reduced motion.

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

let canvas = null;
let ctx = null;
let dpr = 1;
let parts = []; // live particles
let rings = []; // live shockwave rings
let raf = 0;
const sprites = new Map(); // colour -> glow sprite canvas
const MAX_PARTS = 500;

/** A theme colour from the page's CSS variables ('--hot', '--cool', ...). */
export const color = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/** Seat p's colour in the current theme. */
export const seatColor = (p) => color(p === 0 ? '--hot' : '--cool');

/** The effects canvas, made on first use and kept the size of the window. */
function surface() {
  if (canvas) return ctx;
  canvas = document.createElement('canvas');
  canvas.className = 'fx-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.append(canvas);
  ctx = canvas.getContext('2d');
  const fit = () => {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = innerWidth * dpr;
    canvas.height = innerHeight * dpr;
  };
  fit();
  window.addEventListener('resize', fit);
  return ctx;
}

/** A soft glowing dot in `c`: white-hot middle, the colour, then nothing (drawn once, reused). */
function sprite(c) {
  let s = sprites.get(c);
  if (s) return s;
  s = document.createElement('canvas');
  s.width = s.height = 64;
  const g = s.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.18, c);
  grad.addColorStop(0.5, c + '55');
  grad.addColorStop(1, c + '00');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  sprites.set(c, s);
  return s;
}

/** Run the animation while anything is alive. */
function run() {
  if (!raf) raf = requestAnimationFrame(frame);
}

let last = 0;
function frame(now) {
  raf = 0;
  const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016);
  last = now;
  const c = surface();
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, innerWidth, innerHeight);
  // Rings: an expanding glowing circle that thins and fades.
  rings = rings.filter((r) => (r.t += dt) < r.life);
  for (const r of rings) {
    const k = r.t / r.life;
    c.globalCompositeOperation = 'lighter';
    c.strokeStyle = r.color;
    c.globalAlpha = (1 - k) * 0.9;
    c.lineWidth = r.width * (1 - k) + 1;
    c.beginPath();
    c.arc(r.x, r.y, r.r0 + (r.r1 - r.r0) * (1 - Math.pow(1 - k, 3)), 0, Math.PI * 2);
    c.stroke();
  }
  // Particles: glowing sparks (additive) and confetti (paper, normal blending).
  parts = parts.filter((p) => (p.t += dt) < p.life);
  for (const p of parts) {
    p.vy += p.g * dt;
    p.vx *= 1 - p.drag * dt;
    p.vy *= 1 - p.drag * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    const k = p.t / p.life;
    if (p.kind === 'confetti') {
      p.rot += p.spin * dt;
      c.globalCompositeOperation = 'source-over';
      c.globalAlpha = k > 0.8 ? (1 - k) / 0.2 : 1;
      c.fillStyle = p.color;
      c.save();
      c.translate(p.x, p.y);
      c.rotate(p.rot);
      c.scale(1, Math.cos(p.rot * 1.7)); // tumbling paper
      c.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
      c.restore();
    } else {
      c.globalCompositeOperation = 'lighter';
      c.globalAlpha = 1 - k * k;
      const s = p.size * (1 - k * 0.5);
      c.drawImage(sprite(p.color), p.x - s / 2, p.y - s / 2, s, s);
      if (p.burst && p.t >= p.burst) {
        // A firework shell: bursts into sparks at the top of its climb.
        p.life = 0;
        sparks(p.x, p.y, { colors: p.colors, count: 70, speed: 260, size: 16, life: 1.3, g: 120 });
        ring(p.x, p.y, { color: p.colors[0], r1: 90, width: 5, life: 0.6 });
      }
    }
  }
  c.globalAlpha = 1;
  c.globalCompositeOperation = 'source-over';
  if (parts.length || rings.length) run();
  else {
    last = 0;
    c.clearRect(0, 0, innerWidth, innerHeight);
  }
}

/** Glowing sparks flying out from (x, y). */
export function sparks(
  x,
  y,
  { colors, count = 30, speed = 220, size = 14, life = 0.8, g = 300, drag = 2 } = {},
) {
  if (reduced()) count = Math.ceil(count / 4);
  count = Math.min(count, MAX_PARTS - parts.length);
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const v = speed * (0.35 + Math.random() * 0.65);
    parts.push({
      x,
      y,
      vx: Math.cos(a) * v,
      vy: Math.sin(a) * v,
      g,
      drag,
      t: 0,
      life: life * (0.6 + Math.random() * 0.4),
      size: size * (0.6 + Math.random() * 0.8),
      color: colors[i % colors.length],
    });
  }
  run();
}

/** A shockwave ring spreading from (x, y). */
export function ring(x, y, { color: c = '#ffffff', r0 = 6, r1 = 70, width = 6, life = 0.5 } = {}) {
  if (reduced()) return;
  rings.push({ x, y, color: c, r0, r1, width, life, t: 0 });
  run();
}

/** Confetti raining down from the top of the screen (`amount` pieces). */
export function confetti(amount = 140, colors = palette()) {
  if (reduced()) amount = Math.ceil(amount / 5);
  amount = Math.min(amount, MAX_PARTS - parts.length);
  for (let i = 0; i < amount; i++) {
    parts.push({
      kind: 'confetti',
      x: Math.random() * innerWidth,
      y: -20 - Math.random() * innerHeight * 0.4,
      vx: (Math.random() - 0.5) * 120,
      vy: 80 + Math.random() * 160,
      g: 140,
      drag: 0.8,
      t: 0,
      life: 3 + Math.random() * 1.5,
      size: 7 + Math.random() * 7,
      rot: Math.random() * 6,
      spin: (Math.random() - 0.5) * 10,
      color: colors[i % colors.length],
    });
  }
  run();
}

/** Fireworks: `shells` rockets fired up over `secs` seconds, each bursting into sparks. */
export function fireworks(shells = 6, secs = 2.5, colors = palette()) {
  if (reduced()) return;
  for (let i = 0; i < shells; i++) {
    setTimeout(
      () => {
        if (parts.length > MAX_PARTS - 80) return;
        const x = innerWidth * (0.15 + Math.random() * 0.7);
        const up = innerHeight * (0.45 + Math.random() * 0.3);
        const c = [colors[i % colors.length], colors[(i + 1) % colors.length], '#ffffff'];
        parts.push({
          x,
          y: innerHeight + 10,
          vx: (Math.random() - 0.5) * 60,
          vy: -Math.sqrt(2 * 400 * up),
          g: 400,
          drag: 0,
          t: 0,
          life: 5,
          burst: Math.sqrt((2 * up) / 400),
          size: 18,
          color: c[0],
          colors: c,
        });
        run();
      },
      (i / shells) * secs * 1000,
    );
  }
}

/** The theme's party colours: both seats, the middle accent and the yellow. */
export const palette = () => [color('--hot'), color('--cool'), color('--mid'), color('--yellow'), '#ffffff'];

/**
 * A big neon word popping up at page point (x, y) and floating away: "HIT!", "DOUBLES!".
 * `size` in px; `color` its glow.
 */
export function word(text, x, y, { color: c = color('--yellow'), size = 34, life = 1.1 } = {}) {
  const el = document.createElement('div');
  el.className = 'fx-word';
  el.textContent = text;
  el.style.setProperty('--glow', c);
  el.style.fontSize = `${size}px`;
  el.style.animationDuration = `${life}s`;
  el.addEventListener('animationend', () => el.remove());
  document.body.append(el);
  // Centred on (x, y), but kept whole on the screen (it grows to 1.25x as it pops in): smaller
  // if it wouldn't fit across, and at least half its width from each side.
  const room = innerWidth - 16;
  if (el.offsetWidth * 1.25 > room) el.style.fontSize = `${(size * room) / (el.offsetWidth * 1.25)}px`;
  const half = (el.offsetWidth * 1.25) / 2 + 8;
  el.style.left = `${Math.max(half, Math.min(innerWidth - half, x))}px`;
  el.style.top = `${Math.max(30, Math.min(innerHeight - 30, y))}px`;
}

/**
 * A message popping up as text over the middle of `el` (the board) for a moment, then fading: "No
 * moves" / "You can't play 6-5". Steadier and plainer than word(); a new one replaces the last.
 */
export function banner(el, title, text = '', { life = 2.2, delay = 0 } = {}) {
  setTimeout(() => {
    if (!el?.isConnected) return;
    document.querySelector('.fx-banner')?.remove();
    const card = document.createElement('div');
    card.className = 'fx-banner';
    card.setAttribute('role', 'status');
    const b = document.createElement('b');
    b.textContent = title;
    card.append(b);
    if (text) {
      const small = document.createElement('span');
      small.textContent = text;
      card.append(small);
    }
    const [x, y] = centre(el);
    card.style.left = `${x}px`;
    card.style.top = `${y}px`;
    card.style.animationDuration = `${life}s`;
    card.addEventListener('animationend', () => card.remove());
    document.body.append(card);
  }, delay);
}

/** Shake an element (the board) for a moment; `strength` in px. */
export function shake(el, strength = 6) {
  if (!el || reduced()) return;
  el.style.setProperty('--shake', `${strength}px`);
  el.classList.remove('fx-shake');
  void el.offsetWidth; // restart the animation
  el.classList.add('fx-shake');
  setTimeout(() => el.classList.remove('fx-shake'), 450);
}

/** A soft flash of colour over the whole screen. */
export function flash(c = color('--hot'), strength = 0.35) {
  if (reduced()) return;
  const el = document.createElement('div');
  el.className = 'fx-flash';
  el.style.setProperty('--flash', c);
  el.style.setProperty('--flash-a', String(strength));
  el.addEventListener('animationend', () => el.remove());
  document.body.append(el);
}

/** Restart a one-shot CSS animation class on an element (a score pop, a chip pulse). */
export function pop(el, cls) {
  if (!el) return;
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

/** A buzz on phones that can (Android); `pattern` in ms. */
export function buzz(pattern) {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    // not allowed here
  }
}

/** The middle of an element, in page coordinates. */
export function centre(el) {
  const r = el.getBoundingClientRect();
  return [r.left + r.width / 2, r.top + r.height / 2];
}
