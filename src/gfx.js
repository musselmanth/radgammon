// Graphics switch for the board: where WebGL works, scene3d.js (three.js, loaded on demand) draws
// the dice, checkers and doubling cube in 3D over the board, and `body.gl3d` turns their DOM
// versions into invisible stand-ins that only give the layout. Without WebGL, and for the moment
// while three.js loads, the board draws everything in 2D: flat checkers, a flat cube, and flat
// dice that don't roll.

const PIPS = { 1: [5], 2: [3, 7], 3: [3, 5, 7], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };

let gl = null; // the scene3d module once it has loaded
const waiting = new Set(); // things to switch to 3D once it has: { upgrade() }

/** Whether this browser can draw WebGL. */
function webglWorks() {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

if (webglWorks()) {
  import('./scene3d.js')
    .then((m) => {
      gl = m;
      document.body.classList.add('gl3d');
      for (const w of waiting) w.upgrade();
      waiting.clear();
    })
    .catch((e) => console.warn('3D unavailable, drawing in 2D', e));
}

/** Draw `board` (the .board element) in 3D when that's available. */
export function use3d(board) {
  const w = { upgrade: () => gl.attach(board) };
  if (gl) w.upgrade();
  else waiting.add(w);
}

/** Whether the 3D layer is drawing (it announces hits and dice landing itself; see fx.js). */
export const has3d = () => !!gl;

/** Redraw a board's 3D layer: after board.js changed its layout, or while dragging. */
export function redraw(board) {
  gl?.redraw(board);
}

/** An element with a class. */
function div(cls) {
  const el = document.createElement('div');
  el.className = cls;
  return el;
}

/**
 * A die. set(value, { roll, free, seat, used, dir, from }) shows `value` in seat's colour, faded when
 * used. With roll (3D only) it's thrown in from the right (dir 1) or left (dir -1), landing
 * in the middle band unless `free`. With from
 * ({ die, rolled, dir }: another die, whether it was just thrown, and from which side) it takes
 * that die's place and slides over next to its tray's first die (thrown first if `rolled`).
 * Hide it by hiding `el`.
 */
export function createDie() {
  const flat = div('die2d');
  const el = div('die');
  el.append(flat);
  let shown = null; // the value the 2D face shows
  let last = null; // the last set() call, to replay when 3D arrives
  let die3d = null;

  const api = {
    el,
    set(v, opts = {}) {
      last = [v, opts];
      const { seat = 0, used = false, active = false } = opts;
      flat.className = `die2d c${seat}${used ? ' used' : ''}${active ? ' active' : ''}`;
      if (v !== shown) {
        shown = v;
        flat.replaceChildren(
          ...Array.from({ length: 9 }, (_, k) => div(PIPS[v].includes(k + 1) ? 'pip' : 'nopip')),
        );
      }
      die3d?.set(
        v,
        opts.from
          ? { ...opts, from: opts.from.die.die3d && { ...opts.from, die: opts.from.die.die3d } }
          : opts,
      );
    },
    /** Whether the page point (x, y) is on the die: the 3D one where it landed, else the flat one. */
    hit(x, y) {
      if (el.hidden) return false;
      if (die3d) return die3d.hit(x, y);
      const r = el.getBoundingClientRect();
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    },
    /** The die's square on the page as drawn (the 3D one where it landed), or null when hidden. */
    rect() {
      if (el.hidden || el.closest('[hidden]')) return null;
      if (die3d) return die3d.rect();
      const r = el.getBoundingClientRect();
      return r.width ? r : null;
    },
    /** The 3D die once 3D is on (for another die to slide in from). */
    get die3d() {
      return die3d;
    },
    /** Switch to 3D: the 3D die takes over, the 2D face stays as an invisible spacer. */
    upgrade() {
      die3d = gl.createDie3d(el);
      if (last) die3d.set(last[0], { ...last[1], roll: false, from: null });
    },
  };
  if (gl) api.upgrade();
  else waiting.add(api);
  return api;
}
