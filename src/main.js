// Front-end entry: a tiny router between the home screen (create / join / saved sessions) and a
// session at /s/CODE. The session screen is a plain status panel for now; Phase 3 adds the board.
import './styles.css';
import { createSession, connect } from './net.js';
import { savedSessions, savedSession, saveSession, forgetSession, savedName, saveName } from './store.js';
import { parseCode, cleanName, restoreGame, TIMER_OPTIONS, REACTIONS } from '../shared/protocol.js';
import { MATCH_LENGTHS } from '../shared/series.js';
import { canDouble, canConfirm, legalNext } from '../shared/game.js';
import { pipCount } from '../shared/rules.js';

const app = document.getElementById('app');

/** Create an element: h('div', { class: 'x', onclick }, child, 'text', ...). */
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false));
  return el;
}

let current = null; // the open session screen, so it can be closed when leaving

/** Show the screen for the current URL. */
function route() {
  current?.close();
  current = null;
  const code = parseCode(location.pathname.match(/^\/s\/([^/]+)/)?.[1]);
  if (code) current = sessionScreen(code);
  else homeScreen();
}

/** Go to a path inside the app; `state` rides along in history.state (e.g. { join: true }). */
function go(path, state = null) {
  history.pushState(state, '', path);
  route();
}
window.addEventListener('popstate', route);

/** The home screen: saved sessions, create a session, join with a code. */
function homeScreen() {
  const name = h('input', { id: 'name', maxlength: 20, autocomplete: 'nickname', value: savedName() });
  const error = h('p', { class: 'error', role: 'alert' });

  // Create form
  const mode = h(
    'select',
    { id: 'mode' },
    h('option', { value: 'tally' }, 'Points tally'),
    h('option', { value: 'match' }, 'Match'),
  );
  const length = h(
    'select',
    { id: 'length' },
    MATCH_LENGTHS.map((n) => h('option', { value: n, selected: n === 5 }, `to ${n}`)),
  );
  const crawford = h('input', { type: 'checkbox', id: 'crawford', checked: true });
  const timer = h(
    'select',
    { id: 'timer' },
    TIMER_OPTIONS.map((t) => h('option', { value: t }, t ? (t < 60 ? `${t}s` : `${t / 60} min`) : 'Off')),
  );
  const matchOnly = h(
    'div',
    { class: 'match-only' },
    h('label', {}, 'Length ', length),
    h(
      'label',
      {},
      crawford,
      ' Crawford rule ',
      h(
        'button',
        {
          type: 'button',
          class: 'info',
          'aria-label': 'About the Crawford rule',
          onclick: () => crawfordInfo.toggleAttribute('hidden'),
        },
        'ⓘ',
      ),
    ),
  );
  const crawfordInfo = h(
    'p',
    { class: 'note', hidden: true },
    "When one player is 1 point away from winning the match, the next game is played without the doubling cube. This stops the trailing player from doubling every game for free, since they'd have nothing to lose. After that one game, doubling is back.",
  );
  const syncMode = () => {
    matchOnly.toggleAttribute('hidden', mode.value !== 'match');
    crawfordInfo.setAttribute('hidden', '');
  };
  mode.addEventListener('change', syncMode);

  /** The name typed, saved for next time; shows an error and returns null when it's empty. */
  const takeName = () => {
    const n = cleanName(name.value);
    if (!n) {
      error.textContent = 'Enter your name first';
      name.focus();
      return null;
    }
    saveName(n);
    return n;
  };

  const create = h(
    'form',
    {
      class: 'card',
      onsubmit: async (e) => {
        e.preventDefault();
        const n = takeName();
        if (!n) return;
        const btn = create.querySelector('button[type=submit]');
        btn.disabled = true;
        try {
          const options = {
            mode: mode.value,
            matchLength: Number(length.value),
            crawford: crawford.checked,
            timer: Number(timer.value),
          };
          const s = await createSession(n, options);
          saveSession(s.code, { token: s.token, seat: s.seat, opponent: null, score: null });
          go(`/s/${s.code}`);
        } catch (err) {
          error.textContent = err.message;
          btn.disabled = false;
        }
      },
    },
    h('h2', {}, 'New session'),
    h('label', {}, 'Scoring ', mode),
    matchOnly,
    crawfordInfo,
    h('label', {}, 'Turn timer ', timer),
    h('button', { type: 'submit', class: 'primary' }, 'Create'),
  );

  const codeInput = h('input', {
    id: 'code',
    maxlength: 40,
    autocapitalize: 'characters',
    autocomplete: 'off',
    placeholder: 'ABC234',
  });
  const join = h(
    'form',
    {
      class: 'card',
      onsubmit: (e) => {
        e.preventDefault();
        const code = parseCode(codeInput.value);
        if (!code) {
          error.textContent = "That code doesn't look right (6 letters and digits)";
          return;
        }
        if (!takeName()) return;
        go(`/s/${code}`, { join: true });
      },
    },
    h('h2', {}, 'Join'),
    h('label', {}, 'Code or link ', codeInput),
    h('button', { type: 'submit', class: 'primary' }, 'Join'),
  );

  const saved = savedSessions();
  app.replaceChildren(
    h('h1', {}, 'Radgammon'),
    h('label', { class: 'name' }, 'Your name ', name),
    error,
    saved.length
      ? h(
          'section',
          { class: 'card saved' },
          h('h2', {}, 'Your sessions'),
          h(
            'ul',
            {},
            saved.map((s) =>
              h(
                'li',
                {},
                h(
                  'a',
                  { href: `/s/${s.code}`, onclick: (e) => (e.preventDefault(), go(`/s/${s.code}`)) },
                  s.opponent ? `vs. ${s.opponent}` : 'Waiting for opponent',
                  s.score ? `, ${s.score}` : '',
                  h('span', { class: 'code' }, s.code),
                ),
              ),
            ),
          ),
        )
      : null,
    h('div', { class: 'forms' }, create, join),
  );
  syncMode();
}

/** A session at /s/CODE: seat picking, then the (for now, plain) table. Returns { close }. */
function sessionScreen(code) {
  const status = h('p', { class: 'conn' });
  const body = h('div', { class: 'session' });
  const log = h('ul', { class: 'log' });
  app.replaceChildren(
    h(
      'header',
      { class: 'bar' },
      h('a', { href: '/', onclick: (e) => (e.preventDefault(), go('/')) }, '← Home'),
      h('span', { class: 'code' }, code),
      status,
    ),
    body,
  );

  let state = null;
  let tickTimer = null;
  let clockSkew = 0; // server time minus our time

  const conn = connect(code, {
    onStatus: (s) => {
      status.textContent = s === 'open' ? '' : s === 'connecting' ? 'Connecting…' : 'Reconnecting…';
    },
    onMessage: (msg) => {
      if (msg.type === 'seats') pickSeat(msg.seats);
      else if (msg.type === 'welcome') {
        saveSession(code, { token: msg.token, seat: msg.seat });
        show(msg.state);
        log.replaceChildren(...msg.chat.map(chatLine));
      } else if (msg.type === 'state') {
        show(msg.state);
        for (const e of msg.events)
          if (e.type !== 'presence') log.append(h('li', { class: 'event' }, describe(e)));
      } else if (msg.type === 'chat') log.append(chatLine(msg.message));
      else if (msg.type === 'reaction')
        log.append(h('li', { class: 'reaction' }, `${state?.seats[msg.seat]?.name}: ${msg.emoji}`));
      else if (msg.type === 'error') {
        if (msg.code === 'not-found') {
          forgetSession(code);
          body.replaceChildren(
            h('p', {}, `There's no session ${code}. `, h('a', { href: '/' }, 'Back home')),
          );
        } else if (!state) body.append(h('p', { class: 'error', role: 'alert' }, msg.message));
        else log.append(h('li', { class: 'error' }, msg.message));
      }
      log.lastElementChild?.scrollIntoView({ block: 'nearest' });
    },
  });

  const chatLine = (m) =>
    h('li', {}, h('b', {}, `${state?.seats[m.seat]?.name ?? (m.seat ? 'Player 2' : 'Player 1')}: `), m.text);

  /**
   * Not seated yet: join the empty seat (straight away when we came from the home Join form, which
   * asked for the name), or pick which disconnected player you are.
   */
  function pickSeat(seats) {
    state = null;
    const empty = seats.findIndex((s) => !s.name);
    const name = cleanName(savedName());
    if (empty >= 0 && name && history.state?.join) return conn.send({ type: 'join', seat: empty, name });
    if (empty >= 0) {
      const input = h('input', { maxlength: 20, autocomplete: 'nickname', value: name ?? '' });
      return body.replaceChildren(
        h(
          'form',
          {
            class: 'card',
            onsubmit: (e) => {
              e.preventDefault();
              const n = cleanName(input.value);
              if (!n) return input.focus();
              saveName(n);
              conn.send({ type: 'join', seat: empty, name: n });
            },
          },
          h('h2', {}, `Play ${seats[1 - empty].name}`),
          h('label', {}, 'Your name ', input),
          h('button', { class: 'primary' }, 'Join'),
        ),
      );
    }
    const free = seats.map((s, i) => ({ ...s, i })).filter((s) => !s.connected);
    body.replaceChildren(
      h(
        'div',
        { class: 'card' },
        free.length ? h('h2', {}, 'Which one are you?') : h('h2', {}, 'This game is full'),
        free.map((s) =>
          h('button', { class: 'primary', onclick: () => conn.send({ type: 'join', seat: s.i }) }, s.name),
        ),
        free.length
          ? h('p', { class: 'note' }, 'Both seats are taken. Pick yours to carry on from this browser.')
          : null,
      ),
    );
  }

  /** Show the session state. */
  function show(st) {
    state = st;
    clockSkew = st.now - Date.now();
    const me = st.you;
    const opp = st.seats[1 - me];
    const series = st.series;
    const score = `${series.points[me]}–${series.points[1 - me]}`;
    saveSession(code, { opponent: opp?.name ?? null, score: opp ? score : null });

    const g = st.game && restoreGame(st.game);
    const act = (action) => conn.send({ type: 'action', action });
    const btn = (label, on, enabled = true) => h('button', { onclick: on, disabled: !enabled }, label);
    const share = `${location.origin}/s/${code}`;

    const players = st.seats.map((s, i) =>
      h(
        'div',
        { class: `player p${i}` + (g && g.turn === i ? ' turn' : '') },
        h('span', { class: 'dot' + (s?.connected ? ' on' : '') }),
        h('b', {}, s ? s.name : 'Waiting…'),
        i === me ? ' (you)' : '',
        h('span', { class: 'num' }, String(series.points[i])),
        g ? h('span', { class: 'pips' }, `pips ${pipCount(g.pos, i)}`) : null,
      ),
    );

    let controls = [];
    if (!g) {
      controls = [
        h('p', {}, 'Send this link to your opponent:'),
        h(
          'p',
          { class: 'share' },
          h('code', {}, share),
          btn('Copy', () => navigator.clipboard?.writeText(share)),
          navigator.share
            ? btn('Share', () => navigator.share({ title: 'Radgammon', url: share }).catch(() => {}))
            : null,
        ),
      ];
    } else if (g.phase === 'over') {
      const r = g.result;
      controls = [
        h('p', { class: 'big' }, `${st.seats[r.winner].name} wins ${r.points} (${r.resignedAs ?? r.kind})`),
        st.lastMatchWinner !== null
          ? h('p', {}, `${st.seats[st.lastMatchWinner].name} wins the match!`)
          : null,
        btn(st.lastMatchWinner !== null ? 'New match' : 'Next game', () => conn.send({ type: 'next-game' })),
      ];
    } else {
      const mine = g.turn === me;
      const opening = g.phase === 'opening';
      controls = [
        h('p', {}, phaseText(g, st)),
        g.dice ? h('p', { class: 'dice' }, g.dice.join(' · ')) : null,
        h(
          'div',
          { class: 'buttons' },
          btn(
            'Roll',
            () => act({ type: 'roll' }),
            (opening && g.opening[me] === null) || (mine && g.phase === 'start' && !g.resign),
          ),
          btn(`Double to ${g.cube.value * 2}`, () => act({ type: 'double' }), canDouble(g, me)),
          btn('Take', () => act({ type: 'take' }), g.phase === 'doubled' && !mine),
          btn('Drop', () => act({ type: 'drop' }), g.phase === 'doubled' && !mine),
          btn('Undo', () => act({ type: 'undo' }), mine && g.phase === 'moving' && g.played.length > 0),
          btn('Confirm', () => act({ type: 'confirm' }), mine && canConfirm(g)),
          btn('Resign', () => act({ type: 'resign', level: 1 }), !g.resign && g.phase !== 'doubled'),
          g.resign && g.resign.from !== me
            ? btn('Accept resignation', () => act({ type: 'accept-resign' }))
            : null,
          g.resign && g.resign.from !== me ? btn('Reject', () => act({ type: 'reject-resign' })) : null,
        ),
        mine && g.phase === 'moving'
          ? h(
              'div',
              { class: 'buttons' },
              legalNext(g).map((m) =>
                btn(`${m.from === 25 ? 'bar' : m.from}→${m.to === 0 ? 'off' : m.to} (${m.die})`, () =>
                  act({ type: 'move', from: m.from, to: m.to, die: m.die }),
                ),
              ),
            )
          : null,
      ];
    }

    const clock = h('p', { class: 'clock' });
    clearInterval(tickTimer);
    if (st.clock.deadline) {
      const update = () => {
        const left = Math.max(0, Math.ceil((st.clock.deadline - (Date.now() + clockSkew)) / 1000));
        const who = st.clock.on === null ? 'Both' : st.seats[st.clock.on].name;
        clock.textContent = `⏱ ${who}: ${left}s`;
        clock.classList.toggle('urgent', left <= 10);
      };
      update();
      tickTimer = setInterval(update, 250);
    }

    const chatInput = h('input', { maxlength: 300, placeholder: 'Say something' });
    body.replaceChildren(
      h('div', { class: 'players' }, players),
      h(
        'p',
        { class: 'note' },
        st.options.mode === 'match' ? `Match to ${st.options.matchLength}` : 'Points tally',
        ` · games ${series.gamesWon[me]}–${series.gamesWon[1 - me]}`,
        g && g.cube.value > 1 ? ` · cube ${g.cube.value}` : '',
        g?.crawford ? ' · Crawford game' : '',
      ),
      clock,
      h('div', { class: 'card table' }, controls),
      h(
        'div',
        { class: 'card chat' },
        log,
        h(
          'form',
          {
            onsubmit: (e) => {
              e.preventDefault();
              if (chatInput.value.trim()) conn.send({ type: 'chat', text: chatInput.value });
              chatInput.value = '';
            },
          },
          chatInput,
          h('button', {}, 'Send'),
        ),
        h(
          'div',
          { class: 'reactions' },
          REACTIONS.map((emo) =>
            h('button', { onclick: () => conn.send({ type: 'react', emoji: emo }) }, emo),
          ),
        ),
      ),
    );
  }

  return {
    close() {
      clearInterval(tickTimer);
      conn.close();
    },
  };
}

/** A sentence for what the game is waiting on. */
function phaseText(g, st) {
  const name = (i) => (i === st.you ? 'You' : st.seats[i].name);
  if (g.resign) return `${name(g.resign.from)} offered to resign (${g.resign.level * g.cube.value} points)`;
  if (g.phase === 'opening')
    return `Opening roll: ${g.opening.map((d, i) => `${name(i)} ${d ?? '…'}`).join(', ')}`;
  if (g.phase === 'doubled') return `${name(g.turn)} doubled to ${g.cube.value * 2}`;
  if (g.phase === 'start') return `${name(g.turn)} to roll`;
  return `${name(g.turn)} to move`;
}

/** A log line for a game event. */
function describe(e) {
  switch (e.type) {
    case 'opening-roll':
      return `Player ${e.player + 1} rolled ${e.die}`;
    case 'roll':
      return `Player ${e.player + 1} rolled ${e.dice.join('-')}`;
    case 'move':
      return `Player ${e.player + 1}: ${e.move.from}→${e.move.to}${e.move.hit ? ' hit!' : ''}`;
    default:
      return e.type.replace(/-/g, ' ');
  }
}

route();
