// User-facing text that depends on state.

import { fovOf } from './lens.js';

/** Feet a second in miles an hour. */
const FPS_TO_MPH = 3600 / 5280;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "25 Oct 2026" in the computer's local time zone. */
export function formatDate(date) {
  const d = date instanceof Date ? date : new Date(date);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

/**
 * Status line for the setup screen.
 * @param {import('./storage.js').Calibration|null} calibration
 * @param {string|null} currentCameraId camera in use right now, or null if none
 */
export function calibrationStatus(calibration, currentCameraId) {
  if (!calibration) return 'Not calibrated';
  let text = `Calibrated on ${formatDate(calibration.createdAt)}`;
  if (currentCameraId && calibration.cameraId !== currentCameraId) {
    text += ' (calibrated with a different camera)';
  }
  return text;
}

/**
 * The camera's mode, for the setup screen: "320 × 240, 120 frames a second".
 * @param {number|null} fps measured frames a second, or null if not known
 */
export function cameraModeText(width, height, fps) {
  const size = `${width} × ${height}`;
  return fps ? `${size}, ${Math.round(fps)} frames a second` : size;
}

/**
 * A camera mode in Setup's list of modes: "640 × 480, 120 frames a second – narrower view".
 * @param {import('./camera.js').MeasuredMode} measured
 */
export function modeOptionText({ mode, fps, whole }) {
  return `${cameraModeText(mode.width, mode.height, fps)}${whole ? '' : ' – narrower view'}`;
}

/**
 * An exposure time for Setup: "7.8 ms (1/128 s)", or "0.5 s".
 * @param {number} time exposureTime, in units of 100 µs
 */
export function exposureText(time) {
  const seconds = time / 10000;
  if (!(seconds > 0)) return '';
  if (seconds >= 0.5) return `${Math.round(seconds * 10) / 10} s`;
  const ms = seconds * 1000;
  const shown = ms < 1 ? ms.toFixed(2) : ms < 10 ? ms.toFixed(1) : String(Math.round(ms));
  return `${shown} ms (1/${Math.round(1 / seconds)} s)`;
}

/**
 * Whether the calibration was made in a different camera mode than the one
 * running now, for the setup screen: games run in the calibrated mode.
 * @param {import('./storage.js').CameraCalibration|null|undefined} calibration
 * @param {string|null} cameraId the camera running now
 * @param {import('./camera.js').CameraMode|null} mode the mode it is running in, if known
 */
export function calibratedInOtherMode(calibration, cameraId, mode) {
  if (!calibration || !mode || calibration.cameraId !== cameraId) return false;
  const was = calibration.cameraMode;
  return !was || was.width !== mode.width || was.height !== mode.height || was.frameRate !== mode.frameRate;
}

const CAMERA_NAMES = ['Main', 'Second'];

/** A screen position, normalised, as "(0.41, 0.62)". */
function spot(p) {
  return `(${p.x.toFixed(2)}, ${p.y.toFixed(2)})`;
}

/** A distance in screen widths, in feet (or inches) too if the screen's width is known: "0.84 screen widths (6.7 ft)". */
function distance(widths, screenWidthFt, digits = 2) {
  if (!screenWidthFt) return `${widths.toFixed(digits)} screen widths`;
  const ft = widths * screenWidthFt;
  return `${widths.toFixed(digits)} screen widths (${Math.abs(ft) < 1 ? `${Math.round(ft * 12)} in` : `${ft.toFixed(1)} ft`})`;
}

/** A speed in screen widths a second, as miles an hour if the screen's width is known. */
function speed(perSecond, screenWidthFt) {
  return screenWidthFt ? `${(perSecond * screenWidthFt * FPS_TO_MPH).toFixed(1)} mph` : `${perSecond.toFixed(1)} screen widths/s`;
}

/**
 * One camera, for Ball Test's data: what it is, how fast, and where it seems to be.
 * @param {ReturnType<import('./throw-camera.js').ThrowCamera['cameraInfo']>[number]} info
 * @param {number|null} screenWidthFt
 */
export function cameraSummary(info, screenWidthFt) {
  const parts = [`${CAMERA_NAMES[info.camera]} camera: ${info.label || 'camera'}`];
  if (info.width) parts.push(`${info.width} × ${info.height}`);
  parts.push(`${info.fps} fps`, `delay ${Math.round(info.latencyMs)} ms`);
  const { model } = info;
  if (model) {
    parts.push(`${distance(model.distance, screenWidthFt, 1)} from the wall, ${Math.round(model.angleDeg)}° from square on`);
    parts.push(`lens ${Math.round(model.fovDeg)}° across`);
  }
  if (info.blips) parts.push(`${info.blips} single-frame blips`);
  // Detection normally runs in a worker of the camera's own: only saying where it doesn't, or falls behind.
  if (info.inWorker === false) parts.push('detection on the page (no worker)');
  if (info.dropped) parts.push(`${info.dropped} frames dropped (detection busy)`);
  return parts.join(' · ');
}

/**
 * One throw, for Ball Test's data: what each camera saw, and what came of it.
 * @param {import('./throw-tracker.js').ThrowSeen} seen
 * @param {number|null} screenWidthFt
 * @returns {string[]} a line for each camera's paths, then one for the hit, or why it wasn't one
 */
export function throwSummary(seen, screenWidthFt) {
  const lines = [];
  for (const camera of [0, 1]) {
    const tracks = seen.tracks.filter((t) => t.camera === camera);
    if (!tracks.length) continue;
    const frames = tracks.reduce((n, t) => n + t.points.length, 0);
    const ms = Math.round(tracks.reduce((n, t) => n + t.durationMs, 0));
    const top = Math.max(...tracks.map((t) => t.topSpeed));
    const pieces = tracks.length > 1 ? ` in ${tracks.length} pieces` : '';
    lines.push(`${CAMERA_NAMES[camera]}: ${frames} frames${pieces} over ${ms} ms, up to ${top.toFixed(1)} picture widths/s`);
  }
  const hit = seen.reported;
  if (hit) {
    const parts = [`${hit.fromFlight ? 'Heading for' : 'Hit'} ${spot(hit)}`, `${speed(hit.speed, screenWidthFt)} (${speed(hit.towardWall, screenWidthFt)} toward the wall)`];
    if (hit.estimatedMs !== null) parts.push(`last seen ${Math.round(hit.estimatedMs)} ms before`);
    lines.push(parts.join(' · '));
  } else if (seen.dropped) {
    lines.push(`Not a hit: ${seen.dropped}`);
  } else if (new Set(seen.tracks.map((t) => t.camera)).size === 1) {
    lines.push('Seen by one camera only');
  }
  if (seen.reported?.launch) lines.push(launchText(seen.reported.launch, screenWidthFt));
  return lines;
}

/**
 * How a ball left the bat, for Ball Test's data: "Off the bat: 62.0 mph · launch 14° · 3° left ·
 * 1.12 screen widths (11.2 ft) from the wall · toss and hit met within 0.012 screen widths (1 in)".
 * @param {import('./throw-tracker.js').Launch} launch @param {number|null} screenWidthFt
 */
export function launchText(launch, screenWidthFt) {
  const across = Math.round(launch.azimuth);
  return [
    `Off the bat: ${speed(launch.speed, screenWidthFt)}`,
    `launch ${Math.round(launch.elevation)}°`,
    across === 0 ? 'straight at the wall' : `${Math.abs(across)}° ${across > 0 ? 'right' : 'left'}`,
    `${distance(-launch.point.z, screenWidthFt)} from the wall`,
    launch.from === 'contact' ? `toss and hit met within ${distance(launch.gap, screenWidthFt, 3)}` : 'from where it was first seen off the bat',
  ].join(' · ');
}

/**
 * A hit's speed, for its mark: "16 mph", or in screen widths a second without the screen's width,
 * or '' where it isn't known (only one camera followed the ball in).
 * @param {Partial<import('./throw-tracker.js').Hit>} hit
 */
export function hitSpeedText(hit) {
  if (Number.isFinite(hit.speedMph)) return mphText(hit.speedMph);
  if (Number.isFinite(hit.speed)) return `${hit.speed.toFixed(1)} screens/s`;
  return '';
}

/** A speed in miles an hour as the games show it: "87 mph". */
export function mphText(mph) {
  return `${Math.round(mph)} mph`;
}

/**
 * How a swing left the tee, as Batter Up shows it under the call: "74 mph · launch 18° · spray 12° right".
 * The speed only if it was measured.
 * @param {{mph?: number|null, launch: number, spray: number}} swing angles in radians: launch up from level,
 *   spray from straight out to centre field, + towards first base (the right of the screen)
 */
export function swingText({ mph = null, launch, spray }) {
  const degrees = (r) => Math.round((r * 180) / Math.PI);
  const across = degrees(spray);
  const parts = [];
  if (Number.isFinite(mph)) parts.push(mphText(mph));
  parts.push(`launch ${degrees(launch)}°`);
  parts.push(across === 0 ? 'spray 0°' : `spray ${Math.abs(across)}° ${across > 0 ? 'right' : 'left'}`);
  return parts.join(' · ');
}

/**
 * A lens measured with the checkerboard, for Setup: how wide it sees and how well the board's corners fit it.
 * @param {import('./storage.js').MeasuredLens} measured
 */
export function measuredLensText(measured) {
  const kind = measured.lens.model === 'fisheye' ? ' (fisheye)' : '';
  return `${fovOf(measured.lens).toFixed(1)}° across${kind}, corners ${measured.rmsPixels.toFixed(2)} px off on average`;
}
