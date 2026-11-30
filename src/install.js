// Installing as an app: the home page's install section (at the bottom), the small install button
// that brings it back, and the install sheet (from the game menu). What it says depends on the
// device (pwa.js installWay): an Install now link that opens the browser's install dialog on
// Android, Windows and desktop Chrome/Edge, or the steps for iPhone/iPad, Mac Safari and others.
// Nothing shows once it's installed.
import { h, icon, sheet } from './dom.js';
import { installWay, promptInstall, onInstallChange } from './pwa.js';
import { pref, setPref } from './store.js';

/** A link that opens the browser's install dialog (or, if it isn't offering one right now, `fallback`). */
function installLink(done, fallback) {
  const a = h('a', { href: '#', class: 'install-link', role: 'button' }, icon('install'), 'Install now');
  a.addEventListener('click', (e) => {
    e.preventDefault();
    if (installWay() === 'prompt') promptInstall().then((ok) => ok && done?.());
    else if (fallback) fallback.hidden = false;
  });
  return a;
}

/** What to do on this device, as page content. */
function steps(way, done) {
  const b = (text) => h('b', {}, text);
  switch (way) {
    case 'prompt':
      return [h('p', {}, 'Play full screen from your home screen, dock or Start menu. ', installLink(done))];
    case 'ios':
      return [
        h('p', {}, 'On iPhone or iPad:'),
        h(
          'ol',
          { class: 'install-steps' },
          h('li', {}, 'Tap the ', b('Share'), ' button (the square with an arrow).'),
          h('li', {}, 'Choose ', b('Add to Home Screen'), '.'),
          h('li', {}, 'Open Radgammon from your home screen: it plays full screen.'),
        ),
      ];
    case 'mac-safari':
      return [h('p', {}, 'In Safari: ', b('File'), ' → ', b('Add to Dock'), '.')];
    case 'android':
    case 'chromium': {
      // The link opens the browser's dialog as soon as it offers one; until then, these steps.
      const how = h(
        'p',
        { class: 'note', hidden: true },
        way === 'android'
          ? ['Open the browser menu (⋮) and choose ', b('Install app'), ' or ', b('Add to Home screen'), '.']
          : [
              'Click the install icon at the right of the address bar, or open the browser menu and choose ',
              b('Install Radgammon'),
              '.',
            ],
      );
      return [
        h('p', {}, 'Play full screen from your home screen, dock or Start menu. ', installLink(done, how)),
        how,
      ];
    }
    default:
      return [h('p', {}, 'Open radgammon.com in Chrome, Edge or Safari to install it as an app.')];
  }
}

/** The app icon with a title, for the card and sheet. */
const head = () =>
  h(
    'div',
    { class: 'install-head' },
    h('img', { src: '/icon-192.png', alt: '', width: 48, height: 48 }),
    h(
      'div',
      {},
      h('b', {}, 'Install as an app'),
      h('small', {}, 'Full screen, on your home screen, no app store'),
    ),
  );

/** Open the install sheet (from the game menu or the home page's install button). */
export function installSheet() {
  const way = installWay();
  if (!way) return;
  const s = sheet(
    'Install Radgammon',
    h(
      'div',
      { class: 'install' },
      head(),
      steps(way, () => s.close()),
    ),
  );
}

/**
 * The home page's install card and the small install button that brings it back once dismissed.
 * Returns { card, button }: either may be hidden; both update when installing becomes possible.
 */
export function installCard() {
  const card = h('section', { class: 'card install' });
  const button = h(
    'button',
    {
      class: 'iconbtn install-btn',
      'aria-label': 'Install the app',
      title: 'Install the app',
      onclick: () => {
        setPref('installDismissed', false);
        draw();
      },
    },
    icon('install'),
  );
  /** Show the card, the button, or neither. */
  function draw() {
    const way = installWay();
    const dismissed = pref('installDismissed', false);
    card.hidden = !way || dismissed;
    button.hidden = !way || !dismissed;
    if (card.hidden) return;
    card.replaceChildren(
      head(),
      ...steps(way, draw),
      h(
        'button',
        {
          class: 'link not-now',
          onclick: () => {
            setPref('installDismissed', true);
            draw();
          },
        },
        'Not now',
      ),
    );
  }
  onInstallChange(draw);
  draw();
  return { card, button };
}
