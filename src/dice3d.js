// The 3D die's shape and its throw, used by scene3d.js.
//
// Shape: the technique from Codrops' "Crafting a Dice Roller with Three.js and Cannon-es"
// (tympanus.net/codrops/2023/01/25/crafting-a-dice-roller-with-three-js-and-cannon-es/): a finely
// subdivided cube with rounded edges and corners, the pips carved into the faces as smooth dips,
// and a slightly smaller dark inner box that shows through at the bottom of each dip. That gives
// real rounded edges and holes that catch light on one wall and shadow on the other.
//
// Throw: a cannon-es physics simulation, run in full up front (no frame-rate dependence) and
// recorded, then played back. The server has already rolled the dice, so the die lands on
// whichever side physics chose and is then drawn turned by one of the cube's symmetries so the
// rolled value is on that side (the idea threejs-dice uses, github.com/byWulf/threejs-dice, where
// it swaps face textures instead). Throws that end with a die tilted are thrown again.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import * as CANNON from 'cannon-es';

const SEGMENTS = 56; // subdivisions per edge: enough for smooth pips
const EDGE = 0.15; // edge rounding radius (unit die): soft and chunky, like a candy
const PIP_RADIUS = 0.11; // the dip's radius
const PIP_DEPTH = 0.07; // how deep its middle is carved
const PIP_SPACING = 0.23; // between pip centres on a face (outer pips stay on the flat part)
const INNER = 0.5 - PIP_DEPTH * 0.18; // where the dark inner box sits: showing through most of each pip
const PIPS = { 1: [5], 2: [3, 7], 3: [3, 5, 7], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };

// The sides as [axis, sign, value]: +z faces the viewer; opposite sides add up to 7.
export const SIDES = [
  ['x', 1, 2],
  ['x', -1, 5],
  ['y', 1, 3],
  ['y', -1, 4],
  ['z', 1, 1],
  ['z', -1, 6],
];
/** The outward normal of a side, in the die's own coordinates. */
export const sideNormal = ([axis, sign]) =>
  new THREE.Vector3(axis === 'x' ? sign : 0, axis === 'y' ? sign : 0, axis === 'z' ? sign : 0);

/** How deep the pips of `value` carve into a face at face coordinates (u, v), each -0.5..0.5. */
function carve(value, u, v) {
  let depth = 0;
  for (const k of PIPS[value]) {
    const pu = (((k - 1) % 3) - 1) * PIP_SPACING;
    const pv = (Math.floor((k - 1) / 3) - 1) * PIP_SPACING;
    const r = Math.hypot(u - pu, v - pv);
    if (r < PIP_RADIUS) depth = Math.max(depth, (PIP_DEPTH * (Math.cos((Math.PI * r) / PIP_RADIUS) + 1)) / 2);
  }
  return depth;
}

/** The die's outer shell: a unit cube with rounded edges and carved pips. */
export function shellGeometry() {
  let g = new THREE.BoxGeometry(1, 1, 1, SEGMENTS, SEGMENTS, SEGMENTS);
  const pos = g.attributes.position;
  const p = new THREE.Vector3();
  const inner = 0.5 - EDGE; // the core cube the rounding wraps around
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    // Round the edges and corners: pull any point outside the core cube onto a sphere/cylinder
    // of radius EDGE around the nearest point of the core.
    const out = ['x', 'y', 'z'].filter((a) => Math.abs(p[a]) > inner);
    if (out.length >= 2) {
      const core = p.clone();
      for (const a of out) core[a] = Math.sign(p[a]) * inner;
      const d = p.clone().sub(core);
      for (const a of ['x', 'y', 'z']) if (!out.includes(a)) d[a] = 0;
      p.copy(core).add(d.normalize().multiplyScalar(EDGE));
    }
    // Carve the pips into the flat part of each face.
    for (const [axis, sign, value] of SIDES) {
      if (p[axis] * sign !== 0.5) continue;
      const [a, b] = ['x', 'y', 'z'].filter((c) => c !== axis);
      p[axis] -= sign * carve(value, p[a], p[b]);
    }
    pos.setXYZ(i, p.x, p.y, p.z);
  }
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g = mergeVertices(g);
  g.computeVertexNormals();
  return g;
}

/** The dark inner box: six squares just under the faces, seen through the middle of each pip. */
export function innerGeometry() {
  const size = 1 - 2 * EDGE;
  const plane = () => new THREE.PlaneGeometry(size, size);
  return mergeGeometries([
    plane().translate(0, 0, INNER),
    plane().rotateY(Math.PI).translate(0, 0, -INNER),
    plane()
      .rotateY(Math.PI / 2)
      .translate(INNER, 0, 0),
    plane()
      .rotateY(-Math.PI / 2)
      .translate(-INNER, 0, 0),
    plane()
      .rotateX(-Math.PI / 2)
      .translate(0, INNER, 0),
    plane()
      .rotateX(Math.PI / 2)
      .translate(0, -INNER, 0),
  ]);
}

// ---- The throw ----

const STEP = 1 / 120; // physics step, seconds
const MAX_STEPS = 600; // give up after 5 s
const GRAVITY = 95; // die-lengths per second squared: heavy dice that fall fast and land hard
const IMPACT_MIN = 3.5; // the smallest jolt (die-lengths per second) that makes a sound: no settling ticks
const CLACK_MIN = 3; // dice resting against each other jostle: only real knocks between them count

/** The side (index into SIDES) facing up for a die turned by quaternion q, and how flat it lies. */
export function topSide(q) {
  let best = 0;
  let up = -2;
  SIDES.forEach((s, i) => {
    const z = sideNormal(s).applyQuaternion(q).z;
    if (z > up) [best, up] = [i, z];
  });
  return { side: best, flat: up };
}

/**
 * Simulate throwing `n` dice into the box `arena` ({ x0, x1, y0, y1 }, in die-lengths around where
 * they should end up; the board is z = 0; its sides are the board's frame), from the `dir` side
 * (1 = from +x, -1 = from -x), with the checkers on the board as obstacles (`checkers`:
 * [{ x, y, r, h }], same units). Records each die's path, impacts (for the sounds) and rolling.
 * Returns { steps, tracks: [{ pos: Float32Array (xyz per step), quat: Float32Array (xyzw) }] }.
 */
function simulateOnce(n, arena, dir, checkers) {
  const world = new CANNON.World({ gravity: new CANNON.Vec3(0, 0, -GRAVITY), allowSleep: true });
  const diceMat = new CANNON.Material('dice');
  const floorMat = new CANNON.Material('floor');
  const wallMat = new CANNON.Material('wall');
  world.addContactMaterial(
    new CANNON.ContactMaterial(diceMat, floorMat, { friction: 0.5, restitution: 0.22 }),
  );
  world.addContactMaterial(
    new CANNON.ContactMaterial(diceMat, wallMat, { friction: 0.05, restitution: 0.45 }),
  );
  world.addContactMaterial(new CANNON.ContactMaterial(diceMat, diceMat, { friction: 0.1, restitution: 0.4 }));

  const kinds = new Map(); // body -> what it is, for the sounds: floor, wall, checker or dice
  /** A fixed plane through (x, y, 0) facing along the rotation (rx, ry) from +z. */
  const plane = (x, y, rx, ry, material) => {
    const b = new CANNON.Body({ mass: 0, shape: new CANNON.Plane(), material });
    b.position.set(x, y, 0);
    b.quaternion.setFromEuler(rx, ry, 0);
    world.addBody(b);
    kinds.set(b, material === floorMat ? 'floor' : 'wall');
  };
  plane(0, 0, 0, 0, floorMat); // the board, facing up
  plane(arena.x0, 0, 0, Math.PI / 2, wallMat); // the frame around this half of the board
  plane(arena.x1, 0, 0, -Math.PI / 2, wallMat);
  plane(0, arena.y0, -Math.PI / 2, 0, wallMat);
  plane(0, arena.y1, Math.PI / 2, 0, wallMat);
  // The checkers: short cylinders the dice knock into (cannon's cylinders stand along y, so turn
  // them up onto the board).
  const checkerMat = new CANNON.Material('checker');
  world.addContactMaterial(
    new CANNON.ContactMaterial(diceMat, checkerMat, { friction: 0.2, restitution: 0.3 }),
  );
  for (const c of checkers) {
    const b = new CANNON.Body({
      mass: 0,
      shape: new CANNON.Cylinder(c.r, c.r, c.h, 16),
      material: checkerMat,
    });
    b.position.set(c.x, c.y, c.h / 2);
    b.quaternion.setFromEuler(Math.PI / 2, 0, 0);
    world.addBody(b);
    kinds.set(b, 'checker');
  }

  const rand = (a, b) => a + Math.random() * (b - a);
  // One throw, as from a cup or a hand: the dice leave together, heading the same way and
  // tumbling forward over the same axis at about the same rate, each a little different.
  const speed = rand(7, 9.5); // gentle: they stop around the middle of the half
  // The throw's sideways angle, shared; kept small when the dice must stay in the middle band.
  const drift = arena.band ? rand(-0.3, 0.3) : rand(-1.5, 1.5);
  const spin = rand(24, 32); // forward tumble, radians per second: several turns over the board
  const bodies = [];
  for (let i = 0; i < n; i++) {
    const b = new CANNON.Body({
      mass: 1,
      shape: new CANNON.Box(new CANNON.Vec3(0.5, 0.5, 0.5)),
      material: diceMat,
      linearDamping: 0.1,
      angularDamping: 0.04,
      sleepSpeedLimit: 0.5,
      sleepTimeLimit: 0.05,
    });
    // Let go just inside the roller's edge, in the air, tumbling, thrown across the board.
    // With a band, the dice go side by side along it (one behind the other); else across.
    const edge = dir > 0 ? arena.x1 : arena.x0;
    const zone = arena.band ?? arena;
    const midY = (zone.y0 + zone.y1) / 2;
    const ahead = arena.band ? 1.25 : 0.5;
    const apart = arena.band ? 0.1 : 0.95;
    b.position.set(
      edge - dir * (rand(1.6, 1.9) + (i ? ahead : 0)), // well inside the frame; the second ahead
      midY + (n > 1 ? (i ? apart : -apart) : 0) + rand(-0.15, 0.15),
      rand(2.6, 3.4), // dropped from well above the board
    );
    b.quaternion.setFromEuler(rand(0, 6.3), rand(0, 6.3), rand(0, 6.3));
    b.velocity.set(-dir * speed * rand(0.9, 1.1), drift + rand(-0.4, 0.4), rand(-3, -1));
    // Rolling forward along the throw (-x times dir) turns about the board's normal crossed with
    // that direction: (0, -dir, 0). A little wobble on the other axes keeps it from looking scripted.
    b.angularVelocity.set(rand(-6, 6), -dir * spin * rand(0.85, 1.15), rand(-5, 5));
    world.addBody(b);
    bodies.push(b);
    kinds.set(b, 'dice');
  }

  const tracks = bodies.map(() => ({ pos: [], quat: [], events: [], roll: [] }));
  // For the sounds: each step, how sharply each die's motion changed (minus gravity's steady
  // pull) tells how hard it hit something; what it's touching then says what it hit.
  const lastV = bodies.map((b) => b.velocity.clone());
  const lastW = bodies.map((b) => b.angularVelocity.clone());
  let steps = 0;
  let still = 0;
  while (steps < MAX_STEPS) {
    // Once a die is slow and on the board, it stops properly instead of rocking and wobbling.
    // After 0.65 s every die is braked, so a throw is over in under a second.
    const late = steps > 0.65 / STEP;
    for (const b of bodies) {
      const slow = b.position.z < 0.62 && b.velocity.length() < 4 && b.angularVelocity.length() < 10;
      b.linearDamping = slow || late ? 0.95 : 0.25;
      b.angularDamping = slow || late ? 0.98 : 0.25;
    }
    world.step(STEP);
    steps++;
    const touching = bodies.map(() => new Set());
    for (const c of world.contacts) {
      const i = bodies.indexOf(c.bi);
      const j = bodies.indexOf(c.bj);
      if (i >= 0) touching[i].add(kinds.get(c.bj));
      if (j >= 0) touching[j].add(kinds.get(c.bi));
    }
    bodies.forEach((b, i) => {
      const t = tracks[i];
      t.pos.push(b.position.x, b.position.y, b.position.z);
      t.quat.push(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
      const dv = Math.hypot(
        b.velocity.x - lastV[i].x,
        b.velocity.y - lastV[i].y,
        b.velocity.z - lastV[i].z + GRAVITY * STEP,
      );
      const dw = b.angularVelocity.vsub(lastW[i]).length();
      lastV[i].copy(b.velocity);
      lastW[i].copy(b.angularVelocity);
      const jolt = dv + 0.5 * dw; // a corner slamming down shows up as a sudden change of spin
      if (
        jolt > IMPACT_MIN &&
        touching[i].size &&
        !(touching[i].has('dice') && touching[i].size === 1 && jolt < CLACK_MIN)
      ) {
        // What it hit: the other die (heard once, from the first die), a checker, a wall, the board.
        const hit = touching[i];
        const kind = hit.has('dice')
          ? 'dice'
          : hit.has('checker')
            ? 'checker'
            : hit.has('wall')
              ? 'wall'
              : 'floor';
        const prev = t.events.at(-1);
        if (prev && steps - prev.step < 3)
          prev.s = Math.max(prev.s, jolt); // the same knock
        else if (!(kind === 'dice' && i > 0)) t.events.push({ step: steps - 1, kind, s: jolt });
      }
      // The rumble: how fast it's moving along the board while touching it.
      const onBoard = touching[i].has('floor');
      t.roll.push(
        onBoard
          ? Math.min(1, (Math.hypot(b.velocity.x, b.velocity.y) + 0.3 * b.angularVelocity.length()) / 8)
          : 0,
      );
    });
    const resting = bodies.every(
      (b) => b.sleepState === CANNON.Body.SLEEPING || b.velocity.length() + b.angularVelocity.length() < 0.05,
    );
    still = resting ? still + 1 : 0;
    if (still > 4) break;
  }
  return {
    steps,
    tracks: tracks.map((t) => ({
      pos: Float32Array.from(t.pos),
      quat: Float32Array.from(t.quat),
      events: t.events,
      roll: Float32Array.from(t.roll),
    })),
  };
}

/**
 * Throw `values` (1 or 2 dice) into `arena` from the `dir` side and record it. Each track gets
 * `fix`: the turn to apply to the drawn die (inside the physics orientation) so the rolled value
 * ends up on the side that landed facing up. Throws that leave a die tilted (leaning on the other
 * one or a checker) or up on a checker, or that take a die near the frame, are thrown again.
 */
export function throwDice(values, arena, dir, checkers = []) {
  let sim = null;
  let best = null;
  for (let attempt = 0; attempt < 24; attempt++) {
    sim = simulateOnce(values.length, arena, dir, checkers);
    const flat = sim.tracks.every((t) => topSide(lastQuat(t)).flat > 0.985 && t.pos[t.pos.length - 1] < 0.6);
    // Keep the dice off the frame: no wall hits, and never within a die-width of a wall.
    const room = Math.min(...sim.tracks.map((t) => clearance(t, arena)));
    const clear = room >= 1 && sim.tracks.every((t) => !t.events.some((e) => e.kind === 'wall'));
    // And within the middle band the whole way, off the points (bandRoom >= 0: fully inside).
    const bandRoom = arena.band ? Math.min(...sim.tracks.map((t) => bandClearance(t, arena.band))) : 0;
    if (flat && clear && bandRoom >= 0) {
      best = sim;
      break;
    }
    const score = Math.min(bandRoom, room);
    if (flat && (!best || score > best.score)) best = Object.assign(sim, { score });
  }
  sim = best ?? sim;
  sim.tracks.forEach((t, i) => {
    const landed = SIDES[topSide(lastQuat(t)).side];
    const wanted = SIDES.find((s) => s[2] === values[i]);
    // A turn that takes the wanted side to where the landed side is (always one of the cube's
    // own symmetries, since both are face normals), so the wanted value faces up.
    t.fix = new THREE.Quaternion().setFromUnitVectors(sideNormal(wanted), sideNormal(landed));
  });
  return sim;
}

/** How close a track ever comes to the arena's walls, in die-lengths (from the die's centre, less half a die). */
function clearance(t, a) {
  let room = Infinity;
  for (let k = 0; k < t.pos.length; k += 3) {
    const x = t.pos[k];
    const y = t.pos[k + 1];
    room = Math.min(room, x - a.x0, a.x1 - x, y - a.y0, a.y1 - y);
  }
  return room - 0.5;
}

/** How far a track stays inside the band's top and bottom, in die-lengths (negative: it pokes out). */
function bandClearance(t, band) {
  let room = Infinity;
  for (let k = 1; k < t.pos.length; k += 3) room = Math.min(room, t.pos[k] - band.y0, band.y1 - t.pos[k]);
  return room - 0.5;
}

/** A track's final orientation. */
function lastQuat(t) {
  const k = t.quat.length - 4;
  return new THREE.Quaternion(t.quat[k], t.quat[k + 1], t.quat[k + 2], t.quat[k + 3]);
}

/** A track's pose at `step` (fractional; clamped to the end), written into pos and quat. */
export function poseAt(t, step, pos, quat) {
  const last = t.pos.length / 3 - 1;
  const s = Math.max(0, Math.min(last, step));
  const a = Math.floor(s);
  const b = Math.min(last, a + 1);
  const f = s - a;
  pos.set(
    t.pos[a * 3] + (t.pos[b * 3] - t.pos[a * 3]) * f,
    t.pos[a * 3 + 1] + (t.pos[b * 3 + 1] - t.pos[a * 3 + 1]) * f,
    t.pos[a * 3 + 2] + (t.pos[b * 3 + 2] - t.pos[a * 3 + 2]) * f,
  );
  const qa = new THREE.Quaternion(t.quat[a * 4], t.quat[a * 4 + 1], t.quat[a * 4 + 2], t.quat[a * 4 + 3]);
  const qb = new THREE.Quaternion(t.quat[b * 4], t.quat[b * 4 + 1], t.quat[b * 4 + 2], t.quat[b * 4 + 3]);
  quat.slerpQuaternions(qa, qb, f);
  return s >= last;
}

export const STEPS_PER_SECOND = 1 / STEP;

/**
 * Add a slide to a die's track: after holding still for `hold` steps, it slides from where the
 * track ends to (x, y) on the board, lifting a little (over the bar), keeping its orientation.
 * With no track yet, `start` ({ pos, quat }: where it is now, drawn orientation) begins one.
 * `lift`: how high it rises on the way (die-lengths); `soft`: quieter and twice as quick (tidying
 * up after a throw).
 */
export function addSlide(track, { start, x, y, hold = 0, lift = 0.6, soft = false }) {
  const pos = track ? Array.from(track.pos) : [start.pos.x, start.pos.y, start.pos.z];
  const quat = track ? Array.from(track.quat) : [start.quat.x, start.quat.y, start.quat.z, start.quat.w];
  const k = pos.length - 3;
  const q = quat.slice(quat.length - 4);
  const [x0, y0, z0] = pos.slice(k);
  const push = (px, py, pz) => {
    pos.push(px, py, pz);
    quat.push(...q);
  };
  for (let i = 0; i < hold; i++) push(x0, y0, z0);
  const dist = Math.hypot(x - x0, y - y0);
  // A quick push: about 0.3 s, longer across the board (half that when tidying up).
  const n = Math.max(8, Math.round((36 + dist * 5) * (soft ? 0.5 : 1)));
  for (let i = 1; i <= n; i++) {
    const u = i / n;
    const e = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2; // ease in and out
    push(x0 + (x - x0) * e, y0 + (y - y0) * e, z0 + (0.5 - z0) * e + Math.sin(Math.PI * u) * lift);
  }
  // Sounds: the slide scrapes along (rumble) and ends with a soft tap as it's set down.
  const steps = pos.length / 3;
  const roll = new Float32Array(steps);
  if (track?.roll) roll.set(track.roll);
  for (let i = steps - n; i < steps; i++)
    roll[i] = (soft ? 0.2 : 0.45) * Math.sin((Math.PI * (i - (steps - n))) / n);
  const events = [...(track?.events ?? []), { step: steps - 1, kind: 'slide', s: soft ? 1 : 2 }];
  return {
    pos: Float32Array.from(pos),
    quat: Float32Array.from(quat),
    fix: track ? track.fix : new THREE.Quaternion(), // a fresh track is in drawn orientation already
    events,
    roll,
  };
}
