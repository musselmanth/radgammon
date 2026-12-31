// The session screen at /s/CODE: picking a seat, then the table: a top bar (code, reactions,
// chat, scoreboard, menu), the two players' chips (score, pips, clock, reaction bubbles), a status
// line and the board. Portrait stacks these above the board; landscape puts them in a sidebar.
// Talks to the server through net.js; moves are applied locally first (see act()). A game against
// the computer (`local`) talks to local.js instead, in the browser, with the same messages.
import { connect } from './net.js';
import { connectLocal } from './local.js';
import { saveSession, forgetSession, savedName, saveName, savedAvatar, pref, setPref } from './store.js';
import { h, icon, popover, sheet, ask } from './dom.js';
import { createBoard } from './board.js';
import { createDrawer } from './drawer.js';
import { openScoreboard } from './scoreboard.js';
import { createMoments } from './moments.js';
import { beaver, beaverName, avatarSheet } from './beavers.js';
import * as fx from './fx.js';
import * as sound from './sound.js';
import { keepAwake, installWay } from './pwa.js';
import { fullscreenButton } from './fullscreen.js';
import { openSettings } from './settings.js';
import { installSheet } from './install.js';
import {
  cleanName,
  AVATARS,
  restoreGame,
  REACTIONS,
  TIMEOUTS_TO_FORFEIT,
  REPLAY_ROLL_MS,
  REPLAY_MOVE_MS,
  FORCED_MOVE_MS,
  TIE_PAUSE_MS,
  isReplayed,
} from '../shared/protocol.js';
import { dollars, scoreText, moneyFor } from '../shared/series.js';
import {
  apply,
  newGame,
  canDouble,
  canBeaver,
  worth,
  winSize,
  canConfirm,
  canUndo,
  legalNext,
} from '../shared/game.js';
import { formatForm, formatText, formatLabel } from './format.js';
import { pipCount } from '../shared/rules.js';
import { seekChip } from './lobby.js';
import { canNotify, shouldAsk, asked, enableNotify, onSubscribe } from './notify.js';

const KINDS = { single: 'Single game', gammon: 'Gammon', backgammon: 'Backgammon' };

/**
 * Open session `code` inside `app`, or with `local` the game against the computer. `go(path)`
 * navigates within the app. Returns { close }.
 */
export function sessionScreen(app, code, go, { local = false } = {}) {
  let state = null; // the last state from the server
  let game = null; // the game on screen: the server's, plus our moves it hasn't answered yet
  const pending = new Set(); // seq numbers of our actions the server hasn't answered
  let seq = 0;
  let tickTimer = null;
  let clockSkew = 0; // server time minus our time
  let turnMoves = [[], []]; // moves made this turn per player, for the game log
  let resignSheet = null;
  let lastTick = null; // the last timer second that ticked
  let replaying = false; // filling the game log from history (no slide-in)
  let tickDeadline = null; // the countdown it belongs to
  let timedOut = null; // while replaying a turn the timer played: whose it was
  let autoplay = false; // replaying moves the game made (timeout or forced): controls are off
  let inbox = Promise.resolve(); // server states, handled one after another (replays take time)
  let generation = 0; // bumped on (re)connecting, to stop a replay that's under way
  let previewing = false; // showing the table to someone not seated yet, behind the name prompt
  let joinSheet = null; // that name prompt

  const name = (p) => state?.seats[p]?.name ?? `Player ${p + 1}`;
  const you = (p) => (p === state?.you ? 'You' : name(p));

  // ---- Layout (built once; show() fills it in) ----
  const conn_ = h('span', { class: 'conn', role: 'status' });
  const codeBtn = h('button', { class: 'codebtn', onclick: () => invite(), hidden: local }, code);
  // Saved games (for the home page's list) are online sessions; local.js keeps the computer game.
  const save = (details) => !local && saveSession(code, details);
  const resignBtn = h(
    'button',
    { class: 'iconbtn resignbtn', 'aria-label': 'Resign', title: 'Resign', onclick: () => resign() },
    icon('flag'),
  );
  // Pause (only with a turn timer): asks the other player; pressed again, withdraws the request.
  const pauseBtn = h(
    'button',
    {
      class: 'iconbtn pausebtn',
      onclick: () => conn.send({ type: 'pause', what: state?.pause ? 'cancel' : 'ask' }),
    },
    icon('pause'),
  );
  const scoreBtn = h(
    'button',
    { class: 'iconbtn', 'aria-label': 'Scoreboard', onclick: () => state && openScoreboard(state) },
    icon('trophy'),
  );
  const menuBtn = h(
    'button',
    { class: 'iconbtn', 'aria-label': 'Menu', onclick: () => popover(menuBtn, menuItems) },
    icon('menu'),
  );
  const drawer = createDrawer({
    onSend: (text) => conn.send({ type: 'chat', text }),
    nameOf: name,
    mySeat: () => state?.you,
    chat: !local,
  });
  const chips = [chip(0), chip(1)];
  const status = h('p', { class: 'status' });
  const players = h('div', { class: 'players' });
  const wagerEl = h('div', { class: 'wager' }); // money games: what's being played for right now
  const board = createBoard({
    onMoves: (moves) => {
      for (const m of moves) act({ type: 'move', from: m.from, to: m.to, die: m.die }, true);
      if (
        pref('autoConfirm', false) &&
        game.phase === 'moving' &&
        canConfirm(game) &&
        !legalNext(game).length
      ) {
        act({ type: 'confirm' }, true);
      }
    },
    onRoll: () => {
      sound.shake();
      act({ type: 'roll' });
    },
    onDouble: () => act({ type: 'double' }),
    onUndo: () => act({ type: 'undo' }, true),
    onConfirm: () => act({ type: 'confirm' }, true),
  });
  const table = h(
    'div',
    { class: 'table' },
    h(
      'div',
      { class: 'side' },
      h(
        'header',
        { class: 'topbar' },
        h(
          'a',
          {
            class: 'iconbtn',
            href: '/',
            'aria-label': 'Home',
            onclick: (e) => (e.preventDefault(), go('/')),
          },
          icon('back'),
        ),
        codeBtn,
        local ? seekChip() : null, // still looking for an opponent meanwhile (lobby.js)
        conn_,
        h('span', { class: 'spacer' }),
        pauseBtn,
        resignBtn,
        scoreBtn,
        menuBtn,
        fullscreenButton(),
      ),
      players,
      status,
    ),
    h('div', { class: 'board-wrap' }, board.el),
    drawer.el, // chat and game log: under the board in portrait, between the players in landscape
  );
  // Hits, doubles, bear-offs, points, wins...: effects and sounds for the big moments.
  const moments = createMoments({ me: () => state?.you ?? 0, game: () => game, board: board.el, chips });
  const holder = h('div', { class: 'session-msg' }); // seat picking / not found, before the table
  // Until the server answers: say so (never a blank page), and offer a way out if it takes long.
  const waiting = h('div', { class: 'card' }, h('p', {}, `Connecting to ${code}…`));
  holder.append(waiting);
  const slow = setTimeout(() => {
    if (!waiting.isConnected) return;
    waiting.append(
      h('p', { class: 'note' }, 'This is taking a while. Check your connection, or try again.'),
      h(
        'div',
        { class: 'obtns' },
        h('button', { class: 'primary', onclick: () => location.reload() }, 'Try again'),
        h('button', { onclick: () => go('/') }, 'Home'),
      ),
    );
  }, 8000);
  app.replaceChildren(holder);
  document.body.classList.add('playing');
  // The chat box's text is under 16px, which makes iPhones zoom in on it when tapped: the game
  // screen is laid out to fit, so stop that zoom while it's open (restored on leaving).
  const viewport = document.querySelector('meta[name="viewport"]');
  const viewportWas = viewport?.content;
  viewport?.setAttribute('content', `${viewportWas}, maximum-scale=1`);
  keepAwake(true); // no screen sleep mid-game

  /** One player's chip: name, connection dot, score, pips, clock and a slot for reaction bubbles. */
  function chip(seat) {
    const parts = {
      dot: h('span', { class: 'dot' }),
      name: h('b', { class: 'name' }),
      score: h('span', { class: 'score' }),
      pips: h('span', { class: 'pips' }),
      clock: h('span', { class: 'clock' }),
      bubbles: h('span', { class: 'bubbles', 'aria-live': 'polite' }),
    };
    // Your own chip has the reactions button.
    parts.react = h(
      'button',
      { class: 'iconbtn react-btn', 'aria-label': 'Reactions', hidden: true },
      icon('smile'),
    );
    parts.react.addEventListener('click', () => popover(parts.react, reactionPicker));
    // Their beaver; tap yours to change it.
    parts.avatar = h('button', { class: 'avatar', disabled: true, onclick: () => changeAvatar() });
    parts.el = h(
      'div',
      { class: `chip p${seat}` },
      parts.avatar,
      h('div', { class: 'who' }, parts.dot, parts.name, parts.bubbles),
      h('div', { class: 'nums' }, parts.score, parts.pips, parts.clock),
      parts.react,
    );
    return parts;
  }

  /** Pick another beaver; the other player sees it straight away. */
  function changeAvatar() {
    avatarSheet((avatar) => conn.send({ type: 'avatar', avatar }));
  }

  /** Seat p's avatar; one of their own for players on an older version, who don't have one. */
  const avatarOf = (p) => state.seats[p]?.avatar ?? AVATARS[p * 5 + 2];

  // ---- Talking to the server ----

  /**
   * Send a game action. With `local`, apply it here straight away with the shared rules (moves,
   * undo, confirm) so the board responds instantly; the server's answer replaces it.
   */
  function act(action, optimistic = false) {
    if (autoplay) return; // moves the game made are being shown
    if (optimistic) {
      try {
        // Just this move: moves it forces next come from the server, shown one by one (replay).
        game = apply(game, state.you, action, undefined, { forced: false }).game;
      } catch {
        return; // not legal: the board only offers legal moves, so the game must have moved on
      }
    }
    const id = ++seq;
    if (conn.send({ type: 'action', action, seq: id })) pending.add(id);
    else pending.clear(); // not connected: show the server's game again
    show();
  }

  const conn = (local ? (handlers) => connectLocal(handlers) : (handlers) => connect(code, handlers))({
    onStatus: (s) => {
      conn_.textContent = s === 'open' ? '' : s === 'connecting' ? 'Connecting…' : 'Reconnecting…';
      if (s === 'closed' && pending.size) {
        pending.clear(); // those actions may be lost; the full state comes back on reconnect
        if (state) show();
      }
    },
    onMessage: (msg) => {
      if (msg.type === 'seats') pickSeat(msg.seats, msg.preview);
      else if (msg.type === 'welcome') {
        previewing = false;
        joinSheet?.done();
        generation++; // the full state replaces any replay under way
        timedOut = null;
        autoplay = false;
        save({ token: msg.token, seat: msg.seat });
        pending.clear();
        if (!table.isConnected) app.replaceChildren(table);
        show(msg.state);
        moments.reset(game);
        drawer.setChat(msg.chat);
        // No chat with strangers (the lobby paired you): the reactions only.
        drawer.allowChat(!local && !msg.state.matched);
        offerNotifications(msg.state);
        // The game log so far, from the server (it keeps the history across reloads).
        drawer.clearLog();
        turnMoves = [[], []];
        replaying = true;
        for (const e of msg.log ?? []) logEvent(e);
        replaying = false;
      } else if (msg.type === 'state') {
        const gen = generation;
        inbox = inbox.then(() => gen === generation && receive(msg, gen)).catch(console.error);
      } else if (msg.type === 'chat') {
        drawer.addChat(msg.message);
        if (msg.message.seat !== state?.you) sound.chatPop();
      } else if (msg.type === 'reaction') {
        bubble(msg.seat, msg.emoji);
        sound.reactPop();
      } else if (msg.type === 'ended-view') {
        endedView(msg.state);
      } else if (msg.type === 'ended') {
        // A session nobody else had joined was ended (by you on another device): it's gone, go home.
        forgetSession(code);
        const notice =
          msg.seat === state?.you
            ? { title: 'Session ended', text: 'You ended that session on another device.' }
            : {
                title: `${msg.by} left the session`,
                text: `${msg.by} ended the session, so the game is over.`,
              };
        go('/', { notice });
      } else if (msg.type === 'error') {
        if (msg.code === 'not-found') {
          if (!local) forgetSession(code);
          holder.replaceChildren(
            h(
              'div',
              { class: 'card' },
              h('p', {}, local ? "There's no game against the computer." : `There's no session ${code}.`),
              h('button', { class: 'primary', onclick: () => go('/') }, 'Back home'),
            ),
          );
          app.replaceChildren(holder);
        } else if (joinSheet) joinSheet.fail(msg.message);
        else if (!state) holder.append(h('p', { class: 'error', role: 'alert' }, msg.message));
        else {
          toast(msg.message);
          if (msg.ack !== undefined) {
            pending.clear(); // refused: drop our local moves and show the server's game
            show();
          }
        }
      }
    },
  });

  /**
   * An ended session, for someone without a seat in it (came by the link or the code): who played,
   * the final score, and the scoreboard. `st` is the session from seat 0's side, `you` null.
   */
  function endedView(st) {
    state = null;
    app.replaceChildren(holder);
    const [a, b] = st.seats.map((x, i) => x?.name ?? `Player ${i + 1}`);
    const sc = (p) => scoreText(st.series, p);
    const by = st.ended ? st.seats[st.ended.by]?.name : null;
    holder.replaceChildren(
      h(
        'div',
        { class: 'card' },
        h('h2', {}, 'This session has ended'),
        h('p', {}, `${a} ${sc(0)}–${sc(1)} ${b}`),
        by ? h('p', { class: 'note' }, `${by} ended it, so it can't be played any more.`) : null,
        h(
          'div',
          { class: 'obtns' },
          h('button', { class: 'primary', onclick: () => openScoreboard({ ...st, you: 0 }) }, 'Scoreboard'),
          h('button', { onclick: () => go('/') }, 'Back home'),
        ),
      ),
    );
  }

  /**
   * The "your name" prompt for someone invited to play `host`, in a sheet over the table: Join
   * takes the free seat `seat`. Closing it goes home.
   */
  function askName(seat, host, saved) {
    const input = h('input', { maxlength: 20, autocomplete: 'nickname', value: saved ?? '' });
    const error = h('p', { class: 'error', role: 'alert' });
    const submit = h('button', { type: 'submit', class: 'primary' }, 'Join');
    let done = false; // closed because we joined (or the seat went), not by the player
    const form = h(
      'form',
      {
        class: 'sheetform',
        onsubmit: (e) => {
          e.preventDefault();
          const n = cleanName(input.value);
          if (!n) return input.focus();
          saveName(n);
          error.textContent = '';
          submit.disabled = true; // until the server welcomes us (or refuses)
          conn.send({ type: 'join', seat, name: n, avatar: savedAvatar() });
        },
      },
      h('p', { class: 'note' }, `${host} invited you to a game of backgammon.`),
      h('label', {}, 'Your name ', input),
      error,
      submit,
    );
    const s = sheet(`Play ${host}`, form, {
      cls: 'small',
      onClose: () => {
        joinSheet = null;
        if (!done) go('/');
      },
    });
    joinSheet = {
      /** Close it: joined, or the seat isn't free any more. */
      done() {
        done = true;
        s.close();
      },
      /** The server refused the join: say why and let them try again. */
      fail(text) {
        error.textContent = text;
        submit.disabled = false;
      },
    };
    input.focus();
  }

  /**
   * Not seated yet: join the empty seat (straight away when we came from the home Join form, which
   * asked for the name), or pick which disconnected player you are.
   */
  function pickSeat(seats, preview) {
    state = null;
    const empty = seats.findIndex((s) => !s.name);
    const saved = cleanName(savedName());
    if (empty >= 0 && saved && history.state?.join)
      return conn.send({ type: 'join', seat: empty, name: saved, avatar: savedAvatar() });
    if (empty >= 0 && (preview || previewing)) {
      // The table as it'll be (the inviter's name, the board), with the name prompt over it.
      // (Later seat updates come without a preview: keep the one we have.)
      if (!table.isConnected) app.replaceChildren(table);
      previewing = true;
      if (preview) show(preview);
      if (!joinSheet) askName(empty, seats[1 - empty].name, saved);
      return;
    }
    if (previewing) {
      // Someone else took the free seat meanwhile: drop the prompt and the preview.
      previewing = false;
      joinSheet?.done();
    }
    app.replaceChildren(holder);
    if (empty >= 0) return askName(empty, seats[1 - empty].name, saved); // (an older server: no preview)
    const free = seats.map((s, i) => ({ ...s, i })).filter((s) => !s.connected);
    holder.replaceChildren(
      h(
        'div',
        { class: 'card' },
        h('h2', {}, free.length ? 'Which one are you?' : 'This game is full'),
        free.map((s) =>
          h(
            'button',
            {
              class: 'primary',
              onclick: () =>
                conn.send({
                  ...{ type: 'join', seat: s.i, name: savedName() || undefined },
                  avatar: savedAvatar(),
                }),
            },
            s.name,
          ),
        ),
        free.length
          ? h('p', { class: 'note' }, 'Both seats are taken. Pick yours to carry on from this browser.')
          : null,
      ),
    );
  }

  /** A new state from the server, with the events that led to it. */
  async function receive(msg, gen) {
    if (msg.ack !== undefined) pending.delete(msg.ack);
    if (isReplayed(msg.events)) await replay(msg, gen);
    if (gen !== generation) return;
    timedOut = null;
    autoplay = false;
    if (msg.events.some((e) => e.type === 'opening-tie')) holdRoll(TIE_PAUSE_MS);
    show(
      msg.state,
      msg.events.filter((e) => e.replayed !== gen),
    );
    for (const e of msg.events) {
      if (e.replayed === gen) continue;
      logEvent(e);
      eventSound(e, msg.events);
      moments.event(e, msg.events);
      notice(e);
    }
    // Your move left the rest forced, and the game has played it: with auto-confirm on, end the
    // turn. (A turn that was all forced ends by itself on the server.)
    const g = game;
    if (
      msg.events.some((e) => e.forced) &&
      pref('autoConfirm', false) &&
      !pending.size &&
      g?.phase === 'moving' &&
      g.turn === state.you &&
      canUndo(g) &&
      canConfirm(g)
    )
      act({ type: 'confirm' }, true);
  }

  /**
   * Moves the game made arrive in one state with what led to them: a turn the timer played
   * (shared/game.js timeout), or moves with no choice about them (forced, after a roll or a move).
   * Show them step by step like moves played by hand: the dice roll, then each move (forced ones a
   * bit quicker). The events are re-applied with the shared rules to the game we had, rolling the
   * dice the server rolled. Replayed events are marked so receive() doesn't log or sound them
   * again. Gives up quietly (the final state is shown anyway) if they don't fit our game.
   */
  async function replay(msg, gen) {
    const before = state;
    if (!before?.game) return;
    autoplay = true;
    const t = msg.events.find((e) => e.type === 'timeout');
    if (t) {
      timedOut = t.player ?? null; // old servers sent { players } for the opening roll
      pending.clear(); // anything we sent after the time ran out is refused
      if (t.player === before.you && t.count === TIMEOUTS_TO_FORFEIT - 1)
        toast(`Time ran out ${t.count} times in a row. Once more and you forfeit the game.`);
    }
    let g = restoreGame(before.game);
    const fixed = (values) => {
      let i = 0;
      return () => (values[i++] - 1) / 6 + 0.01;
    };
    // Show the game after event e (logged and sounded as it happens), then hold it for ms.
    const frame = async (e, ms) => {
      e.replayed = gen;
      state = { ...before, game: g, clock: { deadline: null, on: null } };
      show(state, [e]);
      logEvent(e);
      eventSound(e, msg.events);
      moments.event(e, msg.events);
      notice(e);
      await new Promise((r) => setTimeout(r, ms));
      return gen === generation;
    };
    if (t && !(await frame(t, 0))) return;
    for (const e of msg.events) {
      const step = (action, dice) =>
        (g = apply(g, e.player, action, dice && fixed(dice), { forced: false }).game);
      try {
        if (e.type === 'opening-roll') step({ type: 'roll' }, [e.die]);
        else if (e.type === 'roll') step({ type: 'roll' }, e.dice);
        else if (e.type === 'move') step({ type: 'move', ...e.move });
        else if (e.type === 'take') step({ type: 'take' });
        else if (e.type === 'beaver') step({ type: 'beaver' });
        else if (e.type === 'resign-rejected') step({ type: 'reject-resign' });
        else continue;
      } catch {
        return; // our game didn't match the server's: just show where it ended up
      }
      // A move the player made (in a message with forced ones) shows as quickly as a forced one.
      const moveMs = t && !e.forced ? REPLAY_MOVE_MS : FORCED_MOVE_MS;
      const ms = e.type === 'move' ? moveMs : e.type.endsWith('roll') ? REPLAY_ROLL_MS : 0;
      if (!(await frame(e, ms))) return;
    }
  }

  // ---- Drawing ----

  /** Show the session: `st` is a new state from the server (default: redraw the current one). */
  function show(st = state, events = []) {
    if (st !== state) {
      state = st;
      clockSkew = st.now - Date.now();
    }
    if (!pending.size) game = st.game && restoreGame(st.game);
    const me = st.you;
    const opp = 1 - me;
    const series = st.series;
    if (!previewing)
      save({
        opponent: st.seats[opp]?.name ?? null,
        score: st.seats[opp] ? `${scoreText(series, me)}–${scoreText(series, opp)}` : null,
        ...(st.ended ? { over: true } : {}), // listed under Ended sessions from now on
      });

    // Opponent first: matches the board (their side at the top) in the landscape sidebar. Only
    // when the order is wrong: re-inserting the chips restarts their animations (a reaction
    // bubble would pop in again on every update).
    if (players.children[0] !== chips[opp].el || players.children[1] !== chips[me].el)
      players.replaceChildren(chips[opp].el, chips[me].el, wagerEl);
    for (const p of [0, 1]) {
      const c = chips[p];
      const seat = st.seats[p];
      c.el.classList.toggle(
        'turn',
        !!game && game.phase !== 'over' && game.phase !== 'opening' && game.turn === p,
      );
      c.el.classList.toggle('me', p === me);
      c.dot.className = `dot${seat?.connected ? ' on' : ''}`;
      c.dot.title = seat?.connected ? 'Connected' : 'Not connected';
      c.name.textContent = seat ? seat.name : previewing && p === me ? '' : 'Waiting…'; // (you) follows
      const look = previewing && p === me ? savedAvatar() : seat ? avatarOf(p) : null;
      if (c.avatar.dataset.id !== String(look)) {
        c.avatar.dataset.id = String(look);
        c.avatar.replaceChildren(...(look ? [beaver(look)] : []));
      }
      const mine = p === me && !previewing;
      c.avatar.disabled = !mine;
      c.avatar.title = mine ? 'Change your beaver' : look ? beaverName(look) : '';
      c.avatar.setAttribute('aria-label', c.avatar.title);
      // A score going up pops (not on the first draw, or when a rematch starts it afresh: scores
      // only really go up as a game ends).
      const now = series.mode === 'money' ? series.balance[p] : series.points[p];
      const was = Number(c.score.dataset.value);
      c.score.textContent = scoreText(series, p);
      if (c.score.dataset.shown && now > was && game?.phase === 'over') moments.score(p);
      c.score.dataset.shown = '1';
      c.score.dataset.value = String(now);
      c.score.title =
        series.mode === 'money'
          ? 'Bankroll'
          : series.mode === 'match'
            ? formatLabel(state.options)
            : 'Points';
      c.pips.textContent = game ? `${pipCount(game.pos, p)} pips` : '';
    }
    drawWager();
    status.textContent = statusText();
    for (const p of [0, 1]) chips[p].react.hidden = p !== me || previewing;
    const gm = game;
    const paused = !!st.pause?.paused;
    const over = !!st.ended; // the session has ended: look, don't play
    resignBtn.hidden =
      !(gm && gm.phase !== 'over' && gm.phase !== 'doubled' && !gm.resign) || paused || over || previewing;
    // The pause button: ask for a pause, or (lit) withdraw the one you asked for.
    const askedByMe = st.pause?.asked === me;
    pauseBtn.hidden = over || !(gm && gm.phase !== 'over' && st.options.timer && (!st.pause || askedByMe));
    pauseBtn.classList.toggle('on', askedByMe);
    pauseBtn.title = askedByMe ? 'Withdraw the pause request' : 'Ask to pause';
    pauseBtn.setAttribute('aria-label', pauseBtn.title);

    const g = game ?? restoreGame(newGame());
    const rolled = events.filter((e) => e.type === 'roll' || e.type === 'opening-roll').map((e) => e.player);
    // No controls while paused, or while a timed-out turn is replayed.
    const live = !!game && !autoplay && !paused && !over && !previewing;
    board.render({
      game: g,
      me,
      canMove: live && g.phase === 'moving' && g.turn === me,
      canRoll:
        live &&
        Date.now() >= rollHeldUntil &&
        ((g.phase === 'opening' && g.opening[me] === null) ||
          (g.phase === 'start' && g.turn === me && !g.resign)),
      canDouble: live && canDouble(g, me),
      canUndo: live && canUndo(g), // forced moves aren't the player's to take back
      canConfirm: live && canConfirm(g) && !playedForThem(g), // a turn played for you ends by itself
      singleTap: pref('singleTap', false), // tap a checker to move it by the chosen die
      rolled,
      overlay: overlay(),
    });

    if (resignSheet && (!game || game.phase === 'over' || game.resign)) resignSheet.close();
    startClock();
  }

  /**
   * A turn the game played by itself, so it ends by itself: rolled with no move, or every move
   * forced. There's nothing to confirm (the button stays dark).
   */
  const playedForThem = (g) =>
    g?.phase === 'moving' &&
    canConfirm(g) &&
    (g.auto ?? []).length === g.played.length &&
    (g.auto ?? []).every(Boolean);

  /** Keep the Roll button away for `ms` (after a tie: see both dice and the message first). */
  let rollHeldUntil = 0;
  function holdRoll(ms) {
    rollHeldUntil = Date.now() + ms;
    setTimeout(() => state && show(), ms + 20);
  }

  /** A message over the board for what's easy to miss: no moves after a roll, a tied opening roll. */
  function notice(e) {
    const g = game;
    const el = board.el;
    const who = (p) => (p === state.you ? 'You' : name(p));
    if (e.type === 'opening-tie') {
      const v = g?.openingTie?.[0];
      // Once the dice have landed; the Roll button comes back as it fades (holdRoll).
      fx.banner(el, 'Tie!', v ? `You both rolled ${v}: roll again` : 'Roll again', { delay: 1000, life: 2 });
    } else if (
      e.type === 'roll' &&
      g?.phase === 'moving' &&
      g.turn === e.player &&
      !g.played.length &&
      !legalNext(g).length
    ) {
      // After the dice land.
      fx.banner(el, 'No moves', `${who(e.player)} can't play ${g.dice.join('-')}`, { delay: 1000 });
    } else if (e.type === 'skip' && e.player === state.you) {
      // Only for the one shut out: the other gets the "SHUT OUT!" celebration (moments.js) instead.
      fx.banner(el, 'No moves', 'You are shut out: turn skipped');
    }
  }

  /**
   * Money games: what this game is being played for with the cube where it is, by the players:
   * "$20", and what a gammon and backgammon would bring. It pops when the stakes go up.
   */
  function drawWager() {
    const { series, you: me } = state;
    const money = series.mode === 'money';
    wagerEl.hidden = !money;
    table.classList.toggle('money', money);
    if (!money) return;
    const g = game;
    const b = (n) => h('b', {}, dollars(n));
    const cube = g?.cube.value ?? 1;
    let line;
    let more = null;
    let now = 0; // to see it go up
    if (!g) line = [b(series.stake), ' a point'];
    else if (g.phase === 'over')
      line = [b(series.history.at(-1)?.amount ?? 0), ' won']; // (the balances have moved)
    else if (g.phase === 'doubled') {
      now = cube * 2;
      line = ['Doubled: ', b(moneyFor(series, g.turn, now)), ' if taken'];
    } else {
      now = cube;
      // Nobody can lose more than they have, so near the end the two sides can differ.
      const [win, lose] = [moneyFor(series, me, cube), moneyFor(series, 1 - me, cube)];
      line = win === lose ? ['Playing for ', b(win)] : ['Win ', b(win), ' or lose ', b(lose)];
      const best = (level) => moneyFor(series, me, worth(g, level));
      if (worth(g, 2) === worth(g, 1))
        more = 'gammons count once doubled'; // Jacoby
      else if (best(2) > win)
        more = `gammon ${dollars(best(2))}` + (best(3) > best(2) ? ` · backgammon ${dollars(best(3))}` : '');
    }
    wagerEl.replaceChildren(
      h('span', { class: 'mini', title: 'Doubling cube' }, String(g?.phase === 'doubled' ? cube * 2 : cube)),
      h('span', {}, line),
      more ? h('small', {}, more) : '',
    );
    const was = Number(wagerEl.dataset.now ?? 0); // (0: no game was on)
    if (was && now > was) fx.pop(wagerEl, 'up');
    wagerEl.dataset.now = String(now);
  }

  /** The line under the players saying what's happening. */
  function statusText() {
    const g = game;
    if (previewing) return `Join ${name(1 - state.you)}'s game`;
    if (!g) return 'Waiting for your opponent to join';
    const me = state.you;
    const series = state.series;
    const extra = [formatLabel(state.options), g.crawford ? 'Crawford game' : null].filter(Boolean);
    let s;
    const pz = state.pause;
    if (state.ended) s = 'Session ended';
    else if (timedOut !== null) s = `${timedOut === me ? 'Your' : `${name(timedOut)}'s`} time ran out`;
    else if (pz?.paused) s = 'Paused';
    else if (pz?.asked === me) s = `Asked ${name(1 - me)} to pause`;
    else if (g.phase === 'over') s = 'Game over';
    else if (g.resign) s = `${you(g.resign.from)} offered to resign`;
    else if (g.phase === 'opening')
      s =
        g.opening[me] !== null
          ? `Waiting for ${name(1 - me)} to roll`
          : g.openingTie
            ? 'Tie! Roll again'
            : 'Roll to see who goes first';
    else if (g.phase === 'doubled') s = `${you(g.turn)} doubled to ${g.cube.value * 2}`;
    else if (g.phase === 'start') s = g.turn === me ? 'Your roll' : `${name(g.turn)} to roll`;
    else if (!g.played.length && !legalNext(g).length) s = `${you(g.turn)} can't move`;
    else if (playedForThem(g))
      s = g.turn === me ? 'Your moves were forced' : `${name(g.turn)}'s moves were forced`;
    else s = g.turn === me ? 'Your move' : `${name(g.turn)} is moving`;
    return [s, ...extra].join(' · ');
  }

  /** The prompt over the middle of the board, if any: invite, double, resignation, game over. */
  function overlay() {
    if (previewing) return null; // the name prompt is up
    const g = game;
    const me = state.you;
    const card = (cls, ...children) => h('div', { class: `ocard ${cls}` }, children);
    const buttons = (...b) => h('div', { class: 'obtns' }, b);
    const btn = (label, on, cls = '') => h('button', { class: cls, onclick: on }, label);

    if (!g) {
      return card(
        'invite',
        h('h2', {}, 'Invite your opponent'),
        h('p', {}, 'Send them this code or link:'),
        h('p', { class: 'bigcode' }, code),
        buttons(
          btn('Copy link', () => copyLink(), 'primary'),
          navigator.share ? btn('Share…', () => shareLink()) : null,
        ),
      );
    }
    if (state.ended) return endedCard();
    if (g.phase === 'over') return resultCard(g);
    const pz = state.pause;
    if (pz?.paused) {
      const them = name(1 - me);
      if (pz.ready[me])
        return card(
          'wait',
          h('h2', {}, 'Paused'),
          h('p', { class: 'note' }, `Waiting for ${them} to resume…`),
        );
      return card(
        'ask',
        h('h2', {}, 'Paused'),
        h(
          'p',
          { class: 'note' },
          pz.ready[1 - me]
            ? `${them} is ready to carry on.`
            : 'The clock resumes once you both press Resume.',
        ),
        buttons(btn('Resume', () => conn.send({ type: 'pause', what: 'resume' }), 'primary')),
      );
    }
    const v = g.cube.value;
    /** Points in words, or money in a money game: "2 points", "$20". */
    const amount = (pts) =>
      state.series.mode === 'money' ? dollars(pts * state.series.stake) : `${pts} point${pts > 1 ? 's' : ''}`;
    if (g.phase === 'doubled') {
      if (g.turn === me)
        return card(
          'wait',
          h('p', {}, `You doubled to ${v * 2}`),
          h('p', { class: 'note' }, `Waiting for ${name(1 - me)}…`),
        );
      return card(
        'ask',
        h('div', { class: 'ocube' }, String(v * 2)),
        h('h2', {}, `${name(g.turn)} doubles`),
        h(
          'p',
          { class: 'note' },
          `Take to play on for ${amount(v * 2)}, or drop and lose ${amount(v)}.`,
          canBeaver(g, me) ? ` Or beaver: take and redouble to ${v * 4}, keeping the cube.` : '',
        ),
        buttons(
          btn('Take', () => act({ type: 'take' }), 'primary'),
          canBeaver(g, me) ? btn(`Beaver (${v * 4})`, () => act({ type: 'beaver' })) : null,
          btn(`Drop (−${state.series.mode === 'money' ? amount(v) : v})`, () => act({ type: 'drop' })),
        ),
      );
    }
    if (g.resign) {
      const pts = worth(g, g.resign.level);
      if (g.resign.from === me)
        return card(
          'wait',
          h('p', {}, 'You offered to resign'),
          h('p', { class: 'note' }, `Waiting for ${name(1 - me)}…`),
        );
      return card(
        'ask',
        h('h2', {}, `${name(g.resign.from)} resigns`),
        h(
          'p',
          { class: 'note' },
          `${KINDS[['', 'single', 'gammon', 'backgammon'][g.resign.level]]}: you'd win ${amount(pts)}.`,
        ),
        buttons(
          btn('Accept', () => act({ type: 'accept-resign' }), 'primary'),
          btn('Play on', () => act({ type: 'reject-resign' })),
        ),
      );
    }
    if (pz && pz.asked === 1 - me)
      return card(
        'ask',
        h('h2', {}, `${name(1 - me)} asks to pause`),
        h('p', { class: 'note' }, 'The clock stops until you both resume.'),
        buttons(
          btn('Pause', () => conn.send({ type: 'pause', what: 'agree' }), 'primary'),
          btn('Keep playing', () => conn.send({ type: 'pause', what: 'decline' })),
        ),
      );
    return null;
  }

  /** The card over the board once the session has ended: who ended it, the score, the scoreboard. */
  function endedCard() {
    const me = state.you;
    const sc = (p) => scoreText(state.series, p);
    const by = state.ended.by;
    return h(
      'div',
      { class: 'ocard ended' },
      h('h2', {}, 'Session ended'),
      h('p', {}, `You ${sc(me)}–${sc(1 - me)} ${name(1 - me)}`),
      h('p', { class: 'note' }, by === me ? 'You ended this session.' : `${name(by)} ended this session.`),
      h(
        'div',
        { class: 'obtns' },
        h('button', { class: 'primary', onclick: () => openScoreboard(state) }, 'Scoreboard'),
        h('button', { onclick: () => go('/') }, 'Home'),
      ),
    );
  }

  /** The big "+2" / "+$50" on the end-of-game card, sized to fit by its length (styles.css). */
  const plus = (text) => h('div', { class: 'plus', style: `--chars:${text.length}` }, text);

  /** The line for a game that also won the match (or all the other's money), or null. */
  function matchText() {
    const me = state.you;
    const mw = state.lastMatchWinner;
    const last = state.series.matches?.at(-1);
    if (mw === null || !last) return null;
    if (state.series.mode === 'money')
      return mw === me ? `You cleaned out ${name(1 - me)}!` : `${name(mw)} cleaned you out!`;
    return `${mw === me ? 'You win' : `${name(mw)} wins`} the match ${last.score[mw]}–${last.score[1 - mw]}!`;
  }

  /** The end-of-game card: who won and how much, the match result, and the rematch button. */
  function resultCard(g) {
    const me = state.you;
    const r = g.result;
    const won = r.winner === me;
    const series = state.series;
    const how =
      r.kind === 'drop'
        ? 'Double dropped'
        : r.kind === 'resign'
          ? `Resigned (${r.resignedAs})`
          : r.kind === 'forfeit'
            ? `Out of time (${r.forfeitAs})`
            : r.kind === 'single'
              ? 'Single' // (not "Single game": that's also a format)
              : KINDS[r.kind];
    const mw = state.lastMatchWinner;
    const money = series.mode === 'money';
    const matchLine = matchText();
    const won$ = money ? (series.history.at(-1)?.amount ?? r.points * series.stake) : null;
    const prompt = nextStep(mw !== null);
    return h(
      'div',
      { class: `ocard result ${won ? 'win' : 'lose'}${mw !== null ? ' match' : ''}` },
      h('h2', {}, won ? 'You win!' : `${name(r.winner)} wins`),
      plus(money ? `+${dollars(won$)}` : `+${r.points}`),
      h(
        'p',
        { class: 'note' },
        how,
        r.cube > 1 ? ` · cube ${r.cube}` : '',
        r.jacoby ? ' · counts as a single (Jacoby)' : '',
        money && won$ < r.points * series.stake ? ` · all ${name(1 - r.winner)} had left` : '',
      ),
      matchLine ? h('p', { class: 'matchline' }, matchLine) : null,
      prompt.line ? h('p', { class: `nextline${prompt.waiting ? '' : ' them'}` }, prompt.line) : null,
      h(
        'div',
        { class: 'obtns' },
        prompt.button,
        h('button', { onclick: () => openScoreboard(state) }, 'Scoreboard'),
      ),
    );
  }

  /**
   * What comes after a finished game, for the end-of-game card: { line, button, waiting }. Both
   * players must be ready. Within a match (or a points tally) that's the next game. After a match
   * it's a rematch: the host chooses its format, the guest accepts it.
   */
  function nextStep(rematch) {
    const me = state.you;
    const other = name(1 - me);
    const [mine, theirs] = [state.ready[me], state.ready[1 - me]];
    const done = h('button', { disabled: true }, '✓ Ready');
    const go = (label, onclick) => h('button', { class: 'primary', onclick }, label);
    const ready = (options) => conn.send({ type: 'ready', options });
    if (!rematch) {
      if (mine) return { line: `Waiting for ${other}…`, button: done, waiting: true };
      return {
        line: theirs ? `${other} is ready for the next game` : null,
        button: go('Next game', () => ready()),
      };
    }
    if (me === state.host) {
      if (mine) return { line: `Waiting for ${other} to accept…`, button: done, waiting: true };
      return {
        line: theirs ? `${other} wants a rematch: choose the format` : null,
        button: go('Rematch…', () => rematchSheet()),
      };
    }
    const p = state.proposal;
    if (mine)
      return { line: `Waiting for ${name(state.host)} to set up the rematch…`, button: done, waiting: true };
    if (p)
      return {
        line: `${name(state.host)} proposes ${formatText(p)}`,
        button: go("I'm ready", () => ready()),
      };
    return { line: null, button: go('Rematch', () => ready()) };
  }

  /** The host chooses the rematch's format (starting from the current one) and proposes it. */
  function rematchSheet() {
    const format = formatForm(state.options, { timer: !local });
    const sh = sheet(
      'Rematch',
      h(
        'form',
        {
          class: 'rematch',
          onsubmit: (e) => {
            e.preventDefault();
            conn.send({ type: 'ready', options: format.value() });
            sh.close();
          },
        },
        h('p', { class: 'note' }, `Choose the format; ${name(1 - state.you)} accepts it to start.`),
        format.el,
        h('button', { class: 'primary' }, 'Propose rematch'),
      ),
    );
  }

  /** Tick the turn timer in the chip of whoever it's running for (both during the opening roll). */
  function startClock() {
    clearInterval(tickTimer);
    const { deadline, on } = state.clock;
    if (deadline !== tickDeadline) [tickDeadline, lastTick] = [deadline, null]; // a new countdown
    const fmt = (left) => `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    const pz = state.pause;
    if (pz?.paused) {
      // Paused: the time left stands still in the chip of whoever it was running for.
      for (const p of [0, 1]) {
        const c = chips[p].clock;
        const show = pz.clockLeft !== null && on === p;
        c.textContent = show ? `${fmt(Math.ceil(pz.clockLeft / 1000))} ⏸` : '';
        c.classList.remove('urgent');
      }
      return;
    }
    const update = () => {
      for (const p of [0, 1]) {
        const c = chips[p].clock;
        if (!deadline || (on !== null && on !== p) || (on === null && game?.opening[p] !== null)) {
          c.textContent = '';
          c.classList.remove('urgent');
          continue;
        }
        const left = Math.max(0, Math.ceil((deadline - (Date.now() + clockSkew)) / 1000));
        c.textContent = fmt(left);
        c.classList.toggle('urgent', left <= 10);
        // Your last ten seconds tick (once a second, sharper for the last three).
        if (p === state.you && left <= 10 && left > 0 && left !== lastTick) {
          lastTick = left;
          sound.tick(left <= 3);
        }
      }
    };
    update();
    if (deadline) tickTimer = setInterval(update, 250);
  }

  /** A reaction from `seat`: an emoji bubble that pops next to their name and floats away. */
  function bubble(seat, emoji) {
    const b = h('span', { class: 'bubble' }, emoji);
    b.addEventListener('animationend', () => b.remove());
    const slot = chips[seat].bubbles;
    slot.replaceChildren(b); // a new reaction replaces that player's previous one straight away
  }

  /** The reaction picker (top bar). */
  function reactionPicker() {
    return h(
      'div',
      { class: 'reactions' },
      REACTIONS.map((e) =>
        h(
          'button',
          {
            class: 'react',
            'aria-label': `React ${e}`,
            onclick: () => conn.send({ type: 'react', emoji: e }),
          },
          e,
        ),
      ),
    );
  }

  /** The ⋯ menu: invite link, settings, install, home. */
  function menuItems() {
    return [
      local ? null : h('button', { role: 'menuitem', onclick: () => invite() }, 'Invite link'),
      state && !previewing
        ? h('button', { role: 'menuitem', onclick: () => changeAvatar() }, 'Change your beaver')
        : null,
      h('button', { role: 'menuitem', onclick: () => openSettings() }, 'Settings…'),
      installWay() ? h('button', { role: 'menuitem', onclick: () => installSheet() }, 'Install app') : null,
    ];
  }

  /** Ask how much to resign for: a single game, a gammon or a backgammon, times the cube. */
  function resign() {
    const choice = (level) =>
      h(
        'button',
        {
          class: level === 1 ? 'primary' : '',
          onclick: () => {
            resignSheet?.close();
            act({ type: 'resign', level });
          },
        },
        `${KINDS[['', 'single', 'gammon', 'backgammon'][level]]} (${state.series.mode === 'money' ? dollars(worth(game, level) * state.series.stake) : worth(game, level)})`,
      );
    resignSheet = sheet(
      'Resign',
      h(
        'div',
        { class: 'resign' },
        h(
          'p',
          { class: 'note' },
          `Offer ${name(1 - state.you)} the game. If it's the most they could still win, it ends at once; otherwise they can play on for more.`,
        ),
        // (With Jacoby and the cube in the middle, a gammon costs no more than a single.)
        [1, 2, 3].filter((l) => l === 1 || worth(game, l) > worth(game, l - 1)).map(choice),
      ),
      { onClose: () => (resignSheet = null) },
    );
  }

  const link = () => `${location.origin}/s/${code}`;
  const copyLink = () =>
    navigator.clipboard?.writeText(link()).then(
      () => toast('Link copied'),
      () => toast(link()),
    );
  const shareLink = () =>
    navigator
      .share({ title: 'Radgammon', text: `Play backgammon with me: ${code}`, url: link() })
      .catch(() => {});
  /** Share the invite link (the share sheet on phones, else copy it). */
  const invite = () =>
    navigator.share && matchMedia('(pointer: coarse)').matches ? shareLink() : copyLink();

  /** A short message at the bottom of the screen. */
  function toast(text) {
    const t = h('div', { class: 'toast', role: 'status' }, text);
    document.body.append(t);
    setTimeout(() => t.remove(), 2600);
  }

  // ---- Sounds for game events (the dice and checkers sound from the 3D layer, scene3d.js) ----

  /** The sound for a game event from the server, if it has one. */
  function eventSound(e, events) {
    const me = state.you;
    switch (e.type) {
      case 'turn':
      case 'first-turn':
        // (not for a turn that's skipped straight away: shut out)
        if (e.player === me && !events.some((x) => x.type === 'skip' && x.player === me)) sound.yourTurn();
        return;
      case 'double':
        return sound.cube('double');
      case 'take':
      case 'beaver':
        return sound.cube('take');
      case 'drop':
        sound.cube('drop');
        return resultSound(events);
      case 'win':
      case 'resign-accepted':
      case 'forfeit':
        return resultSound(events);
      case 'resign-offer':
      case 'pause-asked':
      case 'resume-ready':
      case 'session-ended':
        if (e.player !== me) sound.chatPop();
        return;
      case 'ready':
        if (e.player !== me && !events.some((x) => x.type === 'new-game')) sound.chatPop(); // your turn to say
        return;
      default:
    }
  }

  /**
   * The end of a game: the fanfare for the winner (bigger when it wins the match), or for a gammon or
   * backgammon, also one the other player resigned, the big show (celebrate.js).
   */
  function resultSound(events) {
    const r = state.game?.result;
    if (!r) return;
    const match = events.some((e) => e.type === 'match-won');
    const size = winSize(r);
    let show = null;
    if (r.winner !== state.you) setTimeout(() => sound.lose(), 350);
    else if (size === 'single') setTimeout(() => sound.fanfare(match), 350);
    else {
      const money = state.series.mode === 'money';
      show = {
        size,
        avatar: avatarOf(state.you),
        money,
        amount: money ? state.series.history.at(-1).amount : r.points,
        format: (n) => (money ? `+${dollars(n)}` : `+${n} point${n === 1 ? '' : 's'}`),
        match: match ? matchText() : null,
      };
    }
    moments.won(r.winner, { big: match, match, show });
  }

  // ---- Game log ----

  /** Add a game event to the log. A turn's moves are collected and written as one line. */
  function logEvent(e) {
    const n = (p) => name(p);
    const fmt = (m) => `${m.from === 25 ? 'bar' : m.from}/${m.to === 0 ? 'off' : m.to}${m.hit ? '*' : ''}`;
    switch (e.type) {
      case 'new-game':
        turnMoves = [[], []];
        return drawer.addLog(`— Game ${e.gameNo} —`, !replaying);
      case 'opening-roll':
        return drawer.addLog(`${n(e.player)} rolls ${e.die} for the start`, !replaying);
      case 'opening-tie':
        return drawer.addLog('Tie: roll again', !replaying);
      case 'first-turn':
        return drawer.addLog(`${n(e.player)} goes first with ${e.dice.join('-')}`, !replaying);
      case 'roll':
        return drawer.addLog(`${n(e.player)} rolls ${e.dice.join('-')}`, !replaying);
      case 'move':
        return turnMoves[e.player].push(e.move);
      case 'undo':
        return turnMoves[e.player].pop();
      case 'turn': {
        const p = 1 - e.player;
        if (turnMoves[p].length) drawer.addLog(`${n(p)}: ${turnMoves[p].map(fmt).join(' ')}`, !replaying);
        turnMoves[p] = [];
        return;
      }
      case 'pass':
        return drawer.addLog(`${n(e.player)} can't move`, !replaying);
      case 'skip':
        return drawer.addLog(`${n(e.player)} is shut out: turn skipped`, !replaying);
      case 'timeout':
        return drawer.addLog(
          e.player === undefined ? 'Time ran out' : `${n(e.player)}'s time ran out`,
          !replaying,
        );
      case 'forfeit': {
        const w = e.result.winner;
        turnMoves = [[], []];
        return drawer.addLog(
          `${n(e.player)} ran out of time ${TIMEOUTS_TO_FORFEIT} times: ${n(w)} wins ${e.result.points}`,
          !replaying,
        );
      }
      case 'double':
        return drawer.addLog(`${n(e.player)} doubles to ${e.value}`, !replaying);
      case 'take':
        return drawer.addLog(`${n(e.player)} takes`, !replaying);
      case 'beaver':
        return drawer.addLog(`${n(e.player)} beavers: the cube goes to ${e.value}`, !replaying);
      case 'drop':
        return drawer.addLog(`${n(e.player)} drops`, !replaying);
      case 'resign-offer':
        return drawer.addLog(`${n(e.player)} offers to resign`, !replaying);
      case 'resign-rejected':
        return drawer.addLog(`${n(e.player)} plays on`, !replaying);
      case 'pause-asked':
        return drawer.addLog(`${n(e.player)} asks to pause`, !replaying);
      case 'pause-declined':
        return drawer.addLog(`${n(e.player)} keeps playing`, !replaying);
      case 'pause-cancelled':
        return drawer.addLog(`${n(e.player)} withdraws the pause`, !replaying);
      case 'paused':
        return drawer.addLog('Paused', !replaying);
      case 'resumed':
        return drawer.addLog('Resumed', !replaying);
      case 'session-ended':
        return drawer.addLog(`${n(e.player)} ended the session`, !replaying);
      case 'win':
      case 'resign-accepted': {
        const w = e.result.winner;
        if (turnMoves[w].length) drawer.addLog(`${n(w)}: ${turnMoves[w].map(fmt).join(' ')}`, !replaying);
        turnMoves = [[], []];
        return drawer.addLog(`${n(w)} wins ${e.result.points}`, !replaying);
      }
      case 'match-won':
        return drawer.addLog(`${n(e.player)} wins the match!`, !replaying);
      default:
    }
  }

  // ---- Turn notifications (the installed app, games without a timer; notify.js) ----
  // The server notifies a player whose page isn't showing, so it's told when that changes.
  const seated = () => !local && state?.you !== null && state?.you !== undefined && !state.ended;
  const onVisible = () =>
    seated() && conn.send({ type: 'visible', visible: document.visibilityState === 'visible' });
  document.addEventListener('visibilitychange', onVisible);
  // Turned on (here or in Settings): this game gets the subscription straight away.
  const stopSubscribe = onSubscribe((sub) => seated() && conn.send({ type: 'push', subscription: sub }));

  /** Once per device, in the app, in a game without a timer: offer to turn notifications on. */
  let offered = false;
  async function offerNotifications(st) {
    if (local || offered || st.ended || st.options.timer || !canNotify() || !shouldAsk()) return;
    offered = true;
    const yes = await ask(
      'Get notified when it’s your turn?',
      'With no turn timer, games can take a while. Get a notification when it’s your turn, so you don’t have to keep the app open. You can change this in Settings.',
      { ok: 'Turn on' },
    );
    asked();
    if (yes) enableNotify();
  }

  // Settings changed (here, or synced from another device): redraw with them.
  const resettle = () => state && show();
  window.addEventListener('radgammon:settings', resettle);
  window.addEventListener('radgammon:synced', resettle);

  return {
    close() {
      window.removeEventListener('radgammon:settings', resettle);
      window.removeEventListener('radgammon:synced', resettle);
      document.removeEventListener('visibilitychange', onVisible);
      stopSubscribe();
      clearInterval(tickTimer);
      clearTimeout(slow);
      moments.close();
      conn.close();
      document.querySelector('.popover')?._close();
      document.body.classList.remove('playing');
      if (viewportWas) viewport.setAttribute('content', viewportWas);
      keepAwake(false);
    },
  };
}
