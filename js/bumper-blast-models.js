// Bumper Blast's 3D picture, kept free of the browser so it can be unit-tested: the camera's matrices (exactly the view
// bumper-blast-logic.js aims with, so a ball drawn on a spot is on that spot), the shapes the world is made of (Dunk the
// Clown's spheres, cylinders, cones, tori and quads, plus stars and discs), and `sceneFor`, which turns a moment of a
// swing into what to draw: every bumper, post, trampoline, ring, star, the jackpot, the scenery and the balls, each a
// shape, a matrix and a material, in three passes (solid, see-through decals, and glowing light added on top).
//
// bumper-blast-gl.js draws the list; the textures it names (floor, wall, faces, glows) are painted by
// bumper-blast-art.js.

import { BUMPER_BLAST_RULES, viewFor } from './bumper-blast-logic.js';
import { ballAt } from './bumper-blast-physics.js';
import {
  chain, coneMesh, cylinderMesh, identity, multiply, perspective, quadMesh, scaling, sphereMesh, torusMesh, translation,
} from './dunk-the-clown-models.js';

/**
 * @typedef {import('./bumper-blast-logic.js').World} World
 * @typedef {import('./bumper-blast-logic.js').Vec3} Vec3
 * @typedef {import('./bumper-blast-physics.js').SwingPlay} SwingPlay
 * @typedef {import('./bumper-blast-physics.js').PlayState} PlayState
 * @typedef {[number, number, number]} RGB 0–1
 *
 * @typedef {'plain'|'bands'|'stripes'|'rings'|'swirl'|'portal'|'tex'|'rainbow'} Look how a surface is coloured:
 *   plain, banded like a planet, candy-striped, in rings (a trampoline), a lollipop's swirl, the jackpot's whirl, a
 *   texture, or a rainbow (the multiball star)
 * @typedef {object} Item one thing to draw
 * @property {string} mesh a key of MESHES
 * @property {Float32Array} model
 * @property {RGB} colour
 * @property {RGB} [second] a second colour, for stripes, bands and rings
 * @property {Look} [look]
 * @property {string} [tex] the texture for 'tex' (and decals and glows)
 * @property {number} [shine] how glossy, 0–1
 * @property {number} [glow] how much it lights itself, 0–1
 * @property {number} [alpha]
 * @property {number} [spin] turns the look's pattern (stripes, swirl), radians
 * @property {string} [tag] what it is, where that isn't plain from the rest (a collectable ring)
 *
 * @typedef {object} Scene
 * @property {Item[]} solid drawn first, with depth
 * @property {Item[]} decals see-through, over the solids: faces, shadows, lit zones
 * @property {Item[]} glows added light: the balls' haloes, sparkles
 * @property {{points: Vec3[], width: number, hue: number}[]} trails the balls' rainbow trails, as world points
 */

const { w: FW, d: FD, h: FH } = BUMPER_BLAST_RULES.field;
const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
// The panorama behind everything: how far away, how wide and how tall (from just under the ground).
const BACKDROP_Z = 72;
const BACKDROP_W = 190;
const BACKDROP_H = 22;
// How high the back wall is drawn (the ball bounces off it higher up too, unseen).
const WALL_TOP = 13;

// ---- The camera ---------------------------------------------------------------

/**
 * The camera's matrices for a screen of this aspect: the same eye, direction and lens as bumper-blast-logic.js's
 * viewFor, so a world point lands exactly where `project` says. (The world is x right, y up, z away; the view matrix
 * turns that into the usual camera axes, looking down -z.)
 */
export function cameraFor(aspect, rules = BUMPER_BLAST_RULES) {
  const v = viewFor(aspect, rules);
  const r = [1, 0, 0];
  const u = [v.up.x, v.up.y, v.up.z];
  const b = [-v.forward.x, -v.forward.y, -v.forward.z];
  const e = [v.eye.x, v.eye.y, v.eye.z];
  const dot = (a, c) => a[0] * c[0] + a[1] * c[1] + a[2] * c[2];
  const view = new Float32Array([
    r[0], u[0], b[0], 0,
    r[1], u[1], b[1], 0,
    r[2], u[2], b[2], 0,
    -dot(r, e), -dot(u, e), -dot(b, e), 1,
  ]);
  const proj = perspective(rules.view.fov * DEG, aspect, 0.5, 400);
  return { view, proj, viewProj: multiply(proj, view), eye: v.eye, up: v.up, forward: v.forward };
}

/** Where a world point is on the screen (0–1 across and down) through a camera's matrices: for checking. */
export function screenOf(camera, p) {
  const m = camera.viewProj;
  const x = m[0] * p.x + m[4] * p.y + m[8] * p.z + m[12];
  const y = m[1] * p.x + m[5] * p.y + m[9] * p.z + m[13];
  const w = m[3] * p.x + m[7] * p.y + m[11] * p.z + m[15];
  return { x: 0.5 + x / w / 2, y: 0.5 - y / w / 2 };
}

// ---- Shapes ---------------------------------------------------------------------

function finish(positions, normals, uvs, indices) {
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint16Array(indices),
  };
}

/** A star `depth` thick in the XY plane (facing ±z), its points 1 from the middle and its inner corners `inner`. */
export function starMesh(points = 5, inner = 0.5, depth = 0.35) {
  const positions = []; const normals = []; const uvs = []; const indices = [];
  const corner = (i) => {
    const a = Math.PI / 2 + (i * Math.PI) / points;
    const rr = i % 2 ? inner : 1;
    return [Math.cos(a) * rr, Math.sin(a) * rr];
  };
  const n = points * 2;
  // The two faces: a fan round the middle, each corner bevelled up to the middle so it catches the light.
  for (const side of [1, -1]) {
    const centre = positions.length / 3;
    positions.push(0, 0, (side * depth) / 2 + side * depth * 0.4);
    normals.push(0, 0, side);
    uvs.push(0.5, 0.5);
    for (let i = 0; i <= n; i++) {
      const [x, y] = corner(i % n);
      positions.push(x, y, (side * depth) / 2);
      const len = Math.hypot(x, y) || 1;
      const nz = 1.4;
      const k = Math.hypot(x / len, y / len, nz);
      normals.push(x / len / k, y / len / k, (side * nz) / k);
      uvs.push(0.5 + x / 2, 0.5 + y / 2);
    }
    for (let i = 0; i < n; i++) indices.push(centre, centre + 1 + i, centre + 2 + i);
  }
  // The sides.
  for (let i = 0; i < n; i++) {
    const [x0, y0] = corner(i);
    const [x1, y1] = corner((i + 1) % n);
    const nx = y1 - y0;
    const ny = x0 - x1;
    const len = Math.hypot(nx, ny) || 1;
    const base = positions.length / 3;
    for (const [x, y, z] of [[x0, y0, depth / 2], [x1, y1, depth / 2], [x1, y1, -depth / 2], [x0, y0, -depth / 2]]) {
      positions.push(x, y, z);
      normals.push(nx / len, ny / len, 0);
      uvs.push(0, 0);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return finish(positions, normals, uvs, indices);
}

/** A flat round disc of radius 1 in the XZ plane, facing up (+y), its texture coordinates across it. */
export function discMesh(segments = 40) {
  const positions = [0, 0, 0]; const normals = [0, 1, 0]; const uvs = [0.5, 0.5]; const indices = [];
  for (let j = 0; j <= segments; j++) {
    const a = (TAU * j) / segments;
    positions.push(Math.cos(a), 0, Math.sin(a));
    normals.push(0, 1, 0);
    uvs.push(0.5 + Math.cos(a) / 2, 0.5 + Math.sin(a) / 2);
  }
  for (let j = 0; j < segments; j++) indices.push(0, 1 + j, 2 + j);
  return finish(positions, normals, uvs, indices);
}

/** A flat rectangle 1 across in the XZ plane, facing up, for the ground and what lies on it: its texture's top at the far
 * end (+z). */
export function groundMesh() {
  return finish(
    [-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5],
    [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
    [0, 0, 1, 0, 1, 1, 0, 1],
    [0, 1, 2, 0, 2, 3],
  );
}

export const MESHES = {
  sphere: () => sphereMesh(32, 20),
  sphereLo: () => sphereMesh(14, 9),
  cylinder: () => cylinderMesh(24),
  cone: () => coneMesh(10),
  torus: () => torusMesh(0.16, 40, 12),
  ringFlat: () => torusMesh(0.06, 48, 6),
  quad: quadMesh,
  ground: groundMesh,
  disc: () => discMesh(40),
  star: () => starMesh(5, 0.48, 0.35),
  star6: () => starMesh(6, 0.55, 0.3),
};

// ---- Matrices for placing things ------------------------------------------------

function rotationY(angle) {
  const m = identity();
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  m[0] = c; m[2] = -s; m[8] = s; m[10] = c;
  return m;
}

function rotationX(angle) {
  const m = identity();
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  m[5] = c; m[6] = s; m[9] = -s; m[10] = c;
  return m;
}

function rotationZ(angle) {
  const m = identity();
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  m[0] = c; m[1] = s; m[4] = -s; m[5] = c;
  return m;
}

/** Turns a shape facing +z (a quad, a star) to face the camera, its up along the camera's up. */
function facing(camera) {
  const u = camera.up;
  const b = { x: -camera.forward.x, y: -camera.forward.y, z: -camera.forward.z };
  return new Float32Array([1, 0, 0, 0, u.x, u.y, u.z, 0, b.x, b.y, b.z, 0, 0, 0, 0, 1]);
}

const at = (p) => translation(p.x, p.y, p.z);

// ---- The colours of each world --------------------------------------------------

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);

/** Each world's colours for the 3D picture. */
export const PALETTES = {
  candy: {
    skyTop: hex('#3a1a6e'), skyLow: hex('#ff8fb8'), fog: hex('#c76aa8'), ground: hex('#5a2458'),
    light: hex('#fff1e0'), ambientTop: hex('#b49aff'), ambientLow: hex('#6a2a5a'), rim: hex('#ffc2e6'),
    bumpers: ['#ff4f9a', '#ffa23a', '#2fd0a8', '#9a7bff', '#ffcf2f'].map(hex),
    post: hex('#ff6fb5'), postStripe: hex('#fff0f7'), pad: hex('#55dd73'), padRim: hex('#2a7a3d'),
    rail: hex('#ff7fbf'), railStripe: hex('#ffe0ef'), gold: hex('#ffc93a'),
  },
  space: {
    skyTop: hex('#03051a'), skyLow: hex('#2a1a6a'), fog: hex('#24185e'), ground: hex('#1c1f48'),
    light: hex('#e8f0ff'), ambientTop: hex('#6f7cff'), ambientLow: hex('#1a1640'), rim: hex('#8fd0ff'),
    bumpers: ['#ff7a59', '#4fb8ff', '#c08bff', '#6fdc78', '#ffc94f'].map(hex),
    post: hex('#5aa8ff'), postStripe: hex('#e0f0ff'), pad: hex('#45dcff'), padRim: hex('#1d5a7a'),
    rail: hex('#6fb7ff'), railStripe: hex('#d8ecff'), gold: hex('#ffd34d'),
  },
  ocean: {
    skyTop: hex('#04263e'), skyLow: hex('#1aa0a8'), fog: hex('#0d6a78'), ground: hex('#9a7a48'),
    light: hex('#e8fff8'), ambientTop: hex('#7fe8ff'), ambientLow: hex('#5a4a2a'), rim: hex('#a8fff0'),
    bumpers: ['#ffb03b', '#ff6f91', '#58dcb6', '#a98bff', '#ffd84d'].map(hex),
    post: hex('#ff7f6e'), postStripe: hex('#ffe4d8'), pad: hex('#ff6f61'), padRim: hex('#8a2a24'),
    rail: hex('#ff9b73'), railStripe: hex('#ffe2d4'), gold: hex('#ffd34d'),
  },
};

const lighter = (c, k) => c.map((v) => v + (1 - v) * k);
const darker = (c, k) => c.map((v) => v * (1 - k));

// ---- What there is to draw -----------------------------------------------------

/** A hit's flash: 1 just struck, down to 0 after `life` ms. */
const flashOf = (age, life) => (age !== undefined && age !== null && age < life ? 1 - age / life : 0);

/** Scenery beyond the rails, fixed for each world: where each piece stands and what it is. */
export function sceneryOf(worldId) {
  let a = worldId.length * 977 + 13;
  const rand = () => {
    a = (a * 1103515245 + 12345) % 2147483648;
    return a / 2147483648;
  };
  const items = [];
  for (let i = 0; i < 22; i++) {
    const side = i % 2 ? 1 : -1;
    items.push({ x: side * (FW / 2 + 2.5 + rand() * 11), z: -1 + rand() * (FD + 8), k: rand(), size: 0.8 + rand() * 1.1, turn: rand() * TAU });
  }
  return items;
}

/**
 * Everything to draw at a moment of a swing (or still, while aiming: `play` null, `ms` Infinity).
 * @param {World} world
 * @param {number} aspect
 * @param {{play: SwingPlay|null, state: PlayState|null, ms: number}} moment
 * @returns {Scene}
 */
export function sceneFor(world, aspect, { play, state, ms }) {
  const camera = cameraFor(aspect);
  const pal = PALETTES[world.id];
  const moving = Number.isFinite(ms);
  const t = moving ? ms / 1000 : 0;
  const face = facing(camera);
  /** @type {Scene} */
  const scene = { solid: [], decals: [], glows: [], trails: [] };
  const solid = (item) => scene.solid.push({ look: 'plain', shine: 0.3, glow: 0, alpha: 1, ...item });
  const balls = play ? play.balls.map((path) => ({ path, at: ballAt(path, ms, play.frameMs) })).filter((b) => b.at) : [];

  // The ground beyond the box, the floor of the box (its zones and points are the floor texture), the back wall.
  solid({ mesh: 'ground', model: chain(translation(0, -0.02, (BACKDROP_Z - 300) / 2), scaling(600, 1, BACKDROP_Z + 300)), colour: pal.ground, shine: 0 });
  // Far behind the back wall, a painted panorama: all that shows of it is above the wall and out to the sides.
  solid({ mesh: 'quad', model: chain(translation(0, BACKDROP_H / 2 - 1, BACKDROP_Z), scaling(BACKDROP_W, BACKDROP_H, -1)), colour: [1, 1, 1], look: 'tex', tex: 'sky', glow: 1, shine: 0 });
  solid({ mesh: 'ground', model: chain(translation(0, 0, (FD - 6) / 2), scaling(FW, 1, FD + 6)), colour: [1, 1, 1], look: 'tex', tex: 'floor', shine: 0.05 });
  // The back wall faces the players (the quad turned round by flipping its z, so the picture on it isn't mirrored).
  solid({ mesh: 'quad', model: chain(translation(0, WALL_TOP / 2, FD + 0.01), scaling(FW + 1, WALL_TOP, -1)), colour: [1, 1, 1], look: 'tex', tex: 'wall', shine: 0 });
  solid({ mesh: 'cylinder', model: chain(translation(0, WALL_TOP, FD), rotationZ(Math.PI / 2), scaling(0.35, FW + 1.2, 0.35)), colour: pal.rail, second: pal.railStripe, look: 'stripes', shine: 0.6 });
  // The side rails: a striped bar on posts down each side.
  for (const x of [-FW / 2, FW / 2]) {
    solid({ mesh: 'cylinder', model: chain(translation(x, 1.6, (FD - 2) / 2), rotationX(Math.PI / 2), scaling(0.22, FD + 2, 0.22)), colour: pal.rail, second: pal.railStripe, look: 'stripes', shine: 0.6 });
    for (let z = -2; z <= FD; z += 4.4) {
      solid({ mesh: 'cylinder', model: chain(translation(x, 0.8, z), scaling(0.12, 1.6, 0.12)), colour: pal.railStripe, shine: 0.4 });
    }
    solid({ mesh: 'cylinder', model: chain(translation(x, WALL_TOP / 2, FD), scaling(0.35, WALL_TOP, 0.35)), colour: pal.rail, second: pal.railStripe, look: 'stripes', shine: 0.6 });
  }
  // Home plate, and the tee the ball starts on.
  solid({ mesh: 'disc', model: chain(translation(0, 0.02, 0.1), scaling(0.7, 1, 0.7)), colour: hex('#eae0c8'), shine: 0.1 });
  solid({ mesh: 'cylinder', model: chain(translation(0, 0.35, 0), scaling(0.12, 0.7, 0.12)), colour: hex('#2b2b30'), shine: 0.3 });

  addScenery(scene, world.id, pal, t);

  // The jackpot in the back wall: a whirling portal in a gold ring, flashing when hit.
  const jp = { x: world.jackpot.x, y: world.jackpot.y, z: FD - 0.05 };
  const jf = flashOf(state ? state.jackpot : null, 900);
  const jr = BUMPER_BLAST_RULES.jackpotRadius * (1 + 0.25 * jf);
  solid({ mesh: 'disc', model: chain(at(jp), rotationX(-Math.PI / 2), scaling(jr, 1, jr)), colour: hex('#ff3f8e'), second: hex('#ffd84d'), look: 'portal', spin: t * 4, glow: 0.9, shine: 0 });
  solid({ mesh: 'torus', model: chain(at({ ...jp, z: FD - 0.15 }), rotationX(Math.PI / 2), scaling(jr * 1.05)), colour: pal.gold, shine: 1, glow: 0.15 + 0.6 * jf });

  // Bumpers: glossy balloons with faces, squashing and lighting up when struck.
  world.bumpers.forEach((bumper, i) => {
    const colour = pal.bumpers[i % pal.bumpers.length];
    const hit = flashOf(state ? state.bumpers.get(i) : undefined, 350);
    const wobble = hit ? Math.sin((1 - hit) * 14) * hit : 0;
    const sx = bumper.r * (1 + 0.22 * hit + 0.05 * wobble);
    const sy = bumper.r * (1 - 0.12 * hit - 0.05 * wobble);
    const body = chain(at(bumper), scaling(sx, sy, sx));
    if (world.id === 'space') {
      solid({ mesh: 'sphere', model: body, colour: lighter(colour, 0.25 * hit), second: darker(colour, 0.3), look: 'bands', shine: 0.35, glow: 0.35 * hit });
      if (i % 2 === 0) {
        solid({ mesh: 'ringFlat', model: chain(at(bumper), rotationX(0.35), rotationZ(-0.25), scaling(bumper.r * 1.65, bumper.r * 0.5, bumper.r * 1.65)), colour: lighter(colour, 0.45), shine: 0.6, glow: 0.15 });
      }
    } else {
      solid({ mesh: 'sphere', model: body, colour: lighter(colour, 0.25 * hit), shine: world.id === 'candy' ? 0.9 : 0.5, glow: 0.35 * hit });
    }
    if (world.id === 'ocean') {
      // Spikes all round a pufferfish.
      for (let k = 0; k < 14; k++) {
        const a = (k / 14) * TAU;
        const tilt = (k % 2 ? 0.45 : -0.45);
        const dir = { x: Math.cos(a) * Math.cos(tilt), y: Math.sin(tilt) + (k % 3 === 0 ? 0.5 : 0), z: Math.sin(a) * Math.cos(tilt) };
        const len = Math.hypot(dir.x, dir.y, dir.z);
        const d = { x: dir.x / len, y: dir.y / len, z: dir.z / len };
        solid({ mesh: 'cone', model: chain(at({ x: bumper.x + d.x * sx, y: bumper.y + d.y * sy, z: bumper.z + d.z * sx }), alongY(d), scaling(sx * 0.17, sx * 0.55, sx * 0.17)), colour: darker(colour, 0.2), shine: 0.4 });
      }
    }
    addFace(scene, camera, face, bumper, sx, hit, balls);
  });

  // Posts: candy-striped columns with glowing caps.
  world.posts.forEach((post, i) => {
    const hit = flashOf(state ? state.posts.get(i) : undefined, 300);
    solid({ mesh: 'cylinder', model: chain(translation(post.x, post.h / 2, post.z), scaling(post.r, post.h, post.r)), colour: lighter(pal.post, 0.3 * hit), second: pal.postStripe, look: 'stripes', spin: post.x, shine: 0.7, glow: 0.3 * hit });
    solid({ mesh: 'sphere', model: chain(translation(post.x, post.h, post.z), scaling(post.r * 1.1, post.r * 0.45, post.r * 1.1)), colour: pal.gold, shine: 0.9, glow: 0.3 + 0.7 * hit });
    if (hit) scene.glows.push({ mesh: 'quad', model: chain(translation(post.x, post.h, post.z), face, scaling(post.r * 5 * hit)), colour: pal.gold, tex: 'glow', alpha: hit });
  });

  // Trampolines: a rim round a springy middle that dips when landed on.
  world.pads.forEach((pad, i) => {
    const hit = flashOf(state ? state.pads.get(i) : undefined, 300);
    const height = BUMPER_BLAST_RULES.pad.height;
    solid({ mesh: 'cylinder', model: chain(translation(pad.x, height / 2, pad.z), scaling(pad.r * 1.08, height, pad.r * 1.08)), colour: pal.padRim, shine: 0.4 });
    solid({ mesh: 'disc', model: chain(translation(pad.x, height + 0.02 - 0.15 * hit, pad.z), scaling(pad.r, 1, pad.r)), colour: lighter(pal.pad, 0.35 * hit), second: lighter(pal.pad, 0.45), look: 'rings', shine: 0.5, glow: 0.2 + 0.5 * hit });
  });

  // Rings: spinning gold hoops, gone once collected.
  world.rings.forEach((ring, i) => {
    if (state && state.rings.has(i)) return;
    solid({ mesh: 'torus', model: chain(at(ring), rotationY(t * 2 + i), rotationX(Math.PI / 2), scaling(1.15)), colour: pal.gold, shine: 1, glow: 0.15, tag: 'ring' });
  });
  // Stars: spinning gold stars.
  world.stars.forEach((star, i) => {
    if (state && state.stars.has(i)) return;
    solid({ mesh: 'star', model: chain(at(star), rotationY(t * 3 + i * 1.3), scaling(0.95)), colour: pal.gold, shine: 0.9, glow: 0.3 });
  });
  // The multiball star: three rainbow stars turning against each other.
  const multiTaken = state ? state.multiball : false;
  [1.2, 0.9, 0.6].forEach((size, k) => {
    solid({
      mesh: 'star6',
      model: chain(at(world.multiball), rotationY((k % 2 ? -1 : 1) * t * 2.5 + k), scaling(size, size, size * (1 + k * 0.6))),
      colour: multiTaken ? [0.4, 0.4, 0.45] : [1, 1, 1],
      look: multiTaken ? 'plain' : 'rainbow',
      spin: k * 2,
      shine: 0.7,
      glow: multiTaken ? 0 : 0.35,
    });
  });

  // The balls: glowing gold, with a halo, a shadow on the ground and a rainbow trail.
  for (const { path, at: p } of balls) {
    const r = BUMPER_BLAST_RULES.ballRadius;
    solid({ mesh: 'sphereLo', model: chain(at(p), scaling(r * 1.15)), colour: hex('#ffe27a'), shine: 1, glow: 0.75 });
    scene.glows.push({ mesh: 'quad', model: chain(at(p), face, scaling(r * 8)), colour: hex('#ffd84d'), tex: 'glow', alpha: 1 });
    const lift = Math.max(0, p.y - r);
    scene.decals.push({ mesh: 'ground', model: chain(translation(p.x, 0.03, p.z), scaling(r * (2.4 + lift * 0.15), 1, r * (2.4 + lift * 0.15))), colour: [0, 0, 0], tex: 'blob', alpha: Math.max(0.25, 0.75 - lift * 0.05) });
    if (ms < path.endMs) {
      const points = [];
      for (let k = 0; k <= 26; k++) {
        const q = ballAt(path, ms - k * play.frameMs, play.frameMs);
        if (!q) break;
        points.push(q);
      }
      if (points.length > 1) scene.trails.push({ points, width: r * 3, hue: (ms / 6) % 360 });
    }
  }

  // Lit zones where balls came to rest; sparkles where things were just hit.
  if (state) {
    for (const [key, age] of state.zones) {
      const row = Math.floor(key / 100);
      const column = key % 100;
      const x0 = world.zoneX[column];
      const x1 = world.zoneX[column + 1];
      const z0 = world.zoneZ[row];
      const z1 = world.zoneZ[row + 1];
      scene.glows.push({ mesh: 'ground', model: chain(translation((x0 + x1) / 2, 0.04, (z0 + z1) / 2), scaling(x1 - x0, 1, z1 - z0)), colour: hex('#ffe066'), tex: 'zone', alpha: 0.35 + 0.45 * Math.max(0, 1 - age / 500) });
    }
    for (const { event, age } of state.recent) {
      if (!['ring', 'star', 'jackpot', 'multiball', 'bumper', 'post', 'pad'].includes(event.kind) || age > 600) continue;
      const u = age / 600;
      const big = ['jackpot', 'multiball', 'star'].includes(event.kind);
      const count = big ? 14 : 8;
      let s = (event.t * 7 + event.index * 131) | 0;
      for (let k = 0; k < count; k++) {
        s = (s * 1103515245 + 12345) & 0x7fffffff;
        const a = (k / count) * TAU + (s % 100) / 100;
        const up = ((s >> 8) % 100) / 100 - 0.3;
        const dist = (big ? 3 : 1.8) * Math.sqrt(u) + 0.3;
        const p = { x: event.x + Math.cos(a) * dist, y: event.y + up * dist + 0.5 * u, z: event.z + Math.sin(a) * dist * 0.6 };
        const colours = [hex('#ffe066'), hex('#ff8fc7'), hex('#7ee0ff'), hex('#b9ff8a')];
        scene.glows.push({ mesh: 'quad', model: chain(at(p), face, rotationZ(u * 4 + k), scaling((big ? 0.9 : 0.6) * (1 - u * 0.6))), colour: colours[k % 4], tex: 'sparkle', alpha: 1 - u });
      }
      if (big || event.kind === 'bumper') {
        scene.glows.push({ mesh: 'quad', model: chain(at(event), face, scaling((big ? 6 : 3.5) * (0.4 + u))), colour: hex('#fff2b0'), tex: 'glow', alpha: 0.8 * (1 - u) });
      }
    }
  }
  return scene;
}

/** A matrix that turns +y to point along the unit vector d. */
function alongY(d) {
  // Any vector not along d, to build the other two axes from.
  const ref = Math.abs(d.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
  let x = { x: ref.y * d.z - ref.z * d.y, y: ref.z * d.x - ref.x * d.z, z: ref.x * d.y - ref.y * d.x };
  const lx = Math.hypot(x.x, x.y, x.z);
  x = { x: x.x / lx, y: x.y / lx, z: x.z / lx };
  const z = { x: x.y * d.z - x.z * d.y, y: x.z * d.x - x.x * d.z, z: x.x * d.y - x.y * d.x };
  return new Float32Array([x.x, x.y, x.z, 0, d.x, d.y, d.z, 0, z.x, z.y, z.z, 0, 0, 0, 0, 1]);
}

/** A bumper's face, towards the camera: eyes (whites and pupils that look at the nearest ball) and a smile, or a cheer. */
function addFace(scene, camera, face, bumper, r, hit, balls) {
  const toEye = { x: camera.eye.x - bumper.x, y: camera.eye.y - bumper.y, z: camera.eye.z - bumper.z };
  const len = Math.hypot(toEye.x, toEye.y, toEye.z);
  const f = { x: toEye.x / len, y: toEye.y / len, z: toEye.z / len };
  const up = camera.up;
  const right = { x: 1, y: 0, z: 0 };
  const onSurface = (u, v, depth = 1) => {
    // A point on the sphere u right and v up of the middle of the face (in radii).
    const w = Math.sqrt(Math.max(0, 1 - u * u - v * v)) * depth;
    return {
      x: bumper.x + r * (right.x * u + up.x * v + f.x * w),
      y: bumper.y + r * (right.y * u + up.y * v + f.y * w),
      z: bumper.z + r * (right.z * u + up.z * v + f.z * w),
    };
  };
  let look = { x: 0, y: 0, z: 0 };
  let nearest = Infinity;
  for (const b of balls) {
    const d = Math.hypot(b.at.x - bumper.x, b.at.y - bumper.y, b.at.z - bumper.z);
    if (d < nearest) {
      nearest = d;
      look = { x: (b.at.x - bumper.x) / d, y: (b.at.y - bumper.y) / d, z: (b.at.z - bumper.z) / d };
    }
  }
  if (hit < 0.3) {
    for (const side of [-1, 1]) {
      const eye = onSurface(side * 0.32, 0.2, 0.92);
      scene.solid.push({ mesh: 'sphereLo', model: chain(at(eye), scaling(r * 0.2)), colour: [0.97, 0.95, 0.9], look: 'plain', shine: 0.8, glow: 0.1, alpha: 1 });
      const pupil = {
        x: eye.x + r * (f.x * 0.12 + look.x * 0.06),
        y: eye.y + r * (f.y * 0.12 + look.y * 0.06),
        z: eye.z + r * (f.z * 0.12 + look.z * 0.06),
      };
      scene.solid.push({ mesh: 'sphereLo', model: chain(at(pupil), scaling(r * 0.11)), colour: [0.08, 0.05, 0.12], look: 'plain', shine: 1, glow: 0, alpha: 1 });
    }
  }
  const mouth = onSurface(0, -0.12, 1.02);
  scene.decals.push({ mesh: 'quad', model: chain(at(mouth), face, scaling(r * 1.25)), colour: [1, 1, 1], tex: hit >= 0.3 ? 'faceHit' : 'face', alpha: 1 });
}

/** The scenery beyond the rails: lollipops and gumdrops, moon rocks and floating planets, coral and seaweed. */
function addScenery(scene, id, pal, t) {
  for (const it of sceneryOf(id)) {
    const s = it.size;
    const colour = pal.bumpers[Math.floor(it.k * pal.bumpers.length)];
    const push = (item) => scene.solid.push({ look: 'plain', shine: 0.3, glow: 0, alpha: 1, ...item });
    if (id === 'candy') {
      if (it.k < 0.55) {
        push({ mesh: 'cylinder', model: chain(translation(it.x, s * 1.6, it.z), scaling(0.12 * s, s * 3.2, 0.12 * s)), colour: hex('#f4ead6'), shine: 0.4 });
        push({ mesh: 'cylinder', model: chain(translation(it.x, s * 3.4, it.z), rotationX(Math.PI / 2), scaling(s * 1.2, 0.35 * s, s * 1.2)), colour, second: lighter(colour, 0.7), look: 'swirl', spin: it.turn, shine: 0.9 });
      } else {
        push({ mesh: 'sphere', model: chain(translation(it.x, 0, it.z), scaling(s * 1.1, s * 1.4, s * 1.1)), colour, shine: 0.8, glow: 0.05 });
      }
    } else if (id === 'space') {
      if (it.k < 0.6) {
        push({ mesh: 'sphereLo', model: chain(translation(it.x, 0, it.z), rotationY(it.turn), scaling(s * 1.4, s * 0.7, s * 1.1)), colour: hex('#5e6384'), shine: 0.1 });
      } else {
        const p = { x: it.x, y: s * 3 + Math.sin(t + it.turn) * 0.3, z: it.z };
        push({ mesh: 'sphere', model: chain(at(p), scaling(s)), colour, second: darker(colour, 0.3), look: 'bands', shine: 0.4 });
        push({ mesh: 'ringFlat', model: chain(at(p), rotationX(0.4), rotationZ(it.turn), scaling(s * 1.7, s * 0.5, s * 1.7)), colour: lighter(colour, 0.4), shine: 0.5 });
      }
    } else if (it.k < 0.6) {
      // A branching coral.
      const base = { x: it.x, y: 0, z: it.z };
      push({ mesh: 'cylinder', model: chain(translation(base.x, s * 1.1, base.z), scaling(0.25 * s, s * 2.2, 0.25 * s)), colour, shine: 0.3 });
      for (const side of [-1, 1]) {
        push({ mesh: 'cylinder', model: chain(translation(base.x + side * 0.45 * s, s * 2, base.z), rotationZ(side * -0.6), scaling(0.2 * s, s * 1.3, 0.2 * s)), colour, shine: 0.3 });
        push({ mesh: 'sphereLo', model: chain(translation(base.x + side * 0.82 * s, s * 2.55, base.z), scaling(0.24 * s)), colour: lighter(colour, 0.3), shine: 0.3 });
      }
    } else {
      // Seaweed, swaying.
      let x = it.x;
      let y = 0;
      for (let k = 0; k < 9; k++) {
        const lean = Math.sin(t * 1.5 + it.turn + k * 0.7) * 0.35;
        const len = 0.6 * s;
        const dx = Math.sin(lean) * len;
        const dy = Math.cos(lean) * len;
        push({ mesh: 'cylinder', model: chain(translation(x + dx / 2, y + dy / 2, it.z), rotationZ(-lean), scaling(0.14 * s * (1 - k * 0.07), len * 1.15, 0.14 * s * (1 - k * 0.07))), colour: hex(k % 2 ? '#2ea06e' : '#3cbf80'), shine: 0.3 });
        x += dx;
        y += dy;
      }
    }
  }
}

/**
 * A trail as a ribbon of triangles that always faces the camera: two vertices at each point, `width` apart at the head
 * and narrowing to nothing at the tail. Returns positions (x, y, z) and, for each vertex, how far along it is (0 at the
 * head, 1 at the tail).
 * @param {Vec3[]} points head first
 * @param {Vec3} eye
 * @param {number} width
 */
export function trailStrip(points, eye, width) {
  const positions = [];
  const along = [];
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const p = points[i];
    const a = points[Math.max(0, i - 1)];
    const b = points[Math.min(n - 1, i + 1)];
    const tx = b.x - a.x;
    const ty = b.y - a.y;
    const tz = b.z - a.z;
    const ex = eye.x - p.x;
    const ey = eye.y - p.y;
    const ez = eye.z - p.z;
    // Across the trail and across the line of sight.
    let sx = ty * ez - tz * ey;
    let sy = tz * ex - tx * ez;
    let sz = tx * ey - ty * ex;
    const len = Math.hypot(sx, sy, sz) || 1;
    const u = i / (n - 1);
    const half = (width / 2) * (1 - u);
    sx = (sx / len) * half;
    sy = (sy / len) * half;
    sz = (sz / len) * half;
    positions.push(p.x + sx, p.y + sy, p.z + sz, p.x - sx, p.y - sy, p.z - sz);
    along.push(u, u);
  }
  return { positions: new Float32Array(positions), along: new Float32Array(along) };
}

export { FH as WALL_HEIGHT };
