/*
 * Which server holds a game. Games are grouped onto a few Durable Objects ("game servers",
 * worker/games.js) per region instead of one object per game: Cloudflare bills an object for the
 * time it's awake, and one object can run hundreds of backgammon games (a few ms of work per
 * move), so this costs about as much as one game when the site is quiet and a small fraction of
 * one-object-per-game when it's busy.
 * A game's code says where it lives: hashing the code gives a region and a slot. New games get a
 * code that hashes to the region of the player starting them (codes are random, so drawing a few
 * until one fits is instant), and each region's servers are created there (a location hint), so
 * players are as close to their game as before.
 * Don't change REGIONS or SLOTS: existing codes would hash to other servers. (To add capacity,
 * add a new layout and have servers fall back to the old one, as they do for the old setup.)
 */

/** Cloudflare's location hints, one per region. */
export const REGIONS = ['wnam', 'enam', 'sam', 'weur', 'eeur', 'apac', 'oc', 'afr', 'me'];
/**
 * Game servers per region. Each can comfortably run a couple of hundred games at once (see
 * PLAN.md), so this is room for well over a thousand games at a time per region.
 */
export const SLOTS = 4;

/** FNV-1a: a small, stable hash of a code. */
function hash(code) {
  let h = 0x811c9dc5;
  for (let i = 0; i < code.length; i++) {
    h ^= code.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/** The region a game code belongs to. */
export const regionOfCode = (code) => REGIONS[hash(code) % REGIONS.length];

/** The game server (its Durable Object name) for a code, e.g. "games-weur-2". */
export function serverName(code) {
  const h = hash(code);
  return `games-${REGIONS[h % REGIONS.length]}-${Math.floor(h / REGIONS.length) % SLOTS}`;
}

// Countries Cloudflare files under Asia that are best served from its Middle East region.
const MIDDLE_EAST = new Set([
  'AE',
  'BH',
  'IL',
  'IQ',
  'IR',
  'JO',
  'KW',
  'LB',
  'OM',
  'PS',
  'QA',
  'SA',
  'SY',
  'YE',
]);

/**
 * The region nearest a request, from Cloudflare's request.cf (continent, country, longitude).
 * Defaults to eastern North America when it isn't known (e.g. in development).
 */
export function regionFor(cf) {
  const lon = Number(cf?.longitude);
  switch (cf?.continent) {
    case 'NA':
      return lon < -100 ? 'wnam' : 'enam';
    case 'SA':
      return 'sam';
    case 'EU':
      return lon > 20 ? 'eeur' : 'weur';
    case 'AS':
      return MIDDLE_EAST.has(cf.country) ? 'me' : 'apac';
    case 'OC':
      return 'oc';
    case 'AF':
      return 'afr';
    default:
      return 'enam';
  }
}

/** A new random code whose game lives in `region` (`random` makes codes: protocol.js randomCode). */
export function codeInRegion(region, random) {
  for (;;) {
    const code = random();
    if (regionOfCode(code) === region) return code;
  }
}

/**
 * The game server (a Durable Object stub) for a code, created in the code's region the first time
 * it's used.
 */
export function gameServer(env, code) {
  return env.GAMES.get(env.GAMES.idFromName(serverName(code)), { locationHint: regionOfCode(code) });
}
