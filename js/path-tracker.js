// Part of the ball detector: from the blobs found in each frame of one camera
// (foreground.js), the paths of the things moving in its picture. Several are
// followed at once (a ball, a toss, a bat, another ball). It says nothing about
// what they are or where they hit: RoomTracker does, from both cameras' paths.
// Works on numbers only (no browser code), so it is unit tested.

/**
 * @typedef {{x:number, y:number, area:number}} Blob
 * @typedef {{x:number, y:number, t:number}} PathPoint normalised camera coords, frame time (ms)
 */

// Ended paths kept until taken (takeEnded), at most.
const MAX_ENDED = 20;

export class PathTracker {
  /**
   * @param {object} args
   * @param {number} args.aspect camera frame height / width
   * @param {object} args.opts the detector's settings (BALL_DETECTOR_DEFAULTS with any overrides)
   */
  constructor({ aspect, opts }) {
    this.aspect = aspect;
    this.opts = opts;
    /** @type {PathPoint[][]} the paths being followed */
    this.paths = [];
    /** @type {{x:number, y:number, until:number}[]} where something stopped */
    this.stillSpots = [];
    /** @type {PathPoint[][]} paths followed to their end, oldest first, until taken */
    this.ended = [];
  }

  /** Drops everything being followed, e.g. when the whole picture changed. */
  reset() {
    for (const path of this.paths) this.end(path);
    this.paths = [];
  }

  /** The paths followed to their end since the last call, oldest first. */
  takeEnded() {
    const { ended } = this;
    this.ended = [];
    return ended;
  }

  end(path) {
    this.ended.push(path);
    if (this.ended.length > MAX_ENDED) this.ended.shift();
  }

  /**
   * Feeds the blobs seen in the next frame.
   * @param {Blob[]} blobs
   * @param {number} t frame time (ms)
   */
  update(blobs, t) {
    const { maxGapMs, stillMs, stillSpotMs, stillLength, maxPaths } = this.opts;
    this.stillSpots = this.stillSpots.filter((s) => s.until > t);
    const still = new Set();
    let free = [...blobs];
    // The longest path chooses first.
    for (const path of [...this.paths].sort((a, b) => b.length - a.length)) {
      if (t - path.at(-1).t > maxGapMs) {
        still.add(path);
        continue;
      }
      const blob = this.claim(path, free, t);
      if (!blob) continue;
      free = free.filter((b) => b !== blob);
      path.push({ x: blob.x, y: blob.y, t });
      // Something that has stopped moving: its path ends, and nothing starts there until it has gone.
      let m = path.length - 1;
      while (m > 0 && this.dist(path[m - 1], blob) < stillLength / 2) m--;
      if (t - path[m].t >= stillMs) {
        this.stillSpots.push({ x: blob.x, y: blob.y, until: t + stillSpotMs });
        still.add(path);
      }
    }
    for (const path of still) this.end(path);
    this.paths = this.paths.filter((path) => !still.has(path));
    // Each blob left starts a path, the biggest first; with every place taken, in place of one going nowhere much.
    for (const blob of free.sort((a, b) => b.area - a.area)) {
      const spot = this.stillSpots.find((s) => this.dist(blob, s) < stillLength * 2);
      if (spot) {
        spot.until = t + stillSpotMs; // still there
        continue;
      }
      if (this.paths.length >= maxPaths) {
        const slow = this.slowest(t);
        if (!slow) continue;
        this.end(slow);
        this.paths = this.paths.filter((path) => path !== slow);
      }
      this.paths.push([{ x: blob.x, y: blob.y, t }]);
    }
  }

  /**
   * The path followed for at least stillMs that has gone the least far for its time, if that is slower than
   * yieldBelow (frame widths a second): a piece of someone walking, not a ball in flight. Else null.
   * @param {number} t now (ms)
   */
  slowest(t) {
    const { stillMs, yieldBelow } = this.opts;
    let best = null;
    let bestSpeed = yieldBelow;
    for (const path of this.paths) {
      const ms = t - path[0].t;
      if (ms < stillMs) continue;
      const speed = (this.dist(path[0], path.at(-1)) * 1000) / ms;
      if (speed < bestSpeed) {
        best = path;
        bestSpeed = speed;
      }
    }
    return best;
  }

  /** The blob a path has most likely become in a frame at time t, or null. */
  claim(path, blobs, t) {
    const { gateDistance, gateSteps, stillLength } = this.opts;
    const last = path.at(-1);
    const prev = path.at(-2) ?? last;
    // Where it would be now at the same speed (frames needn't be evenly spaced).
    const k = last.t > prev.t ? (t - last.t) / (last.t - prev.t) : 0;
    const predicted = { x: last.x + k * (last.x - prev.x), y: last.y + k * (last.y - prev.y) };
    // Its recent step: the larger of the last two (it may be seen in the same place twice).
    const step = Math.max(this.dist(last, prev), path.length > 2 ? this.dist(prev, path.at(-3)) : 0);
    let best = null;
    let bestDist = path.length > 1
      ? Math.min(gateDistance, Math.max(3 * stillLength, gateSteps * Math.min(k, 2) * step))
      : gateDistance;
    for (const b of blobs) {
      const d = Math.min(this.dist(b, predicted), this.dist(b, last));
      if (d < bestDist) {
        best = b;
        bestDist = d;
      }
    }
    return best;
  }

  /** Distance in fractions of the frame width (so x and y are measured alike). */
  dist(a, b) {
    return Math.hypot(a.x - b.x, (a.y - b.y) * this.aspect);
  }
}
