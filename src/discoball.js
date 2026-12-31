// The disco balls of the backgammon show (celebrate.js): each a turning sphere of little mirrors
// drawn on its own canvas, every tile catching the lights in its own way, with flares where one
// shines straight at you; and the light they throw around: spots and beams sweeping across the
// whole screen, on one canvas over everything. Gradients and additive blending only, no filters.

const ROWS = 15; // rows of mirrors from pole to pole
const SPOTS = 140; // light spots thrown by each ball

/** A fixed "random" number in [0, 1) for a tile. */
const hash = (a, b) => {
  const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return v - Math.floor(v);
};
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** Every mirror on a ball: its latitude, longitude, half its width, and how it's tilted. */
const TILES = Array.from({ length: ROWS }, (_, r) => {
  const lat = ((r + 0.5) / ROWS - 0.5) * Math.PI;
  const n = Math.max(4, Math.round(2 * ROWS * Math.cos(lat)));
  return Array.from({ length: n }, (_, j) => ({
    lat,
    lon: (j / n) * Math.PI * 2,
    half: Math.PI / n,
    seed: hash(r + 1, j + 1),
  }));
}).flat();

/** Draw a ball turned by `turn` on its canvas (`s` pixels across, with room around for flares). */
function drawBall(c, s, turn, lights) {
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, s, s);
  c.translate(s / 2, s / 2);
  const R = s * 0.36;
  c.globalCompositeOperation = 'source-over';
  c.fillStyle = '#0b0820'; // the gaps between the mirrors
  c.beginPath();
  c.arc(0, 0, R, 0, Math.PI * 2);
  c.fill();
  const h = (Math.PI / ROWS / 2) * 0.88;
  const flares = [];
  for (const t of TILES) {
    const lon = t.lon + turn;
    const facing = Math.cos(lon) * Math.cos(t.lat);
    if (Math.cos(lon) < 0.02) continue; // round the back
    // What it reflects: the dark room, one of the coloured lights, or a white one head on.
    const sweep = 0.5 + 0.5 * Math.sin(lon * 5 + t.lat * 4 + t.seed * 6.28);
    const lit = Math.pow(Math.max(0, Math.sin(lon * 0.9 + 1.1) * Math.cos(t.lat + 0.55)), 3);
    const shine = Math.pow(sweep, 7);
    const col = lights[Math.floor(t.seed * 97) % lights.length];
    const k = 0.2 + 0.45 * sweep + 0.4 * lit;
    const white = Math.min(1, shine * 0.95 + lit * 0.65);
    const mix = col.map((v) => Math.round(Math.min(255, (v * k + 45 * lit) * (1 - white) + 255 * white)));
    c.fillStyle = `rgb(${mix})`;
    const w = t.half * 0.88;
    const at = (la, lo) => [Math.sin(lo) * Math.cos(la) * R, Math.sin(la) * R];
    c.beginPath();
    c.moveTo(...at(t.lat - h, lon - w));
    c.lineTo(...at(t.lat - h, lon + w));
    c.lineTo(...at(t.lat + h, lon + w));
    c.lineTo(...at(t.lat + h, lon - w));
    c.fill();
    if (shine > 0.82 && facing > 0.35 && t.seed > 0.72)
      flares.push([...at(t.lat, lon), (shine - 0.82) / 0.18]);
  }
  // Round it: a shadow at the edge, a soft highlight.
  const shade = c.createRadialGradient(-R * 0.35, -R * 0.4, R * 0.1, 0, 0, R);
  shade.addColorStop(0, 'rgba(255,255,255,0.4)');
  shade.addColorStop(0.35, 'rgba(255,255,255,0)');
  shade.addColorStop(0.7, 'rgba(8,4,30,0)');
  shade.addColorStop(1, 'rgba(8,4,30,0.72)');
  c.fillStyle = shade;
  c.beginPath();
  c.arc(0, 0, R, 0, Math.PI * 2);
  c.fill();
  // Flares: a glow with a four-pointed star.
  c.globalCompositeOperation = 'lighter';
  for (const [x, y, a] of flares) {
    const r = R * (0.25 + 0.35 * a);
    const g = c.createRadialGradient(x, y, 0, x, y, r * 0.6);
    g.addColorStop(0, `rgba(255,255,255,${a})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.fillRect(x - r, y - r, r * 2, r * 2);
    c.fillStyle = `rgba(255,255,255,${a * 0.9})`;
    const n = r * 0.05;
    c.beginPath();
    c.moveTo(x - r, y);
    for (const [dx, dy] of [
      [-n, -n],
      [0, -r],
      [n, -n],
      [r, 0],
      [n, n],
      [0, r],
      [-n, n],
    ])
      c.lineTo(x + dx, y + dy);
    c.fill();
  }
}

/** A soft-edged spot of light in colour `c`, to be stretched into place. */
function spotSprite([r, g, b]) {
  const s = document.createElement('canvas');
  s.width = s.height = 64;
  const x = s.getContext('2d');
  const grad = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,0.95)');
  grad.addColorStop(0.45, `rgba(${r},${g},${b},0.8)`);
  grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
  x.fillStyle = grad;
  x.fillRect(0, 0, 64, 64);
  return s;
}

/**
 * Set the balls (canvas elements) turning and their light sweeping over `over` (a canvas covering
 * the screen), in `colors` (#rrggbb). `fast()`: whether to turn at double speed; `still`: draw them
 * once and leave it. Returns a function to stop.
 */
export function discoBalls(balls, over, { colors, fast = () => false, still = false }) {
  const lights = colors.map(rgb);
  const sprites = lights.map(spotSprite);
  const size = Math.round(balls[0].offsetWidth * Math.min(2, window.devicePixelRatio || 1));
  for (const b of balls) b.width = b.height = size;
  const ctx = balls.map((b) => b.getContext('2d'));
  const o = over.getContext('2d');
  let turn = 0;
  let last = 0;
  let raf = 0;

  /** The spots and beams from the ball in the middle of `r` (its place on the screen), turned by `a`. */
  const throwLight = (r, a, which) => {
    const [cx, cy] = [r.left + r.width / 2, r.top + r.height / 2];
    const far = Math.max(innerWidth, innerHeight) * 0.42;
    const dot = Math.max(16, Math.min(innerWidth, innerHeight) * 0.045);
    for (let i = 0; i < SPOTS; i++) {
      const lon = hash(i, which + 3) * Math.PI * 2 + a;
      const depth = Math.cos(lon);
      if (depth < 0.12) continue;
      // Where a mirror's light lands on a wall behind the screen: further out it's bigger and longer.
      const lat = -0.25 + hash(which + 7, i) * 1.35;
      const x = cx + Math.tan(lon) * far;
      const y = cy + (Math.tan(lat) * far * 0.8) / Math.sqrt(depth);
      if (x < -80 || x > innerWidth + 80 || y < -80 || y > innerHeight + 80) continue;
      const w = dot / Math.sqrt(depth);
      const c = i % lights.length;
      if (i % 7 === 0) {
        const len = Math.hypot(x - cx, y - cy) || 1;
        const [nx, ny] = [(-(y - cy) / len) * w * 0.8, ((x - cx) / len) * w * 0.8];
        const g = o.createLinearGradient(cx, cy, x, y);
        g.addColorStop(0, `rgba(${lights[c]},0.5)`);
        g.addColorStop(1, `rgba(${lights[c]},0.05)`);
        o.globalAlpha = 0.9;
        o.fillStyle = g;
        o.beginPath();
        o.moveTo(cx, cy);
        o.lineTo(x + nx, y + ny);
        o.lineTo(x - nx, y - ny);
        o.fill();
      }
      o.globalAlpha = 0.95 * Math.min(1, depth * 2.5);
      o.setTransform(1, 0, 0, 1, x, y);
      o.rotate(Math.atan2(y - cy, x - cx));
      o.drawImage(sprites[c], -w * 0.8, -w / 2, w * 1.6, w);
      o.setTransform(1, 0, 0, 1, 0, 0);
    }
  };

  const frame = (now) => {
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0;
    last = now;
    turn += dt * (fast() ? 1.5 : 0.75);
    if (over.width !== innerWidth || over.height !== innerHeight)
      [over.width, over.height] = [innerWidth, innerHeight]; // (soft light: no need for more pixels)
    o.clearRect(0, 0, over.width, over.height);
    o.globalCompositeOperation = 'lighter';
    balls.forEach((b, i) => {
      const a = i % 2 ? -turn : turn; // the two turn towards each other
      drawBall(ctx[i], size, a, lights);
      throwLight(b.getBoundingClientRect(), a, i);
    });
    if (!still) raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
  return () => cancelAnimationFrame(raf);
}
