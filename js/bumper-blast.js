// Bumper Blast: a pinball game for kids that rewards a good swing. Seen from just behind the batter, each ball hit
// into the net flies on into a cartoon 3D world, away from the players, at the angle, spray and speed it left the bat:
// past floating bumpers with faces, posts, trampolines, rings, stars, the multiball star and the jackpot in the back
// wall. It bounces around racking up points (and a combo multiplier) until it comes to rest in one of the scoring zones
// on the ground, which adds its own points.
// Ten swings make a game; the best is kept for each world. Pick a world (Candy Carnival, Space Bounce, Ocean
// Party) by hitting it.
//
// A hit with a measured launch (both cameras followed it off the bat) flies as it left; anything else (a click, a
// ball only seen arriving) is sent towards the spot it hit (est.). The picture stays still
// while players aim; hits are ignored until the last swing has played out and the picture is still (readyAt).
//
// Rules and worlds are in bumper-blast-logic.js, the physics in bumper-blast-physics.js (both no browser code,
// unit tested), the 3D picture in bumper-blast-models.js (no browser code, unit tested) and bumper-blast-gl.js (WebGL 2),
// with the points and big words drawn over it by bumper-blast-art.js, which also has a flat 2D picture for a browser
// without WebGL 2.

import { loadBestScore, saveBestScore } from './storage.js';
import {
  playBatCrack, playBoing, playBonk, playCheer, playCoin, playDing, playFanfare, playFirework, playLevelClear, playThud,
} from './sound.js';
import {
  BUMPER_BLAST_RULES, GAME_ID, WORLDS, WORLD_IDS, addSwing, ballsLeft, bestKey, launchFor, newGame, starsFor, swingWord,
} from './bumper-blast-logic.js';
import { playSwing, stateAt } from './bumper-blast-physics.js';
import { canvasView, drawBackdrop, drawOverlay, drawPlay, paintTexture } from './bumper-blast-art.js';
import { BumperRenderer } from './bumper-blast-gl.js';
import { sceneFor } from './bumper-blast-models.js';
import { ThrowCamera, renderGameStatus } from './throw-camera.js';

export { GAME_ID };

const BURST_MS = 350;
const SPLAT_MS = 1200;
const PICK_RADIUS = 0.13; // fraction of the shorter screen side
const PICK_GRACE = 1.2; // a hit this many radii from a pick's centre picks it
const WORLD_SPOTS = [{ x: 0.25, y: 0.55 }, { x: 0.5, y: 0.55 }, { x: 0.75, y: 0.55 }];
const END_SPOTS = [{ x: 0.35, y: 0.66 }, { x: 0.65, y: 0.66 }];
// The big word stays up this long after the last ball has come to rest.
const WORD_MS = 1300;
// After the picture is still, a hit counts only this much later (the cameras see the screen late).
const READY_MS = 300;

export const BUMPER_BLAST_TEXT = {
  title: 'Bumper Blast',
  pickWorld: 'Hit a ball at a world to start!',
  worldLabel: (id) => WORLDS[id].name.toUpperCase(),
  swing: 'Swing away!',
  over: 'What a game!',
  again: 'PLAY AGAIN',
  change: 'NEW WORLD',
  newBest: 'NEW HIGH SCORE!',
  best: (score) => `High score: ${score.toLocaleString('en-US')}`,
};

export class BumperBlast {
  /**
   * @param {HTMLElement} root the game's screen element
   * @param {{balls?: number}} [options] how many swings a game has
   */
  constructor(root, { balls = BUMPER_BLAST_RULES.balls } = {}) {
    this.root = root;
    this.swings = balls;
    this.scene = root.querySelector('.bz-scene');
    this.overlay = root.querySelector('.bz-overlay');
    this.renderer = null; // the WebGL renderer, made the first time the world is drawn (null after it failed)
    this.flat = false; // drawing the flat 2D picture instead, without WebGL 2
    this.field = root.querySelector('.bz-field');
    this.hud = root.querySelector('.bz-hud');
    this.scoreEl = root.querySelector('.bz-score b');
    this.ballsEl = root.querySelector('.bz-balls');
    this.bestEl = root.querySelector('.bz-best');
    this.comboEl = root.querySelector('.bz-combo');
    this.swingEl = root.querySelector('.bz-swing');
    this.panel = root.querySelector('.bz-panel');
    this.statusEl = root.querySelector('.game-status');

    this.token = 0; // increments when the game starts or stops, so stale timers can tell
    this.state = 'pick-world'; // 'pick-world' | 'playing' | 'over'
    this.phase = ''; // while playing: 'aiming' | 'play' | 'between'
    this.picks = [];
    this.world = 'candy';
    this.game = newGame(this.world, this.swings);
    this.best = 0;
    this.newBest = false;
    this.play = null; // the swing being shown: {play, t0, launch, heard, word}
    this.lastLaunch = null; // how the last swing left the bat
    this.backdrop = null; // {canvas, world, W, H}
    this.readyAt = 0;
    this.balls = 0; // balls the camera saw hit the screen, since the game was opened

    this.camera = new ThrowCamera(root, {
      onHit: (hit) => this.hitAt(hit, 'ball', hit.time),
      onNote: () => this.updateStatus(),
      // A ball topped into the floor or popped over the screen is a swing too, and how it left the bat is measured.
      flightHits: true,
      launch: true,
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
    this.showWorlds();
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

  /** Enter / Space: start (again) in the world played last. */
  pressStart() {
    if (this.state !== 'playing') this.pickWorld(this.world);
  }

  /** R: a new game in the same world. L: back to the world picker. */
  pressKey(key) {
    if (key === 'r') this.pickWorld(this.world);
    else if (key === 'l' && this.state !== 'pick-world') this.showWorlds();
  }

  reset() {
    this.field.querySelectorAll('.bz-pick, .splat').forEach((el) => el.remove());
    this.picks = [];
    this.play = null;
    this.game = newGame(this.world, this.swings);
    this.hud.hidden = true;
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
    d.world = this.world;
    d.balls = String(this.balls);
    d.swings = String(this.game.swings.length);
    d.score = String(this.game.score);
    d.last = this.game.swings.length ? String(this.game.swings[this.game.swings.length - 1]) : '';
    const launch = this.lastLaunch;
    d.launch = launch ? launch.angle.toFixed(2) : '';
    d.azimuth = launch ? launch.azimuth.toFixed(2) : '';
    d.mph = launch ? launch.mph.toFixed(1) : '';
    d.est = launch && !launch.measured ? 'yes' : '';
  }

  // ---- Picking a world, and the end of a game ----

  showWorlds() {
    this.play = null;
    this.setState('pick-world');
    this.setPhase('');
    this.clearPicks();
    this.hud.hidden = true;
    this.drawStill();
    this.showPanel(BUMPER_BLAST_TEXT.title, BUMPER_BLAST_TEXT.pickWorld);
    WORLD_IDS.forEach((id, i) => this.addPick({ ...WORLD_SPOTS[i], r: PICK_RADIUS }, id, BUMPER_BLAST_TEXT.worldLabel(id)));
    this.publish();
  }

  /** Starts a game in a world. */
  pickWorld(world) {
    this.world = world;
    this.clearPicks();
    this.hidePanel();
    this.game = newGame(world, this.swings);
    this.best = loadBestScore(bestKey(world));
    this.newBest = false;
    this.play = null;
    this.lastLaunch = null;
    this.setState('playing');
    this.hud.hidden = false;
    this.renderHud(null);
    this.swingEl.textContent = BUMPER_BLAST_TEXT.swing;
    this.drawStill();
    this.getReady();
  }

  showEnd() {
    this.setState('over');
    this.setPhase('');
    this.hud.hidden = true; // the panel has the score
    const { score } = this.game;
    // Scores made with taps alone (no cameras) aren't kept.
    if (!this.camera.mouseOnly && score > this.best) {
      this.best = score;
      this.newBest = true;
      saveBestScore(bestKey(this.world), score);
    }
    const stars = '★'.repeat(starsFor(score)) + '☆'.repeat(3 - starsFor(score));
    this.showPanel(BUMPER_BLAST_TEXT.over, '', {
      result: `${score.toLocaleString('en-US')} points`,
      stars,
      best: this.newBest ? BUMPER_BLAST_TEXT.newBest : BUMPER_BLAST_TEXT.best(this.best),
    });
    this.panel.classList.toggle('new-best', this.newBest);
    this.addPick({ ...END_SPOTS[0], r: PICK_RADIUS * 0.85 }, 'again', BUMPER_BLAST_TEXT.again);
    this.addPick({ ...END_SPOTS[1], r: PICK_RADIUS * 0.85 }, 'change', BUMPER_BLAST_TEXT.change);
    if (this.newBest) playFanfare();
    else playLevelClear();
    this.publish();
  }

  addPick(spot, value, label) {
    const el = document.createElement('div');
    el.className = 'fc-pick bz-pick';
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
   * A ball (or a click) hit the screen, or flew at it and went into the floor or over the top (`fromFlight`).
   * @param {{x:number, y:number, fromFlight?: boolean}} hit
   * @param {'ball'|'mouse'} source
   * @param {number} time when the picture it landed on was on screen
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
    if (pick.value === 'again') this.pickWorld(this.world);
    else if (pick.value === 'change') this.showWorlds();
    else this.pickWorld(pick.value);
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

  // ---- A game ----

  /** The picture is still: a moment later, a swing can be taken. */
  getReady() {
    const wait = this.camera.mouseOnly ? 0 : READY_MS;
    this.readyAt = performance.now() + wait;
    this.setPhase(wait ? 'between' : 'aiming');
    this.publish();
    if (!wait) return;
    const token = this.token;
    setTimeout(() => {
      if (token !== this.token || this.state !== 'playing' || this.phase !== 'between' || this.play) return;
      this.setPhase('aiming');
      this.publish();
    }, wait);
  }

  /** A swing: the ball flies on into the world, and the whole play is worked out at once. */
  swing(hit) {
    const launch = launchFor(hit, window.innerWidth / window.innerHeight);
    const play = playSwing(launch, WORLDS[this.world]);
    this.lastLaunch = launch;
    this.play = { play, t0: performance.now(), launch, heard: 0, word: swingWord(play.score), multiplier: 1 };
    this.setPhase('play');
    const est = launch.measured ? '' : ' (est.)';
    const spray = Math.round(launch.azimuth);
    const side = spray === 0 ? '' : ` · ${Math.abs(spray)}° ${spray > 0 ? 'R' : 'L'}`;
    this.swingEl.textContent = `${Math.round(launch.mph)} mph · ${Math.round(launch.angle)}°${side}${est}`;
    playBatCrack();
    this.publish();
  }

  /** Once a frame while a swing plays. */
  update(now) {
    const show = this.play;
    if (!show) return;
    const ms = now - show.t0;
    const { play } = show;
    // The sounds of everything that happened since the last frame (one of each kind a frame, so a crowd isn't a roar).
    const kinds = new Set();
    while (show.heard < play.events.length && play.events[show.heard].t <= ms) {
      const event = play.events[show.heard++];
      if (kinds.has(event.kind)) continue;
      kinds.add(event.kind);
      soundOf(event);
      if (event.multiplier > show.multiplier && event.kind !== 'bonus') {
        show.multiplier = event.multiplier;
        playCoin(true);
      }
    }
    const state = stateAt(play, Math.min(ms, play.durationMs));
    this.renderHud(state);
    this.draw(show, ms, state);
    if (ms >= play.durationMs + WORD_MS) this.finishSwing();
  }

  /** The swing has played out: its points are added, and the next can be taken (or the game is over). */
  finishSwing() {
    const { play } = this.play;
    this.game = addSwing(this.game, play.score);
    this.play = null;
    this.renderHud(null);
    this.drawStill();
    if (this.game.over) {
      this.showEnd();
      return;
    }
    this.getReady();
  }

  // ---- Drawing ----

  startLoop() {
    const token = this.token;
    const tick = () => {
      if (token !== this.token) return;
      if (this.play) this.update(performance.now());
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  /** The backdrop for the world and canvas size, painted once. */
  backdropFor(world, c) {
    const b = this.backdrop;
    if (b && b.world === world.id && b.W === c.W && b.H === c.H) return b.canvas;
    const canvas = document.createElement('canvas');
    canvas.width = c.W;
    canvas.height = c.H;
    drawBackdrop(canvas.getContext('2d'), world, c);
    this.backdrop = { canvas, world: world.id, W: c.W, H: c.H };
    return canvas;
  }

  /** Sizes the canvas to the screen, and gives the view for it. */
  fit() {
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    const W = Math.max(1, Math.round(this.scene.clientWidth * dpr));
    const H = Math.max(1, Math.round(this.scene.clientHeight * dpr));
    for (const canvas of [this.scene, this.overlay]) {
      if (canvas.width !== W || canvas.height !== H) {
        canvas.width = W;
        canvas.height = H;
      }
    }
    return canvasView(W, H);
  }

  /** The WebGL renderer, made the first time it is needed; null without WebGL 2 (the flat picture is drawn instead). */
  glRenderer() {
    if (this.renderer || this.flat) return this.renderer;
    try {
      this.renderer = new BumperRenderer(this.scene, (name, worldId) => paintTexture(name, WORLDS[worldId]));
    } catch (error) {
      console.warn('Bumper Blast: no WebGL 2, drawing flat', error);
      this.flat = true;
    }
    return this.renderer;
  }

  draw(show, ms, state) {
    const world = WORLDS[this.world];
    const c = this.fit();
    const frame = {
      state,
      play: show ? show.play : null,
      ms: show ? ms : Infinity,
      endMs: show ? ms - show.play.durationMs : -1,
      word: show ? show.word : '',
    };
    const renderer = this.glRenderer();
    this.scene.dataset.renderer = renderer ? 'gl' : 'flat';
    if (renderer) {
      renderer.draw(sceneFor(world, c.W / c.H, frame), world.id);
      drawOverlay(this.overlay.getContext('2d'), c, frame);
    } else {
      const ctx = this.scene.getContext('2d');
      ctx.drawImage(this.backdropFor(world, c), 0, 0);
      drawPlay(ctx, world, c, frame);
    }
    this.scene.dataset.rev = String(Number(this.scene.dataset.rev ?? 0) + 1);
  }

  /** The world with nothing moving: what is shown while players aim. */
  drawStill() {
    this.draw(null, 0, null);
  }

  redraw() {
    if (!this.root.classList.contains('active') || this.play) return;
    this.drawStill();
  }

  // ---- The score bar ----

  /** The score (with the swing being played counted as it goes), the balls left, the best, the combo. */
  renderHud(state) {
    const live = state ? state.score : 0;
    this.scoreEl.textContent = (this.game.score + live).toLocaleString('en-US');
    const left = ballsLeft(this.game) - (this.play ? 1 : 0);
    const balls = `${left}/${this.game.balls}`;
    if (this.ballsEl.dataset.left !== balls) {
      this.ballsEl.dataset.left = balls;
      this.ballsEl.replaceChildren(...Array.from({ length: this.game.balls }, (_, i) => {
        const el = document.createElement('i');
        if (i >= left) el.className = 'used';
        return el;
      }));
    }
    this.bestEl.textContent = BUMPER_BLAST_TEXT.best(this.best);
    const multiplier = state ? state.multiplier : 1;
    this.comboEl.textContent = multiplier > 1 ? `COMBO x${multiplier}` : '';
    this.comboEl.dataset.level = String(multiplier);
  }

  // ---- Panels and status ----

  showPanel(title, prompt, { result = '', stars = '', best = '' } = {}) {
    this.panel.querySelector('.bz-title').textContent = title;
    this.panel.querySelector('.bz-prompt').textContent = prompt;
    const set = (selector, text) => {
      const el = this.panel.querySelector(selector);
      el.textContent = text;
      el.hidden = !text;
    };
    set('.bz-result', result);
    set('.bz-stars', stars);
    set('.bz-high', best);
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

/** The sound of something happening in a swing. */
function soundOf(event) {
  switch (event.kind) {
    case 'bumper': playBonk(); break;
    case 'pad': playBoing(); break;
    case 'ring': playCoin(); break;
    case 'star': playDing(2); break;
    case 'jackpot': playFanfare(); playCheer(); break;
    case 'multiball': playFirework(); break;
    case 'post': playBonk(); break;
    case 'zone': if (event.points >= 1000) playCheer(); else playDing(event.points >= 250 ? 1 : 0); break;
    case 'wall': if (event.speed > 10) playThud(); break;
    default: break;
  }
}
