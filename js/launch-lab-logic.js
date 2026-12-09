// Launch Lab rules, kept free of the browser so they can be unit-tested: hitting the ball at the launch angle a
// situation calls for. Every target is a band of launch angles (degrees up from level, negative into the ground),
// and a swing hits it when its launch angle is inside the band, or within the level's grace of it (wide at Little
// League, narrow at Pro), so it is doable with a real bat and a measured angle that is off by a degree or two.
//
// Three modes:
// - game: a game of `GAME_INNINGS` innings. Each at-bat's situation (the runners and the outs) calls for a kind of hit
//   (`situationFor`): a sac fly with a runner on third, a ground ball to move a runner over… Hitting the band scores
//   `POINTS.called`, and each run `POINTS.run`; the swing is played as it would be (Batter Up's `planHit` and
//   `applyPlay`), so a sac fly does score the run. Higher is better.
// - checklist: every situation once, in order, as many swings as it takes for each. The score is the swings it took,
//   lower is better.
// - ladder: climb the launch angles up rung by rung and back down (`LADDER.rungs`), as many swings as it takes for each
//   rung. Lower is better.
//
// A swing's shot (its launch angle, speed, spray and flight) is Batting Practice's (`shotFor`), so a swing that
// was not measured (a click) is an estimate (est.); it still counts, so the game can be played without cameras.

import { GAP_SHOT_RULES, applyPlay, newGame } from './gap-shot-logic.js';

/**
 * @typedef {import('./gap-shot-logic.js').LevelId} LevelId
 * @typedef {import('./gap-shot-logic.js').GameState} GameState
 * @typedef {{first:boolean, second:boolean, third:boolean}} Bases
 * @typedef {'game'|'checklist'|'ladder'} ModeId
 * @typedef {{lo:number, hi:number}} Band launch angles in degrees, `lo` to `hi`
 *
 * @typedef {object} Target what the player is asked to hit
 * @property {string} id
 * @property {string} title the situation, or the rung ("Runner on third, one out", "Rung 3: 20°")
 * @property {string} ask what to hit ("Hit a sac fly")
 * @property {string} kind the kind of hit the band is ("Fly ball")
 * @property {Band} band
 * @property {Bases} bases who is on (drawn on the field)
 * @property {number} outs
 *
 * @typedef {object} Verdict how a swing's launch angle did against a band
 * @property {boolean} hit inside the band, or within the grace of it
 * @property {boolean} inside inside the band itself
 * @property {number} off degrees outside the band: 0 inside it, negative below it, positive above it
 * @property {number} launch the swing's launch angle, degrees
 */

export const GAME_ID = 'launch-lab';

/** The kinds of hit, by launch angle (degrees), as Statcast has them, the lowest a bat can send a ball being -20. */
export const KINDS = {
  grounder: { name: 'Ground ball', band: { lo: -20, hi: 10 } },
  liner: { name: 'Line drive', band: { lo: 10, hi: 25 } },
  fly: { name: 'Fly ball', band: { lo: 25, hi: 50 } },
  // The angles most home runs leave the bat at.
  deep: { name: 'Deep fly', band: { lo: 25, hi: 35 } },
};

/**
 * How far outside a band (degrees) a swing still counts, by level: wide for the young, as a band's edge is hard to
 * find with a bat, and as the cameras' angle can be a degree or two out.
 */
export const GRACE = { little: 5, high: 3, pro: 1.5 };

export const POINTS = { called: 100, run: 50 };
export const GAME_INNINGS = 3;

export const LADDER = {
  // The rungs' middles (degrees): up, then back down.
  rungs: [0, 10, 20, 30, 40, 30, 20, 10, 0],
  // Each rung is this far either side of its middle (and the level's grace on top).
  half: 5,
};

export const MODES = {
  game: { name: 'Game', label: 'GAME', lowerIsBetter: false },
  checklist: { name: 'Checklist', label: 'CHECKLIST', lowerIsBetter: true },
  ladder: { name: 'Ladder', label: 'LADDER', lowerIsBetter: true },
};
export const MODE_IDS = /** @type {ModeId[]} */ (Object.keys(MODES));

const EMPTY = Object.freeze({ first: false, second: false, third: false });
const OUTS_WORDS = ['nobody out', 'one out', 'two outs'];

/**
 * The situations, each with the kind of hit it calls for and the runners and outs it is shown with in the checklist.
 * In a game, `situationFor` picks one from who is on and how many are out.
 */
export const SITUATIONS = {
  leadoff: {
    title: 'Nobody on', ask: 'Get on base: hit a line drive', kind: 'liner', bases: EMPTY, outs: 0,
  },
  moveOver: {
    title: 'Runner on second', ask: 'Move him over: hit a ground ball', kind: 'grounder', bases: { ...EMPTY, second: true }, outs: 0,
  },
  sacFly: {
    title: 'Runner on third', ask: 'Bring him home: hit a sac fly', kind: 'fly', bases: { ...EMPTY, third: true }, outs: 1,
  },
  hitAndRun: {
    title: 'Runner on first', ask: 'Hit and run: keep it on the ground', kind: 'grounder', bases: { ...EMPTY, first: true }, outs: 1,
  },
  driveIn: {
    title: 'Runners on, two outs', ask: 'Drive them in: hit a line drive', kind: 'liner', bases: { first: true, second: true, third: false }, outs: 2,
  },
  goDeep: {
    title: 'Nobody on, two outs', ask: 'Go deep: hit it in the air', kind: 'deep', bases: EMPTY, outs: 2,
  },
};
export const CHECKLIST = ['leadoff', 'moveOver', 'sacFly', 'hitAndRun', 'driveIn', 'goDeep'];

/** What a situation asks, with the runners and outs it is played with. */
function situationTarget(id, bases = SITUATIONS[id].bases, outs = SITUATIONS[id].outs) {
  const s = SITUATIONS[id];
  return {
    id, title: `${s.title}, ${OUTS_WORDS[outs]}`, ask: s.ask, kind: KINDS[s.kind].name, band: KINDS[s.kind].band, bases: { ...bases }, outs,
  };
}

/**
 * The situation a game's at-bat is: what the runners and the outs call for.
 * @param {Bases} bases
 * @param {number} outs
 * @returns {Target}
 */
export function situationFor(bases, outs) {
  let id;
  if (bases.third && outs < 2) id = 'sacFly';
  else if (!bases.first && !bases.second && !bases.third) id = outs === 2 ? 'goDeep' : 'leadoff';
  else if (outs === 2) id = 'driveIn';
  else if (bases.second && !bases.first && outs === 0) id = 'moveOver';
  else if (bases.first) id = 'hitAndRun';
  else id = 'driveIn';
  return situationTarget(id, bases, outs);
}

/** A rung of the ladder (0 is the first). */
export function rungTarget(index) {
  const mid = LADDER.rungs[index];
  const down = index > LADDER.rungs.indexOf(Math.max(...LADDER.rungs));
  return {
    id: `rung-${index}`,
    title: `Rung ${index + 1} of ${LADDER.rungs.length}${down ? ', on the way down' : ''}`,
    ask: `Hit it at ${mid}°`,
    kind: kindNameOf(mid),
    band: { lo: mid - LADDER.half, hi: mid + LADDER.half },
    bases: { ...EMPTY },
    outs: 0,
  };
}

/** The kind of hit an angle is (degrees). */
export function kindNameOf(deg) {
  if (deg < KINDS.liner.band.lo) return KINDS.grounder.name;
  if (deg < KINDS.fly.band.lo) return KINDS.liner.name;
  if (deg < KINDS.fly.band.hi) return KINDS.fly.name;
  return 'Pop-up';
}

/**
 * How a launch angle did against a band, with `grace` degrees either side still counting.
 * @param {number} launch degrees
 * @param {Band} band
 * @param {number} grace degrees
 * @returns {Verdict}
 */
export function judge(launch, band, grace) {
  const off = launch < band.lo ? launch - band.lo : launch > band.hi ? launch - band.hi : 0;
  return { hit: Math.abs(off) <= grace, inside: off === 0, off, launch };
}

/** A verdict in words: the big word and a line under it. */
export function verdictText(verdict) {
  const by = Math.max(1, Math.round(Math.abs(verdict.off)));
  if (verdict.inside) return { word: 'IN THE BAND!', line: `Launch ${Math.round(verdict.launch)}°` };
  if (verdict.hit) return { word: 'JUST IN!', line: `Launch ${Math.round(verdict.launch)}°, ${by}° ${verdict.off < 0 ? 'under' : 'over'}` };
  return { word: `${by}° TOO ${verdict.off < 0 ? 'LOW' : 'HIGH'}`, line: `Launch ${Math.round(verdict.launch)}°` };
}

/** A band in words: "10° to 25°", or "under 10°" for a ground ball's (whose bottom is as low as a bat sends it). */
export function bandText(band) {
  if (band.lo <= KINDS.grounder.band.lo) return `under ${band.hi}°`;
  return `${band.lo}° to ${band.hi}°`;
}

// ---- A run of one mode ----------------------------------------------------------

/**
 * @typedef {object} Run one go at a mode
 * @property {ModeId} mode
 * @property {LevelId} level
 * @property {number} grace degrees
 * @property {number} swings every swing taken
 * @property {number} step the target being played (checklist and ladder)
 * @property {number[]} tries swings taken at each target so far (checklist and ladder); in a game, one per at-bat
 * @property {boolean[]} called in a game: whether each at-bat's band was hit (in order)
 * @property {GameState|null} game in a game: the innings
 * @property {number} points in a game
 * @property {number} runs in a game
 * @property {boolean} over
 */

/** @returns {Run} */
export function newRun(mode, level) {
  return {
    mode,
    level,
    grace: GRACE[level] ?? GRACE.high,
    swings: 0,
    step: 0,
    tries: [0],
    called: [],
    game: mode === 'game' ? newGame(level, GAME_INNINGS) : null,
    points: 0,
    runs: 0,
    over: false,
  };
}

/** How many targets a run has (null for a game, which goes on until the last out). */
export function targetCount(run) {
  if (run.mode === 'checklist') return CHECKLIST.length;
  if (run.mode === 'ladder') return LADDER.rungs.length;
  return null;
}

/** What the run asks for now. */
export function targetOf(run) {
  if (run.mode === 'game') return situationFor(run.game.bases, run.game.outs);
  if (run.mode === 'checklist') return situationTarget(CHECKLIST[Math.min(run.step, CHECKLIST.length - 1)]);
  return rungTarget(Math.min(run.step, LADDER.rungs.length - 1));
}

/**
 * The run with a swing taken at its target.
 * In a game, `play` is the swing as Batter Up plays it with the runners and the outs of the at-bat (`planHit`): the
 * runners move, outs are made and runs score, and a foul is a strike (two at most) and the at-bat goes on. In the
 * checklist and the ladder, a swing that hits the band moves on to the next target, and the last one ends the run.
 * @param {Run} run
 * @param {number} launch the swing's launch angle, degrees
 * @param {{foul:boolean, outs:number, runs:number, basesAfter:Bases}|null} [play] in a game
 * @returns {{run: Run, target: Target, verdict: Verdict, advanced: boolean, runs: number, inningOver: boolean}}
 */
export function swingAt(run, launch, play = null) {
  const target = targetOf(run);
  const verdict = judge(launch, target.band, run.grace);
  const next = { ...run, swings: run.swings + 1, tries: [...run.tries], called: [...run.called] };
  next.tries[next.tries.length - 1]++;

  if (run.mode === 'game') {
    if (!play) throw new Error('a game swing needs its play');
    const result = applyPlay(run.game, play, GAP_SHOT_RULES);
    next.game = result.state;
    next.runs = run.runs + result.runs;
    next.points = run.points + result.runs * POINTS.run + (verdict.hit ? POINTS.called : 0);
    // A called shot counts once an at-bat: a foul in the band scores, and the at-bat goes on with a new tally.
    next.called.push(verdict.hit);
    const atBatOver = !play.foul || play.outs > 0;
    if (atBatOver) next.tries.push(0);
    next.over = result.gameOver;
    return { run: next, target, verdict, advanced: atBatOver, runs: result.runs, inningOver: result.inningOver };
  }

  if (verdict.hit) {
    next.step = run.step + 1;
    if (next.step >= targetCount(run)) next.over = true;
    else next.tries.push(0);
  }
  return { run: next, target, verdict, advanced: verdict.hit, runs: 0, inningOver: false };
}

/** The run's score: points in a game (higher is better), else swings (lower is better). */
export function scoreOf(run) {
  return run.mode === 'game' ? run.points : run.swings;
}

/** How many of a game's swings hit their band. */
export function calledCount(run) {
  return run.called.filter(Boolean).length;
}

/** The key a mode's best at a level is saved under (storage.js's best scores). */
export function bestKey(mode, level) {
  return `${GAME_ID}:${mode}:${level}`;
}

/**
 * Whether a finished run's score beats the saved best (`best` is 0 or null for none).
 * @param {Run} run
 * @param {number|null} best
 */
export function isNewBest(run, best) {
  const score = scoreOf(run);
  if (MODES[run.mode].lowerIsBetter) return best === null || score < best;
  return score > (best ?? 0);
}
