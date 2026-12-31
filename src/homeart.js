// The picture on the home page's wide layout (computers and tablets): your beaver and another one
// facing each other over a glowing backgammon board. Flat SVG in the theme's colours; decoration only.
import { h } from './dom.js';
import { beaver } from './beavers.js';
import { savedAvatar } from './store.js';
import { AVATARS } from '../shared/protocol.js';

const W = 640; // the board drawing, in SVG units
const H = 330;
const EDGE = 16; // the frame
const COL = (W - EDGE * 2 - 32) / 12; // a point's width; the bar takes 32
const R = 18; // a checker

// The opening position: [column 0-11, top row?, seat, checkers].
const START = [
  [0, true, 0, 5],
  [4, true, 1, 3],
  [6, true, 1, 5],
  [11, true, 0, 2],
  [0, false, 1, 5],
  [4, false, 0, 3],
  [6, false, 0, 5],
  [11, false, 1, 2],
];

/** The middle of a column, across the board (the bar sits between columns 5 and 6). */
const colX = (c) => EDGE + COL * (c + 0.5) + (c > 5 ? 32 : 0);

/** A die showing `n`, its middle at x, y. */
function die(x, y, n, turn) {
  const spots = { 5: [[-9, -9], [9, -9], [0, 0], [-9, 9], [9, 9]], 6: [[-9, -10], [9, -10], [-9, 0], [9, 0], [-9, 10], [9, 10]] }[n]; // prettier-ignore
  return (
    `<g transform="translate(${x} ${y}) rotate(${turn})"><rect class="ha-die" x="-19" y="-19" width="38" height="38" rx="8"/>` +
    spots.map(([a, b]) => `<circle cx="${a}" cy="${b}" r="3.6" fill="#1a1238"/>`).join('') +
    '</g>'
  );
}

/** The board in its opening position, with a 6-5 on it, as SVG markup. */
function board() {
  const points = Array.from({ length: 24 }, (_, i) => {
    const c = i % 12;
    const top = i < 12;
    const x = colX(c);
    const [base, tip] = top ? [EDGE, 138] : [H - EDGE, H - 138];
    const hot = (c + (top ? 0 : 1)) % 2;
    return `<path class="${hot ? 'ha-hot' : 'ha-cool'}" d="M${x - COL / 2 + 2} ${base}H${x + COL / 2 - 2}L${x} ${tip}Z"/>`;
  });
  const checkers = START.flatMap(([c, top, seat, n]) =>
    Array.from({ length: n }, (_, k) => {
      const step = 27; // overlapping a little, so five fit
      const y = top ? EDGE + R + 2 + k * step : H - EDGE - R - 2 - k * step;
      return `<circle class="ha-c${seat}" cx="${colX(c)}" cy="${y}" r="${R}"/><circle class="ha-ring" cx="${colX(c)}" cy="${y}" r="${R - 6}"/>`;
    }),
  );
  return (
    `<svg viewBox="0 0 ${W} ${H}"><rect class="ha-frame" x="2" y="2" width="${W - 4}" height="${H - 4}" rx="16"/>` +
    `<rect class="ha-felt" x="${EDGE}" y="${EDGE}" width="${W - EDGE * 2}" height="${H - EDGE * 2}" rx="4"/>` +
    points.join('') +
    `<rect class="ha-frame" x="${W / 2 - 14}" y="${EDGE}" width="28" height="${H - EDGE * 2}"/>` +
    checkers.join('') +
    die(452, H / 2, 6, -12) +
    die(506, H / 2 + 3, 5, 17) +
    '</svg>'
  );
}

/** The picture. Returns { el, draw }: draw() again after your beaver changes. */
export function homeArt() {
  const you = h('div', { class: 'ha-you' });
  const them = h('div', { class: 'ha-them' });
  const table = h('div', { class: 'ha-board' });
  table.innerHTML = board(); // only this module's own drawing goes in as markup
  const draw = () => {
    const mine = Math.max(0, AVATARS.indexOf(savedAvatar()));
    you.replaceChildren(beaver(AVATARS[mine], { full: true }));
    them.replaceChildren(beaver(AVATARS[(mine + 3) % AVATARS.length], { full: true }));
  };
  draw();
  return { el: h('div', { class: 'homeart', 'aria-hidden': 'true' }, you, them, table), draw };
}
