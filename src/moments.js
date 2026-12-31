// The big moments of a game, made to feel good: hits, doubles, bearing off, making a home point, a
// prime, shutting the opponent out, the cube being taken, your turn, scoring and winning. Each gets
// effects (fx.js) and sounds (sound.js), bigger when it's yours; winning a gammon or backgammon gets a
// whole show (celebrate.js). With 3D on, hits, bear-offs and
// doubles fire when the 3D layer says the checker landed or the dice stopped ('radgammon:fx' from
// scene3d.js); without it, straight from the game events.
import * as fx from './fx.js';
import * as sound from './sound.js';
import { has3d } from './gfx.js';
import { celebrate, stopCelebration } from './celebrate.js';
import { OFF } from '../shared/rules.js';

/** The longest run of points (1..24) where player p has two or more checkers: 6 is a prime. */
function longestRun(pos, p) {
  let best = 0;
  let run = 0;
  for (let i = 1; i <= 24; i++) {
    run = pos[p][i] >= 2 ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return best;
}

/**
 * Moments for one session screen. `me()` is your seat, `game()` the game on screen, `board` the
 * board element, `chips` the players' chips ({ el, score }), `cube()` the doubling cube element.
 * Returns { event(e, events) for each game event as it's shown, reset(game) on (re)connecting,
 * score(p) when p's score went up, close() }.
 */
export function createMoments({ me, game, board, chips }) {
  let turnNo = 0; // counts turns, so a moment scheduled in one turn knows if the turn has moved on
  let celebrated = new Set(); // 'prime' and points made this turn, celebrated once even after an undo
  let lastRun = null; // your longest run of points, to spot a new prime
  const later = (ms, fn) => (ms > 0 ? setTimeout(fn, ms) : fn());
  const wrap = () => board.closest('.board-wrap') ?? board;
  const cell = (pt) => board.querySelector(`[data-pt="${pt}"]`) ?? board;
  const tray = (mine) => board.querySelector(`.tray.${mine ? 'bottom' : 'top'}`) ?? board;

  /**
   * The hits in the moves played so far this turn, as the game stands now: undone moves aren't
   * counted, so hit, undo, hit again is one hit, not a double.
   */
  const hitsNow = () => {
    const g = game();
    return g?.phase === 'moving' ? g.played.filter((m) => m.hit).length : 0;
  };

  /**
   * A hit at page point (x, y): `mine` when you did the hitting; `seat` the hitter. `turn` is the
   * turn it happened in: if that turn is still on and the hit has been taken back since, it's skipped.
   */
  function hit(x, y, mine, seat, turn = turnNo) {
    const hits = hitsNow();
    if (turn === turnNo && hits === 0) return; // undone before it landed
    const c = fx.seatColor(seat);
    if (mine) {
      fx.sparks(x, y, { colors: [c, '#ffffff', fx.color('--yellow')], count: 46, speed: 340, size: 18 });
      fx.ring(x, y, { color: c, r1: 110, width: 8 });
      fx.ring(x, y, { color: '#ffffff', r1: 60, width: 4, life: 0.35 });
      // The word in the middle of the board (at the hit, it would run off a phone's screen).
      const [mx, my] = fx.centre(board);
      fx.word(hits >= 3 ? 'TRIPLE HIT!' : hits === 2 ? 'DOUBLE HIT!' : 'HIT!', mx, my, {
        color: c,
        size: hits >= 2 ? 46 : 40,
      });
      fx.shake(wrap(), hits >= 2 ? 9 : 6);
      fx.flash(c, 0.16);
      fx.buzz([15, 30, 45]);
      sound.hit(true, { combo: Math.max(0, hits - 1) });
    } else {
      fx.sparks(x, y, { colors: [c, '#ffffff'], count: 18, speed: 200, size: 12 });
      fx.ring(x, y, { color: c, r1: 60, width: 5 });
      fx.shake(wrap(), 4);
      fx.buzz(50);
      sound.hit(false);
    }
  }

  /**
   * Whether the dice just rolled can be played at all: doubles the player can't move with (stuck
   * on the bar, say) aren't celebrated, and neither is a tie in the opening roll (it's rolled again).
   */
  const playable = (dice) => {
    const g = game();
    return (
      g?.phase === 'moving' &&
      g.dice?.[0] === dice[0] &&
      g.dice?.[1] === dice[1] &&
      g.plays.some((play) => play.length > 0)
    );
  };

  /** Doubles thrown, coming to rest at page point (x, y). */
  function doubles(value, mine, x, y) {
    const seat = mine ? me() : 1 - me();
    const c = fx.seatColor(seat);
    const big = value >= 5;
    const text = value === 6 ? 'BOXCARS!' : value === 1 ? 'SNAKE EYES!' : 'DOUBLES!';
    fx.sparks(x, y, {
      colors: [c, fx.color('--yellow'), '#ffffff'],
      count: mine ? (big ? 70 : 45) : 22,
      speed: mine ? 300 : 200,
      size: 16,
      g: 120,
    });
    fx.ring(x, y, { color: fx.color('--yellow'), r1: mine ? 120 : 70, width: 6 });
    fx.word(text, x, y - 50, { color: c, size: mine ? (big ? 42 : 36) : 26 });
    if (mine) {
      fx.buzz(big ? [20, 40, 20, 40, 60] : [20, 40, 20]);
      if (big) fx.flash(fx.color('--yellow'), 0.15);
    }
    sound.doubles(mine, value);
  }

  /** A checker of `seat` borne off, landing at page point (x, y). */
  function bornOff(x, y, seat) {
    const mine = seat === me();
    const count = game()?.pos[seat][OFF] ?? 1;
    fx.sparks(x, y, {
      colors: [fx.seatColor(seat), '#ffffff'],
      count: mine ? 16 : 6,
      speed: 160,
      size: 12,
      g: -60,
    });
    sound.bearOff(mine, Math.max(1, count));
  }

  // With 3D on, the 3D layer says when a checker lands or the dice stop.
  const onFx = (ev) => {
    const d = ev.detail;
    if (d.board !== board || !game()) return;
    if (d.kind === 'hit') {
      const turn = turnNo;
      later(d.at, () => hit(d.x, d.y, d.seat !== me(), 1 - d.seat, turn));
    } else if (d.kind === 'off') later(d.at, () => bornOff(d.x, d.y, d.seat));
    else if (d.kind === 'dice' && d.values.length === 2 && d.values[0] === d.values[1] && playable(d.values))
      later(d.at, () => doubles(d.values[0], d.mine, d.x, d.y));
  };
  window.addEventListener('radgammon:fx', onFx);

  /** A game event, as it's shown. */
  function event(e, events) {
    const g = game();
    const you = me();
    switch (e.type) {
      case 'turn':
      case 'first-turn':
        turnNo++;
        celebrated = new Set();
        if (e.player === you && !events.some((x) => x.type === 'skip' && x.player === you)) {
          fx.pop(chips[you].el, 'fx-turn');
          if (e.type === 'first-turn') {
            const [x, y] = fx.centre(board);
            fx.word('YOU GO FIRST', x, y, { size: 26, color: fx.seatColor(you) });
          }
        }
        return;
      case 'roll':
        if (!has3d() && e.dice[0] === e.dice[1] && playable(e.dice)) {
          const side = e.player === you ? 'right' : 'left'; // your dice are on the right half
          const [x, y] = fx.centre(board.querySelector(`.mid.${side} .dicetray`) ?? board);
          doubles(e.dice[0], e.player === you, x, y);
        }
        return;
      case 'move': {
        const m = e.move;
        const mine = e.player === you;
        if (!has3d()) {
          // Without 3D, straight away: the point hit (in your numbering), the tray for a bear-off.
          if (m.hit) {
            const [x, y] = fx.centre(cell(mine ? m.to : 25 - m.to));
            hit(x, y, mine, e.player);
          }
          if (m.to === OFF) {
            const [x, y] = fx.centre(tray(mine));
            bornOff(x, y, e.player);
          }
        }
        if (!mine || !g) return;
        // Making a point in your home board, and a new prime (six points in a row).
        const run = longestRun(g.pos, you);
        if (run >= 6 && (lastRun ?? run) < 6 && !celebrated.has('prime')) {
          celebrated.add('prime');
          later(250, () => {
            const [x, y] = fx.centre(board);
            fx.word('PRIME!', x, y, { size: 44, color: fx.seatColor(you) });
            fx.sparks(x, y, { colors: fx.palette(), count: 60, speed: 320, size: 16 });
            fx.shake(wrap(), 5);
            fx.buzz([30, 30, 60]);
            sound.prime();
          });
        } else if (m.to >= 1 && m.to <= 6 && g.pos[you][m.to] === 2 && !celebrated.has(m.to)) {
          celebrated.add(m.to);
          later(250, () => {
            const [x, y] = fx.centre(cell(m.to));
            fx.ring(x, y, { color: fx.seatColor(you), r1: 45, width: 4, life: 0.45 });
            fx.sparks(x, y, { colors: [fx.seatColor(you), '#ffffff'], count: 10, speed: 120, size: 10 });
            sound.pointMade();
          });
        }
        lastRun = run;
        return;
      }
      case 'undo':
        // Taken back: follow the position (a prime or point remade this turn isn't celebrated twice).
        if (e.player === you && g) lastRun = longestRun(g.pos, you);
        return;
      case 'skip':
        if (e.player !== you) {
          const [x, y] = fx.centre(board);
          fx.word('SHUT OUT!', x, y, { size: 42, color: fx.seatColor(you) });
          fx.sparks(x, y, {
            colors: [fx.seatColor(you), fx.color('--yellow'), '#ffffff'],
            count: 50,
            speed: 300,
          });
          fx.shake(wrap(), 6);
          fx.buzz([30, 40, 80]);
          sound.shutOut();
        }
        return;
      case 'take':
      case 'beaver': {
        const cube = board.querySelector('.dcube');
        if (cube) {
          const [x, y] = fx.centre(cube);
          later(200, () => {
            fx.ring(x, y, { color: fx.color('--yellow'), r1: 70, width: 6 });
            fx.sparks(x, y, { colors: [fx.color('--yellow'), '#ffffff'], count: 24, speed: 220 });
          });
        }
        return;
      }
      case 'new-game':
        turnNo++;
        celebrated = new Set();
        lastRun = null;
        return;
      default:
    }
  }

  let closed = false;

  /**
   * The game was won by `winner`; `match` when that also won the match. `show`: for a gammon or
   * backgammon, what celebrate() needs, and the winner gets the show instead.
   */
  function won(winner, { big = false, match = false, show = null } = {}) {
    if (winner !== me()) return;
    // (The last checker is still sliding into the tray.)
    if (show) return later(600, () => !closed && celebrate({ ...show, shake: wrap() }));
    later(350, () => {
      fx.flash(fx.seatColor(me()), 0.3);
      fx.confetti(match ? 260 : big ? 200 : 130);
      fx.fireworks(match ? 14 : big ? 8 : 3, match ? 4.5 : 2.5);
      fx.buzz(match ? [60, 50, 60, 50, 200] : [40, 60, 40, 60, 120]);
    });
  }

  /** Player p's score just went up: their score pops. */
  function score(p) {
    fx.pop(chips[p].score, 'fx-score');
  }

  return {
    event,
    won,
    score,
    /** On (re)connecting: start from the game as it is (no prime fanfare for an old prime). */
    reset(g) {
      turnNo++;
      celebrated = new Set();
      lastRun = g ? longestRun(g.pos, me()) : null;
    },
    close() {
      closed = true;
      stopCelebration();
      window.removeEventListener('radgammon:fx', onFx);
    },
  };
}
