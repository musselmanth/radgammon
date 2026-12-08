// The backgammon board: draws a game from one player's point of view (their home board bottom
// right, moving counterclockwise from 24 down to 1), with the dice, the doubling cube and a slot
// for prompts (double offered, game over...) over the middle. Turns taps and drags into moves.
// Plain DOM and CSS (triangles via clip-path); glow only from gradients and box-shadows. Where
// WebGL works, the checkers, cube and dice are drawn in 3D over these elements (gfx.js).
import { legalNext } from '../shared/game.js';
import { destinations, diceToPlay, other, BAR, OFF } from '../shared/rules.js';
import { createDie, use3d, redraw } from './gfx.js';
import * as sound from './sound.js';

const MAX_STACK = 5; // checkers in a row on a point; more pile on top of them
const MAX_BAR = 4;
const DRAG_START_PX = 8;

/** Grid column and row (1-based) of the viewer's point i: 13..24 across the top, 12..1 the bottom. */
function cellOf(i) {
  if (i >= 19) return [i - 11, 1]; // 19..24 -> columns 8..13 (right of the bar)
  if (i >= 13) return [i - 12, 1]; // 13..18 -> columns 1..6
  if (i >= 7) return [13 - i, 2]; // 12..7 -> columns 1..6
  return [14 - i, 2]; // 6..1 -> columns 8..13
}

/** An element with a class, children appended. */
function div(cls, ...children) {
  const el = document.createElement('div');
  el.className = cls;
  el.append(...children.filter(Boolean));
  return el;
}

/** A button with a class and click handler. */
function button(label, cls, on, enabled = true) {
  const b = document.createElement('button');
  b.className = cls;
  b.textContent = label;
  b.disabled = !enabled;
  b.addEventListener('click', on);
  return b;
}

/**
 * One half's dice: two 3D dice plus, for doubles, four dots showing the moves left. Keeps its
 * elements between renders so rolls animate. `dir` is the side they're thrown from (1 = right).
 */
function diceTray(dir) {
  const dice = [createDie(), createDie()];
  const uses = div('uses');
  const el = div('dicetray', dice[0].el, dice[1].el);
  el.append(uses);
  return {
    el,
    dice,
    /**
     * Show `values` (1 or 2 dice; [] hides), thrown when `roll`. used[i]: die i fully used.
     * seats[i]: die i's colour (default `seat`). from: the second die slides in from another die
     * (the first turn: the losing opening die joins the winner's), see gfx.js. free: thrown
     * anywhere in the half, not kept to the middle band (there's no move to make).
     */
    set(values, { seat, seats, roll, free = false, used = [], left = null, from = null, active = -1 }) {
      el.hidden = !values.length;
      dice.forEach((d, i) => {
        d.el.hidden = i >= values.length;
        if (i < values.length) {
          const slideIn = i === 1 && from;
          d.set(values[i], {
            roll: roll && !slideIn,
            free,
            seat: seats?.[i] ?? seat,
            used: used[i],
            active: i === active, // the die single-tap moves use
            dir,
            from: slideIn ? from : null,
          });
        }
      });
      uses.replaceChildren();
      if (left !== null)
        for (let k = 0; k < 4; k++) uses.append(div(`use c${seat}${k < left ? '' : ' spent'}`));
    },
  };
}

/**
 * Create the board. Callbacks: onMoves(moves) for one tap or drop (one move, or several when one
 * checker uses more than one die), onRoll, onDouble, onUndo, onConfirm for the buttons in the
 * middle. Returns { el, render(view) }; view is { game, me, canMove, canRoll, canDouble, canUndo,
 * canConfirm, rolled, overlay }: game with its plays list (shared/protocol.js restoreGame), me =
 * the viewer's seat, rolled = seats whose dice were just rolled (they tumble), overlay = an
 * element to show over the middle of the board, or null.
 */
export function createBoard({ onMoves, onRoll, onDouble, onUndo, onConfirm }) {
  const el = div('board');
  el.setAttribute('role', 'application');
  el.setAttribute('aria-label', 'Backgammon board');
  // Cells are rebuilt each render; the dice, cube and overlay slot stay so they can animate.
  const cells = div('cells');
  const left = div('mid left');
  const right = div('mid right');
  const trays = { left: diceTray(-1), right: diceTray(1) }; // thrown in from that side's edge
  const buttons = { left: div('midbtns'), right: div('midbtns') };
  left.append(trays.left.el, buttons.left);
  right.append(trays.right.el, buttons.right);
  const cube = div('dcube');
  const overlay = div('overlay');
  el.append(cells, left, right, cube, overlay);
  use3d(el); // dice, checkers and cube in 3D where WebGL works (see gfx.js)

  let view = null;
  let selected = null; // the point (25 = bar) whose checker is picked up
  let sources = new Set(); // points with a checker that can move now
  let dests = new Map(); // destination -> moves, for the selected checker
  let press = null; // pointer state: { pt, x, y, drag, ghost, id }
  let lastPhase = null; // the game phase last drawn (to spot the end of the opening roll)
  // Single-tap moves (a setting): the die value taps move by, and the moves it allows now.
  let activeDie = null;
  let tapMoves = [];
  // The die chosen after each number of moves this turn (dieAt[n]: with n moves made), so undoing
  // a move brings back the die that was chosen before it; for which turn (dieTurn).
  let dieAt = [];
  let dieTurn = null;

  /** Redraw from `view` (default: the last one) and the selection. */
  function render(v = view) {
    // `rolled` only counts for the render that brought the roll; later redraws (taps, drags)
    // reuse the view without it, or the dice would roll again on every tap.
    view = v && { ...v, rolled: [] };
    if (!v?.game) return;
    const g = v.game;
    const me = v.me;
    const opp = 1 - me;
    const next = v.canMove ? legalNext(g) : [];
    const single = v.singleTap && v.canMove && !press?.drag;
    tapMoves = [];
    if (single) {
      // Single-tap: one die is chosen (the highest playable, unless the player picked the other);
      // every checker that can move by it is a source, and all their destinations show at once.
      const values = [...new Set(next.map((m) => m.die))];
      const turn = `${g.turn}|${g.dice}|${g.turnStart}`;
      if (turn !== dieTurn) [dieTurn, dieAt] = [turn, []];
      const n = g.played.length;
      if (n < dieAt.length - 1) activeDie = dieAt[n]; // moves were undone
      if (!values.includes(activeDie)) activeDie = values.length ? Math.max(...values) : null;
      dieAt.length = n;
      dieAt[n] = activeDie;
      tapMoves = next.filter((m) => m.die === activeDie);
      sources = new Set(tapMoves.map((m) => m.from));
      selected = null;
      dests = new Map(tapMoves.map((m) => [m.to, [m]]));
    } else {
      sources = new Set(next.map((m) => m.from));
      if (selected !== null && !sources.has(selected)) selected = null;
      if (selected === null && sources.size === 1 && !press) [selected] = sources; // e.g. entering from the bar
      dests = selected !== null ? destinations(g.plays, g.played, selected) : new Map();
    }
    const lifted = press?.drag ? press.pt : null;

    const parts = [];
    for (let i = 1; i <= 24; i++) {
      const [col, row] = cellOf(i);
      const mine = g.pos[me][i];
      const theirs = g.pos[opp][25 - i];
      const cell = pointCell(i, row === 1 ? 'top' : 'bottom', mine ? me : opp, mine || theirs, i === lifted);
      cell.style.gridArea = `${row} / ${col}`;
      cell.classList.add(i % 2 ? 'odd' : 'even');
      parts.push(cell);
    }
    const bar = (seat, count, row, pt) => {
      const c = stackCell(`bar ${row === 1 ? 'top' : 'bottom'}`, seat, count, MAX_BAR, pt === lifted);
      c.style.gridArea = `${row} / 7`;
      if (pt !== undefined) mark(c, pt);
      return c;
    };
    parts.push(bar(opp, g.pos[opp][BAR], 1), bar(me, g.pos[me][BAR], 2, BAR));
    const tray = (seat, count, row, pt) => {
      const t = div(`tray ${row === 1 ? 'top' : 'bottom'}`);
      t.style.gridArea = `${row} / 14`;
      for (let k = 0; k < count; k++) t.append(div(`slab c${seat}`));
      if (count) t.append(div('count', String(count)));
      if (pt !== undefined) mark(t, pt);
      return t;
    };
    parts.push(tray(opp, g.pos[opp][OFF], 1), tray(me, g.pos[me][OFF], 2, OFF));
    cells.replaceChildren(...parts);

    drawDice(g, me, v);
    drawCube(g, me, v);
    overlay.replaceChildren(...(v.overlay ? [v.overlay] : []));
    el.classList.toggle('has-overlay', !!v.overlay);
    redraw(el);
  }

  /** A point: its triangle plus the checkers stacked from the edge. */
  function pointCell(i, side, seat, count, lifted) {
    const c = stackCell(`point ${side}`, seat, count, MAX_STACK, lifted, true);
    c.prepend(div('tri'));
    mark(c, i);
    return c;
  }

  /**
   * A cell with a stack of `count` checkers for `seat`. On a point (`layered`), past `max` they pile
   * up like on a real board: checkers 6-10 lie on top of the first five, 11-15 on those, each layer
   * shifted a little toward the tip so it shows (raised in 3D too). Elsewhere (the bar) the extras
   * are just counted. The total shows on the top checker once there are more than `max`.
   */
  function stackCell(cls, seat, count, max, lifted, layered = false) {
    const stack = div('stack');
    const shown = layered ? count : Math.min(count, max);
    for (let k = 0; k < shown; k++) {
      const ch = div(`checker c${seat}`);
      const layer = Math.floor(k / max);
      if (layer) {
        ch.classList.add('up');
        ch.dataset.layer = layer;
        ch.style.setProperty('--pos', k % max);
        ch.style.setProperty('--layer', layer);
      }
      if (k === shown - 1) {
        if (count > max) ch.append(div('n', String(count)));
        ch.classList.add('top');
        if (lifted) ch.classList.add('lifted');
      }
      stack.append(ch);
    }
    return div(cls, stack);
  }

  /** Tag a cell the viewer can interact with: data-pt, plus source/selected/destination styling. */
  function mark(c, pt) {
    c.dataset.pt = pt;
    if (sources.has(pt)) c.classList.add('source');
    if (pt === selected) c.classList.add('selected');
    const path = dests.get(pt);
    if (path) {
      c.classList.add('dest');
      // Single-tap: a lit destination is only a preview (tapping it does nothing), so no hand cursor.
      if (tapMoves.length) c.classList.add('preview');
      // The dice in the order they'll be played; pink when the move hits a blot on the way or there.
      const badge = div('badge', path.map((m) => m.die).join('+'));
      if (path.some((m) => m.hit)) badge.classList.add('hit');
      c.append(badge);
    }
  }

  /**
   * The dice in the middle of each half (the viewer's on the right) and the buttons: Roll / Double
   * on the viewer's side before rolling; Undo / Confirm on the free left half while moving.
   */
  function drawDice(g, me, v) {
    const sideOf = (p) => (p === me ? 'right' : 'left');
    const rolled = new Set(v.rolled ?? []);
    const shown = { left: null, right: null };
    if (g.phase === 'opening') {
      for (const p of [0, 1]) {
        // Each player's opening die; after a tie, the tied die stays until that player rolls again.
        const v = g.opening[p] ?? g.openingTie?.[p];
        if (v) shown[sideOf(p)] = { values: [v], seat: p, roll: rolled.has(p) };
      }
    } else if (g.phase === 'moving') {
      // Which dice are used up: match the moves made against the dice by value.
      const all = diceToPlay(g.dice);
      const usedDice = g.played.map((m) => m.die);
      const isDouble = g.dice[0] === g.dice[1];
      const used = g.dice.map((d) => {
        const k = usedDice.indexOf(d);
        if (k >= 0) usedDice.splice(k, 1);
        return k >= 0;
      });
      // The first turn is played with the two opening dice, one from each player: the loser's
      // keeps its colour, and slides over from where it landed when the opening roll finishes.
      const loser = other(g.turn);
      const fromOpening = g.firstTurn && lastPhase === 'opening';
      shown[sideOf(g.turn)] = {
        values: g.dice,
        seat: g.turn,
        seats: g.firstTurn ? [g.turn, loser] : null,
        from: fromOpening
          ? {
              die: trays[sideOf(loser)].dice[0],
              rolled: rolled.has(loser),
              dir: sideOf(loser) === 'right' ? 1 : -1,
            }
          : null,
        roll: rolled.has(g.turn),
        // No move to make: no destination badges to keep clear, so the dice may land anywhere.
        free: !g.plays?.some((p) => p.length),
        used: isDouble ? [false, false].map(() => g.played.length === 4) : used,
        // single-tap: glow the die being used (doubles: both are the same, glow the first)
        active:
          v.singleTap && v.canMove
            ? isDouble
              ? 0
              : g.dice.findIndex((d, i) => d === activeDie && !used[i])
            : -1,
        left: isDouble ? all.length - g.played.length : null,
      };
    }
    lastPhase = g.phase;
    for (const side of ['left', 'right']) {
      const s = shown[side];
      trays[side].set(s ? s.values : [], s ?? {});
    }

    buttons.left.replaceChildren();
    buttons.right.replaceChildren();
    if (v.canDouble) buttons.right.append(button(`Double`, 'double', onDouble));
    if (v.canRoll) buttons.right.append(button('Roll', 'roll primary', onRoll));
    if (v.canMove) {
      const undo = button('↶', 'undo', onUndo, v.canUndo);
      undo.title = 'Undo';
      undo.setAttribute('aria-label', 'Undo');
      buttons.left.append(undo, button('Confirm', 'confirm primary', onConfirm, v.canConfirm));
    }
    requestAnimationFrame(tuckBadges);
  }

  /**
   * The dice rest in the middle of a half, right where the points' tips carry their destination
   * badges: move any badge that would cover a die just clear of it (up for the top points, down
   * for the bottom ones), so the die's number always shows.
   */
  function tuckBadges() {
    const dice = Object.values(trays)
      .flatMap((t) => t.dice.map((d) => d.rect()))
      .filter(Boolean);
    for (const b of el.querySelectorAll('.point .badge')) {
      b.style.translate = '';
      const r = b.getBoundingClientRect();
      const up = !!b.closest('.top');
      let shift = 0;
      for (const d of dice) {
        if (r.right <= d.left || r.left >= d.right || r.bottom <= d.top || r.top >= d.bottom) continue;
        shift = up ? Math.min(shift, d.top - 3 - r.bottom) : Math.max(shift, d.bottom + 3 - r.top);
      }
      if (shift) b.style.translate = `0 ${shift}px`;
    }
  }
  window.addEventListener('resize', () => requestAnimationFrame(tuckBadges));
  el.addEventListener('diceland', tuckBadges); // thrown dice come to rest where they land

  /**
   * The doubling cube on the bar: in the middle when nobody owns it (showing 64), at the owner's
   * edge otherwise. Glows and doubles when tapped if the viewer may double.
   */
  function drawCube(g, me, v) {
    const { value, owner } = g.cube;
    cube.textContent = String(value === 1 ? 64 : value);
    cube.dataset.value = cube.textContent;
    cube.className = `dcube ${owner === null ? 'center' : owner === me ? 'mine' : 'theirs'}`;
    if (g.crawford || g.noCube) cube.classList.add('off');
    if (g.phase === 'doubled') cube.classList.add('offered');
    if (v.canDouble) cube.classList.add('can');
    cube.title = g.noCube
      ? 'No doubling cube in this game'
      : g.crawford
        ? 'Crawford game: no doubling'
        : v.canDouble
          ? 'Double'
          : 'Doubling cube';
  }
  cube.addEventListener('click', () => view?.canDouble && onDouble());

  /** The point under a screen position (data-pt), or null. */
  function ptAt(x, y) {
    const hit = document.elementFromPoint(x, y)?.closest('[data-pt]');
    return hit && el.contains(hit) ? Number(hit.dataset.pt) : null;
  }

  /** A tap on point pt: move there if it's a destination, else pick up / put down a checker. */
  function tap(pt) {
    if (tapMoves.length) {
      // Single-tap: tapping a checker moves it by the chosen die (the usual way in backgammon apps).
      // The lit destinations only show where checkers would land; tapping them does nothing, so a
      // spot that's both always means "move this checker".
      // A checker that can't move by the chosen die but can by the other: switch to that die and
      // move it by that.
      let m = tapMoves.find((x) => x.from === pt);
      if (!m) {
        m = legalNext(view.game).find((x) => x.from === pt);
        if (m) activeDie = m.die;
      }
      if (m) onMoves([m]);
      return;
    }
    if (selected !== null && dests.has(pt)) {
      const moves = dests.get(pt);
      selected = null;
      onMoves(moves);
      return;
    }
    selected = sources.has(pt) && selected !== pt ? pt : null;
    if (selected !== null) sound.pick();
    render();
  }

  /**
   * Single-tap: a tap on one of your dice (where it landed) makes it the die moves use. Returns
   * whether the tap was on a die that could be chosen.
   */
  function pickDie(x, y) {
    if (!view?.singleTap || !view.canMove) return false;
    const i = trays.right.dice.findIndex((d) => d.hit(x, y)); // your dice are on the right half
    if (i < 0) return false;
    const d = view.game.dice[i];
    if (!legalNext(view.game).some((m) => m.die === d)) return false;
    if (d !== activeDie) {
      activeDie = d;
      sound.pick();
      render();
    }
    return true;
  }

  el.addEventListener('pointerdown', (e) => {
    if (e.button > 0 || e.target.closest('button, .overlay > *')) return;
    press?.ghost?.remove(); // a press that ended off the board never got its pointerup
    press = null;
    if (pickDie(e.clientX, e.clientY)) return;
    const pt = ptAt(e.clientX, e.clientY);
    if (pt === null) return;
    press = { pt, x: e.clientX, y: e.clientY, drag: false, ghost: null, id: e.pointerId };
    if (sources.has(pt)) el.setPointerCapture(e.pointerId);
  });

  el.addEventListener('pointermove', (e) => {
    if (!press || e.pointerId !== press.id) return;
    if (!press.drag) {
      if (!sources.has(press.pt) || Math.hypot(e.clientX - press.x, e.clientY - press.y) < DRAG_START_PX)
        return;
      // Start dragging: pick the checker up and follow the pointer with a copy of it.
      const top = el.querySelector(`[data-pt="${press.pt}"] .checker.top`);
      const size = top ? top.getBoundingClientRect().width : 32;
      press.drag = true;
      selected = press.pt;
      sound.pick();
      press.ghost = div(`checker c${view.me} ghost`);
      press.ghost.style.width = press.ghost.style.height = `${size}px`;
      document.body.append(press.ghost);
      render();
    }
    press.ghost.style.transform = `translate(${e.clientX}px, ${e.clientY}px) translate(-50%, -50%)`;
    redraw(el); // the 3D checker follows the pointer
  });

  /** Finish a press: a drop on a destination moves, a release without dragging is a tap. */
  const release = (e, cancelled) => {
    if (!press || e.pointerId !== press.id) return;
    const p = press;
    press = null;
    p.ghost?.remove();
    if (cancelled) return render();
    if (!p.drag) return tap(p.pt);
    const pt = ptAt(e.clientX, e.clientY);
    if (pt !== null && dests.has(pt)) return tap(pt);
    render(); // dropped somewhere else: the checker stays picked up, so a tap can still finish
  };
  el.addEventListener('pointerup', (e) => release(e, false));
  el.addEventListener('pointercancel', (e) => release(e, true));

  return { el, render };
}
