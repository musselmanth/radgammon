// The 3D layer over the board, drawn with three.js (WebGL) and loaded on demand by gfx.js: the
// dice, the checkers and the doubling cube, with real lighting and soft shadows on the board.
// Also the board's raised parts: its rim, the bar and the bear-off trays' walls. The rest of the
// board (points, highlights, the trays' floors) stays as plain DOM/CSS underneath.
//
// The page layout still decides where everything is: board.js draws its checkers, cube and dice
// slots as usual, and with WebGL they're invisible stand-ins (see `body.gl3d` in styles.css). Each
// frame reads their positions and draws the 3D objects there. One world unit is one CSS pixel,
// the board is at z = 0 and the camera looks straight down at it. Frames are only drawn when
// something changes or moves (gfx.redraw, a throw in the air, the cube settling).
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import * as sound from './sound.js';
import { theme } from './themes.js';
import {
  SIDES,
  shellGeometry,
  innerGeometry,
  throwDice,
  poseAt,
  addSlide,
  STEPS_PER_SECOND,
} from './dice3d.js';

// The doubling cube's sides, in three.js BoxGeometry's side order: +x, -x, +y, -y, +z, -z (+z faces
// the viewer). 64 shows while nobody owns it.
const CUBE_SIDES = [2, 4, 8, 16, 64, 32];
// Rotations [x, y] (radians) that turn each side (in that order) towards the viewer.
const SIDE_UP = [
  [0, -Math.PI / 2],
  [0, Math.PI / 2],
  [Math.PI / 2, 0],
  [-Math.PI / 2, 0],
  [0, 0],
  [0, Math.PI],
];
// Seat colours come from the colour theme (themes.js): checkers, dice tints and the frame.
const CHECKER_THICKNESS = 0.2; // of its diameter

/** The orientation that turns side i (in BoxGeometry order) up, turned `yaw` radians on the board. */
function sideUp(i, yaw = 0) {
  const [x, y] = SIDE_UP[i];
  const face = new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, 0, 'XYZ'));
  return new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), yaw).multiply(face);
}

// ---- Shared resources (made once) ----

let res = null;

/** A square canvas texture drawn by `draw(ctx, size)`. */
function canvasTexture(draw, color) {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.redraw = () => {
    draw(c.getContext('2d'), size);
    t.needsUpdate = true;
  };
  // Mobile browsers can wipe a 2D canvas while the app is in the background; a texture uploaded
  // from it then is blank (the cube turned into a faint see-through box). Draw it again when the
  // browser gives the canvas back.
  c.addEventListener('contextrestored', () => {
    t.redraw();
    for (const sc of allScenes) sc.request();
  });
  return t;
}

/** A doubling-cube side: yellow with the number in Orbitron (redrawn once the font has loaded). */
const cubeFace = (n) =>
  canvasTexture((ctx, size) => {
    ctx.fillStyle = '#ffd23f';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#2a1a00';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 ${n >= 10 ? 104 : 128}px Orbitron, 'Space Grotesk', sans-serif`;
    ctx.fillText(String(n), size / 2, size / 2 + 6);
  }, true);

/**
 * A checker's shape: a disc with a rounded rim and a groove ring on top, like a real one. Unit
 * diameter, lying on the board (z = 0 at the bottom).
 */
function checkerGeometry() {
  const T = CHECKER_THICKNESS;
  const pts = [new THREE.Vector2(0, T), new THREE.Vector2(0.3, T)];
  // The groove: a shallow ring cut into the top.
  pts.push(
    new THREE.Vector2(0.32, T - 0.018),
    new THREE.Vector2(0.345, T - 0.018),
    new THREE.Vector2(0.365, T),
  );
  pts.push(new THREE.Vector2(0.44, T));
  // The rounded rim, top to bottom.
  const r = 0.06;
  for (let k = 0; k <= 6; k++) {
    const a = (Math.PI / 2) * (k / 6);
    pts.push(new THREE.Vector2(0.5 - r + Math.sin(a) * r, T - r + Math.cos(a) * r));
  }
  for (let k = 0; k <= 6; k++) {
    const a = (Math.PI / 2) * (k / 6);
    pts.push(new THREE.Vector2(0.5 - r + Math.cos(a) * r, r - Math.sin(a) * r));
  }
  pts.push(new THREE.Vector2(0, 0));
  const g = new THREE.LatheGeometry(pts.reverse(), 48);
  g.rotateX(Math.PI / 2); // the lathe turns around y; stand it on the board (z up)
  return g;
}

/** Make the shared textures, geometries and materials. */
function resources() {
  if (res) return res;
  const cubeMaps = CUBE_SIDES.map(cubeFace);
  // The cube's numbers use Orbitron: redraw them once it's ready.
  const redrawCube = () => {
    for (const t of cubeMaps) t.redraw();
    for (const sc of allScenes) sc.request();
  };
  document.fonts?.load("900 100px 'Orbitron'").then(redrawCube);
  // Coming back to the app: the faces may have been wiped meanwhile (see canvasTexture), and not
  // every browser says so with 'contextrestored'. Six small canvases: cheap to draw again.
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && redrawCube());
  // Deep, saturated acrylic lit from within by the theme's glow colour (not pastel candy).
  const checkerMat = (faded) =>
    new THREE.MeshPhysicalMaterial({
      emissiveIntensity: 0.2,
      envMapIntensity: 0.22, // strong reflections wash the colour out to pastel
      roughness: 0.25,
      metalness: 0,
      clearcoat: 1,
      clearcoatRoughness: 0.06,
      transparent: faded,
      opacity: faded ? 0.25 : 1,
    });
  res = {
    dieShell: shellGeometry(),
    dieInner: innerGeometry(),
    cubeMaps,
    checkerGeo: checkerGeometry(),
    // per seat: normal, faded (picked up and being dragged elsewhere), glowing (picked up)
    checkerMats: [0, 1].map(() => {
      const glow = checkerMat(false);
      glow.emissiveIntensity = 0.7;
      return [checkerMat(false), checkerMat(true), glow];
    }),
    // satin, not glossy: seen from above, long flat tops would mirror the light and go silver
    frameMat: new THREE.MeshPhysicalMaterial({
      roughness: 0.6,
      clearcoat: 0.25,
      clearcoatRoughness: 0.5,
      envMapIntensity: 0.3,
    }),
  };
  recolour();
  return res;
}

/** Colour the shared materials for the theme, and the dice; redraw every board. */
function recolour() {
  const t = theme();
  res.checkerMats.forEach((mats, seat) => {
    for (const m of mats) {
      // Darker than the theme's body colour: under the bright board lights, tone mapping fades
      // bright saturated colours towards white (pastel); dimmer bodies stay deep and saturated.
      m.color.set(t.checkers[seat].body).multiplyScalar(0.55);
      m.emissive.set(t.checkers[seat].glow);
    }
  });
  res.frameMat.color.set(t.frame);
  for (const sc of allScenes) {
    for (const d of sc.dice) d.recolour();
    sc.request();
  }
}
window.addEventListener('radgammon:theme', () => res && recolour());

// ---- One scene per board ----

const scenes = new WeakMap(); // board element -> scene
const allScenes = new Set();

/** The 3D scene over a board: renderer, camera, lights, shadow-catching ground, checkers, cube. */
function sceneFor(board) {
  let sc = scenes.get(board);
  if (sc) return sc;
  const had = !!res;
  const R = resources();
  // A new board uploads the cube faces again: draw them fresh in case they were wiped since.
  if (had) for (const t of R.cubeMaps) t.redraw();

  const canvas = document.createElement('canvas');
  canvas.className = 'gl-layer';
  canvas.setAttribute('aria-hidden', 'true');
  board.insertBefore(canvas, board.querySelector('.mid'));

  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap; // softened with shadow.radius below
  // Neutral keeps the neon hues (ACES washes hot pink and cyan out to pastels).
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.55;

  const camera = new THREE.PerspectiveCamera(30, 1, 1, 10000);
  // The key light, up and to the left, casting soft shadows down-right.
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.5;
  sun.shadow.radius = 5;
  scene.add(sun, sun.target);
  // The ground (the board's surface) only shows the shadows.
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.ShadowMaterial({ color: 0x05010f, opacity: 0.5 }),
  );
  ground.receiveShadow = true;
  scene.add(ground);

  sc = {
    board,
    canvas,
    renderer,
    scene,
    camera,
    dice: new Set(),
    throws: new Map(), // tray element -> throws asked for this frame
    diceBySlot: new WeakMap(), // die slot element -> its 3D die
    width: 0,
    height: 0,
    raf: 0,
  };
  const checkers = []; // pool of checker meshes, reused every frame
  const cube = makeCube(scene, R, () => sc.barHeight);
  const frameGroup = new THREE.Group();
  scene.add(frameGroup);
  sc.barHeight = 0;

  /**
   * The board's frame, from the page layout: one piece, like a real board's, so the rim, the bar
   * and the bear-off trays' walls join without seams. It's the board's outline with four holes cut
   * out (the two playing areas and the two trays), raised with a rounded bevel on every edge.
   * Checkers on the bar and the cube sit on top of it; it casts shadows onto the board.
   */
  function buildFrame(box) {
    for (const m of frameGroup.children) m.geometry.dispose();
    frameGroup.clear();
    const bars = [...board.querySelectorAll('.bar')].map((e) => e.getBoundingClientRect());
    const trays = [...board.querySelectorAll('.tray')].map((e) => e.getBoundingClientRect());
    if (!bars.length || trays.length < 2) return;
    const col = bars[0].width;
    const height = col * 0.3;
    // The rim: the board's padding, thicker at the top and bottom (the destination badges sit there).
    const css = getComputedStyle(board);
    const pad = parseFloat(css.paddingLeft) || col * 0.3;
    const padY = parseFloat(css.paddingTop) || pad;
    // The wall between the points and the trays: the trays' left margin (styles.css), so each
    // tray's opening is exactly its box on the page (where the bear-off highlight is drawn).
    const trayEl = board.querySelector('.tray');
    const wall = parseFloat(getComputedStyle(trayEl).marginLeft) || trays[0].width * 0.1;
    const bevel = Math.min(pad, wall) * 0.45; // the rounding on every edge
    const barL = bars[0].left;
    const barR = bars[0].right;
    const top = box.top + padY;
    const bottom = box.bottom - padY;
    const trayL = trays[0].left - wall; // where the tray column starts

    // In world units (y up). The bevel grows the outline outwards (and the holes inwards) by
    // `bevel`, so draw the outline that much smaller and the holes that much bigger.
    const X = (sx) => sx - box.left - box.width / 2;
    const Y = (sy) => -(sy - box.top - box.height / 2);
    /** A rounded rectangle from screen (l, t) to (r, b), grown by `grow`, as a path. */
    const rect = (path, l, t, r, b, grow, radius) => {
      const x0 = X(l) - grow;
      const x1 = X(r) + grow;
      const y0 = Y(b) - grow;
      const y1 = Y(t) + grow;
      const k = Math.max(0.01, Math.min(radius, (x1 - x0) / 2, (y1 - y0) / 2));
      path.moveTo(x0 + k, y0);
      path.lineTo(x1 - k, y0);
      path.quadraticCurveTo(x1, y0, x1, y0 + k);
      path.lineTo(x1, y1 - k);
      path.quadraticCurveTo(x1, y1, x1 - k, y1);
      path.lineTo(x0 + k, y1);
      path.quadraticCurveTo(x0, y1, x0, y1 - k);
      path.lineTo(x0, y0 + k);
      path.quadraticCurveTo(x0, y0, x0 + k, y0);
      return path;
    };
    const outline = rect(new THREE.Shape(), box.left, box.top, box.right, box.bottom, -bevel, pad);
    const hole = (l, t, r, b) => outline.holes.push(rect(new THREE.Path(), l, t, r, b, bevel, bevel * 0.5));
    hole(box.left + pad, top, barL, bottom); // left playing area
    hole(barR, top, trayL, bottom); // right playing area
    for (const r of trays) hole(trayL + wall, r.top, box.right - pad, r.bottom); // the trays

    const geometry = new THREE.ExtrudeGeometry(outline, {
      depth: Math.max(0.1, height - 2 * bevel),
      bevelEnabled: true,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 6,
      curveSegments: 10,
    });
    const m = new THREE.Mesh(geometry, R.frameMat);
    m.position.z = bevel; // the extrusion starts `bevel` below its base: stand it on the board
    m.castShadow = true;
    m.receiveShadow = true;
    frameGroup.add(m);
    sc.barHeight = height;
  }

  /** Fit the renderer and camera to the board: z = 0 is the board, 1 unit = 1 CSS pixel. */
  sc.resize = () => {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    sc.width = w;
    sc.height = h;
    renderer.setSize(w, h, false);
    const dist = w * 1.6; // far enough to look as if seen from above, near enough for some depth
    camera.aspect = w / h;
    camera.fov = (2 * Math.atan(h / 2 / dist) * 180) / Math.PI;
    camera.position.set(0, 0, dist);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    sun.position.set(-w * 0.35, h * 0.5, w * 1.2);
    const sh = sun.shadow.camera;
    Object.assign(sh, { left: -w, right: w, top: h, bottom: -h, near: 1, far: w * 4 });
    sh.updateProjectionMatrix();
    ground.scale.set(w * 2, h * 2, 1);
    sc.skipSlides = true; // everything moved because the board resized: don't slide it all
    sc.frameDirty = true;
    sc.request();
  };

  /** Draw a frame soon (once, however many times it's asked for before then). */
  sc.request = () => {
    if (!sc.raf) sc.raf = requestAnimationFrame(frame);
  };

  /** Where an element's centre is in world units (y up, origin at the canvas centre). */
  sc.toWorld = (r, box) => [
    r.left + r.width / 2 - box.left - box.width / 2,
    -(r.top + r.height / 2 - box.top - box.height / 2),
  ];

  /** Place everything where the page has laid it out, and render. Keeps going while things move. */
  function frame(now) {
    sc.raf = 0;
    if (!board.isConnected) return;
    if (!sc.width) sc.resize();
    const box = canvas.getBoundingClientRect();
    if (sc.frameDirty || !frameGroup.children.length) {
      buildFrame(box);
      sc.frameDirty = false;
    }
    throwPending(now, box);
    let moving = placeCheckers(box);
    moving = cube.place(board, box, sc.toWorld) || moving;
    for (const d of sc.dice) moving = d.place(now, box) || moving;
    renderer.render(scene, camera);
    if (moving) sc.request();
  }

  /**
   * Run the throws asked for since the last frame, per tray (one player's dice):
   *  - dice thrown in this half of the board are thrown together, so they can knock into each other
   *    (and off the frame and the checkers);
   *  - on the first turn, the other player's opening die comes over to sit beside this tray's first
   *    die: thrown on its own half first if it was only just rolled, then slid across.
   * Tracks are recorded in die-lengths around the middle of the tray's half of the board.
   */
  function throwPending(now, box) {
    for (const [tray, list] of sc.throws) {
      const halfEl = tray.closest('.mid');
      if (!halfEl) continue;
      const half = halfEl.getBoundingClientRect();
      const [hx, hy] = sc.toWorld(half, box);
      const s = list.map((t) => t.die.slot.getBoundingClientRect().width).find((w) => w) || sc.dieSize || 40;
      sc.dieSize = s;
      /**
       * The throwing area over the half `h`, in this tray's frame: the whole half of the board,
       * so its walls are the real frame (the bar, the rim, the tray's wall).
       */
      const pad = parseFloat(getComputedStyle(board).paddingLeft) || 0;
      // The band across the middle between the points' tips: the dice stay in it, off the points.
      const tips = (sel, edge) =>
        [...board.querySelectorAll(sel)].map((t) => t.getBoundingClientRect()[edge]);
      const yOf = (clientY) => (-(clientY - box.top - box.height / 2) - hy) / s;
      const topTips = Math.max(...tips('.point.top .tri', 'bottom'));
      const bottomTips = Math.min(...tips('.point.bottom .tri', 'top'));
      // (Not when there's no move to make: nothing to keep clear, so they land anywhere.)
      const band =
        isFinite(topTips) && isFinite(bottomTips) && !list.some((t) => t.free)
          ? { y0: yOf(bottomTips), y1: yOf(topTips) }
          : null;
      const arenaFor = (h) => {
        const [cx] = sc.toWorld(h, box);
        const ox = (cx - hx) / s;
        const hw = h.width / 2 / s;
        const top = (box.height / 2 - pad - hy) / s; // the board's playing area, top and bottom
        const bottom = (-box.height / 2 + pad - hy) / s;
        return { x0: ox - hw, x1: ox + hw, y0: bottom, y1: top, band };
      };
      const obstacles = sc.obstacles(hx, hy, s);
      let steps = 0;
      const thrown = list.filter((t) => t.kind === 'throw');
      if (thrown.length) {
        const sim = throwDice(
          thrown.map((t) => t.value),
          arenaFor(half),
          thrown[0].dir,
          obstacles,
        );
        thrown.forEach((t, i) => (t.track = sim.tracks[i]));
        steps = sim.steps;
        // Where and when the dice come to rest (for the doubles celebration).
        const ends = sim.tracks.map((t) => [t.pos.at(-3), t.pos.at(-2)]);
        const mx = ends.reduce((a, e) => a + e[0], 0) / ends.length;
        const my = ends.reduce((a, e) => a + e[1], 0) / ends.length;
        announce('dice', { x: hx + mx * s, y: hy + my * s }, (steps / STEPS_PER_SECOND) * 800, {
          values: thrown.map((t) => t.value),
          mine: !!tray.closest('.mid.right'),
        });
      }
      for (const t of list.filter((x) => x.kind === 'throwSlide')) {
        const other = t.from.die.slot.closest('.mid')?.getBoundingClientRect() ?? half;
        t.track = throwDice([t.value], arenaFor(other), t.from.dir, obstacles).tracks[0];
      }
      // Then each die slides quickly to its own slot (beside the buttons in the middle of this
      // half), so the numbers are easy to read and never under a button. A
      // die thrown on the other half first (the opening roll) is slid across the same way; one
      // already resting there is too. Not when there's no move to make (`free`): they stay where
      // they land, the slid-in die beside the first.
      const free = list.some((t) => t.free);
      const slotAt = (t) => {
        const r = t.die.slot.getBoundingClientRect();
        if (free || !r.width) return null;
        const [x, y] = sc.toWorld(r, box);
        return { x: (x - hx) / s, y: (y - hy) / s };
      };
      // Where this tray's first die ends up, for a slid-in die with no slot to go to.
      const first = sc.diceBySlot.get(tray.querySelector('.die'));
      const firstEntry = list.find((t) => t.die === first && t.track);
      const anchor = firstEntry
        ? { x: firstEntry.track.pos.at(-3), y: firstEntry.track.pos.at(-2) }
        : (first?.localPose(hx, hy, s)?.pos ?? { x: 0, y: 0 });
      const beside = { x: anchor.x + (anchor.x > 0 ? -1.3 : 1.3), y: anchor.y + (Math.random() - 0.5) * 0.3 };
      list.forEach((t, i) => {
        const slot = slotAt(t);
        const target = slot ?? beside;
        const lift = 0.6 + i * 0.7; // the second rides higher, so two dice crossing don't meet
        if (t.kind === 'throw') {
          if (slot && t.track) t.track = addSlide(t.track, { ...slot, hold: 4, lift, soft: true });
        } else if (t.kind === 'throwSlide') {
          t.track = addSlide(t.track, { ...target, hold: 12, lift });
        } else {
          // From where the other die is; if it's still tumbling, it finishes first (and shows its
          // real value) before sliding over.
          const rest = t.from.die.remainder(hx, hy, s, now);
          const start = rest ? null : t.from.die.localPose(hx, hy, s);
          const hold = Math.max(6, steps + 6 - (rest ? rest.pos.length / 3 : 0));
          t.track = rest
            ? addSlide(rest, { ...target, hold, lift })
            : start
              ? addSlide(null, { start, ...target, hold, lift })
              : null;
          t.from.die.hide(); // its own slot is gone: this die takes over drawing it
        }
        if (t.track) t.track.toSlot = !!slot;
      });
      // Its sounds, panned by where on the board each impact happens.
      const panOf = (track) => (step) => {
        const k = Math.min(step, track.pos.length / 3 - 1) * 3;
        return Math.max(-1, Math.min(1, (hx + track.pos[k] * s) / (box.width / 2))) * 0.8;
      };
      for (const t of list) {
        if (!t.track) continue;
        t.die.play(t.track, now);
        sound.diceTrack(t.track, panOf(t.track), STEPS_PER_SECOND);
      }
    }
    sc.throws.clear();
  }

  // ---- Checkers ----
  // Each frame reads the board's checkers (on points and the bar), the bear-off tray's slabs (drawn
  // as checkers standing on edge, as in a real tray) and the one being dragged. Each time board.js
  // redraws, the ones that moved slide to their new place: moves, hits to the bar, bearing off
  // (turning up onto their edge into the tray) and undo.
  let before = null; // last frame's checkers: { el, seat, pose, shown, ... }
  const seen = new WeakSet(); // checker elements already measured (new ones mean a redraw)
  const slides = new WeakMap(); // checker element -> { from: pose, start, dur, lift }
  const FLAT = new THREE.Quaternion();
  const ON_EDGE = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);

  /** How long a slide over `dist` pixels takes, in ms: quick, a bit longer for long moves. */
  const slideTime = (dist) => Math.min(380, Math.max(170, 140 + dist * 0.35));
  const ease = (t) => 1 - Math.pow(1 - t, 3);

  /** Where a checker element belongs: { x, y, z, q } (q its orientation), and its size. */
  function poseOf(el, r, box, ghost) {
    const [x, y] = sc.toWorld(r, box);
    if (el.classList.contains('slab')) {
      // Borne off: standing on its edge in the tray (the lathe's axis turned along the board).
      const d = sc.checkerSize || r.width * 1.15;
      return { size: d, x, y: y + (CHECKER_THICKNESS * d) / 2, z: d / 2, q: ON_EDGE, edge: true };
    }
    // A checker in an upper layer of a tall stack (board.js) lies on the ones below.
    const layer = Number(el.dataset.layer) || 0;
    const z = ghost ? r.width * 0.9 : el.closest('.bar') ? sc.barHeight : layer * CHECKER_THICKNESS * r.width;
    // `stacked`: it lands on other checkers (for the sound); `bar`: it's on the bar.
    const stacked = !!el.previousElementSibling && !ghost;
    return { size: r.width, x, y, z, q: FLAT, edge: false, stacked, bar: !!el.closest('.bar') };
  }

  /** Start a slide for checker `c` from the pose `from`. */
  /**
   * Start a slide for checker `c` from the pose `from`, `delay` ms from now, with its sound when it
   * lands: set down, onto a stack, or into the tray; a hit (`hit`) is knocked to the bar instead.
   * Returns how long it takes.
   */
  function slide(c, from, now, { delay = 0, hit = false } = {}) {
    const dist = Math.hypot(c.x - from.x, c.y - from.y);
    if (dist < 1 && from.edge === c.edge) return 0;
    const dur = slideTime(dist);
    slides.set(c.el, { from, start: now + delay, dur, lift: Math.min(c.size * 0.7, dist * 0.12) });
    const pan = Math.max(-1, Math.min(1, c.x / (sc.width / 2 || 1))) * 0.7;
    if (hit) sound.checker('hit', { at: delay / 1000, pan });
    else sound.checker(c.edge ? 'off' : c.stacked ? 'stack' : 'lay', { at: (delay + dur) / 1000, pan });
    return dur;
  }

  /** Work out which checkers moved between the last redraw and this one, and start their slides. */
  function diff(prev, cur, now) {
    const used = new Set();
    const added = [];
    for (const c of cur) {
      // Unchanged: same seat at the same place (carry on any slide the old element had).
      const p = prev.find(
        (q) =>
          !used.has(q) &&
          !q.ghost &&
          q.seat === c.seat &&
          q.edge === c.edge &&
          Math.abs(q.x - c.x) < 1 &&
          Math.abs(q.y - c.y) < 1,
      );
      if (p) {
        used.add(p);
        const sl = slides.get(p.el);
        if (sl) slides.set(c.el, sl);
      } else if (!c.ghost) added.push(c);
    }
    const removed = prev.filter((q) => !used.has(q) && !q.ghost);
    if (added.length + removed.length > 8) return; // a new game or a reconnect: just show it
    const moves = []; // [checker now, where it was]
    for (const c of added) {
      // Pair it with the nearest checker of its colour that left; a dropped drag starts where the
      // dragged checker was let go.
      const dropped = prev.find((q) => q.ghost && q.seat === c.seat && !used.has(q));
      let from = dropped;
      if (!from) {
        let best = Infinity;
        for (const q of removed) {
          const d = Math.hypot(q.x - c.x, q.y - c.y);
          if (!used.has(q) && q.seat === c.seat && d < best) [best, from] = [d, q];
        }
      }
      if (dropped) used.add(prev.find((q) => q.lifted && q.seat === c.seat && !used.has(q)) ?? dropped);
      if (from) {
        used.add(from);
        moves.push([c, from]);
      }
    }
    // A checker going to the bar from the board was hit: it's knocked away when the hitting checker
    // arrives, not at the same moment.
    const isHit = ([c, from]) => c.bar && !from.bar;
    let arrive = 0;
    for (const [c, from] of moves) {
      if (isHit([c, from])) continue;
      const dur = slide(c, from.shown, now);
      arrive = Math.max(arrive, dur);
      if (c.edge && !from.edge) announce('off', c, dur, { seat: c.seat }); // borne off
    }
    for (const m of moves) {
      if (!isHit(m)) continue;
      slide(m[0], m[1].shown, now, { delay: arrive * 0.9, hit: true });
      announce('hit', m[1].shown, arrive * 0.9, { seat: m[0].seat }); // where the blot was
    }
  }

  /**
   * Tell the page about a moment the effects celebrate (fx.js, via session.js): 'hit' (seat: the
   * one hit), 'off' (a checker borne off), 'dice' (thrown dice coming to rest: values, mine), at
   * the world point `p`, `at` ms from now.
   */
  function announce(kind, p, at, extra) {
    const box = sc.canvas.getBoundingClientRect();
    const detail = { kind, at, board, ...extra };
    detail.x = box.left + box.width / 2 + p.x;
    detail.y = box.top + box.height / 2 - p.y;
    window.dispatchEvent(new CustomEvent('radgammon:fx', { detail }));
  }

  /** The pose to draw checker `c` in at `now`, following its slide if it has one. */
  function drawnPose(c, now) {
    const sl = slides.get(c.el);
    if (!sl) return c;
    const t = Math.max(0, Math.min(1, (now - sl.start) / sl.dur)); // waits at the start if delayed
    if (t >= 1) {
      slides.delete(c.el);
      return c;
    }
    const e = ease(t);
    const f = sl.from;
    return {
      x: f.x + (c.x - f.x) * e,
      y: f.y + (c.y - f.y) * e,
      z: f.z + (c.z - f.z) * e + Math.sin(Math.PI * t) * sl.lift,
      q: new THREE.Quaternion().slerpQuaternions(f.q, c.q, e),
      edge: c.edge,
      moving: true,
    };
  }

  /** A 3D checker on each of the board's checkers, tray slabs, and the one being dragged. */
  function placeCheckers(box) {
    const now = performance.now();
    const els = [...board.querySelectorAll('.checker, .tray .slab')];
    const ghost = document.querySelector('.checker.ghost');
    if (ghost) els.push(ghost);
    const cur = [];
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (!r.width) continue;
      const isGhost = el === ghost;
      const pose = poseOf(el, r, box, isGhost);
      if (!pose.edge && !isGhost) sc.checkerSize = r.width;
      cur.push({
        el,
        seat: el.classList.contains('c1') ? 1 : 0,
        ...pose,
        ghost: isGhost,
        lifted: el.classList.contains('lifted'),
        picked: !!el.closest('.selected') && el.classList.contains('top'),
      });
    }
    const redrawn = cur.some((c) => !seen.has(c.el));
    if (redrawn && before && !sc.skipSlides) diff(before, cur, now);
    sc.skipSlides = false;
    for (const c of cur) seen.add(c.el);

    let moving = false;
    cur.forEach((c, i) => {
      let m = checkers[i];
      if (!m) {
        m = checkers[i] = new THREE.Mesh(R.checkerGeo);
        scene.add(m);
      }
      m.visible = true;
      m.material = R.checkerMats[c.seat][c.lifted ? 1 : c.picked || c.ghost ? 2 : 0];
      m.castShadow = !c.lifted;
      const p = drawnPose(c, now);
      c.shown = { x: p.x, y: p.y, z: p.z, q: p.q, edge: p.edge };
      if (p.moving) moving = true;
      m.position.set(p.x, p.y, p.z);
      m.quaternion.copy(p.q);
      m.scale.setScalar(c.size);
      placeNumber(c);
    });
    for (let i = cur.length; i < checkers.length; i++) checkers[i].visible = false;
    before = cur;
    return moving;
  }

  /**
   * The number on a pile's top checker (board.js) is part of the page, flat on the board, but the
   * camera sees the checker's top face raised (more so on a pile), so a little further from the
   * middle of the board: a point at height h shows h / (D - h) further out, D the camera's
   * distance. Move the number there, so it sits in the middle of the checker as drawn.
   */
  function placeNumber(c) {
    const n = c.el.querySelector(':scope > .n');
    if (!n) return;
    const top = c.z + CHECKER_THICKNESS * c.size;
    const k = top / (camera.position.z - top);
    const shift = `${(c.x * k).toFixed(1)}px ${(-c.y * k).toFixed(1)}px`;
    if (n.style.translate !== shift) n.style.translate = shift;
  }

  /** The board's checkers (not the tray's) as dice obstacles, in die-lengths around (cx, cy). */
  sc.obstacles = (cx, cy, s) =>
    (before ?? [])
      .filter((c) => !c.edge && !c.ghost)
      .map((c) => ({
        x: (c.x - cx) / s,
        y: (c.y - cy) / s,
        r: c.size / 2 / s,
        h: (c.size * CHECKER_THICKNESS) / s,
      }));

  new ResizeObserver(() => sc.resize()).observe(canvas);
  scenes.set(board, sc);
  allScenes.add(sc);
  return sc;
}

// ---- The doubling cube ----

/**
 * The 3D doubling cube, drawn over the board's .dcube element: its number up, at that element's
 * place (middle of the bar, or the owner's edge), sitting on the bar (`lift()` is the bar's
 * height). Glides and turns over to changes.
 */
function makeCube(scene, R, lift) {
  const materials = R.cubeMaps.map(
    (map) =>
      new THREE.MeshPhysicalMaterial({
        map,
        // fairly matte: strong reflections wash its number out, seen from straight above
        roughness: 0.55,
        clearcoat: 0.3,
        clearcoatRoughness: 0.4,
        envMapIntensity: 0.35,
        transparent: true,
      }),
  );
  const mesh = new THREE.Mesh(new RoundedBoxGeometry(1, 1, 1, 4, 0.14), materials);
  mesh.castShadow = true;
  mesh.visible = false;
  scene.add(mesh);
  const target = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  let placed = false;

  return {
    /** Move towards where the page shows the cube. Returns true while still moving. */
    place(board, box, toWorld) {
      const el = board.querySelector('.dcube');
      const size = el?.offsetWidth ?? 0;
      if (!size) {
        mesh.visible = false;
        return false;
      }
      mesh.visible = true;
      const value = Number(el.dataset.value) || 64;
      const offered = el.classList.contains('offered');
      const side = Math.max(0, CUBE_SIDES.indexOf(value));
      target.copy(sideUp(side, offered ? -0.14 : 0));
      const [x, y] = toWorld(el.getBoundingClientRect(), box);
      const s = size * (offered ? 1.3 : 1);
      pos.set(x, y, lift() + s / 2 + (offered ? s * 0.4 : 0)); // on top of the bar
      for (const m of materials) m.opacity = el.classList.contains('off') ? 0.3 : 1;
      if (!placed) {
        placed = true;
        mesh.position.copy(pos);
        mesh.quaternion.copy(target);
        mesh.scale.setScalar(s);
        return false;
      }
      // Ease towards the target: position, size and orientation (turning over to a new value).
      mesh.position.lerp(pos, 0.2);
      mesh.scale.setScalar(mesh.scale.x + (s - mesh.scale.x) * 0.2);
      mesh.quaternion.slerp(target, 0.15);
      const still =
        mesh.position.distanceTo(pos) < 0.3 &&
        Math.abs(mesh.scale.x - s) < 0.2 &&
        mesh.quaternion.angleTo(target) < 0.005;
      if (still) {
        mesh.position.copy(pos);
        mesh.quaternion.copy(target);
        mesh.scale.setScalar(s);
      }
      return !still;
    },
  };
}

// ---- Dice ----

/** Start drawing a board in 3D (adds its canvas). */
export const attach = (board) => sceneFor(board);

/** Draw a board's 3D layer again soon (after its layout changed, or during a drag). */
export function redraw(board) {
  scenes.get(board)?.request();
}

/**
 * A 3D die drawn over `slot` (an element in the board's dice tray): the carved die from dice3d.js,
 * tinted with the roller's colour. Shown resting on its slot, or, after a roll, playing back its
 * physics throw and staying where it landed. Returns { set(value, opts) } with opts
 * { roll, seat, used, dir } as in gfx.js.
 */
export function createDie3d(slot) {
  let sc = null;
  let group = null;
  let outer = null;
  let materials = null;
  let value = null;
  let seat = null;
  let used = false;
  let active = false; // single-tap moves are using this die: it glows, with a ring around it
  let ring = null; // that ring, lying on the board around the die
  let onScreen = null; // where it was last drawn, in page coordinates: { x, y, s }
  let track = null; // the throw being played back (or finished), in die-lengths around the half
  let start = 0;
  let placed = false; // drawn somewhere already (so a moved slot is glided to, not jumped to)
  const rest = new THREE.Quaternion(); // the resting orientation when sitting on the slot
  const p = new THREE.Vector3();
  const q = new THREE.Quaternion();
  let origin = null; // where the throw being played back is centred (world units: its half's middle)
  const die = { slot, place, play, localPose, remainder, hide, recolour: () => applyLook() };

  /**
   * The rest of a throw still under way, from `now`, as a track around (hx, hy) (scale s): for
   * another die taking over from this one (the opening die sliding across) to finish the tumble
   * first, so it lands on its real value before it moves. Null once it has landed.
   */
  function remainder(hx, hy, s, now) {
    if (!track || !origin) return null;
    const n = track.pos.length / 3;
    const step = Math.floor(((now - start) / 1000) * STEPS_PER_SECOND);
    if (step >= n - 1) return null;
    const dx = (origin[0] - hx) / s;
    const dy = (origin[1] - hy) / s;
    const pos = track.pos.slice(step * 3);
    for (let k = 0; k < pos.length; k += 3) {
      pos[k] += dx;
      pos[k + 1] += dy;
    }
    // Its sounds were already played by this die.
    return {
      pos,
      quat: track.quat.slice(step * 4),
      fix: track.fix,
      roll: new Float32Array(n - step),
      events: [],
    };
  }

  /** Where it's drawn now, in die-lengths around (hx, hy), and its drawn orientation; or null. */
  function localPose(hx, hy, s) {
    if (!group) return null;
    const g = group.position;
    return {
      pos: new THREE.Vector3((g.x - hx) / s, (g.y - hy) / s, g.z / s),
      quat: group.quaternion.clone(),
    };
  }

  /** Stop drawing it (another die has taken over its place). */
  function hide() {
    if (group) group.visible = false;
  }

  /** Build the meshes (once): outer shell and dark inner box, unit size. */
  function build() {
    materials = [
      new THREE.MeshPhysicalMaterial({
        roughness: 0.28,
        clearcoat: 1, // glossy, like candy
        clearcoatRoughness: 0.08,
        transparent: true,
      }),
      new THREE.MeshStandardMaterial({ color: 0x1d1546, roughness: 0.6, transparent: true }), // the pips' navy
    ];
    outer = new THREE.Mesh(res.dieShell, materials[0]);
    outer.castShadow = true;
    group = new THREE.Group();
    group.add(outer, new THREE.Mesh(res.dieInner, materials[1]));
    // The single-tap ring: a bright band with a soft outer halo (gradient-free, no filters).
    ring = new THREE.Group();
    const band = (r0, r1, opacity) =>
      new THREE.Mesh(
        new THREE.RingGeometry(r0, r1, 48),
        new THREE.MeshBasicMaterial({ color: 0xffd23f, transparent: true, opacity, depthWrite: false }),
      );
    ring.add(band(0.8, 0.9, 0.95), band(0.9, 1.05, 0.3));
    ring.visible = false;
    sc.scene.add(group, ring);
    applyLook();
  }

  /** Colour and transparency (used dice fade). */
  function applyLook() {
    if (!materials) return;
    // A used die is dimmed, not see-through: transparent, its dark inner box would show through.
    const tint = theme().dice[seat ?? 0];
    materials[0].color.set(tint).multiplyScalar(used ? 0.16 : 1);
    materials[0].emissive.set(active ? tint : 0x000000);
    materials[0].emissiveIntensity = active ? 0.45 : 0;
    materials[1].color.setHex(used ? 0x05030c : 0x1d1546);
    materials[0].roughness = used ? 0.8 : 0.28; // matte: no shine to catch the eye
    materials[0].clearcoat = used ? 0 : 1;
    materials[0].envMapIntensity = used ? 0.1 : 1; // reflections would brighten it back up
    for (const m of materials) m.opacity = 1;
  }

  /** Start playing back a recorded throw (from dice3d.throwDice). */
  function play(t, now) {
    track = t;
    start = now;
  }

  /**
   * Position the die for time `now` against the canvas rectangle `box`. Returns true while a throw
   * is still playing (so another frame is needed).
   */
  function place(now, box) {
    const r = slot.getBoundingClientRect();
    const shown = slot.isConnected && slot.getClientRects().length > 0 && r.width > 0;
    if (!shown) {
      if (group) group.visible = ring.visible = false;
      onScreen = null;
      return false;
    }
    if (!group) build();
    group.visible = true;
    const s = r.width;
    group.scale.setScalar(s);
    let done = true;
    let gliding = false;
    if (!track) {
      // On its slot; when the slot moves (the buttons beside it change), glide there.
      const [x, y] = sc.toWorld(r, box);
      const far = Math.hypot(group.position.x - x, group.position.y - y);
      if (!placed || far < 0.5 || far > s * 8) group.position.set(x, y, s / 2);
      else group.position.lerp(p.set(x, y, s / 2), 0.3);
      placed = true;
      group.quaternion.copy(rest);
      gliding = far >= 0.5 && far <= s * 8;
    } else {
      // The throw is recorded around the middle of this die's half of the board (in die-lengths),
      // which stays put whatever the dice slots do.
      const [x, y] = sc.toWorld(slot.closest('.mid').getBoundingClientRect(), box);
      origin = [x, y];
      done = poseAt(track, ((now - start) / 1000) * STEPS_PER_SECOND, p, q);
      group.position.set(x + p.x * s, y + p.y * s, p.z * s);
      group.quaternion.copy(q).multiply(track.fix); // physics orientation, turned so the value is up
      placed = true;
      if (done && track.toSlot) {
        // Arrived on its slot: from now on it sits there (following it if the layout changes).
        rest.copy(group.quaternion);
        track = null;
      }
    }
    // The ring shows once the die has come to rest.
    ring.visible = active && done && !used;
    ring.position.set(group.position.x, group.position.y, 0.02 * s);
    ring.scale.setScalar(s);
    const g = group.position;
    onScreen = { x: box.left + box.width / 2 + g.x, y: box.top + box.height / 2 - g.y, s };
    return !done || gliding;
  }

  /** Whether the page point (x, y) is on the die as drawn. */
  function hit(x, y) {
    return !!onScreen && Math.hypot(x - onScreen.x, y - onScreen.y) <= onScreen.s * 0.75;
  }

  return {
    slot,
    localPose, // for another die sliding in from this one
    remainder, // (and the rest of its throw, if it has not landed yet)
    hide,
    hit,
    set(
      v,
      {
        roll = false,
        free = false,
        seat: st = 0,
        used: u = false,
        dir = 1,
        from = null,
        active: a = false,
      } = {},
    ) {
      const board = slot.closest('.board');
      if (!board) return;
      if (!sc) {
        sc = sceneFor(board);
        sc.dice.add(die);
        sc.diceBySlot.set(slot, die);
      }
      const changed = v !== value;
      value = v;
      if (st !== seat || u !== used || a !== active) {
        seat = st;
        used = u;
        active = a;
        applyLook();
      }
      if (changed) {
        track = null;
        const side = SIDES.findIndex((x) => x[2] === v);
        rest.copy(sideUp(side, (Math.random() - 0.5) * 0.5));
      }
      if (roll || from?.die) {
        // Thrown (or slid in) together with the other die of this tray, on the next frame.
        const tray = slot.parentElement;
        if (!sc.throws.has(tray)) sc.throws.set(tray, []);
        const kind = !from?.die ? 'throw' : from.rolled ? 'throwSlide' : 'slide';
        sc.throws.get(tray).push({ die, value: v, dir, kind, from, free });
      }
      sc.request();
    },
  };
}
