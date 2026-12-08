// The Settings sheet, from the home page's gear button and the game's ⋯ menu: the play settings
// (animated on/off switches; turn notifications in the installed app, notify.js), the colour theme
// (themes.js) and syncing across your devices with a code (sync.js).
// Changing a setting announces 'radgammon:settings', so an open game picks it up.
import { h, sheet, ask } from './dom.js';
import { pref, setPref } from './store.js';
import { soundOn, setSound } from './sound.js';
import { syncState, syncNow, startSync, joinSync, stopSync, onSyncChange } from './sync.js';
import { prettySyncCode, parseSyncCode } from '../shared/sync.js';
import { THEMES, themeId, setTheme } from './themes.js';
import { notifyState, enableNotify, disableNotify } from './notify.js';

/** The colour theme picker: a swatch per theme (its two seat colours on its background). */
function themePicker() {
  const list = h('div', { class: 'themes', role: 'radiogroup', 'aria-label': 'Colour theme' });
  const draw = () =>
    list.replaceChildren(
      ...Object.entries(THEMES).map(([id, t]) =>
        h(
          'button',
          {
            type: 'button',
            class: 'theme',
            role: 'radio',
            'aria-checked': String(id === themeId()),
            style: `--t-bg: ${t.bg[1]}; --t-hot: ${t.checkers[0].glow}; --t-cool: ${t.checkers[1].glow}; --t-body0: ${t.checkers[0].body}; --t-body1: ${t.checkers[1].body}`,
            onclick: () => {
              setTheme(id);
              draw();
            },
          },
          h('span', { class: 'swatch', 'aria-hidden': 'true' }, h('i', {}), h('i', {})),
          h('span', { class: 'tname' }, t.name),
        ),
      ),
    );
  draw();
  return list;
}

/** An on/off setting with an animated switch: `get()` reads it, `set(v)` changes it. */
function toggle(label, about, get, set) {
  const item = h(
    'button',
    { type: 'button', class: 'setting', role: 'switch', 'aria-checked': String(get()) },
    h('span', {}, h('b', {}, label), about ? h('small', {}, about) : null),
    h('span', { class: 'switch', 'aria-hidden': 'true' }, h('span', { class: 'knob' })),
  );
  item.addEventListener('click', () => {
    set(!get());
    item.setAttribute('aria-checked', String(get()));
    window.dispatchEvent(new CustomEvent('radgammon:settings'));
  });
  return item;
}

/**
 * Turn notifications (the installed app only; nothing elsewhere): a switch, or a note when they've
 * been turned off for the app in the phone's settings.
 */
function notifyToggle() {
  const state = notifyState();
  const about = 'In games without a timer, when the app isn’t open';
  if (state === null) return null;
  if (state === 'blocked')
    return h(
      'div',
      { class: 'setting' },
      h(
        'span',
        {},
        h('b', {}, 'Turn notifications'),
        h('small', {}, 'Turned off for Radgammon in your phone’s settings: turn them on there'),
      ),
    );
  let on = state === 'on';
  const item = toggle(
    'Turn notifications',
    about,
    () => on,
    async (v) => {
      on = v; // the switch moves straight away; the phone's permission prompt follows
      if (v) on = (await enableNotify()) === 'on';
      else await disableNotify();
      item.setAttribute('aria-checked', String(on)); // e.g. back off if permission was refused
    },
  );
  return item;
}

/** When something happened, in words. */
function ago(t) {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString();
}

/** Open the Settings sheet. */
export function openSettings() {
  const play = h(
    'div',
    { class: 'settings-list' },
    toggle(
      'Auto-confirm moves',
      'End your turn as soon as all the dice are played',
      () => pref('autoConfirm', false),
      (v) => setPref('autoConfirm', v),
    ),
    toggle(
      'Single-tap moves',
      'Tap a checker to move it by the chosen die',
      () => pref('singleTap', false),
      (v) => setPref('singleTap', v),
    ),
    toggle('Sound', null, soundOn, setSound),
    notifyToggle(),
  );
  const looks = themePicker();

  const syncBox = h('div', { class: 'sync' });
  const status = h('p', { class: 'note sync-status', role: 'status' });
  const say = (text, cls = '') => {
    status.textContent = text;
    status.className = `note sync-status ${cls}`;
  };
  /** Run a sync action, showing progress and any error. */
  const run = async (label, fn) => {
    say(label);
    try {
      await fn();
      say('');
    } catch (e) {
      say(e.message, 'bad');
    }
  };

  /** The sync section for whether this device is syncing. */
  function draw() {
    const s = syncState();
    if (s) {
      syncBox.replaceChildren(
        h(
          'p',
          { class: 'note' },
          'Your name, games and settings are synced across your devices. Enter this code on another device to add it.',
        ),
        h('p', { class: 'sync-code' }, prettySyncCode(s.code)),
        h('p', { class: 'note' }, s.at ? `Last synced ${ago(s.at)}.` : 'Not synced yet.'),
        h(
          'div',
          { class: 'obtns' },
          h(
            'button',
            { type: 'button', class: 'primary', onclick: () => run('Syncing…', () => syncNow(true)) },
            'Sync now',
          ),
          h(
            'button',
            {
              type: 'button',
              onclick: async () => {
                const yes = await ask(
                  'Stop syncing here?',
                  'This device stops syncing. Your other devices keep syncing.',
                  { ok: 'Stop syncing' },
                );
                if (yes) stopSync();
              },
            },
            'Stop syncing here',
          ),
        ),
        status,
      );
      return;
    }
    const input = h('input', {
      placeholder: 'K7Q4 MX2P',
      maxlength: 12,
      autocapitalize: 'characters',
      autocomplete: 'off',
      'aria-label': 'Sync code',
    });
    const enter = h(
      'form',
      {
        class: 'sync-enter',
        hidden: true,
        onsubmit: (e) => {
          e.preventDefault();
          const code = parseSyncCode(input.value);
          if (!code) return say('A sync code is 8 letters and digits.', 'bad');
          run('Syncing…', () => joinSync(code));
        },
      },
      input,
      h('button', { class: 'primary' }, 'Sync'),
    );
    syncBox.replaceChildren(
      h(
        'p',
        { class: 'note' },
        'Your name, games and settings are saved in this browser. Sync them to have them on all your devices, with a code instead of an account.',
      ),
      h(
        'div',
        { class: 'obtns' },
        h(
          'button',
          { type: 'button', class: 'primary', onclick: () => run('Starting…', startSync) },
          'Start syncing',
        ),
        h(
          'button',
          {
            type: 'button',
            onclick: () => {
              enter.hidden = false;
              input.focus();
            },
          },
          'I have a sync code',
        ),
      ),
      enter,
      status,
    );
  }

  const stop = onSyncChange(draw);
  draw();
  syncNow(); // freshen up while it's open
  sheet(
    'Settings',
    h(
      'div',
      { class: 'settings' },
      h('h3', {}, 'Play'),
      play,
      h('h3', {}, 'Colours'),
      looks,
      h('h3', {}, 'Sync across devices'),
      syncBox,
    ),
    { onClose: stop },
  );
}
