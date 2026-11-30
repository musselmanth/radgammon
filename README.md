# Radgammon

Two-player online backgammon with an 80s new-wave look. No accounts: create a session, share the
code, play. Runs in the browser and installs as an app on iOS and Android.

Plain JavaScript (ES modules, no framework), built with [Vite](https://vite.dev), hosted on a
Cloudflare Worker with one Durable Object per session. See [PLAN.md](PLAN.md) for the decisions
and build phases.

## Commands

```bash
npm install        # once, after cloning
npm run dev        # site + backend at http://localhost:5173 (reloads as you edit)
npm test           # rules and session tests (Vitest)
npm run smoke      # two-client backend check against a running dev server (pass its URL)
npm run build      # production build into dist/
npm run deploy     # test, build and deploy to Cloudflare (needs `npx wrangler login` once)
npm run format     # format with Prettier
```

## Files

| Path                                | What's in it                                                                        |
| ----------------------------------- | ----------------------------------------------------------------------------------- |
| `shared/rules.js`                   | Board rules: position, legal moves, bearing off, results. Used by client and server |
| `shared/game.js`                    | One game as a state machine: opening roll, turns, cube, resign, timer auto-play     |
| `shared/series.js`                  | Scoring across games: points tally or match play, Crawford rule                     |
| `shared/protocol.js`                | WebSocket messages, session codes, options, limits; shared by client and server     |
| `shared/sync.js`                    | Merging a player's synced name, games and settings (newest wins)                    |
| `shared/*.test.js`                  | Tests for the above                                                                 |
| `worker/index.js`                   | The Worker (`/api/*` routes) and the `Session` Durable Object (storage, sockets)    |
| `worker/sessionState.js`            | Session rules as pure functions: seats, joining, timer, auto-pass, chat, dice stats |
| `worker/sessionState.test.js`       | Tests for the session rules and protocol helpers                                    |
| `scripts/sounds.py`                 | Cuts the sound samples from Kenney's Casino Audio pack into `public/sounds/`        |
| `scripts/icons.mjs`, `scripts/art/` | The icon and share-image art, rendered into `public/`                               |
| `scripts/smoke.mjs`                 | Backend smoke test with two WebSocket clients                                       |
| `src/main.js`                       | Front end entry: router and the home screen (create, join, saved sessions)          |
| `src/session.js`                    | The session screen: seat picking, top bar, player chips, prompts, reactions         |
| `src/board.js`                      | The board: draws a game from one player's side, tap/drag to move, cube              |
| `src/gfx.js`                        | Switches the board to 3D when WebGL works; flat 2D dice otherwise                   |
| `src/scene3d.js`                    | The 3D layer (three.js): dice, checkers, cube, rim, bar and tray walls              |
| `src/dice3d.js`                     | The 3D die's carved shape, and its physics throw (cannon-es)                        |
| `src/drawer.js`                     | Slide-in drawer with chat and the game log                                          |
| `src/scoreboard.js`                 | Scoreboard sheet: score, history, streak, dice stats                                |
| `src/dom.js`                        | DOM helpers: elements, icons, popovers, sheets                                      |
| `src/sound.js`                      | Sound: samples and synthesized sounds through Web Audio; dice synced to physics     |
| `src/pwa.js`, `src/install.js`      | Service worker, install prompt per platform, full screen, wake lock                 |
| `src/settings.js`, `src/sync.js`    | Settings sheet; syncing name, games and settings across devices with a code         |
| `src/fullscreen.js`                 | The full screen button (hidden where it doesn't apply)                              |
| `src/net.js`, `src/store.js`        | Reconnecting WebSocket; saved sessions, name and settings in localStorage           |
| `wrangler.jsonc`                    | Cloudflare config                                                                   |

## Coordinates

Each player's checkers are stored from their own point of view: `pos[p][i]` is how many of
player p's checkers are on their point i (1..24, moving down toward 1), with 25 = bar and
0 = borne off. The opponent's checkers on my point i are `pos[other][25 - i]`.

## Credits

Dice and checker sounds are cut from [Casino Audio](https://kenney.nl/assets/casino-audio) by Kenney
(CC0, public domain).
