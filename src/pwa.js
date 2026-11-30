// The app side of the site: the service worker (installable, quick to open), the install prompt
// (the browser's own on Android, Windows and desktop Chrome/Edge; instructions on iPhone/iPad and
// elsewhere), full screen, and keeping the screen awake during a game.

/** Register the service worker (production builds only: in development it would cache stale code). */
export function registerServiceWorker() {
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}

// ---- Installing ----

let deferred = null; // the browser's install prompt, saved until the player taps Install
const listeners = new Set();
const changed = () => listeners.forEach((fn) => fn());
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault(); // show our own button instead of the browser's banner
  deferred = e;
  changed();
});
window.addEventListener('appinstalled', () => {
  deferred = null;
  changed();
});

/** Call fn when installing becomes possible or happens. Returns a function to stop. */
export function onInstallChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Whether we're running as the installed app. */
export const isInstalled = () =>
  matchMedia('(display-mode: standalone)').matches ||
  matchMedia('(display-mode: fullscreen)').matches ||
  navigator.standalone === true;

/**
 * How this device installs the app: 'prompt' (the browser can, on our button: Android, Windows,
 * desktop Chrome/Edge), 'ios' (Share > Add to Home Screen), 'mac-safari' (File > Add to Dock),
 * 'android' (the browser's menu), 'chromium' (desktop Chrome/Edge without the prompt right now:
 * the address bar's install icon), 'other' (use Chrome, Edge or Safari), or null once installed.
 */
export function installWay() {
  if (isInstalled()) return null;
  if (deferred) return 'prompt';
  const ua = navigator.userAgent;
  const ios = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  if (ios) return 'ios';
  if (/Android/.test(ua)) return 'android';
  if (/Macintosh/.test(ua) && /Safari/.test(ua) && !/Chrome|Chromium|Edg|Firefox/.test(ua))
    return 'mac-safari';
  if (/Chrome|Edg/.test(ua)) return 'chromium';
  return 'other';
}

/** Show the browser's install prompt. Resolves true if the player installed. */
export async function promptInstall() {
  if (!deferred) return false;
  const e = deferred;
  deferred = null;
  e.prompt();
  const choice = await e.userChoice.catch(() => null);
  changed();
  return choice?.outcome === 'accepted';
}

// ---- Full screen ----

/** Whether a full screen button makes sense: supported, and not already the installed app. */
export const canFullscreen = () => !!document.fullscreenEnabled && !isInstalled();
export const isFullscreen = () => !!document.fullscreenElement;

/** Enter or leave full screen. */
export function toggleFullscreen() {
  if (document.fullscreenElement) return document.exitFullscreen().catch(() => {});
  return document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
}

// ---- Keeping the screen awake during a game ----

let lock = null;
let wanted = false;

/** Keep the screen on (during a game) or let it sleep again. */
export function keepAwake(on) {
  wanted = on;
  if (!on) {
    lock?.release().catch(() => {});
    lock = null;
    return;
  }
  if (lock || !navigator.wakeLock || document.visibilityState !== 'visible') return;
  navigator.wakeLock
    .request('screen')
    .then((l) => {
      lock = l;
      l.addEventListener('release', () => (lock = null));
    })
    .catch(() => {});
}
// The lock is dropped when the page is hidden; take it again when it's back.
document.addEventListener('visibilitychange', () => wanted && keepAwake(true));
