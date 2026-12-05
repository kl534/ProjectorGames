// Where a spot in a measured camera's picture is on the screen, and back: a spot is where its sight line meets
// the wall, straightened by the lens. Works on numbers only (no browser code), so it is unit tested.

import { fitHomography } from './homography.js';
import { projectToCamera, rayThrough } from './stereo.js';

/**
 * @typedef {{x:number, y:number}} Point
 * @typedef {object} CameraMap
 * @property {(p: Point) => Point} toScreen a camera spot (normalised camera coords) on the screen; NaN where its
 *   sight line never meets the wall
 * @property {(s: Point) => Point|null} toCamera a screen point in the camera's picture; null where it can't be
 * @property {number[]} cameraToScreen the nearest homography, for what only needs it roughly (the debug view)
 */

/**
 * A measured camera (stereo.js's CameraModel, room coordinates, with its lens): a spot is where its sight line
 * meets the wall (Z = 0), straightened by the lens.
 * @param {import('./stereo.js').CameraModel} model
 * @param {number} screenAspect the picture's height / width
 * @returns {CameraMap}
 */
export function modelMap(model, screenAspect) {
  const toScreen = (p) => {
    const { origin, dir } = rayThrough(model, p);
    if (!(dir.z > 1e-9)) return { x: NaN, y: NaN };
    const s = -origin.z / dir.z;
    return { x: origin.x + s * dir.x, y: (origin.y + s * dir.y) / screenAspect };
  };
  const toCamera = (s) => projectToCamera(model, { x: s.x, y: s.y * screenAspect, z: 0 });
  // The nearest homography over the screen and a margin round it.
  const screen = [];
  const camera = [];
  for (let i = -1; i <= 5; i++) {
    for (let j = -1; j <= 5; j++) {
      const s = { x: i / 4, y: j / 4 };
      const c = toCamera(s);
      if (c && Number.isFinite(c.x) && Number.isFinite(c.y)) { screen.push(s); camera.push(c); }
    }
  }
  const cameraToScreen = fitHomography(camera, screen) ?? [1, 0, 0, 0, 1, 0, 0, 0, 1];
  return { toScreen, toCamera, cameraToScreen };
}
