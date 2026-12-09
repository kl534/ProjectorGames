// Around the World rules, kept free of the browser so they can be unit-tested: hitting the ball where it is called, to
// left-centre, up the middle or to right-centre. Every target is a zone of spray angles (degrees from straight out to
// centre field, + towards right field), and a swing hits it when its spray is inside the zone, or within the level's
// grace of it. The Ultimate mode calls a kind of hit too (Launch Lab's bands), and a swing must hit both.
//
// Three modes:
// - world: around the world: left-centre, centre, right-centre and back (`WORLD`), as many swings as each takes. The
//   swings it took are the score, lower is better.
// - calls: `CALLS.swings` swings, each at a zone called at random (`callsFor`). The zones hit are the score, higher is
//   better.
// - ultimate: around the world twice, first on a line then in the air (`ULTIMATE`): direction and launch angle both.
//   Lower is better.
//
// A swing's spray and launch angle are Batting Practice's (`shotFor`): measured where both cameras saw it leave the bat,
// else estimated (a click's spray is how far across the screen it was, as in Batter Up).

import { GRACE as LAUNCH_GRACE, KINDS, bandText, judge } from './launch-lab-logic.js';

/**
 * @typedef {import('./gap-shot-logic.js').LevelId} LevelId
 * @typedef {'world'|'calls'|'ultimate'} ModeId
 * @typedef {import('./launch-lab-logic.js').Band} Band
 * @typedef {import('./launch-lab-logic.js').Verdict} Verdict
 * @typedef {'leftCentre'|'centre'|'rightCentre'} ZoneId
 * @typedef {'liner'|'fly'} KindId
 *
 * @typedef {object} Target
 * @property {string} id
 * @property {ZoneId} zone
 * @property {Band} spray the zone's spray angles, degrees (+ towards right field)
 * @property {KindId|null} kind in Ultimate, the kind of hit it must be too
 * @property {Band|null} band its launch angles
 * @property {string} ask "Left-centre", "Line drive to left-centre"
 * @property {string} how "between the left and centre fielders"
 *
 * @typedef {object} Result how a swing did against a target
 * @property {boolean} hit it hit the zone (and in Ultimate the band too)
 * @property {boolean} inside it was inside both, not only within the grace
 * @property {Verdict} spray against the zone (`launch` is its spray, degrees)
 * @property {Verdict|null} launch against the band, in Ultimate
 */

export const GAME_ID = 'around-the-world';

/** The zones, in spray degrees: the three gaps between and through the outfielders, each 20° wide. */
export const ZONES = {
  leftCentre: { name: 'Left-centre', short: 'LC', spray: { lo: -30, hi: -10 }, how: 'between the left and centre fielders' },
  centre: { name: 'Centre', short: 'C', spray: { lo: -10, hi: 10 }, how: 'straight back up the middle' },
  rightCentre: { name: 'Right-centre', short: 'RC', spray: { lo: 10, hi: 30 }, how: 'between the centre and right fielders' },
};
export const ZONE_IDS = /** @type {ZoneId[]} */ (Object.keys(ZONES));

/** How far outside a zone (degrees) a swing still counts, by level. The launch angle's is Launch Lab's. */
export const SPRAY_GRACE = { little: 6, high: 4, pro: 2 };

export const WORLD = ['leftCentre', 'centre', 'rightCentre', 'centre', 'leftCentre'];
export const ULTIMATE = [
  ['leftCentre', 'liner'], ['centre', 'liner'], ['rightCentre', 'liner'],
  ['rightCentre', 'fly'], ['centre', 'fly'], ['leftCentre', 'fly'],
];
export const CALLS = { swings: 10 };

export const MODES = {
  world: { name: 'Around the World', label: 'AROUND', lowerIsBetter: true },
  calls: { name: 'Call It', label: 'CALL IT', lowerIsBetter: false },
  ultimate: { name: 'Ultimate', label: 'ULTIMATE', lowerIsBetter: true },
};
export const MODE_IDS = /** @type {ModeId[]} */ (Object.keys(MODES));

/** A target: a zone, and in Ultimate a kind of hit. */
export function targetFor(zone, kind = null, id = zone) {
  const z = ZONES[zone];
  const k = kind ? KINDS[kind] : null;
  return {
    id,
    zone,
    spray: z.spray,
    kind,
    band: k ? k.band : null,
    ask: k ? `${k.name} to ${z.name.toLowerCase()}` : z.name,
    how: z.how,
  };
}

/** A zone's spray angles in words: "30° L to 10° L", "10° L to 10° R". */
export function sprayText(spray) {
  const side = (deg) => (deg === 0 ? '0°' : `${Math.abs(deg)}° ${deg < 0 ? 'L' : 'R'}`);
  return `${side(spray.lo)} to ${side(spray.hi)}`;
}
export { bandText };

/** One spray angle in words: "14° L", "0°". */
export function sprayAngleText(deg) {
  const r = Math.round(deg);
  return r === 0 ? '0°' : `${Math.abs(r)}° ${r < 0 ? 'L' : 'R'}`;
}

/**
 * How a swing (spray and launch angle, degrees) did against a target, with the run's graces.
 * @returns {Result}
 */
export function judgeSwing(target, spray, launch, graces) {
  const s = judge(spray, target.spray, graces.spray);
  const l = target.band ? judge(launch, target.band, graces.launch) : null;
  return {
    hit: s.hit && (!l || l.hit),
    inside: s.inside && (!l || l.inside),
    spray: s,
    launch: l,
  };
}

/** A result in words: the big word, and a line for each part. */
export function resultText(result) {
  const by = (v) => Math.max(1, Math.round(Math.abs(v.off)));
  const sprayMiss = `${by(result.spray)}° TOO FAR ${result.spray.off < 0 ? 'LEFT' : 'RIGHT'}`;
  const launchMiss = result.launch ? `${by(result.launch)}° TOO ${result.launch.off < 0 ? 'LOW' : 'HIGH'}` : '';
  let word;
  if (result.inside) word = result.launch ? 'NAILED IT!' : 'RIGHT ON!';
  else if (result.hit) word = 'JUST IN!';
  else if (!result.spray.hit) word = sprayMiss;
  else word = launchMiss;
  const tick = (v) => (v.hit ? '✓' : '✗');
  const parts = [`Spray ${sprayAngleText(result.spray.launch)} ${tick(result.spray)}`];
  if (result.launch) parts.push(`Launch ${Math.round(result.launch.launch)}° ${tick(result.launch)}`);
  // With both called and both missed, the big word is the direction's, and the line says how the angle missed.
  if (result.launch && !result.spray.hit && !result.launch.hit) parts[1] += ` (${launchMiss.toLowerCase()})`;
  return { word, line: parts.join(' · ') };
}

// ---- A run of one mode ----------------------------------------------------------

/**
 * @typedef {object} Run
 * @property {ModeId} mode
 * @property {LevelId} level
 * @property {{spray:number, launch:number}} graces degrees
 * @property {ZoneId[]} calls in Call It, the zone each swing is called to
 * @property {number} swings
 * @property {number} step the target being played
 * @property {number[]} tries swings at each target so far (Around and Ultimate)
 * @property {boolean[]} results in Call It, whether each swing hit its zone
 * @property {boolean} over
 */

/**
 * The calls for Call It: `CALLS.swings` zones at random from `rng` (0–1), never the same zone three times running.
 * @param {() => number} rng
 * @returns {ZoneId[]}
 */
export function callsFor(rng) {
  const calls = [];
  while (calls.length < CALLS.swings) {
    let i = Math.min(ZONE_IDS.length - 1, Math.floor(rng() * ZONE_IDS.length));
    const n = calls.length;
    // A third alike in a row becomes the next zone over (no re-rolling, so any rng ends).
    if (n >= 2 && calls[n - 1] === ZONE_IDS[i] && calls[n - 2] === ZONE_IDS[i]) i = (i + 1) % ZONE_IDS.length;
    calls.push(ZONE_IDS[i]);
  }
  return calls;
}

/** @returns {Run} */
export function newRun(mode, level, rng = Math.random) {
  return {
    mode,
    level,
    graces: { spray: SPRAY_GRACE[level] ?? SPRAY_GRACE.high, launch: LAUNCH_GRACE[level] ?? LAUNCH_GRACE.high },
    calls: mode === 'calls' ? callsFor(rng) : [],
    swings: 0,
    step: 0,
    tries: [0],
    results: [],
    over: false,
  };
}

/** How many targets a run has. */
export function targetCount(run) {
  if (run.mode === 'world') return WORLD.length;
  if (run.mode === 'ultimate') return ULTIMATE.length;
  return CALLS.swings;
}

/** The target the run is at (the last one once it is over). */
export function targetOf(run) {
  const i = Math.min(run.step, targetCount(run) - 1);
  if (run.mode === 'world') return targetFor(WORLD[i], null, `world-${i}`);
  if (run.mode === 'ultimate') return targetFor(ULTIMATE[i][0], ULTIMATE[i][1], `ultimate-${i}`);
  return targetFor(run.calls[i], null, `call-${i}`);
}

/**
 * The run with a swing taken (spray and launch angle in degrees). Around and Ultimate move on once the target is hit;
 * Call It moves on after every swing.
 * @returns {{run: Run, target: Target, result: Result, advanced: boolean}}
 */
export function swingAt(run, spray, launch) {
  const target = targetOf(run);
  const result = judgeSwing(target, spray, launch, run.graces);
  const next = { ...run, swings: run.swings + 1, tries: [...run.tries], results: [...run.results] };
  next.tries[next.tries.length - 1]++;
  const advanced = run.mode === 'calls' || result.hit;
  if (run.mode === 'calls') next.results.push(result.hit);
  if (advanced) {
    next.step = run.step + 1;
    if (next.step >= targetCount(run)) next.over = true;
    else next.tries.push(0);
  }
  return { run: next, target, result, advanced };
}

/** Zones hit in Call It. */
export function hitCount(run) {
  return run.results.filter(Boolean).length;
}

/** The score: zones hit in Call It (higher is better), else swings (lower is better). */
export function scoreOf(run) {
  return run.mode === 'calls' ? hitCount(run) : run.swings;
}

/** The key a mode's best at a level is saved under (storage.js's best scores). */
export function bestKey(mode, level) {
  return `${GAME_ID}:${mode}:${level}`;
}

/** Whether a finished run's score beats the saved best (0 or null for none). */
export function isNewBest(run, best) {
  const score = scoreOf(run);
  if (MODES[run.mode].lowerIsBetter) return best === null || score < best;
  return score > (best ?? 0);
}
