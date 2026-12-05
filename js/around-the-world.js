// Around the World: hit the ball where it is called, to left-centre, up the middle or to right-centre. Off the pitching
// machine, as in Batting Practice and Launch Lab, each swing's direction (its spray) is measured as it leaves the bat
// and judged against a zone (around-the-world-logic.js). Three modes, picked by hitting a target:
// - Around: left-centre, centre, right-centre and back, as many swings as each takes; the fewest swings is best.
// - Call It: ten swings, each called to a zone at random; the most zones hit is best.
// - Ultimate: around the world on a line, then in the air: the direction and Launch Lab's launch angle band both.
// Then a level (Little League, High School, Pro), which sets the field and how far outside a zone still counts.
//
// The screen: Batting Practice's ballpark in 3D on the left, from its fixed view behind home plate, with the replay of
// each swing; on the right a column: what to hit, a chart of the field from above with the zone and each swing's
// direction on it (and in Ultimate Launch Lab's gauge beside it), how the last swing did, and the mode's progress.
// Nothing moves while players aim, and hits are ignored until the replay is over (Batting Practice's TIMING).

import { loadBestScore, loadLowestScore, saveBestScore } from './storage.js';
import { playBatCrack, playCheer, playDing, playFanfare, playGroan, playLevelClear, playThud } from './sound.js';
import { makeCamera } from './fielders-choice-logic.js';
import { drawScene, fitCanvas } from './fielders-choice-art.js';
import { LEVELS, LEVEL_IDS, diamondOf, fieldersOf } from './gap-shot-logic.js';
import { fenceShapes, restFigures } from './gap-shot-scene.js';
import { TIMING, shotFor } from './batting-practice-logic.js';
import { fieldView, replayFor, replayShapes } from './batting-practice-scene.js';
import {
  GAME_ID, MODES, MODE_IDS, ULTIMATE, WORLD, ZONES, bandText, bestKey, hitCount, isNewBest, newRun, resultText,
  scoreOf, sprayText, swingAt, targetCount, targetOf,
} from './around-the-world-logic.js';
import { drawSprayChart } from './around-the-world-scene.js';
import { KINDS } from './launch-lab-logic.js';
import { drawLaunchGauge } from './launch-lab-scene.js';
import { mphText } from './format.js';
import { ThrowCamera, renderGameStatus } from './throw-camera.js';

export { GAME_ID };

const DEG = Math.PI / 180;
const BURST_MS = 350;
const SPLAT_MS = 1200;
const PICK_RADIUS = 0.1; // fraction of the shorter screen side
const PICK_GRACE = 1.2; // a throw this many radii from a pick target's centre picks it
// The targets sit over the ballpark, which is the left part of the screen (the column takes the rest).
const PICK_SPOTS = [{ x: 0.13, y: 0.55 }, { x: 0.325, y: 0.55 }, { x: 0.52, y: 0.55 }];
const OVER_SPOTS = [{ x: 0.2, y: 0.62 }, { x: 0.45, y: 0.62 }];
// The earlier swings drawn on the chart for the target being played.
const MARKS = 6;
const EMPTY = { first: false, second: false, third: false };

export const AROUND_THE_WORLD_TEXT = {
  title: 'Around the World',
  pickMode: 'Hit a ball at a mode',
  pickLevel: (mode) => `${MODES[mode].name}: hit a ball at a level`,
  ready: 'READY',
  again: 'AGAIN',
  modes: 'MODES',
  over: (mode) => (mode === 'calls' ? 'Called!' : `${MODES[mode].name} done!`),
  score: (run) => (run.mode === 'calls' ? `${hitCount(run)} of ${run.swings} where you called it` : `${run.swings} swings`),
  best: (best, mode) => (best === null || best === 0 ? '' : `Best: ${best}${mode === 'calls' ? ' hit' : ' swings'}`),
};

export class AroundTheWorld {
  /** @param {HTMLElement} root the game's screen element */
  constructor(root) {
    this.root = root;
    this.field = root.querySelector('.aw-field');
    this.scene = root.querySelector('.aw-scene');
    this.panel = root.querySelector('.aw-panel');
    this.column = root.querySelector('.aw-column');
    this.chart = root.querySelector('.aw-chart');
    this.gauge = root.querySelector('.aw-gauge');
    this.statusEl = root.querySelector('.game-status');

    this.token = 0; // increments when the game starts or stops, so stale timers can tell
    this.state = 'pick-mode'; // 'pick-mode' | 'pick-level' | 'playing' | 'over'
    this.phase = ''; // while playing: 'aiming' | 'replay' | 'between'
    this.picks = [];
    this.mode = 'world';
    this.level = 'high';
    this.run = newRun(this.mode, this.level);
    this.best = null;
    this.last = null; // the last swing shown: {shot, result, target, advanced, swing}
    this.marks = []; // earlier swings at the target being played: {spray, launch} in degrees
    this.replay = null;
    this.shown = null;
    this.fences = new Map();
    this.readyAt = 0;
    this.balls = 0;

    this.camera = new ThrowCamera(root, {
      onHit: (hit) => this.hitAt(hit, 'ball', hit.time),
      onNote: () => this.updateStatus(),
      flightHits: true,
      launch: true,
      // The ball is a baseball, off a bat in the batter's hands: followed by its shape, with no zone round the batter.
      roundBalls: true,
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
    this.reset();
    this.showModes();
    this.updateStatus();
    return this.camera.start(calibration);
  }

  stop() {
    this.token++;
    this.camera.stop();
    this.reset();
  }

  toggleDebug() {
    this.camera.toggleDebug();
  }

  /** Enter / Space: the mode and level played last, or again once a run is over. */
  pressStart() {
    if (this.state === 'pick-mode') this.pickMode(this.mode);
    else if (this.state === 'pick-level' || this.state === 'over') this.pickLevel(this.level);
  }

  /** R: start this mode again at the same level. M: back to the mode picker. */
  pressKey(key) {
    if (key === 'r' && (this.state === 'playing' || this.state === 'over')) this.pickLevel(this.level);
    else if (key === 'm' && this.state !== 'pick-mode') this.showModes();
  }

  reset() {
    this.field.querySelectorAll('.aw-pick, .splat').forEach((el) => el.remove());
    this.picks = [];
    this.replay = null;
    this.shown = null;
    this.last = null;
    this.marks = [];
    this.run = newRun(this.mode, this.level);
    this.column.hidden = true;
    this.panel.hidden = true;
    this.setPhase('');
    this.publish();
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
    const run = this.run;
    d.mode = this.mode;
    d.level = this.level;
    d.balls = String(this.balls);
    d.swings = String(run.swings);
    d.step = String(run.step);
    d.score = String(scoreOf(run));
    const playing = this.state === 'playing' || this.state === 'over';
    d.target = playing ? targetOf(run).id : '';
    d.zone = playing ? targetOf(run).zone : '';
    d.kind = playing ? targetOf(run).kind ?? '' : '';
    const last = this.last;
    d.shown = String(last ? last.swing : 0);
    d.verdict = last ? (last.result.hit ? 'hit' : 'miss') : '';
    d.spray = last ? last.result.spray.launch.toFixed(2) : '';
    d.launch = last ? (last.shot.launch / DEG).toFixed(2) : '';
    d.est = last && !last.shot.measured ? 'yes' : '';
  }

  // ---- Picking ----

  showModes() {
    this.token++;
    this.startLoop();
    this.replay = null;
    this.shown = null;
    this.setState('pick-mode');
    this.setPhase('');
    this.clearPicks();
    this.column.hidden = true;
    this.drawStill();
    this.showPanel(AROUND_THE_WORLD_TEXT.title, AROUND_THE_WORLD_TEXT.pickMode);
    MODE_IDS.forEach((id, i) => this.addPick({ ...PICK_SPOTS[i], r: PICK_RADIUS * 1.15 }, id, MODES[id].label));
    this.publish();
  }

  pickMode(mode) {
    this.mode = mode;
    this.setState('pick-level');
    this.clearPicks();
    this.showPanel(AROUND_THE_WORLD_TEXT.title, AROUND_THE_WORLD_TEXT.pickLevel(mode));
    LEVEL_IDS.forEach((id, i) => this.addPick({ ...PICK_SPOTS[i], r: PICK_RADIUS * 1.15 }, id, LEVELS[id].name.toUpperCase()));
    this.publish();
  }

  /** Starts a run of the mode at a level. */
  pickLevel(level) {
    this.token++;
    this.startLoop();
    this.level = level;
    this.clearPicks();
    this.hidePanel();
    this.run = newRun(this.mode, level);
    const key = bestKey(this.mode, level);
    this.best = MODES[this.mode].lowerIsBetter ? loadLowestScore(key) : loadBestScore(key);
    this.last = null;
    this.marks = [];
    this.replay = null;
    this.shown = null;
    this.setState('playing');
    this.column.hidden = false;
    this.column.dataset.mode = this.mode;
    this.renderColumn();
    this.drawStill();
    this.getReady();
  }

  addPick(spot, value, label) {
    const el = document.createElement('div');
    el.className = 'fc-pick aw-pick';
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

  // ---- Hits ----

  /**
   * A ball (or a mouse click) hit the screen; or, with two cameras, flew at it but went into the floor or over
   * the top (`fromFlight`), which counts only as a swing.
   * @param {{x:number, y:number, fromFlight?: boolean}} hit
   * @param {'ball'|'mouse'} source
   * @param {number} time when the picture it landed on was on screen (performance.now())
   */
  hitAt(hit, source, time) {
    if (source === 'ball') {
      this.balls++;
      this.publish();
    }
    if (this.state === 'playing') {
      if (this.phase !== 'aiming' || time < this.readyAt) return;
      this.swing(hit);
      return;
    }
    if (!this.picks.length || hit.fromFlight) return;
    const pick = this.pickAt(hit);
    if (!pick) {
      this.splat(hit, source);
      return;
    }
    playDing(2);
    if (this.state === 'pick-mode') this.pickMode(pick.value);
    else if (this.state === 'pick-level') this.pickLevel(pick.value);
    else if (pick.value === 'again') this.pickLevel(this.level);
    else this.showModes();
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

  // ---- Playing ----

  getReady() {
    const wait = this.readyMs();
    this.readyAt = performance.now() + wait;
    if (!wait) {
      this.setPhase('aiming');
      this.publish();
      return;
    }
    this.setPhase('between');
    this.publish();
    const token = this.token;
    setTimeout(() => {
      if (token !== this.token || this.state !== 'playing' || this.phase !== 'between' || this.replay) return;
      this.setPhase('aiming');
      this.publish();
    }, wait);
  }

  /** How long after the picture is still before a swing counts, none for taps alone. */
  readyMs() {
    return this.camera.mouseOnly ? 0 : TIMING.readyMs;
  }

  /** A swing: judged against the target, and replayed. */
  swing(hit) {
    const level = LEVELS[this.level];
    const shot = shotFor(hit, aspectOf(), level);
    const step = swingAt(this.run, shot.spray / DEG, shot.launch / DEG);
    const replay = replayFor(shot);
    const now = performance.now();
    this.run = step.run;
    this.replay = { replay, t0: now, revealed: false, drewFinal: false, step, shot };
    this.shown = null;
    this.setPhase('replay');
    this.readyAt = now + replay.totalMs + this.readyMs();
    playBatCrack();
    this.publish();
    const token = this.token;
    setTimeout(() => {
      if (token !== this.token || this.state !== 'playing' || this.replay) return;
      this.setPhase('aiming');
      this.publish();
    }, replay.totalMs + this.readyMs());
  }

  /** Once a frame while a replay is on. */
  update(now) {
    const play = this.replay;
    if (!play) return;
    const ms = now - play.t0;
    if (!play.revealed && ms >= play.replay.flightMs) this.reveal(play);
    if (ms < play.replay.flightMs || !play.drewFinal) {
      play.drewFinal = ms >= play.replay.flightMs;
      this.drawReplay(play.replay, ms);
    }
    if (ms >= play.replay.totalMs) {
      this.replay = null;
      if (this.run.over) {
        this.finish();
        return;
      }
      this.setPhase(this.readyMs() ? 'between' : 'aiming');
      if (!this.readyMs()) this.publish();
    }
  }

  /** The ball is down: the verdict, and the next target. */
  reveal(play) {
    play.revealed = true;
    this.shown = play.replay;
    const { step, shot } = play;
    // The swings before this one at the same target stay on the chart, faint; a new target starts clean.
    const earlier = this.last && !this.last.advanced ? [...this.marks, swingDegrees(this.last)] : [];
    this.marks = earlier.slice(-MARKS);
    this.last = { shot, result: step.result, target: step.target, advanced: step.advanced, swing: step.run.swings };
    this.renderColumn();
    this.publish();
    if (step.result.hit) {
      if (step.advanced && this.run.mode !== 'calls') playLevelClear();
      else playCheer();
    } else playGroan();
  }

  /** The run is over: its score, the best, and targets to play again or pick another mode. */
  finish() {
    const newBest = isNewBest(this.run, this.best);
    if (newBest) {
      saveBestScore(bestKey(this.mode, this.level), scoreOf(this.run));
      playFanfare();
    }
    this.best = newBest ? scoreOf(this.run) : this.best;
    this.setState('over');
    this.setPhase('');
    this.showPanel(AROUND_THE_WORLD_TEXT.over(this.mode), AROUND_THE_WORLD_TEXT.score(this.run),
      newBest ? 'New best!' : AROUND_THE_WORLD_TEXT.best(this.best, this.mode));
    this.panel.classList.toggle('new-best', newBest);
    this.addPick({ ...OVER_SPOTS[0], r: PICK_RADIUS }, 'again', AROUND_THE_WORLD_TEXT.again);
    this.addPick({ ...OVER_SPOTS[1], r: PICK_RADIUS }, 'modes', AROUND_THE_WORLD_TEXT.modes);
    this.renderColumn();
    this.publish();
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

  fenceOf(level) {
    if (!this.fences.has(level.id)) this.fences.set(level.id, fenceShapes(level));
    return this.fences.get(level.id);
  }

  /** Draws the ballpark from the fixed view, with the shapes `extra` gives added. */
  drawField(extra) {
    const level = LEVELS[this.level];
    fitCanvas(this.scene);
    const aspect = this.scene.width / this.scene.height || 1;
    const view = fieldView(level, aspect);
    drawScene(this.scene.getContext('2d'), makeCamera(view, aspect), {
      figures: restFigures(fieldersOf(level), EMPTY, { batters: 0 }, diamondOf(level)),
      diamond: diamondOf(level),
      crowd: { mood: 'still', since: 0 },
      board: { runs: [0], inning: 1, innings: 1, outs: 0 },
      now: performance.now(),
      shapes: [...this.fenceOf(level), ...extra(view)],
    });
    drew(this.scene);
  }

  drawStill() {
    const shown = this.shown;
    this.drawField((view) => (shown ? replayShapes(shown, Infinity, view, diamondOf(LEVELS[this.level])) : []));
  }

  drawReplay(replay, ms) {
    this.drawField((view) => replayShapes(replay, ms, view, diamondOf(LEVELS[this.level])));
  }

  redraw() {
    if (!this.root.classList.contains('active')) return;
    if (!this.replay) this.drawStill();
    if (!this.column.hidden) this.drawCharts();
  }

  // ---- The column ----

  renderColumn() {
    const run = this.run;
    const target = targetOf(run);
    const q = (sel) => this.root.querySelector(sel);
    q('.aw-mode').textContent = MODES[run.mode].name;
    q('.aw-level').textContent = LEVELS[run.level].name;

    const card = q('.aw-target');
    card.dataset.over = run.over ? 'yes' : '';
    const count = targetCount(run);
    const word = run.mode === 'calls' ? 'Call' : 'Stop';
    q('.aw-title').textContent = run.over ? 'All done' : `${word} ${run.step + 1} of ${count}`;
    q('.aw-ask-main').textContent = run.over ? 'Well hit!' : target.ask;
    q('.aw-ask-how').textContent = run.over ? '' : target.how;
    q('.aw-spray-angles').textContent = run.over ? '' : sprayText(target.spray);
    q('.aw-grace').textContent = run.over ? '' : `±${run.graces.spray}° grace`;
    const band = q('.aw-launch');
    band.hidden = run.over || !target.band;
    if (target.band) {
      q('.aw-launch .aw-kind').textContent = KINDS[target.kind].name;
      q('.aw-band-angles').textContent = bandText(target.band);
      q('.aw-band-grace').textContent = `±${run.graces.launch}° grace`;
    }

    const last = this.last;
    const lastEl = q('.aw-last');
    lastEl.dataset.verdict = last ? verdictOf(last.result) : '';
    if (last) {
      const words = resultText(last.result);
      q('.aw-word').textContent = words.word;
      const mph = last.shot.mph === null ? '' : ` · ${mphText(last.shot.mph)}`;
      // A swing that moved on says what it was at: the column already asks for the next one.
      const at = last.advanced ? `${ZONES[last.target.zone].name} ${last.result.hit ? '✓' : '✗'} · ` : '';
      q('.aw-line').replaceChildren(`${at}${words.line}${mph}`);
      if (!last.shot.measured) q('.aw-line').append(estTag());
    } else {
      q('.aw-word').textContent = AROUND_THE_WORLD_TEXT.ready;
      q('.aw-line').textContent = run.mode === 'calls' ? 'One swing at each call' : 'As many swings as it takes';
    }

    this.renderProgress();
    const calls = run.mode === 'calls';
    q('.aw-score-label').textContent = calls ? 'Hits' : 'Swings';
    q('.aw-score-value').textContent = calls ? `${hitCount(run)}/${run.swings}` : String(run.swings);
    const best = this.best === null || this.best === 0 ? null : this.best;
    q('.aw-record').hidden = best === null;
    q('.aw-record-value').textContent = best === null ? '' : String(best);
    this.drawCharts();
  }

  /** The mode's progress: a chip for each stop or call, or in Ultimate a row for each. */
  renderProgress() {
    const run = this.run;
    const list = this.root.querySelector('.aw-steps');
    list.dataset.mode = run.mode;
    const items = [];
    for (let i = 0; i < targetCount(run); i++) {
      const li = document.createElement('li');
      let state = i < run.step ? 'done' : i === run.step && !run.over ? 'now' : 'todo';
      let label;
      let count = run.tries[i] ? String(run.tries[i]) : '';
      if (run.mode === 'world') label = ZONES[WORLD[i]].short;
      else if (run.mode === 'ultimate') label = `${KINDS[ULTIMATE[i][1]].name} · ${ZONES[ULTIMATE[i][0]].short}`;
      else {
        label = ZONES[run.calls[i]].short;
        if (i < run.step) {
          state = run.results[i] ? 'done' : 'missed';
          count = run.results[i] ? '✓' : '✗';
        } else count = '·';
      }
      li.dataset.state = state;
      li.append(Object.assign(document.createElement('span'), { textContent: label }));
      li.append(Object.assign(document.createElement('b'), { textContent: count }));
      items.push(li);
    }
    list.replaceChildren(...items);
  }

  /** The spray chart, and in Ultimate the launch-angle gauge. */
  drawCharts() {
    const run = this.run;
    const target = targetOf(run);
    const last = this.last;
    fitCanvas(this.chart);
    const { width: W, height: H } = this.chart;
    if (W && H) {
      drawSprayChart(this.chart.getContext('2d'), W, H, LEVELS[run.level], {
        spray: run.over ? null : target.spray,
        grace: run.graces.spray,
        marks: this.marks.map((m) => m.spray),
        last: last && { spray: last.result.spray.launch, spot: last.shot.spot, verdict: verdictOf(last.result.spray) },
      });
      drew(this.chart);
    }
    if (run.mode !== 'ultimate') return;
    fitCanvas(this.gauge);
    const g = { w: this.gauge.width, h: this.gauge.height };
    if (!g.w || !g.h) return;
    drawLaunchGauge(this.gauge.getContext('2d'), g.w, g.h, {
      band: run.over ? null : target.band,
      grace: run.graces.launch,
      marks: this.marks.map((m) => m.launch),
      last: last && last.result.launch && { deg: last.result.launch.launch, verdict: verdictOf(last.result.launch) },
    });
    drew(this.gauge);
  }

  // ---- Panels and status ----

  showPanel(title, prompt, best = '') {
    this.panel.querySelector('.aw-panel-title').textContent = title;
    this.panel.querySelector('.aw-prompt').textContent = prompt;
    const bestEl = this.panel.querySelector('.aw-best');
    bestEl.textContent = best;
    bestEl.hidden = !best;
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

/** A result's colour, or one part of it (the spray, or the launch angle): inside, just in, or a miss. */
function verdictOf(v) {
  return v.inside ? 'inside' : v.hit ? 'just' : 'miss';
}

/** A swing's spray and launch angle, degrees, for the faint marks of the swings before. */
function swingDegrees(last) {
  return { spray: last.result.spray.launch, launch: last.shot.launch / DEG };
}

/** The small "est." that marks a swing that was estimated, not measured. */
function estTag() {
  return Object.assign(document.createElement('small'), { className: 'aw-est', textContent: 'est.' });
}

function aspectOf() {
  return window.innerWidth / window.innerHeight;
}

/** Numbers each new drawing on a canvas (data-rev), so a test knows when it changed. */
function drew(canvas) {
  canvas.dataset.rev = String(Number(canvas.dataset.rev ?? 0) + 1);
}
