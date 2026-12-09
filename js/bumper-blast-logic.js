// Bumper Blast rules, kept free of the browser so they can be unit-tested: the three worlds (where their floating
// bumpers, trampolines, rings, stars, jackpot, multiball star and scoring zones are), the numbers the pinball physics
// uses (bumper-blast-physics.js), the view from just behind the batter, how a hit becomes the ball that flies into the
// world (the way it left the bat, or for a click, the spot aimed at), and the game: ten swings, every point added up,
// the best saved per world.
//
// The world is a long box in front of the batter, in field units: x to the right (0 straight ahead), y up (the ground
// at 0), z away from the batter (the ball starts at z = 0 and the back wall is at `field.d`). The camera is behind and
// above the batter, looking down the box, so a ball flies away from the players into the picture as it left the bat.
// Screen points are 0–1 across and down, as everywhere.

/**
 * @typedef {{x:number, y:number, z:number}} Vec3
 * @typedef {'candy'|'space'|'ocean'} WorldId
 * @typedef {object} World
 * @property {WorldId} id
 * @property {string} name
 * @property {(Vec3 & {r:number})[]} bumpers floating balloons that kick the ball off them
 * @property {{x:number, z:number, r:number, h:number}[]} posts posts standing on the ground, as bouncy as the bumpers
 * @property {{x:number, z:number, r:number}[]} pads trampolines on the ground: round, they throw the ball up and on
 * @property {Vec3[]} rings
 * @property {Vec3[]} stars
 * @property {{x:number, y:number, spit: Vec3}} jackpot the hole in the back wall, and how fast it spits the ball back
 * @property {Vec3} multiball
 * @property {number[]} zoneX the edges of the scoring zones across, left to right (the walls first and last)
 * @property {number[]} zoneZ the edges of the zones away from the batter, near to far (0 and the back wall first and last)
 * @property {number[][]} zones each zone's points: zones[row][column], the row away from the batter
 *
 * @typedef {{angle:number, azimuth:number, mph:number, measured:boolean}} SwingLaunch how a ball left the bat: degrees up
 *   from level, degrees to the right of straight ahead, miles an hour, and whether the cameras measured it (else it is
 *   the spot aimed at, est.)
 */

export const GAME_ID = 'bumper-blast';

export const BUMPER_BLAST_RULES = {
  // The box: from x = -w/2 to w/2, z = 0 to d, the ground to h (an unseen roof that keeps the ball in the picture).
  field: { w: 34, d: 52, h: 20 },
  // An unseen net behind the batter, so a ball that comes back stops short of the players.
  netZ: -2,
  // The swings in a game.
  balls: 10,
  gravity: 14, // field units a second²
  ballRadius: 0.4,
  stepMs: 1000 / 240,
  frameMs: 1000 / 60,
  // No swing plays longer than this: what is still moving then stops where it is.
  maxMs: 13000,
  // The bumpers, trampolines and rails tire as a swing goes on: their kicks fade from full at fromMs to nothing at toMs,
  // everything bounces half as much by then and the ground grips, so the balls come to rest in time.
  fade: { fromMs: 6500, toMs: 10000 },
  // Where the ball starts: on the tee, in front of the batter.
  tee: { x: 0, y: 1, z: 0 },
  // The view: the eye behind and above the batter, looking down the box, tipped down by `pitch` degrees; `fov` is the
  // height of the picture in degrees.
  view: { eye: { x: 0, y: 34, z: -26 }, pitch: 34, fov: 44 },
  // The launch is kept to these (degrees): no lower or higher, and no further round to either side.
  launch: { min: -15, max: 75, azimuth: 40 },
  // How fast the ball flies (field units a second) for one that left the bat at so many mph: base + perMph × mph, never
  // over max; and no ball, however kicked, goes faster than cap (so a step never jumps through anything).
  speed: { base: 12, perMph: 0.42, max: 56, cap: 66 },
  // Measured speeds are kept between these (mph); a click is flown between minAim and maxAim.
  mph: { min: 10, max: 120, minAim: 20, maxAim: 90 },
  // A click aims at the point it shows this far away (or on the ground, if nearer), and lofts the ball `aimLift` degrees
  // above the line to it.
  aimDepth: 34,
  aimLift: 12,
  // A launch angle in here (degrees) earns the sweet-spot bonus: a line drive or a fly ball.
  sweetSpot: { min: 10, max: 35 },
  bumper: { restitution: 0.95, kick: 17 },
  // A trampoline throws the ball up at least `kick`, and on (away from its middle) at least `push`; its top is `height`.
  pad: { restitution: 0.9, kick: 15, push: 5, height: 0.3 },
  // The side and back walls are rails: they bounce the ball back into play at least `kick` fast (fading with the bumpers).
  wall: { restitution: 0.88, friction: 0.01, soundSpeed: 6, kick: 9 },
  // The ground is slick while the bumpers are fresh (`drag`), and grippy (`tiredDrag`) once they have tired.
  ground: { restitution: 0.62, drag: 0.8, tiredDrag: 4 },
  ringRadius: 1.5,
  starRadius: 1.0,
  jackpotRadius: 1.5,
  multiballRadius: 1.2,
  multiballSpeed: 12,
  multiballSpread: (30 * Math.PI) / 180,
  // A bumper or trampoline scores again for the same ball only after this long.
  coolMs: 150,
  // A ball this slow (units a second) on the ground for this long has come to rest; this slow anywhere for stuckMs is stuck.
  settle: { speed: 0.8, height: 0.6, ms: 350, stuckMs: 1500 },
  points: { bumper: 100, post: 75, pad: 50, ring: 50, star: 250, jackpot: 2000, multiball: 500, sweetSpot: 250 },
  // What counts towards the combo; every `hitsPerMultiplier` of them raise the multiplier by one, up to maxMultiplier.
  comboKinds: ['bumper', 'post', 'pad', 'ring', 'star', 'jackpot', 'multiball'],
  hitsPerMultiplier: 4,
  maxMultiplier: 5,
};

const { w: W, d: D } = BUMPER_BLAST_RULES.field;
const v = (x, y, z) => ({ x, y, z });
const b = (x, y, z, r) => ({ x, y, z, r });
const post = (x, z, r = 0.9, h = 3.5) => ({ x, z, r, h });
const ZONE_X = [-W / 2, -5.5, 5.5, W / 2];
const ZONE_Z = [0, 11.5, 21, 30, 39, D];

/** @type {Record<WorldId, World>} */
export const WORLDS = {
  candy: {
    id: 'candy',
    name: 'Candy Carnival',
    bumpers: [
      b(-4.11, 3.75, 13, 1.91), b(4.52, 5.25, 15.6, 1.91), b(0, 3.12, 20.8, 2.01), b(-7.2, 6.88, 22.1, 2.01), b(7.2, 3.75, 24.7, 2.01),
      b(0, 8.75, 28.6, 2.38), b(-8.22, 3.75, 32.5, 2.14), b(8.22, 7.5, 35.1, 2.14), b(-3.07, 9.38, 39, 2.14), b(4.11, 4.38, 41.6, 2.25),
      b(-10.27, 8.75, 46.8, 2.01), b(10.27, 9.38, 48.1, 2.01),
      b(-13.88, 5.5, 12.03, 2.27), b(-13.41, 10.1, 29.02, 1.91), b(13.66, 10.06, 24.19, 2.24), b(-3.1, 3.41, 44.97, 1.82), b(13.99, 9.22, 41.04, 1.85), b(1.64, 8.35, 47.6, 1.8),
    ],
    posts: [post(-10.27, 15.6), post(10.27, 18.2), post(-4.11, 27.3), post(4.11, 35.75), post(-12.32, 39), post(12.32, 42.9), post(14.29, 10.18), post(-14.16, 47.64), post(-4.31, 35.94), post(6.37, 10.11)],
    pads: [{ x: 0, z: 16.25, r: 2.12 }, { x: -10.27, z: 26, r: 2.12 }, { x: 10.27, z: 30.55, r: 2.12 }, { x: 0, z: 46.8, r: 2.38 }, { x: 2.87, z: 24.13, r: 2 }, { x: -7.65, z: 44.21, r: 2 }],
    rings: [v(0, 2.75, 6.5), v(0.61, 3.75, 9.75), v(-6.16, 7.5, 17.55), v(6.16, 9.38, 20.8), v(0, 13.12, 33.8), v(-10.27, 9.38, 41.6)],
    stars: [v(0, 1.88, 26), v(-12.32, 2.5, 20.8), v(12.32, 2.5, 26.65), v(0, 5.62, 35.1), v(6.16, 13.75, 28.6), v(-6.16, 9.38, 46.8)],
    jackpot: { x: 0, y: 7.5, spit: v(2.6, 4.8, -18.2) },
    multiball: v(10.27, 8.12, 11.7),
    zoneX: ZONE_X,
    zoneZ: ZONE_Z,
    zones: [[25, 50, 25], [100, 250, 100], [250, 500, 250], [500, 1000, 500], [250, 500, 250]],
  },
  space: {
    id: 'space',
    name: 'Space Bounce',
    bumpers: [
      b(4.11, 4.38, 13, 2.14), b(-5.13, 5.62, 16.9, 2.14), b(2.05, 9.38, 23.4, 2.62), b(-8.22, 3.5, 26, 2.14), b(9.24, 5, 28.6, 2.14),
      b(-2.05, 4.38, 35.1, 2.38), b(-10.27, 9.38, 36.4, 2.14), b(8.22, 9.38, 39, 2.14), b(2.05, 8.12, 44.2, 2.62), b(-8.22, 3.75, 46.8, 2.14),
      b(13.68, 7.59, 14.5, 2.15), b(-13.75, 9.79, 21.12, 2.2), b(13.79, 2.84, 41.29, 2.03), b(8.66, 2.97, 47.89, 1.99), b(13.15, 9.39, 22.74, 1.96), b(-13.93, 8.29, 28.97, 1.97),
    ],
    posts: [post(9.24, 16.9), post(-11.29, 19.5), post(0, 29.9), post(-12.32, 31.2), post(12.32, 36.4), post(-2.05, 47.15), post(13.58, 25.66), post(-12.29, 10.24), post(14.29, 10.18)],
    pads: [{ x: 0, z: 14.3, r: 2.38 }, { x: -5.13, z: 23.4, r: 2.12 }, { x: 6.16, z: 34.45, r: 2.38 }, { x: -12.32, z: 42.9, r: 2.12 }, { x: 10.27, z: 46.8, r: 2.12 }, { x: -4.13, z: 38.02, r: 2 }, { x: 5.36, z: 23.85, r: 2 }],
    rings: [v(0, 2.88, 6.5), v(0, 4.25, 10.4), v(-10.27, 8.75, 14.3), v(6.16, 12.5, 18.2), v(-4.11, 11.25, 29.9), v(10.27, 8.75, 44.2)],
    stars: [v(0, 1.88, 19.5), v(-12.32, 1.88, 24.7), v(12.32, 1.88, 22.1), v(3.07, 1.88, 40.3), v(-8.22, 13.75, 26), v(0, 9.38, 39)],
    jackpot: { x: -8.22, y: 7.5, spit: v(5.2, 4.8, -18.2) },
    multiball: v(-11.29, 6.88, 10.4),
    zoneX: ZONE_X,
    zoneZ: ZONE_Z,
    zones: [[25, 50, 25], [250, 100, 250], [100, 500, 100], [500, 250, 500], [1000, 250, 1000]],
  },
  ocean: {
    id: 'ocean',
    name: 'Ocean Party',
    bumpers: [
      b(-3.07, 3.25, 11.7, 1.54), b(3.7, 4.5, 13.65, 1.54), b(-7.81, 6, 16.9, 1.54), b(1.02, 7.25, 18.85, 1.67), b(8.22, 3.25, 19.5, 1.54),
      b(-4.11, 3.25, 23.4, 1.54), b(5.13, 9.38, 24.7, 1.67), b(-9.24, 10, 27.3, 1.54), b(2.05, 4, 28.6, 1.67), b(10.27, 6.88, 31.2, 1.54),
      b(-5.13, 6.88, 33.8, 1.67), b(4.11, 9.38, 35.1, 1.54), b(9.24, 3.25, 39, 1.54), b(-10.27, 3.75, 40.3, 1.54), b(0, 8.75, 41.6, 1.78),
      b(6.16, 5.62, 46.8, 1.67), b(-6.16, 9.38, 48.1, 1.54),
      b(13.97, 10.22, 41.84, 1.32), b(-13.73, 5.12, 47.85, 1.37), b(-12.59, 9.5, 12, 1.33), b(-13.85, 10.1, 19.66, 1.54), b(13.7, 3.89, 47.71, 1.65), b(13.66, 9.3, 20.36, 1.64), b(-2.31, 9.99, 28.19, 1.36),
    ],
    posts: [post(-11.29, 14.3, 0.7), post(12.32, 15.6, 0.7), post(-2.05, 35.1, 0.7), post(13.35, 26, 0.7), post(-13.35, 32.5, 0.7), post(-6.11, 47.32), post(-14.42, 41.31), post(7.62, 32.42), post(1.24, 11.11)],
    pads: [{ x: 0, z: 23.4, r: 1.98 }, { x: -10.27, z: 20.8, r: 1.85 }, { x: 11.29, z: 42.9, r: 1.98 }, { x: 2.08, z: 44.32, r: 2 }, { x: -6.89, z: 28.17, r: 2 }],
    rings: [v(0, 2.75, 6.5), v(0, 3.5, 9.1), v(-3.07, 10.62, 20.8), v(9.24, 11.25, 26), v(-3.07, 9.38, 37.7), v(-2.05, 3.12, 45.5)],
    stars: [v(0, 1.88, 15.6), v(-12.32, 1.88, 24.7), v(12.32, 7.5, 13), v(-13.35, 7.5, 36.4), v(4.11, 15.62, 28.6), v(5.13, 1.88, 33.8)],
    jackpot: { x: 8.22, y: 5, spit: v(-3.9, 4.8, -18.2) },
    multiball: v(-3.07, 14.38, 14.3),
    zoneX: ZONE_X,
    zoneZ: ZONE_Z,
    zones: [[25, 50, 25], [100, 250, 100], [500, 250, 500], [250, 1000, 250], [500, 250, 500]],
  },
};

export const WORLD_IDS = /** @type {WorldId[]} */ (Object.keys(WORLDS));

/** The combo multiplier after so many combo hits. */
export function multiplierFor(hits, rules = BUMPER_BLAST_RULES) {
  return Math.min(rules.maxMultiplier, 1 + Math.floor(hits / rules.hitsPerMultiplier));
}

/** Which zone a ball resting at (x, z) is in: {row, column}, each kept to the grid. */
export function zoneAt(x, z, world) {
  const find = (edges, value) => {
    for (let i = 1; i < edges.length - 1; i++) if (value < edges[i]) return i - 1;
    return edges.length - 2;
  };
  return { row: find(world.zoneZ, z), column: find(world.zoneX, x) };
}

/** A zone's points. */
export function zonePoints(zone, world) {
  return world.zones[zone.row][zone.column];
}

// ---- The view ---------------------------------------------------------------

const DEG = Math.PI / 180;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

/**
 * The camera behind the batter, for a screen of this aspect (width over height): its eye, which way is forward and up,
 * and the focal length in screen heights.
 */
export function viewFor(aspect, rules = BUMPER_BLAST_RULES) {
  const { eye, pitch, fov } = rules.view;
  const p = pitch * DEG;
  return {
    eye,
    aspect,
    forward: { x: 0, y: -Math.sin(p), z: Math.cos(p) },
    up: { x: 0, y: Math.cos(p), z: Math.sin(p) },
    focal: 0.5 / Math.tan((fov * DEG) / 2),
  };
}

/**
 * Where a point in the world is on the screen (0–1 across and down), and how far in front of the eye it is (`depth`,
 * along the view), or null behind the eye. `scale` is how many screen heights one field unit is there.
 */
export function project(p, view) {
  const d = { x: p.x - view.eye.x, y: p.y - view.eye.y, z: p.z - view.eye.z };
  const depth = d.x * view.forward.x + d.y * view.forward.y + d.z * view.forward.z;
  if (depth <= 0.05) return null;
  const up = d.x * view.up.x + d.y * view.up.y + d.z * view.up.z;
  const scale = view.focal / depth;
  return { x: 0.5 + (d.x * scale) / view.aspect, y: 0.5 - up * scale, depth, scale };
}

/** The direction from the eye through a screen point (unit length). */
export function rayThrough(point, view) {
  const cx = (point.x - 0.5) * view.aspect;
  const cy = 0.5 - point.y;
  const d = {
    x: cx + view.forward.x * view.focal + view.up.x * cy,
    y: view.forward.y * view.focal + view.up.y * cy,
    z: view.forward.z * view.focal + view.up.z * cy,
  };
  const len = Math.hypot(d.x, d.y, d.z);
  return { x: d.x / len, y: d.y / len, z: d.z / len };
}

// ---- A swing -----------------------------------------------------------------

/** The speed the ball flies at (field units a second) for one that left the bat at `mph`. */
export function flySpeed(mph, rules = BUMPER_BLAST_RULES) {
  const s = rules.speed;
  return Math.min(s.max, s.base + s.perMph * mph);
}

/**
 * A click, or a ball whose launch wasn't measured: the ball is sent towards the point the spot shows (on the ground if
 * that is nearer than `aimDepth`, else that far away), lofted a little above the line to it, just fast enough to get
 * there; so a tap shows where it goes.
 * @param {{x:number, y:number}} point the screen point (0–1; kept to the screen)
 * @param {number} aspect
 * @returns {{angle:number, azimuth:number, mph:number}}
 */
export function aimAt(point, aspect, rules = BUMPER_BLAST_RULES) {
  const view = viewFor(aspect, rules);
  const ray = rayThrough({ x: clamp(point.x, 0, 1), y: clamp(point.y, 0, 1) }, view);
  const { eye } = view;
  const tee = rules.tee;
  let t = (rules.aimDepth - eye.z) / ray.z;
  if (ray.y < 0) t = Math.min(t, (0 - eye.y) / ray.y);
  const target = { x: eye.x + ray.x * t, y: eye.y + ray.y * t, z: eye.z + ray.z * t };
  const dx = target.x - tee.x;
  const dz = Math.max(1, target.z - tee.z);
  const along = Math.hypot(dx, dz);
  const rise = target.y + rules.ballRadius - tee.y; // the ball's bottom, not its middle, on the spot
  const azimuth = clamp(Math.atan2(dx, dz) / DEG, -rules.launch.azimuth, rules.launch.azimuth);
  const angle = clamp(Math.atan2(rise, along) / DEG + rules.aimLift, rules.launch.min, rules.launch.max);
  // The speed that carries the ball, at that angle, through the target: along² g / (2 cos² (along tan - rise)).
  const a = angle * DEG;
  const drop = along * Math.tan(a) - rise;
  const speed = drop > 0.01 ? Math.sqrt((rules.gravity * along * along) / (2 * Math.cos(a) ** 2 * drop)) : flySpeed(rules.mph.maxAim, rules);
  const mph = clamp((speed - rules.speed.base) / rules.speed.perMph, rules.mph.minAim, rules.mph.maxAim);
  return { angle, azimuth, mph };
}

/**
 * How a hit sends the ball into the world. Where both cameras followed the ball off the bat (`hit.launch`, with a
 * speed), it flies at its launch angle, spray and exit speed: measured. Anything else is sent towards the spot it hit
 * (est.), at the speed it arrived at if a camera measured that.
 * @param {{x:number, y:number, speedMph?: number|null, launch?: import('./throw-tracker.js').Launch|null}} hit
 * @param {number} aspect the screen's width over its height
 * @returns {SwingLaunch}
 */
export function launchFor(hit, aspect, rules = BUMPER_BLAST_RULES) {
  const launch = hit.launch ?? null;
  if (launch && Number.isFinite(launch.elevation) && Number.isFinite(launch.speedMph)) {
    return {
      angle: clamp(launch.elevation, rules.launch.min, rules.launch.max),
      azimuth: Number.isFinite(launch.azimuth) ? clamp(launch.azimuth, -rules.launch.azimuth, rules.launch.azimuth) : 0,
      mph: clamp(launch.speedMph, rules.mph.min, rules.mph.max),
      measured: true,
    };
  }
  const aim = aimAt(hit, aspect, rules);
  const mph = Number.isFinite(hit.speedMph) ? clamp(hit.speedMph, rules.mph.min, rules.mph.max) : aim.mph;
  return { ...aim, mph, measured: false };
}

/** The big word for a swing's points. */
export function swingWord(points) {
  if (points >= 6000) return 'MEGA BLAST!';
  if (points >= 3000) return 'SUPER!';
  if (points >= 1500) return 'AWESOME!';
  if (points >= 700) return 'GREAT!';
  return 'NICE!';
}

// ---- The game -----------------------------------------------------------------

/**
 * @typedef {object} Game
 * @property {WorldId} world
 * @property {number} balls how many swings it has
 * @property {number[]} swings each swing's points
 * @property {number} score
 * @property {number} best the best single swing
 * @property {boolean} over
 */

/** @returns {Game} */
export function newGame(world, balls = BUMPER_BLAST_RULES.balls) {
  return { world, balls, swings: [], score: 0, best: 0, over: false };
}

/** The game after a swing that scored `points`. */
export function addSwing(game, points) {
  if (game.over) return game;
  const swings = [...game.swings, points];
  return { ...game, swings, score: game.score + points, best: Math.max(game.best, points), over: swings.length >= game.balls };
}

/** How many swings are left. */
export function ballsLeft(game) {
  return game.balls - game.swings.length;
}

/** The key a world's best score is saved under. */
export function bestKey(world) {
  return `${GAME_ID}-${world}`;
}

/** Stars for a whole game (1 to 3): what the end screen shows. */
export function starsFor(score) {
  if (score >= 25000) return 3;
  if (score >= 12000) return 2;
  return 1;
}
