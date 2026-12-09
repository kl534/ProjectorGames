// What a game's camera makes of each frame: its brightness, the ball detector's blobs and paths, and what the
// tracker and the camera views need of them, as one plain message. No browser code (unit tested), so it runs the
// same in a camera's worker (detect-worker.js) or, where workers can't be used, on the page (detector-host.js).

import { BallDetector } from './ball-detector.js';
import { meanLuma } from './frames.js';

/**
 * @typedef {{x:number, y:number, t:number}[]} PathPoints
 * @typedef {object} Analysis what one frame showed
 * @property {number} time the frame's time (page clock, ms)
 * @property {number} brightness its average brightness (0–255)
 * @property {{x:number, y:number, area:number}[]} blobs
 * @property {number} changed moving pixels
 * @property {boolean} sceneChange the whole picture changed (relearning)
 * @property {{x0:number, y0:number, x1:number, y1:number}[]} people the person zone as boxes
 * @property {{x:number, y:number, area:number, why:string}[]} notBalls
 * @property {PathPoints[]} following every path followed now
 * @property {PathPoints[]} ended the paths followed to their end with this frame
 * @property {number} workMs how long looking at it took (ms), with turning it into greyscale where that was timed
 * @property {Picture|null} picture the frame as the detector saw it, when asked for
 *
 * @typedef {object} Picture for drawing the camera view and the debug view
 * @property {Uint8ClampedArray} luma greyscale, row by row
 * @property {Uint8Array} foreground 1 where something moved
 * @property {Uint8Array} personZone the person zone's cells (1 = in it)
 * @property {Uint16Array|null} personCellOf each pixel's cell; sent with the first picture only (it never changes)
 */

export class FrameAnalysis {
  /**
   * @param {object} args
   * @param {number} args.width @param {number} args.height the analysed frame's size (pixels)
   * @param {object} [args.options] the detector's settings (detectorOptions in ball-detector.js)
   */
  constructor({ width, height, options = {} }) {
    this.width = width;
    this.height = height;
    this.detector = new BallDetector({ width, height, options });
    this.sentCells = false;
  }

  /**
   * @param {Float32Array} luma the frame, greyscale, width × height
   * @param {number} time its time (ms)
   * @param {{picture?: boolean, startedAt?: number, now?: () => number}} [opts] picture: include it;
   *   startedAt: when work on the frame began (for workMs), on the clock `now` gives
   * @returns {Analysis}
   */
  analyse(luma, time, { picture = false, startedAt = null, now = () => performance.now() } = {}) {
    const began = startedAt ?? now();
    const brightness = meanLuma(luma);
    const det = this.detector;
    const result = det.process(luma, time);
    const out = {
      time,
      brightness,
      blobs: result.blobs,
      changed: result.changed,
      sceneChange: result.sceneChange,
      people: result.people,
      notBalls: result.notBalls,
      following: det.following,
      ended: det.takeEnded(),
      workMs: 0,
      picture: null,
    };
    if (picture) {
      out.picture = {
        luma: Uint8ClampedArray.from(luma),
        foreground: Uint8Array.from(det.foregroundMask),
        personZone: Uint8Array.from(det.personZone),
        personCellOf: this.sentCells ? null : Uint16Array.from(det.personCellOf),
      };
      this.sentCells = true;
    }
    out.workMs = now() - began;
    return out;
  }
}
