// The slide-in drawer with two tabs: chat and the game log. Hidden by default; the chat button
// shows a badge with messages that arrived while it was closed. (Reactions are separate: they pop
// next to the player's name, see session.js.)
import { h, icon } from './dom.js';
import { CHAT_MAX } from '../shared/protocol.js';

/**
 * Create the drawer. `onSend(text)` sends a chat message; `nameOf(seat)` gives player names.
 * Returns { el, button, open, close, addChat, setChat, addLog }.
 */
export function createDrawer({ onSend, nameOf, mySeat }) {
  let unread = 0;
  let tab = 'chat';
  const badge = h('span', { class: 'badge-count', hidden: true });
  const button = h(
    'button',
    { class: 'iconbtn', 'aria-label': 'Chat and game log', onclick: () => toggle() },
    icon('chat'),
    badge,
  );
  const chatList = h('ul', { class: 'chatlist', 'aria-live': 'polite' });
  const logList = h('ul', { class: 'loglist' });
  const input = h('input', { maxlength: CHAT_MAX, placeholder: 'Say something', 'aria-label': 'Message' });
  const form = h(
    'form',
    {
      class: 'chatform',
      onsubmit: (e) => {
        e.preventDefault();
        if (input.value.trim()) onSend(input.value);
        input.value = '';
      },
    },
    input,
    h('button', { class: 'primary' }, 'Send'),
  );
  const tabs = {
    chat: h('button', { role: 'tab', onclick: () => show('chat') }, 'Chat'),
    log: h('button', { role: 'tab', onclick: () => show('log') }, 'Game log'),
  };
  const panel = h(
    'aside',
    { class: 'drawer', 'aria-label': 'Chat and game log' },
    h(
      'header',
      {},
      h('div', { class: 'tabs', role: 'tablist' }, tabs.chat, tabs.log),
      h('button', { class: 'iconbtn', 'aria-label': 'Close', onclick: () => close() }, icon('close')),
    ),
    chatList,
    logList,
    form,
  );
  const el = h('div', { class: 'drawer-root', onclick: (e) => e.target === el && close() }, panel);

  /** Switch tab. */
  function show(t) {
    tab = t;
    for (const [k, b] of Object.entries(tabs)) b.setAttribute('aria-selected', String(k === t));
    chatList.hidden = form.hidden = t !== 'chat';
    logList.hidden = t !== 'log';
    scrollDown();
  }
  const scrollDown = () => {
    for (const l of [chatList, logList]) l.scrollTop = l.scrollHeight;
  };
  const isOpen = () => el.classList.contains('open');
  function open() {
    el.classList.add('open');
    unread = 0;
    badge.hidden = true;
    scrollDown();
    if (tab === 'chat' && window.matchMedia('(pointer: fine)').matches) input.focus();
  }
  function close() {
    el.classList.remove('open');
    input.blur();
  }
  const toggle = () => (isOpen() ? close() : open());

  /** One chat line. */
  const line = (m) =>
    h(
      'li',
      { class: m.seat === mySeat() ? 'mine' : 'theirs' },
      h('b', {}, nameOf(m.seat)),
      h('span', {}, m.text),
    );

  show('chat');
  return {
    el,
    button,
    open,
    close,
    /** Add a new chat message; counts as unread when it's from the other player and we're closed. */
    addChat(m) {
      chatList.append(line(m));
      if (!isOpen() && m.seat !== mySeat()) {
        unread++;
        badge.textContent = unread > 9 ? '9+' : String(unread);
        badge.hidden = false;
      }
      scrollDown();
    },
    /** Replace the chat history (on connect). */
    setChat(messages) {
      chatList.replaceChildren(...messages.map(line));
      scrollDown();
    },
    /** Add a line to the game log. */
    addLog(text) {
      logList.append(h('li', {}, text));
      if (logList.children.length > 300) logList.firstElementChild.remove();
      scrollDown();
    },
  };
}
