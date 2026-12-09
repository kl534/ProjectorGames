// Distance Climber rules, kept free of the browser so they can be unit-tested: how far a swing carries, whether it
// climbed, and the run.
//
// Hit the first ball 30 feet or more, then every ball at least as far as the one before. The distance is worked out
// from how the ball left the bat alone (exit speed and launch angle, measured by the cameras): Batter Up's physics
// (gap-shot-physics.js) flies a baseball through an open park, with no fence or fielder in the way, to where it first
// comes down (its carry, as HitTrax gives it). A ball that comes down short, or foul, ends the run. The score is how
// many balls climbed; the best score is saved.
//
// Field positions are in feet as in gap-shot-logic.js (home plate at the origin, +y out to centre field, +x towards
// first base). Spray and launch are in radians, the spray + towards right field.

import { BATTER_VIEW, LEVELS, hitFor } from './gap-shot-logic.js';
import { isFair, simulateBall } from './gap-shot-physics.js';

/**
 * @typedef {import('./gap-shot-logic.js').Level} Level
 * @typedef {object} Aimed how a ball left the bat
 * @property {number} spray radians
 * @property {number} launch radians
 * @property {number} speed ft/s
 * @property {number|null} mph the measured exit speed, null if it wasn't measured
 * @property {boolean} measured both cameras followed it off the bat
 * @typedef {'climb'|'short'|'foul'} Verdict
 * @typedef {object} Swing one ball and what it came to
 * @property {boolean} measured
 * @property {number} spray
 * @property {number} launch
 * @property {number} speed
 * @property {number|null} mph
 * @property {number} carry feet to where it first comes down
 * @property {number} distance the carry to the nearest foot: what is shown and what counts
 * @property {number} hang seconds in the air
 * @property {number} apex feet, the top of its flight
 * @property {{x:number, y:number}} landing where it first comes down
 * @property {boolean} fair
 * @property {number} target feet it had to reach
 * @property {Verdict} verdict
 * @typedef {object} Run
 * @property {number} target feet the next ball must reach
 * @property {Swing[]} swings every ball, oldest first
 * @property {number} score balls that climbed
 * @property {boolean} over a ball came down short or foul
 */

const DEG = Math.PI / 180;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export const GAME_ID = 'distance-climber';

export const DISTANCE_CLIMBER_RULES = {
  // The first ball must carry this far (feet).
  start: 30,
  // The park the game is drawn in, whose exit speed an estimated swing (one not measured off the bat) is given.
  level: 'pro',
  // A click on the field sends a ball at this launch angle (degrees), just hard enough to come down there, and no
  // harder than this (mph).
  aimLaunch: 28,
  aimMaxMph: 125,
};

const OPEN_FENCE = { radiusAt: () => 1e5, height: 0 };

/** The level the game is played in. */
export function levelOf(rules = DISTANCE_CLIMBER_RULES) {
  return LEVELS[rules.level];
}

/**
 * How a ball the cameras reported left the bat, as Batting Practice takes it: measured where both cameras followed it
 * off the bat (the spray is the launch's azimuth), else estimated from the screen and the level.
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

/**
 * A ball's flight in an open park: where it first comes down, how far that is, how long it hung up and how high it went.
 * @param {{spray:number, launch:number, speed:number}} aimed
 */
export function flightOf({ spray, launch, speed }) {
  const flight = simulateBall({ speed, spray, launch }, OPEN_FENCE);
  const land = flight.firstGround ?? flight.end;
  let apex = 0;
  for (const s of flight.samples) {
    if (s.t > land.t) break;
    apex = Math.max(apex, s.z);
  }
  return {
    carry: Math.hypot(land.x, land.y),
    hang: land.t,
    apex,
    landing: { x: land.x, y: land.y },
    fair: isFair(land.x, land.y),
  };
}

/**
 * A click on the field (an estimate): a ball at `aimLaunch` that comes down at `point`, only as hard as it takes, up to
 * `aimMaxMph` for a point out of reach.
 * @param {{x:number, y:number}} point feet
 * @returns {Aimed}
 */
export function aimAt(point, rules = DISTANCE_CLIMBER_RULES) {
  const spray = Math.atan2(point.x, point.y);
  const want = Math.hypot(point.x, point.y);
  const launch = rules.aimLaunch * DEG;
  let lo = 5;
  let hi = (rules.aimMaxMph * 5280) / 3600;
  if (flightOf({ spray, launch, speed: hi }).carry <= want) lo = hi;
  for (let i = 0; i < 30 && hi - lo > 1e-3; i++) {
    const mid = (lo + hi) / 2;
    if (flightOf({ spray, launch, speed: mid }).carry < want) lo = mid;
    else hi = mid;
  }
  return { spray, launch, speed: lo, mph: null, measured: false };
}

/**
 * What a ball comes to against the distance it had to reach: foul (it came down outside the lines), short, or a
 * climb (to the nearest foot, at least as far).
 * @param {Aimed} aimed
 * @param {number} target feet
 * @returns {Swing}
 */
export function swingFor(aimed, target) {
  const flight = flightOf(aimed);
  const distance = Math.round(flight.carry);
  const verdict = !flight.fair ? 'foul' : distance >= target ? 'climb' : 'short';
  return { ...aimed, ...flight, distance, target, verdict };
}

// ---- The run ---------------------------------------------------------------------------------

/** @returns {Run} */
export function newRun(rules = DISTANCE_CLIMBER_RULES) {
  return { target: rules.start, swings: [], score: 0, over: false };
}

/**
 * The run with one more ball: a climb scores and sets the next target at its distance; anything else ends the run.
 * @param {Run} run
 * @param {Aimed} aimed
 * @returns {{run: Run, swing: Swing}}
 */
export function swingAt(run, aimed) {
  const swing = swingFor(aimed, run.target);
  const climbed = swing.verdict === 'climb';
  return {
    swing,
    run: {
      target: climbed ? swing.distance : run.target,
      swings: [...run.swings, swing],
      score: run.score + (climbed ? 1 : 0),
      over: !climbed,
    },
  };
}

/** The furthest ball of a run that climbed (feet), or 0. */
export function longestOf(run) {
  return run.swings.reduce((most, s) => (s.verdict === 'climb' ? Math.max(most, s.distance) : most), 0);
}

// ---- What a swing says ------------------------------------------------------------------------

/** The big word for a swing. */
export function verdictWord(swing) {
  if (swing.verdict === 'climb') return 'Climbed!';
  return swing.verdict === 'foul' ? 'Foul ball!' : 'Too short!';
}

/** The line under it. */
export function verdictLine(swing) {
  if (swing.verdict === 'climb') return `${swing.distance} ft: beat ${swing.target} ft`;
  if (swing.verdict === 'foul') return `${swing.distance} ft, but foul`;
  return `${swing.distance} ft: needed ${swing.target} ft`;
}
