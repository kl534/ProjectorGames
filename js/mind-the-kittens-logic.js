// Mind the Kittens rules, kept free of the browser so they can be unit-tested: the defensive alignments the
// kittens take, the raccoon in the hole each one leaves, a swing played against them, and the drill.
//
// A hitting drill on Batter Up's ballpark. Kittens have taken the field where the fielders would be, in a
// different alignment for each ball (straight up, shifted, infield in, outfield back or in), and a raccoon sits
// in the hole that alignment leaves. The kittens never move: each one is as big as the ground its fielder would
// cover, and it is drawn exactly that big, so what the picture shows is what counts. Each ball is flown as it left
// the bat (exit speed, launch angle and spray, measured by the cameras): one that runs into a kitten (or flies
// into one low enough) hit it; one that runs into the raccoon first bonks it, and scores at once; anything else
// that stays fair found the hole, a single to a home run by how far it carries. A drill is a set number of balls.
//
// Field positions are in feet as in gap-shot-logic.js (home plate at the origin, +y out to centre field, +x
// towards first base). Spray is in radians, + towards right field.

import { BATTER_VIEW, LEVELS, diamondOf, fenceOf, fieldersOf, hitFor } from './gap-shot-logic.js';
import { ballAt, isFair, simulateBall } from './gap-shot-physics.js';

/**
 * @typedef {import('./gap-shot-logic.js').Level} Level
 * @typedef {import('./gap-shot-logic.js').LevelId} LevelId
 * @typedef {keyof typeof ALIGNMENTS} AlignmentId
 * @typedef {{x:number, y:number}} Point
 * @typedef {{id:string, spot:Point, r:number, h:number}} Kitten a kitten standing still at `spot`: the ground it
 *   covers is a circle `r` feet round it, and it is `h` feet tall (a ball within `r` of its spot and no higher hits it)
 * @typedef {Record<string, Kitten>} Kittens the defence, by position (no catcher)
 * @typedef {{id:'single'|'double'|'triple'|'homer'|'out'|'foul'|'raccoon', word:string}} Outcome
 * @typedef {object} Aimed how a ball left the bat
 * @property {number} spray radians
 * @property {number} launch radians
 * @property {number} speed ft/s
 * @property {number|null} mph the measured exit speed, null if it wasn't measured
 * @property {boolean} measured both cameras followed it off the bat
 * @typedef {object} Swing a ball played against the kittens
 * @property {AlignmentId} alignment
 * @property {LevelId} level
 * @property {boolean} measured
 * @property {number} spray
 * @property {number} launch
 * @property {number} speed
 * @property {number|null} mph
 * @property {Outcome} outcome single… home run, out (a kitten), foul or raccoon
 * @property {'hole'|'kitten'|'foul'} verdict found the hole (the raccoon too), hit a kitten, or foul
 * @property {string|null} kitten the position of the kitten that was hit
 * @property {boolean} raccoon the ball ran into the raccoon (before anything else)
 * @property {number} points
 * @property {number} carry feet, where it first came down (in an open park)
 * @property {number} hang seconds in the air
 * @property {{x:number, y:number, kind:'hit'|'out'|'homer'|'foul'}} marker where it came down, or hit a kitten or
 *   the raccoon
 * @property {number} endT when the replay stops (seconds): at the kitten or raccoon it hit, over the fence, down
 *   foul, or once a fair ball has come down and is on its way
 * @property {(t:number) => {x:number, y:number, z:number}} ball where the ball is at play time `t` (seconds),
 *   still at the end
 */

const DEG = Math.PI / 180;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export const GAME_ID = 'mind-the-kittens';

export const MIND_THE_KITTENS_RULES = {
  // Balls in a drill.
  balls: 10,
  // A bonked raccoon scores this, and nothing else for that ball.
  points: { single: 1, double: 2, triple: 3, homer: 4, out: -2, foul: 0, raccoon: 5 },
  // How far round its spot each kitten covers (feet, on a full-size field: the pitcher and the infielders in
  // proportion to the level's infield, the outfielders to its fence), and how tall a kitten is for how wide
  // (crouched ready, paws out: mind-the-kittens-art.js draws it 2 / tall times as wide as it is tall).
  reach: { P: 8, '1B': 14, '2B': 15, SS: 15, '3B': 14, LF: 40, CF: 42, RF: 40 },
  tall: 0.9,
  // The raccoon covers this far round its spot (feet, at Pro; less in a smaller park), and is this tall for how
  // wide (drawn 0.91 as wide as tall).
  raccoonReach: 12,
  raccoonTall: 2 / 0.91,
  // A fair ball counts as a single when it first comes down within this share of the way to the fence, a double
  // within the second, else a triple (and one off the wall on the fly is a triple).
  bases: { single: 0.55, double: 0.85 },
  // After a fair ball first comes down the replay follows it this long (seconds); a ground ball, until it is this
  // share of the way to the fence (past the infield) or stops. No replay lasts longer than `longestPlay`.
  followMs: 500,
  throughInfield: 0.5,
  longestPlay: 8,
  // A swing on a click is aimed to come down where it was clicked: on the infield at a launch angle between these
  // (degrees), beyond it a fly ball at the higher.
  aimLaunch: { min: -6, max: 35 },
  // A click further out than this share of the way to the fence is a fly ball.
  aimFly: 0.35,
  // Hard hit: MLB's definition (mph).
  hardHitMph: 95,
};

const INFIELD = ['1B', '2B', 'SS', '3B'];
const OUTFIELD = ['LF', 'CF', 'RF'];
// In a shift the first baseman holds near his bag; the others turn round home plate (degrees, + towards right).
const TURNERS = ['2B', 'SS', '3B'];

/**
 * The alignments: what the drill calls out (`name`), what to do about it (`cue`), how the kittens move from where
 * the level's fielders stand, and the holes they leave, where the raccoon sits (one picked at random): `deg` the
 * spray, `k` the share of the way to the fence. Each hole was chosen where a ball aimed 15 feet off it (at Pro, less
 * in a smaller park) still falls in at every level, and a shift's holes are outs against the opposite shift and
 * against a defence straight up (tests check both).
 * - `infieldTurn`/`outfieldTurn`: degrees round home plate (+ towards right field), kept inside the lines.
 * - `infieldDepth`/`outfieldDepth`: times as far from home plate (an outfielder stays in front of the fence).
 */
export const ALIGNMENTS = {
  straight: {
    name: 'Straight up', cue: 'Find a gap',
    holes: [{ deg: -16, k: 0.85 }, { deg: 16, k: 0.85 }],
  },
  shiftLeft: {
    name: 'Shifted to the left side', cue: 'Go the other way: hit it to right',
    infieldTurn: -18, outfieldTurn: -14,
    holes: [{ deg: 37, k: 0.86 }],
  },
  shiftRight: {
    name: 'Shifted to the right side', cue: 'Go the other way: hit it to left',
    infieldTurn: 18, outfieldTurn: 14,
    holes: [{ deg: -37, k: 0.86 }],
  },
  infieldIn: {
    name: 'Infield in', cue: 'Hit it hard past them, up the middle',
    infieldDepth: 0.72,
    holes: [{ deg: 0, k: 0.5 }],
  },
  outfieldBack: {
    name: 'Outfield back', cue: 'Drop one in front of them',
    outfieldDepth: 1.12,
    holes: [{ deg: 0, k: 0.52 }, { deg: -28, k: 0.7 }, { deg: 28, k: 0.7 }],
  },
  outfieldIn: {
    name: 'Outfield in', cue: 'Drive it over their heads',
    outfieldDepth: 0.8,
    holes: [{ deg: -16, k: 0.88 }, { deg: 0, k: 0.92 }, { deg: 16, k: 0.88 }],
  },
};

export const ALIGNMENT_IDS = /** @type {AlignmentId[]} */ (Object.keys(ALIGNMENTS));

const polar = (p) => ({ deg: Math.atan2(p.x, p.y) / DEG, r: Math.hypot(p.x, p.y) });
const fromPolar = (deg, r) => ({ x: r * Math.sin(deg * DEG), y: r * Math.cos(deg * DEG) });

/**
 * The kittens of a level in an alignment: standing where the alignment puts the level's fielders (no catcher), each
 * as big as the ground it covers.
 * @param {Level} level
 * @param {AlignmentId} alignment
 * @returns {Kittens}
 */
export function kittensFor(level, alignment, rules = MIND_THE_KITTENS_RULES) {
  const a = ALIGNMENTS[alignment];
  const fence = fenceOf(level);
  const inScale = diamondOf(level).scale;
  const outScale = fence.radiusAt(0) / fenceOf(LEVELS.pro).radiusAt(0);
  const fielders = fieldersOf(level);
  const out = {};
  for (const [id, f] of Object.entries(fielders)) {
    if (!(id in rules.reach)) continue;
    const r = rules.reach[id] * (OUTFIELD.includes(id) ? outScale : inScale);
    const sized = (spot) => ({ id, spot, r, h: r * rules.tall });
    const turn = (TURNERS.includes(id) && a.infieldTurn) || (OUTFIELD.includes(id) && a.outfieldTurn) || 0;
    const depth = (INFIELD.includes(id) && a.infieldDepth) || (OUTFIELD.includes(id) && a.outfieldDepth) || 1;
    if (!turn && depth === 1) {
      out[id] = sized(f.spot);
      continue;
    }
    let { deg, r: far } = polar(f.spot);
    deg = clamp(deg + turn, OUTFIELD.includes(id) ? -42 : -40, OUTFIELD.includes(id) ? 42 : 40);
    far *= depth;
    if (OUTFIELD.includes(id)) far = Math.min(far, fence.radiusAt(deg) - 15);
    out[id] = sized(fromPolar(deg, far));
  }
  return out;
}

/** How far round its spot the raccoon covers (feet) at a level, and how tall it is. */
export function raccoonSize(level, rules = MIND_THE_KITTENS_RULES) {
  const r = rules.raccoonReach * (fenceOf(level).radiusAt(0) / fenceOf(LEVELS.pro).radiusAt(0)) ** 0.5;
  return { r, h: r * rules.raccoonTall };
}

/** Where the raccoon sits for an alignment: in one of the holes it leaves (`pick`, 0–1, chooses which). */
export function raccoonSpot(level, alignment, pick = 0) {
  const { holes } = ALIGNMENTS[alignment];
  const { deg, k } = holes[Math.min(holes.length - 1, Math.floor(pick * holes.length))];
  return fromPolar(deg, k * fenceOf(level).radiusAt(deg));
}

/**
 * The alignment of each ball of a drill: straight up first, then the others in a shuffled order, again and again,
 * never the same twice running.
 * @returns {AlignmentId[]}
 */
export function drillFor(balls, random = Math.random) {
  const out = /** @type {AlignmentId[]} */ (['straight']);
  while (out.length < balls) {
    const bag = [...ALIGNMENT_IDS];
    for (let i = bag.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [bag[i], bag[j]] = [bag[j], bag[i]];
    }
    for (const id of bag) if (out.length < balls && id !== out[out.length - 1]) out.push(id);
  }
  return out;
}

// ---- A swing --------------------------------------------------------------------------------------

const OPEN_FENCE = { radiusAt: () => 1e5, height: 0 };
const LOOK_STEP = 0.01; // seconds between the moments a flight is checked against the kittens and the raccoon

/**
 * How a ball the cameras reported left the bat: as Batting Practice's `shotFor` takes it. Measured where both
 * cameras followed it off the bat (the spray is the launch's azimuth); else estimated from the screen.
 * @param {{x:number, y:number, launch?: import('./throw-tracker.js').Launch|null}} hit
 * @param {number} aspect the screen's width over its height
 * @param {Level} level
 * @returns {Aimed}
 */
export function aimedFromHit(hit, aspect, level) {
  const aimed = hitFor(hit, aspect, level);
  const launched = hit.launch ?? null;
  const azimuth = launched && Number.isFinite(launched.azimuth) ? launched.azimuth : null;
  const spray = azimuth === null ? aimed.spray : clamp(azimuth * DEG, -BATTER_VIEW.spray.max, BATTER_VIEW.spray.max);
  const measured = azimuth !== null && Number.isFinite(launched.elevation) && aimed.mph !== null;
  return { spray, launch: aimed.launch, speed: aimed.speed, mph: aimed.mph, measured };
}

/** Where a ball first comes down in an open park (feet from home plate). */
function carryOf(speed, spray, launch) {
  const flight = simulateBall({ speed, spray, launch }, OPEN_FENCE);
  const land = flight.firstGround ?? flight.end;
  return Math.hypot(land.x, land.y);
}

/**
 * A ball aimed to come down at `point` (a click on the field: an estimate). On the infield (short of
 * `aimFly`), a ground ball or liner there at the level's exit speed: the launch angle that carries it there, as
 * low as will do. Beyond, a fly ball at `aimLaunch.max` that floats over the infield kittens, only as fast as it takes
 * (at most the level's exit speed, for a point out of reach).
 * @returns {Aimed}
 */
export function aimAt(point, level, rules = MIND_THE_KITTENS_RULES) {
  const spray = Math.atan2(point.x, point.y);
  const want = Math.hypot(point.x, point.y);
  const top = rules.aimLaunch.max * DEG;
  if (want > rules.aimFly * fenceOf(level).radiusAt(spray / DEG)) {
    let lo = 0.2 * level.speed;
    let hi = level.speed;
    if (carryOf(hi, spray, top) <= want) lo = hi;
    for (let i = 0; i < 30 && hi - lo > 1e-3; i++) {
      const mid = (lo + hi) / 2;
      if (carryOf(mid, spray, top) < want) lo = mid;
      else hi = mid;
    }
    return { spray, launch: top, speed: lo, mph: null, measured: false };
  }
  let lo = rules.aimLaunch.min * DEG;
  let hi = top;
  if (carryOf(level.speed, spray, hi) <= want) lo = hi;
  for (let i = 0; i < 30 && hi - lo > 1e-4; i++) {
    const mid = (lo + hi) / 2;
    if (carryOf(level.speed, spray, mid) < want) lo = mid;
    else hi = mid;
  }
  return { spray, launch: lo, speed: level.speed, mph: null, measured: false };
}

/** Whether the ball at `b` is in a critter standing at `spot` (within `r` of it, and no higher than `h`). */
const inside = (b, spot, r, h) => b.z <= h && Math.hypot(b.x - spot.x, b.y - spot.y) <= r;

/**
 * A ball played against the kittens: its flight through the park (the fence and all), the first kitten or the raccoon
 * it runs into, and what it comes to.
 * @param {Aimed} aimed
 * @param {Level} level
 * @param {AlignmentId} alignment
 * @param {Point} raccoon where the raccoon sits
 * @returns {Swing}
 */
export function swingFor(aimed, level, alignment, raccoon, rules = MIND_THE_KITTENS_RULES) {
  const { spray, launch, speed } = aimed;
  const fence = fenceOf(level);
  const sim = simulateBall({ speed, spray, launch }, fence);
  const ball = (t) => ballAt(sim.samples, t);
  const down = sim.firstGround;
  const fair = sim.overFence ? true : down ? isFair(down.x, down.y) : false;

  // Where the flight ends, if it hits nothing: over the fence, down foul, or a fair ball a moment after it comes down
  // (a ground ball once it is through the infield).
  let lastT;
  if (sim.overFence) lastT = sim.overFence.t;
  else if (!fair) lastT = down?.t ?? sim.end.t;
  else {
    const through = sim.samples.find((p) => Math.hypot(p.x, p.y) >= rules.throughInfield * fence.radiusAt(sprayOf(p)));
    lastT = Math.max(down.t + rules.followMs / 1000, through?.t ?? sim.end.t);
  }
  lastT = Math.min(lastT, sim.end.t, rules.longestPlay);

  // The first kitten, or the raccoon, it runs into on the way.
  const kittens = Object.values(kittensFor(level, alignment, rules));
  const critter = raccoonSize(level, rules);
  let struck = null;
  for (let t = 0; t <= lastT + 1e-9 && !struck; t += LOOK_STEP) {
    const b = ball(t);
    const kitten = kittens.find((k) => inside(b, k.spot, k.r, k.h));
    if (kitten) struck = { t, b, kitten: kitten.id };
    else if (inside(b, raccoon, critter.r, critter.h)) struck = { t, b, raccoon: true };
  }

  let outcome;
  let marker;
  let endT;
  if (struck) {
    endT = struck.t;
    marker = { x: struck.b.x, y: struck.b.y, kind: struck.kitten ? 'out' : 'hit' };
    outcome = struck.kitten ? { id: 'out', word: outWord(struck.b, launch) } : { id: 'raccoon', word: 'BONK' };
  } else {
    endT = lastT;
    if (sim.overFence) {
      outcome = { id: 'homer', word: 'HOME RUN' };
      marker = { x: sim.overFence.x, y: sim.overFence.y, kind: 'homer' };
    } else if (!fair) {
      outcome = { id: 'foul', word: 'FOUL' };
      const at = down ?? sim.end;
      marker = { x: at.x, y: at.y, kind: 'foul' };
    } else {
      const share = Math.hypot(down.x, down.y) / fence.radiusAt(sprayOf(down));
      const offWall = sim.wallHits.length && sim.wallHits[0].t < down.t;
      const id = offWall || share >= rules.bases.double ? 'triple' : share >= rules.bases.single ? 'double' : 'single';
      outcome = { id, word: id.toUpperCase() };
      marker = { x: down.x, y: down.y, kind: 'hit' };
    }
  }
  const verdict = outcome.id === 'foul' ? 'foul' : outcome.id === 'out' ? 'kitten' : 'hole';
  const flight = simulateBall({ speed, spray, launch }, OPEN_FENCE);
  const land = flight.firstGround ?? flight.end;
  return {
    alignment,
    level: level.id,
    measured: aimed.measured,
    spray,
    launch,
    speed,
    mph: aimed.mph,
    outcome,
    verdict,
    kitten: struck?.kitten ?? null,
    raccoon: Boolean(struck?.raccoon),
    points: rules.points[outcome.id],
    carry: Math.hypot(land.x, land.y),
    hang: land.t,
    marker,
    endT,
    ball,
  };
}

/** A point's spray, in degrees (for the fence there). */
const sprayOf = (p) => Math.atan2(p.x, p.y) / DEG;

/** How a ball that hit a kitten got there: along the ground, or in the air (a pop, fly or line drive by its launch). */
function outWord(b, launch) {
  if (b.z <= 0.5) return 'GROUND OUT';
  return launch > 50 * DEG ? 'POP OUT' : launch > 25 * DEG ? 'FLY OUT' : 'LINE OUT';
}

// ---- The drill -----------------------------------------------------------------------------------

/**
 * A new drill at a level: each ball's alignment and where its raccoon sits, and the swings so far.
 * @param {LevelId} level
 */
export function newDrill(level, balls = MIND_THE_KITTENS_RULES.balls, random = Math.random) {
  const lev = LEVELS[level];
  const plan = drillFor(balls, random).map((alignment) => ({ alignment, raccoon: raccoonSpot(lev, alignment, random()) }));
  return { level, balls, plan, swings: /** @type {Swing[]} */ ([]) };
}

/** The ball to be hit next (its alignment and raccoon), or null once the drill is done. */
export function currentBall(drill) {
  return drill.plan[drill.swings.length] ?? null;
}

/** The drill with one more swing. */
export function addSwing(drill, swing) {
  return { ...drill, swings: [...drill.swings, swing] };
}

export function isDone(drill) {
  return drill.swings.length >= drill.balls;
}

/** The drill's numbers so far. Exit speeds only of swings that were measured. */
export function summary(drill, rules = MIND_THE_KITTENS_RULES) {
  const s = drill.swings;
  const count = (fn) => s.filter(fn).length;
  const mphs = s.filter((w) => w.measured && w.mph !== null).map((w) => w.mph);
  return {
    swings: s.length,
    hits: count((w) => w.verdict === 'hole'),
    kittens: count((w) => w.verdict === 'kitten'),
    fouls: count((w) => w.verdict === 'foul'),
    raccoons: count((w) => w.raccoon),
    points: s.reduce((sum, w) => sum + w.points, 0),
    measured: mphs.length,
    avgMph: mphs.length ? mphs.reduce((a, b) => a + b, 0) / mphs.length : null,
    hardHitPct: mphs.length ? Math.round((100 * mphs.filter((m) => m >= rules.hardHitMph).length) / mphs.length) : null,
  };
}

/** The key a level's best score is saved under. */
export function bestKey(level) {
  return `${GAME_ID}:${level}`;
}

// ---- What a swing says ------------------------------------------------------------------------------

const POSITION_NAMES = {
  P: 'pitcher', '1B': 'first base', '2B': 'second base', SS: 'shortstop', '3B': 'third base',
  LF: 'left field', CF: 'centre field', RF: 'right field',
};

/** The big word for a swing. */
export function verdictWord(swing) {
  if (swing.verdict === 'kitten') return 'You hit a kitten!';
  if (swing.verdict === 'foul') return 'Foul ball';
  return swing.raccoon ? 'Bonked the raccoon!' : 'Found the hole!';
}

/** The line under it: what happened. */
export function outcomeLine(swing) {
  if (swing.raccoon) return 'Right on the nose';
  const name = swing.outcome.word[0] + swing.outcome.word.slice(1).toLowerCase();
  if (swing.verdict === 'kitten') return `${name}: right into the ${POSITION_NAMES[swing.kitten] ?? 'kitten'} kitten`;
  return name;
}
