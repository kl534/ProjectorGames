// Mind the Kittens: a hitting drill on Batter Up's ballpark. Kittens have taken the field where the fielders would
// stand, and they set up differently for each ball: straight up, shifted to one side, infield in, outfield back or
// in. A raccoon sits in the hole the alignment leaves. Read the defence, and hit the ball where the kittens aren't.
//
// Each ball is hit off the pitching machine (or a tee) into the screen, and flown as it left the bat: exit speed,
// launch angle and spray, measured by the cameras as in Batting Practice. It is played out by Batter Up's defence
// against the kittens (mind-the-kittens-logic.js). A ball that runs into a kitten hit it; one that misses them all
// and stays fair found the hole (single, double, triple or home run), and one that runs into the raccoon bonks it. A drill is a set number of balls (10), picked at a level (Little League, High School, Pro).
//
// The screen: the ballpark in 3D on the left, from Batting Practice's fixed view behind home plate, with the kittens
// and the raccoon drawn over it. The kittens never move, and each is drawn as big as the ground it covers. After a
// swing a short replay sends the ball along its flight; it stops the moment the ball reaches a kitten (startled: minus
// points) or the raccoon (bonked: it squashes, spins and sees stars, and scores at once). On the right, a column (part of the picture: a ball that hits it counts): the ball and the alignment with
// what to do about it, how the last ball did and its numbers, a spray chart of the drill, and the drill's tally.
// Swings that were not measured (a ball only seen arriving, a click) are marked est. A click on the field sends a ball
// to come down where it was clicked.
//
// Nothing moves while players aim; hits are ignored until the result has been shown and the next alignment has been
// still a moment (readyAt).

import { COATS, kittenSvg, raccoonSvg, starsSvg } from './mind-the-kittens-art.js';
import {
  ALIGNMENTS, GAME_ID, MIND_THE_KITTENS_RULES as RULES, addSwing, aimAt, aimedFromHit, bestKey, currentBall, isDone,
  kittensFor, newDrill, outcomeLine, summary, swingFor, verdictWord,
} from './mind-the-kittens-logic.js';
import {
  SCENE, fieldView, groundAt, kittenSprites, raccoonSprite, replayMs, replayShapes,
} from './mind-the-kittens-scene.js';
import { makeCamera } from './fielders-choice-logic.js';
import { drawScene, fitCanvas } from './fielders-choice-art.js';
import { LEVELS, LEVEL_IDS, diamondOf } from './gap-shot-logic.js';
import { fenceShapes } from './gap-shot-scene.js';
import { chartLines, chartPoint } from './batting-practice-scene.js';
import { TIMING } from './batting-practice-logic.js';
import { sprayAngleText } from './around-the-world-logic.js';
import { mphText } from './format.js';
import { loadBestScore, saveBestScore } from './storage.js';
import { playBatCrack, playBonk, playCheer, playDing, playFanfare, playHiss, playRoar, playThud } from './sound.js';
import { ThrowCamera, renderGameStatus } from './throw-camera.js';

export { GAME_ID };

const DEG = Math.PI / 180;
const BURST_MS = 350;
const SPLAT_MS = 1200;
const FLOAT_MS = 900;
// The result is shown this long before the kittens set up for the next ball.
const RESULT_MS = 1100;
const PICK_RADIUS = 0.1; // fraction of the shorter screen side
const PICK_GRACE = 1.2; // a ball this many radii from a pick target's centre picks it
// The targets sit over the ballpark, which is the left part of the screen (the column takes the rest).
const LEVEL_SPOTS = [{ x: 0.13, y: 0.64 }, { x: 0.325, y: 0.64 }, { x: 0.52, y: 0.64 }];
const OVER_SPOTS = [{ x: 0.2, y: 0.66 }, { x: 0.45, y: 0.66 }];
const VERDICT_COLOURS = { hole: '#2fbf63', kitten: '#d8403f', foul: '#8d97b0', raccoon: '#f2b01e' };

export const MIND_THE_KITTENS_TEXT = {
  title: 'Mind the Kittens',
  rule: 'Hit it where the kittens aren’t.',
  pickLevel: 'Hit a ball at a level to start',
  levelLabel: (id) => LEVELS[id].name.toUpperCase(),
  again: 'AGAIN',
  levels: 'LEVELS',
  ready: 'Ready',
  ballOf: (n, balls) => `Ball ${n} of ${balls}`,
  allDone: (balls) => `All ${balls} balls`,
  over: 'Drill done!',
  result: (s, balls) => `${s.hits} of ${balls} found a hole · ${s.kittens} kitten${s.kittens === 1 ? '' : 's'} hit · `
    + `${s.raccoons} raccoon${s.raccoons === 1 ? '' : 's'} · ${s.points} point${Math.abs(s.points) === 1 ? '' : 's'}`,
  best: (best) => `Best at this level: ${best} points`,
  newBest: 'New best score!',
  points: (p) => (p > 0 ? `+${p}` : String(p)),
};

export class MindTheKittens {
  /**
   * @param {HTMLElement} root the game's screen element
   * @param {{balls?: number, random?: () => number}} [options]
   */
  constructor(root, { balls = RULES.balls, random = Math.random } = {}) {
    this.root = root;
    this.balls = balls;
    this.random = random;
    this.field = root.querySelector('.mk-field');
    this.scene = root.querySelector('.mk-scene');
    this.sprites = root.querySelector('.mk-sprites');
    this.panel = root.querySelector('.mk-panel');
    this.column = root.querySelector('.mk-column');
    this.lastEl = root.querySelector('.mk-last');
    this.chart = root.querySelector('.mk-chart');
    this.statusEl = root.querySelector('.game-status');

    this.token = 0; // increments when the game starts or stops, so stale timers can tell
    this.state = 'pick-level'; // 'pick-level' | 'playing' | 'over'
    this.phase = ''; // while playing: 'aiming' (a ball counts) | 'replay' | 'between'
    this.picks = []; // the targets on screen to pick from: {x, y, r, el, value}
    this.level = 'high';
    this.drill = newDrill(this.level, this.balls, this.random);
    this.kittens = kittensFor(LEVELS[this.level], 'straight');
    this.raccoon = null; // where the raccoon sits for this ball (feet), or null
    this.playing = -1; // the ball being played (0 first): its call stays up until the kittens set up for the next
    this.replay = null; // the swing being replayed: {swing, t0, revealed, drewFinal}
    this.shown = null; // the last swing whose result is shown
    this.best = 0;
    this.newBest = false;
    this.readyAt = Infinity;
    this.fences = new Map();
    this.kittenEls = new Map(); // a sprite for each kitten, by position
    this.raccoonEl = null;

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
    this.reset();
    this.showLevels();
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

  /** Enter / Space: start a drill at the level played last (or again, once one is done). */
  pressStart() {
    if (this.state !== 'playing') this.pickLevel(this.level);
  }

  /** R: a new drill at the same level. L: back to the level picker. */
  pressKey(key) {
    if (key === 'r') this.pickLevel(this.level);
    else if (key === 'l' && this.state !== 'pick-level') this.showLevels();
  }

  reset() {
    this.field.querySelectorAll('.fc-pick, .splat, .points-pop').forEach((el) => el.remove());
    this.picks = [];
    this.replay = null;
    this.shown = null;
    this.raccoon = null;
    this.readyAt = Infinity;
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
    const s = this.shown;
    d.level = this.level;
    d.ball = String(this.drill.swings.length);
    d.alignment = this.state === 'playing' ? this.drill.plan[this.playing]?.alignment ?? '' : '';
    d.points = String(summary(this.drill).points);
    d.verdict = s ? s.verdict : '';
    d.outcome = s ? s.outcome.id : '';
    d.kitten = s?.kitten ?? '';
    d.raccoon = s?.raccoon ? 'yes' : '';
    d.est = s && !s.measured ? 'yes' : '';
    d.launch = s ? (s.launch / DEG).toFixed(2) : '';
    d.spray = s ? (s.spray / DEG).toFixed(2) : '';
  }

  // ---- Picking ----

  showLevels() {
    this.replay = null;
    this.shown = null;
    this.raccoon = null;
    this.setState('pick-level');
    this.setPhase('');
    this.clearPicks();
    this.column.hidden = true;
    this.kittens = kittensFor(LEVELS[this.level], 'straight');
    this.drawStill();
    this.calmCritters();
    this.showPanel({ title: MIND_THE_KITTENS_TEXT.title, rule: MIND_THE_KITTENS_TEXT.rule, prompt: MIND_THE_KITTENS_TEXT.pickLevel });
    LEVEL_IDS.forEach((id, i) => this.addPick({ ...LEVEL_SPOTS[i], r: PICK_RADIUS * 1.15 }, id, MIND_THE_KITTENS_TEXT.levelLabel(id)));
    this.publish();
  }

  /** Starts a drill at a level. */
  pickLevel(level) {
    this.level = level;
    this.clearPicks();
    this.hidePanel();
    this.drill = newDrill(level, this.balls, this.random);
    this.best = loadBestScore(bestKey(level));
    this.newBest = false;
    this.shown = null;
    this.setState('playing');
    this.column.hidden = false;
    this.setUpBall();
  }

  addPick(spot, value, label) {
    const el = document.createElement('div');
    el.className = 'fc-pick mk-pick';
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
   * the top (`fromFlight`, with x or y off the screen), which is a swing too.
   * @param {{x:number, y:number, fromFlight?: boolean, launch?: object|null}} hit normalised screen coordinates
   * @param {'ball'|'mouse'} source
   * @param {number} time when the picture it landed on was on screen (performance.now())
   */
  hitAt(hit, source, time) {
    if (this.state === 'playing') {
      // One swing a ball: nothing while a replay is on, and nothing from before the picture was still.
      if (this.phase !== 'aiming' || time < this.readyAt) return;
      this.swing(source === 'mouse' ? this.aimClick(hit) : aimedFromHit(hit, aspectOf(), LEVELS[this.level]));
      return;
    }
    if (!this.picks.length || hit.fromFlight) return;
    const pick = this.pickAt(hit);
    if (!pick) {
      this.splat(hit, source);
      return;
    }
    playDing(2);
    if (pick.value === 'levels') this.showLevels();
    else this.pickLevel(pick.value === 'again' ? this.level : pick.value);
  }

  /** A click: on the field, a ball that comes down where it was clicked; elsewhere, an estimate as from a ball. */
  aimClick(point) {
    const level = LEVELS[this.level];
    const rect = this.scene.getBoundingClientRect();
    const spot = {
      x: (point.x * window.innerWidth - rect.left) / rect.width,
      y: (point.y * window.innerHeight - rect.top) / rect.height,
    };
    if (spot.x >= 0 && spot.x <= 1 && spot.y >= 0 && spot.y <= 1) {
      const ground = groundAt(spot, this.view(), rect.width / rect.height);
      if (ground && ground.y > 0) return aimAt(ground, level);
    }
    return aimedFromHit(point, aspectOf(), level);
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

  // ---- A drill ----

  /** The kittens set up for the next ball, and the raccoon sits in the hole; a moment later, a swing counts. */
  setUpBall() {
    const ball = currentBall(this.drill);
    this.playing = this.drill.swings.length;
    this.kittens = kittensFor(LEVELS[this.level], ball.alignment);
    this.raccoon = ball.raccoon;
    this.replay = null;
    this.renderColumn();
    this.drawStill();
    this.calmCritters();
    const wait = this.camera.mouseOnly ? 0 : TIMING.readyMs;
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

  /** A swing: played against the kittens, and replayed. */
  swing(aimed) {
    const ball = currentBall(this.drill);
    const swing = swingFor(aimed, LEVELS[this.level], ball.alignment, ball.raccoon);
    this.drill = addSwing(this.drill, swing);
    this.replay = { swing, t0: performance.now(), revealed: false, drewFinal: false };
    this.readyAt = Infinity;
    this.setPhase('replay');
    playBatCrack();
    this.publish();
  }

  /** Once a frame while a replay is on. */
  update(now) {
    const play = this.replay;
    if (!play) return;
    const { swing } = play;
    const ms = now - play.t0;
    const over = ms >= replayMs(swing);
    if (!over || !play.drewFinal) {
      play.drewFinal = over;
      this.drawField((view) => replayShapes(swing, ms, view, diamondOf(LEVELS[this.level])));
    }
    if (over && !play.revealed) this.reveal(play);
    if (ms >= replayMs(swing) + SCENE.markerMs) {
      this.replay = null;
      this.setPhase('between');
      if (isDone(this.drill)) this.later(RESULT_MS, () => this.endDrill());
      else this.later(RESULT_MS, () => this.state === 'playing' && this.setUpBall());
    }
  }

  /**
   * The play is over (the ball has reached a kitten or the raccoon, if it did): the result, the numbers, the tally.
   */
  reveal(play) {
    play.revealed = true;
    const { swing } = play;
    this.shown = swing;
    this.renderColumn();
    this.publish();
    if (swing.verdict === 'kitten') this.startle(swing.kitten);
    const where = this.spriteCentre(swing);
    if (swing.raccoon) {
      this.bonk();
      if (where) this.floatText(`BONK! ${MIND_THE_KITTENS_TEXT.points(swing.points)}`, where, 'bonk');
      playCheer();
      return;
    }
    if (where) this.floatText(MIND_THE_KITTENS_TEXT.points(swing.points), where, swing.verdict);
    if (swing.verdict === 'hole') (swing.outcome.id === 'homer' ? playRoar : playCheer)();
    else if (swing.verdict === 'foul') playThud();
  }

  /** The kitten the ball reached: startled, and it hisses. */
  startle(id) {
    const el = this.kittenEls.get(id);
    if (!el) return;
    el.innerHTML = kittenSvg(el.coat, { startled: true });
    el.classList.add('hit');
    playHiss();
  }

  /** The raccoon, right on the nose: dizzy, it squashes, springs up spinning and sees stars. */
  bonk() {
    const el = this.raccoonEl;
    el.querySelector('.mk-raccoon-body').innerHTML = raccoonSvg({ dizzy: true });
    el.classList.remove('bonked');
    void el.offsetWidth; // so the animation starts again
    el.classList.add('bonked');
    playBonk();
  }

  /** Every kitten crouched ready, and the raccoon grinning: before each ball. */
  calmCritters() {
    for (const el of this.kittenEls.values()) {
      el.innerHTML = kittenSvg(el.coat);
      el.classList.remove('hit');
    }
    if (this.raccoonEl) {
      this.raccoonEl.querySelector('.mk-raccoon-body').innerHTML = raccoonSvg();
      this.raccoonEl.classList.remove('bonked');
    }
  }

  endDrill() {
    this.setState('over');
    this.setPhase('');
    const s = summary(this.drill);
    const isBest = !this.camera.mouseOnly && s.points > 0 && s.points > this.best;
    if (isBest) {
      this.best = s.points;
      saveBestScore(bestKey(this.level), s.points);
    }
    this.newBest = isBest;
    playFanfare();
    this.renderColumn();
    this.showPanel({
      title: MIND_THE_KITTENS_TEXT.over,
      result: MIND_THE_KITTENS_TEXT.result(s, this.drill.balls),
      best: isBest ? MIND_THE_KITTENS_TEXT.newBest : this.best ? MIND_THE_KITTENS_TEXT.best(this.best) : '',
    });
    this.panel.classList.toggle('new-best', isBest);
    this.addPick({ ...OVER_SPOTS[0], r: PICK_RADIUS }, 'again', MIND_THE_KITTENS_TEXT.again);
    this.addPick({ ...OVER_SPOTS[1], r: PICK_RADIUS }, 'levels', MIND_THE_KITTENS_TEXT.levels);
    this.publish();
  }

  /** Runs `fn` after `ms`, unless the game has been left or restarted meanwhile. */
  later(ms, fn) {
    const token = this.token;
    setTimeout(() => {
      if (token === this.token) fn();
    }, Math.max(0, ms));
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

  /** The fixed view of the level's field, for the scene canvas as it is now. */
  view() {
    const aspect = this.scene.width / this.scene.height || 1;
    return fieldView(LEVELS[this.level], aspect);
  }

  fenceOf(level) {
    if (!this.fences.has(level.id)) this.fences.set(level.id, fenceShapes(level));
    return this.fences.get(level.id);
  }

  /**
   * Draws the ballpark from the fixed view (no players: the kittens are drawn over it), with the shapes `extra`
   * gives for that view, and places the kittens and the raccoon over it.
   */
  drawField(extra) {
    const level = LEVELS[this.level];
    fitCanvas(this.scene);
    const aspect = this.scene.width / this.scene.height || 1;
    const view = fieldView(level, aspect);
    const camera = makeCamera(view, aspect);
    drawScene(this.scene.getContext('2d'), camera, {
      figures: [],
      diamond: diamondOf(level),
      crowd: { mood: 'still', since: 0 },
      board: { runs: [0], inning: 1, innings: 1, outs: 0 },
      now: performance.now(),
      shapes: [...this.fenceOf(level), ...extra(view)],
    });
    drew(this.scene);
    this.placeSprites(camera, view);
  }

  /** The still picture: the park, and the kittens standing where they are set up. */
  drawStill() {
    this.drawField(() => []);
  }

  /** The kittens and the raccoon, placed over the picture where they stand, each as big as the ground it covers. */
  placeSprites(camera, view) {
    const sprites = kittenSprites(this.kittens, camera, view);
    const ids = Object.keys(this.kittens);
    for (const [i, id] of ids.entries()) {
      let el = this.kittenEls.get(id);
      if (!el) {
        el = document.createElement('div');
        el.className = 'mk-kitten';
        el.dataset.id = id;
        el.coat = COATS[i % COATS.length];
        el.innerHTML = kittenSvg(el.coat);
        this.sprites.append(el);
        this.kittenEls.set(id, el);
      }
      const s = sprites[id];
      el.hidden = !s;
      if (s) setSprite(el, s);
    }
    if (!this.raccoonEl) {
      this.raccoonEl = document.createElement('div');
      this.raccoonEl.className = 'mk-raccoon';
      this.raccoonEl.innerHTML = `<div class="mk-raccoon-body">${raccoonSvg()}</div><div class="mk-stars">${starsSvg()}</div>`;
      this.sprites.append(this.raccoonEl);
    }
    const r = this.raccoon ? raccoonSprite(this.raccoon, LEVELS[this.level], camera, view) : null;
    this.raccoonEl.hidden = !r;
    if (r) setSprite(this.raccoonEl, r);
  }

  /** Where on the screen to float a swing's points: over the kitten that was hit, the raccoon, or where it came down. */
  spriteCentre(swing) {
    const el = swing.verdict === 'kitten' ? this.kittenEls.get(swing.kitten) : swing.raccoon ? this.raccoonEl : null;
    let box;
    if (el && !el.hidden) box = el.getBoundingClientRect();
    else {
      const aspect = this.scene.width / this.scene.height || 1;
      const p = makeCamera(fieldView(LEVELS[this.level], aspect), aspect).project({ ...swing.marker, z: 0 });
      if (!p) return null;
      const rect = this.scene.getBoundingClientRect();
      return { x: (rect.left + p.x * rect.width) / window.innerWidth, y: (rect.top + p.y * rect.height) / window.innerHeight };
    }
    return { x: (box.left + box.width / 2) / window.innerWidth, y: box.top / window.innerHeight };
  }

  floatText(text, where, verdict) {
    const el = document.createElement('div');
    el.className = 'points-pop mk-float';
    el.dataset.verdict = verdict;
    el.style.left = `${where.x * 100}%`;
    el.style.top = `${where.y * 100}%`;
    el.textContent = text;
    this.field.append(el);
    setTimeout(() => el.remove(), FLOAT_MS);
  }

  /** After the window changes size: draw the still picture again. */
  redraw() {
    if (!this.root.classList.contains('active')) return;
    if (!this.replay) this.drawStill();
    if (!this.column.hidden) this.drawChart();
  }

  // ---- The column ----

  renderColumn() {
    const set = (selector, value) => {
      this.root.querySelector(selector).textContent = value;
    };
    // The ball being played, until the kittens set up for the next one.
    const balls = this.drill.balls;
    const ball = this.state === 'playing' ? this.drill.plan[this.playing] : null;
    const alignment = ball ? ALIGNMENTS[ball.alignment] : null;
    set('.mk-ball-no', ball ? MIND_THE_KITTENS_TEXT.ballOf(this.playing + 1, balls) : MIND_THE_KITTENS_TEXT.allDone(balls));
    set('.mk-alignment', alignment ? alignment.name : '');
    set('.mk-cue', alignment ? alignment.cue : '');

    const s = this.shown;
    this.lastEl.dataset.verdict = s ? (s.raccoon ? 'raccoon' : s.verdict) : '';
    set('.mk-verdict', s ? verdictWord(s) : MIND_THE_KITTENS_TEXT.ready);
    set('.mk-outcome', s ? `${outcomeLine(s)} · ${MIND_THE_KITTENS_TEXT.points(s.points)}` : '');
    const est = (el, yes) => {
      if (yes) el.append(Object.assign(document.createElement('small'), { className: 'mk-est', textContent: 'est.' }));
    };
    const metric = (selector, value, isEst) => {
      const el = this.root.querySelector(selector);
      el.textContent = value;
      est(el, isEst);
    };
    const unmeasured = Boolean(s && !s.measured);
    metric('.mk-ev dd', s && s.mph !== null ? mphText(s.mph) : '—', false);
    metric('.mk-launch dd', s ? `${Math.round(s.launch / DEG)}°` : '—', unmeasured);
    metric('.mk-spray dd', s ? sprayAngleText(s.spray / DEG) : '—', unmeasured);
    metric('.mk-distance dd', s ? `${Math.round(s.carry)} ft` : '—', unmeasured);

    const t = summary(this.drill);
    const dash = (v, fn) => (v === null ? '—' : fn(v));
    set('.mk-hits', `${t.hits} / ${t.swings}`);
    set('.mk-kittens', String(t.kittens));
    set('.mk-raccoons', String(t.raccoons));
    set('.mk-points', String(t.points));
    set('.mk-avg', dash(t.avgMph, mphText));
    set('.mk-hard', dash(t.hardHitPct, (v) => `${v}%`));
    this.drawChart();
  }

  /** The spray chart from above: the fence and lines, the kittens and raccoon of this ball, and every ball so far. */
  drawChart() {
    const canvas = this.chart;
    fitCanvas(canvas);
    const ctx = canvas.getContext('2d');
    const { width: W, height: H } = canvas;
    if (!W || !H) return;
    const level = LEVELS[this.level];
    const at = (p) => [p.x * W, p.y * H];
    const path = (points) => points.forEach((p, i) => (i ? ctx.lineTo(...at(p)) : ctx.moveTo(...at(p))));
    ctx.clearRect(0, 0, W, H);
    const lines = chartLines(level);
    ctx.beginPath();
    path([...lines.foulLeft.slice(0, 1), ...lines.fence, ...lines.foulRight.slice(0, 1)]);
    ctx.closePath();
    ctx.fillStyle = '#1d4a33';
    ctx.fill();
    ctx.beginPath();
    path(['home', 'first', 'second', 'third'].map((b) => chartPoint(diamondOf(level).bases[b], level)));
    ctx.closePath();
    ctx.fillStyle = '#6b4a2b';
    ctx.fill();
    ctx.lineWidth = Math.max(2, W * 0.008);
    ctx.strokeStyle = '#c8c8c8';
    for (const line of [lines.foulLeft, lines.foulRight]) {
      ctx.beginPath();
      path(line);
      ctx.stroke();
    }
    ctx.strokeStyle = '#e0a72a';
    ctx.lineWidth = Math.max(3, W * 0.012);
    ctx.beginPath();
    path(lines.fence);
    ctx.stroke();
    const dot = (p, r, fill, stroke) => {
      const [x, y] = at(chartPoint(p, level));
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      if (stroke) {
        ctx.lineWidth = Math.max(2, W * 0.006);
        ctx.strokeStyle = stroke;
        ctx.stroke();
      }
    };
    // This ball's kittens (the catcher stays behind the plate) and raccoon.
    if (this.state === 'playing') {
      // Each kitten as the ground it covers.
      for (const k of Object.values(this.kittens)) {
        const [x, y] = at(chartPoint(k.spot, level));
        const [x1] = at(chartPoint({ x: k.spot.x + k.r, y: k.spot.y }, level));
        const [, y1] = at(chartPoint({ x: k.spot.x, y: k.spot.y + k.r }, level));
        ctx.beginPath();
        ctx.ellipse(x, y, Math.abs(x1 - x), Math.abs(y1 - y), 0, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(224, 138, 60, 0.55)';
        ctx.fill();
        ctx.lineWidth = Math.max(1.5, W * 0.004);
        ctx.strokeStyle = '#e08a3c';
        ctx.stroke();
      }
      if (this.raccoon) dot(this.raccoon, W * 0.022, '#9aa0ab', '#10131a');
    }
    // Every swing so far, but not one still in its replay.
    const all = this.drill.swings;
    const swings = this.replay && !this.replay.revealed ? all.slice(0, -1) : all;
    swings.forEach((w, i) => {
      const colour = VERDICT_COLOURS[w.raccoon ? 'raccoon' : w.verdict];
      dot(w.marker, W * 0.016, colour, i === swings.length - 1 ? '#f0f0f0' : '#10131a');
    });
    drew(canvas);
  }

  // ---- Panels and status ----

  showPanel({ title, rule = '', result = '', best = '', prompt = '' }) {
    const set = (selector, text) => {
      const el = this.panel.querySelector(selector);
      el.textContent = text;
      el.hidden = !text;
    };
    set('.mk-title', title);
    set('.mk-rule', rule);
    set('.mk-result', result);
    set('.mk-best', best);
    set('.mk-prompt', prompt);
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

/** Places a sprite's element: feet at its spot, its width and height shares of the picture's. */
function setSprite(el, s) {
  el.style.left = `${s.x * 100}%`;
  el.style.top = `${s.y * 100}%`;
  el.style.width = `${s.w * 100}%`;
  el.style.height = `${s.h * 100}%`;
}

function aspectOf() {
  return window.innerWidth / window.innerHeight;
}

/** Numbers each new drawing on a canvas (data-rev), so a test (or anything copying it) knows when it changed. */
function drew(canvas) {
  canvas.dataset.rev = String(Number(canvas.dataset.rev ?? 0) + 1);
}
