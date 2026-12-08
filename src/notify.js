// Turn notifications in the installed app (iPhone from iOS 16.4, Android): with them on, the server
// sends a notification (Web Push, worker/webpush.js) when it becomes your turn in a game without a
// turn timer and the app isn't showing. Only offered in the app (not in a browser tab), once per
// device, the first time you're in a game without a timer; also an on/off switch in Settings.
// The device's subscription is sent to each game on connecting (net.js hello) and when turned on.
import { pref, setPref } from './store.js';
import { isInstalled } from './pwa.js';

let subscription = null; // this device's push subscription (as JSON), once known
const listeners = new Set();

/** Whether turn notifications can be offered here: the installed app, with Web Push. */
export const canNotify = () =>
  isInstalled() && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

/** 'on' | 'off' | 'blocked' (turned off for the app in the phone's settings) | null (not offered here). */
export function notifyState() {
  if (!canNotify()) return null;
  if (Notification.permission === 'denied') return 'blocked';
  return Notification.permission === 'granted' && pref('notify', false) ? 'on' : 'off';
}

/** This device's subscription (JSON) to send to games, or null. */
export const pushSubscription = () => (notifyState() === 'on' ? subscription : null);

/** Call fn(subscription) when notifications are turned on here (to tell the open game). */
export function onSubscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Whether to ask about notifications now (in the app, never asked or answered on this device). */
export const shouldAsk = () =>
  notifyState() === 'off' && Notification.permission === 'default' && !pref('notifyAsked', false);

/** Remember that we've asked (whatever the answer). */
export const asked = () => setPref('notifyAsked', true);

/**
 * Turn notifications on: ask the phone's permission (call from a tap), then subscribe with the
 * server's key. Resolves with the new state ('on', or 'blocked' / 'off' if refused).
 */
export async function enableNotify() {
  asked();
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return notifyState();
  try {
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const { key } = await (await fetch('/api/push/key')).json();
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    }
    subscription = sub.toJSON();
    setPref('notify', true);
    listeners.forEach((fn) => fn(subscription));
  } catch (e) {
    console.error(e);
    return 'off';
  }
  return notifyState();
}

/** Turn notifications off on this device. */
export async function disableNotify() {
  setPref('notify', false);
  subscription = null;
  try {
    const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    await sub?.unsubscribe();
  } catch {
    // nothing to undo
  }
}

// At startup: pick up this device's subscription, if notifications are on.
if (notifyState() === 'on') {
  navigator.serviceWorker.ready
    .then((reg) => reg.pushManager.getSubscription())
    .then((sub) => {
      subscription = sub?.toJSON() ?? null;
      if (subscription) listeners.forEach((fn) => fn(subscription));
    })
    .catch(() => {});
}
