// Settings remembered by this browser on this computer (localStorage).

export const STORAGE_KEY = 'projectorGames.settings';
const VERSION = 1;

/**
 * @typedef {{x:number, y:number}} Point
 * @typedef {object} CameraCalibration one measured camera of the rig
 * @property {string|null} cameraId deviceId of the camera used
 * @property {string} cameraLabel human-readable camera name
 * @property {number} videoWidth camera resolution at calibration time
 * @property {number} videoHeight
 * @property {Point[]} screenCornersCamera projected-screen corners, normalised camera coords (TL, TR, BR, BL)
 * @property {number[]} cameraToScreen the nearest homography from its picture to the screen (only for drawing)
 * @property {number} [latencyMs] how long the camera takes to see a change on screen (missing: not timed)
 * @property {import('./camera.js').CameraMode} [cameraMode] the camera mode used, which the games use too
 * @property {{lens: import('./lens.js').Lens, pose: import('./lens.js').Pose}} measured its lens, and its pose in the
 *   wall frame (metres); screenCornersCamera and cameraToScreen are worked out from it
 *
 * @typedef {CameraCalibration & {createdAt: string, screenAspect: number, second: CameraCalibration,
 *   wall: {corners: import('./lens.js').Vec[], noProjector?: boolean}}} Calibration
 *   a measured rig (rig.js's rigCalibration): the left camera's calibration, plus: createdAt, an ISO timestamp;
 *   screenAspect, the projected screen's height / width; second, the right camera's; wall, the picture's corners on
 *   the wall (metres, clockwise from the top-left), and noProjector if there is none (the picture
 *   set from the markers, the games shown on a display)
 *
 * @typedef {object} Settings
 * @property {string|null} cameraId
 * @property {string} cameraLabel
 * @property {string|null} secondCameraId the second camera chosen in Setup, or null for none
 * @property {string} secondCameraLabel
 * @property {Object<string, import('./camera.js').CameraMode>} cameraModes the mode chosen in Setup for each
 *   camera (by deviceId); a camera not in it runs in its fastest mode
 * @property {Object<string, number>} cameraExposure the exposure set by hand in Setup for each camera (by
 *   deviceId; its exposureTime, see setExposure in camera.js); a camera not in it adjusts its exposure by
 *   itself, and the games hold it where it is
 * @property {Object<string, MeasuredLens>} cameraLenses each camera's lens as measured in Setup with the
 *   checkerboard (by deviceId); good for any of its modes with the same aspect
 * @property {Object<string, true>} cameraUpsideDown the cameras mounted upside down (by deviceId, as ticked in
 *   Setup): their picture is shown turned round, the right way up, wherever it is shown (only shown: what the
 *   detector and calibration work on is the camera's own picture)
 * @property {boolean} personZone whether games other than the baseball ones keep the person zone (nothing followed
 *   near people), as ticked in Setup; off, every blob is judged by itself (judgeBall in foreground.js)
 * @property {{id: string, x: number, y: number}[]} irMarkers the IR rig's wall markers as measured (metres:
 *   across from the top-left marker, and down), entered in Measure the IR rig
 * @property {Calibration|null} calibration
 *
 * @typedef {object} MeasuredLens
 * @property {import('./lens.js').Lens} lens
 * @property {number} rmsPixels how far the board's corners landed from where the lens put them
 * @property {number} views how many views of the board it was measured from
 * @property {number} width @property {number} height the pictures' size, pixels
 * @property {string} measuredAt an ISO timestamp
 */

/** @returns {Settings} */
export function defaultSettings() {
  return {
    cameraId: null,
    cameraLabel: '',
    secondCameraId: null,
    secondCameraLabel: '',
    cameraModes: {},
    cameraExposure: {},
    cameraLenses: {},
    cameraUpsideDown: {},
    personZone: false,
    irMarkers: [],
    calibration: null,
  };
}

/** Reads settings, falling back to defaults for anything missing or corrupt. */
export function loadSettings(storage = globalThis.localStorage) {
  const settings = defaultSettings();
  let parsed;
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    if (!raw) return settings;
    parsed = JSON.parse(raw);
  } catch {
    return settings;
  }
  if (!parsed || typeof parsed !== 'object') return settings;
  if (typeof parsed.cameraId === 'string' && parsed.cameraId) settings.cameraId = parsed.cameraId;
  if (typeof parsed.cameraLabel === 'string') settings.cameraLabel = parsed.cameraLabel;
  if (typeof parsed.secondCameraId === 'string' && parsed.secondCameraId) settings.secondCameraId = parsed.secondCameraId;
  if (typeof parsed.secondCameraLabel === 'string') settings.secondCameraLabel = parsed.secondCameraLabel;
  if (parsed.cameraModes && typeof parsed.cameraModes === 'object') {
    for (const [id, mode] of Object.entries(parsed.cameraModes)) if (isValidMode(mode)) settings.cameraModes[id] = mode;
  }
  if (parsed.cameraExposure && typeof parsed.cameraExposure === 'object') {
    for (const [id, time] of Object.entries(parsed.cameraExposure)) {
      if (Number.isFinite(time) && time > 0) settings.cameraExposure[id] = time;
    }
  }
  if (parsed.cameraLenses && typeof parsed.cameraLenses === 'object') {
    for (const [id, measured] of Object.entries(parsed.cameraLenses)) {
      if (isValidMeasuredLens(measured)) settings.cameraLenses[id] = measured;
    }
  }
  if (parsed.cameraUpsideDown && typeof parsed.cameraUpsideDown === 'object') {
    for (const [id, flipped] of Object.entries(parsed.cameraUpsideDown)) if (flipped === true) settings.cameraUpsideDown[id] = true;
  }
  if (parsed.personZone === true) settings.personZone = true;
  if (Array.isArray(parsed.irMarkers)) {
    settings.irMarkers = parsed.irMarkers.filter((m) => m && typeof m.id === 'string' && Number.isFinite(m.x) && Number.isFinite(m.y));
  }
  const c = parsed.calibration;
  if (isValidCalibration(c)) settings.calibration = c;
  return settings;
}

/** Writes settings. Returns false if the browser refused (e.g. storage blocked). */
export function saveSettings(settings, storage = globalThis.localStorage) {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify({
      version: VERSION,
      cameraId: settings.cameraId,
      cameraLabel: settings.cameraLabel,
      secondCameraId: settings.secondCameraId ?? null,
      secondCameraLabel: settings.secondCameraLabel ?? '',
      cameraModes: settings.cameraModes ?? {},
      cameraExposure: settings.cameraExposure ?? {},
      cameraLenses: settings.cameraLenses ?? {},
      cameraUpsideDown: settings.cameraUpsideDown ?? {},
      personZone: settings.personZone === true,
      irMarkers: settings.irMarkers ?? [],
      calibration: settings.calibration,
    }));
    return true;
  } catch {
    return false;
  }
}

/** Whether a camera (by deviceId) is mounted upside down, so its picture is shown turned round. */
export function isUpsideDown(settings, deviceId) {
  return Boolean(deviceId && settings?.cameraUpsideDown?.[deviceId]);
}

/** Whether a calibration is a whole measured rig's (one made by webcams, before the IR cameras, isn't). */
export function isValidCalibration(c) {
  if (!c || typeof c !== 'object') return false;
  if (typeof c.createdAt !== 'string' || Number.isNaN(Date.parse(c.createdAt))) return false;
  if (!(Number.isFinite(c.screenAspect) && c.screenAspect > 0)) return false;
  if (!(Array.isArray(c.wall?.corners) && c.wall.corners.length === 4 && c.wall.corners.every(isVec))) return false;
  return isValidCameraCalibration(c) && isValidCameraCalibration(c.second);
}

/** Whether one camera's part of a calibration is complete and sensible. */
export function isValidCameraCalibration(c) {
  if (!c || typeof c !== 'object') return false;
  if (c.cameraId !== null && typeof c.cameraId !== 'string') return false;
  const isPoints = (pts) => Array.isArray(pts) && pts.length === 4
    && pts.every((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y));
  if (!isPoints(c.screenCornersCamera)) return false;
  if (!Array.isArray(c.cameraToScreen) || c.cameraToScreen.length !== 9
    || !c.cameraToScreen.every(Number.isFinite)) return false;
  if (c.latencyMs !== undefined && !(Number.isFinite(c.latencyMs) && c.latencyMs >= 0)) return false;
  if (c.cameraMode !== undefined && !isValidMode(c.cameraMode)) return false;
  const pose = c.measured?.pose;
  return Boolean(pose) && isValidLens(c.measured.lens) && Array.isArray(pose.rotation) && pose.rotation.length === 9
    && pose.rotation.every(Number.isFinite) && isVec(pose.translation);
}

/** Whether a measured lens (MeasuredLens) is complete and sensible. */
export function isValidMeasuredLens(m) {
  if (!m || typeof m !== 'object' || !isValidLens(m.lens)) return false;
  if (!['rmsPixels', 'views', 'width', 'height'].every((k) => Number.isFinite(m[k]) && m[k] >= 0)) return false;
  return typeof m.measuredAt === 'string' && !Number.isNaN(Date.parse(m.measuredAt));
}

/** Whether a lens (lens.js's Lens) is complete and sensible. */
function isValidLens(l) {
  if (!l || typeof l !== 'object' || (l.model !== 'brown' && l.model !== 'fisheye')) return false;
  if (!['fx', 'fy', 'imageAspect'].every((k) => Number.isFinite(l[k]) && l[k] > 0)) return false;
  if (!Number.isFinite(l.cx) || !Number.isFinite(l.cy)) return false;
  if (!Array.isArray(l.k) || l.k.length !== (l.model === 'fisheye' ? 4 : 3) || !l.k.every(Number.isFinite)) return false;
  return Array.isArray(l.p) && l.p.length === 2 && l.p.every(Number.isFinite);
}

const isVec = (v) => Boolean(v && typeof v === 'object' && ['x', 'y', 'z'].every((k) => Number.isFinite(v[k])));

/**
 * A camera's measured lens, if it was measured in pictures of the same shape as `width` × `height` (the lens
 * is kept in picture widths, so any size of that shape will do); else null.
 * @param {Settings} settings @param {string|null} deviceId @param {number} width @param {number} height
 * @returns {import('./lens.js').Lens|null}
 */
export function lensFor(settings, deviceId, width, height) {
  const m = deviceId ? settings.cameraLenses?.[deviceId] : null;
  if (!m || !(width > 0 && height > 0)) return null;
  return Math.abs(m.lens.imageAspect - height / width) < 0.01 ? m.lens : null;
}

/** Whether a camera mode has a sensible size and frame rate. */
function isValidMode(mode) {
  return Boolean(mode && typeof mode === 'object' && ['width', 'height', 'frameRate']
    .every((k) => Number.isFinite(mode[k]) && mode[k] > 0));
}

// ---- Best scores ------------------------------------------------------------

export const SCORES_KEY = 'projectorGames.bestScores';

function readScores(storage) {
  try {
    const parsed = JSON.parse(storage?.getItem(SCORES_KEY) || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** The best score for a game in this browser, or 0. */
export function loadBestScore(gameId, storage = globalThis.localStorage) {
  const score = readScores(storage)[gameId];
  return Number.isFinite(score) && score > 0 ? score : 0;
}

/**
 * The best score for a game where fewer is better (Fielder's Choice counts runs
 * allowed, and 0 is the best of all), or null if none has been saved yet.
 */
export function loadLowestScore(gameId, storage = globalThis.localStorage) {
  const score = readScores(storage)[gameId];
  return Number.isFinite(score) && score >= 0 ? score : null;
}

/** Stores a game's best score. Returns false if the browser refused. */
export function saveBestScore(gameId, score, storage = globalThis.localStorage) {
  try {
    storage.setItem(SCORES_KEY, JSON.stringify({ ...readScores(storage), [gameId]: score }));
    return true;
  } catch {
    return false;
  }
}

// ---- Kick speeds ------------------------------------------------------------

export const KICK_SPEEDS_KEY = 'projectorGames.kickSpeeds';
// More than this many are never kept, whatever the file says.
const MAX_KICK_SPEEDS = 100;

/**
 * The speeds of the latest kicks Golden Boot measured (screen widths a second, oldest first), or none.
 * Anything that isn't a positive number is dropped.
 * @returns {number[]}
 */
export function loadKickSpeeds(storage = globalThis.localStorage) {
  try {
    const parsed = JSON.parse(storage?.getItem(KICK_SPEEDS_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v) => Number.isFinite(v) && v > 0).slice(-MAX_KICK_SPEEDS);
  } catch {
    return [];
  }
}

/** Stores the latest kick speeds. Returns false if the browser refused. */
export function saveKickSpeeds(speeds, storage = globalThis.localStorage) {
  try {
    storage.setItem(KICK_SPEEDS_KEY, JSON.stringify(speeds));
    return true;
  } catch {
    return false;
  }
}
