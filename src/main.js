// Front-end entry: a tiny router between the home screen (create / join / saved sessions) and a
// session at /s/CODE (see session.js).
import './styles.css';
import { createSession } from './net.js';
import { savedSessions, saveSession, savedName, saveName } from './store.js';
import { h } from './dom.js';
import { sessionScreen } from './session.js';
import { parseCode, cleanName, TIMER_OPTIONS } from '../shared/protocol.js';
import { MATCH_LENGTHS } from '../shared/series.js';

const app = document.getElementById('app');

let current = null; // the open session screen, so it can be closed when leaving

/** Show the screen for the current URL. */
function route() {
  current?.close();
  current = null;
  const code = parseCode(location.pathname.match(/^\/s\/([^/]+)/)?.[1]);
  if (code) current = sessionScreen(app, code, go);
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
    h(
      'p',
      { class: 'note name-note' },
      'Saved in this browser. Change it any time: your games show the new name.',
    ),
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
  // A name is needed to create or join: the buttons wait for one, and it's saved as it's typed.
  const syncName = () => {
    const ok = !!cleanName(name.value);
    for (const b of app.querySelectorAll('.forms button[type=submit]')) b.disabled = !ok;
    if (ok) {
      saveName(cleanName(name.value));
      error.textContent = '';
    }
  };
  name.addEventListener('input', syncName);
  syncName();
  if (!cleanName(name.value)) name.focus();
}

route();
