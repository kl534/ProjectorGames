// Ball Test: throw a ball at the screen and a mark appears where it hit.
// Marks stay until cleared. Mouse clicks make marks too (handy for testing).
//
// With the camera view on (D), it also shows everything the cameras pick up:
// each camera's mode, frame rate, delay and where it is, and for each throw what
// each camera followed and what came of it.
//
// Batting mode (B) also measures how a ball left the bat, as Batter Up does
// ("Off the bat", in the data).

import {
  cameraSummary, hitSpeedText, throwSummary,
} from './format.js';
import { playThud } from './sound.js';
import { ThrowCamera, renderGameStatus } from './throw-camera.js';

const MARK_COLOURS = ['#ffb020', '#3ddc84', '#6cc4ff', '#ff6b8b', '#c792ea', '#ffe066'];
// Throws listed in the data, newest first.
const THROWS_SHOWN = 4;
// The cameras' lines are refreshed this often (ms) while the data shows.
const INFO_EVERY_MS = 500;

export class BallTest {
  /** @param {HTMLElement} root the game's screen element */
  constructor(root) {
    this.root = root;
    /** @type {import('./storage.js').Calibration|null} */
    this.calibration = null;
    this.layer = root.querySelector('.hit-layer');
    this.statusEl = root.querySelector('.game-status');
    this.dataEl = root.querySelector('.bt-data');
    this.camerasEl = root.querySelector('.bt-cameras');
    this.throwsEl = root.querySelector('.bt-throws');
    this.marks = 0;
    this.infoTimer = null;
    this.camera = new ThrowCamera(root, {
      onHit: (hit) => this.addHit(hit, 'ball'),
      onNote: () => this.updateStatus(),
      onThrow: (seen) => this.addThrow(seen),
    });

    this.layer.addEventListener('click', (e) => {
      this.addHit({ x: e.clientX / window.innerWidth, y: e.clientY / window.innerHeight }, 'mouse');
    });
    document.addEventListener('fullscreenchange', () => this.updateStatus());
  }

  /** @param {import('./storage.js').Calibration|null} calibration */
  start(calibration) {
    this.calibration = calibration;
    this.layer.replaceChildren();
    this.throwsEl.replaceChildren();
    this.marks = 0;
    this.showData(this.camera.debug);
    return this.camera.start(calibration);
  }

  stop() {
    this.camera.stop();
    this.showData(false);
  }

  /** Removes all marks. */
  clear() {
    this.layer.replaceChildren();
    this.marks = 0;
  }

  /** Batting mode on or off: hits say how the ball left the bat, as in Batter Up. */
  toggleBatting() {
    this.camera.stop();
    this.camera.launch = !this.camera.launch;
    this.root.dataset.batting = this.camera.launch ? 'on' : '';
    this.updateStatus();
    return this.camera.start(this.calibration);
  }

  toggleDebug() {
    this.showData(!this.camera.debug);
    this.camera.toggleDebug();
  }

  /** Shows or hides what the cameras pick up, with the camera view. */
  showData(show) {
    this.dataEl.hidden = !show;
    clearInterval(this.infoTimer);
    this.infoTimer = null;
    if (!show) return;
    this.updateCameras();
    this.infoTimer = setInterval(() => this.updateCameras(), INFO_EVERY_MS);
  }

  updateCameras() {
    const info = this.camera.cameraInfo();
    this.camerasEl.replaceChildren(...info.map((c) => item('li', cameraSummary(c, this.camera.screenWidthFt))));
  }

  /**
   * Shows a hit mark with the ball's speed under it.
   * @param {{x:number, y:number}|import('./throw-tracker.js').Hit} point normalised screen coordinates
   * @param {'ball'|'mouse'} source
   */
  addHit(point, source) {
    const mark = document.createElement('div');
    mark.className = 'hit-mark';
    mark.dataset.source = source;
    mark.style.left = `${point.x * 100}%`;
    mark.style.top = `${point.y * 100}%`;
    mark.style.setProperty('--mark', MARK_COLOURS[this.marks % MARK_COLOURS.length]);
    const speed = hitSpeedText(point);
    if (speed) {
      const label = document.createElement('span');
      label.className = 'hit-speed';
      label.textContent = speed;
      mark.append(label);
    }
    this.layer.append(mark);
    this.marks++;
    playThud();
  }

  /** @param {import('./throw-tracker.js').ThrowSeen} seen */
  addThrow(seen) {
    const entry = document.createElement('li');
    entry.dataset.throw = String(seen.id);
    entry.append(...throwSummary(seen, this.camera.screenWidthFt).map((line) => item('p', line)));
    this.throwsEl.prepend(entry);
    while (this.throwsEl.children.length > THROWS_SHOWN) this.throwsEl.lastElementChild.remove();
  }

  updateStatus() {
    const batting = this.camera.launch ? 'Batting mode: following the ball from the bat.' : '';
    renderGameStatus(this.statusEl, [this.camera.note, batting].filter(Boolean).join(' '));
  }
}

function item(tag, text) {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}
