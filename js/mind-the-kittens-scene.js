// Mind the Kittens' picture, kept free of the browser so it can be unit-tested: Batting Practice's fixed view of the
// ballpark, where the kittens and the raccoon stand on it and how big they are (exactly as wide and tall as the
// ground they cover, so a ball the picture shows going into one went into it), the replay itself (the ball, its trail and where it came down, as shapes for fielders-choice-art.js's `drawScene`),
// and the point on the field a click on the picture shows.
//
// Field positions are in feet as in gap-shot-logic.js. A replay's time is milliseconds since the swing; the play's
// own time (the plan's) is seconds.

import { ballShape } from './fielders-choice-models.js';
import { ballShapes, markerShapes } from './gap-shot-scene.js';
import { fieldView } from './batting-practice-scene.js';
import { raccoonSize } from './mind-the-kittens-logic.js';

export { fieldView };

/**
 * @typedef {import('./fielders-choice-logic.js').View} View
 * @typedef {import('./mind-the-kittens-logic.js').Swing} Swing
 * @typedef {import('./mind-the-kittens-logic.js').Kittens} Kittens
 * @typedef {import('./gap-shot-logic.js').Level} Level
 * @typedef {{x:number, y:number, w:number, h:number}} Sprite where a sprite's feet are on the picture (0–1 across and
 *   down it), and its width and height (shares of the picture's width and height)
 */

export const SCENE = {
  // The replay plays the play this many times as fast, but takes no less and no more than these (ms)…
  speedUp: 2,
  replayMinMs: 700,
  replayMaxMs: 2200,
  // …then the marker where it came down shows this long before the picture is left still.
  markerMs: 400,
  trailPoints: 60,
};

/** How long a swing's replay takes (ms), not counting the moment with the marker. */
export function replayMs(swing) {
  return Math.min(SCENE.replayMaxMs, Math.max(SCENE.replayMinMs, (swing.endT * 1000) / SCENE.speedUp));
}

/** The play's time (seconds) `ms` into a swing's replay: it stops at the end. */
export function playTime(swing, ms) {
  return Math.min(swing.endT, (Math.max(0, ms) / replayMs(swing)) * swing.endT);
}

/**
 * Where something standing at `at` (feet) is on the picture, `r` feet either side of it (across the line of sight)
 * and `h` feet tall.
 */
function spriteAt(camera, eye, at, r, h) {
  const base = camera.project({ x: at.x, y: at.y, z: 0 });
  const top = camera.project({ x: at.x, y: at.y, z: h });
  const away = Math.hypot(at.x - eye.x, at.y - eye.y) || 1;
  const across = { x: (at.y - eye.y) / away, y: -(at.x - eye.x) / away };
  const left = camera.project({ x: at.x - across.x * r, y: at.y - across.y * r, z: 0 });
  const right = camera.project({ x: at.x + across.x * r, y: at.y + across.y * r, z: 0 });
  if (!base || !top || !left || !right) return null;
  return { x: base.x, y: base.y, w: Math.abs(right.x - left.x), h: base.y - top.y };
}

/**
 * Where each kitten stands on the picture, and how big it is: as wide as the ground it covers and as tall as it is.
 * @param {Kittens} kittens
 * @param {View} view
 * @returns {Record<string, Sprite>}
 */
export function kittenSprites(kittens, camera, view) {
  const out = {};
  for (const [id, k] of Object.entries(kittens)) {
    const sprite = spriteAt(camera, view.eye, k.spot, k.r, k.h);
    if (sprite) out[id] = sprite;
  }
  return out;
}

/**
 * Where the raccoon is on the picture, as big as the ground it covers.
 * @param {{x:number, y:number}} spot
 * @param {Level} level
 * @param {View} view
 */
export function raccoonSprite(spot, level, camera, view) {
  const { r, h } = raccoonSize(level);
  return spriteAt(camera, view.eye, spot, r, h);
}

/**
 * What a replay shows `ms` in, besides the park: the ball (bigger the further it is from the eye, so it can be seen),
 * its shadow and the trail it has left, and once the play is over the marker where it came down or what it hit.
 * @param {Swing} swing
 * @param {number} ms
 * @param {View} view
 * @param {import('./fielders-choice-logic.js').Diamond} [diamond]
 */
export function replayShapes(swing, ms, view, diamond) {
  const eye = view.eye;
  const t = playTime(swing, ms);
  const over = ms >= replayMs(swing);
  const shapes = [];
  const upTo = Math.ceil((t / swing.endT) * SCENE.trailPoints);
  for (let i = 0; i < upTo; i++) {
    const p = swing.ball((i / SCENE.trailPoints) * swing.endT);
    const distance = Math.hypot(p.x - eye.x, p.y - eye.y, p.z - eye.z);
    const r = Math.max(0.3, 0.0035 * distance);
    shapes.push({ ...ballShape(p, r), colour: [0.95, 0.92, 0.8, over ? 0.45 : 0.25 + 0.5 * (i / SCENE.trailPoints)] });
  }
  if (!over) shapes.push(...ballShapes({ ball: swing.ball }, t, eye, diamond));
  else shapes.push(...markerShapes([swing.marker], diamond));
  return shapes;
}

/**
 * The point on the field (feet, on the ground) that a spot on the picture shows, or null for the sky.
 * @param {{x:number, y:number}} spot 0–1 across and down the picture
 * @param {View} view
 * @param {number} aspect the picture's width over its height
 */
export function groundAt(spot, view, aspect) {
  const { eye, yaw, pitch, f, centreY } = view;
  const ahead = [Math.sin(yaw) * Math.cos(pitch), Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch)];
  const right = [Math.cos(yaw), -Math.sin(yaw), 0];
  const up = [-Math.sin(pitch) * Math.sin(yaw), -Math.sin(pitch) * Math.cos(yaw), Math.cos(pitch)];
  // makeCamera's toScreen, backwards, for a point one foot ahead.
  const cx = ((spot.x - 0.5) * aspect) / f;
  const cy = (centreY - spot.y) / f;
  const d = [0, 1, 2].map((i) => right[i] * cx + up[i] * cy + ahead[i]);
  if (d[2] >= -1e-6) return null;
  const s = -eye.z / d[2];
  return { x: eye.x + s * d[0], y: eye.y + s * d[1] };
}
