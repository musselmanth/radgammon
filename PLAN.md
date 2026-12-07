# Radgammon: plan and decisions

Two-player online backgammon. Real-time, no accounts, installable as an app, 80s new-wave look.
This file records what was decided and why, and tracks the build phases. Update it as things change.

## Decisions

**Players and sessions**

- Multiplayer only, real-time only (no turn-by-turn play over days, no push notifications).
- No accounts. **Create** gives a 6-character session code (no 0/O/1/I lookalikes) and a share link.
  **Join** = code (or link) + your name.
- Each browser keeps a random token per session in localStorage; returning in the same browser
  reconnects automatically. The home screen lists saved sessions ("vs. Dave, 7–5").
- Joining from a new browser: you pick which seat you are. Anyone with the code can take a seat
  that isn't connected; accepted trade-off for simplicity.
- Sessions are deleted after ~90 days without activity.

**Rules** (shared/rules.js, shared/game.js; covered by tests)

- Standard backgammon: opening roll (one die each, higher moves first with both, ties re-roll),
  doubles = 4 moves, bar entry first, hitting, bearing off (larger die from the highest point only).
- Dice rules: use both dice if possible; if only one can be used, the larger when possible.
- Doubling cube: offered only before rolling, by the owner or either player when centered; take or
  drop; drop = doubler wins the current value; max 64.
- Scoring: single 1, gammon 2, backgammon 3, times the cube. Resign at 1/2/3 times the cube, the
  opponent accepts or rejects.
- Not included (standard play): Jacoby rule, beavers, automatic doubles.

**Game setup options** (chosen when creating a session)

- Scoring mode: **Points tally** (open-ended running total) or **Match to N** (3, 5, 7, 9, 11, 13, 15, 17, 19, 21 or 25; 7 by default, the usual
  club and online length; the long ones are tournament lengths, where the cube matters most).
- **Crawford rule** toggle, match mode only, default on, with an ⓘ explanation:
  "When one player is 1 point away from winning the match, the next game is played without the
  doubling cube. This stops the trailing player from doubling every game for free, since they'd have
  nothing to lose. After that one game, doubling is back."
- **Turn timer**: Off / 30s / 60s / 2 min. On timeout: auto-roll if needed, then a random legal
  play that keeps the moves already made, then confirm. A pending double counts as taken; a pending
  resignation offer counts as rejected. The last 10 seconds tick and pulse. The timer keeps
  running if a player disconnects.

**Series tracking**

- Always-visible scoreboard: points, games won (and matches won in match mode), streak, history.
- Dice statistics panel (rolls, doubles, average) to settle "the dice are rigged" arguments.
- Pip counts shown.

**Controls and feel**

- Tap a checker to see its destinations (and the die used), tap a destination to move. Drag works
  too. Tapping a spot reachable with both dice moves there with the combined total.
- Undo during the turn, then Confirm. Optional auto-confirm setting. Rolls with no legal moves
  pass automatically after a short pause.
- 3D with three.js (loaded only on the game screen, ~165 kB gzipped): the dice, checkers, doubling
  cube, and the board's raised parts (rim, bar, bear-off tray walls), with real lighting and soft
  shadows. The board's points and highlights stay DOM/CSS underneath; board.js still lays
  everything out and the 3D layer draws over those positions (`src/scene3d.js`).
- Dice: carved pips on a rounded cube with a dark inner box showing through (the technique from
  Codrops' "Crafting a Dice Roller with Three.js and Cannon-es"), glossy and tinted with the
  roller's colour. Rolls are real physics (cannon-es): both dice leave the roller's edge together,
  tumbling forward the same way, bounce off each other and the checkers, and stay where they land.
  The throw is simulated up front and played back; the drawn die is turned by a cube symmetry so
  the server's value lands face up (the idea from threejs-dice). Tilted landings are re-thrown.
- Opening roll: each player's die is thrown on their own side and stays where it lands. The first
  turn is played with those two dice: the loser's slides across the bar to sit beside the winner's
  and keeps the loser's colour for that turn (game.firstTurn).
- Checkers slide to their new place on every move (yours, the opponent's, hits, undo); borne-off
  checkers stand on edge in the tray. The cube turns over to its new value and slides to the owner.
- Without WebGL: flat 2D checkers and cube, and flat 2D dice that don't roll.
- Sounds (`src/sound.js`): recorded samples for the dice and checkers, cut from Kenney's CC0
  "Casino Audio" pack by `scripts/sounds.py` into `public/sounds/` (~100 kB); synthesized
  your-turn chime, chat and reaction pops, timer ticks, cube accents, win fanfare and a gentle
  losing sting. One Web Audio graph with a touch of room reverb and a compressor. Sound on/off in
  the ⋯ menu.
- Dice sounds follow the physics: the throw simulation records every impact (die on board, die on
  die, on a checker, on the frame) with its strength, and each plays at that moment, louder for
  harder hits, panned by where it happens, plus a rolling rumble that follows each die's speed.
  Pressing Roll shakes the dice in your hand first.
- Checkers click when their slide lands: set down, onto a stack, or dropped in the tray. On a hit,
  the blot is knocked to the bar as the hitting checker arrives.
- Win celebration: neon confetti/fireworks, big Orbitron "+4" card, fanfare, haptics; bigger for
  gammon/backgammon and for winning a match. Gentler screen for the loser. Rematch button.

**Chat and reactions**

- Chat lives in a slide-in drawer behind a button (hidden by default), with an unread badge. The
  drawer's second tab is the game log (rolls, each turn's moves, doubles, results).
  Messages are rate-limited and length-capped.
- Reactions have their own picker (smiley button in your player chip), separate from chat, and never
  appear in the chat. The emoji pops in a speech bubble next to the sender's name on both screens,
  then floats away (like emotes by player avatars in Catan Universe).
  Set: 😎 😤 😔 😍 😱 🙏 🍀 😂 👏 🐌 🔥 🤦

**Look: 80s new wave, like Parcels, not overdone**

- Deep indigo gradient background, faint perspective grid along the bottom, Space Grotesk text,
  Orbitron numbers.
- Checkers: hot pink vs electric cyan (fixed per seat). Dark glassy board, slim violet/pink-tinted
  points, brighter outlines for legal destinations. Frosted dice tinted with the roller's color.
  Yellow doubling cube.
- Glow only from gradients and box-shadows, **never SVG filters** (they caused white flashes on
  Android tablets in Parcels).

**Platform**

- Browser-based PWA: manifest, icons, service worker caching the app shell. Install on iOS
  (Share → Add to Home Screen) and Android. Fullscreen button in browsers (iPhone Safari has no
  Fullscreen API, so installing is the answer there). Wake lock during games.
- Layouts for portrait phones, landscape phones/tablets (sidebar), and desktop.

**Hosting (Cloudflare only, aiming for $0/month)**

- One Worker serves the static site and `/api/*`. One Durable Object per session code (SQLite
  storage, hibernating WebSockets). The server rolls the dice (crypto randomness) and checks every
  action with the shared rules code; clients use the same code to show legal moves instantly.
- Clients reconnect automatically and get the full state on reconnect.
- Deploys: Cloudflare Workers Builds connected to the GitHub repo (push to main = deploy).
- Custom domain added at the end.

**Session server details** (decided while building phase 2)

- Create is `POST /api/session` (returns code + seat token); everything else goes over the session's
  WebSocket (messages listed in `shared/protocol.js`). The first message is `hello` with the saved
  token; without a valid one the server sends the seat list and the client sends `join`.
- Share links look like `/s/CODE`. Opening a link asks for your name (prefilled with the last one);
  the home screen's Join form joins straight away.
- Claiming a disconnected seat from a new browser keeps that seat's name and invalidates the old
  browser's token.
- The game starts when the second player joins. After a game, both players press Next game before
  the next one starts; whoever presses first waits, and the other is prompted.
- After a match is won it's a Rematch: the host (the session's creator) chooses the format (points
  or match, length, Crawford, timer) and proposes it; the other player sees it and presses I'm
  ready to start. Match points start fresh; games and matches won are kept.
- The turn timer restarts whenever the game starts waiting on something new (a new turn, a double, a
  resignation offer); moving checkers doesn't reset it. On the opening roll it runs for both players.
- Rolls with no legal moves pass on the server after 1.8 s.
- Dice statistics count each player's turn rolls (not the opening roll): rolls, doubles, pip total,
  and how often each face came up.
- Chat: 300 characters, 5 messages per 10 s, the last 100 kept. Reactions: 3 per 3 s, not stored.
- The game state sent to clients leaves out the legal-plays list; clients rebuild it with the shared
  rules (`restoreGame`).

**Board and input details** (decided while building phase 3)

- Each player sees their own home board bottom right (moving counterclockwise from 24 to 1), with
  their dice on the right half and the opponent's on the left.
- Tap a highlighted checker to pick it up; destinations light up yellow with a badge showing the
  die used ("6", or "4+2" for the combined total). When only one checker can move (e.g. from the
  bar) it's picked up automatically. Bearing off prefers the exact die.
- Undo and Confirm sit on the board's left half during your move (the half your dice aren't on).
- Your moves show instantly: the client applies them with the shared rules, the server answers
  each action by its seq number, and a refused action snaps back to the server's game.

**Table layout and game screens** (decided while building phase 4)

- The session screen fills the viewport with no page scroll: a top bar (back, session code to
  share, reactions, chat, scoreboard, ⋯ menu), the two player chips (name, connection dot, score,
  pips, turn timer), a status line, and the board. Portrait stacks them above the board; landscape
  puts them in a right-hand sidebar with the opponent's chip at the top and yours at the bottom.
- The ⋯ menu holds the invite link, the auto-confirm setting, Resign… (single / gammon /
  backgammon, showing the points) and Home.
- Prompts appear over the middle of the board: the invite while waiting for an opponent, a
  double to take or drop, a resignation to accept or play on, and the end-of-game card ("+4",
  how it was won, the match result) with Rematch / Next game / New match and Scoreboard.
- The doubling cube sits on the bar: in the middle showing 64 when nobody owns it, at the owner's
  edge otherwise; it glows when you may double (tap it, or the Double button next to Roll).
- Scoreboard sheet: points (or match score), games and matches won, the last match result, the
  current streak, every game played, and dice stats per player (rolls, doubles %, average, a bar
  per face).
- Orbitron's zero is slashed, which reads oddly in scores, so scores, clocks and stats use Space
  Grotesk digits; Orbitron stays for the logo, the cube, dice-adjacent badges and the big "+4".
- Known gap: on doubles, the four "moves left" dots stay under the dice slots, while the 3D dice
  land wherever the throw takes them.

**Table layout (revised)**: chat and the game log are built into the table, no drawer: under the
board in portrait, between the two player chips in the landscape sidebar. The reactions button is
in your own player chip; reaction bubbles are big and stay up ~5 s. The top bar has a Resign
button (when you may resign) instead of the reaction and chat buttons.

**Single-tap moves** (a setting in the ⋯ menu, remembered per browser): one die is chosen, the
highest playable; every spot any checker can reach with it lights up at once; tapping a checker
moves it by that die (only checkers respond to taps; the lit destinations are a preview), then the other die is chosen. Small die buttons next to Undo/Confirm show the
chosen die and switch to the other; the chosen 3D die glows. Dragging still works for any move.
Combined moves (one checker using both dice) prefer the way round that hits, never depending on the
order the dice were rolled in; a hitting move's badge is pink.

**Game log and names**: the game log is always visible above the chat (no tabs): newest line at the
top in bold, sliding in; older lines fade out further down; scrollable with no scrollbar. Player
names are required on the home page before creating or joining, saved per browser and editable;
opening a game sends the current name, so a changed name shows on both boards.

**App and search** (phase 6): installable (manifest, a service worker caching the app shell,
sounds and fonts; the API is never cached). The home page ends with an Install as an app section, with an Install now
link that opens the browser's install dialog where it has one (Android, Windows/desktop Chrome and Edge) and steps
for iPhone/iPad, Mac Safari and other Android browsers; The game menu has Install app. The screen stays awake during a game. Icons (two dice in front of a synthwave sunset; app, maskable, Apple, favicons) and
the 1200x630 share image are drawn in scripts/art/ and rendered by scripts/icons.mjs. SEO: title,
description, canonical, Open Graph and Twitter cards, JSON-LD, robots.txt (sessions disallowed)
and sitemap.xml; session pages are marked noindex.

**Settings, sync and full screen**: a Settings sheet (the ⚙ button on the home page, Settings… in
the game's ⋯ menu) holds the play switches (auto-confirm, single-tap, sound) and Sync across
devices, like Parcels: Start syncing gives an 8-character code; entering it on another device
syncs that one too. It syncs the name, saved games (with their seat keys, so a synced device can
carry on as you) and the play settings; the newer of each wins (shared/sync.js), stored per code
in a SyncStore Durable Object, forgotten after a year unused. Syncs on opening, on coming back to
the page, when Settings opens and shortly after a change. Full screen is an icon button at the top
right (home and game) that switches between its two states, hidden where it doesn't apply (no
browser support, e.g. iPhone; or the installed app on a phone or tablet).

**Ending a session**: each game under Your sessions on the home page has an × to end it (after a
confirm), for both players: the server deletes it, and the other player, if they have it open, is
sent home with "Ann left the session." Ended games are kept marked as ended in the browser (not
deleted), so syncing removes them on the player's other devices instead of bringing them back.
The ⋯ menu has no Home item (the arrow by the game code does that).

**Playing the computer**: a Play the computer card on the home page (level Easy / Medium / Hard,
points tally or a match). The game runs entirely in the browser, offline too: local.js stands in
for the server, running the same session rules (worker/sessionState.js) and messages, so the game
screen is the same (no invite code, no chat: just the game log). One computer game is kept at a
time, saved in the browser, listed first under Your sessions (× abandons it); not synced. The
player is the host (chooses rematch formats). The computer rolls, moves, doubles, takes and
answers resignations by itself, with short pauses so its play can be followed; it never resigns.
The engine (src/bot/engine.js, in a Web Worker) runs wildbg's neural networks
(github.com/carsten-wenderdel/wildbg, MIT/Apache; its strong nets from the `nets` branch, exported
to public/ai/*.f16 by scripts/wildbg-weights.py, ~690 KB) in plain JS on our own move generator.
We use the nets, not wildbg's WebAssembly build: that was 5 MB+ to download; ours matches its
choices and equities exactly (tested against recorded wildbg results). Hard: one roll of
look-ahead on the 6 best-looking plays (wildbg's full strength, ~0.2 s a turn on a PC). Medium /
Easy: no look-ahead plus a little / a lot of random noise. wildbg plays money-style (no match
awareness); our cube rules of thumb add the basics of match play (no pointless doubles when the
stake already wins, take when dropping loses the match, the trailer's free double).

## Build phases

1. ✅ Rules engine and tests (shared/)
2. ✅ Worker + Session Durable Object + message protocol; create/join/reconnect; timer
3. ✅ Board rendering and tap/drag input with undo/confirm
4. ✅ Dice, doubling cube UI, end of game, scoring, rematch, series, dice stats; less cluttered
   layout with landscape sidebar, chat/log drawer, reactions by the player's name
5. Sounds ✅, animations ✅ (checkers, dice, cube), chat and reactions ✅; win celebration still to do
6. ✅ PWA (manifest, service worker, install prompt per platform), fullscreen, wake lock, icons,
   social image, SEO metadata, responsive layouts, deploy pipeline
7. Two-browser automated test (Playwright), then real-device playtesting
8. ✅ Computer opponent (Easy / Medium / Hard, offline) using wildbg's networks
9. Later: matchmaking with strangers (a queue Durable Object; emoji reactions only, no chat;
   offer the computer while waiting)
