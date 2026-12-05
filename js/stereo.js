// Two cameras: where the ball is in the room. Works on numbers only (no browser
// code), so it is unit tested.
//
// Every spot in a placed camera's picture (rig.js) is a ray into the room, its
// sight line. A ball's flight is fitted to both cameras' sight lines, each at its
// own frame's time, so the cameras need not take their pictures at the same
// moments and nothing is interpolated.
//
// How a ball left the bat is found from the earliest stretch of both cameras'
// sight lines that is one flight to the wall, fitted over its first moments
// (launchFit). A toss both cameras saw is a flight of its own, and where the two
// flights meet (meetingOf) is where the bat met the ball.
//
// Room coordinates are measured in screen widths, from the screen's top-left
// corner: X across, Y down, and Z into the wall, so the room in front of the
// wall has Z < 0. A point on the screen at normalised (x, y) is (x, y × screenAspect, 0).

import { invert } from './least-squares.js';
import { projectWithLens, rayFor } from './lens.js';

// Points further off the fitted flight than this many times the fit's RMS (and MIN_RESIDUAL screen widths)
// are dropped and it is fitted again, if there are at least this many points.
const RESIDUAL_OUTLIER = 3;
const MIN_RESIDUAL = 0.005;
const MIN_REFIT_POINTS = 6;

/**
 * @typedef {{x:number, y:number, z:number}} Vec
 * @typedef {{x:number, y:number, t:number}} TimedPoint normalised camera coords, time (ms)
 * @typedef {object} CameraModel where a camera is and how it sees
 * @property {Vec} centre in room coordinates
 * @property {Vec[]} axes the camera's right, down and forward directions, in room coordinates
 * @property {import('./lens.js').Lens} lens its measured lens, distortion and all
 * @property {number} imageAspect picture height / width
 * @property {number} fovDeg how wide it sees (degrees)
 * @property {number} distance from the wall, in screen widths
 * @property {number} angleDeg between its view and square on to the wall (degrees)
 * @typedef {{origin: Vec, dir: Vec, t: number, camera: number}} SightLine the ray from a camera through the
 *   ball in one of its frames, at that frame's time
 */

/**
 * The ray from a camera through a spot in its picture.
 * @param {CameraModel} model
 * @param {{x:number, y:number}} p normalised camera coords
 * @returns {{origin: Vec, dir: Vec}}
 */
export function rayThrough(model, p) {
  const c = rayFor(model.lens, p);
  const [right, down, forward] = model.axes;
  const dir = normalise({
    x: right.x * c.x + down.x * c.y + forward.x * c.z,
    y: right.y * c.x + down.y * c.y + forward.y * c.z,
    z: right.z * c.x + down.z * c.y + forward.z * c.z,
  });
  return { origin: model.centre, dir };
}

/** Where a room point appears in a camera's picture (normalised camera coords), or null if behind it. */
export function projectToCamera(model, point) {
  const d = minus(point, model.centre);
  const [right, down, forward] = model.axes;
  const z = dot(forward, d);
  if (z <= 0) return null;
  return projectWithLens(model.lens, { x: dot(right, d), y: dot(down, d), z });
}

/**
 * Each camera's sight lines through a path it followed.
 * @param {CameraModel} model
 * @param {TimedPoint[]} points
 * @param {number} camera which camera, so a fit can tell that both are in it
 * @returns {SightLine[]}
 */
export function sightLines(model, points, camera) {
  return points.map((p) => ({ ...rayThrough(model, p), t: p.t, camera }));
}

// ---- The start of a flight: how the ball left the bat, and where the toss met it ----

// A flight both cameras saw is one flight if its sight lines fit one within this (screen widths, RMS)…
const FLIGHT_MAX_RMS = 0.02;
// …and its first lines are no further off it than this, or three times the RMS if that is more…
const START_MIN_OFF = 0.012;
// …and it has at least this many lines in all (two from each camera at least).
const FLIGHT_MIN_LINES = 6;
// How a ball left is fitted over its first this long (ms): the shortest that has three lines from each camera.
const LAUNCH_WINDOWS_MS = [150, 250, 400, Infinity];

/** How far a sight line passes from a point. */
function offLine(line, point) {
  const w = minus(point, line.origin);
  return length(minus(w, times(line.dir, dot(w, line.dir))));
}

/** Whether both cameras (at least two) have at least `n` of these lines each. */
function bothHave(lines, n) {
  const count = new Map();
  for (const l of lines) count.set(l.camera, (count.get(l.camera) ?? 0) + 1);
  return count.size >= 2 && [...count.values()].every((c) => c >= n);
}

/**
 * The flight nearest to every sight line at its own time: where it is at `tRef`, its velocity then
 * (per ms), bent by gravity `g` (per ms², down Y). Null unless both cameras have two lines.
 * Given `weights`, each line counts that much (fitMotion's, so that what is fitted is angles).
 * @returns {{tRef:number, at:Vec, velocity:Vec, position:(t:number)=>Vec, velocityAt:(t:number)=>Vec,
 *   rms:number, count:number, off:number[], normal:number[][]}|null} off: how far each line is from it, in
 *   the lines' order; normal: the fit's normal matrix, for its covariance
 */
function fitOnce(lines, g, tRef, weights = null) {
  if (!bothHave(lines, 2)) return null;
  const M = Array.from({ length: 6 }, () => new Array(6).fill(0));
  const rhs = new Array(6).fill(0);
  for (let i = 0; i < lines.length; i++) {
    const { origin, dir, t } = lines[i];
    const w = weights ? weights[i] : 1;
    const tau = t - tRef;
    const d = [dir.x, dir.y, dir.z];
    const b = [origin.x, origin.y - 0.5 * g * tau * tau, origin.z];
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const P = w * ((r === c ? 1 : 0) - d[r] * d[c]);
        M[r][c] += P;
        M[r][c + 3] += P * tau;
        M[r + 3][c] += P * tau;
        M[r + 3][c + 3] += P * tau * tau;
        rhs[r] += P * b[c];
        rhs[r + 3] += P * tau * b[c];
      }
    }
  }
  const x = solve(M, rhs);
  if (!x) return null;
  const at = { x: x[0], y: x[1], z: x[2] };
  const velocity = { x: x[3], y: x[4], z: x[5] };
  const position = (t) => {
    const tau = t - tRef;
    return { x: at.x + velocity.x * tau, y: at.y + velocity.y * tau + 0.5 * g * tau * tau, z: at.z + velocity.z * tau };
  };
  const velocityAt = (t) => ({ x: velocity.x, y: velocity.y + g * (t - tRef), z: velocity.z });
  const off = lines.map((l) => offLine(l, position(l.t)));
  const rms = Math.sqrt(off.reduce((s, d) => s + d * d, 0) / lines.length);
  return { tRef, at, velocity, position, velocityAt, rms, count: lines.length, off, normal: M };
}

/**
 * fitOnce, then once more without the lines far off the first fit (a stray blob, a bad match).
 * @param {SightLine[]} lines @param {number} g gravity per ms² @param {number} tRef
 */
export function fitBallistic(lines, g, tRef) {
  const fit = fitOnce(lines, g, tRef);
  if (!fit || lines.length < MIN_REFIT_POINTS) return fit;
  const limit = Math.max(MIN_RESIDUAL, RESIDUAL_OUTLIER * fit.rms);
  const kept = lines.filter((_, i) => fit.off[i] <= limit);
  if (kept.length === lines.length || !bothHave(kept, 2)) return fit;
  return fitOnce(kept, g, tRef) ?? fit;
}

/**
 * The lines of the one flight that ends at `until`: from the earliest line from which everything up to `until`
 * fits one flight. A path that began before the bat met the ball (it wasn't split there) is trimmed to the
 * flight off the bat. One camera may have had the ball much longer than the other (the other saw only its
 * last few frames): all of it is kept, as the other's few lines say how far away it was, and the flight
 * itself does the rest. Null if there is no such flight, with at least two lines from each of two cameras.
 * @param {SightLine[]} lines both cameras' @param {number} g gravity per ms² @param {number} until
 * @returns {SightLine[]|null} in time order
 */
export function flightLines(lines, g, until) {
  let rest = lines.filter((l) => l.t <= until).sort((a, b) => a.t - b.t);
  const cameras = [...new Set(rest.map((l) => l.camera))];
  if (cameras.length < 2) return null;
  while (bothHave(rest, 2) && rest.length >= FLIGHT_MIN_LINES) {
    // No outlier pass here: a few lines of another flight at the start barely move the fit, but are far off it.
    const fit = fitOnce(rest, g, until);
    if (!fit) return null;
    const firstOff = Math.max(...fit.off.slice(0, 4));
    if (fit.rms <= FLIGHT_MAX_RMS && firstOff <= Math.max(START_MIN_OFF, 3 * fit.rms)) return withoutBounce(rest, g, until);
    rest = rest.slice(1);
  }
  return null;
}

/**
 * The lines of a flight without either camera's last line if that was seen after the bounce: the turn a
 * camera saw is its frame nearest the bounce, which may be just after it, on the way back, far off the flight
 * (a 90 mph ball moves a tenth of a screen width between frames). One such line pulls the fit towards it
 * enough to pass as one of the flight's, so each is judged against the flight the others make.
 * @param {SightLine[]} lines in time order @param {number} g @param {number} until
 */
function withoutBounce(lines, g, until) {
  let rest = lines;
  for (const camera of new Set(lines.map((l) => l.camera))) {
    const last = rest.findLast((l) => l.camera === camera);
    const others = rest.filter((l) => l !== last);
    if (!bothHave(others, 2) || others.length < FLIGHT_MIN_LINES) continue;
    const fit = fitOnce(others, g, until);
    if (fit && offLine(last, fit.position(last.t)) > Math.max(START_MIN_OFF, 3 * fit.rms)) rest = others;
  }
  return rest;
}

/**
 * How the flight that ends at `until` began: fitted over its first lines, at the time of the first
 * (the fit's tRef). Null if the lines aren't one flight both cameras saw.
 * @param {SightLine[]} lines @param {number} g gravity per ms² @param {number} until
 */
export function launchFit(lines, g, until) {
  const flight = flightLines(lines, g, until);
  if (!flight) return null;
  const t0 = flight[0].t;
  for (const ms of LAUNCH_WINDOWS_MS) {
    const some = flight.filter((l) => l.t <= t0 + ms);
    if (!bothHave(some, 3)) continue;
    const fit = fitBallistic(some, g, t0);
    if (fit) return fit;
  }
  return null;
}

/**
 * When two flights (fitBallistic's, under the same gravity) were closest, between tMin and tMax, and how
 * close (screen widths). Under the same gravity the gap between them changes in a straight line, so there is
 * one such moment.
 * @returns {{t:number, gap:number}}
 */
export function meetingOf(a, b, tMin, tMax) {
  const dp = minus(a.position(tMin), b.position(tMin));
  const dv = minus(a.velocityAt(tMin), b.velocityAt(tMin));
  const vv = dot(dv, dv);
  let t = vv > 0 ? tMin - dot(dp, dv) / vv : tMin;
  t = Math.min(tMax, Math.max(tMin, t));
  return { t, gap: length(minus(a.position(t), b.position(t))) };
}

/**
 * A flight's speed and direction at time t, as a game wants them.
 * @returns {{speed:number, velocity:Vec, elevation:number, azimuth:number, point:Vec}} speed and velocity in
 *   screen widths a second; elevation degrees above level; azimuth degrees to the right of straight at the
 *   wall (negative: to the left); point: where it was then
 */
export function launchAt(fit, t) {
  const velocity = times(fit.velocityAt(t), 1000);
  return {
    speed: length(velocity),
    velocity,
    elevation: (Math.atan2(-velocity.y, Math.hypot(velocity.x, velocity.z)) * 180) / Math.PI,
    azimuth: (Math.atan2(velocity.x, velocity.z) * 180) / Math.PI,
    point: fit.position(t),
  };
}

// ---- Which way a ball is going, and how sure that is ----

// A ball's motion is only called toward or away from the screen if its speed that way is at least this many
// standard deviations from nothing…
const DIRECTION_SIGMAS = 3;
// …and at least this fast that way (screen widths a second): a ball floating at the top of a toss is neither.
const DIRECTION_MIN_SPEED = 0.5;
// A sight line's angle is assumed good to at least this (radians: a third of a pixel at 640 across through
// a 90° lens), so a fit of a few lines that happen to agree isn't taken as surer than the cameras can be.
const MIN_ANGLE_SIGMA = 0.3 / 640 / 0.5;

/**
 * The flight nearest to every sight line at its own time, weighed so that what is fitted is each line's
 * angle (a camera sees a far ball's place no better in angle than a near one's, so its line counts less
 * across), with how sure it is: the covariance of where it is at `tRef` and its velocity. Lines from cameras
 * without a matching moment (free-running, not synchronised) are fine: each is at its own frame's time.
 * @param {SightLine[]} lines at least two from each of two cameras
 * @param {number} g gravity per ms² (screen widths, down Y)
 * @param {number} tRef
 * @param {{angleSigma?: number}} [opts] angleSigma: how good a sight line's angle is known to be (radians);
 *   the fit's own scatter is used if that is more
 * @returns {{at:Vec, velocity:Vec, position:(t:number)=>Vec, velocityAt:(t:number)=>Vec, covariance:number[][],
 *   angleRms:number, count:number}|null} velocity per ms; covariance of (at, velocity per ms), 6×6
 */
export function fitMotion(lines, g, tRef, { angleSigma = MIN_ANGLE_SIGMA } = {}) {
  const first = fitBallistic(lines, g, tRef);
  if (!first) return null;
  const kept = lines.filter((l) => offLine(l, first.position(l.t)) <= Math.max(MIN_RESIDUAL, RESIDUAL_OUTLIER * first.rms));
  const range = (fit) => kept.map((l) => Math.max(1e-6, length(minus(fit.position(l.t), l.origin))));
  let fit = first;
  for (let pass = 0; pass < 2; pass++) {
    const d = range(fit);
    fit = fitOnce(kept, g, tRef, d.map((r) => 1 / (r * r))) ?? fit;
  }
  const d = range(fit);
  const angles = kept.map((l, i) => offLine(l, fit.position(l.t)) / d[i]);
  // Each line is two numbers (across it both ways); six are used up by the fit.
  const dof = Math.max(1, 2 * kept.length - 6);
  const scatter = Math.sqrt(angles.reduce((s, a) => s + a * a, 0) / dof);
  const sigma = Math.max(angleSigma, scatter);
  const inverse = invert(fit.normal);
  if (!inverse) return null;
  return {
    at: fit.at,
    velocity: fit.velocity,
    position: fit.position,
    velocityAt: fit.velocityAt,
    covariance: inverse.map((row) => row.map((v) => v * sigma * sigma)),
    angleRms: Math.sqrt(angles.reduce((s, a) => s + a * a, 0) / angles.length),
    count: kept.length,
  };
}

/**
 * Which way a ball is going (fitMotion's) at time t: toward the screen (hit, or thrown at it), away from it
 * (tossed back toward the players, or a pitch on its way to the bat), or not clearly either.
 * @param {ReturnType<typeof fitMotion>} motion
 * @param {number} t
 * @returns {{direction:'toward'|'away'|'unsure', towardWall:number, towardWallSigma:number, speed:number,
 *   speedSigma:number, velocity:Vec}} speeds in screen widths a second; towardWall < 0 is away from it
 */
export function motionDirection(motion, t) {
  const v = motion.velocityAt(t);
  const C = motion.covariance;
  // Velocity's covariance is the fit's lower-right 3×3 (per ms); gravity's part is exact, so the same at any t.
  const cv = [3, 4, 5].map((r) => [3, 4, 5].map((c) => C[r][c] * 1e6));
  const vel = times(v, 1000);
  const speed = length(vel);
  const u = speed > 0 ? [vel.x / speed, vel.y / speed, vel.z / speed] : [0, 0, 0];
  let speedVar = 0;
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) speedVar += u[r] * cv[r][c] * u[c];
  const towardWallSigma = Math.sqrt(cv[2][2]);
  const z = vel.z;
  const sure = Math.abs(z) >= DIRECTION_SIGMAS * towardWallSigma && Math.abs(z) >= DIRECTION_MIN_SPEED;
  return {
    direction: !sure ? 'unsure' : z > 0 ? 'toward' : 'away',
    towardWall: z,
    towardWallSigma,
    speed,
    speedSigma: Math.sqrt(Math.max(0, speedVar)),
    velocity: vel,
  };
}

/** Solves M x = rhs (Gaussian elimination with partial pivoting); null if M is (nearly) singular. */
function solve(M, rhs) {
  const n = rhs.length;
  const a = M.map((row, i) => [...row, rhs[i]]);
  const scale = Math.max(...M.map((row) => Math.max(...row.map(Math.abs))));
  for (let c = 0; c < n; c++) {
    let pivot = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[pivot][c])) pivot = r;
    if (!(Math.abs(a[pivot][c]) > scale * 1e-12)) return null;
    [a[c], a[pivot]] = [a[pivot], a[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const k = a[r][c] / a[c][c];
      for (let j = c; j <= n; j++) a[r][j] -= k * a[c][j];
    }
  }
  return a.map((row, i) => row[n] / row[i]);
}

// ---- Small vector and matrix helpers ----

const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const minus = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const times = (a, k) => ({ x: a.x * k, y: a.y * k, z: a.z * k });
const length = (a) => Math.sqrt(dot(a, a));
const normalise = (a) => times(a, 1 / (length(a) || 1));
