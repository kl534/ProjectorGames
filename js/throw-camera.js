// The camera side of a throwing game: opens the calibrated camera, feeds its
// frames to the ball detector and reports where balls hit the screen. Also
// draws the camera view (D) used when setting up the rig.
//
// The cameras are the measured IR pair (rig.js): they can't see the projected
// picture, so games change it as they like. Each camera has its own detector,
// and what both follow goes to the ThrowTracker (throw-tracker.js), which turns
// it into hits: one per throw, where a ball's flight through the room reaches
// the screen. Games only use those. Both cameras are needed.
//
// The cameras see the room a little late (the delay measured with the rig), so
// hits say when the picture they landed on was on screen, and a game's moving
// things can be looked up where they were then (track, whereWas).
//
// A few seconds in, once the camera has adjusted to the game's picture, its
// exposure, white balance and focus are held there (where the camera allows),
// so it doesn't change the whole picture as players come and go. If holding
// the exposure makes the picture darker (the camera reported a stale exposure),
// the camera is left to adjust its exposure by itself after all. An exposure
// set by hand in Setup is set as the camera opens, and left alone.
//
// Every frame the camera sends is looked at (readFrames), not just one per
// screen refresh, so a fast camera is used at its full speed. Each camera's
// detection runs in a worker of its own (detector-host.js), so the game's
// drawing and the detection don't hold each other up; the tracker, which the
// game talks to, stays on the page.
//
// While a debug view (debug.html) is open in another window, what each camera
// finds in every frame, its picture now and then, and every hit and throw are
// sent to it through the server's relay (debug-feed.js); otherwise nothing is.
//
// Expects the game's screen element to contain a <video>, and a
// `.debug-panel` holding a <canvas> and a `.debug-stats` line. The second
// camera's video, canvas and line are added next to them.

import {
  CAMERA_MESSAGES, CameraError, heldTooDark, holdAdjustments, openCamera, releaseSomeAdjustments,
  setExposure, stopStream, stopStreamReleasing,
} from './camera.js';
import { captureTimeOf, readFrames } from './frames.js';
import { detectorOptions } from './ball-detector.js';
import { startDetector } from './detector-host.js';
import { rigCameraModel, screenFromCorners } from './rig.js';
import { SpriteHistory } from './sprite-history.js';
import { isUpsideDown, loadSettings } from './storage.js';
import { ThrowTracker } from './throw-tracker.js';
import { debugFeed, pictureMessage } from './debug-feed.js';
import { isNativeId } from './native-camera.js';

const METRES_PER_FOOT = 0.3048;
// Frames are analysed at this width: enough to see a ball, fast enough for every frame.
const PROCESS_WIDTH = 320;
// Used when the calibration is older than the delay measurement.
export const DEFAULT_LATENCY_MS = 150;
// How long tracked positions are remembered.
const HISTORY_MS = 1500;
// How long the camera adjusts its exposure, white balance and focus to the
// game's picture before they are held.
const HOLD_AFTER_MS = 3000;
// How long after holding them the picture is checked: a camera takes a few
// frames to change its exposure.
const HOLD_CHECK_MS = 600;
// A camera's picture, as the detector saw it, is sent to the debug view at most this often (a native camera's
// raw frames the view can also take from the server itself, at full speed).
const DEBUG_PICTURE_MS = 50;
// The most recent points of each path sent to the debug view.
const DEBUG_PATH_POINTS = 60;
// The camera view (D) is drawn at most this often (ms): its picture has to come back from the worker.
const VIEW_MS = 33;

export const GAME_MESSAGES = {
  notFullscreen: 'Press F for full screen – hits only line up in full screen.',
  starting: 'Starting camera…',
  cameraOff: (kind) => `${CAMERA_MESSAGES[kind].split(' – ')[0]} – ball detection is off. Mouse clicks still work.`,
  notCalibrated: 'Screen not calibrated – mouse clicks and taps only. Scores aren’t saved.',
  secondCameraOff: (kind) => `Second camera: ${CAMERA_MESSAGES[kind].split(' – ')[0].toLowerCase()} – ball detection needs both. Mouse clicks still work.`,
};

/**
 * @typedef {{x:number, y:number}} Point normalised screen coordinates
 * @typedef {{x0:number, y0:number, x1:number, y1:number}} Rect normalised screen coordinates
 * @typedef {object} Eye one camera watching the screen
 * @property {number} index 0 for the main camera, 1 for the second
 * @property {import('./storage.js').CameraCalibration} calibration
 * @property {HTMLVideoElement} video
 * @property {HTMLCanvasElement} canvas its camera view
 * @property {HTMLElement} stats its line under the camera view
 * @property {MediaStream|null} stream
 * @property {ReturnType<typeof startDetector>|null} detector its ball detection (in a worker, where it can be),
 *   while it runs
 * @property {Uint16Array|null} personCellOf each analysed pixel's person-zone cell, once the detector has said
 * @property {number} latencyMs how long it takes to see a change on screen
 * @property {import('./stereo.js').CameraModel} model where it is in the room and how it sees
 * @property {{stop: () => void}|null} reader reads every frame the camera sends, where the browser can
 * @property {Promise<import('./camera.js').HeldAdjustment[]>|null} held the camera settings held, once asked
 * @property {Promise<boolean>|null} manualExposure setting the exposure chosen by hand in Setup, if one was
 * @property {string} heldNames
 * @property {number|null} brightness the last frame's average brightness (0–255), null before the first
 * @property {string} exposureNote why the exposure isn't held, for the camera view, or ''
 * @property {{frames: number, since: number, value: number}} fps
 *
 * @typedef {import('./throw-tracker.js').Hit} Hit
 * @typedef {import('./throw-tracker.js').ThrowSeen} ThrowSeen
 */

export class ThrowCamera {
  /**
   * @param {HTMLElement} root the game's screen element
   * @param {object} handlers
   * @param {(hit: Hit) => void} handlers.onHit a ball hit the screen: where (`x`, `y`), on the
   *   picture that was on screen at `time` (performance.now() ms), how fast, and more (see Hit)
   * @param {() => void} handlers.onNote the camera note (see `note`) changed
   * @param {(seen: ThrowSeen) => void} [handlers.onThrow] everything the cameras saw of a throw, once it is over
   * @param {boolean} [handlers.flightHits] also balls flying at the wall that came down or were lost short of the
   *   screen, or passed it: `fromFlight`, and x and y may be off the screen
   * @param {boolean} [handlers.launch] hits say how the ball left the bat (`launch`), where the cameras saw it (it can
   *   be changed between stop() and start())
   * @param {'baseball'|'any'} [handlers.ball] what players throw (BALLS in ball-detector.js): blobs are followed only
   *   if they look like it; 'any' is anything up to an American football or a Nerf Vortex. Only those games may have
   *   the person zone, if it is ticked in Setup.
   */
  constructor(root, {
    onHit, onNote, onThrow = null, flightHits = false, launch = false, ball = 'any',
  }) {
    this.onHit = onHit;
    this.ball = ball;
    this.flightHits = flightHits;
    this.launch = launch;
    this.onNote = onNote;
    this.onThrow = onThrow;
    this.root = root;
    this.video = root.querySelector('video');
    this.debugPanel = root.querySelector('.debug-panel');
    this.debugCanvas = this.debugPanel.querySelector('canvas');
    this.debugStats = this.debugPanel.querySelector('.debug-stats');
    this.second = null; // the second camera's video, canvas and line, made when first needed

    this.session = 0; // increments on start/stop so stale async work can tell it's outdated
    /** @type {Eye[]} the cameras running */
    this.eyes = [];
    this.calibration = null;
    /** A message about the camera for the players, or '' when all is well. */
    this.mainNote = '';
    this.secondNote = '';
    this.debug = false;
    this.screenAspect = 9 / 16;
    /** The projected screen's width in feet, or null while there is no calibration. */
    this.screenWidthFt = null;
    /** Where the picture is on the wall (rig.js's ScreenPlacement). */
    this.wall = null;
    /** @type {ThrowTracker|null} turns what the cameras see into hits, while they run */
    this.tracker = null;
    /** @type {Map<Element, {history: SpriteHistory, active: boolean}>} */
    this.tracked = new Map();

    // What the cameras see, for the debug view (debug.html) in another window, while one is open.
    this.feed = debugFeed();
    this.feed.onViewer.add(() => this.publishCameras());
  }

  /**
   * Something the game moves around: its on-screen box is recorded every frame
   * until it is removed from the page, for `whereWas`.
   * @param {Element} el
   */
  track(el) {
    const history = new SpriteHistory(HISTORY_MS);
    history.add(performance.now(), rectOf(el));
    this.tracked.set(el, { history, active: true });
  }

  /** The element has stopped moving. Where it was is still remembered for a moment, for `whereWas`. */
  untrack(el) {
    const sprite = this.tracked.get(el);
    if (!sprite) return;
    sprite.active = false;
    setTimeout(() => {
      if (this.tracked.get(el) === sprite) this.tracked.delete(el);
    }, HISTORY_MS);
  }

  /** True when playing without a calibration: no camera, only mouse clicks and taps. */
  get mouseOnly() {
    return this.calibration === null;
  }

  /** @param {import('./storage.js').Calibration|null} calibration null: mouse clicks and taps only, the camera stays off */
  async start(calibration) {
    const session = ++this.session;
    // The page's feed is shared by every game's camera: only the one running speaks to the debug view.
    this.feed.active = this;
    this.calibration = calibration;
    this.secondNote = '';
    this.tracker = null;
    this.recordPositions(session);
    if (!calibration) {
      this.setNote(GAME_MESSAGES.notCalibrated);
      return;
    }
    this.screenAspect = calibration.screenAspect;
    this.wall = screenFromCorners(calibration.wall.corners);
    this.screenWidthFt = this.wall.width / METRES_PER_FOOT;
    this.tracker = new ThrowTracker({
      screenAspect: this.screenAspect,
      screenWidthFt: this.screenWidthFt,
      onHit: (hit) => {
        this.publishHit(hit);
        this.onHit(hit);
      },
      onThrow: (seen) => {
        this.publishThrow(seen);
        this.onThrow?.(seen);
      },
      flightHits: this.flightHits,
      launch: this.launch,
    });
    this.setNote(GAME_MESSAGES.starting);
    const main = this.makeEye(0, calibration, this.video, this.debugCanvas, this.debugStats);
    try {
      // Exactly the camera that was measured, in the mode it was measured in.
      const { stream } = await openCamera(calibration.cameraId, { mode: calibration.cameraMode });
      if (session !== this.session) {
        stopStream(stream);
        return;
      }
      await this.startEye(session, main, stream);
      if (session !== this.session) return;
      this.setNote('');
    } catch (err) {
      if (session !== this.session) return;
      if (!(err instanceof CameraError)) console.error(err);
      this.stopCamera();
      this.setNote(GAME_MESSAGES.cameraOff(err instanceof CameraError ? err.kind : 'error'));
      return;
    }
    await this.startSecond(session, calibration.second);
  }

  /** Starts the second camera next to the main one; without it there are no hits. */
  async startSecond(session, calibration) {
    const parts = this.secondParts();
    const eye = this.makeEye(1, calibration, parts.video, parts.canvas, parts.stats);
    try {
      const { stream } = await openCamera(calibration.cameraId, { mode: calibration.cameraMode });
      // Stopped meanwhile, or the main camera went (the second never runs alone).
      if (session !== this.session || !this.main) {
        stopStream(stream);
        return;
      }
      await this.startEye(session, eye, stream);
      if (session !== this.session) return;
      this.debugPanel.classList.add('two-cameras');
    } catch (err) {
      if (session !== this.session) return;
      if (!(err instanceof CameraError)) console.error(err);
      this.stopEye(eye);
      this.setSecondNote(GAME_MESSAGES.secondCameraOff(err instanceof CameraError ? err.kind : 'error'));
    }
  }

  /** The second camera's video, camera view and line, made the first time they are needed. */
  secondParts() {
    if (!this.second) {
      const video = document.createElement('video');
      video.className = 'capture-video';
      video.muted = true;
      video.playsInline = true;
      video.setAttribute('aria-hidden', 'true');
      this.root.append(video);
      const canvas = document.createElement('canvas');
      canvas.className = 'second-camera';
      canvas.setAttribute('aria-label', 'Second camera view');
      const stats = document.createElement('p');
      stats.className = 'debug-stats second-camera';
      this.debugPanel.append(canvas, stats);
      this.second = { video, canvas, stats };
    }
    return this.second;
  }

  /** @returns {Eye} */
  makeEye(index, calibration, video, canvas, stats) {
    return {
      index,
      calibration,
      video,
      canvas,
      stats,
      stream: null,
      detector: null,
      personCellOf: null,
      lastViewAt: -Infinity, // when its camera view was last drawn
      latencyMs: calibration.latencyMs ?? DEFAULT_LATENCY_MS,
      reader: null,
      model: rigCameraModel(calibration.measured, this.wall),
      held: null,
      manualExposure: null,
      heldNames: '',
      brightness: null,
      exposureNote: '',
      fps: { frames: 0, since: 0, value: 0 },
      lastPictureAt: -Infinity, // when its picture was last sent to the debug view
    };
  }

  /** Shows a camera's stream in its video and starts looking for balls in it. */
  async startEye(session, eye, stream) {
    eye.stream = stream;
    this.eyes = [...this.eyes.filter((e) => e.index !== eye.index), eye].sort((a, b) => a.index - b.index);
    stream.getVideoTracks()[0]?.addEventListener('ended', () => {
      if (eye.stream !== stream) return;
      if (eye.index === 0) {
        this.stopCamera();
        this.setNote(GAME_MESSAGES.cameraOff('disconnected'));
      } else {
        this.stopEye(eye);
        this.setSecondNote(GAME_MESSAGES.secondCameraOff('disconnected'));
      }
    });
    // An exposure set by hand in Setup: set now, so the camera never adjusts it by itself.
    const manual = loadSettings().cameraExposure[eye.calibration.cameraId];
    const track = stream.getVideoTracks()[0];
    eye.manualExposure = manual && track ? setExposure(track, manual).catch(() => false) : null;
    eye.video.srcObject = stream;
    eye.video.play().catch(() => {});
    await videoReady(eye.video);
    if (session !== this.session || eye.stream !== stream) return;
    eye.detector = startDetector({
      video: eye.video,
      maxWidth: PROCESS_WIDTH,
      options: detectorOptions(this.ball, loadSettings().personZone),
      onResult: (analysis) => {
        if (session === this.session && eye.stream === stream) this.onAnalysed(session, eye, analysis);
      },
    });
    this.tracker.addCamera(eye.index, {
      latencyMs: eye.latencyMs,
      imageAspect: eye.detector.height / eye.detector.width,
      model: eye.model,
    });
    eye.canvas.width = eye.detector.width;
    eye.canvas.height = eye.detector.height;
    // A camera mounted upside down: its view shown the right way up (it is only turned round on the page).
    eye.upsideDown = isUpsideDown(loadSettings(), stream.getVideoTracks()[0]?.getSettings?.().deviceId ?? eye.calibration.cameraId);
    eye.canvas.classList.toggle('upside-down', eye.upsideDown);
    eye.reader = readFrames(stream.getVideoTracks()[0], (frame, time) => {
      if (session === this.session && eye.detector) this.onFrame(eye, { time, source: frame });
    });
    if (!eye.reader) this.scheduleFrame(session, eye);
    setTimeout(() => this.holdCamera(session, eye, stream), HOLD_AFTER_MS);
    this.publishCameras();
  }

  stop() {
    this.session++;
    // Nothing more for the game: not even a ball in the air.
    this.tracker = null;
    this.stopCamera();
    this.tracked.clear();
    if (this.feed.active === this) this.feed.active = null;
  }

  stopCamera() {
    for (const eye of this.eyes) this.stopEye(eye);
    this.eyes = [];
    this.video.srcObject = null;
    this.debugPanel.classList.remove('two-cameras');
  }

  stopEye(eye) {
    const { stream, held } = eye;
    // Give the camera its automatic settings back before closing it.
    if (held) held.then((h) => stopStreamReleasing(stream, h));
    else stopStream(stream);
    eye.reader?.stop();
    eye.reader = null;
    eye.held = null;
    eye.stream = null;
    eye.video.srcObject = null;
    eye.detector?.stop();
    eye.detector = null;
    this.eyes = this.eyes.filter((e) => e !== eye);
    this.tracker?.removeCamera(eye.index, performance.now());
    if (eye.index === 1) this.debugPanel.classList.remove('two-cameras');
    this.publishCameras();
  }

  /** Holds a camera's exposure, white balance and focus where it has adjusted them to. */
  holdCamera(session, eye, stream) {
    if (session !== this.session || eye.stream !== stream || !eye.detector) return;
    // Held at the values the camera has now, so the picture barely changes; if
    // it does jump, the detector follows exposure changes anyway. So a throw
    // at that moment still counts.
    const track = stream.getVideoTracks()[0];
    const before = eye.brightness;
    // An exposure set by hand is already manual, so holdAdjustments leaves it be.
    eye.held = Promise.resolve(eye.manualExposure).then((byHand) => {
      if (byHand) eye.exposureNote = 'exposure set by hand';
      return holdAdjustments(track);
    }).then(async (held) => {
      if (held.some((h) => h.mode === 'exposureMode')) {
        await new Promise((resolve) => { setTimeout(resolve, HOLD_CHECK_MS); });
        if (eye.stream === stream && heldTooDark(before, eye.brightness)) {
          console.info(`Holding the camera's exposure darkened the picture (brightness ${Math.round(before)} → ${Math.round(eye.brightness)}): leaving it automatic.`);
          held = await releaseSomeAdjustments(track, held, (h) => h.mode === 'exposureMode');
          eye.exposureNote = 'exposure automatic (holding it darkened the picture)';
        }
      }
      if (eye.stream === stream) eye.heldNames = held.map((h) => h.name).join(', ');
      return held;
    });
  }

  /**
   * Up to when (performance.now() ms, as a Hit's `time`) every ball that hit the screen has been reported: the cameras
   * see the room late, and a busy page looks at their frames later still, so a game that waits for a throw until some
   * moment can ask whether the cameras have looked that far yet. Infinity while no cameras are running (mouse only).
   */
  settledTo() {
    return this.tracker && this.eyes.length >= 2 ? this.tracker.settledTo() : Infinity;
  }

  /** A message about the cameras for the players, or '' when all is well. */
  get note() {
    return [this.mainNote, this.secondNote].filter(Boolean).join(' ');
  }

  setNote(text) {
    this.mainNote = text;
    this.onNote();
  }

  setSecondNote(text) {
    this.secondNote = text;
    this.onNote();
  }

  /** The main camera, while it runs. */
  get main() {
    return this.eyes.find((e) => e.index === 0) ?? null;
  }

  toggleDebug() {
    this.debug = !this.debug;
    this.debugPanel.hidden = !this.debug;
  }

  // ---- Moving things ----

  /** Records where every tracked element is, each animation frame. */
  recordPositions(session) {
    const record = () => {
      if (session !== this.session) return;
      const now = performance.now();
      for (const [el, sprite] of this.tracked) {
        if (!sprite.active) continue;
        sprite.history.add(now, el.isConnected ? rectOf(el) : null);
        if (sprite.history.gone) this.tracked.delete(el);
      }
      requestAnimationFrame(record);
    };
    requestAnimationFrame(record);
  }

  /**
   * Where a tracked element was on screen at `time` (e.g. a hit's time), in
   * normalised screen coordinates. Null if it wasn't shown then.
   */
  whereWas(el, time) {
    return this.tracked.get(el)?.history.at(time) ?? null;
  }

  // ---- Camera frames ----

  /** Where every frame can't be read: the video's next frame, as the screen refreshes. */
  scheduleFrame(session, eye) {
    const next = (_now, metadata) => {
      if (session !== this.session || !eye.detector) return;
      const now = performance.now();
      const time = captureTimeOf(metadata, now) ?? now;
      this.onFrame(eye, { time, source: eye.video });
      if (session === this.session && eye.detector) this.scheduleFrame(session, eye);
    };
    if (eye.video.requestVideoFrameCallback) eye.video.requestVideoFrameCallback(next);
    else setTimeout(next, 33);
  }

  /**
   * Hands one camera frame to its detector, asking for the picture back when the camera view or the debug view
   * will show it.
   * @param {{time: number, source: VideoFrame|HTMLVideoElement}} frame its time (page clock, ms) and picture
   */
  onFrame(eye, { time, source }) {
    const now = performance.now();
    const view = this.debug && now - eye.lastViewAt >= VIEW_MS;
    const feed = this.feed.watched && now - eye.lastPictureAt >= DEBUG_PICTURE_MS;
    if (view) eye.lastViewAt = now;
    if (feed) eye.lastPictureAt = now;
    eye.detector.submit(source, time, { picture: view || feed });
  }

  /**
   * What the detector made of one frame: the paths go to the tracker, and the camera views are drawn.
   * @param {import('./frame-analysis.js').Analysis} analysis
   */
  onAnalysed(session, eye, analysis) {
    const now = performance.now();
    const { time } = analysis;
    eye.brightness = analysis.brightness;
    if (analysis.picture?.personCellOf) eye.personCellOf = analysis.picture.personCellOf;
    countFrame(eye.fps, time);
    this.tracker.frame(eye.index, {
      time, now, following: analysis.following, ended: analysis.ended,
    });
    // A hit may have ended the game (and the camera).
    if (session !== this.session || !eye.detector) return;
    if (this.debug && analysis.picture) this.drawDebug(eye, analysis);
    if (this.feed.watched) this.publishFrame(eye, analysis, now);
  }

  // ---- The debug view (debug.html, through debug-feed.js) ----

  /** Which cameras are running, and how each is calibrated: sent when a camera starts or stops, and to a new view. */
  publishCameras() {
    if (!this.feed.watched || this.feed.active !== this) return;
    this.feed.send({
      type: 'cameras',
      launch: this.launch,
      flightHits: this.flightHits,
      screenAspect: this.screenAspect,
      screenWidthFt: this.screenWidthFt,
      cameras: this.eyes.map((eye) => {
        const settings = eye.stream?.getVideoTracks()[0]?.getSettings?.() ?? {};
        const deviceId = settings.deviceId ?? eye.calibration.cameraId;
        return {
          camera: eye.index,
          label: eye.calibration.cameraLabel ?? null,
          deviceId,
          // The server's id for a native camera: the debug view takes its frames from the server itself.
          nativeId: isNativeId(deviceId) ? deviceId.slice('native:'.length) : null,
          width: settings.width ?? eye.video.videoWidth,
          height: settings.height ?? eye.video.videoHeight,
          frameRate: settings.frameRate ?? null,
          processWidth: eye.detector?.width ?? null,
          processHeight: eye.detector?.height ?? null,
          latencyMs: eye.latencyMs,
          screenCornersCamera: eye.calibration.screenCornersCamera ?? null,
          cameraToScreen: eye.calibration.cameraToScreen,
          model: eye.model,
          // Mounted upside down: the debug view shows its picture turned round.
          upsideDown: Boolean(eye.upsideDown),
          // Its detection runs on the page, not in a worker (a worker couldn't be used).
          onPage: eye.detector ? !eye.detector.inWorker : false,
        };
      }),
    });
  }

  /** What a camera made of one frame: everything it found, in normalised camera coordinates. */
  publishFrame(eye, analysis, now) {
    const { time } = analysis;
    this.feed.send({
      type: 'frame',
      camera: eye.index,
      time,
      // How long after the frame was taken its result reached the page, and how long looking at it took (ms).
      lagMs: now - time,
      workMs: analysis.workMs,
      fps: eye.fps.value,
      brightness: eye.brightness,
      changed: analysis.changed,
      sceneChange: analysis.sceneChange,
      held: eye.heldNames,
      exposureNote: eye.exposureNote,
      blobs: analysis.blobs.map(({ x, y, area }) => ({ x, y, area })),
      paths: analysis.following.map((path) => path.slice(-DEBUG_PATH_POINTS).map(({ x, y, t }) => ({ x, y, t }))),
      people: analysis.people,
      notBalls: analysis.notBalls,
    });
    // The picture as the detector saw it (PROCESS_WIDTH wide), now and then (onFrame asks for it).
    if (analysis.picture) this.feed.send(pictureMessage(eye.index, eye.detector.width, eye.detector.height, analysis.picture.luma));
  }

  /** A hit the game was told about. */
  publishHit(hit) {
    if (!this.feed.watched) return;
    const launch = hit.launch ? { ...hit.launch, legs: undefined } : null;
    this.feed.send({ type: 'hit', at: performance.now(), hit: { ...hit, launch } });
  }

  /** Everything the cameras saw of a throw, once it is over. */
  publishThrow(seen) {
    if (!this.feed.watched) return;
    const reported = seen.reported ? { ...seen.reported, launch: seen.reported.launch ? { ...seen.reported.launch, legs: undefined } : null } : null;
    this.feed.send({ type: 'throw', at: performance.now(), throw: { ...seen, reported } });
  }

  /** What each running camera is and where it seems to be, for Ball Test's data. */
  cameraInfo() {
    return this.eyes.map((eye) => {
      const settings = eye.stream?.getVideoTracks()[0]?.getSettings?.() ?? {};
      return {
        camera: eye.index,
        label: eye.calibration.cameraLabel,
        width: settings.width ?? eye.video.videoWidth,
        height: settings.height ?? eye.video.videoHeight,
        fps: eye.fps.value,
        latencyMs: eye.latencyMs,
        blips: this.tracker?.blipsOf(eye.index) ?? 0,
        model: eye.model,
        // Where its ball detection runs (a worker of its own, unless one can't be used), and the frames it dropped
        // because it was still busy with earlier ones.
        inWorker: eye.detector?.inWorker ?? null,
        dropped: eye.detector?.dropped ?? 0,
      };
    });
  }

  // ---- Camera view (D) ----

  drawDebug(eye, analysis) {
    const { width: w, height: h } = eye.detector;
    const { luma, foreground: fg, personZone: people } = analysis.picture;
    const cellOf = eye.personCellOf;
    if (!cellOf) return;
    const ctx = eye.canvas.getContext('2d');
    if (eye.debugImage?.width !== w || eye.debugImage?.height !== h) eye.debugImage = ctx.createImageData(w, h);
    const px = eye.debugImage.data;
    for (let i = 0, j = 0; i < luma.length; i++, j += 4) {
      if (fg[i]) {
        px[j] = 255; px[j + 1] = 60; px[j + 2] = 60;
      } else if (people[cellOf[i]]) {
        // Around a person: nothing is followed here, tinted magenta.
        px[j] = luma[i] * 0.5 + 110; px[j + 1] = luma[i] * 0.3; px[j + 2] = luma[i] * 0.5 + 110;
      } else {
        px[j] = px[j + 1] = px[j + 2] = luma[i];
      }
      px[j + 3] = 255;
    }
    ctx.putImageData(eye.debugImage, 0, 0);

    const line = (points, colour, close) => {
      if (points.length < 2) return;
      ctx.beginPath();
      points.forEach((p, i) => (i ? ctx.lineTo(p.x * w, p.y * h) : ctx.moveTo(p.x * w, p.y * h)));
      if (close) ctx.closePath();
      ctx.strokeStyle = colour;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    };
    line(eye.calibration.screenCornersCamera, '#3ddc84', true);
    for (const path of analysis.following) line(path, '#ffe066', false);
    ctx.strokeStyle = '#6cc4ff';
    for (const b of analysis.blobs) {
      ctx.beginPath();
      ctx.arc(b.x * w, b.y * h, 4, 0, Math.PI * 2);
      ctx.stroke();
    }
    // What didn't look like what is thrown, crossed out in magenta.
    ctx.strokeStyle = '#ff5cf0';
    for (const b of analysis.notBalls) {
      ctx.beginPath();
      ctx.moveTo(b.x * w - 3, b.y * h - 3);
      ctx.lineTo(b.x * w + 3, b.y * h + 3);
      ctx.moveTo(b.x * w + 3, b.y * h - 3);
      ctx.lineTo(b.x * w - 3, b.y * h + 3);
      ctx.stroke();
    }
    const state = analysis.sceneChange ? 'Whole picture changed – relearning'
      : analysis.following.length ? 'Following something' : 'Waiting for a throw';
    const held = (eye.heldNames ? ` · holding ${eye.heldNames}` : '') + (eye.exposureNote ? ` · ${eye.exposureNote}` : '');
    const which = this.eyes.length > 1 || eye.index > 0 ? `${eye.index ? 'Second' : 'Main'} camera: ` : '';
    const dropped = eye.detector.dropped ? ` · ${eye.detector.dropped} frames dropped` : '';
    eye.stats.textContent = `${which}${state} · moving pixels: ${analysis.changed} · ${eye.fps.value} fps${dropped}${held}`;
  }
}

/** Counts a camera's frames, to show its frame rate. */
function countFrame(fps, now) {
  fps.frames++;
  if (now - fps.since >= 1000) {
    fps.value = Math.round((fps.frames * 1000) / (now - fps.since));
    fps.frames = 0;
    fps.since = now;
  }
}

/** Shows the camera note, plus a reminder when not in full screen, in a game's status box. */
export function renderGameStatus(statusEl, note) {
  const lines = [note];
  if (!document.fullscreenElement) lines.push(GAME_MESSAGES.notFullscreen);
  statusEl.replaceChildren(...lines.filter(Boolean).map((text) => {
    const p = document.createElement('p');
    p.textContent = text;
    return p;
  }));
}

/** An element's area in normalised screen coordinates, with some padding. */
export function rectOf(el, pad = 0) {
  const r = el.getBoundingClientRect();
  const w = window.innerWidth;
  const h = window.innerHeight;
  return { x0: r.left / w - pad, y0: r.top / h - pad, x1: r.right / w + pad, y1: r.bottom / h + pad };
}

function videoReady(video) {
  if (video.videoWidth) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Camera video did not start')), 5000);
    video.addEventListener('loadedmetadata', () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
  });
}
