// Front-end entry: a tiny router between the home screen (create / join / saved sessions / play
// the computer / play someone online), a session at /s/CODE (see session.js), the game against the
// computer at /cpu (session.js with local.js) and the wait for an opponent at /find (lobby.js).
// The lobby connection stays open throughout, for the online counts and the search.
import './styles.css';
import { applyTheme } from './themes.js';
import { createSession } from './net.js';
import { savedSessions, endedSessions, saveSession, savedName, saveName, forgetSession } from './store.js';
import { h, ask, tell, sheet } from './dom.js';
import { registerServiceWorker, installWay, onInstallChange } from './pwa.js';
import { installSheet } from './install.js';
import { fullscreenButton } from './fullscreen.js';
import { openSettings } from './settings.js';
import { icon } from './dom.js';
import * as sound from './sound.js';
import './sync.js'; // keeps name, games and settings synced across devices (when set up)
import { sessionScreen } from './session.js';
import { savedLocal, startLocal, forgetLocal } from './local.js';
import { LEVELS } from './bot/engine.js';
import { pref, setPref } from './store.js';
import { parseCode, cleanName, TIMER_OPTIONS } from '../shared/protocol.js';
import { MATCH_LENGTHS, DEFAULT_MATCH } from '../shared/series.js';
import { FORMATS } from '../shared/matchmaking.js';
import {
  startLobby,
  setStatus,
  seek,
  cancelSeek,
  seekPrefs,
  lobbyState,
  onLobbyChange,
  countsText,
  seekText,
} from './lobby.js';

applyTheme(); // the chosen colour theme, before anything is drawn
const app = document.getElementById('app');

let current = null; // the open session screen, so it can be closed when leaving
let leave = null; // stops the open home or waiting screen's updates

/** Show the screen for the current URL. */
function route() {
  current?.close();
  current = null;
  leave?.();
  leave = null;
  const code = parseCode(location.pathname.match(/^\/s\/([^/]+)/)?.[1]);
  const cpu = location.pathname === '/cpu'; // the game against the computer (local.js)
  const find = location.pathname === '/find'; // waiting for an opponent
  setStatus(code ? 'playing' : cpu ? 'computer' : find ? 'waiting' : 'home');
  // Opening another game while looking for an opponent stops looking (a match found would pull
  // you out of it); playing the computer while you wait is fine.
  if (code && seekPrefs().active) {
    cancelSeek();
    tell('Stopped looking for an opponent', 'You opened a game, so the search for an opponent has stopped.');
  }
  // Game sessions are private links: keep them out of search results.
  robots.content = code || cpu ? 'noindex, nofollow' : 'index, follow';
  document.title = code
    ? `Radgammon · ${code}`
    : cpu
      ? 'Radgammon · vs Computer'
      : 'Radgammon: play backgammon online with a friend';
  app.className = '';
  if (code) current = sessionScreen(app, code, go);
  else if (cpu && savedLocal()) current = sessionScreen(app, 'CPU', go, { local: true });
  else if (cpu) go('/');
  else if (find && seekPrefs().active) findScreen();
  else if (find) go('/');
  else homeScreen();
}
const robots = document.head.appendChild(Object.assign(document.createElement('meta'), { name: 'robots' }));

/** Go to a path inside the app; `state` rides along in history.state (e.g. { join: true }). */
function go(path, state = null) {
  history.pushState(state, '', path);
  route();
}
window.addEventListener('popstate', route);

/**
 * End a saved session for both players (after asking). Once both have joined it's kept to look
 * back at (board and scoreboard) and moves to Ended sessions, for the other player too; a session
 * nobody joined is deleted and just disappears. Calls `done` once it has.
 */
async function endSession(s, done) {
  const who = s.opponent
    ? `It ends for ${s.opponent} too. You'll both still be able to see the scoreboard.`
    : 'Nobody has joined it yet, so it will be deleted.';
  const yes = await ask('End this session?', `The game can't be continued. ${who}`, {
    ok: 'End session',
    danger: true,
  });
  if (!yes) return;
  let r;
  try {
    const res = await fetch(`/api/session/${s.code}/end`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: s.token }),
    });
    if (!res.ok && res.status !== 403) throw new Error();
    r = await res.json().catch(() => ({}));
  } catch {
    tell("Couldn't end the session", 'Check your connection and try again.');
    return;
  }
  if (r.ok && !r.deleted) saveSession(s.code, { over: true });
  else forgetSession(s.code); // deleted, already gone, or not ours any more
  done();
}

/** A link to a saved session in the sessions list: "vs. Dave, 7–5" and the code. */
function sessionLink(s, close) {
  return h(
    'a',
    {
      href: `/s/${s.code}`,
      onclick: (e) => {
        e.preventDefault();
        close();
        go(`/s/${s.code}`);
      },
    },
    s.opponent ? `vs. ${s.opponent}` : 'Waiting for opponent',
    s.score ? `, ${s.score}` : '',
    h('span', { class: 'code' }, s.code),
  );
}

/** The game against the computer in the sessions list: "vs. Computer (Hard), 2–1". */
function localLink(local, close) {
  const pts = local.session.series.points;
  return h(
    'a',
    {
      href: '/cpu',
      onclick: (e) => {
        e.preventDefault();
        close();
        go('/cpu');
      },
    },
    `vs. ${local.session.seats[1].name}, ${pts[0]}–${pts[1]}`,
    h('span', { class: 'code' }, 'CPU'),
  );
}

/** Abandon the game against the computer (after asking). Calls `done` once it has. */
async function endLocal(done) {
  const yes = await ask('Abandon this game?', "The game against the computer can't be continued.", {
    ok: 'Abandon game',
    danger: true,
  });
  if (!yes) return;
  forgetLocal();
  done();
}

let endedOpen = false; // whether Ended sessions is unfolded (while the page is open)

/**
 * The sessions sheet: the ones being played (each with × to end it) and, folded away, the ended
 * ones (each opens the final board and scoreboard; × removes it from the list).
 */
function sessionsSheet() {
  const body = h('div', { class: 'saved' });
  const s = sheet('Your sessions', body);
  const refresh = () => {
    fill();
    if (!current) homeScreen(); // the count on the home page's button
  };
  const row = (x, button) => h('li', {}, sessionLink(x, s.close), button);
  function fill() {
    const saved = savedSessions();
    const ended = endedSessions();
    const local = savedLocal();
    if (!saved.length && !ended.length && !local) return s.close();
    body.replaceChildren(
      saved.length || local
        ? h(
            'ul',
            {},
            local
              ? h(
                  'li',
                  {},
                  localLink(local, s.close),
                  h(
                    'button',
                    {
                      class: 'iconbtn end-btn',
                      'aria-label': 'Abandon the game against the computer',
                      title: 'Abandon this game',
                      onclick: () => endLocal(refresh),
                    },
                    icon('close'),
                  ),
                )
              : null,
            saved.map((x) =>
              row(
                x,
                h(
                  'button',
                  {
                    class: 'iconbtn end-btn',
                    'aria-label': `End the session ${x.opponent ? `with ${x.opponent}` : x.code}`,
                    title: 'End this session',
                    onclick: () => endSession(x, refresh),
                  },
                  icon('close'),
                ),
              ),
            ),
          )
        : h('p', { class: 'note' }, 'No games going right now.'),
      ended.length
        ? h(
            'details',
            { class: 'ended', open: endedOpen, ontoggle: (e) => (endedOpen = e.target.open) },
            h('summary', {}, `Ended sessions (${ended.length})`),
            h(
              'ul',
              {},
              ended.map((x) =>
                row(
                  x,
                  h(
                    'button',
                    {
                      class: 'iconbtn end-btn',
                      'aria-label': `Remove the session ${x.opponent ? `with ${x.opponent}` : x.code} from this list`,
                      title: 'Remove from the list',
                      onclick: () => (forgetSession(x.code), refresh()),
                    },
                    icon('close'),
                  ),
                ),
              ),
            ),
          )
        : '', // (not null: replaceChildren would show it as the text "null")
    );
  }
  fill();
}

/** The Host a game sheet: the format (scoring, match length, Crawford, timer), then Create game. */
function newGameSheet(name) {
  const mode = h(
    'select',
    { id: 'mode' },
    h('option', { value: 'tally' }, 'Points tally'),
    h('option', { value: 'match' }, 'Match'),
  );
  const length = h(
    'select',
    { id: 'length' },
    MATCH_LENGTHS.map((n) => h('option', { value: n, selected: n === DEFAULT_MATCH }, `to ${n}`)),
  );
  const crawford = h('input', { type: 'checkbox', id: 'crawford', checked: true });
  const timer = h(
    'select',
    { id: 'timer' },
    TIMER_OPTIONS.map((t) => h('option', { value: t }, t ? (t < 60 ? `${t}s` : `${t / 60} min`) : 'Off')),
  );
  const crawfordInfo = h(
    'p',
    { class: 'note', hidden: true },
    "When one player is 1 point away from winning the match, the next game is played without the doubling cube. This stops the trailing player from doubling every game for free, since they'd have nothing to lose. After that one game, doubling is back.",
  );
  const matchOnly = h(
    'div',
    { class: 'match-only', hidden: true },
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
  mode.addEventListener('change', () => {
    matchOnly.toggleAttribute('hidden', mode.value !== 'match');
    crawfordInfo.setAttribute('hidden', '');
  });
  const error = h('p', { class: 'error', role: 'alert' });
  const submit = h('button', { type: 'submit', class: 'primary' }, 'Create game');
  const form = h(
    'form',
    {
      class: 'sheetform',
      onsubmit: async (e) => {
        e.preventDefault();
        submit.disabled = true;
        try {
          const options = {
            mode: mode.value,
            matchLength: Number(length.value),
            crawford: crawford.checked,
            timer: Number(timer.value),
          };
          const r = await createSession(name, options);
          saveSession(r.code, { token: r.token, seat: r.seat, opponent: null, score: null });
          s.close();
          go(`/s/${r.code}`);
        } catch (err) {
          error.textContent = err.message;
          submit.disabled = false;
        }
      },
    },
    h('label', {}, 'Scoring ', mode),
    matchOnly,
    crawfordInfo,
    h('label', {}, 'Turn timer ', timer),
    error,
    submit,
  );
  const s = sheet('Host a game', form);
}

/**
 * The Play the computer sheet: carry on with the saved game, or start one at a level (Easy /
 * Medium / Hard) with a format. The game runs in the browser (local.js), offline too.
 */
function computerSheet(name) {
  const local = savedLocal();
  const level = h(
    'select',
    { id: 'level' },
    Object.entries(LEVELS).map(([k, L]) =>
      h('option', { value: k, selected: k === pref('botLevel', 'medium') }, L.label),
    ),
  );
  const format = h(
    'select',
    { id: 'cpu-format' },
    h('option', { value: 'tally' }, 'Points tally'),
    MATCH_LENGTHS.map((n) => h('option', { value: n, selected: n === DEFAULT_MATCH }, `Match to ${n}`)),
  );
  const form = h(
    'form',
    {
      class: 'sheetform',
      onsubmit: async (e) => {
        e.preventDefault();
        if (
          local &&
          !(await ask('Start a new game?', 'Your game against the computer will be lost.', {
            ok: 'Start new game',
          }))
        )
          return;
        setPref('botLevel', level.value);
        const f = format.value;
        startLocal(
          name,
          level.value,
          f === 'tally' ? { mode: 'tally' } : { mode: 'match', matchLength: Number(f), crawford: true },
        );
        s.close();
        go('/cpu');
      },
    },
    local
      ? h(
          'div',
          { class: 'continue' },
          h(
            'button',
            { type: 'button', class: 'primary', onclick: () => (s.close(), go('/cpu')) },
            `Continue vs. ${local.session.seats[1].name}, ${local.session.series.points[0]}–${local.session.series.points[1]}`,
          ),
          h('p', { class: 'note' }, 'Or start a new game:'),
        )
      : null,
    h('label', {}, 'Level ', level),
    h('label', {}, 'Scoring ', format),
    h('button', { type: 'submit', class: local ? '' : 'primary' }, local ? 'Start new game' : 'Play'),
  );
  const s = sheet('Play the computer', form);
}

/** A turn timer in words: "No timer", "30 s", "1 min". */
const timerText = (t) => (!t ? 'No timer' : t < 60 ? `${t} s` : `${t / 60} min`);

/**
 * The Find an opponent sheet: tick every format and timer you'd play (remembered); you're
 * paired with someone who ticked at least one of each of the same, playing the longest you share.
 */
function findSheet() {
  const prefs = seekPrefs();
  const chosen = { formats: new Set(prefs.formats), timers: new Set(prefs.timers) };
  /** A row of on/off chips, one per value. */
  const chips = (key, values, label, text) =>
    h(
      'div',
      { class: 'optchips', role: 'group', 'aria-label': label },
      values.map((v) => {
        const b = h(
          'button',
          {
            type: 'button',
            class: 'optchip',
            'aria-pressed': String(chosen[key].has(v)),
            onclick: () => {
              if (chosen[key].has(v)) chosen[key].delete(v);
              else chosen[key].add(v);
              b.setAttribute('aria-pressed', String(chosen[key].has(v)));
              error.textContent = '';
            },
          },
          text(v),
        );
        return b;
      }),
    );
  const error = h('p', { class: 'error', role: 'alert' });
  const form = h(
    'form',
    {
      class: 'sheetform findform',
      onsubmit: (e) => {
        e.preventDefault();
        const formats = FORMATS.filter((f) => chosen.formats.has(f));
        const timers = TIMER_OPTIONS.filter((t) => chosen.timers.has(t));
        if (!formats.length || !timers.length)
          return (error.textContent = 'Pick at least one format and one timer');
        seek({ formats, timers });
        s.close();
        if (location.pathname !== '/find') go('/find');
      },
    },
    h(
      'p',
      { class: 'note' },
      "Pick everything you'd play. You're paired with someone who picked at least one of the same formats and timers, and play the longest you both picked.",
    ),
    h('h3', {}, 'Format'),
    chips('formats', FORMATS, 'Formats', (f) => (f === 'tally' ? 'Points tally' : `Match to ${f}`)),
    h('h3', {}, 'Turn timer'),
    chips('timers', TIMER_OPTIONS, 'Turn timers', timerText),
    h('p', { class: 'note' }, 'Chat is off in games with strangers; the reactions still work.'),
    error,
    h('button', { type: 'submit', class: 'primary' }, prefs.active ? 'Update search' : 'Find an opponent'),
  );
  const s = sheet('Find an opponent', form);
}

/** A found game's options in words: "a match to 7, no timer". */
function optionsText(o) {
  const format = o.mode === 'match' ? `a match to ${o.matchLength}` : 'a points tally';
  return `${format}, ${o.timer ? `${timerText(o.timer)} per turn` : 'no timer'}`;
}

/**
 * A match was found (lobby.js): save the seat and go to the game. A game against the computer
 * under way is already saved, to carry on with later.
 */
function matched(msg) {
  const fromComputer = location.pathname === '/cpu';
  saveSession(msg.code, { token: msg.token, seat: msg.seat, opponent: msg.opponent, score: null });
  go(`/s/${msg.code}`);
  sound.yourTurn();
  tell(
    `Match found: ${msg.opponent}`,
    `You're playing ${optionsText(msg.options)}.` +
      (fromComputer ? ' Your game against the computer is saved: carry on with it any time.' : ''),
  );
}

/**
 * The waiting screen (/find) while looking for an opponent: what you asked for, how long you've
 * waited, who's online; change the choices, cancel, or play the computer meanwhile (the search
 * carries on, and a match found saves that game for later).
 */
function findScreen() {
  app.className = 'home finding';
  const what = h('p', { class: 'seekwhat' });
  const waited = h('p', { class: 'note waited' });
  const online = h('p', { class: 'note online' });
  const error = h('p', { class: 'error', role: 'alert' });
  const draw = () => {
    const st = lobbyState();
    if (!st.seeking) return go('/'); // cancelled (e.g. from another tab)
    what.textContent = seekText(st.seek);
    online.textContent = st.counts ? countsText(st.counts) : 'Connecting…';
    error.textContent = st.error ?? '';
    const secs = Math.max(0, Math.round((Date.now() - (st.since ?? st.seek.at)) / 1000));
    waited.textContent = `Waiting ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  };
  const local = savedLocal();
  app.replaceChildren(
    h('div', { class: 'corner' }, fullscreenButton()),
    h(
      'header',
      { class: 'brand' },
      h('span', { class: 'pulse big', 'aria-hidden': 'true' }),
      h('h1', {}, 'Looking for an opponent…'),
      what,
      waited,
      online,
      error,
    ),
    h(
      'div',
      { class: 'actions' },
      h('button', { type: 'button', class: 'bigbtn', onclick: () => findSheet() }, 'Change what you’d play'),
      h(
        'button',
        {
          type: 'button',
          class: 'bigbtn',
          onclick: () => {
            cancelSeek();
            go('/');
          },
        },
        'Stop looking',
      ),
    ),
    // Meanwhile: the computer, without giving up your place.
    h(
      'section',
      { class: 'meanwhile' },
      h('h2', {}, 'While you wait'),
      h(
        'p',
        { class: 'note' },
        'You keep looking while you play. When an opponent is found you’re taken to that game, and your game against the computer is saved for later.',
      ),
      h(
        'button',
        {
          type: 'button',
          class: 'bigbtn primary',
          onclick: () => {
            const n = cleanName(savedName());
            if (!n) return go('/');
            if (local) go('/cpu');
            else computerSheet(n);
          },
        },
        h(
          'span',
          { class: 'bigtxt' },
          h('b', {}, local ? 'Continue vs. the computer' : 'Play the computer'),
          h(
            'small',
            {},
            local
              ? `${local.session.series.points[0]}–${local.session.series.points[1]} vs. ${botLevelName(local)} · still looking`
              : 'Still looking for an opponent meanwhile',
          ),
        ),
      ),
    ),
  );
  draw();
  const stop = onLobbyChange(draw);
  const clock = setInterval(draw, 1000);
  leave = () => {
    stop();
    clearInterval(clock);
  };
}

/** The computer's level in a saved computer game, e.g. "Hard". */
const botLevelName = (local) => LEVELS[local.level]?.label ?? 'Medium';

/**
 * The Play a friend sheet: host a new game (pick the format, then send the link or code) or join
 * the one a friend started (their code or link).
 */
function friendSheet(name) {
  const choice = (label, about, onclick) =>
    h(
      'button',
      { type: 'button', class: 'bigbtn choice', onclick },
      h('span', { class: 'bigtxt' }, h('b', {}, label), h('small', {}, about)),
    );
  const s = sheet(
    'Play a friend',
    h(
      'div',
      { class: 'choices' },
      choice('Host a game', 'Pick the format, then send your friend the link or code', () => {
        s.close();
        newGameSheet(name);
      }),
      choice('Join a game', 'Enter the code or link your friend sent you', () => {
        s.close();
        joinSheet();
      }),
    ),
  );
}

/** The Join sheet: a code (or a link), then Join. */
function joinSheet() {
  const code = h('input', {
    id: 'code',
    maxlength: 40,
    autocapitalize: 'characters',
    autocomplete: 'off',
    placeholder: 'ABC234',
  });
  const error = h('p', { class: 'error', role: 'alert' });
  const form = h(
    'form',
    {
      class: 'sheetform',
      onsubmit: (e) => {
        e.preventDefault();
        const c = parseCode(code.value);
        if (!c) {
          error.textContent = "That code doesn't look right (6 letters and digits)";
          return code.focus();
        }
        s.close();
        go(`/s/${c}`, { join: true });
      },
    },
    h('label', {}, 'Code or link ', code),
    error,
    h('button', { type: 'submit', class: 'primary' }, 'Join'),
  );
  const s = sheet('Join a game', form);
  code.focus();
}

/**
 * The home screen, made to fit any phone without scrolling: the logo, your name, and big buttons
 * (Play a friend, Find an opponent, Play the computer, Your sessions) that open sheets, each with
 * a line saying what it does; Install app where it applies. The settings and full screen buttons
 * sit in the top right corner, in space kept clear for them.
 */
function homeScreen() {
  leave?.(); // (redrawn in place, e.g. after a sync)
  app.className = 'home';
  // Who's around: online, in a game, looking for a match (lobby.js).
  const online = h('p', { class: 'note online', 'aria-live': 'polite' });
  const drawOnline = () => (online.textContent = countsText());
  drawOnline();
  leave = onLobbyChange(drawOnline);
  const name = h('input', { id: 'name', maxlength: 20, autocomplete: 'nickname', value: savedName() });
  const error = h('p', { class: 'error', role: 'alert' });

  /** The saved name; shows an error and opens the name box when there isn't one yet. */
  const takeName = () => {
    const n = cleanName(savedName());
    if (!n) {
      error.textContent = 'Save your name first';
      editName();
      return null;
    }
    return n;
  };

  // The name: shown as "Playing as Ann [Edit]" once saved; Edit opens a box with Save. Until a
  // name is saved, the box is open and the buttons wait.
  const nameBox = h('div', { class: 'namebox' });
  function showName() {
    const n = cleanName(savedName());
    if (!n) return editName();
    nameBox.replaceChildren(
      h('span', { class: 'note' }, 'Playing as '),
      h('b', { class: 'myname' }, n),
      h('button', { type: 'button', class: 'edit', onclick: () => editName() }, 'Edit'),
    );
  }
  function editName() {
    name.value = savedName();
    nameBox.replaceChildren(
      h(
        'form',
        {
          class: 'nameform',
          onsubmit: (e) => {
            e.preventDefault();
            const n = cleanName(name.value);
            if (!n) return name.focus();
            saveName(n);
            error.textContent = '';
            showName();
          },
        },
        h('label', {}, 'Your name ', name),
        h('button', { class: 'primary' }, 'Save'),
      ),
    );
    name.focus();
  }

  const saved = savedSessions();
  const ended = endedSessions();
  const local = savedLocal();
  const count = saved.length + ended.length + (local ? 1 : 0);
  const going = saved.length + (local ? 1 : 0); // games in progress, on the button
  // A big button: what it is, and a line saying what happens.
  const big = (label, about, cls, onclick, extra = null) =>
    h(
      'button',
      { type: 'button', class: `bigbtn ${cls}`, onclick },
      h('span', { class: 'bigtxt' }, h('b', {}, label), about ? h('small', {}, about) : null),
      extra,
    );
  const searching = seekPrefs().active;
  app.replaceChildren(
    // Top right: settings (play options, syncing) and full screen.
    h(
      'div',
      { class: 'corner' },
      h(
        'button',
        { class: 'iconbtn', 'aria-label': 'Settings', title: 'Settings', onclick: () => openSettings() },
        icon('gear'),
      ),
      fullscreenButton(),
    ),
    // Who and what: the logo, the name, and who you're playing as.
    h(
      'header',
      { class: 'brand' },
      h('img', { class: 'logo', src: '/icon-192.png', alt: '', width: 192, height: 192 }),
      h('h1', {}, 'Radgammon'),
      h(
        'p',
        { class: 'tagline' },
        'Backgammon with a friend, someone new or the computer. Free, no accounts.',
      ),
      nameBox,
      error,
    ),
    h(
      'div',
      { class: 'actions' },
      big('Play a friend', 'Start a game and send them the link, or join theirs', 'primary', () => {
        const n = takeName();
        if (n) friendSheet(n);
      }),
      big(
        'Find an opponent',
        searching ? 'Looking now…' : 'Get matched with another player online',
        '',
        () => {
          if (!takeName()) return;
          if (searching) go('/find');
          else findSheet();
        },
        searching ? h('span', { class: 'pulse', 'aria-hidden': 'true' }) : null,
      ),
      big(
        'Play the computer',
        local
          ? `Carry on: ${local.session.series.points[0]}–${local.session.series.points[1]} vs. ${botLevelName(local)}`
          : 'Easy, Medium or Hard · works offline',
        '',
        () => {
          const n = takeName();
          if (n) computerSheet(n);
        },
      ),
      count
        ? big(
            'Your sessions',
            null,
            '',
            () => sessionsSheet(),
            going ? h('span', { class: 'count' }, String(going)) : null,
          )
        : null,
      installWay()
        ? h(
            'button',
            { type: 'button', class: 'install-go linkbtn', onclick: () => installSheet() },
            icon('install'),
            'Install as an app',
          )
        : null,
    ),
    online,
    // Where things are kept, and how to have them on other devices too.
    h(
      'p',
      { class: 'note storage-note' },
      'Your name and games are saved in this browser. To play on your other devices, turn on syncing in ',
      h('button', { type: 'button', class: 'inline-link', onclick: () => openSettings() }, 'Settings'),
      '.',
    ),
  );
  showName();
  // A message to show on arriving here (e.g. the other player ended the session), once.
  const notice = history.state?.notice;
  if (notice) {
    history.replaceState({ ...history.state, notice: null }, '');
    tell(notice.title, notice.text);
  }
}

registerServiceWorker();
// Synced from another device (name, games): redraw the home page with them.
window.addEventListener('radgammon:synced', () => {
  applyTheme(); // the theme may have been changed on another device
  window.dispatchEvent(new CustomEvent('radgammon:theme'));
  if (!current && location.pathname === '/') homeScreen();
});
onInstallChange(() => !current && location.pathname === '/' && homeScreen()); // installed, or now offered
startLobby({ go, onMatched: matched });
route();
