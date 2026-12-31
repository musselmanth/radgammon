// The chat and game log panel, built into the table (under the board in portrait, between the
// players in landscape), with two tabs. The game log keeps the whole game history (the server
// stores it and sends it on connecting) and runs whichever tab is showing: the newest line at
// the top in bold, sliding in as it happens, older lines fading out further down. Both lists
// scroll with a slim custom bar (scrollbox.js). Reactions pop next to the player's name instead.
// On a touch screen in landscape the keyboard covers the chat box, so while typing the box floats
// in a bar just above the keyboard, placed with the VisualViewport API; a placeholder keeps the
// panel's spot in the layout.
import { h } from './dom.js';
import { scrollbox } from './scrollbox.js';
import { CHAT_MAX } from '../shared/protocol.js';

const LOG_KEEP = 400; // game log lines kept

/**
 * Create the panel. `onSend(text)` sends a chat message; `nameOf(seat)` gives player names;
 * `mySeat()` the viewer's seat; `chat: false` leaves out the chat tab. Returns { el, addChat,
 * setChat, addLog, clearLog }.
 */
export function createDrawer({ onSend, nameOf, mySeat, chat = true }) {
  let unread = 0;
  let tab = 'chat';
  const logList = h('ul', { class: 'loglist', 'aria-live': 'polite', 'aria-label': 'Game log' });
  const chatList = h('ul', { class: 'chatlist', 'aria-live': 'polite', 'aria-label': 'Chat' });
  // enterkeyhint: the keyboard's Enter key says Send (it sends, and the keyboard stays up).
  const input = h('input', {
    maxlength: CHAT_MAX,
    placeholder: 'Say something',
    'aria-label': 'Message',
    enterkeyhint: 'send',
  });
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
    // Tapping Send mustn't take the focus from the box (that would close the keyboard and drop the
    // floating bar before the tap lands).
    h(
      'button',
      {
        class: 'primary',
        onpointerdown: (e) => typing && e.preventDefault(),
        onmousedown: (e) => typing && e.preventDefault(),
      },
      'Send',
    ),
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

  // Both lists scroll with the slim custom bar (scrollbox.js); each sits in its own wrapper.
  scrollbox(chatList);
  scrollbox(logList);

  /** Switch tab (the log and chat keep everything either way). */
  function show(t) {
    tab = t;
    for (const [k, b] of Object.entries(tabs)) b.setAttribute('aria-selected', String(k === t));
    chatList.parentElement.hidden = form.hidden = t !== 'chat';
    logList.parentElement.hidden = t !== 'log';
    if (t === 'chat') {
      unread = 0;
      badge.hidden = true;
      chatDown();
    } else logList.scrollTop = 0;
  }

  // ---- Typing on a touch screen in landscape: the box floats just above the keyboard ----
  // Only the box and Send: a landscape keyboard leaves room for little else. Written against what
  // iPhones and Android phones do differently:
  // - iPhones don't shrink the page for the keyboard (only the visual viewport), and pan the page
  //   to show a focused box: the bar is placed from visualViewport, and the page's scroll is put
  //   back afterwards.
  // - Android can hide the keyboard with the box still focused: when the visible height grows back,
  //   typing ends.
  // - Tapping Send mustn't take the focus from the box (the keyboard would close first): its
  //   pointerdown and mousedown (iPhones focus on the compatibility mousedown) are cancelled.
  // - Turning the phone to portrait while typing puts the box back.
  const TOUCH_LANDSCAPE = '(orientation: landscape) and (pointer: coarse)';
  const landscape = matchMedia(TOUCH_LANDSCAPE);
  let typing = false;
  const spot = h('div', { class: 'chatspot', 'aria-hidden': 'true' }); // keeps its place meanwhile
  const vv = window.visualViewport;
  let keyboardSeen = false; // the keyboard has come up since the box was tapped
  let fullHeight = 0; // the visible height before the keyboard came up
  let scrolledAt = [0, 0]; // the page's scroll when typing started (iPhones pan it)
  let late = null; // a second placing once the keyboard has finished sliding up

  /**
   * Put the floating box at the bottom of what's visible: just above the keyboard. When the
   * keyboard goes away with the box still focused (Android's hide-keyboard button), finish typing.
   */
  function place() {
    if (!typing) return;
    if (vv.height < fullHeight * 0.8) keyboardSeen = true;
    else if (keyboardSeen) return input.blur(); // keyboard hidden: back to the table (stopTyping)
    el.style.top = `${Math.max(0, vv.offsetTop + vv.height - el.offsetHeight - 4)}px`;
  }
  function startTyping() {
    if (typing || !vv || !landscape.matches || el.hidden) return;
    typing = true;
    keyboardSeen = false;
    fullHeight = Math.max(window.innerHeight, vv.height); // (the keyboard isn't up yet on focus)
    scrolledAt = [window.scrollX, window.scrollY];
    const r = el.getBoundingClientRect();
    spot.style.gridArea = getComputedStyle(el).gridArea;
    spot.style.height = `${r.height}px`;
    el.before(spot);
    el.classList.add('typing');
    vv.addEventListener('resize', place);
    vv.addEventListener('scroll', place);
    place();
    late = setTimeout(place, 450);
  }
  function stopTyping() {
    if (!typing) return;
    typing = false;
    clearTimeout(late);
    vv.removeEventListener('resize', place);
    vv.removeEventListener('scroll', place);
    el.classList.remove('typing');
    el.style.top = '';
    spot.remove();
    window.scrollTo(...scrolledAt); // undo an iPhone's pan to the box
    chatDown();
  }
  input.addEventListener('focus', startTyping);
  input.addEventListener('blur', stopTyping);
  landscape.addEventListener('change', () => !landscape.matches && stopTyping());

  /** One chat line. */
  const line = (m) =>
    h(
      'li',
      { class: m.seat === mySeat() ? 'mine' : 'theirs' },
      h('b', {}, nameOf(m.seat)),
      h('span', {}, m.text),
    );
  const chatDown = () => (chatList.scrollTop = chatList.scrollHeight);
  // The newest message stays in view when the room changes (e.g. the phone is turned).
  new ResizeObserver(chatDown).observe(chatList);

  /** With chat or without (a game against the computer or a stranger): then it's just the game log. */
  function allowChat(on) {
    tabs.chat.hidden = !on;
    if (!on) show('log');
  }
  show(chat ? 'chat' : 'log');
  allowChat(chat);
  return {
    el,
    allowChat,
    /** Add a new chat message (counted as unread while the log tab is showing). */
    addChat(m) {
      chatList.append(line(m));
      if (tab !== 'chat' && m.seat !== mySeat()) {
        unread++;
        badge.textContent = unread > 9 ? '9+' : String(unread);
        badge.hidden = false;
      }
      chatDown();
    },
    /** Replace the chat history (on connect). */
    setChat(messages) {
      chatList.replaceChildren(...messages.map(line));
      chatDown();
    },
    /** Add a game log line at the top; `slide` animates it in (not for history being replayed). */
    addLog(text, slide = true) {
      logList.prepend(h('li', { class: slide ? 'new' : '' }, text));
      while (logList.children.length > LOG_KEEP) logList.lastElementChild.remove();
      logList.scrollTop = 0;
    },
    /** Empty the game log (before replaying the history on connect). */
    clearLog() {
      logList.replaceChildren();
    },
  };
}
