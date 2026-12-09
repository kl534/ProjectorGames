// A game camera's ball detection, off the page's thread: one worker per camera (detector-host.js starts it).
// Each camera frame comes as a VideoFrame (transferred, not copied), is turned into greyscale at the analysed
// size on an OffscreenCanvas, as createGrabber does on the page, and looked at (frame-analysis.js); what it
// showed goes back to the page, which hands the paths to the tracker.
//
// Messages in: {type: 'start', width, height, options}, then {type: 'frame', frame, time, picture} for each frame.
// Messages out: {type: 'result', analysis} for each frame, in order.

import { rgbaToLuma } from './detect.js';
import { FrameAnalysis } from './frame-analysis.js';

/** @type {FrameAnalysis|null} */
let analysis = null;
let ctx = null;
let luma = null;

self.onmessage = ({ data }) => {
  if (data.type === 'start') {
    const { width, height, options } = data;
    analysis = new FrameAnalysis({ width, height, options });
    ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
    luma = new Float32Array(width * height);
    return;
  }
  if (data.type !== 'frame') return;
  const { frame, time, picture } = data;
  const startedAt = performance.now();
  try {
    if (!analysis) return;
    const { width, height } = analysis;
    ctx.drawImage(frame, 0, 0, width, height);
    rgbaToLuma(ctx.getImageData(0, 0, width, height).data, luma);
  } finally {
    // The camera has only so many frames to fill: each is given back at once.
    frame.close();
  }
  const out = analysis.analyse(luma, time, { picture, startedAt });
  const transfer = out.picture
    ? [out.picture.luma.buffer, out.picture.foreground.buffer, out.picture.personZone.buffer, out.picture.personCellOf?.buffer].filter(Boolean)
    : [];
  self.postMessage({ type: 'result', analysis: out }, transfer);
};
