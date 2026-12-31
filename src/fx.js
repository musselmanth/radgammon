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
let budget = MAX_PARTS; // the most particles alive at once (more during a big show: setBudget)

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

/**
 * How many particles may be alive at once: `n` during a big show (celebrate.js), or back to the
 * usual with no argument. A device that can't keep up gets fewer as it goes (see frame).
 */
export function setBudget(n = MAX_PARTS) {
  budget = n;
}

const papers = new Map(); // name -> picture of a thing that flutters down like confetti
/** A small picture to rain down: a 'bill' ($), or a 'checker' in colour `c` (drawn once, reused). */
function paper(name, c) {
  const key = name + c;
  let s = papers.get(key);
  if (s) return s;
  s = document.createElement('canvas');
  const g = s.getContext('2d');
  if (name === 'bill') {
    [s.width, s.height] = [80, 40];
    g.fillStyle = '#2fbf71';
    g.fillRect(0, 0, 80, 40);
    g.strokeStyle = '#d6ffe6';
    g.lineWidth = 3;
    g.strokeRect(5, 5, 70, 30);
    g.fillStyle = '#d6ffe6';
    g.font = '900 26px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('$', 40, 21);
  } else {
    s.width = s.height = 48;
    const disc = (r, fill) => {
      g.fillStyle = fill;
      g.beginPath();
      g.arc(24, 24, r, 0, Math.PI * 2);
      g.fill();
    };
    disc(23, c);
    disc(16, 'rgba(0,0,0,0.25)');
    disc(13, c);
    disc(5, 'rgba(255,255,255,0.7)');
  }
  papers.set(key, s);
  return s;
}

/** Run the animation while anything is alive. */
function run() {
  if (!raf) raf = requestAnimationFrame(frame);
}

let last = 0;
let pace = 0.016; // seconds per frame, smoothed
function frame(now) {
  raf = 0;
  const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016);
  // Struggling (under ~24 frames a second) with a big show's budget: allow fewer particles.
  pace += (dt - pace) * 0.08;
  if (pace > 0.042 && budget > MAX_PARTS) budget = Math.max(MAX_PARTS, budget * 0.97);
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
      if (p.img) {
        const tall = (p.size * p.img.height) / p.img.width;
        c.drawImage(p.img, -p.size / 2, -tall / 2, p.size, tall);
      } else c.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
      c.restore();
    } else if (p.kind === 'smoke') {
      c.globalCompositeOperation = 'source-over';
      c.globalAlpha = (1 - k) * 0.35;
      const s = p.size * (1 + k * 2.5);
      c.drawImage(sprite(p.color), p.x - s / 2, p.y - s / 2, s, s);
    } else {
      c.globalCompositeOperation = 'lighter';
      c.globalAlpha = 1 - k * k;
      const s = p.size * (1 - k * 0.5);
      c.drawImage(sprite(p.color), p.x - s / 2, p.y - s / 2, s, s);
      if (p.trail && parts.length < budget)
        parts.push({
          ...{ x: p.x, y: p.y, vx: (Math.random() - 0.5) * 30, vy: 40, g: 60, drag: 1, t: 0 },
          ...{ life: 0.5, size: 9, color: p.color },
        });
      if (p.burst && p.t >= p.burst) {
        // A firework shell at the top of its climb (or a crackling star): it bursts.
        p.life = 0;
        p.then(p);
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

/**
 * Glowing sparks flying out from (x, y). `even`: all at the same speed, evenly spaced (a ring);
 * `then(p)`: called for each towards the end of its life (it may burst again).
 */
export function sparks(
  x,
  y,
  { colors, count = 30, speed = 220, size = 14, life = 0.8, g = 300, drag = 2, even = false, then } = {},
) {
  if (reduced()) count = Math.ceil(count / 4);
  count = Math.min(count, budget - parts.length);
  for (let i = 0; i < count; i++) {
    const a = even ? (i / count) * Math.PI * 2 : Math.random() * Math.PI * 2;
    const v = even ? speed : speed * (0.35 + Math.random() * 0.65);
    parts.push({
      ...(then ? { then, burst: life * (0.4 + Math.random() * 0.2) } : {}),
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

/**
 * What falls: a paper of `size`, or a picture of a dollar bill or a checker ('bill', 'checker'),
 * as the fields of a particle.
 */
const piece = (what, c) => ({
  kind: 'confetti',
  color: c,
  size:
    what === 'bill'
      ? 30 + Math.random() * 14
      : what === 'checker'
        ? 16 + Math.random() * 12
        : 7 + Math.random() * 7,
  img: what === 'paper' ? null : paper(what, c),
  rot: Math.random() * 6,
  spin: (Math.random() - 0.5) * 10,
  t: 0,
});

/**
 * Confetti raining down from the top of the screen (`amount` pieces); `what`: 'paper', 'bill'
 * (dollars) or 'checker'.
 */
export function confetti(amount = 140, colors = palette(), what = 'paper') {
  if (reduced()) amount = Math.ceil(amount / 5);
  amount = Math.min(amount, budget - parts.length);
  for (let i = 0; i < amount; i++) {
    parts.push({
      ...piece(what, colors[i % colors.length]),
      x: Math.random() * innerWidth,
      y: -20 - Math.random() * innerHeight * 0.4,
      vx: (Math.random() - 0.5) * 120,
      vy: 80 + Math.random() * 160,
      g: 140,
      drag: 0.8,
      life: 3 + Math.random() * 1.5,
    });
  }
  run();
}

/**
 * A cannon shot from (x, y) towards `angle` (radians, 0 = right, -PI/2 = up): a muzzle flash,
 * smoke, sparks and `amount` pieces of confetti thrown far across the screen.
 */
export function cannon(x, y, angle, { amount = 90, colors = palette(), what = 'paper' } = {}) {
  if (reduced()) return;
  const reach = Math.hypot(innerWidth, innerHeight);
  const fly = (spread, v) => {
    const a = angle + (Math.random() - 0.5) * spread;
    return { x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v };
  };
  const room = () => budget - parts.length;
  for (let i = 0; i < Math.min(amount, room()); i++)
    parts.push({
      ...piece(what, colors[i % colors.length]),
      ...fly(0.75, reach * (0.7 + Math.random() * 1.5)),
      g: 420,
      drag: 1.7,
      life: 2.6 + Math.random() * 1.6,
    });
  for (let i = 0; i < Math.min(26, room()); i++)
    parts.push({
      ...fly(0.5, reach * (0.3 + Math.random() * 0.9)),
      ...{
        g: 200,
        drag: 3,
        t: 0,
        life: 0.4 + Math.random() * 0.4,
        size: 22,
        color: colors[i % colors.length],
      },
    });
  for (let i = 0; i < Math.min(10, room()); i++)
    parts.push({
      ...fly(0.9, 60 + Math.random() * 260),
      ...{
        kind: 'smoke',
        g: -40,
        drag: 2,
        t: 0,
        life: 0.9 + Math.random() * 0.6,
        size: 50,
        color: '#b9b2dd',
      },
    });
  parts.push({ x, y, vx: 0, vy: 0, g: 0, drag: 0, t: 0, life: 0.16, size: 240, color: '#ffd23f' });
  ring(x, y, { color: '#ffffff', r1: 130, width: 9, life: 0.35 });
  run();
}

const GOLD = '#ffd23f';
/** The ways a firework shell can burst at (x, y) in colours `c`. */
const BURSTS = {
  ball: (x, y, c) => sparks(x, y, { colors: c, count: 70, speed: 260, size: 16, life: 1.3, g: 120 }),
  ring: (x, y, c) => {
    sparks(x, y, { colors: [c[0]], count: 40, speed: 330, size: 18, life: 1.2, g: 80, even: true });
    sparks(x, y, { colors: [c[1]], count: 24, speed: 170, size: 16, life: 1.2, g: 80, even: true });
  },
  // Long golden streamers that droop.
  willow: (x, y) =>
    sparks(x, y, {
      colors: [GOLD, '#fff3b0', '#ff9d3f'],
      count: 90,
      speed: 420,
      size: 13,
      life: 2.6,
      g: 190,
      drag: 2.6,
    }),
  // Stars that each burst again.
  crackle: (x, y, c) =>
    sparks(x, y, {
      ...{ colors: c, count: 26, speed: 380, size: 18, life: 1.4, g: 100 },
      then: (p) =>
        sparks(p.x, p.y, { colors: ['#ffffff', GOLD], count: 7, speed: 130, size: 10, life: 0.5, g: 60 }),
    }),
};

/**
 * One firework: a rocket climbing from the bottom of the screen to (x, y), then bursting in
 * `style` (one of BURSTS); `onBurst(x)` as it does, e.g. for its sound.
 */
export function shell(x, y, { colors = palette(), style = 'ball', onBurst } = {}) {
  if (reduced() || parts.length > budget - 20) return;
  const up = innerHeight + 10 - y;
  parts.push({
    ...{ x: x + (Math.random() - 0.5) * 60, y: innerHeight + 10, vy: -Math.sqrt(2 * 900 * up) },
    ...{ g: 900, drag: 0, t: 0, life: 5, size: 18, color: colors[0], trail: true },
    vx: 0,
    burst: Math.sqrt((2 * up) / 900),
    then: (p) => {
      BURSTS[style](p.x, p.y, colors);
      ring(p.x, p.y, { color: colors[0], r1: 110, width: 5, life: 0.6 });
      onBurst?.(p.x);
    },
  });
  run();
}

/** Fireworks: `shells` rockets fired up over `secs` seconds, each bursting into sparks. */
export function fireworks(shells = 6, secs = 2.5, colors = palette()) {
  if (reduced()) return;
  for (let i = 0; i < shells; i++) {
    setTimeout(
      () => {
        const c = [colors[i % colors.length], colors[(i + 1) % colors.length], '#ffffff'];
        const up = innerHeight * (0.45 + Math.random() * 0.3);
        shell(innerWidth * (0.15 + Math.random() * 0.7), innerHeight - up, { colors: c });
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
