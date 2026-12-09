// Finds balls in one camera's pictures: from each frame, the blobs that are new
// in it (foreground.js: the background, exposure, people) and the paths they
// follow from frame to frame (path-tracker.js). Nothing here says where a ball
// hit: that is worked out in the room, from both cameras' paths (ThrowTracker).
//
// The cameras are infrared, so they can't see the projected picture, and the
// games change it as they like.

import { ForegroundFinder } from './foreground.js';
import { PathTracker } from './path-tracker.js';

/**
 * What a game's players throw, as the detector's limits on one blob (fraction of the frame width, and length over
 * width): a baseball, or anything up to an American football (17 cm across) or a Nerf Vortex (long, with a tail),
 * each a metre and a half from the camera, the closest it comes.
 */
export const BALLS = {
  baseball: { maxBallWidth: 0.04, maxElongation: 4 },
  any: { maxBallWidth: 0.1, maxElongation: 8 },
};

export const BALL_DETECTOR_DEFAULTS = {
  // Brightness difference (0–255) from the background that counts as "something there"…
  threshold: 22,
  // …or this many times the pixel's own flicker, if that is more: each pixel learns how much it varies (its typical
  // difference from the background)…
  noiseFactor: 5,
  // …over about this long (ms).
  noiseMs: 2000,
  // Settings are in milliseconds, not frames, so they hold at any camera frame rate.
  // How quickly the background follows the scene: it catches up with most of a change in about this long (ms)…
  backgroundMs: 650,
  // …and how slowly something that stays put (a stuck ball, a bag) fades into it.
  foregroundMs: 3300,
  // A ball blob is at least this many pixels (at the analysed frame size)…
  minBlobArea: 2,
  // …and at most this fraction of the watched area. Bigger means a person.
  maxBlobFraction: 0.03,
  // Every blob must look like what is thrown by itself (judgeBall in foreground.js): a round spot, or its streak in
  // one frame, or a Nerf Vortex's long one, with next to nothing else new close round it. A piece of a person always
  // has the rest of them beside it.
  // A blob of at least this many pixels is big enough for its shape to be judged; a smaller one has only its
  // surroundings to go by.
  shapeMinArea: 6,
  // What is thrown fills most of the ellipse its pixels spread over (a disc or a streak fills all of it; something
  // ragged, hollow or bent, much less)…
  minFill: 0.75,
  // …it is at most this many times as long as it is wide (BALLS: a Nerf Vortex, not a bat)…
  maxElongation: BALLS.any.maxElongation,
  // …and at most this wide (fraction of the frame width; BALLS: an American football a metre and a half from the
  // camera)…
  maxBallWidth: BALLS.any.maxBallWidth,
  // …and round it, as far as half its width (and at least this many pixels), there is next to nothing else new:
  // at most this fraction of its own area, and a pixel. A long blob's own line beyond its ends doesn't count (the
  // faint tail of a Vortex can come apart from its body).
  ringPixels: 3,
  ringClutter: 0.15,
  // Instead (or as well), the person zone: nothing is followed near people. It hides a ball for its first metre or
  // two off a player, so it is off unless ticked in Setup (never in the baseball games).
  personZone: false,
  // People are found on a grid of cells this wide (fraction of the frame width, square in pixels)…
  personCell: 1 / 32,
  // …a cell is busy if this fraction of it is foreground…
  personCellFill: 0.2,
  // …busy cells that touch are a person (or a shadow) if they hold this fraction of the frame's pixels as
  // foreground: much more than a ball, even a close and blurred one, or a bat's streak makes…
  personMinFraction: 0.012,
  // …and the person zone is those cells and this many cells round them (a hand or a head comes away from the body
  // by more than one cell, and the edge of a moving person leaves slivers a little behind them)…
  personMarginCells: 2,
  // …for this long (ms) after the cell was last a person's: the background takes about this long to take back
  // what a person covered, and until then the patches that are left look like small moving things.
  personHoldMs: 1000,
  // If more than this fraction of the watched area changes, the whole picture
  // changed (lights, camera adjusting): the background is reset and the frame skipped.
  maxChangeFraction: 0.25,
  // Largest jump between frames still treated as the same ball (fraction of frame width)…
  gateDistance: 0.25,
  // …and once it is moving, at most this many times its last step (but always 3 × stillLength),
  // so the track doesn't jump to something else when the ball leaves the picture.
  gateSteps: 2,
  // A track ends if the ball isn't seen for this long.
  maxGapMs: 150,
  // Something that moves less than half of this (fraction of frame width) hasn't moved.
  stillLength: 0.012,
  // A ball seen in the same place for this long (ms) has stopped.
  stillMs: 130,
  // After that, ignore that spot for new tracks until nothing has been seen there for this long.
  stillSpotMs: 1000,
  // Time (ms) spent learning the background before detecting anything.
  warmupMs: 90,
  // The camera's exposure is measured from about this many background pixels.
  exposureSamples: 4000,
  // At most this many things are followed at once (a toss, a bat, several balls)…
  maxPaths: 6,
  // …and when that many are, something new takes the place of the slowest of them that has been followed for at
  // least stillMs, if it is going slower than this (frame widths a second; someone walking, not a ball in flight).
  yieldBelow: 0.3,
};

/**
 * The detector's settings for what a game's players throw: its limits (BALLS), and the person zone if it is ticked in
 * Setup (never for a baseball, whose launch off the bat it would hide).
 * @param {keyof typeof BALLS} ball
 * @param {boolean} personZone ticked in Setup
 * @returns {Partial<typeof BALL_DETECTOR_DEFAULTS>}
 */
export function detectorOptions(ball, personZone) {
  return { ...BALLS[ball], personZone: ball !== 'baseball' && personZone === true };
}

// Frames further apart than this (ms) are treated as this far apart, so a
// stall (a busy computer) doesn't wipe the background.
const MAX_FRAME_GAP_MS = 200;

export class BallDetector {
  /**
   * @param {object} args
   * @param {number} args.width analysed frame width in pixels
   * @param {number} args.height analysed frame height in pixels
   * @param {Partial<typeof BALL_DETECTOR_DEFAULTS>} [args.options]
   */
  constructor({ width, height, options = {} }) {
    this.opts = { ...BALL_DETECTOR_DEFAULTS, ...options };
    this.scene = new ForegroundFinder({ width, height, opts: this.opts });
    this.tracker = new PathTracker({ aspect: height / width, opts: this.opts });
    this.firstFrameAt = null;
    this.lastFrameAt = null;
  }

  /** The paths followed to their end since the last call (normalised camera coords, frame times). */
  takeEnded() {
    return this.tracker.takeEnded();
  }

  /** Every path being followed now (normalised camera coords, frame times); empty if none. */
  get following() {
    return this.tracker.paths;
  }

  /** Foreground mask of the last processed frame (1 = changed), for display. */
  get foregroundMask() {
    return this.scene.foreground;
  }

  /** The person zone as cells (1 = in it); pixel i is in it if personZone[personCellOf[i]] is, for display. */
  get personZone() {
    return this.scene.personCells;
  }

  get personCellOf() {
    return this.scene.cellOf;
  }

  /**
   * Feeds the next camera frame.
   * @param {Float32Array} luma frame, width*height values
   * @param {number} time frame time in ms
   * @returns {{blobs: {x:number, y:number, area:number}[], changed: number, sceneChange: boolean,
   *   people: {x0:number, y0:number, x1:number, y1:number}[], notBalls: {x:number, y:number, area:number,
   *   why:string}[]}} people: the person zone as boxes (normalised camera coords), where nothing is followed;
   *   notBalls: the blobs that didn't look like what is thrown, and why (judgeBall)
   */
  process(luma, time) {
    const result = {
      blobs: [], changed: 0, sceneChange: false, people: [], notBalls: [],
    };
    this.firstFrameAt ??= time;
    const dt = this.lastFrameAt === null ? 0 : Math.min(MAX_FRAME_GAP_MS, Math.max(0, time - this.lastFrameAt));
    this.lastFrameAt = time;
    if (!this.scene.background || time - this.firstFrameAt < this.opts.warmupMs) {
      this.scene.resetBackground(luma);
      return result;
    }
    // How far the background moves towards this frame: the same per second at any frame rate.
    const rates = {
      background: 1 - Math.exp(-dt / this.opts.backgroundMs),
      foreground: 1 - Math.exp(-dt / this.opts.foregroundMs),
      noise: 1 - Math.exp(-dt / this.opts.noiseMs),
    };
    const steady = this.scene.followExposure(luma, rates.background);
    result.changed = this.scene.findForeground(steady, rates);
    if (result.changed > this.opts.maxChangeFraction * luma.length) {
      result.sceneChange = true;
      this.tracker.reset();
      this.scene.resetBackground(luma);
      return result;
    }
    result.blobs = this.scene.findBlobs(time);
    result.people = this.scene.personBoxes;
    result.notBalls = this.scene.notBalls;
    this.tracker.update(result.blobs, time);
    return result;
  }
}
