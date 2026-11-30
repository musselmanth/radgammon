// The chat and game log panel, built into the table (under the board in portrait, between the
// players in landscape). The game log runs on top, always visible: the newest line at the top in
// bold, sliding in as it happens, older lines fading out further down (scrollable, no scrollbar).
// The chat is below it. Reactions are separate: they pop next to the player's name (session.js).
import { h } from './dom.js';
import { CHAT_MAX } from '../shared/protocol.js';

const LOG_KEEP = 200; // game log lines kept

/**
 * Create the panel. `onSend(text)` sends a chat message; `nameOf(seat)` gives player names;
 * `mySeat()` the viewer's seat. Returns { el, addChat, setChat, addLog }.
 */
export function createDrawer({ onSend, nameOf, mySeat }) {
  const logList = h('ul', { class: 'loglist', 'aria-live': 'polite', 'aria-label': 'Game log' });
  const chatList = h('ul', { class: 'chatlist', 'aria-live': 'polite', 'aria-label': 'Chat' });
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
  const el = h('section', { class: 'chatpanel', 'aria-label': 'Game log and chat' }, logList, chatList, form);

  /** One chat line. */
  const line = (m) =>
    h(
      'li',
      { class: m.seat === mySeat() ? 'mine' : 'theirs' },
      h('b', {}, nameOf(m.seat)),
      h('span', {}, m.text),
    );
  const chatDown = () => (chatList.scrollTop = chatList.scrollHeight);

  return {
    el,
    /** Add a new chat message (newest at the bottom, as chats go). */
    addChat(m) {
      chatList.append(line(m));
      chatDown();
    },
    /** Replace the chat history (on connect). */
    setChat(messages) {
      chatList.replaceChildren(...messages.map(line));
      chatDown();
    },
    /** Add a game log line: at the top, sliding in. */
    addLog(text) {
      logList.prepend(h('li', { class: 'new' }, text));
      while (logList.children.length > LOG_KEEP) logList.lastElementChild.remove();
      logList.scrollTop = 0;
    },
  };
}
