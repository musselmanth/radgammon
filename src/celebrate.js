// The show for winning a gammon or a backgammon: the whole screen goes dark, GAMMON! slams in
// letter by letter, and then it all goes off at once: cannons, fireworks, confetti, lasers, a
// synth party and your beaver dancing on stage while what you won counts up. A backgammon is the
// same and then some: a second word, twice the cannons, a chorus line of beavers under a disco
// ball, a blackout as if it were over, and a second, bigger finale. Drawn by fx.js (the particle
// canvas) and styles.css (.gala), sounded by sound.js. A tap (or Escape) skips the rest. With
// reduced motion: the word, the beaver and the amount, standing still, with a little confetti.
import * as fx from './fx.js';
import * as sound from './sound.js';
import { h } from './dom.js';
import { beaver } from './beavers.js';
import { discoBalls } from './discoball.js';
import { AVATARS } from '../shared/protocol.js';

const BEAT = 460; // ms: the party's tempo, which everything fires on
const SKIP_AFTER = 700; // ms before a tap skips (the tap that made the winning move doesn't)
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const panOf = (x) => (x / innerWidth) * 2 - 1;

let current = null; // the show that's on

/** End the show that's on, if any. */
export const stopCelebration = () => current?.();

/**
 * Put on the show for a win of `size` ('gammon' or 'backgammon') by the player with `avatar`.
 * `amount`: how much was won, `format(n)` writes it ("+$40"); `money` rains dollar bills; `match`
 * a line about the match being won too, or null; `shake`: an element to shake (the board).
 */
export function celebrate({ size, avatar, amount, format, money = false, match = null, shake }) {
  stopCelebration();
  const back = size === 'backgammon';
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const colors = fx.palette();
  const timers = new Set();
  const at = (ms, fn) => {
    const t = setTimeout(() => (timers.delete(t), fn()), ms);
    timers.add(t);
  };

  // ---- The stage ----
  let n = 0;
  const word = (text) =>
    h(
      'div',
      { class: 'gala-word', style: `--chars:${text.length}` },
      [...text].map((ch) => h('span', { style: `--i:${n++}` }, h('i', {}, ch))),
    );
  // On a tall screen in short lines, so the letters can be huge.
  const tall = innerWidth < innerHeight * 0.8;
  const lines = [...(back ? ['BACK'] : []), ...(tall ? ['GAM', 'MON!'] : ['GAMMON!'])];
  const words = h('div', { class: `gala-words${tall ? ' tall' : ''}` }, lines.map(word));
  const letters = [...words.querySelectorAll('.gala-word > span')];
  const total = h('div', { class: 'gala-amount' }, format(calm ? amount : 0));
  // The winner in the middle; for a backgammon, a chorus line of the others on both sides.
  const others = AVATARS.filter((a) => a !== avatar).sort(() => Math.random() - 0.5);
  const dancer = (id, cls, i = 0) =>
    h('div', { class: `gala-dancer ${cls}`, style: `--n:${i}` }, beaver(id, { full: true, dance: !calm }));
  const line = back
    ? [
        dancer(others[0], 'extra', 1),
        dancer(others[1], 'extra', 2),
        dancer(avatar, 'star'),
        dancer(others[2], 'extra', 3),
        dancer(others[3], 'extra', 4),
      ]
    : [dancer(avatar, 'star')];
  const gun = (side, i) =>
    h(
      'div',
      { class: `gala-cannon ${side}`, style: `--n:${i}` },
      h('b', { class: 'barrel' }),
      h('b', { class: 'wheel' }),
    );
  const guns = (back ? [0, 1] : [0]).flatMap((i) => [gun('left', i), gun('right', i)]);
  // Behind the particles: darkness, turning rays, lasers. In front of them: the words and dancers.
  const behind = h(
    'div',
    { class: `gala-back ${size}`, 'aria-hidden': 'true' },
    h('div', { class: 'gala-rays' }),
    h('div', { class: 'gala-rays two' }),
    Array.from({ length: back ? 8 : 4 }, (_, i) =>
      h('div', { class: 'gala-laser', style: `--n:${i}; --c:${colors[i % 4]}` }),
    ),
  );
  // A backgammon's disco balls, and the light they throw over everything (discoball.js).
  const balls = back ? [h('canvas'), h('canvas')] : [];
  const shine = back ? h('canvas', { class: 'gala-shine' }) : null;
  const stage = h(
    'div',
    {
      class: `gala ${size}`,
      role: 'status',
      'aria-label': `${back ? 'Backgammon' : 'Gammon'}! ${format(amount)}`,
    },
    balls.map((b, i) => h('div', { class: `gala-ball${i ? ' right' : ''}` }, b)),
    guns,
    h(
      'div',
      { class: 'gala-middle' },
      words,
      total,
      match ? h('div', { class: 'gala-match' }, match) : null,
      h('div', { class: 'gala-line' }, line),
    ),
    shine,
    h('div', { class: 'gala-skip' }, 'Tap to skip'),
  );
  document.body.append(behind, stage);
  const stopBalls = back
    ? discoBalls(balls, shine, { colors, still: calm, fast: () => stage.classList.contains('wild') })
    : null;

  // ---- Ending it ----
  let done = false;
  const end = () => {
    if (done) return;
    done = true;
    current = null;
    for (const t of timers) clearTimeout(t);
    document.removeEventListener('keydown', onKey);
    fx.setBudget();
    for (const el of [behind, stage]) {
      el.classList.add('out');
      setTimeout(() => el.remove(), 500);
    }
    setTimeout(() => stopBalls?.(), 500);
  };
  const onKey = (e) => ['Escape', 'Enter', ' '].includes(e.key) && (e.preventDefault(), end());
  current = end;
  at(SKIP_AFTER, () => {
    stage.addEventListener('pointerdown', end);
    document.addEventListener('keydown', onKey);
  });

  if (calm) {
    stage.classList.add('party');
    sound.fanfare(true);
    fx.confetti(200);
    at(back ? 6000 : 4500, end);
    return;
  }

  // ---- What can go off ----
  /** Fire cannon `el`: it kicks back, and confetti (or dollars, or checkers) flies. */
  const fire = (el, amount = back ? 170 : 150) => {
    const left = el.classList.contains('left');
    const r = el.getBoundingClientRect();
    const angle = left ? -Math.PI * 0.32 : -Math.PI * 0.68;
    const reach = r.width * 0.6;
    const x = r.left + r.width / 2 + Math.cos(angle) * reach;
    const y = r.top + r.height / 2 + Math.sin(angle) * reach;
    fx.pop(el, 'fire');
    fx.cannon(x, y, angle, { amount, colors, what: pick(['paper', 'paper', money ? 'bill' : 'checker']) });
    sound.cannon(left ? -0.7 : 0.7);
  };
  /** Send up a firework of some kind. */
  const rocket = (style = pick(['ball', 'ring', 'willow', 'crackle'])) => {
    const c = [pick(colors), pick(colors), '#ffffff'];
    const x = innerWidth * (0.08 + Math.random() * 0.84);
    fx.shell(x, innerHeight * (0.08 + Math.random() * 0.4), {
      colors: c,
      style,
      onBurst: (bx) => sound.burst(panOf(bx)),
    });
  };
  /** Everything at once. */
  const boom = (power = 1) => {
    fx.flash(colors[0], 0.5);
    guns.forEach((g) => fire(g, 200 * power));
    const [x, y] = fx.centre(words);
    fx.sparks(x, y, { colors, count: 120 * power, speed: 700, size: 24, life: 1.3 });
    for (const [i, c] of colors.entries())
      fx.ring(x, y, {
        color: c,
        r1: innerWidth * (0.25 + i * 0.12),
        width: 16 - i * 2,
        life: 0.6 + i * 0.12,
      });
    for (let i = 0; i < 5 * power; i++) at(i * 90, () => rocket());
    fx.shake(stage, 14 * power);
    fx.shake(shake, 12);
    fx.buzz([80, 40, 80, 40, 240]);
  };

  // ---- The running order ----
  fx.setBudget(back ? 2600 : 1900);
  const gap = back ? 125 : 145; // between letters
  sound.riser(0.75);
  let t = 750;
  letters.forEach((el, i) => {
    if (back && i === 4) t += 260; // BACK ... GAMMON!
    at(t + i * gap, () => {
      el.classList.add('in');
      sound.slam(i);
      const [x, y] = fx.centre(el);
      const c = colors[i % 4];
      fx.sparks(x, y, { colors: [c, '#ffffff'], count: 34, speed: 420, size: 18 });
      fx.ring(x, y, { color: c, r1: 130, width: 9 });
      fx.shake(stage, 5 + i);
      fx.buzz(25);
    });
  });
  t += letters.length * gap + 180;

  /** Count what was won up to the full amount over `ms`. */
  const countUp = (ms) => {
    const from = performance.now();
    const step = () => {
      const k = Math.min(1, (performance.now() - from) / ms);
      total.textContent = format(Math.round(amount * (1 - Math.pow(1 - k, 3))));
      if (k < 1) at(40, step);
      else fx.pop(total, 'hit');
    };
    step();
  };
  /** `beats` beats of party from `start`: something goes off on every one. */
  const party = (start, beats, wild, lift = 0) => {
    for (let b = 0; b < beats; b++)
      at(start + b * BEAT, () => {
        sound.partyBeat(b, BEAT / 1000, lift);
        if (b % 2 === 0) fire(guns[(b / 2) % guns.length]);
        rocket();
        at(BEAT / 2, () => rocket());
        if (wild) rocket('willow');
        if (b % 2 === 0) {
          // Glitter off the star of the show.
          const [x, y] = fx.centre(stage.querySelector('.star'));
          fx.sparks(x, y, { colors, count: 30, speed: 420, size: 16, life: 0.9, even: true });
        }
        if (b % 4 === 3) {
          fx.confetti(wild ? 220 : 160, colors, pick(['paper', money ? 'bill' : 'checker']));
          const [x, y] = fx.centre(words);
          fx.ring(x, y, { color: pick(colors), r1: innerWidth * 0.5, width: 10, life: 0.7 });
        }
      });
    return start + beats * BEAT;
  };

  at(t, () => {
    stage.classList.add('party');
    behind.classList.add('party');
    boom();
    sound.crowd(back ? 6 : 5);
    countUp(back ? 2600 : 1800);
    fx.confetti(220, colors, money ? 'bill' : 'checker');
  });
  t = party(t + BEAT, back ? 14 : 11, back);
  if (back) {
    // Lights out, as if that were it... and then twice as much.
    at(t, () => {
      stage.classList.add('dark');
      behind.classList.add('dark');
    });
    at(t + 500, () => sound.riser(0.8));
    t += 1350;
    at(t, () => {
      for (const el of [stage, behind]) {
        el.classList.remove('dark');
        el.classList.add('wild');
      }
      boom(2);
      sound.crowd(6);
    });
    t = party(t + BEAT, 12, true, 2);
  }
  at(t, () => {
    boom(back ? 2 : 1.4);
    sound.finale(back ? 2 : 0);
  });
  at(t + 1900, end);
}
