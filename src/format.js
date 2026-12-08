// The game format, as chosen when hosting a game, playing the computer and proposing a rematch
// (formatForm), and in words (formatText, formatLabel). Formats: a single game (a match to 1, no
// cube), a match, a points tally, or play money (pretend dollars: nothing real is won or lost,
// and nothing carries over to another session). Matches and tallies can have the doubling cube
// turned off; play money always has it, with the Jacoby and beaver rules as options. Each rule has
// an ⓘ that explains it.
import { h } from './dom.js';
import { MATCH_LENGTHS, DEFAULT_MATCH, dollars } from '../shared/series.js';
import { TIMER_OPTIONS, STAKES, BANKROLL_POINTS, MONEY_DEFAULT } from '../shared/protocol.js';

const INFO = {
  cube: 'Before rolling, either player may offer to double the stakes. The other player takes (plays on for double, and only they can double next) or drops (loses the game at the current stakes).',
  crawford:
    "When one player is 1 point away from winning the match, the next game is played without the doubling cube. This stops the trailing player from doubling every game for free, since they'd have nothing to lose. After that one game, doubling is back.",
  jacoby:
    "Gammons and backgammons count only as a single game unless the cube has been turned in that game. It stops a player who's well ahead from playing on for a gammon instead of doubling, so games keep moving.",
  beaver:
    "When you're doubled and think you're actually the favourite, you can beaver: take, and redouble straight away while keeping the cube. The game is then played for four times the stakes.",
};

/** The note that goes with play money, wherever it's chosen. */
export const PLAY_MONEY_NOTE =
  "Play money is pretend: nothing real is bet, won or paid. You both start each session with the same amount, and it doesn't carry over to other games.";

/** A turn timer in words: "No timer", "30 s", "1 min". */
export const timerText = (t) => (!t ? 'No timer' : t < 60 ? `${t} s` : `${t / 60} min`);

const isSingle = (o) => o.mode === 'match' && o.matchLength === 1;

/** The format's name: "a single game", "a match to 7", "a points tally", "play money ($10 a point, $500 each)". */
export function formatName(o) {
  if (o.mode === 'money') return `play money (${dollars(o.stake)} a point, ${dollars(o.bankroll)} each)`;
  if (isSingle(o)) return 'a single game';
  return o.mode === 'match' ? `a match to ${o.matchLength}` : 'a points tally';
}

/** A format in words: "a match to 7, Crawford, 1 min per turn". */
export function formatText(o) {
  const parts = [formatName(o)];
  if (o.mode === 'money') {
    if (o.jacoby) parts.push('Jacoby');
    if (o.beaver) parts.push('beavers');
  } else if (o.cube === false) {
    if (!isSingle(o)) parts.push('no doubling cube');
  } else if (o.mode === 'match') parts.push(o.crawford ? 'Crawford' : 'no Crawford');
  parts.push(o.timer ? `${timerText(o.timer)} per turn` : 'no timer');
  return parts.join(', ');
}

/** A short label for the status line: "Single game", "Match to 7", "Play money · $10 a point", or null. */
export function formatLabel(o) {
  if (!o) return null;
  if (o.mode === 'money') return `Play money · ${dollars(o.stake)} a point`;
  if (isSingle(o)) return 'Single game';
  if (o.mode === 'match') return `Match to ${o.matchLength}`;
  return null;
}

/**
 * The format fields, starting from options `o` (protocol.js cleanOptions; missing ones take their
 * defaults), and the turn timer unless `timer` is false. Returns { el, value() }: value() gives
 * the chosen options.
 */
export function formatForm(o = {}, { timer: withTimer = true } = {}) {
  const select = (id, items, chosen) =>
    h(
      'select',
      { id },
      items.map(([value, label]) =>
        h('option', { value, selected: String(value) === String(chosen) }, label),
      ),
    );
  /** A checkbox with its label and an ⓘ that shows what the rule means underneath. */
  const rule = (key, label, checked) => {
    const input = h('input', { type: 'checkbox', id: `opt-${key}`, checked });
    const info = h('p', { class: 'note ruleinfo', hidden: true }, INFO[key]);
    const row = h(
      'div',
      { class: 'rule' },
      h(
        'label',
        {},
        input,
        ` ${label} `,
        h(
          'button',
          {
            type: 'button',
            class: 'info',
            'aria-label': `About the ${label.toLowerCase()}`,
            'aria-expanded': 'false',
            onclick: (e) => {
              info.toggleAttribute('hidden');
              e.currentTarget.setAttribute('aria-expanded', String(!info.hidden));
            },
          },
          'ⓘ',
        ),
      ),
      info,
    );
    return { row, input };
  };

  const money = o.mode === 'money' ? o : MONEY_DEFAULT;
  const scoring = select(
    'mode',
    [
      ['single', 'Single game'],
      ['match', 'Match'],
      ['tally', 'Points tally'],
      ['money', 'Play money'],
    ],
    isSingle(o) ? 'single' : (o.mode ?? 'tally'),
  );
  const length = select(
    'length',
    MATCH_LENGTHS.filter((n) => n > 1).map((n) => [n, `to ${n}`]),
    o.mode === 'match' && !isSingle(o) ? o.matchLength : DEFAULT_MATCH,
  );
  const stake = select(
    'stake',
    STAKES.map((s) => [s, `${dollars(s)} a point`]),
    money.stake,
  );
  const bankroll = h('select', { id: 'bankroll' });
  let points = money.bankroll / money.stake; // the starting amount, in points (kept when the stakes change)
  /** The starting amounts on offer for the stakes chosen. */
  const fillBankroll = () => {
    const s = Number(stake.value);
    bankroll.replaceChildren(
      ...BANKROLL_POINTS.map((n) => h('option', { value: s * n, selected: n === points }, dollars(s * n))),
    );
  };
  fillBankroll();
  stake.addEventListener('change', fillBankroll);
  bankroll.addEventListener('change', () => (points = Number(bankroll.value) / Number(stake.value)));
  const cube = rule('cube', 'Doubling cube', o.cube !== false || isSingle(o));
  const crawford = rule(
    'crawford',
    'Crawford rule',
    o.mode !== 'match' || isSingle(o) || o.crawford !== false,
  );
  const jacoby = rule('jacoby', 'Jacoby rule', o.mode !== 'money' || o.jacoby !== false);
  const beaver = rule('beaver', 'Beavers', o.mode !== 'money' || o.beaver !== false);
  const timer = select(
    'timer',
    TIMER_OPTIONS.map((t) => [t, t ? (t < 60 ? `${t}s` : `${t / 60} min`) : 'Off']),
    o.timer ?? 0,
  );

  const matchRows = h('div', { class: 'fmt-group' }, h('label', {}, 'Length ', length));
  const moneyRows = h(
    'div',
    { class: 'fmt-group' },
    h('p', { class: 'note playmoney' }, PLAY_MONEY_NOTE),
    h('label', {}, 'Stakes ', stake),
    h('label', {}, 'Each starts with ', bankroll),
    jacoby.row,
    beaver.row,
  );
  /** Show the fields that apply to the format chosen. */
  const sync = () => {
    const m = scoring.value;
    matchRows.hidden = m !== 'match';
    moneyRows.hidden = m !== 'money';
    cube.row.hidden = m !== 'match' && m !== 'tally';
    crawford.row.hidden = m !== 'match' || !cube.input.checked;
  };
  scoring.addEventListener('change', sync);
  cube.input.addEventListener('change', sync);
  sync();

  const el = h(
    'div',
    { class: 'formatform' },
    h('label', {}, 'Scoring ', scoring),
    matchRows,
    cube.row,
    crawford.row,
    moneyRows,
    withTimer ? h('label', {}, 'Turn timer ', timer) : null,
  );

  /** The options chosen (for protocol.js cleanOptions). */
  function value() {
    const t = withTimer ? Number(timer.value) : 0;
    const m = scoring.value;
    if (m === 'single') return { mode: 'match', matchLength: 1, cube: false, crawford: false, timer: t };
    if (m === 'money')
      return {
        mode: 'money',
        stake: Number(stake.value),
        bankroll: Number(bankroll.value),
        jacoby: jacoby.input.checked,
        beaver: beaver.input.checked,
        timer: t,
      };
    const withCube = cube.input.checked;
    if (m === 'tally') return { mode: 'tally', cube: withCube, timer: t };
    return {
      mode: 'match',
      matchLength: Number(length.value),
      cube: withCube,
      crawford: withCube && crawford.input.checked,
      timer: t,
    };
  }
  return { el, value };
}
