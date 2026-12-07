// Colour themes, all retro neon: each sets the page's colours (CSS custom properties on :root) and
// the 3D layer's checkers, dice and board frame (scene3d.js reads theme()). Seat 0 plays the
// theme's hot colour, seat 1 its cool one. The choice is a setting ('theme'), synced like the
// others; changing it announces 'radgammon:theme'.
import { pref, setPref } from './store.js';

/**
 * Each theme: name; hot, cool, mid (the accents: seat 0, seat 1, and the one between);
 * bg (the page's gradient, top to bottom); surface and deep (sheets and the board, its darker
 * end); frame (the 3D board frame); checkers (per seat: body, the glossy colour, and glow, the
 * light from within); dice (per seat: the tint of the frosted dice).
 */
export const THEMES = {
  neon: {
    name: 'Neon Night',
    hot: '#ff2f8e',
    cool: '#22d8ff',
    mid: '#8b5cf6',
    bg: ['#2a1a5c', '#140f33', '#0b0a1a'],
    surface: '#17113a',
    deep: '#0c0a22',
    frame: '#34216f',
    checkers: [
      { body: '#b80f5c', glow: '#ff2f8e' },
      { body: '#0a7fae', glow: '#22d8ff' },
    ],
    dice: ['#ff7bb0', '#6fe2ff'],
  },
  sunset: {
    name: 'Sunset Drive',
    hot: '#ff6a3d',
    cool: '#b45cff',
    mid: '#ff2e7e',
    bg: ['#3d1550', '#1d0b30', '#0e0616'],
    surface: '#22102f',
    deep: '#11071b',
    frame: '#4a1a55',
    checkers: [
      { body: '#c9361a', glow: '#ff7a3d' },
      { body: '#6a1fb8', glow: '#c06bff' },
    ],
    dice: ['#ffa27d', '#cf9bff'],
  },
  ocean: {
    name: 'Ocean Drive',
    hot: '#ff4f9a',
    cool: '#14e0bc',
    mid: '#3a8dff',
    bg: ['#102c4f', '#0a1a33', '#050d1a'],
    surface: '#0e2038',
    deep: '#07121f',
    frame: '#163a5e',
    checkers: [
      { body: '#c21665', glow: '#ff4f9a' },
      { body: '#06907a', glow: '#20f0c8' },
    ],
    dice: ['#ff8cbc', '#7ef0da'],
  },
  grid: {
    name: 'Grid Runner',
    hot: '#ff8a1f',
    cool: '#1fe6ff',
    mid: '#2f6bff',
    bg: ['#0b2149', '#06132b', '#020711'],
    surface: '#0a1830',
    deep: '#040b18',
    frame: '#123063',
    checkers: [
      { body: '#c25a05', glow: '#ff8f24' },
      { body: '#0687a6', glow: '#2ff0ff' },
    ],
    dice: ['#ffb36b', '#7ff2ff'],
  },
  laser: {
    name: 'Laser Lime',
    hot: '#a8ff3e',
    cool: '#c158ff',
    mid: '#ff3d9e',
    bg: ['#1d1042', '#100a27', '#070512'],
    surface: '#160e33',
    deep: '#0a061b',
    frame: '#2c1a5c',
    checkers: [
      { body: '#5ba80f', glow: '#b4ff4a' },
      { body: '#7a22c2', glow: '#cc6bff' },
    ],
    dice: ['#cdff8f', '#d9a3ff'],
  },
};

export const DEFAULT_THEME = 'neon';

/** The chosen theme's id (the default if the saved one is unknown). */
export const themeId = () => {
  const id = pref('theme', DEFAULT_THEME);
  return THEMES[id] ? id : DEFAULT_THEME;
};

/** The chosen theme. */
export const theme = () => THEMES[themeId()];

/** A colour mixed with black (amount < 0) or white (amount > 0), as #rrggbb. */
function shade(hex, amount) {
  const n = parseInt(hex.slice(1), 16);
  const to = amount < 0 ? 0 : 255;
  const a = Math.abs(amount);
  const c = [16, 8, 0].map((s) => Math.round(((n >> s) & 255) * (1 - a) + to * a));
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/** Set the page's colours for the chosen theme. */
export function applyTheme() {
  const t = theme();
  const set = (k, v) => document.documentElement.style.setProperty(k, v);
  set('--hot', t.hot);
  set('--cool', t.cool);
  set('--mid', t.mid);
  t.bg.forEach((c, i) => set(`--bg${i}`, c));
  set('--surface', t.surface);
  set('--deep', t.deep);
  // The flat checkers (without WebGL): a lit glossy disc, glow on top, body, then its shadow side.
  t.checkers.forEach((c, i) => {
    set(
      `--checker${i}`,
      `radial-gradient(circle at 35% 30%, ${c.glow} 0%, ${c.body} 55%, ${shade(c.body, -0.55)} 100%)`,
    );
  });
  t.dice.forEach((c, i) => set(`--die${i}`, `linear-gradient(150deg, ${shade(c, 0.7)}, ${c})`));
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t.bg[2]);
}

/** Choose a theme: saves it, recolours the page and tells the 3D layer. */
export function setTheme(id) {
  if (!THEMES[id]) return;
  setPref('theme', id);
  applyTheme();
  window.dispatchEvent(new CustomEvent('radgammon:theme'));
}
