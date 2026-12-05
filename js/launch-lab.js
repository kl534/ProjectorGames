// Launch Lab: hit the ball at the launch angle the situation calls for. Off the pitching machine, as in Batting
// Practice, each swing's launch angle is measured as it leaves the bat and judged against a band of angles
// (launch-lab-logic.js): a line drive, a ground ball, a sac fly… Three modes, picked by hitting a target:
// - Game: three innings; each at-bat's runners and outs call for a kind of hit; points for each band hit and each run.
// - Checklist: every situation in turn, as many swings as each takes; the fewest swings is best.
// - Ladder: 0°, 10°… up to 40° and back down, as many swings as each rung takes; the fewest swings is best.
// Then a level (Little League, High School, Pro), which sets the field, the defence and how far outside a band still
// counts.
//
// The screen: Batting Practice's ballpark in 3D on the left, from its fixed view behind home plate, with the runners
// on, and the replay of each swing; on the right a column: what to hit, a gauge of launch angles with the band and
// each swing's angle on it, how the last swing did, and the mode's progress. Nothing moves while players aim, and
// hits are ignored until the replay is over (Batting Practice's TIMING).

import { loadBestScore, loadLowestScore, saveBestScore } from './storage.js';
import { playBatCrack, playCheer, playDing, playFanfare, playGroan, playLevelClear, playThud } from './sound.js';
import { makeCamera } from './fielders-choice-logic.js';
import { drawScene, fitCanvas } from './fielders-choice-art.js';
import { LEVELS, LEVEL_IDS, diamondOf, fieldersOf } from './gap-shot-logic.js';
import { planHit } from './gap-shot-play.js';
import { fenceShapes, restFigures } from './gap-shot-scene.js';
import { TIMING, shotFor } from './batting-practice-logic.js';
import { fieldView, replayFor, replayShapes } from './batting-practice-scene.js';
import {
  CHECKLIST, GAME_ID, GAME_INNINGS, LADDER, MODES, MODE_IDS, SITUATIONS, bandText, bestKey, calledCount, isNewBest,
  newRun, scoreOf, swingAt, targetCount, targetOf, verdictText,
} from './launch-lab-logic.js';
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
// The swings drawn on the gauge for the target being played.
const GAUGE_SWINGS = 6;

export const LAUNCH_LAB_TEXT = {
  title: 'Launch Lab',
  pickMode: 'Hit a ball at a mode',
  pickLevel: (mode) => `${MODES[mode].name}: hit a ball at a level`,
  ready: 'READY',
  again: 'AGAIN',
  modes: 'MODES',
  over: (mode) => (mode === 'game' ? 'Final' : `${MODES[mode].name} done!`),
  score: (run) => (run.mode === 'game'
    ? `${run.points} points · ${run.runs} run${run.runs === 1 ? '' : 's'} · ${calledCount(run)} of ${run.swings} on the band`
    : `${run.swings} swings`),
  best: (best, mode) => (best === null || best === 0 ? '' : `Best: ${best}${mode === 'game' ? ' points' : ' swings'}`),
};

export class LaunchLab {
  /** @param {HTMLElement} root the game's screen element */
  constructor(root) {
    this.root = root;
    this.field = root.querySelector('.ll-field');
    this.scene = root.querySelector('.ll-scene');
    this.panel = root.querySelector('.ll-panel');
    this.column = root.querySelector('.ll-column');
    this.gauge = root.querySelector('.ll-gauge');
    this.statusEl = root.querySelector('.game-status');

    this.token = 0; // increments when the game starts or stops, so stale timers can tell
    this.state = 'pick-mode'; // 'pick-mode' | 'pick-level' | 'playing' | 'over'
    this.phase = ''; // while playing: 'aiming' | 'replay' | 'between'
    this.picks = [];
    this.mode = 'checklist';
    this.level = 'high';
    this.run = newRun(this.mode, this.level);
    this.best = null; // the saved best for this mode and level (null or 0 for none)
    this.last = null; // the last swing shown: {shot, verdict, call, target}
    this.marks = []; // the launch angles (degrees) of the swings at the target being played, oldest first
    this.bases = { first: false, second: false, third: false }; // the runners drawn
    this.replay = null;
    this.shown = null; // the replay of the last swing, for the still picture after it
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
    this.startLoop();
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
    else if (this.state === 'pick-level') this.pickLevel(this.level);
    else if (this.state === 'over') this.pickLevel(this.level);
  }

  /** R: start this mode again at the same level. M: back to the mode picker. */
  pressKey(key) {
    if (key === 'r' && (this.state === 'playing' || this.state === 'over')) this.pickLevel(this.level);
    else if (key === 'm' && this.state !== 'pick-mode') this.showModes();
  }

  reset() {
    this.field.querySelectorAll('.ll-pick, .splat').forEach((el) => el.remove());
    this.picks = [];
    this.replay = null;
    this.shown = null;
    this.last = null;
    this.marks = [];
    this.run = newRun(this.mode, this.level);
    this.bases = { first: false, second: false, third: false };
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
    d.target = this.state === 'playing' || this.state === 'over' ? targetOf(run).id : '';
    const last = this.last;
    // How many swings have been shown (their ball has come down and the verdict is up).
    d.shown = String(last ? last.swing : 0);
    d.verdict = last ? (last.verdict.hit ? 'hit' : 'miss') : '';
    d.launch = last ? last.verdict.launch.toFixed(2) : '';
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
    this.bases = { first: false, second: false, third: false };
    this.drawStill();
    this.showPanel(LAUNCH_LAB_TEXT.title, LAUNCH_LAB_TEXT.pickMode);
    MODE_IDS.forEach((id, i) => this.addPick({ ...PICK_SPOTS[i], r: PICK_RADIUS * 1.15 }, id, MODES[id].label));
    this.publish();
  }

  pickMode(mode) {
    this.mode = mode;
    this.setState('pick-level');
    this.clearPicks();
    this.showPanel(LAUNCH_LAB_TEXT.title, LAUNCH_LAB_TEXT.pickLevel(mode));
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
    this.bases = { ...targetOf(this.run).bases };
    this.setState('playing');
    this.column.hidden = false;
    this.renderColumn();
    this.drawStill();
    this.getReady();
  }

  addPick(spot, value, label) {
    const el = document.createElement('div');
    el.className = 'fc-pick ll-pick';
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

  /** A swing: judged against the target, played (in a game, with the runners and outs), and replayed. */
  swing(hit) {
    const level = LEVELS[this.level];
    let shot = shotFor(hit, aspectOf(), level);
    let call = shot.outcome.word;
    let plan = null;
    if (this.run.mode === 'game') {
      const { bases, outs } = this.run.game;
      plan = planHit({ spray: shot.spray, launch: shot.launch, speed: shot.speed }, level, bases, outs);
      call = plan.call.replace(/!$/, '');
      shot = { ...shot, spot: { ...shot.spot, kind: plan.marker.kind } };
    }
    const result = swingAt(this.run, shot.launch / DEG, plan);
    const replay = replayFor(shot);
    const now = performance.now();
    this.run = result.run;
    this.replay = { replay, t0: now, revealed: false, drewFinal: false, result, shot, call };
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

  /** The ball is down: the verdict, and the next target (the runners where the play left them). */
  reveal(play) {
    play.revealed = true;
    this.shown = play.replay;
    const { result, shot, call } = play;
    this.last = {
      shot, verdict: result.verdict, call, target: result.target, advanced: result.advanced, swing: result.run.swings,
    };
    if (result.advanced) this.marks = [];
    else this.marks = [...this.marks, result.verdict.launch].slice(-GAUGE_SWINGS);
    this.bases = { ...targetOf(this.run).bases };
    // The runners move in the drawing of the landed picture, which comes straight after.
    this.renderColumn();
    this.publish();
    if (result.verdict.hit) {
      if (result.advanced && this.run.mode !== 'game') playLevelClear();
      else playCheer();
    } else playGroan();
  }

  /** The run is over: its score, the best, and targets to play again or pick another mode. */
  finish() {
    const key = bestKey(this.mode, this.level);
    const newBest = isNewBest(this.run, this.best);
    if (newBest) {
      saveBestScore(key, scoreOf(this.run));
      playFanfare();
    }
    const best = newBest ? scoreOf(this.run) : this.best;
    this.best = best;
    this.setState('over');
    this.setPhase('');
    this.showPanel(LAUNCH_LAB_TEXT.over(this.mode), LAUNCH_LAB_TEXT.score(this.run),
      newBest ? 'New best!' : LAUNCH_LAB_TEXT.best(best, this.mode));
    this.panel.classList.toggle('new-best', newBest);
    this.addPick({ ...OVER_SPOTS[0], r: PICK_RADIUS }, 'again', LAUNCH_LAB_TEXT.again);
    this.addPick({ ...OVER_SPOTS[1], r: PICK_RADIUS }, 'modes', LAUNCH_LAB_TEXT.modes);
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

  /** Draws the ballpark from the fixed view, with the runners on and the shapes `extra` gives added. */
  drawField(extra) {
    const level = LEVELS[this.level];
    fitCanvas(this.scene);
    const aspect = this.scene.width / this.scene.height || 1;
    const view = fieldView(level, aspect);
    const game = this.state === 'playing' || this.state === 'over' ? this.run.game : null;
    drawScene(this.scene.getContext('2d'), makeCamera(view, aspect), {
      figures: restFigures(fieldersOf(level), this.bases, { batters: game ? game.batters : 0 }, diamondOf(level)),
      diamond: diamondOf(level),
      crowd: { mood: 'still', since: 0 },
      board: game
        ? { runs: [game.runs], inning: Math.min(game.inning, GAME_INNINGS), innings: GAME_INNINGS, outs: game.outs }
        : { runs: [0], inning: 1, innings: 1, outs: 0 },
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
    if (!this.column.hidden) this.drawGauge();
  }

  // ---- The column ----

  renderColumn() {
    const run = this.run;
    const target = targetOf(run);
    const q = (sel) => this.root.querySelector(sel);
    q('.ll-mode').textContent = MODES[run.mode].name;
    q('.ll-level').textContent = LEVELS[run.level].name;

    // The situation: who is on, how many are out, and what to hit ("Move him over" / "hit a ground ball").
    const target$ = q('.ll-target');
    target$.dataset.over = run.over ? 'yes' : '';
    target$.dataset.mode = run.mode;
    for (const base of ['first', 'second', 'third']) {
      q(`.ll-base[data-base="${base}"]`).dataset.on = target.bases[base] && !run.over ? 'yes' : '';
    }
    const outs = run.mode === 'game' && run.game.over ? 3 : target.outs;
    q('.ll-outs').querySelectorAll('i').forEach((dot, i) => { dot.dataset.on = i < outs ? 'yes' : ''; });
    q('.ll-title').textContent = run.over ? 'All done' : target.title;
    const [main, how = ''] = run.over ? ['Well hit!'] : target.ask.split(': ');
    q('.ll-ask-main').textContent = main;
    q('.ll-ask-how').textContent = how;
    q('.ll-kind').textContent = run.over ? '' : target.kind;
    q('.ll-band-angles').textContent = run.over ? '' : bandText(target.band);
    q('.ll-grace').textContent = run.over ? '' : `±${run.grace}° grace`;

    const last = this.last;
    const lastEl = q('.ll-last');
    lastEl.dataset.verdict = last ? (last.verdict.inside ? 'inside' : last.verdict.hit ? 'just' : 'miss') : '';
    if (last) {
      const words = verdictText(last.verdict);
      q('.ll-word').textContent = words.word;
      const mph = last.shot.mph === null ? '' : ` · ${mphText(last.shot.mph)}`;
      // A swing that cleared its target says which: the column already asks for the next one.
      const cleared = last.advanced && run.mode !== 'game' ? `${clearedName(last.target)} ✓ · ` : '';
      q('.ll-line').replaceChildren(`${cleared}${words.line}${mph} · ${last.call}`);
      if (!last.shot.measured) q('.ll-line').append(estTag());
    } else {
      q('.ll-word').textContent = LAUNCH_LAB_TEXT.ready;
      q('.ll-line').textContent = run.mode === 'game' ? 'Swing when you’re set' : 'As many swings as it takes';
    }

    this.renderProgress();
    const game = run.mode === 'game';
    q('.ll-score-label').textContent = game ? 'Points' : 'Swings';
    q('.ll-score-value').textContent = String(game ? run.points : run.swings);
    const best = this.best === null || this.best === 0 ? null : this.best;
    q('.ll-record').hidden = best === null;
    q('.ll-record-value').textContent = best === null ? '' : String(best);
    this.drawGauge();
  }

  /** The mode's progress: the innings in a game, else each target with the swings it has taken. */
  renderProgress() {
    const run = this.run;
    const list = this.root.querySelector('.ll-steps');
    const board = this.root.querySelector('.ll-board');
    list.hidden = run.mode === 'game';
    board.hidden = run.mode !== 'game';
    list.dataset.mode = run.mode;
    if (run.mode === 'game') {
      const g = run.game;
      const set = (sel, v) => { board.querySelector(sel).textContent = v; };
      set('.ll-inning', g.over ? 'Final' : `${g.inning} of ${GAME_INNINGS}`);
      set('.ll-runs', String(run.runs));
      set('.ll-called', `${calledCount(run)} of ${run.swings}`);
      return;
    }
    const count = targetCount(run);
    const items = [];
    for (let i = 0; i < count; i++) {
      const li = document.createElement('li');
      const ladder = run.mode === 'ladder';
      const label = ladder ? `${LADDER.rungs[i]}°` : SITUATIONS[CHECKLIST[i]].ask.split(':')[0];
      const tries = run.tries[i];
      const state = i < run.step ? 'done' : i === run.step && !run.over ? 'now' : 'todo';
      li.dataset.state = state;
      if (!ladder) li.append(Object.assign(document.createElement('i'), { textContent: state === 'done' ? '✓' : String(i + 1) }));
      li.append(Object.assign(document.createElement('span'), { textContent: label }));
      li.append(Object.assign(document.createElement('b'), { textContent: tries ? String(tries) : ladder ? '·' : '' }));
      items.push(li);
    }
    list.replaceChildren(...items);
  }

  /** The gauge: the fan of launch angles, the band asked for, and the swings taken at it. */
  drawGauge() {
    const canvas = this.gauge;
    fitCanvas(canvas);
    const ctx = canvas.getContext('2d');
    const { width: W, height: H } = canvas;
    if (!W || !H) return;
    const run = this.run;
    // The last swing, unless it cleared the target before this one (its line would be judged against the wrong band).
    const last = this.last && !(this.last.advanced && run.mode !== 'game') ? this.last.verdict : null;
    drawLaunchGauge(ctx, W, H, {
      band: run.over ? null : targetOf(run).band,
      grace: run.grace,
      marks: this.marks.slice(0, -1),
      last: last && { deg: last.launch, verdict: last.inside ? 'inside' : last.hit ? 'just' : 'miss' },
    });
    drew(canvas);
  }

  // ---- Panels and status ----

  showPanel(title, prompt, best = '') {
    this.panel.querySelector('.ll-panel-title').textContent = title;
    this.panel.querySelector('.ll-prompt').textContent = prompt;
    const bestEl = this.panel.querySelector('.ll-best');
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

/** A target in a word or two, for the line under a swing that cleared it: "Get on base", "Rung 3". */
function clearedName(target) {
  return target.id.startsWith('rung-') ? target.title.split(' of ')[0] : target.ask.split(':')[0];
}

/** The small "est." that marks a swing whose angle was estimated, not measured. */
function estTag() {
  return Object.assign(document.createElement('small'), { className: 'll-est', textContent: 'est.' });
}

function aspectOf() {
  return window.innerWidth / window.innerHeight;
}

/** Numbers each new drawing on a canvas (data-rev), so a test knows when it changed. */
function drew(canvas) {
  canvas.dataset.rev = String(Number(canvas.dataset.rev ?? 0) + 1);
}
