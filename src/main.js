// Front-end entry: a tiny router between the home screen (create / join / saved sessions) and a
// session at /s/CODE (see session.js).
import './styles.css';
import { createSession } from './net.js';
import { savedSessions, saveSession, savedName, saveName, forgetSession } from './store.js';
import { h, ask, tell } from './dom.js';
import { registerServiceWorker } from './pwa.js';
import { installCard } from './install.js';
import { fullscreenButton } from './fullscreen.js';
import { openSettings } from './settings.js';
import { icon } from './dom.js';
import './sync.js'; // keeps name, games and settings synced across devices (when set up)
import { sessionScreen } from './session.js';
import { savedLocal, startLocal, forgetLocal } from './local.js';
import { LEVELS } from './bot/engine.js';
import { pref, setPref } from './store.js';
import { parseCode, cleanName, TIMER_OPTIONS } from '../shared/protocol.js';
import { MATCH_LENGTHS, DEFAULT_MATCH } from '../shared/series.js';

const app = document.getElementById('app');

let current = null; // the open session screen, so it can be closed when leaving

/** Show the screen for the current URL. */
function route() {
  current?.close();
  current = null;
  const code = parseCode(location.pathname.match(/^\/s\/([^/]+)/)?.[1]);
  const cpu = location.pathname === '/cpu'; // the game against the computer (local.js)
  // Game sessions are private links: keep them out of search results.
  robots.content = code || cpu ? 'noindex, nofollow' : 'index, follow';
  document.title = code
    ? `Radgammon · ${code}`
    : cpu
      ? 'Radgammon · vs Computer'
      : 'Radgammon: play backgammon online with a friend';
  if (code) current = sessionScreen(app, code, go);
  else if (cpu && savedLocal()) current = sessionScreen(app, 'CPU', go, { local: true });
  else if (cpu) go('/');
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
 * End a saved session for both players (after asking): the server deletes it, and the other
 * player, if they have it open, is sent home with a notice. Then it's gone from the list.
 */
async function endSession(s) {
  const who = s.opponent ? `${s.opponent} will be sent back to the home page.` : 'Nobody has joined it yet.';
  const yes = await ask('End this session?', `${who} The game can't be continued.`, {
    ok: 'End session',
    danger: true,
  });
  if (!yes) return;
  try {
    const r = await fetch(`/api/session/${s.code}/end`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: s.token }),
    });
    if (!r.ok && r.status !== 403) throw new Error();
  } catch {
    tell("Couldn't end the session", 'Check your connection and try again.');
    return;
  }
  forgetSession(s.code);
  homeScreen();
}

/** Abandon the game against the computer (after asking). */
async function endLocal() {
  const yes = await ask('Abandon this game?', "The game against the computer can't be continued.", {
    ok: 'Abandon game',
    danger: true,
  });
  if (!yes) return;
  forgetLocal();
  homeScreen();
}

/** The home screen: saved sessions, create a session, join with a code, play the computer. */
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
    MATCH_LENGTHS.map((n) => h('option', { value: n, selected: n === DEFAULT_MATCH }, `to ${n}`)),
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
  // name is saved, the box is open and Create and Join wait.
  const nameBox = h('div', { class: 'namebox' });
  function showName() {
    const n = cleanName(savedName());
    if (!n) return editName();
    nameBox.replaceChildren(
      h('span', { class: 'note' }, 'Playing as '),
      h('b', { class: 'myname' }, n),
      h('button', { type: 'button', class: 'edit', onclick: () => editName() }, 'Edit'),
    );
    syncName();
  }
  function editName() {
    name.value = savedName();
    const form = h(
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
    );
    nameBox.replaceChildren(form);
    syncName();
    name.focus();
  }
  /** Create and Join are enabled once a name is saved. */
  function syncName() {
    const ok = !!cleanName(savedName());
    for (const b of app.querySelectorAll('.forms button[type=submit]')) b.disabled = !ok;
  }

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

  // Play the computer: a level and a format, then straight into the game (no server needed).
  const level = h(
    'select',
    { id: 'level' },
    Object.entries(LEVELS).map(([k, L]) =>
      h('option', { value: k, selected: k === pref('botLevel', 'medium') }, L.label),
    ),
  );
  const cpuFormat = h(
    'select',
    { id: 'cpu-format' },
    h('option', { value: 'tally' }, 'Points tally'),
    MATCH_LENGTHS.map((n) => h('option', { value: n, selected: n === DEFAULT_MATCH }, `Match to ${n}`)),
  );
  const cpu = h(
    'form',
    {
      class: 'card cpu',
      onsubmit: async (e) => {
        e.preventDefault();
        const n = takeName();
        if (!n) return;
        const old = savedLocal();
        if (
          old &&
          !(await ask('Start a new game?', 'Your game against the computer will be lost.', {
            ok: 'Start new game',
          }))
        )
          return;
        setPref('botLevel', level.value);
        const f = cpuFormat.value;
        startLocal(
          n,
          level.value,
          f === 'tally' ? { mode: 'tally' } : { mode: 'match', matchLength: Number(f), crawford: true },
        );
        go('/cpu');
      },
    },
    h('h2', {}, 'Play the computer'),
    h('div', { class: 'cpu-fields' }, h('label', {}, 'Level ', level), h('label', {}, 'Scoring ', cpuFormat)),
    h('button', { type: 'submit', class: 'primary' }, 'Play'),
  );

  const saved = savedSessions();
  const local = savedLocal();
  const localRow = local
    ? h(
        'li',
        {},
        h(
          'a',
          { href: '/cpu', onclick: (e) => (e.preventDefault(), go('/cpu')) },
          `vs. ${local.session.seats[1].name}, ${local.session.series.points[0]}–${local.session.series.points[1]}`,
          h('span', { class: 'code' }, 'CPU'),
        ),
        h(
          'button',
          {
            class: 'iconbtn end-btn',
            'aria-label': 'Abandon the game against the computer',
            title: 'Abandon this game',
            onclick: () => endLocal(),
          },
          icon('close'),
        ),
      )
    : null;
  const installSection = installCard();
  app.replaceChildren(
    ...[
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
      h('h1', {}, 'Radgammon'),
      h(
        'p',
        { class: 'tagline' },
        'Play backgammon online with a friend, or against the computer. Free, no accounts: create a game and send the code.',
      ),
      nameBox,
      h(
        'p',
        { class: 'note name-note' },
        'Saved in this browser. If you change it, your games show the new name.',
      ),
      error,
      saved.length || localRow
        ? h(
            'section',
            { class: 'card saved' },
            h('h2', {}, 'Your sessions'),
            h(
              'ul',
              {},
              localRow,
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
                  h(
                    'button',
                    {
                      class: 'iconbtn end-btn',
                      'aria-label': `End the session ${s.opponent ? `with ${s.opponent}` : s.code}`,
                      title: 'End this session',
                      onclick: () => endSession(s),
                    },
                    icon('close'),
                  ),
                ),
              ),
            ),
          )
        : null,
      h('div', { class: 'forms' }, create, join, cpu),
      installSection, // installing as an app, at the bottom
    ].filter(Boolean), // (skip the parts that aren't there, e.g. no saved games)
  );
  syncMode();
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
window.addEventListener('radgammon:synced', () => !current && homeScreen());
route();
