// Distance Climber: hit the first ball 30 feet or more, then every ball at least as far as the one before. How far a
// ball goes is worked out from how it left the bat (exit speed and launch angle, measured by the cameras), flown
// through an open park to where it first comes down (distance-climber-logic.js). A ball that comes down short, or
// foul, ends the run. The score is how many balls climbed, and the best ever is saved in this browser.
//
// The screen: the ballpark in 3D on the left, from Batting Practice's fixed view behind home plate, with an amber
// line on the ground at the distance to beat. After a swing a short replay sends the ball along its flight. On the
// right, a column (part of the picture: a ball that hits it counts): the score and the distance to beat, the last
// ball and its numbers, the best score, and the climb so far. Swings that were not measured (a ball only seen
// arriving, a click) are marked est. A click on the field sends a ball to come down where it was clicked.
//
// Nothing moves while players aim; hits are ignored until the replay is over and the picture has been still a moment
// (readyAt). Once a run is over, a ball at AGAIN (or Enter, or R) starts another.

import {
  DISTANCE_CLIMBER_RULES as RULES, GAME_ID, aimAt, aimedFromHit, levelOf, longestOf, newRun, swingAt, verdictLine,
  verdictWord,
} from './distance-climber-logic.js';
import { fieldView, replayOf, targetArc } from './distance-climber-scene.js';
import { replayShapes } from './batting-practice-scene.js';
import { TIMING } from './batting-practice-logic.js';
import { groundAt } from './mind-the-kittens-scene.js';
import { makeCamera } from './fielders-choice-logic.js';
import { drawScene, fitCanvas } from './fielders-choice-art.js';
import { diamondOf } from './gap-shot-logic.js';
import { fenceShapes } from './gap-shot-scene.js';
import { sprayAngleText } from './around-the-world-logic.js';
import { mphText } from './format.js';
import { loadBestScore, saveBestScore } from './storage.js';
import { playBatCrack, playCheer, playDing, playFanfare, playGroan, playThud } from './sound.js';
import { ThrowCamera, renderGameStatus } from './throw-camera.js';

export { GAME_ID };

const DEG = Math.PI / 180;
const BURST_MS = 350;
const SPLAT_MS = 1200;
const FLOAT_MS = 900;
// After a run ends, the result shows this long before AGAIN is put up.
const OVER_MS = 900;
const PICK_RADIUS = 0.1; // fraction of the shorter screen side
const PICK_GRACE = 1.2; // a ball this many radii from a pick target's centre picks it
const AGAIN_SPOT = { x: 0.325, y: 0.68 };
const LADDER_SHOWN = 8;

export const DISTANCE_CLIMBER_TEXT = {
  title: 'Distance Climber',
  rule: (feet) => `Hit it ${feet} feet or more, then farther every time.`,
  foulRule: 'A foul ball or a short one ends the climb.',
  over: 'Climb over!',
  result: (score) => `${score} ball${score === 1 ? '' : 's'} climbed`,
  best: (best) => `Best ever: ${best}`,
  newBest: 'New best score!',
  again: 'AGAIN',
  ready: 'Ready',
  beat: (feet) => `${feet} ft`,
};

export class DistanceClimber {
  /** @param {HTMLElement} root the game's screen element */
  constructor(root) {
    this.root = root;
    this.field = root.querySelector('.dc-field');
    this.scene = root.querySelector('.dc-scene');
    this.panel = root.querySelector('.dc-panel');
    this.column = root.querySelector('.dc-column');
    this.lastEl = root.querySelector('.dc-last');
    this.ladderEl = root.querySelector('.dc-ladder');
    this.statusEl = root.querySelector('.game-status');

    this.token = 0; // increments when the game starts or stops, so stale timers can tell
    this.state = 'playing'; // 'playing' | 'over'
    this.phase = ''; // while playing: 'aiming' (a ball counts) | 'replay' | 'between'
    this.picks = []; // the targets on screen to pick from: {x, y, r, el, value}
    this.level = levelOf();
    this.run = newRun();
    this.replay = null; // the swing being replayed: {swing, run, data, t0, revealed, drewFinal}
    this.shown = null; // the last swing whose result is shown
    this.best = 0;
    this.newBest = false;
    this.readyAt = Infinity;
    this.fence = fenceShapes(this.level);

    this.camera = new ThrowCamera(root, {
      onHit: (hit) => this.hitAt(hit, 'ball', hit.time),
      onNote: () => this.updateStatus(),
      // A ball topped into the floor, or popped up over the screen, is a swing too (two cameras).
      flightHits: true,
      // A ball pitched and hit: followed from the bat, so how it left the bat is measured.
      launch: true,
      // The ball is a baseball, off a bat in the batter's hands: followed by its shape and size.
      ball: 'baseball',
    });

    this.field.addEventListener('click', (e) => {
      this.hitAt({ x: e.clientX / window.innerWidth, y: e.clientY / window.innerHeight }, 'mouse', performance.now());
    });
    document.addEventListener('fullscreenchange', () => this.updateStatus());
    window.addEventListener('resize', () => this.redraw());
  }

  /** @param {import('./storage.js').Calibration|null} calibration */
  start(calibration) {
    this.token++;
    this.startLoop();
    this.newClimb();
    this.updateStatus();
    return this.camera.start(calibration);
  }

  stop() {
    this.token++;
    this.camera.stop();
    this.clearPicks();
    this.field.querySelectorAll('.splat, .points-pop').forEach((el) => el.remove());
    this.replay = null;
    this.readyAt = Infinity;
    this.setPhase('');
  }

  toggleDebug() {
    this.camera.toggleDebug();
  }

  /** Enter / Space: another climb, once one is over. */
  pressStart() {
    if (this.state === 'over') this.newClimb();
  }

  /** R: a new climb, from the start. */
  pressKey(key) {
    if (key === 'r') this.newClimb();
  }

  setState(state) {
    this.state = state;
    this.root.dataset.state = state;
  }

  setPhase(phase) {
    this.phase = phase;
    this.root.dataset.phase = phase;
  }

  /** What the game is doing, for the end-to-end test to read. */
  publish() {
    const d = this.root.dataset;
    const s = this.shown;
    d.score = String(this.run.score);
    d.target = String(this.run.target);
    d.swings = String(this.run.swings.length);
    d.best = String(this.best);
    d.verdict = s ? s.verdict : '';
    d.distance = s ? String(s.distance) : '';
    d.est = s && !s.measured ? 'yes' : '';
    d.launch = s ? (s.launch / DEG).toFixed(2) : '';
    d.spray = s ? (s.spray / DEG).toFixed(2) : '';
  }

  // ---- A climb ----

  /** A new climb from the start: the first ball must reach `RULES.start`. */
  newClimb() {
    this.clearPicks();
    this.run = newRun();
    this.replay = null;
    this.shown = null;
    this.best = loadBestScore(GAME_ID);
    this.newBest = false;
    this.setState('playing');
    this.showPanel({
      title: DISTANCE_CLIMBER_TEXT.title,
      rule: DISTANCE_CLIMBER_TEXT.rule(RULES.start),
      result: DISTANCE_CLIMBER_TEXT.foulRule,
      best: this.best ? DISTANCE_CLIMBER_TEXT.best(this.best) : '',
    });
    this.renderColumn();
    this.drawStill();
    this.getReady(this.camera.mouseOnly ? 0 : TIMING.readyMs);
  }

  /** In `wait` ms a swing counts. */
  getReady(wait) {
    this.readyAt = performance.now() + wait;
    this.setPhase('between');
    this.publish();
    this.later(wait, () => {
      if (this.state === 'playing' && this.phase === 'between' && !this.replay) {
        this.setPhase('aiming');
        this.publish();
      }
    });
  }

  /**
   * A ball (or a mouse click) hit the screen; or, with two cameras, flew at it but went into the floor or over
   * the top (`fromFlight`, with x or y off the screen), which is a swing too.
   * @param {{x:number, y:number, fromFlight?: boolean, launch?: object|null}} hit normalised screen coordinates
   * @param {'ball'|'mouse'} source
   * @param {number} time when the picture it landed on was on screen (performance.now())
   */
  hitAt(hit, source, time) {
    if (this.state === 'playing') {
      // One swing at a time: nothing while a replay is on, and nothing from before the picture was still.
      if (this.phase !== 'aiming' || time < this.readyAt) return;
      this.swing(source === 'mouse' ? this.aimClick(hit) : aimedFromHit(hit, aspectOf(), this.level));
      return;
    }
    if (!this.picks.length || hit.fromFlight) return;
    const pick = this.pickAt(hit);
    if (!pick) {
      this.splat(hit, source);
      return;
    }
    playDing(2);
    this.newClimb();
  }

  /** A click: on the field, a ball that comes down where it was clicked; elsewhere, an estimate as from a ball. */
  aimClick(point) {
    const rect = this.scene.getBoundingClientRect();
    const spot = {
      x: (point.x * window.innerWidth - rect.left) / rect.width,
      y: (point.y * window.innerHeight - rect.top) / rect.height,
    };
    if (spot.x >= 0 && spot.x <= 1 && spot.y >= 0 && spot.y <= 1) {
      const ground = groundAt(spot, this.view(), rect.width / rect.height);
      if (ground && ground.y > 0) return aimAt(ground);
    }
    return aimedFromHit(point, aspectOf(), this.level);
  }

  /** A swing: judged against the distance to beat, and replayed. */
  swing(aimed) {
    const { run, swing } = swingAt(this.run, aimed);
    this.hidePanel();
    this.replay = { swing, run, data: replayOf(swing, this.level), t0: performance.now(), revealed: false, drewFinal: false };
    this.readyAt = Infinity;
    this.setPhase('replay');
    playBatCrack();
    this.publish();
  }

  /** Once a frame while a replay is on. */
  update(now) {
    const play = this.replay;
    if (!play) return;
    const ms = now - play.t0;
    const landed = ms >= play.data.flightMs;
    if (!landed || !play.drewFinal) {
      play.drewFinal = landed;
      this.drawField((view) => replayShapes(play.data, ms, view, diamondOf(this.level)));
    }
    if (landed && !play.revealed) this.reveal(play);
    if (ms >= play.data.totalMs) {
      this.replay = null;
      if (this.run.over) this.later(OVER_MS, () => this.endClimb());
      else {
        this.drawStill();
        this.getReady(TIMING.readyMs);
      }
    }
  }

  /** The ball has come down: the result, the numbers, and the new distance to beat. */
  reveal(play) {
    play.revealed = true;
    const { swing } = play;
    this.run = play.run;
    this.shown = swing;
    this.renderColumn();
    this.publish();
    this.floatText(swing.verdict === 'climb' ? `+1 · ${swing.distance} ft` : `${swing.distance} ft`, swing.verdict);
    if (swing.verdict === 'climb') playCheer();
    else if (swing.verdict === 'foul') playThud();
    else playGroan();
  }

  endClimb() {
    if (this.state !== 'playing') return;
    this.setState('over');
    this.setPhase('');
    const { score } = this.run;
    const isBest = !this.camera.mouseOnly && score > 0 && score > this.best;
    if (isBest) {
      this.best = score;
      saveBestScore(GAME_ID, score);
    }
    this.newBest = isBest;
    playFanfare();
    this.renderColumn();
    this.drawStill();
    this.showPanel({
      title: DISTANCE_CLIMBER_TEXT.over,
      result: DISTANCE_CLIMBER_TEXT.result(score),
      best: isBest ? DISTANCE_CLIMBER_TEXT.newBest : this.best ? DISTANCE_CLIMBER_TEXT.best(this.best) : '',
    });
    this.panel.classList.toggle('new-best', isBest);
    this.addPick({ ...AGAIN_SPOT, r: PICK_RADIUS }, 'again', DISTANCE_CLIMBER_TEXT.again);
    this.publish();
  }

  /** Runs `fn` after `ms`, unless the game has been left or restarted meanwhile. */
  later(ms, fn) {
    const token = this.token;
    setTimeout(() => {
      if (token === this.token) fn();
    }, Math.max(0, ms));
  }

  // ---- Picking ----

  addPick(spot, value, label) {
    const el = document.createElement('div');
    el.className = 'fc-pick dc-pick';
    el.style.left = `${spot.x * 100}%`;
    el.style.top = `${spot.y * 100}%`;
    el.style.setProperty('--r', `${spot.r * 100}vmin`);
    el.dataset.value = String(value);
    const text = document.createElement('span');
    text.textContent = label;
    el.append(text);
    this.field.append(el);
    this.picks.push({ ...spot, el, value });
  }

  clearPicks() {
    for (const pick of this.picks) {
      pick.el.classList.add('burst');
      setTimeout(() => pick.el.remove(), BURST_MS);
    }
    this.picks = [];
  }

  /** The pick target a hit landed on, if any (the nearest one). */
  pickAt(point) {
    const unit = Math.min(window.innerWidth, window.innerHeight);
    let best = null;
    let bestDistance = Infinity;
    for (const pick of this.picks) {
      const d = Math.hypot((point.x - pick.x) * window.innerWidth, (point.y - pick.y) * window.innerHeight) / (pick.r * unit);
      if (d <= PICK_GRACE && d < bestDistance) {
        best = pick;
        bestDistance = d;
      }
    }
    return best;
  }

  splat(point, source) {
    const el = document.createElement('div');
    el.className = 'splat';
    el.dataset.source = source;
    el.style.left = `${point.x * 100}%`;
    el.style.top = `${point.y * 100}%`;
    this.field.append(el);
    setTimeout(() => el.remove(), SPLAT_MS);
    playThud();
  }

  // ---- Drawing ----

  startLoop() {
    const token = this.token;
    const tick = () => {
      if (token !== this.token) return;
      if (this.replay) this.update(performance.now());
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  /** The fixed view of the field, for the scene canvas as it is now. */
  view() {
    const aspect = this.scene.width / this.scene.height || 1;
    return fieldView(this.level, aspect);
  }

  /**
   * Draws the ballpark from the fixed view, with the shapes `extra` gives for that view, and the line to beat over it.
   */
  drawField(extra) {
    fitCanvas(this.scene);
    const aspect = this.scene.width / this.scene.height || 1;
    const view = fieldView(this.level, aspect);
    const camera = makeCamera(view, aspect);
    const ctx = this.scene.getContext('2d');
    drawScene(ctx, camera, {
      figures: [],
      diamond: diamondOf(this.level),
      crowd: { mood: 'still', since: 0 },
      board: { runs: [0], inning: 1, innings: 1, outs: 0 },
      now: performance.now(),
      shapes: [...this.fence, ...extra(view)],
    });
    // The line to beat: the one the ball in the air is trying for (none once the climb is over).
    if (this.state === 'playing') {
      const target = this.replay ? this.replay.swing.target : this.run.target;
      drawTargetLine(ctx, targetArc(target, camera), DISTANCE_CLIMBER_TEXT.beat(target));
    }
    drew(this.scene);
  }

  /** The still picture: the park and the line to beat. */
  drawStill() {
    this.drawField(() => []);
  }

  /** The swing's distance, floating up from the column's verdict. */
  floatText(text, verdict) {
    const box = this.lastEl.getBoundingClientRect();
    const el = document.createElement('div');
    el.className = 'points-pop dc-float';
    el.dataset.verdict = verdict;
    el.style.left = `${((box.left - box.width * 0.6) / window.innerWidth) * 100}%`;
    el.style.top = `${((box.top + box.height * 0.3) / window.innerHeight) * 100}%`;
    el.textContent = text;
    this.field.append(el);
    setTimeout(() => el.remove(), FLOAT_MS);
  }

  /** After the window changes size: draw the still picture again. */
  redraw() {
    if (!this.root.classList.contains('active')) return;
    if (!this.replay) this.drawStill();
  }

  // ---- The column ----

  renderColumn() {
    const set = (selector, value) => {
      this.root.querySelector(selector).textContent = value;
    };
    set('.dc-score', String(this.run.score));
    set('.dc-target', DISTANCE_CLIMBER_TEXT.beat(this.run.target));
    set('.dc-best', String(Math.max(this.best, this.camera.mouseOnly ? 0 : this.run.score)));
    set('.dc-longest', this.run.score ? `${longestOf(this.run)} ft` : '—');

    const s = this.shown;
    this.lastEl.dataset.verdict = s ? s.verdict : '';
    set('.dc-verdict', s ? verdictWord(s) : DISTANCE_CLIMBER_TEXT.ready);
    set('.dc-line', s ? verdictLine(s) : '');
    const metric = (selector, value, isEst) => {
      const el = this.root.querySelector(selector);
      el.textContent = value;
      if (isEst) el.append(Object.assign(document.createElement('small'), { className: 'dc-est', textContent: 'est.' }));
    };
    const unmeasured = Boolean(s && !s.measured);
    metric('.dc-distance dd', s ? `${s.distance} ft` : '—', unmeasured);
    metric('.dc-ev dd', s && s.mph !== null ? mphText(s.mph) : '—', false);
    metric('.dc-launch dd', s ? `${Math.round(s.launch / DEG)}°` : '—', unmeasured);
    metric('.dc-spray dd', s ? sprayAngleText(s.spray / DEG) : '—', unmeasured);

    // The climb so far, the latest at the top.
    const climbs = this.run.swings.filter((w) => w.verdict === 'climb').slice(-LADDER_SHOWN).reverse();
    this.ladderEl.replaceChildren(...climbs.map((w, i) => {
      const li = document.createElement('li');
      li.textContent = `${w.distance} ft`;
      if (i === 0) li.className = 'dc-top';
      return li;
    }));
  }

  // ---- Panels and status ----

  showPanel({ title, rule = '', result = '', best = '' }) {
    const set = (selector, text) => {
      const el = this.panel.querySelector(selector);
      el.textContent = text;
      el.hidden = !text;
    };
    set('.dc-title', title);
    set('.dc-rule', rule);
    set('.dc-result', result);
    set('.dc-best-line', best);
    this.panel.classList.remove('new-best');
    this.panel.hidden = false;
  }

  hidePanel() {
    this.panel.hidden = true;
  }

  updateStatus() {
    renderGameStatus(this.statusEl, this.camera.note);
  }
}

/** The line to beat, drawn flat over the picture: a dashed amber arc with its distance over the middle. */
function drawTargetLine(ctx, arc, label) {
  const { width: W, height: H } = ctx.canvas;
  if (arc.points.length < 2) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const path = () => {
    ctx.beginPath();
    arc.points.forEach((p, i) => (i ? ctx.lineTo(p.x * W, p.y * H) : ctx.moveTo(p.x * W, p.y * H)));
  };
  path();
  ctx.strokeStyle = 'rgba(10, 12, 20, 0.7)';
  ctx.lineWidth = Math.max(5, H * 0.012);
  ctx.stroke();
  path();
  ctx.strokeStyle = '#f2b01e';
  ctx.lineWidth = Math.max(3, H * 0.006);
  ctx.setLineDash([H * 0.02, H * 0.012]);
  ctx.stroke();
  if (arc.label) {
    ctx.setLineDash([]);
    const size = Math.round(H * 0.045);
    ctx.font = `900 ${size}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    const x = arc.label.x * W;
    const y = Math.max(size * 1.2, arc.label.y * H - H * 0.012);
    ctx.lineWidth = size * 0.2;
    ctx.strokeStyle = 'rgba(10, 12, 20, 0.85)';
    ctx.strokeText(label, x, y);
    ctx.fillStyle = '#f2b01e';
    ctx.fillText(label, x, y);
  }
  ctx.restore();
}

function aspectOf() {
  return window.innerWidth / window.innerHeight;
}

/** Numbers each new drawing on a canvas (data-rev), so a test (or anything copying it) knows when it changed. */
function drew(canvas) {
  canvas.dataset.rev = String(Number(canvas.dataset.rev ?? 0) + 1);
}
