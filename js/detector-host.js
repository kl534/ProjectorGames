// The page's side of a game camera's ball detection: each frame goes to the camera's own worker
// (detect-worker.js), so a busy game's drawing and the detection don't hold each other up, and three cameras at
// 210 frames a second fit. What each frame showed (frame-analysis.js's Analysis) comes back, in order, to
// `onResult`. Where a worker can't be used (no OffscreenCanvas or VideoFrame), the same analysis runs on the page.
//
// A worker that falls behind doesn't queue frames up: while MAX_IN_FLIGHT are being looked at, a new one is
// dropped (and given back to the camera at once), as a busy page drops frames.

import { createGrabber } from './frames.js';
import { FrameAnalysis } from './frame-analysis.js';

// Frames given to a worker and not yet answered, at most.
const MAX_IN_FLIGHT = 3;

/** Whether detection can run in a worker here. */
export function canDetectInWorker() {
  return typeof Worker === 'function' && typeof OffscreenCanvas === 'function' && typeof VideoFrame === 'function';
}

/**
 * The size frames are analysed at: no wider than `maxWidth`, the camera's shape (as createGrabber has it).
 * @param {number} videoWidth @param {number} videoHeight @param {number} maxWidth
 */
export function analysedSize(videoWidth, videoHeight, maxWidth) {
  const width = Math.min(maxWidth, videoWidth);
  return { width, height: Math.max(1, Math.round((width * videoHeight) / videoWidth)) };
}

/**
 * Starts detection for one camera.
 * @param {object} args
 * @param {HTMLVideoElement} args.video the camera's video (its size; and its picture, on the page)
 * @param {number} args.maxWidth frames are analysed at most this wide
 * @param {object} args.options the detector's settings
 * @param {(analysis: import('./frame-analysis.js').Analysis) => void} args.onResult
 * @param {boolean} [args.worker] use a worker where one can be used (default)
 * @returns {{width: number, height: number, inWorker: boolean, dropped: number,
 *   submit: (source: VideoFrame|HTMLVideoElement, time: number, opts?: {picture?: boolean}) => void, stop: () => void}}
 *   submit: a frame to look at (a VideoFrame is the host's from then: closed, or passed on); its time (ms)
 */
export function startDetector({ video, maxWidth, options, onResult, worker = true }) {
  const { width, height } = analysedSize(video.videoWidth, video.videoHeight, maxWidth);
  return worker && canDetectInWorker()
    ? workerDetector({ width, height, options, onResult })
    : pageDetector({ video, maxWidth, options, onResult });
}

function workerDetector({ width, height, options, onResult }) {
  const w = new Worker(new URL('./detect-worker.js', import.meta.url), { type: 'module' });
  let inFlight = 0;
  let stopped = false;
  const host = {
    width,
    height,
    inWorker: true,
    dropped: 0,
    submit(source, time, { picture = false } = {}) {
      // A <video> (where frames can't be read one by one) is turned into a frame of its own.
      const frame = source instanceof VideoFrame ? source : new VideoFrame(source, { timestamp: Math.round(time * 1000) });
      if (stopped || inFlight >= MAX_IN_FLIGHT) {
        frame.close();
        if (!stopped) host.dropped++;
        return;
      }
      inFlight++;
      w.postMessage({ type: 'frame', frame, time, picture }, [frame]);
    },
    stop() {
      stopped = true;
      w.terminate();
    },
  };
  w.onmessage = ({ data }) => {
    if (data.type !== 'result') return;
    inFlight = Math.max(0, inFlight - 1);
    if (!stopped) onResult(data.analysis);
  };
  w.onerror = (event) => console.error('Ball detection worker:', event.message ?? event);
  w.postMessage({ type: 'start', width, height, options });
  return host;
}

function pageDetector({ video, maxWidth, options, onResult }) {
  const grabber = createGrabber(video, maxWidth);
  const analysis = new FrameAnalysis({ width: grabber.width, height: grabber.height, options });
  let stopped = false;
  return {
    width: grabber.width,
    height: grabber.height,
    inWorker: false,
    dropped: 0,
    submit(source, time, { picture = false } = {}) {
      let luma = null;
      const startedAt = performance.now();
      try {
        if (!stopped) luma = grabber.grab(source);
      } finally {
        if (typeof VideoFrame === 'function' && source instanceof VideoFrame) source.close();
      }
      if (luma) onResult(analysis.analyse(luma, time, { picture, startedAt }));
    },
    stop() {
      stopped = true;
    },
  };
}
