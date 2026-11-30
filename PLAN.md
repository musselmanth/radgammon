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

- Scoring mode: **Points tally** (open-ended running total) or **Match to N** (3/5/7/9/11).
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
- 3D dice: CSS 3D cubes that tumble and land (no three.js).
- Sounds: dice rattle and roll, checker clack, hit, bear-off, cube, your-turn chime, chat pop,
  timer tick, win fanfare. Small royalty-free samples for dice and checkers, synthesized where
  that's good enough. Mute toggle.
- Win celebration: neon confetti/fireworks, big Orbitron "+4" card, fanfare, haptics; bigger for
  gammon/backgammon and for winning a match. Gentler screen for the loser. Rematch button.

**Chat and reactions**

- Chat lives in a slide-in drawer behind a button (hidden by default), with an unread badge.
  Messages are rate-limited and length-capped.
- Reaction picker: one big emoji pops on both screens. Set: 😎 😤 😔 😍 😱 🙏 🍀 😂 👏 🐌 🔥 🤦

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
- The game starts when the second player joins. Either player can press Next game / Rematch after a
  game ends.
- The turn timer restarts whenever the game starts waiting on something new (a new turn, a double, a
  resignation offer); moving checkers doesn't reset it. On the opening roll it runs for both players.
- Rolls with no legal moves pass on the server after 1.8 s.
- Dice statistics count each player's turn rolls (not the opening roll): rolls, doubles, pip total,
  and how often each face came up.
- Chat: 300 characters, 5 messages per 10 s, the last 100 kept. Reactions: 3 per 3 s, not stored.
- The game state sent to clients leaves out the legal-plays list; clients rebuild it with the shared
  rules (`restoreGame`).

## Build phases

1. ✅ Rules engine and tests (shared/)
2. ✅ Worker + Session Durable Object + message protocol; create/join/reconnect; timer
3. Board rendering and tap/drag input with undo/confirm
4. Dice, doubling cube UI, end of game, scoring, rematch, series, dice stats
5. Sounds, animations, win celebration, chat and reactions
6. PWA, fullscreen, wake lock, responsive layouts, deploy pipeline
7. Two-browser automated test (Playwright), then real-device playtesting
