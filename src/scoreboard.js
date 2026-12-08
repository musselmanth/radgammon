// The scoreboard sheet: score (or bankroll in a money game), games and matches won, streak, the list of
// past games, and dice statistics (to settle "the dice are rigged" arguments).
import { h, sheet } from './dom.js';
import { scrollbox } from './scrollbox.js';
import { streak, dollars } from '../shared/series.js';
import { formatLabel } from './format.js';

const KIND = {
  single: 'single',
  gammon: 'gammon',
  backgammon: 'backgammon',
  drop: 'double dropped',
  resign: 'resigned',
  forfeit: 'out of time',
};

/** Open the scoreboard for the session state `st` (the view from the server). */
export function openScoreboard(st) {
  const { series, seats, you: me } = st;
  const order = [me, 1 - me];
  const name = (p) => seats[p]?.name ?? '—';
  const match = series.mode === 'match';
  const money = series.mode === 'money';

  const row = (label, values, cls = '') =>
    h(
      'tr',
      { class: cls },
      h('th', {}, label),
      order.map((p) => h('td', {}, String(values[p]))),
    );
  const table = h(
    'table',
    { class: 'scores' },
    h(
      'thead',
      {},
      h(
        'tr',
        {},
        h('th'),
        order.map((p) => h('th', { class: `p${p}` }, name(p))),
      ),
    ),
    h(
      'tbody',
      {},
      money
        ? row('Bankroll', series.balance.map(dollars), 'big')
        : row(match ? formatLabel(st.options) : 'Points', series.points, 'big'),
      row('Games won', series.gamesWon),
      match ? row('Matches won', series.matchesWon) : null,
      money ? row('Cleaned out', series.matchesWon) : null,
    ),
  );

  const s = streak(series);
  const lastMatch = series.matches?.at(-1);
  const notes = [
    s && s.count > 1 ? `${name(s.player)} has won ${s.count} in a row` : null,
    lastMatch && money
      ? `Last time, ${name(lastMatch.winner)} cleaned out ${name(1 - lastMatch.winner)}`
      : lastMatch
        ? `Last match: ${name(lastMatch.winner)} won ${lastMatch.score[lastMatch.winner]}–${lastMatch.score[1 - lastMatch.winner]}`
        : null,
    series.nextIsCrawford || st.game?.crawford ? 'This is the Crawford game: no doubling.' : null,
  ].filter(Boolean);

  const history = series.history
    .map((g, i) =>
      h(
        'li',
        {},
        h('span', { class: 'gno' }, `#${i + 1}`),
        h('b', { class: `p${g.winner}` }, name(g.winner)),
        h('span', { class: 'pts' }, g.amount !== undefined ? `+${dollars(g.amount)}` : `+${g.points}`),
        h('span', { class: 'kind' }, KIND[g.kind] ?? g.kind, g.cube > 1 ? ` · cube ${g.cube}` : ''),
      ),
    )
    .reverse();

  const list = history.length ? h('ol', { class: 'history' }, history) : null;
  sheet(
    'Scoreboard',
    h(
      'div',
      { class: 'scoreboard' },
      table,
      notes.map((n) => h('p', { class: 'note' }, n)),
      h('h3', {}, 'Dice'),
      diceStats(st, order, name),
      h('h3', {}, 'Games'),
      list ?? h('p', { class: 'note' }, 'No games finished yet.'),
    ),
    { cls: 'wide' },
  );
  if (list) scrollbox(list); // the slim custom scroll bar
}

/** Each player's dice: rolls, doubles, average roll, and a bar per face. */
function diceStats(st, order, name) {
  return h(
    'div',
    { class: 'dicestats' },
    order.map((p) => {
      const d = st.dice[p];
      const faces = d.faces.reduce((a, b) => a + b, 0);
      const most = Math.max(1, ...d.faces);
      return h(
        'div',
        { class: `dicecol p${p}` },
        h('b', {}, name(p)),
        h(
          'dl',
          {},
          h('dt', {}, 'Rolls'),
          h('dd', {}, String(d.rolls)),
          h('dt', {}, 'Doubles'),
          h('dd', {}, d.rolls ? `${d.doubles} (${Math.round((100 * d.doubles) / d.rolls)}%)` : '0'),
          h('dt', {}, 'Average'),
          h('dd', {}, d.rolls ? (d.total / d.rolls).toFixed(2) : '—'),
        ),
        h(
          'div',
          { class: 'faces', 'aria-label': 'How often each face came up' },
          d.faces.map((n, i) =>
            h(
              'div',
              { class: 'face-bar', title: `${i + 1}: ${n}` },
              // (the bar in its own track, so its height is a share of the space above the label;
              // not class "bar": that's the board's bar, whose styles would hide it)
              h(
                'span',
                { class: 'track' },
                h('span', { class: 'fill', style: `height:${(100 * n) / most}%` }),
              ),
              h('span', { class: 'lbl' }, String(i + 1)),
            ),
          ),
        ),
        h('p', { class: 'note' }, faces ? `Expected: 17% doubles, average 7.00` : ''),
      );
    }),
  );
}
