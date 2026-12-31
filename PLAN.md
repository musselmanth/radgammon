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
  opponent accepts or rejects. A resignation that already gives them the most they could still win
  (rules.js mostToWin and the Jacoby rule, or it wins the match or all the money) is accepted for
  them at once: there's nothing to play on for (decided 2026-12-30). Doubling first doesn't count as
  a better outcome, since the other player would just drop.
- Jacoby rule and beavers only in money games (options, below). Not included: raccoons,
  automatic doubles.

**Game setup options** (chosen when creating a session)

- Scoring mode: **Single game**, **Match to N** (3, 5, 7, 9, 11, 13, 15, 17, 19, 21 or 25; 7 by
  default, the usual club and online length; the long ones are tournament lengths, where the cube
  matters most), **Points tally** (open-ended running total) or **Money game**. One form for
  hosting, playing the computer and the rematch (src/format.js); the computer sheet remembers the
  last format.
- **Doubling cube** on/off for matches and points tallies (default on, ⓘ). Off hides Crawford. A
  single game (a match to 1) never has a cube: one game decides it, so doubling changes nothing
  (decided 2026-12-08). Money games always have it.
- **Money game** (decided 2026-12-08): both players start the session with the same virtual
  bankroll; each game moves its points x the stake from loser to winner, never more than the loser
  has left. Stakes $1/$5/$10/$25/$100 a point; each starts with 20, 50 or 100 points' worth
  ($500 at $10 a point by default). When someone runs out, the other has won all their money
  ("You cleaned out Bob!"; counted like a match: "Cleaned out" on the scoreboard), and the rematch starts both afresh. Until then the final balances stay up (the loser at $0), as a won match keeps its final score (decided 2026-12-08). The
  cube stops at the value that already puts all the poorer player's money on the line (nobody can
  lose more than they have, so doubling further would change nothing). There's no balance outside
  a session, ever. Called "Money game" (backgammon's own term), not "play money": it should feel
  like the real thing. Saying it's not real money is kept to one quiet line under the stakes when
  choosing it ("Virtual money — nothing real is won or lost.") and in the matchmaking sheet's note;
  nowhere else (decided 2026-12-08).
  By the players, a bar shows what the game is being played for with the cube where it is ("Playing
  for $20 · gammon $40 · backgammon $60", capped at what a player has left; "Doubled: $40 if taken").
  Options, each with an ⓘ: **Jacoby rule** (default on: gammons count only once the cube has
  been turned) and **Beavers** (default on: a player who's doubled may take and redouble at once
  to 4x, keeping the cube; the card shows Take / Beaver / Drop). The computer beavers when it's
  clearly the favourite, doubles without the "too good" limit under Jacoby with the cube in the
  middle, and accepts any resignation then.
- **Crawford rule** toggle, match mode only, default on, with an ⓘ explanation:
  "When one player is 1 point away from winning the match, the next game is played without the
  doubling cube. This stops the trailing player from doubling every game for free, since they'd have
  nothing to lose. After that one game, doubling is back."
- **Turn timer**: Off / 30s / 60s / 2 min. On timeout: auto-roll if needed, then a random legal
  play that keeps the moves already made, then confirm. A pending double counts as taken; a pending
  resignation offer counts as rejected. The last 10 seconds tick and pulse. The timer keeps
  running if a player disconnects. Both screens replay a timed-out turn step by step (the dice
  roll, then each move), and the next player's clock starts after that replay. A player whose
  timer runs out 3 times in a row (any action of theirs resets the count) forfeits the game,
  scored by the board at that moment but never more than a gammon: single if they've borne any
  off, else gammon; times the cube (a pending double isn't counted). The second timeout in a row warns the player.
- **Pause** (only in games with a turn timer): the pause button in the top bar asks the other
  player, who pauses or keeps playing; pressing it again withdraws the request, and the clock keeps
  running until they agree. While paused the clock stands still (the chip shows the time left)
  and nobody can act; play resumes once both players press Resume.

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
  tumbling forward the same way, bounce off each other and the checkers. They're thrown along the
  band across the middle of the board between the points' tips and stay in it the whole way
  (throws that stray onto the points are re-thrown). Once landed they slide quickly, side by side,
  to their slots in the middle of the half (beside the buttons), so the numbers are easy to read
  and never under a destination badge; tap a die there to choose it in single-tap mode. A roll
  with no move to make skips that: those dice aren't kept to the band and stay where they land.
  Dice are 5.25% of the board's width.
  The throw is simulated up front and played back; the drawn die is turned by a cube symmetry so
  the server's value lands face up (the idea from threejs-dice). Tilted landings are re-thrown.
- Opening roll: each player's die is thrown on their own side and stays where it lands. The first
  turn is played with those two dice: the loser's slides across the bar to sit beside the winner's
  and keeps the loser's colour for that turn (game.firstTurn). If it's still tumbling when the
  other roll comes in, it finishes its throw (showing its real value) before sliding.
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
- **Feel-good moments** (src/moments.js choreographs, src/fx.js draws, src/sound.js plays): one
  full-screen 2D canvas for glowing sparks (radial-gradient sprites, additive blending), shockwave
  rings, confetti and fireworks; neon pop-up words (Orbitron, text-shadow glow); a board shake; a
  colour flash; a buzz on Android. Yours are bigger than the opponent's:
  - Hit: sparks, rings, "HIT!" ("DOUBLE HIT!", "TRIPLE HIT!" within a turn, pitched up), shake,
    flash, punchy crack + thump + rising zap + chord stab. Being hit: a smaller knock.
  - Doubles: sparkles and a ring where the dice stop, "DOUBLES!" / "BOXCARS!" (6-6) / "SNAKE
    EYES!" (1-1), a glittering run up a scale (higher for bigger doubles, a chord for 5-5 and 6-6).
  - Bearing off: sparks at the tray and a coin blip a semitone higher for each checker off.
  - Making a home-board point: a ring and a two-note lock-in. A new prime (six points in a row):
    "PRIME!", sparks, a sweep into a chord. Shutting the opponent out: "SHUT OUT!" and a stab.
  - The cube taken: a ring and sparks. Your turn: your chip pulses. "YOU GO FIRST" after the
    opening roll. A score going up pops.
  - Winning: flash, confetti and fireworks (most for a match), a whoosh and bass drop under the
    fanfare and a glitter cascade for a match. The loser gets the gentle notes only.
  - **Winning a gammon or backgammon** (src/celebrate.js; also when it's resigned, or forfeited, as
    one; decided 2026-12-30: over the top on purpose, "if you think it's too much it's not enough"):
    a full-screen show for the winner. GAMMON! slams in letter by letter (stacked on tall screens, so
    it's huge), then cannons, fireworks, confetti, raining checkers (dollar bills in money games),
    lasers, a synth party on the beat, a crowd, the winner's beaver dancing and the amount counting
    up (~10 s). A backgammon (~19 s) adds BACK, two more cannons, disco balls (src/discoball.js: turning mirror tiles that
    throw spots and beams of light over the whole screen), a chorus line of beavers, a blackout as if it were over, and a second, bigger finale. A tap skips it. Full-screen
    flashes are kept well under three a second. Slow devices get fewer particles as it runs.
    The dance (styles.css .dance) is a twelve-beat routine: leaps and kicks, a pirouette, disco
    points, a flip, then it turns around and shakes its tail; the chorus line does it in unison, and
    the finale in double time.
  With 3D, hits, bear-offs and doubles fire when the checker lands or the dice stop (scene3d.js
  sends 'radgammon:fx'); without it, from the game events. Reduced motion: fewer particles, no
  shake, flash, rings or fireworks.
  Undo-aware: the hit combo counts the hits in the moves still played this turn (hit, undo, hit
  again is one "HIT!"), a hit taken back before it lands isn't shown, and a prime or point remade
  after an undo isn't celebrated twice in a turn. Doubles the player can't move with (and opening
  ties) aren't celebrated.

**Chat and reactions**

- Chat lives in a slide-in drawer behind a button (hidden by default), with an unread badge. The
  drawer's second tab is the game log (rolls, each turn's moves, doubles, results).
  Messages are rate-limited and length-capped.
- Reactions have their own picker (smiley button in your player chip), separate from chat, and never
  appear in the chat. The emoji pops in a speech bubble next to the sender's name on both screens,
  then floats away (like emotes by player avatars in Catan Universe).
  Set: 😎 😤 😔 😍 😱 🙏 🍀 😂 👏 🐌 🔥 🤦 🖕

**Beavers** (src/beavers.js, decided 2026-12-30)

- Every player is a cute beaver in an 80s outfit, twelve to pick from (aerobics, hair metal, punk,
  roller disco...), drawn as flat inline SVG. Tap your beaver by your name on the home page or on
  your chip in the game (or Change your beaver in the ⋯ menu); the other player sees it change live.
  The computer is a robot beaver. Until you pick, you get a random one. The choice syncs like the
  settings; the server only stores its id (shared/protocol.js AVATARS).

**Look: 80s new wave, like Parcels, not overdone**

- Deep indigo gradient background, faint perspective grid along the bottom, Space Grotesk text,
  Orbitron numbers.
- **Colour themes** (src/themes.js), all retro neon, chosen under Colours in Settings and synced
  like the other settings: Neon Night (default), Sunset Drive, Ocean Drive, Grid Runner, Laser Lime.
  A theme sets the page's CSS variables (hot, cool, mid accents, background, surfaces) and the 3D
  layer's checkers, dice tints and frame; seat 0 plays the hot colour, seat 1 the cool one.
- Checkers: deep, saturated glossy acrylic lit from within by the theme's glow colour, not pastel
  (bodies are kept dark because tone mapping fades bright saturated colours towards white). Dark glassy board, slim violet/pink-tinted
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

- One Worker serves the static site and `/api/*`. Sessions run on game servers: Durable Objects
  that each hold many sessions (SQLite storage, hibernating WebSockets). The server rolls the dice
  (crypto randomness) and checks every action with the shared rules code; clients use the same
  code to show legal moves instantly.
- Game servers (decided 2026-12-08; worker/games.js, worker/shards.js): Cloudflare bills a Durable
  Object for the time it's awake, so one object per game cost about the same per game however many
  played; grouping games makes a busy site cost a small fraction of that. 9 regions (Cloudflare's
  location hints) × 4 servers each = 36. A code hashes to its region and server; a new code is
  drawn until it hashes to the region of the player creating it (request.cf), and each server is
  created in its region, so latency is as before. Capacity: a server is single-threaded and spends
  ~1–2 ms per message; an active game sends ~0.5 messages/s, so ~200 games at once keeps a server
  ~20% busy with no noticeable queueing (≈800 per region, 7,000 worldwide, before anyone waits
  more than a few ms). Watch CPU time per request in the dashboard; past ~50% busy, add a new
  layout with more servers (new codes use it; servers fall back to the old one, as they do now for
  the old setup). Don't change REGIONS or SLOTS in place: existing codes would move.
- The old setup (one Session object per code) stays only to hand each session over to its game
  server the first time it's opened (Session.handOver; the players' pages reconnect). Old sessions
  expire after 90 days unused, so the Session class and SESSIONS binding can go after 2027-03-08
  (with a deleted_classes migration).
- Clients reconnect automatically and get the full state on reconnect.
- Deploys: Cloudflare Workers Builds connected to the GitHub repo (push to main = deploy).
- Custom domain added at the end.

**Session server details** (decided while building phase 2)

- Create is `POST /api/session` (returns code + seat token); everything else goes over the session's
  WebSocket (messages listed in `shared/protocol.js`). The first message is `hello` with the saved
  token; without a valid one the server sends the seat list and the client sends `join`.
- Share links look like `/s/CODE`. Opening a link shows the game's table (the inviter's name, the board) with a
  "Play Ann" sheet over it asking for your name (prefilled with the last one; closing it goes home;
  it stays up until the server has seated you, and shows any refusal);
  the home screen's Join form joins straight away.
- Claiming a disconnected seat from a new browser keeps that seat's name and invalidates the old
  browser's token.
- The game starts when the second player joins. After a game, both players press Next game before
  the next one starts; whoever presses first waits, and the other is prompted.
- After a match is won it's a Rematch: the host (the session's creator) chooses the format (points
  or match, length, Crawford, timer) and proposes it; the other player sees it and presses I'm
  ready to start. Match points start fresh; games and matches won are kept.
- The turn timer restarts whenever the game starts waiting on something new (a new turn, a double, a
  resignation offer); moving checkers doesn't reset it. On the opening roll it doesn't start until one player has
  rolled, then runs for the other (after a tie it waits for a roll again).
- Rolls with no legal moves pass on the server after 1.8 s.
- **Moves with no choice are made for you** (shared/game.js playForced, on the server): after a roll
  or a move, if every legal way to play the rest of the turn ends in the same position (bearing
  off included), it's played; otherwise a single move that's the only one is played, and you
  choose from there. Both screens show them one by one after the dice land, a bit quicker than
  hand moves (350 ms each). Forced moves can't be undone; Undo takes back your own last move and
  any forced moves after it. A turn that was all forced ends by itself once it has been shown
  (then 1 s): Confirm stays dark and the status says "Your moves were forced"; if your move left
  the rest forced, auto-confirm (when on) ends it.
- **Easy-to-miss moments get a message over the middle of the board** (fx.banner, ~2 s): a roll
  with no move ("No moves · You can't play 6-5", once the dice land), being shut out, and a tied
  opening roll ("Tie! · You both rolled 4: roll again"). Just text on the board (a dark halo
  keeps it readable), no box. After a tie the Roll button (and the computer) wait 2.8 s
  (TIE_PAUSE_MS): the dice land, the message shows, then you roll again.
- **Shut out**: when a turn ends and the next player couldn't move with any roll (on the bar against
  a closed board: no die value 1-6 has a legal move), their turn is skipped without a roll and play
  comes straight back ("Dave is shut out: turn skipped" in the log). Not when both are shut out.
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
moves it by that die (only checkers respond to taps; the lit destinations are a preview), then the other die is chosen. Tap the other die
itself (where it landed) to use it first; the chosen die glows with a yellow ring on the board around it. Tapping a
checker that can't move by the chosen die but can by the other switches to that die and moves it. No separate die buttons. Dragging still works for any move.
Combined moves (one checker using both dice) prefer the way round that hits, never depending on the
order the dice were rolled in; a hitting move's badge is pink.

**Chat sizes**: the chat and game log use small text (12px messages, 11.5px log, 13px tabs, input
and Send). The chat input is under 16px, so the game screen adds maximum-scale=1 to the viewport
while it's open (iPhones would otherwise zoom in when it's tapped).
**Phones on their side** (480 px tall or less): slim player chips (40 px avatars) and a side column as
wide as the board leaves room for, so the chat and game log stay readable.

**Typing in landscape on a touch screen** (phones and tablets): the keyboard would cover the
chat box, so while it's focused just the box and Send float in a bar right above the keyboard
(placed with the VisualViewport API; the chat panel keeps its spot), and go back when you tap away,
hide the keyboard (Android's hide button) or turn the phone to portrait. Send (or the keyboard's
Send key: enterkeyhint) keeps the keyboard up for the next message. For iPhones (untested there):
the page's scroll is put back after typing (Safari pans to a focused box), the bar is placed again
once the keyboard has finished sliding up, and Send cancels the mousedown that would take the
focus. A web page can't choose the keyboard or its full-screen typing mode (Chrome turns that off
for pages). We don't lock the screen to landscape (iPhones can't; skipped on Android too).

**Game log and names**: the game log is always visible above the chat (no tabs): newest line at the
top in bold, sliding in; older lines fade out further down; scrollable with no scrollbar. Player
names are required on the home page before creating or joining, saved per browser and editable;
opening a game sends the current name, so a changed name shows on both boards.

**App and search** (phase 6): installable (manifest, a service worker caching the app shell,
sounds and fonts; the API is never cached). The home page has an Install as an app button (and the game menu has Install app) opening a sheet with an Install now
link that opens the browser's install dialog where it has one (Android, Windows/desktop Chrome and Edge) and steps
for iPhone/iPad, Mac Safari and other Android browsers. The screen stays awake during a game. Icons (two dice in front of a synthwave sunset; app, maskable, Apple, favicons) and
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

**Home page** (compact, never scrolls on a phone in portrait or landscape): the app icon as the logo, the
Radgammon title and a narrow tagline over a few lines, "Playing as Ann · Edit", then big buttons,
each with a short line under its name saying what it does: Play a friend (a sheet: Host a game,
which picks the format and creates it, or Join a game, with their code or link), Find an opponent
(matchmaking), Play the computer (says the score of a saved game) and Your sessions (with a count
of games going), each opening a sheet; the online counts under them; Install as an app below where it
applies; at the bottom, a small note that your name and games are saved in this browser, with a
link to Settings to sync them to other devices. Landscape phones put the logo and name on the left, the buttons on the right.
Computers and tablets (700 px wide and up, taller than 560) get a layout that fills the page: the name
and tagline beside a picture (homeart.js: your beaver and another over a neon board), the three ways
to play as big cards with beaver faces, then a Your games box (the latest four, or two where space is short, one click to carry on;
"See and manage all" opens the sheet) next to a box to join with a friend's code. Upright tablets stack the picture
under the name. A name typed but not saved is saved by pressing any way to play. Content starts below the fixed corner buttons (settings, full screen), so they never cover anything.

**Ending a session**: each game in the Your sessions sheet has an × to end it (after a
confirm), for both players. Once both players have joined, an ended session is kept on the server,
read-only (nothing can be played or chatted, the clock stops; it expires like any session, 90 days
after it ended): both players see the final board with a "Session ended" card (who ended it, the
score, Scoreboard, Home), and it moves to a folded **Ended sessions (n)** section in the Your
sessions sheet (their × just removes it from the list). Anyone else who opens the link or enters the
code sees "This session has ended", the score and the Scoreboard. A session nobody else joined is
deleted and just disappears. Saved sessions carry `over` (ended, kept to look at) or `ended`
(gone, hidden; kept so syncing removes it on the player's other devices).
The ⋯ menu has no Home item (the arrow by the game code does that).

**Playing the computer**: a Play the computer button on the home page (level Easy / Medium / Hard,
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
stake already wins, take when dropping loses the match, the trailer's free double). It always
accepts a resignation that gives it everything it could still win (a single once you've borne a
checker off; a gammon once a backgammon is impossible), whatever its level.

**Playing someone online** (matchmaking with strangers): Find an opponent on the home page
opens a sheet of chips: tick every format (money game, points tally, single game, match lengths)
and every turn timer you'd play (remembered). Two players pair only if they share at least one
format and one timer; their game uses the longest they share (a money game counts as longer than a
points tally, which is longer than any match; no timer as longer than any timer). Few choices,
so players aren't split into small groups: the cube is always on (Crawford on), except in a single
game, and the money game is one table: $10 a point, $500 each, Jacoby and beavers. Among those who fit, whoever has waited longest is paired
first, and becomes the host (seat 0). The waiting page (/find) shows what you asked for, how long
you've waited and the online counts, with Change what you'd play and Stop looking, then a "While
you wait" box saying you keep looking while you play, with Play the computer (or Continue). While looking, the home page shows a bar at the bottom ("Looking
for an opponent…", Cancel); a game against the computer shows a small "Looking…" chip in its top
bar instead, out of the board's way (tap: what you're looking for, Waiting page, Stop looking). When a match is found you're taken to the game with a "Match found"
message; a computer game under way is saved, to carry on later. Opening another session while
looking stops the search (with a message). A search survives a reload or dropped connection
within 10 minutes. You're only in the queue while a Radgammon page is open (the Lobby holds your
search on your connection): closing the app, or a phone dropping it in the background, takes you
out; reopening within 10 minutes puts you back in (at the back of the queue). Games with strangers have no chat (reactions only) and are normal sessions
otherwise (saved under Your sessions, rematches, scoreboard).
The home page shows "N online · N in a game · N looking for a match", counted per browser (a
random id, so several tabs count once); "in a game" means playing someone online.
Server: one Lobby Durable Object for the site (worker/lobby.js) holds a hibernating WebSocket
from every open page (status, search); it creates the session for a pair on a game server in the
region of whoever waited longest (Games.create with `matched`, then seatGuest) and sends each
their seat. Kept cheap however many are online (decided 2026-12-08): the counts go only to pages
showing them (home and the waiting page), at most every 15 s and only when changed, sent from an
alarm so the object hibernates in between (sending every change to everyone grew with the square
of the number online); pages ping every 50 s; a tab in the background for a minute disconnects
unless it's looking for a match (reconnects on coming back, so it isn't counted while away). The rules are pure functions in
shared/matchmaking.js.

**Turn notifications** (the installed app only: iPhone from iOS 16.4 and Android; never offered
in a browser tab): in a game without a turn timer, when the game starts waiting on you (your
roll, a double to answer, a resignation offer, the other player rolled for the start) and no page
of yours is showing, your devices get a notification ("Your turn vs. Bob" / "Bob doubled to 4:
take or drop?"); tapping it opens the game. One per game at a time (it replaces the last). Asked
once per device, the first time you're in an untimed game in the app; an on/off switch in
Settings (in the app). Web Push done in the Worker with WebCrypto (worker/webpush.js: VAPID and
aes128gcm, checked against RFC 8291's example); the site's VAPID key pair is made once and kept by
the Lobby Durable Object, so there's nothing to configure. Each session keeps its players'
subscriptions (sent on connecting) and whether their page is showing ('visible' messages).

## Build phases

1. ✅ Rules engine and tests (shared/)
2. ✅ Worker + Session Durable Object + message protocol; create/join/reconnect; timer
3. ✅ Board rendering and tap/drag input with undo/confirm
4. ✅ Dice, doubling cube UI, end of game, scoring, rematch, series, dice stats; less cluttered
   layout with landscape sidebar, chat/log drawer, reactions by the player's name
5. ✅ Sounds, animations (checkers, dice, cube), chat and reactions, win celebration and feel-good moments
6. ✅ PWA (manifest, service worker, install prompt per platform), fullscreen, wake lock, icons,
   social image, SEO metadata, responsive layouts, deploy pipeline
7. Two-browser automated test (Playwright), then real-device playtesting
8. ✅ Computer opponent (Easy / Medium / Hard, offline) using wildbg's networks
9. ✅ Matchmaking with strangers (Find an opponent)

## Toward "the online backgammon destination" (research, 2026-12-08; nothing built yet)

The idea: backgammon has no chess.com or lichess, a site that's both where people play and where
they get better. This is what players say about today's sites and what Radgammon would still need.
(Reddit couldn't be read by the research tools, and neither could the bgonline.org and
BoardGameGeek threads. This draws on the UK federation's site guide, backgammon FAQs, the Hacker
News thread on bgammon.org, app store and Trustpilot reviews, and press; sources at the end.)

**The landscape**

- **Backgammon Galaxy**: the biggest serious site (run by grandmaster Marc Olsen); clean, every
  match on the clock, free XG analysis, tutorials. Complaints: a gamecoin system ("if you run out
  of coins… you need to wait 12 hours for more, or buy some"), some features behind a $7.99/month
  membership, limited choice of opponent, (unverified) accusations of cheaters and odd dice.
- **Backgammon Studio Heroes**: deep study tools, federation-backed. Complaints: "an infinite
  number of features which makes it intimidating", "kludgey on mobile", invite-only sign-up,
  analysis paid, old-school interface.
- **OpenGammon**: free including strong analysis, puzzles, achievements, good on phones. Too few
  players.
- **Backgammon Hub**: the UK federation's online league (ladders, scheduling, video chat); 50 free
  matches a week.
- **DailyGammon** (correspondence, a 2000s interface), **FIBS** and **GridGammon** (downloads,
  no clock, referral sign-ups, no longer developed): loyal but shrinking.
- **bgammon.org**: free and open source, modelled on lichess. Liked: "So clean. So fast."
  Complaints: resigning means typing /resign, phone keyboards hide the chat, phones get pushed to
  the app store, no analysis, players argued over what should happen when someone leaves mid-game. Someone in the
  thread: "a site like lichess, but for backgammon" is what's wanted, with post-game analysis.
- **Casual apps** (Backgammon Live, Backgammon King and the like): the big audiences, but their
  reviews are dominated by "rigged dice", bots posing as players, coins and pay-to-win, ads.
- **Chess.com Classic Games** (public beta since 2026-11-21; classic.game and apps): backgammon
  among 10 games, with ratings, leaderboards, lessons and bots, free, backed by ~300M chess.com
  members. Nothing said about the cube, matches, analysis, puzzles (its daily puzzles skip
  backgammon) or tournaments. It's now the obvious competitor for casual players: a generalist,
  so depth in backgammon itself (cube, match play, analysis, money rules) is where to beat it.

**What players keep asking for**

1. Free, with no coins, waits, paywalls or ads (lichess's model is the one admired).
2. Dice they can trust: "rigged dice" is the top complaint everywhere, true or not.
3. Post-game analysis: the most requested feature on new sites.
4. Simple, fast and good on a phone; no forced app install, quick sign-up.
5. Enough players at their level, quickly: ratings and matchmaking by rating.
6. Tournaments, leagues and ladders, on the clock.
7. Protection from players using a bot (a real scandal: the US federation banned a player in
   2024).
8. Ways to get better: puzzles, lessons, cube training.
9. Fair handling of players who leave a game.
10. Regional variants: tavla, portes/plakoto/fevga, long nardy, nackgammon, hypergammon.

**Where Radgammon already stands**: free, no ads or coins, in the browser and installable, no
sign-up, a link to play a friend, matchmaking, a strong computer opponent (wildbg) that works
offline, timers or untimed games with turn notifications, matches, tallies, money games and a
single game, Crawford/Jacoby/beavers, dice rolled on the server with crypto randomness and dice
statistics on the scoreboard, chat and reactions, its own look, and hosting that stays cheap at
scale (game servers).

**What it would still need**, roughly in order:

1. **Accounts (optional) and history.** Keep playing without an account; add one (passkey or an
   email link) for a username, a profile page, every game saved and replayable, and a link to
   share any game. Everything below needs it. (The sync code could become the way in.)
2. **Ratings.** Backgammon's own formula (FIBS-style, which accounts for match length), not chess
   Elo; rated and unrated games; matchmaking by rating; leaderboards. Rated games only between
   accounts.
3. **Leaving and stalling.** A disconnected player gets a set time to come back, then forfeits
   (counted in ratings); untimed games end after some days without a move.
4. **Post-game analysis, free.** The engine already runs in the browser, so this costs nothing on
   the server: each move and cube decision scored against the best (equity lost), blunders flagged,
   an error rate per game, a luck measure, the best play shown, step through the game. Export match
   files for XG and GNU Backgammon. Also an analysis board: set up any position and see the best
   plays.
5. **Dice anyone can check.** Before a match the server publishes a fingerprint (hash) of its
   secret seed; afterwards it reveals the seed, so anyone can confirm every roll came from it and
   nothing was changed. This answers the top complaint about every app, and few sites do it (one,
   Nextgammon, advertises "provably fair" dice).
6. **Friends and correspondence play.** A friends list with who's online, challenges without
   codes, many untimed games at once with a "your turn" list (the turn notifications already work),
   and a daily move deadline.
7. **Puzzles and lessons.** Puzzles taken from real games where the best play matters most (checker
   play and "double/take?"), a daily puzzle, a puzzle rating; short lessons from the rules through
   opening moves, pip counting, bearing off and the cube; hints against the computer.
8. **Tournaments and clubs.** Scheduled knockouts and arenas, Swiss events, clubs with their own
   ladders and private tournaments (for clubs and federations).
9. **Fair play.** For rated games, compare how close a player's moves are to the engine's, over
   many games and against their rating, and flag outliers for a person to review; reporting,
   blocking, a chat filter.
10. **Watching.** Spectate live games, featured games of the best players.
11. **Variants and languages.** Nackgammon and hypergammon first (same board), then tavla, portes,
    plakoto, fevga and long nardy, with Turkish, Greek, Russian, Arabic and Hebrew (right to left)
    and the other big backgammon languages.
12. **Reach.** In the app stores (Play Store as a wrapped web app; iOS as well) to be found;
    accessibility (screen readers, colour-blind themes).

**Money**: stay free like lichess, with an optional supporter badge or donations and nothing
locked behind them. Analysis in the browser and the game servers keep costs low.

**Not to copy**: coin economies and wait timers, paywalled analysis, cluttered screens full of
features, pushing phones to an app store, typed commands.

**Sources**: [UKBGF online sites](https://ukbgf.com/backgammon-resources/online-backgammon-sites/),
[Backgammon101 FAQ](https://backgammon101.com/faq/),
[Best online backgammon sites 2026](https://www.backgammon-rules.com/top-3-best-online-backgammon-website-platform/),
[HN: the first 10k games at bgammon.org](https://hn.nuxt.dev/item/40846524),
[Chess.com Classic Games beta](https://www.chess.com/news/view/announcing-classic-games-beta),
[The Verge interview, via Wilson's Media](https://www.wilsonsmedia.com/chess-coms-next-move-is-a-new-hub-for-classic-games-from-mahjong-to-sudoku/),
[Backgammon Live reviews](https://apps.apple.com/us/app/backgammon-live/id466024106?see-all=reviews&platform=iphone),
[Trustpilot: Backgammon Live](https://uk.trustpilot.com/review/backgammon-live.com),
[Backgammon King](https://apps.apple.com/us/app/backgammon-king-online-games/id1397357968),
[Cheating scandal (chess.com news)](https://www.chess.com/news/view/backgammon-world-rocked-by-cheating-scandal),
[Galaxy fair-play rules](https://backgammongalaxy-help.freshdesk.com/support/solutions/articles/158000111970-what-kind-of-behavior-is-not-acceptable-).
