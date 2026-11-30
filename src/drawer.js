// The chat and game log panel, built into the table (under the board in portrait, between the
// players in landscape): two tabs, chat and the game log. Reactions are separate: they pop next
// to the player's name (see session.js).
import { h } from './dom.js';
import { CHAT_MAX } from '../shared/protocol.js';

/**
 * Create the panel. `onSend(text)` sends a chat message; `nameOf(seat)` gives player names;
 * `mySeat()` the viewer's seat. Returns { el, addChat, setChat, addLog }.
 */
export function createDrawer({ onSend, nameOf, mySeat }) {
  let unread = 0;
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
  const badge = h('span', { class: 'badge-count', hidden: true });
  const tabs = {
    chat: h('button', { role: 'tab', onclick: () => show('chat') }, 'Chat', badge),
    log: h('button', { role: 'tab', onclick: () => show('log') }, 'Game log'),
  };
  const el = h(
    'section',
    { class: 'chatpanel', 'aria-label': 'Chat and game log' },
    h('div', { class: 'tabs', role: 'tablist' }, tabs.chat, tabs.log),
    chatList,
    logList,
    form,
  );
  let tab = 'chat';

  /** Switch tab. */
  function show(t) {
    tab = t;
    for (const [k, b] of Object.entries(tabs)) b.setAttribute('aria-selected', String(k === t));
    chatList.hidden = form.hidden = t !== 'chat';
    logList.hidden = t !== 'log';
    if (t === 'chat') {
      unread = 0;
      badge.hidden = true;
    }
    scrollDown();
  }
  const scrollDown = () => {
    for (const l of [chatList, logList]) l.scrollTop = l.scrollHeight;
  };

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
    /** Add a new chat message (counted as unread while the log tab is showing). */
    addChat(m) {
      chatList.append(line(m));
      if (tab !== 'chat' && m.seat !== mySeat()) {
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
