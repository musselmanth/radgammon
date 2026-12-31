// Front-end entry: a tiny router between the home screen (create / join / saved sessions / play
// the computer / play someone online), a session at /s/CODE (see session.js), the game against the
// computer at /cpu (session.js with local.js) and the wait for an opponent at /find (lobby.js).
// The lobby connection stays open throughout, for the online counts and the search.
import './styles.css';
import { applyTheme } from './themes.js';
import { createSession } from './net.js';
import {
  savedSessions,
  endedSessions,
  saveSession,
  savedName,
  saveName,
  forgetSession,
  savedAvatar,
} from './store.js';
import { h, ask, tell, sheet } from './dom.js';
import { beaver, avatarSheet, BOT_AVATAR } from './beavers.js';
import { registerServiceWorker, installWay, onInstallChange } from './pwa.js';
import { installSheet } from './install.js';
import { homeArt } from './homeart.js';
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
import { DEFAULT_MATCH, dollars, scoreText } from '../shared/series.js';
import { FORMATS, MONEY_TABLE } from '../shared/matchmaking.js';
import { formatForm, formatText, timerText } from './format.js';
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
  const series = local.session.series;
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
    `vs. ${local.session.seats[1].name}, ${scoreText(series, 0)}–${scoreText(series, 1)}`,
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

/** The Host a game sheet: the format (format.js: scoring, cube and its rules, timer), then Create game. */
function newGameSheet(name) {
  const format = formatForm();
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
          const r = await createSession(name, format.value());
          saveSession(r.code, { token: r.token, seat: r.seat, opponent: null, score: null });
          s.close();
          go(`/s/${r.code}`);
        } catch (err) {
          error.textContent = err.message;
          submit.disabled = false;
        }
      },
    },
    format.el,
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
  // The format last played against the computer (else a match to 7); no turn timer.
  const format = formatForm(pref('botFormat', { mode: 'match', matchLength: DEFAULT_MATCH }), {
    timer: false,
  });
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
        setPref('botFormat', format.value());
        startLocal(name, level.value, format.value());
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
            `Continue vs. ${local.session.seats[1].name}, ${scoreText(local.session.series, 0)}–${scoreText(local.session.series, 1)}`,
          ),
          h('p', { class: 'note' }, 'Or start a new game:'),
        )
      : null,
    h('label', {}, 'Level ', level),
    format.el,
    h('button', { type: 'submit', class: local ? '' : 'primary' }, local ? 'Start new game' : 'Play'),
  );
  const s = sheet('Play the computer', form);
}

/** A format to tick when looking for an opponent, in words. */
const seekFormatText = (f) =>
  f === 'money'
    ? `Money game (${dollars(MONEY_TABLE.stake)} a point)`
    : f === 'tally'
      ? 'Points tally'
      : f === 1
        ? 'Single game'
        : `Match to ${f}`;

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
    chips('formats', FORMATS, 'Formats', seekFormatText),
    h(
      'p',
      { class: 'note' },
      `Money game: ${dollars(MONEY_TABLE.bankroll)} each, Jacoby rule and beavers. Virtual money — nothing real is won or lost.`,
    ),
    h('h3', {}, 'Turn timer'),
    chips('timers', TIMER_OPTIONS, 'Turn timers', timerText),
    h('p', { class: 'note' }, 'Chat is off in games with strangers; the reactions still work.'),
    error,
    h('button', { type: 'submit', class: 'primary' }, prefs.active ? 'Update search' : 'Find an opponent'),
  );
  const s = sheet('Find an opponent', form);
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
    `You're playing ${formatText(msg.options)}.` +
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
              ? `${scoreText(local.session.series, 0)}–${scoreText(local.session.series, 1)} vs. ${botLevelName(local)} · still looking`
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

/**
 * The form for joining a friend's game: a code (or a link), then Join. `ready()` runs first and
 * can stop it by returning false. Returns { el, code } (code: the text box).
 */
function joinForm(ready, value = '') {
  const code = h('input', {
    maxlength: 40,
    autocapitalize: 'characters',
    autocomplete: 'off',
    placeholder: 'ABC234',
    value,
  });
  const error = h('p', { class: 'error', role: 'alert' });
  const el = h(
    'form',
    {
      class: 'sheetform joinform',
      onsubmit: (e) => {
        e.preventDefault();
        const c = parseCode(code.value);
        if (!c) {
          error.textContent = "That code doesn't look right (6 letters and digits)";
          return code.focus();
        }
        error.textContent = '';
        if (ready() !== false) go(`/s/${c}`, { join: true });
      },
    },
    h('label', {}, 'Code or link ', code),
    error,
    h('button', { type: 'submit', class: 'primary' }, 'Join'),
  );
  return { el, code };
}

/** The Join sheet. */
function joinSheet() {
  const form = joinForm(() => s.close());
  const s = sheet('Join a game', form.el);
  form.code.focus();
}

const GAMES_SHOWN = 4; // games listed on the home page itself; the sheet has them all

/** The wide home page's Your games box: the latest games, each a tap away, and a way to the rest. */
function gamesPanel(saved, ended, local) {
  const stay = () => {}; // (the links close the sheet they're in; here there's none)
  const links = [...(local ? [localLink(local, stay)] : []), ...saved.map((x) => sessionLink(x, stay))];
  return h(
    'section',
    { class: 'panel games' },
    h(
      'header',
      {},
      h('h2', {}, 'Your games'),
      links.length || ended.length
        ? h(
            'button',
            { type: 'button', class: 'linkbtn', onclick: () => sessionsSheet() },
            'See and manage all',
          )
        : null,
    ),
    links.length
      ? h(
          'ul',
          {},
          links.slice(0, GAMES_SHOWN).map((a) => h('li', {}, a)),
        )
      : h('p', { class: 'note' }, 'No games going right now. Start one above and it waits here for you.'),
  );
}

/**
 * The home screen, made to fit any phone without scrolling: the logo, your name, and big buttons
 * (Play a friend, Find an opponent, Play the computer, Your sessions) that open sheets, each with
 * a line saying what it does; Install app where it applies. The settings and full screen buttons
 * sit in the top right corner, in space kept clear for them. On computers and tablets it fills the
 * page instead (styles.css): a picture, the ways to play as three cards, and under them your games
 * and a box for a friend's code. The parts only one layout uses are hidden in the other.
 */
function homeScreen() {
  leave?.(); // (redrawn in place, e.g. after a sync)
  // A code being typed survives that redraw.
  const typed = app.querySelector('.panel.join input');
  const typing = !!typed && document.activeElement === typed;
  app.className = 'home';
  // Who's around: online, in a game, looking for a match (lobby.js).
  const online = h('p', { class: 'note online', 'aria-live': 'polite' });
  const drawOnline = () => (online.textContent = countsText());
  drawOnline();
  leave = onLobbyChange(drawOnline);
  const name = h('input', { id: 'name', maxlength: 20, autocomplete: 'nickname', value: savedName() });
  const error = h('p', { class: 'error', role: 'alert' });

  /**
   * The name to play under, saving one typed in the box but not saved yet; shows an error and
   * opens the box when there isn't one.
   */
  const takeName = () => {
    const box = name.isConnected ? cleanName(name.value) : '';
    if (box) {
      saveName(box);
      error.textContent = '';
      showName();
    }
    const n = cleanName(savedName());
    if (!n) {
      error.textContent = 'Type your name first';
      editName();
      return null;
    }
    return n;
  };

  // The name: shown as "Playing as Ann [Edit]" once saved; Edit opens a box with Save. Until a
  // name is saved, the box is open and the buttons wait.
  const nameBox = h('div', { class: 'namebox' });
  // Your beaver, next to it: tap to pick another.
  const avatar = h('button', {
    type: 'button',
    class: 'avatar big',
    'aria-label': 'Pick your beaver',
    title: 'Pick your beaver',
    onclick: () => avatarSheet(drawAvatar),
  });
  const art = homeArt(); // (the wide layout's picture has your beaver in it too)
  const drawAvatar = () => {
    avatar.replaceChildren(beaver(savedAvatar()));
    art.draw();
  };
  drawAvatar();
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
  // A big button: what it is, and a line saying what happens. As a card (wide layout) it also has
  // `faces`, the beavers in it.
  const big = (label, about, cls, onclick, extra = null, faces = []) =>
    h(
      'button',
      { type: 'button', class: `bigbtn ${cls}`, onclick },
      faces.length
        ? h(
            'span',
            { class: 'cardfaces', 'aria-hidden': 'true' },
            faces.map((id) => h('span', { class: 'avatar' }, id === '?' ? '?' : beaver(id))),
          )
        : null,
      h('span', { class: 'bigtxt' }, h('b', {}, label), about ? h('small', {}, about) : null),
      extra,
    );
  // Install as an app, where it applies: under the buttons on phones, in the footer when wide.
  const installButton = () =>
    installWay()
      ? h(
          'button',
          { type: 'button', class: 'install-go linkbtn', onclick: () => installSheet() },
          icon('install'),
          'Install as an app',
        )
      : null;
  const searching = seekPrefs().active;
  const join = joinForm(() => !!takeName(), typed?.value ?? '');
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
      h('div', { class: 'whoami' }, avatar, nameBox),
      error,
    ),
    art.el,
    h(
      'div',
      { class: 'actions' },
      big(
        'Play a friend',
        'Start a game and send them the link, or join theirs',
        'primary',
        () => {
          const n = takeName();
          if (n) friendSheet(n);
        },
        null,
        ['hiphop', 'popstar'],
      ),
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
        ['punk', '?'],
      ),
      big(
        'Play the computer',
        local
          ? `Carry on: ${scoreText(local.session.series, 0)}–${scoreText(local.session.series, 1)} vs. ${botLevelName(local)}`
          : 'Easy, Medium or Hard · works offline',
        '',
        () => {
          const n = takeName();
          if (n) computerSheet(n);
        },
        null,
        [BOT_AVATAR],
      ),
      count
        ? big(
            'Your sessions',
            null,
            'sessions-go',
            () => sessionsSheet(),
            going ? h('span', { class: 'count' }, String(going)) : null,
          )
        : null,
      installButton(),
    ),
    h(
      'div',
      { class: 'panels' },
      gamesPanel(saved, ended, local),
      h(
        'section',
        { class: 'panel join' },
        h('header', {}, h('h2', {}, 'Got a code from a friend?')),
        join.el,
      ),
    ),
    h(
      'footer',
      { class: 'homefoot' },
      online,
      installButton(),
      // Where things are kept, and how to have them on other devices too.
      h(
        'p',
        { class: 'note storage-note' },
        'Your name and games are saved in this browser. To play on your other devices, turn on syncing in ',
        h('button', { type: 'button', class: 'inline-link', onclick: () => openSettings() }, 'Settings'),
        '.',
      ),
    ),
  );
  showName();
  if (typing) join.code.focus();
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
