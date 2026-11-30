// The session screen at /s/CODE: picking a seat, then the table: a top bar (code, reactions,
// chat, scoreboard, menu), the two players' chips (score, pips, clock, reaction bubbles), a status
// line and the board. Portrait stacks these above the board; landscape puts them in a sidebar.
// Talks to the server through net.js; moves are applied locally first (see act()).
import { connect } from './net.js';
import { saveSession, forgetSession, savedName, saveName, pref, setPref } from './store.js';
import { h, icon, popover, sheet } from './dom.js';
import { createBoard } from './board.js';
import { createDrawer } from './drawer.js';
import { openScoreboard } from './scoreboard.js';
import * as sound from './sound.js';
import { cleanName, restoreGame, REACTIONS, TIMER_OPTIONS } from '../shared/protocol.js';
import { MATCH_LENGTHS } from '../shared/series.js';
import { apply, newGame, canDouble, canConfirm, legalNext } from '../shared/game.js';
import { pipCount } from '../shared/rules.js';

const KINDS = { single: 'Single game', gammon: 'Gammon', backgammon: 'Backgammon' };

/** Open session `code` inside `app`. `go(path)` navigates within the app. Returns { close }. */
export function sessionScreen(app, code, go) {
  let state = null; // the last state from the server
  let game = null; // the game on screen: the server's, plus our moves it hasn't answered yet
  const pending = new Set(); // seq numbers of our actions the server hasn't answered
  let seq = 0;
  let tickTimer = null;
  let clockSkew = 0; // server time minus our time
  let autoConfirm = pref('autoConfirm', false);
  let singleTap = pref('singleTap', false); // tap a checker to move it by the chosen die
  let turnMoves = [[], []]; // moves made this turn per player, for the game log
  let resignSheet = null;
  let lastTick = null; // the last timer second that ticked
  let replaying = false; // filling the game log from history (no slide-in)
  let tickDeadline = null; // the countdown it belongs to

  const name = (p) => state?.seats[p]?.name ?? `Player ${p + 1}`;
  const you = (p) => (p === state?.you ? 'You' : name(p));

  // ---- Layout (built once; show() fills it in) ----
  const conn_ = h('span', { class: 'conn', role: 'status' });
  const codeBtn = h('button', { class: 'codebtn', onclick: () => invite() }, code);
  const resignBtn = h(
    'button',
    { class: 'iconbtn resignbtn', 'aria-label': 'Resign', title: 'Resign', onclick: () => resign() },
    icon('flag'),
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
  });
  const chips = [chip(0), chip(1)];
  const status = h('p', { class: 'status' });
  const players = h('div', { class: 'players' });
  const board = createBoard({
    onMoves: (moves) => {
      for (const m of moves) act({ type: 'move', from: m.from, to: m.to, die: m.die }, true);
      if (autoConfirm && game.phase === 'moving' && canConfirm(game) && !legalNext(game).length) {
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
        conn_,
        h('span', { class: 'spacer' }),
        resignBtn,
        scoreBtn,
        menuBtn,
      ),
      players,
      status,
    ),
    h('div', { class: 'board-wrap' }, board.el),
    drawer.el, // chat and game log: under the board in portrait, between the players in landscape
  );
  const holder = h('div', { class: 'session-msg' }); // seat picking / not found, before the table
  app.replaceChildren(holder);
  document.body.classList.add('playing');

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
    parts.el = h(
      'div',
      { class: `chip p${seat}` },
      h('div', { class: 'who' }, parts.dot, parts.name, parts.bubbles),
      h('div', { class: 'nums' }, parts.score, parts.pips, parts.clock),
      parts.react,
    );
    return parts;
  }

  // ---- Talking to the server ----

  /**
   * Send a game action. With `local`, apply it here straight away with the shared rules (moves,
   * undo, confirm) so the board responds instantly; the server's answer replaces it.
   */
  function act(action, local = false) {
    if (local) {
      try {
        game = apply(game, state.you, action).game;
      } catch {
        return; // not legal: the board only offers legal moves, so the game must have moved on
      }
    }
    const id = ++seq;
    if (conn.send({ type: 'action', action, seq: id })) pending.add(id);
    else pending.clear(); // not connected: show the server's game again
    show();
  }

  const conn = connect(code, {
    onStatus: (s) => {
      conn_.textContent = s === 'open' ? '' : s === 'connecting' ? 'Connecting…' : 'Reconnecting…';
      if (s === 'closed' && pending.size) {
        pending.clear(); // those actions may be lost; the full state comes back on reconnect
        if (state) show();
      }
    },
    onMessage: (msg) => {
      if (msg.type === 'seats') pickSeat(msg.seats);
      else if (msg.type === 'welcome') {
        saveSession(code, { token: msg.token, seat: msg.seat });
        pending.clear();
        if (!table.isConnected) app.replaceChildren(table);
        show(msg.state);
        drawer.setChat(msg.chat);
        // The game log so far, from the server (it keeps the history across reloads).
        drawer.clearLog();
        turnMoves = [[], []];
        replaying = true;
        for (const e of msg.log ?? []) logEvent(e);
        replaying = false;
      } else if (msg.type === 'state') {
        if (msg.ack !== undefined) pending.delete(msg.ack);
        show(msg.state, msg.events);
        for (const e of msg.events) {
          logEvent(e);
          eventSound(e, msg.events);
        }
      } else if (msg.type === 'chat') {
        drawer.addChat(msg.message);
        if (msg.message.seat !== state?.you) sound.chatPop();
      } else if (msg.type === 'reaction') {
        bubble(msg.seat, msg.emoji);
        sound.reactPop();
      } else if (msg.type === 'error') {
        if (msg.code === 'not-found') {
          forgetSession(code);
          holder.replaceChildren(
            h(
              'div',
              { class: 'card' },
              h('p', {}, `There's no session ${code}.`),
              h('button', { class: 'primary', onclick: () => go('/') }, 'Back home'),
            ),
          );
          app.replaceChildren(holder);
        } else if (!state) holder.append(h('p', { class: 'error', role: 'alert' }, msg.message));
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
   * Not seated yet: join the empty seat (straight away when we came from the home Join form, which
   * asked for the name), or pick which disconnected player you are.
   */
  function pickSeat(seats) {
    state = null;
    app.replaceChildren(holder);
    const empty = seats.findIndex((s) => !s.name);
    const saved = cleanName(savedName());
    if (empty >= 0 && saved && history.state?.join)
      return conn.send({ type: 'join', seat: empty, name: saved });
    if (empty >= 0) {
      const input = h('input', { maxlength: 20, autocomplete: 'nickname', value: saved ?? '' });
      return holder.replaceChildren(
        h(
          'form',
          {
            class: 'card',
            onsubmit: (e) => {
              e.preventDefault();
              const n = cleanName(input.value);
              if (!n) return input.focus();
              saveName(n);
              conn.send({ type: 'join', seat: empty, name: n });
            },
          },
          h('h2', {}, `Play ${seats[1 - empty].name}`),
          h('label', {}, 'Your name ', input),
          h('button', { class: 'primary' }, 'Join'),
        ),
      );
    }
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
              onclick: () => conn.send({ type: 'join', seat: s.i, name: savedName() || undefined }),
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
    saveSession(code, {
      opponent: st.seats[opp]?.name ?? null,
      score: st.seats[opp] ? `${series.points[me]}–${series.points[opp]}` : null,
    });

    // Opponent first: matches the board (their side at the top) in the landscape sidebar.
    players.replaceChildren(chips[opp].el, chips[me].el);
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
      c.name.textContent = seat ? seat.name : 'Waiting…';
      c.score.textContent = String(series.points[p]);
      c.score.title = series.mode === 'match' ? `Match to ${series.matchLength}` : 'Points';
      c.pips.textContent = game ? `${pipCount(game.pos, p)} pips` : '';
    }
    status.textContent = statusText();
    for (const p of [0, 1]) chips[p].react.hidden = p !== me;
    const gm = game;
    resignBtn.hidden = !(gm && gm.phase !== 'over' && gm.phase !== 'doubled' && !gm.resign);

    const g = game ?? restoreGame(newGame());
    const rolled = events.filter((e) => e.type === 'roll' || e.type === 'opening-roll').map((e) => e.player);
    board.render({
      game: g,
      me,
      canMove: !!game && g.phase === 'moving' && g.turn === me,
      canRoll:
        !!game &&
        ((g.phase === 'opening' && g.opening[me] === null) ||
          (g.phase === 'start' && g.turn === me && !g.resign)),
      canDouble: !!game && canDouble(g, me),
      canUndo: g.played.length > 0,
      canConfirm: !!game && canConfirm(g),
      singleTap,
      rolled,
      overlay: overlay(),
    });

    if (resignSheet && (!game || game.phase === 'over' || game.resign)) resignSheet.close();
    startClock();
  }

  /** The line under the players saying what's happening. */
  function statusText() {
    const g = game;
    if (!g) return 'Waiting for your opponent to join';
    const me = state.you;
    const series = state.series;
    const extra = [
      series.mode === 'match' ? `Match to ${series.matchLength}` : null,
      g.crawford ? 'Crawford game' : null,
    ].filter(Boolean);
    let s;
    if (g.phase === 'over') s = 'Game over';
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
    else s = g.turn === me ? 'Your move' : `${name(g.turn)} is moving`;
    return [s, ...extra].join(' · ');
  }

  /** The prompt over the middle of the board, if any: invite, double, resignation, game over. */
  function overlay() {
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
    if (g.phase === 'over') return resultCard(g);
    const v = g.cube.value;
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
        h('p', { class: 'note' }, `Take to play on for ${v * 2}, or drop and lose ${v}.`),
        buttons(
          btn('Take', () => act({ type: 'take' }), 'primary'),
          btn(`Drop (−${v})`, () => act({ type: 'drop' })),
        ),
      );
    }
    if (g.resign) {
      const pts = g.resign.level * v;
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
          `${KINDS[['', 'single', 'gammon', 'backgammon'][g.resign.level]]}: you'd win ${pts} point${pts > 1 ? 's' : ''}.`,
        ),
        buttons(
          btn('Accept', () => act({ type: 'accept-resign' }), 'primary'),
          btn('Play on', () => act({ type: 'reject-resign' })),
        ),
      );
    }
    return null;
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
          : KINDS[r.kind];
    const mw = state.lastMatchWinner;
    const lastMatch = series.matches?.at(-1);
    const matchLine =
      mw !== null && lastMatch
        ? `${mw === me ? 'You win' : `${name(mw)} wins`} the match ${lastMatch.score[mw]}–${lastMatch.score[1 - mw]}!`
        : null;
    const prompt = nextStep(mw !== null);
    return h(
      'div',
      { class: `ocard result ${won ? 'win' : 'lose'}${mw !== null ? ' match' : ''}` },
      h('h2', {}, won ? 'You win!' : `${name(r.winner)} wins`),
      h('div', { class: 'plus' }, `+${r.points}`),
      h('p', { class: 'note' }, how, r.cube > 1 ? ` · cube ${r.cube}` : ''),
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

  /** A game format in words: "a match to 7 · Crawford · 60 s timer". */
  function formatText(o) {
    const parts = [o.mode === 'match' ? `a match to ${o.matchLength}` : 'a points tally'];
    if (o.mode === 'match' && o.crawford) parts.push('Crawford');
    if (o.timer) parts.push(`${o.timer} s timer`);
    return parts.join(' · ');
  }

  /** The host chooses the rematch's format (starting from the current one) and proposes it. */
  function rematchSheet() {
    const o = state.options;
    const mode = h(
      'select',
      {},
      h('option', { value: 'match', selected: o.mode === 'match' }, 'Match'),
      h('option', { value: 'tally', selected: o.mode === 'tally' }, 'Points tally'),
    );
    const length = h(
      'select',
      {},
      MATCH_LENGTHS.map((n) => h('option', { value: n, selected: n === (o.matchLength ?? 5) }, `to ${n}`)),
    );
    const crawford = h('input', { type: 'checkbox', checked: o.mode !== 'match' || o.crawford });
    const timer = h(
      'select',
      {},
      TIMER_OPTIONS.map((t) =>
        h('option', { value: t, selected: t === o.timer }, t ? (t < 60 ? `${t}s` : `${t / 60} min`) : 'Off'),
      ),
    );
    const matchOnly = h(
      'div',
      {},
      h('label', {}, 'Length ', length),
      h('label', {}, crawford, ' Crawford rule'),
    );
    const sync = () => (matchOnly.hidden = mode.value !== 'match');
    mode.addEventListener('change', sync);
    sync();
    const sh = sheet(
      'Rematch',
      h(
        'form',
        {
          class: 'rematch',
          onsubmit: (e) => {
            e.preventDefault();
            conn.send({
              type: 'ready',
              options: {
                mode: mode.value,
                matchLength: Number(length.value),
                crawford: crawford.checked,
                timer: Number(timer.value),
              },
            });
            sh.close();
          },
        },
        h('p', { class: 'note' }, `Choose the format; ${name(1 - state.you)} accepts it to start.`),
        h('label', {}, 'Scoring ', mode),
        matchOnly,
        h('label', {}, 'Turn timer ', timer),
        h('button', { class: 'primary' }, 'Propose rematch'),
      ),
    );
  }

  /** Tick the turn timer in the chip of whoever it's running for (both during the opening roll). */
  function startClock() {
    clearInterval(tickTimer);
    const { deadline, on } = state.clock;
    if (deadline !== tickDeadline) [tickDeadline, lastTick] = [deadline, null]; // a new countdown
    const update = () => {
      for (const p of [0, 1]) {
        const c = chips[p].clock;
        if (!deadline || (on !== null && on !== p) || (on === null && game?.opening[p] !== null)) {
          c.textContent = '';
          c.classList.remove('urgent');
          continue;
        }
        const left = Math.max(0, Math.ceil((deadline - (Date.now() + clockSkew)) / 1000));
        c.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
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

  /** The ⋯ menu: invite link, auto-confirm, sound and dice sound. */
  function menuItems() {
    const auto = h(
      'button',
      {
        class: 'keep',
        role: 'menuitemcheckbox',
        'aria-checked': String(autoConfirm),
        onclick: () => {
          autoConfirm = !autoConfirm;
          setPref('autoConfirm', autoConfirm);
          auto.setAttribute('aria-checked', String(autoConfirm));
        },
      },
      'Auto-confirm moves',
    );
    const tapOpt = h(
      'button',
      {
        class: 'keep',
        role: 'menuitemcheckbox',
        'aria-checked': String(singleTap),
        onclick: () => {
          singleTap = !singleTap;
          setPref('singleTap', singleTap);
          tapOpt.setAttribute('aria-checked', String(singleTap));
          if (state) show();
        },
      },
      'Single-tap moves',
    );
    const snd = h(
      'button',
      {
        class: 'keep',
        role: 'menuitemcheckbox',
        'aria-checked': String(sound.soundOn()),
        onclick: () => {
          sound.setSound(!sound.soundOn());
          snd.setAttribute('aria-checked', String(sound.soundOn()));
        },
      },
      'Sound',
    );
    return [
      h('button', { role: 'menuitem', onclick: () => invite() }, 'Invite link'),
      auto,
      tapOpt,
      snd,
      h('button', { role: 'menuitem', onclick: () => diceSoundSheet() }, 'Dice sound…'),
      h('button', { role: 'menuitem', onclick: () => go('/') }, 'Home'),
    ];
  }

  /**
   * Choose the dice sound: each set can be played (a sample throw) before picking it. The choice
   * is remembered and used for every roll from then on.
   */
  function diceSoundSheet() {
    const rows = sound.DICE_SETS.map((d) => {
      const radio = h('input', {
        type: 'radio',
        name: 'dice-sound',
        value: d.id,
        checked: sound.diceSound() === d.id,
        onchange: () => sound.setDiceSound(d.id),
      });
      return h(
        'div',
        { class: 'soundrow' },
        h('label', {}, radio, h('span', {}, h('b', {}, d.label), h('small', {}, d.about))),
        h(
          'button',
          {
            class: 'iconbtn play',
            'aria-label': `Play ${d.label}`,
            onclick: () => {
              sound.previewDice(d.id);
              radio.checked = true;
              sound.setDiceSound(d.id);
            },
          },
          '▶',
        ),
      );
    });
    sheet(
      'Dice sound',
      h(
        'div',
        { class: 'soundsets' },
        h('p', { class: 'note' }, 'Tap ▶ to hear a throw. Your pick is used for every roll.'),
        rows,
      ),
    );
  }

  /** Ask how much to resign for: a single game, a gammon or a backgammon, times the cube. */
  function resign() {
    const v = game.cube.value;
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
        `${KINDS[['', 'single', 'gammon', 'backgammon'][level]]} (${level * v})`,
      );
    resignSheet = sheet(
      'Resign',
      h(
        'div',
        { class: 'resign' },
        h('p', { class: 'note' }, `Offer ${name(1 - state.you)} the game. They can accept, or play on.`),
        choice(1),
        choice(2),
        choice(3),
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
        if (e.player === me) sound.yourTurn();
        return;
      case 'double':
        return sound.cube('double');
      case 'take':
        return sound.cube('take');
      case 'drop':
        sound.cube('drop');
        return resultSound(events);
      case 'win':
      case 'resign-accepted':
        return resultSound(events);
      case 'resign-offer':
        if (e.player !== me) sound.chatPop();
        return;
      case 'ready':
        if (e.player !== me && !events.some((x) => x.type === 'new-game')) sound.chatPop(); // your turn to say
        return;
      default:
    }
  }

  /** The end of a game: the fanfare for the winner (bigger for a gammon, backgammon or match). */
  function resultSound(events) {
    const r = state.game?.result;
    if (!r) return;
    const big = r.points >= 2 * r.cube || events.some((e) => e.type === 'match-won');
    if (r.winner === state.you) setTimeout(() => sound.fanfare(big), 350);
    else setTimeout(() => sound.lose(), 350);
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
      case 'timeout':
        return drawer.addLog('Time ran out', !replaying);
      case 'double':
        return drawer.addLog(`${n(e.player)} doubles to ${e.value}`, !replaying);
      case 'take':
        return drawer.addLog(`${n(e.player)} takes`, !replaying);
      case 'drop':
        return drawer.addLog(`${n(e.player)} drops`, !replaying);
      case 'resign-offer':
        return drawer.addLog(`${n(e.player)} offers to resign`, !replaying);
      case 'resign-rejected':
        return drawer.addLog(`${n(e.player)} plays on`, !replaying);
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

  return {
    close() {
      clearInterval(tickTimer);
      conn.close();
      document.querySelector('.popover')?._close();
      document.body.classList.remove('playing');
    },
  };
}
