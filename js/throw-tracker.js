// The ball tracking every game shares: from what the two cameras' detectors
// follow, one hit per throw, with where and when it hit and how fast it was
// going. No browser code, so it is unit tested; ThrowCamera feeds it each
// camera's frames, and games only ever see the hits it makes.
//
// Each camera's frames are timed on the screen's clock (frame time less that
// camera's delay), so what two cameras saw lines up. The balls are followed
// through the room by RoomTracker, and one hits where and when its flight
// reaches the screen's plane (Z = 0), whichever camera still has it.
//
// A game can also ask for flight hits (flightHits): a ball flying fast at the
// wall that came down or was lost short of the screen, or reached the wall
// outside it, is reported where it was heading (x or y may be outside 0–1).
//
// With `launch` (batting: a ball tossed and hit with a bat; or thrown or kicked), a hit also says how
// the ball left the bat, hand or foot (Hit.launch): the start of its flight, at the moment the
// toss both cameras saw met it, if they did, else where it was first seen.
//
// Every path a camera followed is also gathered into throws, each with what
// every camera saw and what came of it, for Ball Test's data.

import { RoomTracker, pathOfFlight } from './room-tracker.js';
import {
  TUNED_WIDTH_M, fitBallistic, launchAt, launchFit, meetingOf, sightLines,
} from './stereo.js';

// After a flight hit, the same ball isn't reported again for this long (ms), wherever it goes.
const SAME_THROW_MS = 250;
// Paths followed this close together (ms) belong to the same throw…
const THROW_JOIN_MS = 150;
// …and a throw is complete once no camera has added to it for this long (ms), and none is still
// following a path that may belong to it (but at most this long: something that never stops moving isn't a throw).
const THROW_CLOSE_MS = 450;
const THROW_WAIT_MS = 3000;
// Feet a second in miles an hour.
const FPS_TO_MPH = 3600 / 5280;
// Gravity, in feet a second².
const GRAVITY_FT = 32.174;
const METRES_PER_FOOT = 0.3048;
// A flight that ends short of the screen is only a flight hit if it has at least this many sight lines, and was flying
// at the wall at least this fast (metres a second) and at least this share of its speed (a steep pop-up is
// mostly going up).
const FLIGHT_MIN_LINES = 12;
const FLIGHT_MIN_TOWARD = 5.49;
const FLIGHT_MIN_TOWARD_SHARE = 0.2;
// A ball that reached the screen's plane this far outside the screen still hit it, at its edge.
const SCREEN_MARGIN = 0.03;
// The toss is looked for this long (ms) before the ball left the bat, among paths of at least TOSS_MIN_POINTS followed
// at least TOSS_MIN_MS, that fit a flight within TOSS_MAX_RMS (metres)…
const TOSS_MS = 600;
const TOSS_MIN_MS = 60;
const TOSS_MIN_POINTS = 3;
const TOSS_MAX_RMS = 0.0549;
// …and came within this (metres) of the ball's flight off the bat, no more than this long (ms)
// after the toss was last seen or before the ball was first seen.
const CONTACT_MAX_GAP = 0.411;
const CONTACT_SLACK_MS = 30;
// Hits reported and balls dropped are remembered this long (ms), for the throw they belong to.
const KEPT_MS = 6000;

/**
 * @typedef {{x:number, y:number}} Point normalised screen coordinates
 * @typedef {{x:number, y:number, t:number}} TimedPoint normalised camera coords; t ms
 * @typedef {object} TrackerCamera what the tracker needs to know about a camera
 * @property {number} latencyMs how late it sees the screen
 * @property {number} imageAspect its picture's height / width
 * @property {import('./stereo.js').CameraModel} model where it is in the room
 *
 * @typedef {object} Hit a ball hit the screen: all a game needs to know
 * @property {number} x where it hit, 0–1 across the screen
 * @property {number} y where it hit, 0–1 down the screen
 * @property {number} time when the picture it hit was on screen (performance.now() ms): check it
 *   against where things were then
 * @property {number[]} cameras which cameras still had it as it hit (0 the main camera, 1 the second); both, if neither did
 * @property {number} speed how fast it was going (screen widths a second)
 * @property {number|null} speedMph the same in miles an hour
 * @property {number} towardWall how fast it was going straight at the wall (screen widths a second)
 * @property {number} elevation the angle its path rose at as it arrived, in degrees above level (below is negative)
 * @property {number} frames the most frames a camera followed it for
 * @property {number|null} estimatedMs how long before it hit a camera last saw it (ms): after that it is where its
 *   flight was taking it. Null for a flight hit
 * @property {boolean} fromFlight it didn't reach the screen: it is where it was heading on the wall (a flight
 *   hit, only for a tracker with flightHits), and x and y may be off the screen
 * @property {Launch|null} launch how it left the bat (a tracker with `launch`), where that could be measured
 *
 * @typedef {object} Launch how the ball left the bat
 * @property {number} speed screen widths a second
 * @property {number|null} speedMph miles an hour
 * @property {number} elevation the angle it left at, degrees above level (below is negative)
 * @property {number} azimuth degrees to the right of straight at the wall (to the left is negative)
 * @property {{x:number, y:number, z:number}} point where it was then, in the room (screen widths; z is
 *   negative in front of the wall)
 * @property {number} time when (screen's clock, ms)
 * @property {'contact'|'first-seen'} from 'contact': where the toss both cameras saw met it; 'first-seen':
 *   no toss was seen by both, so this is where the first camera to have the ball off the bat first had it
 * @property {number|null} gap how nearly the toss and the hit met (screen widths), for 'contact'
 * @property {number} rms how well the cameras' sight lines fit the flight (screen widths)
 * @property {number} lines how many sight lines the fit used
 *
 * @typedef {object} TrackSeen one camera's path in a throw
 * @property {number} camera 0 main, 1 second
 * @property {TimedPoint[]} points t on the screen's clock (ms)
 * @property {number} durationMs
 * @property {number} topSpeed fastest move between frames, in camera picture widths a second
 *
 * @typedef {object} ThrowSeen everything the cameras saw of one throw
 * @property {number} id
 * @property {number} time when it was first seen (screen's clock, ms)
 * @property {TrackSeen[]} tracks
 * @property {Hit|null} reported the hit the game was told about, if any
 * @property {string|null} dropped why a ball that flew at the screen wasn't a hit, if there was one
 */

/**
 * A hit with the speed it left the bat, hand or foot at (Hit.launch, where the cameras measured it) as its `speed`
 * and `speedMph`, for a game that goes by how hard the ball was thrown or kicked, not how fast it got to the screen
 * (a light ball loses much of its speed on the way).
 * @param {Hit} hit
 * @returns {Hit}
 */
export function atRelease(hit) {
  const left = hit.launch;
  if (!left || !Number.isFinite(left.speed)) return hit;
  return { ...hit, speed: left.speed, speedMph: left.speedMph };
}

export class ThrowTracker {
  /**
   * @param {object} args
   * @param {number} args.screenAspect the projected screen's height / width
   * @param {number|null} [args.screenWidthFt] its width in feet, for gravity and speeds in mph
   * @param {(hit: Hit) => void} args.onHit
   * @param {((seen: ThrowSeen) => void)|null} [args.onThrow] everything seen of a throw, once it is over
   * @param {boolean} [args.flightHits] also report balls that flew at the wall and didn't reach the screen (Hit.fromFlight)
   * @param {boolean} [args.launch] hits say how the ball left the bat (Hit.launch)
   */
  constructor({
    screenAspect, screenWidthFt = null, onHit, onThrow = null, flightHits = false, launch = false,
  }) {
    this.screenAspect = screenAspect;
    this.screenWidthFt = screenWidthFt;
    this.onHit = onHit;
    this.onThrow = onThrow;
    this.flightHits = flightHits;
    this.launch = launch;
    this.room = new RoomTracker({
      gravity: () => this.gravity,
      unit: () => this.unit,
      onArrive: (arrival) => this.arrived(arrival),
      onGone: (flight, why) => this.gone(flight, why),
    });
    this.now = 0; // the real time of the frame being looked at (ms)
    /** @type {Map<number, TrackerCamera & {following: TimedPoint[][], blips: number}>} */
    this.cameras = new Map();
    /** @type {Hit[]} hits reported lately */
    this.reported = [];
    /** @type {{time: number, why: string, now: number}[]} balls that weren't hits lately, and why */
    this.dropped = [];
    /** @type {(ThrowSeen & {start: number, end: number, lastAdded: number})[]} throws still being seen */
    this.openThrows = [];
    this.throwCount = 0;
  }

  /** @param {number} index @param {TrackerCamera} camera */
  addCamera(index, camera) {
    this.cameras.set(index, { ...camera, following: [], blips: 0 });
    this.room.addCamera(index, camera.model);
  }

  /** The camera has stopped. */
  removeCamera(index, now) {
    this.now = now;
    this.cameras.delete(index);
    this.room.removeCamera(index);
  }

  /** How many paths a camera saw in only one frame. */
  blipsOf(index) {
    return this.cameras.get(index)?.blips ?? 0;
  }

  /**
   * One camera's frame, after its detector has looked at it.
   * @param {number} index
   * @param {object} seen
   * @param {number} seen.time the frame's time (ms, before the camera's delay is taken off)
   * @param {number} seen.now when it was looked at (performance.now() ms)
   * @param {TimedPoint[][]} seen.following every path being followed now
   * @param {TimedPoint[][]} seen.ended paths just finished
   */
  frame(index, { time, now, following, ended }) {
    const camera = this.cameras.get(index);
    if (!camera) return;
    this.now = now;
    const shifted = (path) => path.map((p) => ({ x: p.x, y: p.y, t: p.t - camera.latencyMs }));
    camera.following = following.map(shifted);
    const finished = ended.map(shifted);
    for (const path of finished) this.addTrack(index, path);
    this.room.frame(index, {
      time: time - camera.latencyMs, now, following: camera.following, ended: finished,
    });
    this.closeThrows();
  }

  /** Up to when (the screen's clock, as a Hit's `time`) every hit has been reported (RoomTracker's settledTo). */
  settledTo() {
    return this.room.settledTo();
  }

  /** Metres in a screen width: the screen's width, or the size the limits were tuned on if it isn't known. */
  get unit() {
    return this.screenWidthFt ? this.screenWidthFt * METRES_PER_FOOT : TUNED_WIDTH_M;
  }

  /** Gravity in screen widths a second², if the screen's width is known (else none). */
  get gravity() {
    return this.screenWidthFt ? GRAVITY_FT / this.screenWidthFt : 0;
  }

  // ---- Hits ----

  /** A ball reached the screen's plane. @param {import('./room-tracker.js').Arrival} arrival */
  arrived({
    at, time, velocity, estimatedMs, seenBy, flight,
  }) {
    const x = at.x;
    const y = at.y / this.screenAspect;
    const m = SCREEN_MARGIN;
    if (!(x >= -m && x <= 1 + m && y >= -m && y <= 1 + m)) {
      this.missed(flight, { x, y }, time, velocity, 'it reached the wall outside the screen');
      return;
    }
    if (this.afterFlightHit(time)) return;
    this.tell({
      x: Math.min(1, Math.max(0, x)),
      y: Math.min(1, Math.max(0, y)),
      time,
      cameras: seenBy.length ? seenBy : [...flight.seenAt.keys()].sort(),
      ...this.measured(velocity),
      frames: framesOf(flight),
      fromFlight: false,
      estimatedMs,
      launch: this.launchOf(flight, time),
    });
  }

  /** A flight ended short of the screen: it was heading straight on from there. */
  gone(flight, why) {
    const time = Math.max(...flight.seenAt.values());
    const at = flight.fit.position(time);
    const v = flight.fit.velocityAt(time);
    const dt = -at.z / v.z;
    const spot = { x: at.x + v.x * dt, y: (at.y + v.y * dt) / this.screenAspect };
    this.missed(flight, spot, time, { x: v.x * 1000, y: v.y * 1000, z: v.z * 1000 }, why);
  }

  /** A ball that didn't hit the screen: a flight hit, if the game wants those and it was flying at the wall. */
  missed(flight, spot, time, velocity, why) {
    const measured = this.measured(velocity);
    const flying = this.flightHits && flight.lines.length >= FLIGHT_MIN_LINES
      && Number.isFinite(spot.x) && Number.isFinite(spot.y)
      && measured.towardWall >= Math.max(FLIGHT_MIN_TOWARD / this.unit, FLIGHT_MIN_TOWARD_SHARE * measured.speed);
    if (!flying || this.afterFlightHit(time)) {
      this.dropped.push({ time, why, now: this.now });
      return;
    }
    this.tell({
      ...spot,
      time,
      cameras: [...flight.seenAt.keys()].sort(),
      ...measured,
      frames: framesOf(flight),
      fromFlight: true,
      estimatedMs: null,
      launch: this.launchOf(flight, time),
    });
  }

  afterFlightHit(time) {
    return this.reported.some((h) => h.fromFlight && Math.abs(time - h.time) < SAME_THROW_MS);
  }

  /** @param {Hit} hit */
  tell(hit) {
    this.reported = [...this.reported.filter((h) => this.now - h.time < KEPT_MS), hit];
    this.onHit(hit);
  }

  /** What a hit says about the ball's flight. @param {{x:number, y:number, z:number}} v screen widths a second */
  measured(v) {
    const speed = Math.hypot(v.x, v.y, v.z);
    return {
      speed,
      speedMph: this.mph(speed),
      towardWall: v.z,
      // Y is down the screen, so a rising ball has a negative Y velocity.
      elevation: (Math.atan2(-v.y, Math.hypot(v.x, v.z)) * 180) / Math.PI,
    };
  }

  mph(speed) {
    return this.screenWidthFt ? speed * this.screenWidthFt * FPS_TO_MPH : null;
  }

  // ---- How the ball left the bat ----

  /** Every path a camera has followed lately (in throws still open) or is following. */
  pathsOf(index) {
    const finished = this.openThrows.flatMap((th) => th.tracks.filter((tr) => tr.camera === index).map((tr) => tr.points));
    return [...finished, ...(this.cameras.get(index)?.following ?? [])];
  }

  /**
   * How the ball left the bat, for a flight that ended at `until`. Null if its sight lines aren't one flight.
   * @returns {Launch|null}
   */
  launchOf(flight, until) {
    if (!this.launch) return null;
    const sides = [...flight.seenAt.keys()].map((index) => ({ index, model: this.cameras.get(index)?.model }));
    if (sides.some((s) => !s.model)) return null;
    const g = this.gravity / 1e6;
    const { unit } = this;
    const fit = launchFit(sides.flatMap((s) => sightLines(s.model, pathOfFlight(flight, s.index, until), s.index)), g, until, unit);
    if (!fit) return null;
    const from = fit.tRef;
    // The toss: a path of each camera from before then, that is a flight too, and meets this one.
    const before = (s) => this.pathsOf(s.index).map((path) => path.filter((p) => p.t < from && p.t >= from - TOSS_MS))
      .filter((path) => path.length >= TOSS_MIN_POINTS && path.at(-1).t - path[0].t >= TOSS_MIN_MS);
    const [a, b] = sides;
    let met = null;
    for (const pa of before(a)) {
      for (const pb of before(b)) {
        const toss = fitBallistic([...sightLines(a.model, pa, a.index), ...sightLines(b.model, pb, b.index)], g, from, { unit });
        if (!toss || toss.rms > TOSS_MAX_RMS / unit) continue;
        const last = Math.max(pa.at(-1).t, pb.at(-1).t);
        const meeting = meetingOf(toss, fit, last - CONTACT_SLACK_MS, from + CONTACT_SLACK_MS);
        if (meeting.gap <= CONTACT_MAX_GAP / unit && (!met || meeting.gap < met.gap)) met = meeting;
      }
    }
    const time = met ? met.t : from;
    const left = launchAt(fit, time);
    return {
      speed: left.speed,
      speedMph: this.mph(left.speed),
      elevation: left.elevation,
      azimuth: left.azimuth,
      point: left.point,
      time,
      from: met ? 'contact' : 'first-seen',
      gap: met ? met.gap : null,
      rms: fit.rms,
      lines: fit.count,
    };
  }

  // ---- Throws, as all the cameras saw them ----

  /** Adds a path a camera has finished following to the throw it belongs to. */
  addTrack(index, points) {
    const camera = this.cameras.get(index);
    if (points.length < 2) {
      camera.blips++;
      return;
    }
    const start = points[0].t;
    const end = points.at(-1).t;
    let seen = this.openThrows.find((th) => start <= th.end + THROW_JOIN_MS && end >= th.start - THROW_JOIN_MS);
    if (!seen) {
      seen = {
        id: ++this.throwCount, time: start, start, end, tracks: [], reported: null, dropped: null, lastAdded: this.now,
      };
      this.openThrows.push(seen);
    }
    seen.tracks.push({
      camera: index, points, durationMs: end - start, topSpeed: topSpeedOf(points, camera.imageAspect),
    });
    seen.start = Math.min(seen.start, start);
    seen.time = seen.start;
    seen.end = Math.max(seen.end, end);
    seen.lastAdded = this.now;
  }

  /** Throws no camera has added to for a while, and that no camera is still following, are over: passes them on. */
  closeThrows() {
    const { now } = this;
    // Paths are only added when they end, so one still being followed may belong to an open throw.
    const following = [...this.cameras.values()].flatMap((c) => c.following.map((path) => path[0].t));
    this.dropped = this.dropped.filter((d) => now - d.now < KEPT_MS);
    const done = this.openThrows.filter((th) => now - th.lastAdded > THROW_WAIT_MS
      || (now - th.lastAdded > THROW_CLOSE_MS && !following.some((t) => t <= th.end + THROW_JOIN_MS)));
    if (!done.length) return;
    this.openThrows = this.openThrows.filter((th) => !done.includes(th));
    for (const { lastAdded, start, end, ...seen } of done) {
      const during = (it) => it.time >= start - THROW_JOIN_MS && it.time <= end + THROW_JOIN_MS;
      seen.reported = this.reported.find(during) ?? null;
      seen.dropped = seen.reported ? null : this.dropped.find(during)?.why ?? null;
      this.onThrow?.(seen);
    }
  }
}

/** The most frames a camera had a flight for. */
function framesOf(flight) {
  return Math.max(...[...flight.seenAt.keys()].map((c) => flight.lines.filter((l) => l.camera === c).length));
}

/** The fastest move between two points of a path, in camera picture widths a second. */
function topSpeedOf(points, imageAspect) {
  let top = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    top = Math.max(top, (Math.hypot(b.x - a.x, (b.y - a.y) * imageAspect) * 1000) / Math.max(1, b.t - a.t));
  }
  return top;
}
