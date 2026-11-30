# Radgammon

Read PLAN.md first: it holds every product decision and the build phase we're on. Keep it updated
when decisions change or a phase finishes.

- Plain JS ES modules, no framework, no TypeScript. Prettier: single quotes, width 110.
- Every module starts with a comment saying what it's for; functions get a line or two above them.
- Game logic lives in `shared/` as pure functions on plain JSON, used by both the client and the
  Worker. The server is authoritative: it rolls dice and validates every action with `shared/`.
- Run `npm test` after touching `shared/`. Add tests for any rules change.
- Never use SVG filters for glow (white flashes on Android tablets); use gradients/box-shadows.
- The owner deploys through Cloudflare Workers Builds (push to main). Don't deploy or push unless asked.
