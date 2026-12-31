// The players' avatars: cute beavers in 80s outfits, drawn as inline SVG in flat colours (no
// filters, no gradients needing ids, so any number can be on the page). Each is the same beaver
// (`body` below) dressed by its entry in LOOKS: fur colour, sleeves, what's worn on the body, the
// face and the head. beaver(id) gives the drawing (bust for the player's chip, or full length),
// avatarSheet() the picker. The ids are shared/protocol.js AVATARS, plus the computer's robot.
import { AVATARS, BOT_AVATAR } from '../shared/protocol.js';
import { h, sheet } from './dom.js';
import { savedAvatar, setPref } from './store.js';

const INK = '#2a1420'; // outlines, eyes
const FUR = {
  brown: ['#a9683a', '#7d4726', '#ecc79b'], // fur, its shadow side, the light muzzle and belly
  honey: ['#cf8f45', '#a0672a', '#f8dfb0'],
  cocoa: ['#80492f', '#5a2f1e', '#dcae86'],
  ginger: ['#c9652f', '#96441d', '#f6cba0'],
  steel: ['#a9b4d6', '#6f7aa8', '#dfe6fb'],
};

// The torso, as a shape for clothes to fill.
const TORSO = 'M37 90Q60 78 83 90Q92 112 88 132Q60 146 32 132Q28 112 37 90Z';

/** A filled path / circle / ellipse / line, to keep the drawings below short. */
const p = (d, fill, more = '') => `<path d="${d}" fill="${fill}" ${more}/>`;
const c = (x, y, r, fill, more = '') => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" ${more}/>`;
const e = (x, y, rx, ry, fill, more = '') =>
  `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${fill}" ${more}/>`;
const line = (d, stroke, w = 2, more = '') =>
  `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" ${more}/>`;
const star = (x, y, r, fill) => {
  const pts = Array.from({ length: 10 }, (_, i) => {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const k = i % 2 ? r * 0.45 : r;
    return `${(x + Math.cos(a) * k).toFixed(1)},${(y + Math.sin(a) * k).toFixed(1)}`;
  });
  return `<polygon points="${pts.join(' ')}" fill="${fill}"/>`;
};
/** Wraparound shades: lenses in `lens` with a slanted shine, in a frame. */
const shades = (frame, lens) =>
  p('M31 36H89L86 49Q84 55 75 55H70Q64 55 62 45H58Q56 55 50 55H45Q36 55 34 49Z', frame) +
  p('M35 39H56L54 47Q52 52 47 52H44Q38 52 37 47Z', lens) +
  p('M64 39H85L83 47Q82 52 76 52H73Q68 52 66 47Z', lens) +
  line('M41 48L46 41M70 48L75 41', '#ffffff', 2.4, 'opacity=".75"');
/** Big round-lobed hair: circles [x, y, r] in one colour. */
const curls = (fill, list) => list.map(([x, y, r]) => c(x, y, r, fill)).join('');

/**
 * The outfits. `back` is drawn behind the head (hair), `sleeve` colours the arms (none: bare fur),
 * `rear` the outfit from behind (if not like the sleeves),
 * `cuff` the wrists, `wear` goes on the torso, `face` over the eyes, `head` on top. `lids`: eye shadow.
 */
const LOOKS = {
  aerobics: {
    name: 'Aerobics',
    rear: '#ff2f8e',
    fur: 'honey',
    cuff: '#22d8ff',
    lids: '#22d8ff',
    back: c(60, 6, 11, '#ffd23f') + c(50, 10, 8, '#ffd23f') + c(70, 10, 8, '#ffd23f'),
    wear:
      p(
        'M40 92L48 86Q60 98 72 86L80 92Q90 114 87 131Q74 138 66 139L60 126L54 139Q46 138 33 131Q30 114 40 92Z',
        '#ff2f8e',
      ) + p('M32 112Q60 124 88 112L89 119Q60 131 31 119Z', '#ffd23f'),
    legs: ['#22d8ff', '#ff8ac0'],
    head: p('M25 31Q60 10 95 31L94 23Q60 1 26 23Z', '#ff2f8e') + line('M27 27Q60 6 93 27', '#ffd23f', 2.4),
  },
  rocker: {
    name: 'Hair Metal',
    fur: 'brown',
    sleeve: '#26213f',
    lids: '#a45cff',
    back:
      curls('#ffd86b', [
        [60, 10, 20],
        [36, 16, 17],
        [84, 16, 17],
        [22, 36, 16],
        [98, 36, 16],
        [18, 58, 15],
        [102, 58, 15],
        [21, 78, 13],
        [99, 78, 13],
        [28, 92, 9],
        [92, 92, 9],
      ]) +
      line('M12 60Q14 74 20 86M108 60Q106 74 100 86M24 24Q16 34 14 46M96 24Q104 34 106 46', '#e0a92f', 2.4),
    wear:
      p(TORSO, '#26213f') +
      p('M50 84L60 104L70 84L73 139Q60 142 47 139Z', '#ff2f8e') +
      line('M51 84L46 100L55 108L48 138M69 84L74 100L65 108L72 138', '#c9c3ea', 2) +
      star(60, 118, 7, '#ffd23f'),
    head:
      curls('#ffe798', [
        [46, 14, 11],
        [60, 9, 12],
        [74, 14, 11],
        [34, 24, 8],
        [86, 24, 8],
      ]) +
      p('M26 34Q60 18 94 34L94 28Q60 11 26 28Z', '#e8203f') +
      line('M92 31L104 40M92 31L101 48', '#e8203f', 4),
  },
  hiphop: {
    name: 'Block Party',
    fur: 'cocoa',
    sleeve: '#e8203f',
    wear:
      p(TORSO, '#e8203f') +
      line('M60 84V141', '#ffffff', 3) +
      line('M46 88Q47 111 60 113Q73 111 74 88', '#ffd23f', 4.5) +
      c(60, 118, 8, '#ffd23f') +
      c(60, 118, 5, '#fff3b0'),
    stripe: '#ffffff',
    face: shades('#141021', '#3a2f6b'),
    head:
      p('M34 26Q34 1 60 1Q86 1 86 26Z', '#f5f3ff') +
      p('M34 19H86L98 32Q60 22 22 32Z', '#dcd7f7') +
      p('M34 17H86V22H34Z', '#e8203f'),
  },
  miami: {
    name: 'Miami Nights',
    fur: 'ginger',
    sleeve: '#f7f5ff',
    wear:
      p(TORSO, '#f7f5ff') +
      p('M48 85L60 112L72 85Q60 80 48 85Z', '#2fe0c8') +
      line('M48 85L60 112L72 85M60 112V140', '#b9b2dd', 2) +
      p('M42 88L50 84L60 112L50 104L52 98L44 98Z', '#e4e0f7') +
      p('M78 88L70 84L60 112L70 104L68 98L76 98Z', '#e4e0f7') +
      p('M72 116H81L79 109L76 113L74 109Z', '#ff2f8e'),
    face: shades('#1b1630', '#ff5fa8'),
    head:
      p('M30 27Q32 3 62 3Q92 4 92 28Q84 14 68 15Q44 14 30 27Z', '#5a2f1e') +
      line('M42 14Q58 6 78 10M38 20Q58 9 86 17', '#8a4f30', 2.4),
  },
  arcade: {
    name: 'High Score',
    rear: '#241a55',
    fur: 'brown',
    sleeve: '#5b3df0',
    wear:
      p(TORSO, '#241a55') +
      // A little pixel alien.
      `<g fill="#3dff9a"><path d="M52 102h4v4h8v-4h4v4h4v12h-4v-4h-4v4h-8v-4h-4v4h-4v-12h4z"/></g><g fill="#241a55"><path d="M54 108h3v3h-3zM63 108h3v3h-3z"/></g>` +
      line('M40 128H80', '#ff2f8e', 3),
    head:
      p('M30 27Q30 1 60 1Q90 1 90 27Z', '#ff2f8e') +
      p('M44 26Q44 4 60 3Q76 4 76 26Z', '#ffffff') +
      p('M26 25H88Q104 25 108 33Q70 27 26 31Z', '#22d8ff') +
      star(60, 15, 7, '#ffd23f') +
      line('M20 46Q14 6 42 0', '#141021', 4) +
      e(20, 48, 6, 11, '#ffd23f') +
      e(18, 48, 4, 8, '#141021'),
  },
  popstar: {
    name: 'Pop Star',
    rear: '#8b3df0',
    fur: 'honey',
    cuff: '#141021',
    lids: '#ff5fa8',
    back: curls('#ff8a3d', [
      [40, 12, 17],
      [80, 12, 17],
      [24, 30, 16],
      [96, 30, 16],
      [18, 52, 15],
      [102, 52, 15],
      [22, 74, 13],
      [98, 74, 13],
    ]),
    wear:
      p('M40 93Q60 101 80 93Q90 114 87 124H33Q30 114 40 93Z', '#8b3df0') +
      p(
        'M31 121Q60 130 89 121L98 138Q92 133 86 141Q79 134 72 143Q66 136 60 144Q54 136 48 143Q41 134 34 141Q28 133 22 138Z',
        '#ff5fa8',
      ) +
      line('M44 87Q60 104 76 87M40 91Q60 113 80 91', '#f5f3ff', 2.6, 'stroke-dasharray=".1 4.6"'),
    head:
      curls('#ffa45e', [
        [44, 12, 9],
        [57, 9, 9],
      ]) +
      p('M74 16L54 2Q48 14 55 27ZM74 16L95 1Q102 14 95 28Z', '#ff2f8e') +
      c(74, 16, 6, '#ffd23f') +
      line('M58 9L66 14M59 21L66 17M91 9L82 14M91 22L82 18', '#b80f5c', 2) +
      star(35, 57, 5, '#ffd23f'),
  },
  punk: {
    name: 'Punk',
    fur: 'ginger',
    sleeve: '#1d1a2e',
    lids: '#3dff9a',
    back:
      p('M42 24L36 0L48 9L50 -10L58 5L64 -12L69 5L80 -8L78 10L90 2L80 25Z', '#3dff9a') +
      p('M50 22L50 2L58 13L64 0L68 14L77 5L72 24Z', '#c6ff5e'),
    wear:
      p(TORSO, '#1d1a2e') +
      p('M49 84L60 98L71 84L72 139Q60 142 48 139Z', '#f5f3ff') +
      p('M48 108H72V115H48ZM48 123H72V130H48Z', '#e8203f') +
      line('M48 85V139M72 85V139', '#c9c3ea', 2, 'stroke-dasharray=".1 6"') +
      p('M41 86Q60 97 79 86L80 92Q60 104 40 92Z', '#1d1a2e') +
      [44, 52, 60, 68, 76]
        .map((x, i) => p(`M${x - 3} ${[91, 95, 96, 95, 91][i]}h6l-3 -7z`, '#dfe6fb'))
        .join('') +
      line('M80 104L84 110M84 104L80 110', '#ffd23f', 2.4),
    face: line('M72 34L80 31', INK, 3) + c(90, 30, 2.4, 'none', 'stroke="#ffd23f" stroke-width="2"'),
  },
  newwave: {
    name: 'New Wave',
    fur: 'cocoa',
    sleeve: '#3a8dff',
    lids: '#ff2f8e',
    wear:
      p(TORSO, '#3a8dff') +
      p('M49 84L60 116L71 84Q60 80 49 84Z', '#f5f3ff') +
      p('M57 91H63L62 97L65 121L60 128L55 121L58 97Z', '#ff2f8e') +
      p('M42 88L50 84L60 116L48 106L50 99L42 99Z', '#1d5fd0') +
      p('M78 88L70 84L60 116L72 106L70 99L78 99Z', '#1d5fd0') +
      line('M60 118V141', '#1d5fd0', 2) +
      c(77, 113, 4, '#ffd23f'),
    head:
      p('M28 30Q24 2 58 0Q96 -4 94 24Q84 14 76 16Q56 18 41 51Q36 58 29 55Q34 44 28 30Z', '#1b1630') +
      line('M36 44Q44 20 70 9M32 34Q38 14 62 6', '#8b5cf6', 2.6),
  },
  skater: {
    name: 'Skater',
    fur: 'honey',
    sleeve: '#ff8a1f',
    cuff: '#1b1630',
    back: p('M24 44Q14 66 24 80L34 70V40ZM96 44Q106 66 96 80L86 70V40Z', '#f7e08a'),
    wear:
      p(TORSO, '#ff8a1f') +
      p('M31 106Q60 116 89 106L89 122Q60 134 31 122Z', '#ffd23f') +
      line('M44 116L52 108L58 122L66 110L72 121L78 112', '#e8203f', 3.4),
    head:
      p('M24 32Q22 -2 60 -2Q98 -2 96 32Q60 20 24 32Z', '#14c7b0') +
      p(
        'M42 6Q50 2 49 14Q48 21 43 19Q38 14 42 6ZM60 3Q66 3 65 13Q64 20 60 20Q56 20 55 13Q54 3 60 3ZM78 6Q82 14 77 19Q72 21 71 14Q70 2 78 6Z',
        '#0a6b66',
      ) +
      line('M27 32Q26 66 48 82M93 32Q94 66 72 82', '#1b1630', 2.6),
    bandage: true,
  },
  varsity: {
    name: 'Homecoming',
    rear: '#1f47c9',
    fur: 'brown',
    sleeve: '#ffe9a8',
    wear:
      p(TORSO, '#1f47c9') +
      p('M50 84L60 97L70 84L70 86L62 141H58L50 86Z', '#f5f3ff') +
      line('M60 98V140', '#ffd23f', 2.6, 'stroke-dasharray=".1 8"') +
      `<text x="75" y="119" font-family="Orbitron, sans-serif" font-weight="900" font-size="17" text-anchor="middle" fill="#ffd23f">R</text>` +
      p('M32 129Q60 143 88 129L88 135Q60 149 32 135Z', '#ffd23f'),
    head:
      p('M30 28Q28 8 48 4Q62 -8 84 2Q98 10 92 28Q82 15 72 18Q60 24 50 17Q38 16 30 28Z', '#e0a03c') +
      line('M50 12Q64 0 82 9M44 14Q46 6 56 4', '#f8d27a', 2.6),
  },
  roller: {
    name: 'Roller Disco',
    fur: 'ginger',
    sleeve: '#ffd23f',
    lids: '#22d8ff',
    back: curls('#4a2318', [
      [60, 6, 23],
      [34, 12, 20],
      [86, 12, 20],
      [20, 34, 19],
      [100, 34, 19],
      [19, 58, 16],
      [101, 58, 16],
    ]),
    wear:
      p(TORSO, '#ffd23f') +
      p('M46 86Q60 118 74 86Q60 80 46 86Z', '#ecc79b') +
      p('M46 86L32 92L42 108L60 116ZM74 86L88 92L78 108L60 116Z', '#ff8a1f') +
      star(44, 124, 5, '#ff2f8e') +
      star(76, 124, 5, '#22d8ff') +
      star(60, 130, 5, '#8b3df0'),
    face:
      star(45, 45, 15, '#ff2f8e') +
      star(75, 45, 15, '#ff2f8e') +
      star(45, 45, 10, '#5a1140') +
      star(75, 45, 10, '#5a1140') +
      line('M42 47L46 41M72 47L76 41', '#ffffff', 2),
    head:
      curls('#5f3020', [
        [42, 10, 9],
        [60, 5, 10],
        [78, 10, 9],
      ]) + p('M26 27Q60 9 94 27L94 21Q60 1 26 21Z', '#22d8ff'),
    skates: true,
  },
  memphis: {
    name: 'Memphis',
    rear: '#f5f3ff',
    fur: 'cocoa',
    sleeve: '#2fe0c8',
    cuff: '#ff2f8e',
    lids: '#ffd23f',
    back: curls('#ff5fa8', [
      [98, 14, 13],
      [107, 28, 12],
      [109, 44, 10],
      [105, 58, 7],
    ]),
    wear:
      p(TORSO, '#f5f3ff') +
      p('M40 100L50 98L46 108ZM74 126L84 122L82 133Z', '#ff2f8e') +
      c(74, 101, 5, '#22d8ff') +
      c(44, 126, 5, '#ffd23f') +
      line('M54 106L58 110L62 106L66 110M54 130L58 126L62 130L66 126', '#1b1630', 2.6) +
      line('M36 116H46M66 118L74 112', '#8b3df0', 3.4) +
      p('M42 87Q60 99 78 87L80 92Q60 105 40 92Z', '#2fe0c8'),
    head:
      p('M27 31Q26 2 60 1Q94 2 94 28Q78 12 62 20Q42 28 27 31Z', '#ff5fa8') +
      line('M38 22Q54 8 84 12M36 14Q52 4 74 6', '#ff9cc9', 2.6) +
      c(92, 17, 5.5, '#ffd23f') +
      p('M22 62L28 72L16 72Z', '#22d8ff') +
      c(100, 68, 5, '#ffd23f'),
  },
  robot: {
    name: 'Computer',
    fur: 'steel',
    sleeve: '#7c88b8',
    wear:
      p(TORSO, '#7c88b8') +
      p('M42 98H78V126Q60 132 42 126Z', '#141a38') +
      line('M46 106H56M46 113H64M46 120H52', '#3dff9a', 3) +
      c(71, 106, 3, '#ff2f8e') +
      c(71, 119, 3, '#ffd23f'),
    face:
      p('M29 35Q60 29 91 35V53Q60 59 29 53Z', '#141a38') +
      p('M40 40h10v9h-10zM70 40h10v9h-10z', '#3dff9a') +
      line('M34 38L44 37', '#ffffff', 2, 'opacity=".7"'),
    head:
      line('M60 16V0', '#6f7aa8', 4) +
      c(60, -2, 6, '#ff2f8e') +
      c(58, -4, 2, '#ffffff') +
      line('M36 24Q60 13 84 24', '#6f7aa8', 2.4),
  },
};

/** The beaver itself, dressed in look `L` (see LOOKS); with `dance`, also its back view, for
 * the shake. Arms and tail are groups, so they can dance. */
function body(L, dance = false) {
  const [fur, dark, light] = FUR[L.fur];
  const arm = L.sleeve ?? fur;
  /** One arm, drawn on the left (the right one is it mirrored), waving from the shoulder. */
  const limb = (cls) =>
    `<g class="${cls}"><path d="M39 94Q22 102 24 122" fill="none" stroke="${arm}" stroke-width="13" stroke-linecap="round"/>` +
    (L.stripe ? line('M35 94Q20 103 20 120', L.stripe, 2.4) : '') +
    (L.cuff ? line('M18 118L30 119', L.cuff, 6) : '') +
    c(24, 126, 7, fur) +
    line('M21 129V132M25 130V133', dark, 1.6) +
    '</g>';
  const foot = (x) =>
    (L.legs
      ? p(`M${x - 9} 131H${x + 9}V141H${x - 9}Z`, L.legs[0]) + line(`M${x - 8} 136H${x + 8}`, L.legs[1], 2.4)
      : '') +
    (L.skates
      ? p(`M${x - 11} 132H${x + 8}Q${x + 14} 138 ${x + 13} 144H${x - 12}Z`, '#f5f3ff') +
        c(x - 7, 147, 4, '#ff2f8e') +
        c(x + 8, 147, 4, '#ff2f8e')
      : e(x, 144, 13, 6.5, dark) + line(`M${x - 5} 143V146M${x + 1} 143V146`, fur, 1.6));
  const eye = (x) =>
    e(x, 45, 6.2, 7.2, INK) +
    c(x + 2, 42, 2.5, '#fff') +
    c(x - 2, 48, 1.3, '#fff') +
    (L.lids
      ? p(`M${x - 8} 42Q${x} 33 ${x + 8} 42Q${x} 38 ${x - 8} 42Z`, L.lids) +
        line(x < 60 ? `M${x - 7} 42L${x - 11} 38` : `M${x + 7} 42L${x + 11} 38`, INK, 1.8)
      : '');
  // Turned around (the head looks back over its shoulder): the back of the outfit, and the rump with
  // the big flat tail on it, which do the shaking. Shown only during that part of the routine.
  const suit = L.rear ?? L.sleeve ?? fur;
  const rear = !dance
    ? ''
    : `<g class="b-rear">${p(TORSO, suit)}${line('M60 92V112', '#00000030', 2)}` +
      `<g class="b-rump">${e(41, 124, 25, 21, suit)}${e(79, 124, 25, 21, suit)}` +
      // Seams, back pockets and a shine, so it reads on any colour.
      `${line('M60 112V142', '#00000055', 2.6)}${line('M32 118H47V127L39.5 132L32 127ZM73 118H88V127L80.5 132L73 127Z', '#ffd23f', 2.2)}` +
      `${line('M24 114Q30 105 41 105M96 114Q90 105 79 105', '#ffffff', 3, 'opacity=".45"')}` +
      `<g class="b-paddle">${e(60, 134, 13, 21, dark)}${line('M50 124L70 138M48 132L68 147M70 124L50 138M72 132L52 147', '#00000038', 1.8)}</g></g></g>`;
  return (
    `<g class="b-front"><g class="b-tail">${e(97, 120, 12, 23, dark, 'transform="rotate(28 97 120)"')}${line('M92 108L108 116M88 117L106 126M85 126L101 135M104 104L88 134M110 112L94 140', '#00000030', 1.6)}</g></g>` +
    `<g class="b-foot">${foot(45)}</g><g class="b-foot2">${foot(75)}</g><g class="b-top">` +
    p(TORSO, fur) +
    e(60, 116, 19, 21, light) +
    L.wear +
    rear +
    limb('b-arm') +
    `<g transform="matrix(-1 0 0 1 120 0)">${limb('b-arm b-arm2')}</g>` +
    `<g class="b-head">${L.back ?? ''}` +
    c(28, 24, 10, fur) +
    c(92, 24, 10, fur) +
    c(28, 25, 5.5, '#f19a9a') +
    c(92, 25, 5.5, '#f19a9a') +
    p('M60 12Q99 12 98 50Q97 85 60 85Q23 85 22 50Q21 12 60 12Z', fur) +
    p('M22 52Q23 85 60 85Q97 85 98 52Q92 76 60 77Q28 76 22 52Z', dark, 'opacity=".45"') +
    eye(43) +
    eye(77) +
    c(31, 60, 6, '#ff7d9c', 'opacity=".6"') +
    c(89, 60, 6, '#ff7d9c', 'opacity=".6"') +
    p('M53 66H67V78Q67 80 65 80H55Q53 80 53 78Z', '#fffdf2') +
    line('M60 68V79', '#d8cfb8', 1.4) +
    e(51, 62, 11.5, 8.5, light) +
    e(69, 62, 11.5, 8.5, light) +
    p('M52 53Q60 49 68 53Q68 60 60 62Q52 60 52 53Z', INK) +
    e(57, 54, 2.4, 1.3, '#ffffff', 'opacity=".7"') +
    line('M46 65h.1M50 67h.1M74 65h.1M70 67h.1', dark, 1.8) +
    (L.bandage ? line('M82 66L91 61', '#ffe3c2', 6) + line('M85 64.500h.1M88 63h.1', '#c08a5a', 1.4) : '') +
    `${L.face ?? ''}${L.head ?? ''}</g></g>`
  );
}

/** An avatar's name in words, e.g. "Roller Disco". */
export const beaverName = (id) => (LOOKS[id] ?? LOOKS[AVATARS[0]]).name;

/**
 * The drawing of avatar `id` as an element. `full`: head to toe; otherwise head and shoulders (to
 * go in a round frame). `dance`: it does its whole
 * routine (styles.css).
 */
export function beaver(id, { full = false, dance = false } = {}) {
  const look = LOOKS[id] ?? LOOKS[AVATARS[0]];
  const el = h('span', {
    class: `beaver${full ? ' full' : ''}${dance ? ' dance' : ''}`,
    'aria-hidden': 'true',
  });
  // Only this module's own drawings go in as markup.
  el.innerHTML = `<svg viewBox="${full ? '-2 -16 124 170' : '4 -13 112 112'}">${body(look, dance)}</svg>`;
  return el;
}

/**
 * The picker: every beaver, the current one marked. Choosing one saves it (it syncs like the
 * settings) and calls `onPick(id)`.
 */
export function avatarSheet(onPick) {
  const list = h('div', { class: 'beavers', role: 'radiogroup', 'aria-label': 'Your beaver' });
  const buttons = AVATARS.map((id) =>
    h(
      'button',
      {
        type: 'button',
        class: 'beaverpick',
        role: 'radio',
        'aria-checked': String(id === savedAvatar()),
        onclick: () => {
          setPref('avatar', id);
          for (const [i, b] of buttons.entries()) b.setAttribute('aria-checked', String(AVATARS[i] === id));
          onPick?.(id);
        },
      },
      beaver(id, { full: true }),
      h('span', {}, beaverName(id)),
    ),
  );
  list.append(...buttons);
  return sheet('Pick your beaver', list, { cls: 'wide' });
}

export { BOT_AVATAR };
