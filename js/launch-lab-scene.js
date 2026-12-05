// Launch Lab's launch-angle gauge (Around the World's Ultimate mode shows it too), kept free of the browser so it can
// be unit-tested: a side view of the ball leaving the bat, home plate at the left, with every angle from as low as a
// bat sends a ball (-20°) to as high (75°) as a ray from it. The band being asked for is a wedge, and each swing a line
// at its launch angle. Positions are in canvas pixels, y down; `drawLaunchGauge` draws on any 2D context it is given.

export const GAUGE = {
  min: -20,
  max: 75,
  // Room left round the fan for the labels, as a share of the canvas's shorter side.
  pad: 0.07,
  // Labels sit this far beyond the fan's edge (a share of its radius).
  labelOut: 0.26,
  ticks: [-20, -10, 0, 10, 20, 30, 40, 50, 60, 70],
  // The ticks that are labelled, just beyond their outer end.
  labels: [-20, 0, 20, 40, 60],
};

const DEG = Math.PI / 180;

/**
 * Where the gauge goes on a canvas `width` × `height`: its origin (home plate) and radius, as big as fits with room for
 * the labels, in the middle across.
 */
export function gaugeLayout(width, height) {
  const pad = GAUGE.pad * Math.min(width, height);
  const up = Math.sin(GAUGE.max * DEG);
  const down = Math.sin(-GAUGE.min * DEG);
  const grow = 1 + GAUGE.labelOut;
  const r = Math.max(1, Math.min((width - 2 * pad) / grow, (height - 2 * pad) / ((up + down) * grow)));
  return { x: Math.max(pad, (width - r * grow) / 2), y: pad + up * r * grow, r };
}

/** The point `along` (a share of the radius) out from home plate at `deg` degrees up. */
export function gaugePoint(layout, deg, along = 1) {
  const a = Math.max(GAUGE.min, Math.min(GAUGE.max, deg)) * DEG;
  return { x: layout.x + Math.cos(a) * layout.r * along, y: layout.y - Math.sin(a) * layout.r * along };
}

/** The canvas angles (radians, clockwise from +x as the canvas has them) an arc from `lo` to `hi` degrees up spans. */
export function arcAngles(lo, hi) {
  const clampDeg = (d) => Math.max(GAUGE.min, Math.min(GAUGE.max, d));
  return { start: -clampDeg(hi) * DEG, end: -clampDeg(lo) * DEG };
}

/** The colours of a swing's line by its verdict: inside the band, just in (within the grace), or a miss. */
export const VERDICT_COLOURS = { inside: '#5fe08f', just: '#ffc53d', miss: '#ff7b6e' };

/**
 * Draws the gauge on a 2D context `width` × `height`: the fan, the ground below level, the band (and its grace, paler)
 * if there is one, ticks and labels, the earlier swings at this target faint, and the last one bold.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} width
 * @param {number} height
 * @param {{band: {lo:number, hi:number}|null, grace: number, marks: number[],
 *   last: {deg:number, verdict:'inside'|'just'|'miss'}|null}} what `marks` the earlier swings' angles (degrees)
 */
export function drawLaunchGauge(ctx, width, height, { band, grace, marks, last }) {
  const W = width;
  ctx.clearRect(0, 0, width, height);
  const g = gaugeLayout(width, height);
  const wedge = (lo, hi, fill) => {
    const { start, end } = arcAngles(lo, hi);
    ctx.beginPath();
    ctx.moveTo(g.x, g.y);
    ctx.arc(g.x, g.y, g.r, start, end);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  };
  wedge(GAUGE.min, GAUGE.max, '#141b2c');
  // The ground: below level is into the dirt.
  wedge(GAUGE.min, 0, '#2a2117');
  if (band) {
    wedge(band.lo - grace, band.hi + grace, 'rgba(95, 224, 143, 0.28)');
    wedge(band.lo, band.hi, 'rgba(95, 224, 143, 0.7)');
  }
  ctx.font = `600 ${Math.round(g.r * 0.1)}px system-ui, sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  for (const deg of GAUGE.ticks) {
    const a = gaugePoint(g, deg, 0.93);
    const b = gaugePoint(g, deg, 1);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.strokeStyle = deg === 0 ? '#e8e8e8' : '#56607a';
    ctx.lineWidth = Math.max(1, W * 0.004);
    ctx.stroke();
    if (GAUGE.labels.includes(deg)) {
      const p = gaugePoint(g, deg, 1.05);
      ctx.fillStyle = '#9aa4bd';
      ctx.fillText(`${deg}°`, p.x, p.y);
    }
  }
  // Level.
  ctx.beginPath();
  ctx.moveTo(g.x, g.y);
  ctx.lineTo(g.x + g.r, g.y);
  ctx.strokeStyle = '#e8e8e8';
  ctx.lineWidth = Math.max(1, W * 0.004);
  ctx.stroke();
  const ray = (deg, colour, lineWidth) => {
    const end = gaugePoint(g, deg, 0.98);
    ctx.beginPath();
    ctx.moveTo(g.x, g.y);
    ctx.lineTo(end.x, end.y);
    ctx.strokeStyle = colour;
    ctx.lineWidth = lineWidth;
    ctx.lineCap = 'round';
    ctx.stroke();
  };
  marks.forEach((deg) => ray(deg, 'rgba(255, 255, 255, 0.3)', Math.max(2, W * 0.006)));
  if (last) {
    ray(last.deg, VERDICT_COLOURS[last.verdict], Math.max(3, W * 0.014));
    const tip = gaugePoint(g, last.deg, 0.98);
    ctx.beginPath();
    ctx.arc(tip.x, tip.y, Math.max(4, W * 0.018), 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
  }
}
