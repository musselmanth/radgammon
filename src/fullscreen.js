// The full screen button, in the top right of the home page and the game: switches between full
// screen and back, its icon showing which. Like the Parcels project, it's hidden where it doesn't
// make sense: where the browser can't put a page in full screen (iPhone Safari), and in the
// installed app on a phone or tablet, which already fills the screen. (An installed app on a
// computer opens in a window, so it keeps the button.)
import { h, icon } from './dom.js';

const d = document;
const can = () => !!(d.fullscreenEnabled || d.webkitFullscreenEnabled);
const current = () => d.fullscreenElement || d.webkitFullscreenElement;
// Installed as an app (not display-mode: fullscreen, which also matches a browser tab in full
// screen, and would hide the button needed to leave it).
const appMode = matchMedia(
  '(display-mode: standalone), (display-mode: minimal-ui), (display-mode: window-controls-overlay)',
);
const ua = navigator.userAgent;
const mobile =
  navigator.userAgentData?.mobile ||
  /Android|iPhone|iPad|iPod|Mobile/i.test(ua) ||
  (navigator.maxTouchPoints > 1 && /Macintosh/.test(ua)); // an iPad that says it's a Mac

/** A full screen toggle button (hidden where it doesn't apply). */
export function fullscreenButton() {
  const b = h('button', { class: 'iconbtn fullscreen-btn', type: 'button' });
  const paint = () => {
    const on = !!current();
    b.hidden = !can() || (!on && mobile && (appMode.matches || navigator.standalone === true));
    b.replaceChildren(icon(on ? 'fullscreenExit' : 'fullscreen'));
    b.setAttribute('aria-label', on ? 'Exit full screen' : 'Full screen');
    b.title = on ? 'Exit full screen' : 'Full screen';
  };
  b.addEventListener('click', async () => {
    try {
      if (current()) await (d.exitFullscreen || d.webkitExitFullscreen).call(d);
      else
        await (d.documentElement.requestFullscreen || d.documentElement.webkitRequestFullscreen).call(
          d.documentElement,
          { navigationUI: 'hide' },
        );
    } catch {
      // refused (e.g. not from a tap): nothing to do
    }
  });
  d.addEventListener('fullscreenchange', paint);
  d.addEventListener('webkitfullscreenchange', paint);
  appMode.addEventListener?.('change', paint);
  paint();
  return b;
}
