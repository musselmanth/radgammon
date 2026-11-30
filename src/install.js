// Getting the app: the home page's install card, the small install button that brings it back,
// and the install sheet (from the game menu). What it says depends on the device (pwa.js
// installWay): an Install button where the browser can install, or the steps for iPhone/iPad,
// Mac Safari, Android browsers and others. Nothing shows once it's installed.
import { h, icon, sheet } from './dom.js';
import { installWay, promptInstall, onInstallChange } from './pwa.js';
import { pref, setPref } from './store.js';

/** What to do on this device, as page content (with the Install button where there is one). */
function steps(way, done) {
  const b = (text) => h('b', {}, text);
  switch (way) {
    case 'prompt':
      return [
        h('p', {}, 'Install Radgammon to play full screen from your home screen, dock or Start menu.'),
        h(
          'button',
          { class: 'primary install-go', onclick: () => promptInstall().then((ok) => ok && done?.()) },
          icon('install'),
          ' Install',
        ),
      ];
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
      return [
        h(
          'p',
          {},
          'Open your browser menu (⋮) and choose ',
          b('Install app'),
          ' or ',
          b('Add to Home screen'),
          '.',
        ),
      ];
    case 'chromium':
      return [
        h(
          'p',
          {},
          'Click the install icon at the right of the address bar, or open the browser menu and choose ',
          b('Install Radgammon'),
          '.',
        ),
      ];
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
    h('div', {}, h('b', {}, 'Get the app'), h('small', {}, 'Full screen, on your home screen, no app store')),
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
