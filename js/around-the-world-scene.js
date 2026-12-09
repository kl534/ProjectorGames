// Around the World's spray chart, kept free of the browser so it can be unit-tested: the level's field seen from above
// (Batting Practice's chart: home plate at the bottom, the fence across the top), the zone being asked for as a wedge
// out from home plate to the fence, and each swing as a ray along its spray with a dot where it came down.
// `drawSprayChart` draws on any 2D context it is given, in a box of the chart's own shape in the middle of it.

import { CHART_ASPECT, chartLines, chartPoint } from './batting-practice-scene.js';
import { diamondOf, fenceOf } from './gap-shot-logic.js';
import { VERDICT_COLOURS } from './launch-lab-scene.js';

const DEG = Math.PI / 180;

/** A point of the field `r` feet from home plate at `deg` degrees of spray (+ towards right field). */
export function fieldPoint(deg, r) {
  return { x: r * Math.sin(deg * DEG), y: r * Math.cos(deg * DEG) };
}

/** How far out the fence is at a spray angle (feet); beyond the foul lines, where it is at the line. */
export function fenceAt(level, deg) {
  return fenceOf(level).radiusAt(Math.max(-45, Math.min(45, deg)));
}

/**
 * A wedge of spray angles as a polygon on the chart (0–1 across and down): home plate, then out along the fence from
 * `lo` to `hi` degrees.
 * @param {{lo:number, hi:number}} spray
 */
export function wedgePoints(level, spray) {
  const points = [chartPoint({ x: 0, y: 0 }, level)];
  const steps = Math.max(2, Math.ceil(spray.hi - spray.lo));
  for (let i = 0; i <= steps; i++) {
    const deg = spray.lo + ((spray.hi - spray.lo) * i) / steps;
    points.push(chartPoint(fieldPoint(deg, fenceAt(level, deg)), level));
  }
  return points;
}

/** Where on a canvas `width` × `height` the chart goes: the biggest box of its shape, in the middle. */
export function chartBox(width, height) {
  const w = Math.min(width, height * CHART_ASPECT);
  const h = w / CHART_ASPECT;
  return { x: (width - w) / 2, y: (height - h) / 2, w, h };
}

/**
 * Draws the chart: the field, the zone (and its grace, paler) if there is one, the earlier swings at this target as
 * faint rays, and the last swing bold, in the colour of its verdict, with its landing.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} width
 * @param {number} height
 * @param {import('./gap-shot-logic.js').Level} level
 * @param {{spray: {lo:number, hi:number}|null, grace: number, marks: number[],
 *   last: {spray:number, spot:{x:number, y:number}, verdict:'inside'|'just'|'miss'}|null}} what
 */
export function drawSprayChart(ctx, width, height, level, { spray, grace, marks, last }) {
  ctx.clearRect(0, 0, width, height);
  const box = chartBox(width, height);
  const at = (p) => [box.x + p.x * box.w, box.y + p.y * box.h];
  const fill = (points, colour) => {
    ctx.beginPath();
    points.forEach((p, i) => (i ? ctx.lineTo(...at(p)) : ctx.moveTo(...at(p))));
    ctx.closePath();
    ctx.fillStyle = colour;
    ctx.fill();
  };
  const lines = chartLines(level);
  // Fair ground, and the infield.
  fill([lines.foulLeft[0], ...lines.fence], '#1b3d2c');
  const diamond = diamondOf(level);
  fill(['home', 'first', 'second', 'third'].map((b) => chartPoint(diamond.bases[b], level)), '#5a3f26');
  // The zone, with its grace either side.
  if (spray) {
    fill(wedgePoints(level, { lo: spray.lo - grace, hi: spray.hi + grace }), 'rgba(95, 224, 143, 0.22)');
    fill(wedgePoints(level, spray), 'rgba(95, 224, 143, 0.55)');
  }
  const stroke = (points, colour, lineWidth) => {
    ctx.beginPath();
    points.forEach((p, i) => (i ? ctx.lineTo(...at(p)) : ctx.moveTo(...at(p))));
    ctx.strokeStyle = colour;
    ctx.lineWidth = lineWidth;
    ctx.lineCap = 'round';
    ctx.stroke();
  };
  const thin = Math.max(1.5, box.w * 0.005);
  stroke(lines.foulLeft, '#d9dde6', thin);
  stroke(lines.foulRight, '#d9dde6', thin);
  stroke(lines.fence, '#e0a72a', Math.max(2, box.w * 0.01));
  // The swings: a ray from home plate along each one's spray, out to the fence.
  const home = chartPoint({ x: 0, y: 0 }, level);
  const ray = (deg) => [home, chartPoint(fieldPoint(deg, fenceAt(level, deg)), level)];
  marks.forEach((deg) => stroke(ray(deg), 'rgba(255, 255, 255, 0.28)', Math.max(2, box.w * 0.006)));
  if (last) {
    stroke(ray(last.spray), VERDICT_COLOURS[last.verdict], Math.max(3, box.w * 0.013));
    const [x, y] = at(chartPoint(last.spot, level));
    ctx.beginPath();
    ctx.arc(x, y, Math.max(4, box.w * 0.022), 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.lineWidth = Math.max(2, box.w * 0.006);
    ctx.strokeStyle = VERDICT_COLOURS[last.verdict];
    ctx.stroke();
  }
}
