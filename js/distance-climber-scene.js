// Distance Climber's picture, kept free of the browser so it can be unit-tested: Batting Practice's fixed view of the
// ballpark, the line on the ground at the distance to beat (an arc round home plate from foul line to foul line, drawn
// flat over the 3D picture so it shows even out in the stands), and a swing's replay (Batting Practice's: the ball
// along its flight with its trail, then the marker where it came down).
//
// Field positions are in feet as in gap-shot-logic.js. A replay's time is milliseconds since the swing.

import { fieldView, replayFor } from './batting-practice-scene.js';
import { spotFor } from './batting-practice-logic.js';
import { fenceOf } from './gap-shot-logic.js';

export { fieldView };

/**
 * @typedef {import('./gap-shot-logic.js').Level} Level
 * @typedef {import('./distance-climber-logic.js').Swing} Swing
 * @typedef {{x:number, y:number}} ScreenPoint 0–1 across and down the picture
 */

const DEG = Math.PI / 180;
const MARKER_KIND = { climb: 'hit', short: 'out', foul: 'foul' };

/**
 * The line to beat on the picture: points along the ground `feet` from home plate, from the left foul line to the right
 * one, and where its label goes (over the middle of it). Points the camera can't see are left out.
 * @param {number} feet
 * @param {{project: (p: {x:number, y:number, z:number}) => ScreenPoint|null}} camera
 * @returns {{points: ScreenPoint[], label: ScreenPoint|null}}
 */
export function targetArc(feet, camera) {
  const points = [];
  for (let deg = -45; deg <= 45; deg += 2.5) {
    const p = camera.project({ x: feet * Math.sin(deg * DEG), y: feet * Math.cos(deg * DEG), z: 0 });
    if (p) points.push({ x: p.x, y: p.y });
  }
  const label = camera.project({ x: 0, y: feet, z: 0 });
  return { points, label: label && { x: label.x, y: label.y } };
}

/**
 * A swing's replay, as Batting Practice's `replayFor` takes a shot. Its marker is where the ball came down, brought in
 * to the fence if it carried beyond (where the stands would hide it).
 * @param {Swing} swing
 * @param {Level} level
 */
export function replayOf(swing, level) {
  const beyond = Math.hypot(swing.landing.x, swing.landing.y) > fenceOf(level).radiusAt(Math.atan2(swing.landing.x, swing.landing.y) / DEG);
  const kind = swing.verdict === 'climb' && beyond ? 'homer' : MARKER_KIND[swing.verdict];
  return replayFor({ ...swing, spot: { ...spotFor(swing.landing, level, kind), kind } });
}
