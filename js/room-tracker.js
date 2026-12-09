// Balls followed through the room by two measured cameras, and when each reaches the screen (Z = 0). No browser
// code, so it is unit tested; ThrowTracker feeds it and makes hits of what it says.
//
// It never looks for a bounce. A flight is born when a path of each camera, over their last few frames, is one
// ballistic flight going toward the screen: that gives a position and a velocity, and how sure each is. From then
// on every new sight line of either camera that passes where the flight says the ball is, within what the fit is
// sure of, is added to it and the fit made again. So one camera is enough to carry it on, whichever it is, with the
// ball picked up again on a new path or not; and with neither, it goes on by itself for a moment (LOST_MS).
// The hit is where and when the flight reaches Z = 0: never a blob in some frame, and nothing seen after the ball
// bounced is in it. The flight is fitted with its drag (stereo.js), and where it goes after the cameras last saw it
// is carried on from then, the latest frame either had it in, at the speed it had then, slowing as its drag says.
//
// A flight ends without a hit if the cameras that had the ball see it go elsewhere before it gets to the screen (a
// bat, the floor, a hand), if both lose it too far out, or if where it would land is too unsure to say.
//
// Cameras needn't take their frames at the same moments. Times are the screen's clock (ms); room coordinates are
// stereo.js's (screen widths, Z < 0 in front of the screen).

import {
  TUNED_WIDTH_M, dragTime, dragTimeInverse, fitMotion, motionDirection, sightLines,
} from './stereo.js';

// A flight starts from each camera's last START_POINTS points of a path, at least START_MIN of them, all within
// START_MS (ms), or this many of the path's own frame gaps if that is longer (a page that falls behind looks at only
// 15 or 20 frames a second, and three of those never fit in START_MS)…
const START_POINTS = 5;
const START_MIN = 3;
const START_MS = 90;
const START_GAPS = 2.4;
// …that fit a flight this well (metres, RMS), going at the screen at least this fast (metres a second)…
// (These, like every distance here, are real distances, turned into screen widths by the tracker's `unit`.)
const START_MAX_RMS = 0.0823;
const START_MIN_TOWARD = 2.19;
// …no faster than any ball (over 170 mph)…
const START_MAX_SPEED = 76.8;
// …from no further out than this (metres).
const START_MAX_OUT = 13.7;
// …nor past the screen (but for the noise in it).
const START_MAX_PAST = 0.0549;
// A path that fits two of the other camera's is paired once both have START_POINTS and one fits this much better (a
// share of the other's RMS), or both have been followed for this many points.
const START_CLEARER = 0.6;
const START_SURE = 12;
// A flight is fitted to its last this long (ms): over longer, a light ball's drag changes more than the fit's simple
// slowing allows for. Once a camera has lost it, from this long before then: what both saw together is what says how
// far away it is.
const FIT_MS = 150;
// A sight line is good to about this (radians: half a pixel of the 320-wide picture through a 70° lens), and the
// cameras' clocks agree to about this (ms).
const ANGLE_SIGMA = 0.0022;
const CLOCK_MS = 2;
// A line is the flight's if it passes within this many standard deviations of where the flight has the ball, within
// these limits (metres).
const GATE_SIGMAS = 3;
const GATE_MIN = 0.0411;
const GATE_MAX = 0.329;
// A camera seeing the ball go elsewhere this many frames running has lost it, or the ball has turned…
const MISSES = 2;
// …and the ball has turned if no camera has had it on the flight for this long (ms) before that.
const STILL_ON_MS = 30;
// Seen going elsewhere this close (ms) to when it should reach the screen, it has reached it: it is on its way back.
const NEAR_MIN_MS = 6;
const NEAR_MAX_MS = 15;
// Seen by neither camera for this long (ms), short of the screen, it is gone. (A 20 mph throw is 3½ ft further on.)
export const LOST_MS = 120;
// A hit waits for both cameras to have seen up to it, but no longer than this (ms, real time).
const WAIT_MS = 60;
// Where it lands must be known at least this well (metres, one standard deviation).
const SPOT_MAX_SIGMA = 0.219;
// Paths are kept this long (ms) after their last point, for a flight to start from or take up.
const PATH_KEPT_MS = 250;
const TURNED = 'it turned before the screen';
// Two flights reaching the screen this close (ms, metres) are one ball.
const SAME_BALL_MS = 100;
const SAME_BALL = 0.411;

/**
 * @typedef {{x:number, y:number, t:number}} TimedPoint normalised camera coords; t screen's clock, ms
 * @typedef {object} Flight
 * @property {import('./stereo.js').SightLine[]} lines everything seen of it, in time order for each camera
 * @property {NonNullable<ReturnType<typeof fitMotion>>} fit the flight now (its `tRef`: the latest line's time)
 * @property {number} tRef
 * @property {number} arrivesAt when it reaches Z = 0
 * @property {Map<number, number>} seenAt when each camera last had it
 * @property {Map<number, number>} misses frames running each camera saw it elsewhere
 * @property {Set<number>} strayed the cameras that then saw it go elsewhere, and haven't had it on the flight since
 * @property {boolean} over it has reached the screen, or is gone
 * @property {Map<number, Set<Path>>} paths each camera's paths that were it
 * @property {number|null} dueSince when it was first due to be reported (real time, ms)
 *
 * @typedef {{points: TimedPoint[], usedTo: number, flight: Flight|null}} Path usedTo: its points up to then belong to
 *   a flight
 *
 * @typedef {object} Arrival a ball at the screen
 * @property {{x:number, y:number}} at where, in room coordinates (Z = 0)
 * @property {number} time when
 * @property {{x:number, y:number, z:number}} velocity as it got there, screen widths a second
 * @property {number} sigma how sure `at` is (screen widths, one standard deviation)
 * @property {number} estimatedMs how long before then a camera last saw it
 * @property {number[]} seenBy the cameras that still had it as it got there (within STILL_ON_MS)
 * @property {Flight} flight
 */

export class RoomTracker {
  /**
   * @param {object} args
   * @param {() => number} args.gravity screen widths a second²
   * @param {(arrival: Arrival) => void} args.onArrive a ball reached the screen's plane (it may be off the screen)
   * @param {(flight: Flight, why: string) => void} args.onGone a flight ended before that
   * @param {() => number} [args.unit] metres in a screen width (the screen's width), for the limits; without it,
   *   stereo.js's TUNED_WIDTH_M
   */
  constructor({ gravity, onArrive, onGone, unit = () => TUNED_WIDTH_M }) {
    this.gravity = gravity;
    this.unit = unit;
    this.onArrive = onArrive;
    this.onGone = onGone;
    /** @type {Map<number, {model: import('./stereo.js').CameraModel, seenTo: number, paths: Map<string, Path>}>} */
    this.cameras = new Map();
    /** @type {Flight[]} */
    this.flights = [];
    /** @type {{time:number, x:number, y:number}[]} balls that reached the screen lately */
    this.arrived = [];
  }

  /** @param {number} index @param {import('./stereo.js').CameraModel} model */
  addCamera(index, model) {
    this.cameras.set(index, { model, seenTo: -Infinity, paths: new Map() });
  }

  removeCamera(index) {
    this.cameras.delete(index);
    for (const f of this.flights) this.end(f, 'a camera stopped');
    this.flights = [];
  }

  /**
   * One camera's frame.
   * @param {number} index
   * @param {object} seen
   * @param {number} seen.time the frame's time (screen's clock)
   * @param {number} seen.now real time (ms)
   * @param {TimedPoint[][]} seen.following the paths its detector is following
   * @param {TimedPoint[][]} seen.ended the paths it has just finished (cut short at a turn, if they turned)
   */
  frame(index, { time, now, following, ended }) {
    const camera = this.cameras.get(index);
    if (!camera) return;
    camera.seenTo = time;
    for (const points of ended) this.keepPath(camera, points);
    const fresh = following.map((points) => this.keepPath(camera, points)).filter((p) => last(p.points).t === time);
    for (const [key, p] of camera.paths) if (time - last(p.points).t > PATH_KEPT_MS) camera.paths.delete(key);
    for (const f of this.flights) this.extend(f, index, camera, fresh, time);
    this.start(time);
    this.settle(now);
  }

  keepPath(camera, points) {
    const key = `${points[0].t},${points[0].x},${points[0].y}`;
    const path = camera.paths.get(key);
    if (path) {
      path.points = points;
      return path;
    }
    const made = { points, usedTo: -Infinity, flight: null };
    camera.paths.set(key, made);
    return made;
  }

  /**
   * Up to when (screen's clock) everything is known: every ball that reached the screen by then has been reported (or
   * let go). The slower camera's latest frame, and no later than a flight still on its way. -Infinity before both
   * cameras have a frame.
   */
  settledTo() {
    if (this.cameras.size < 2) return -Infinity;
    let to = Math.min(...[...this.cameras.values()].map((c) => c.seenTo));
    for (const f of this.flights) if (!f.over) to = Math.min(to, f.arrivesAt);
    return to;
  }

  // ---- Following a flight ----

  /** Adds what a camera's newest frame saw of a flight, or notes that it saw the ball elsewhere. */
  extend(f, index, camera, fresh, time) {
    if (f.over || time <= (f.seenAt.get(index) ?? -Infinity)) return;
    if (time >= f.arrivesAt) return; // what it sees now is the ball coming back
    let best = null;
    for (const path of fresh) {
      // (A path on another flight is that ball's.)
      if (path.flight && path.flight !== f && !path.flight.over) continue;
      const [line] = sightLines(camera.model, [last(path.points)], index);
      const off = offLine(line, f.fit.position(time));
      if (!best || off < best.off) best = { path, line, off };
    }
    if (best && best.off <= gateOf(f, best.line)) {
      f.lines.push(best.line);
      f.misses.set(index, 0);
      f.strayed.delete(index);
      f.seenAt.set(index, time);
      this.claim(f, index, best.path, time);
      this.refit(f);
      return;
    }
    // Elsewhere only if the path that was the ball is still going: a camera with nothing there has just lost it.
    const went = fresh.some((path) => path.flight === f);
    if (!went) return;
    if (f.arrivesAt - time <= nearMs(f)) {
      f.arrivesAt = Math.min(f.arrivesAt, time);
      return;
    }
    const misses = (f.misses.get(index) ?? 0) + 1;
    f.misses.set(index, misses);
    if (misses < MISSES) return;
    for (const path of fresh) if (path.flight === f) path.flight = null; // that path is something else now
    f.strayed.add(index);
    if (![...f.seenAt].some(([i, t]) => !f.strayed.has(i) && time - t <= STILL_ON_MS)) this.end(f, TURNED);
  }

  claim(f, index, path, time) {
    path.flight = f;
    path.usedTo = Math.max(path.usedTo, time);
    if (!f.paths.has(index)) f.paths.set(index, new Set());
    f.paths.get(index).add(path);
  }

  refit(f) {
    const fitted = fitOf(f.lines, this.gravity() / 1e6, this.unit());
    if (!fitted || !(fitted.fit.velocity.z > 0)) return;
    Object.assign(f, fitted);
  }

  // ---- Starting one ----

  /** Looks for a flight in every pair of paths (one of each camera) that isn't already one. */
  start(time) {
    const [[a, ca], [b, cb]] = this.cameras.size >= 2 ? [...this.cameras] : [[], []];
    if (!ca || !cb) return;
    const recent = (camera) => [...camera.paths.values()].map((path) => {
      const window = Math.max(START_MS, START_GAPS * frameGap(path.points));
      return { path, points: path.points.filter((p) => p.t > path.usedTo && p.t >= time - window).slice(-START_POINTS) };
    }).filter(({ path, points }) => points.length >= START_MIN && !(path.flight && !path.flight.over));
    const pathsB = recent(cb);
    if (!pathsB.length) return;
    const found = recent(ca).flatMap((pa) => pathsB.map((pb) => this.startOf(a, ca, pa, b, cb, pb)).filter(Boolean));
    found.sort((p, q) => p.fitted.rms - q.fitted.rms);
    const taken = new Set();
    for (const it of found) {
      if (taken.has(it.pa.path) || taken.has(it.pb.path)) continue;
      // With two balls in the air, one camera's view of one can fit the other's view of the other for a moment.
      const rival = found.find((o) => o !== it && (o.pa === it.pa || o.pb === it.pb));
      const full = it.pa.points.length >= START_POINTS && it.pb.points.length >= START_POINTS;
      const long = Math.min(it.pa.path.points.length, it.pb.path.points.length) >= START_SURE;
      if (rival && !long && !(full && it.fitted.rms <= START_CLEARER * rival.fitted.rms)) continue;
      taken.add(it.pa.path);
      taken.add(it.pb.path);
      /** @type {Flight} */
      const f = {
        ...it.fitted, lines: it.lines, seenAt: new Map(), misses: new Map(), strayed: new Set(), paths: new Map(), dueSince: null, over: false,
      };
      for (const [index, { path, points }] of [[a, it.pa], [b, it.pb]]) {
        f.seenAt.set(index, last(points).t);
        this.claim(f, index, path, last(points).t);
      }
      this.flights.push(f);
    }
  }

  /** The flight two paths' last points are, if they are one going at the screen. */
  startOf(a, ca, pa, b, cb, pb) {
    const lines = [...sightLines(ca.model, pa.points, a), ...sightLines(cb.model, pb.points, b)];
    const unit = this.unit();
    const fitted = fitOf(lines, this.gravity() / 1e6, unit, false);
    if (!fitted || fitted.rms > START_MAX_RMS / unit) return null;
    const { fit, tRef } = fitted;
    const way = motionDirection(fit, tRef);
    if (way.direction !== 'toward' || way.towardWall < START_MIN_TOWARD / unit || way.speed > START_MAX_SPEED / unit) return null;
    if (fit.at.z > START_MAX_PAST / unit || fit.at.z < -START_MAX_OUT / unit) return null;
    return { fitted, lines, pa, pb };
  }

  // ---- Ending one ----

  /** Reports the flights that have reached the screen, and lets go of those that are lost. */
  settle(now) {
    const seenTo = [...this.cameras.values()].map((c) => c.seenTo);
    const latest = Math.max(...seenTo);
    for (const f of this.flights) {
      if (f.over) continue;
      const lastSeen = Math.max(...f.seenAt.values());
      const unseenMs = Math.min(latest, f.arrivesAt) - lastSeen;
      // One camera saw it go elsewhere, and the other doesn't have it to say otherwise.
      if (f.strayed.size && unseenMs > STILL_ON_MS) {
        this.end(f, TURNED);
        continue;
      }
      // Both unseen too long, short of the screen.
      if (unseenMs > LOST_MS) {
        this.end(f, 'both cameras lost it before the screen');
        continue;
      }
      if (latest < f.arrivesAt) continue;
      f.dueSince ??= now;
      if (Math.min(...seenTo) >= f.arrivesAt || now - f.dueSince >= WAIT_MS) this.arrive(f, lastSeen);
    }
    this.flights = this.flights.filter((f) => !f.over);
  }

  arrive(f, lastSeen) {
    const { arrivesAt: time, fit } = f;
    const p = fit.position(crossing(fit, f.tRef));
    const cov = positionCovariance(fit, time - f.tRef);
    // Across the screen: how sure X and Y are, and how far the flight's slant turns not being sure of Z into them.
    const v = fit.velocityAt(time);
    const slant = Math.hypot(v.x, v.y) / v.z;
    const sigma = Math.sqrt(Math.max(0, cov[0][0] + cov[1][1]) + slant * slant * Math.max(0, cov[2][2]));
    const unit = this.unit();
    if (sigma > SPOT_MAX_SIGMA / unit) {
      this.end(f, 'too little was seen of it to say where it landed');
      return;
    }
    this.close(f, time);
    this.arrived = this.arrived.filter((h) => time - h.time < 1000);
    if (this.arrived.some((h) => Math.abs(h.time - time) <= SAME_BALL_MS && Math.hypot(h.x - p.x, h.y - p.y) <= SAME_BALL / unit)) return;
    this.arrived.push({ time, x: p.x, y: p.y });
    this.onArrive({
      at: { x: p.x, y: p.y },
      time,
      velocity: { x: v.x * 1000, y: v.y * 1000, z: v.z * 1000 },
      sigma,
      estimatedMs: Math.max(0, time - lastSeen),
      seenBy: [...f.seenAt].filter(([, t]) => time - t <= STILL_ON_MS).map(([index]) => index).sort(),
      flight: f,
    });
  }

  end(f, why) {
    if (f.over) return;
    this.close(f, Math.max(...f.seenAt.values()));
    this.onGone(f, why);
  }

  /** The flight is over: what its paths see after `time` is something else (the way back). */
  close(f, time) {
    f.over = true;
    for (const set of f.paths.values()) {
      for (const path of set) path.usedTo = Math.max(path.usedTo, time);
    }
  }
}

/** Everything a camera followed of a flight's ball, what came before it was known to be one included. */
export function pathOfFlight(flight, index, until) {
  const points = [...(flight.paths.get(index) ?? [])].flatMap((path) => path.points).filter((p) => p.t <= until);
  return points.sort((p, q) => p.t - q.t).filter((p, i, all) => i === 0 || p.t > all[i - 1].t);
}

/**
 * The flight through the latest of these lines: the last FIT_MS both cameras had, and all since; with its drag
 * unless `drag` is false.
 * @param {import('./stereo.js').SightLine[]} lines @param {number} g gravity per ms²
 * @param {number} unit metres in a screen width @param {boolean} [drag]
 * @returns {{fit: NonNullable<ReturnType<typeof fitMotion>>, tRef: number, arrivesAt: number, rms: number}|null}
 */
function fitOf(lines, g, unit, drag = true) {
  const tRef = Math.max(...lines.map((l) => l.t));
  const lastOf = new Map();
  for (const l of lines) lastOf.set(l.camera, Math.max(lastOf.get(l.camera) ?? -Infinity, l.t));
  const from = Math.min(...lastOf.values()) - FIT_MS;
  const some = lines.filter((l) => l.t >= from);
  const fit = fitMotion(some, g, tRef, { angleSigma: ANGLE_SIGMA, drag, unit });
  if (!fit) return null;
  const rms = Math.sqrt(some.reduce((s, l) => s + offLine(l, fit.position(l.t)) ** 2, 0) / some.length);
  return { fit, tRef, arrivesAt: crossing(fit, tRef), rms };
}

/** How far apart a path's latest frames are (ms): the middle of its last few gaps, or 0 for a path too short to say. */
function frameGap(points) {
  const gaps = [];
  for (let k = Math.max(1, points.length - 5); k < points.length; k++) gaps.push(points[k].t - points[k - 1].t);
  if (!gaps.length) return 0;
  gaps.sort((a, b) => a - b);
  return gaps[gaps.length >> 1];
}

/**
 * When a flight reaches Z = 0: carried on from its fit's time, the latest any camera saw it, at the speed it had
 * then, slowing with its drag (gravity is down Y, so Z goes as along(t), dragTime).
 */
function crossing(fit, tRef) {
  return fit.velocity.z > 0 ? tRef + dragTimeInverse(fit.drag, -fit.at.z / fit.velocity.z) : Infinity;
}

/** The covariance of where a flight is, `tau` ms after its fit's time (its velocity counts as far as along says). */
function positionCovariance({ covariance: C, drag }, tau) {
  const s = dragTime(drag, tau);
  return [0, 1, 2].map((r) => [0, 1, 2].map((c) => (
    C[r][c] + s * (C[r][c + 3] + C[r + 3][c]) + s * s * C[r + 3][c + 3])));
}

/** How far from where a flight has the ball a sight line may pass and still be of it. */
function gateOf(f, line) {
  const at = f.fit.position(line.t);
  const P = positionCovariance(f.fit, line.t - f.tRef);
  const d = [line.dir.x, line.dir.y, line.dir.z];
  let across = P[0][0] + P[1][1] + P[2][2];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) across -= d[r] * P[r][c] * d[c];
  const range = Math.hypot(at.x - line.origin.x, at.y - line.origin.y, at.z - line.origin.z);
  const v = f.fit.velocity;
  const clock = CLOCK_MS * Math.hypot(v.x, v.y, v.z);
  const gate = GATE_SIGMAS * Math.sqrt(Math.max(0, across) + (ANGLE_SIGMA * range) ** 2) + clock;
  const unit = f.fit.unit;
  return Math.min(GATE_MAX / unit, Math.max(GATE_MIN / unit, gate));
}

/** How long before a flight is due at the screen it may already have got there (ms). */
function nearMs(f) {
  const sigmaZ = Math.sqrt(Math.max(0, positionCovariance(f.fit, f.arrivesAt - f.tRef)[2][2]));
  return Math.min(NEAR_MAX_MS, Math.max(NEAR_MIN_MS, (2 * sigmaZ) / f.fit.velocityAt(f.arrivesAt).z));
}

/** How far a sight line passes from a point. */
function offLine({ origin, dir }, p) {
  const w = { x: p.x - origin.x, y: p.y - origin.y, z: p.z - origin.z };
  const along = w.x * dir.x + w.y * dir.y + w.z * dir.z;
  return Math.hypot(w.x - along * dir.x, w.y - along * dir.y, w.z - along * dir.z);
}

const last = (list) => list[list.length - 1];
