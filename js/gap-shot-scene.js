// Batter Up's picture: what is on the field at any moment, and where the camera is,
// for the batter's view (the camera at the batter's eyes, behind home plate, nothing
// moving) and for a play (the camera rising to follow the ball and the fielders chasing
// it, then coming back), and what goes with it: the players' shadows under the lights,
// the ball's tracer, dust where it bounces, the fence, the dots and the fireworks. Kept
// free of the browser, so it is unit-tested; the game hands these to fielders-choice-art.js,
// which draws them in 3D, and gap-shot-art.js, which draws the tracer and fireworks flat.
//
// Everything here is a function of time since the crack of the bat (seconds) and the
// plan from gap-shot-play.js, so the same play is always drawn the same way.

import { DIAMONDS, blendViews, lookAngles, overrun } from './fielders-choice-logic.js';
import { baseballShapes, ballShape, groundHeight, jointAt, rgb, turnAbout } from './fielders-choice-models.js';
import { battingPose } from './batting-pose.js';
import { MOVE_TIMES, inThrowingHand, movement, movementAt, turnBetween } from './fielding-pose.js';
import { POSES, STRIDE, blendPoses, ease, keyframes, runPose } from './fielders-choice-players.js';
import { BASE_ORDER, batterView, fenceOf, fieldersOf } from './gap-shot-logic.js';
import { positionAt, runnerAt } from './gap-shot-play.js';

/**
 * @typedef {import('./gap-shot-play.js').Plan} Plan
 * @typedef {import('./fielders-choice-logic.js').View} View
 * @typedef {{x:number, y:number, kind:'hit'|'out'|'homer'|'foul'}} Marker
 */

export const CAMERA = {
  // Where the camera rises to, high behind home plate (feet), like a television camera.
  eye: { x: 0, y: -95, z: 62 },
  rise: 1.1, // seconds to get there from the batter's eyes
  back: 1.3, // seconds to come back to the batter's eyes after the play
  // The picture is zoomed so that what it follows (the ball, the fielder going for it, the runners) fills about
  // this much of the height of the screen, but never shows less than `least` feet across, within limits.
  fill: 0.62,
  least: 55,
  // On a home run, once the ball has gone, the batter is shown low in the picture, so the stands and the sky (and the
  // fireworks) are above him, and the picture is wider.
  trotCentre: 0.72,
  trotLeast: 110,
  fMin: 1,
  fMax: 3.6,
  smooth: 0.3, // seconds: how slowly the camera follows
  step: 1 / 30,
};

/** What each result looks like on the ground: bright enough to read from the batter's eyes against the grass and dirt. */
export const MARKER_COLOURS = {
  hit: '#2fbf63',
  out: '#d8403f',
  homer: '#f2b01e',
  foul: '#8d97b0',
};

// A portable fence's padded vinyl panels (two greens, so the panels show), its yellow home-run rail and grey posts.
const FENCE_COLOURS = [rgb('#1f5a3c'), rgb('#1b5136')];
const FENCE_TOP = rgb('#f0c22c');
const FENCE_POST = rgb('#8b9098');
const UP = { x: 0, y: 0, z: 1 };

// Everyone's skin tone and number, so the same player looks the same all game.
const SKIN_OF = { P: 2, C: 4, '1B': 1, '2B': 0, SS: 5, '3B': 3, LF: 5, CF: 2, RF: 0, home: 3, first: 0, second: 5, third: 2 };
const NUMBER_OF = { P: 31, C: 9, '1B': 25, '2B': 4, SS: 6, '3B': 5, LF: 7, CF: 8, RF: 22, first: 12, second: 23, third: 3 };
const BAT_AT = { x: -5, y: -4.5 };
const BAT_AT_BOX = 2.8; // how far from the middle of the plate the batter stands
const OUTFIELD = ['LF', 'CF', 'RF']; // a batter who stops at first rounds it on a ball one of them fields
const OUT_LEAVES = 1.0; // a runner put out leaves the field this long after the call
const SLIDE_TIME = 0.35; // seconds of a slide before the bag

/** A solid shape from its centre and three axis vectors (their lengths are the sizes). */
function solid(mesh, c, ax, ay, az, colour, extra = {}) {
  return { mesh, m: [ax.x, ax.y, ax.z, 0, ay.x, ay.y, ay.z, 0, az.x, az.y, az.z, 0, c.x, c.y, c.z, 1], colour, ...extra };
}

/**
 * The portable fence at a level with one (Little League and High School): a low wall of panels with a
 * rail on top, all the way round from the left foul line to the right one, at the distance the home
 * run is measured to. None for the stadium's own wall.
 * @returns {import('./fielders-choice-models.js').Shape[]}
 */
export function fenceShapes(level) {
  if (!level.fence.portable) return [];
  const { radiusAt, height } = fenceOf(level);
  const out = [];
  const steps = 36;
  const at = (i) => {
    const deg = -45 + (90 * i) / steps;
    const r = radiusAt(deg);
    const a = (deg * Math.PI) / 180;
    return { x: r * Math.sin(a), y: r * Math.cos(a) };
  };
  for (let i = 0; i < steps; i++) {
    const a = at(i);
    const b = at(i + 1);
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const d = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
    const n = { x: -d.y, y: d.x };
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    out.push(solid('box', { x: mid.x, y: mid.y, z: height / 2 }, { x: (d.x * len) / 2, y: (d.y * len) / 2, z: 0 }, { x: n.x * 0.3, y: n.y * 0.3, z: 0 },
      { x: 0, y: 0, z: height / 2 }, FENCE_COLOURS[i % 2]));
    // The yellow rail along the top: over it is a home run.
    out.push(solid('box', { x: mid.x, y: mid.y, z: height + 0.18 }, { x: (d.x * len) / 2, y: (d.y * len) / 2, z: 0 }, { x: n.x * 0.42, y: n.y * 0.42, z: 0 },
      { x: 0, y: 0, z: 0.18 }, FENCE_TOP, { outline: false }));
  }
  // A grey post between every few panels, and a foul pole at each end, standing well above the fence.
  for (let i = 0; i <= steps; i += 3) {
    const p = at(i);
    const pole = i === 0 || i === steps;
    out.push(solid('cyl', { x: p.x, y: p.y, z: 0 }, { x: pole ? 0.4 : 0.3, y: 0, z: 0 }, { x: 0, y: pole ? 0.4 : 0.3, z: 0 },
      { x: 0, y: 0, z: pole ? height * 4 : height + 0.5 }, pole ? FENCE_TOP : FENCE_POST, { taper: 1 }));
  }
  return out;
}

/**
 * The marks left on the field by each play: a dot where the ball landed or was caught, coloured by what it
 * was. Seen from the batter's eyes the far field is at a grazing angle, where a disc lying flat would
 * all but vanish, so each dot is a low dome sitting on the ground (flat underneath), bigger the further it
 * is from home plate so that it reads from there. A home run's dot is where it crossed the fence, so it is
 * drawn a little in front of it (the fence would hide it).
 * @param {Marker[]} markers
 * @param {import('./fielders-choice-logic.js').Diamond} [diamond]
 * @returns {import('./fielders-choice-models.js').Shape[]}
 */
export function markerShapes(markers, diamond = DIAMONDS.full) {
  return markers.flatMap((m) => {
    const distance = Math.hypot(m.x, m.y);
    const r = 2.6 + 0.016 * distance;
    const back = m.kind === 'homer' ? (distance - r - 4) / distance : 1;
    const x = m.x * back;
    const y = m.y * back;
    const z = groundHeight(x, y, diamond);
    const colour = rgb(MARKER_COLOURS[m.kind]);
    // A soft glow of its colour on the ground round it, so it reads like a spot of light, not a stone.
    const glow = r * 2.4;
    return [
      solid('quad', { x, y, z: z + 0.03 }, { x: glow, y: 0, z: 0 }, { x: 0, y: glow, z: 0 }, UP, [colour[0], colour[1], colour[2], 0.55], { shadow: true, outline: false }),
      solid('dome', { x, y, z }, { x: r, y: 0, z: 0 }, { x: 0, y: r, z: 0 }, { x: 0, y: 0, z: r * 0.75 }, colour),
    ];
  });
}

// ---- Night shadows ---------------------------------------------------------------------

// ---- The camera --------------------------------------------------------------------

/**
 * What the camera looks at, at time `t`: the ball and the fielder who goes for it, and once he has it, the
 * runners still going too. On a home run, the batter running the bases once the ball has gone.
 * @param {Plan} plan
 * @returns {{x:number, y:number, z:number}[]}
 */
function interest(plan, t) {
  const ev = plan.events;
  const ball = plan.ball(t);
  if (plan.kind === 'homer') {
    const trailing = plan.runners[plan.runners.length - 1];
    if (t > plan.callAt + 0.9) {
      const p = runnerAt(trailing, t);
      return [{ x: p.x, y: p.y, z: 3 }];
    }
    // The ball, with the field it is leaving, so that there is something under it.
    return [ball, { x: ball.x * 0.6, y: ball.y * 0.6, z: 0 }];
  }
  const points = [ball];
  const at = (id) => {
    const segments = plan.fielders[id];
    if (!segments.length) return null;
    const p = positionAt(segments, segments[0].from, t);
    return { x: p.x, y: p.y, z: 3 };
  };
  if (ev.fielder) points.push(at(ev.fielder));
  if (ev.kind && t >= ev.at) {
    if (ev.receiver && ev.receiver !== ev.fielder) points.push(at(ev.receiver));
    for (const r of plan.runners) {
      if (r.path.length < 2 || ((r.out || r.leaves) && t >= plan.callAt + 0.5)) continue;
      const p = runnerAt(r, t);
      points.push({ x: p.x, y: p.y, z: 3 });
    }
  }
  return points.filter(Boolean);
}

/** A view part of the way from one to another, its yaw taken as it is (see cameraPath), the zoom evenly in its logarithm. */
function blendRaw(a, b, u) {
  const lerp = (p, q) => p + (q - p) * u;
  return {
    eye: { x: lerp(a.eye.x, b.eye.x), y: lerp(a.eye.y, b.eye.y), z: lerp(a.eye.z, b.eye.z) },
    yaw: lerp(a.yaw, b.yaw),
    pitch: lerp(a.pitch, b.pitch),
    f: Math.exp(lerp(Math.log(a.f), Math.log(b.f))),
    centreY: lerp(a.centreY, b.centreY),
  };
}

/**
 * Where the camera is throughout a play, as a lookup: it rises from the batter's eyes to a high place
 * behind home plate, looks at what is going on (see `interest`), eases after it and zooms to fit it, then
 * comes back to the batter's eyes after the play. `start` is the view it begins from and returns to, the batter's eyes
 * unless a game (Strike Zone's pitcher's view) gives its own.
 * @param {Plan} plan
 * @param {number} aspect
 * @param {View} [start]
 * @returns {(t:number) => View}
 */
export function cameraPath(plan, aspect, start = batterView(aspect)) {
  const { step } = CAMERA;
  const batter = start;
  const total = plan.endAt + CAMERA.back;
  const n = Math.ceil(total / step) + 1;
  const alpha = 1 - Math.exp(-step / CAMERA.smooth);
  const highs = [];
  let target = null;
  let logF = Math.log(CAMERA.fMin);
  let centreY = 0.5;
  let yaw = null;
  for (let i = 0; i < n; i++) {
    const t = i * step;
    if (t <= plan.endAt) {
      const points = interest(plan, t);
      const lo = { x: Infinity, y: Infinity, z: Infinity };
      const hi = { x: -Infinity, y: -Infinity, z: -Infinity };
      for (const p of points) {
        for (const k of ['x', 'y', 'z']) {
          lo[k] = Math.min(lo[k], p[k]);
          hi[k] = Math.max(hi[k], p[k]);
        }
      }
      // Looking a little more at the high end of it: a ball in the air is what matters, not the grass under it.
      const raw = { x: (lo.x + hi.x) / 2, y: (lo.y + hi.y) / 2, z: lo.z + (hi.z - lo.z) * 0.75 };
      const trot = plan.kind === 'homer' && t > plan.callAt + 0.9;
      const extent = Math.max(trot ? CAMERA.trotLeast : CAMERA.least, hi.x - lo.x, hi.y - lo.y, (hi.z - lo.z) * 1.3);
      centreY += ((trot ? CAMERA.trotCentre : 0.5) - centreY) * alpha;
      target = target ? { x: target.x + (raw.x - target.x) * alpha, y: target.y + (raw.y - target.y) * alpha, z: target.z + (raw.z - target.z) * alpha } : raw;
      const distance = Math.hypot(target.x - CAMERA.eye.x, target.y - CAMERA.eye.y, target.z - CAMERA.eye.z);
      const wanted = Math.log(Math.min(CAMERA.fMax, Math.max(CAMERA.fMin, (CAMERA.fill * distance) / extent)));
      logF = i === 0 ? wanted : logF + (wanted - logF) * alpha;
      const angles = lookAngles(CAMERA.eye, target);
      // The yaw carried on continuously (not wrapped back into a circle), so the camera never whips round when it passes the
      // opposite of where it began.
      yaw = yaw === null ? angles.yaw : yaw + turnBetween(yaw, angles.yaw);
      highs.push({ eye: CAMERA.eye, yaw, pitch: angles.pitch, f: Math.exp(logF), centreY });
    }
  }
  // The turn from the start is the short way to where the camera looks as it has risen, decided once (a start looking the
  // opposite way to the play, as the pitcher's view does, would otherwise turn either way as the target drifted).
  const settled = highs[Math.min(highs.length - 1, Math.round(CAMERA.rise / step))];
  const from = { ...batter, yaw: settled.yaw + turnBetween(settled.yaw, batter.yaw) };
  const views = [];
  let last = null;
  for (let i = 0; i < n; i++) {
    const t = i * step;
    if (t <= plan.endAt) {
      last = blendRaw(from, highs[i], ease(Math.min(1, t / CAMERA.rise)));
      views.push(last);
    } else {
      views.push(blendRaw(last, { ...batter, yaw: last.yaw + turnBetween(last.yaw, batter.yaw) }, ease((t - plan.endAt) / CAMERA.back)));
    }
  }
  return (t) => {
    const x = Math.max(0, t) / step;
    const i = Math.min(n - 2, Math.floor(x));
    if (i < 0) return views[0];
    return blendViews(views[i], views[i + 1], x - i);
  };
}

// ---- The players ---------------------------------------------------------------------

function direction(from, to) {
  const d = Math.hypot(to.x - from.x, to.y - from.y);
  return d > 1e-6 ? { x: (to.x - from.x) / d, y: (to.y - from.y) / d } : null;
}

/** The segment someone is running along at `t`, if they are. */
function activeSegment(segments, t) {
  return segments.find((s) => !s.glide && t >= s.t0 && t < s.t1 && Math.hypot(s.to.x - s.from.x, s.to.y - s.from.y) > 0.5) ?? null;
}

const OUTFIELDERS = ['LF', 'CF', 'RF'];
const angleOf = (d) => Math.atan2(d.y, d.x);
const wayOf = (a) => ({ x: Math.cos(a), y: Math.sin(a) });

/**
 * What a fielder does with the ball in a play, as movements (see fielding-pose.js): getting it (off the ground, out of
 * the air or from a throw), each throw, and each tag. Worked out once for a plan.
 */
const MOVES = new WeakMap();
function movesOf(plan, f) {
  let all = MOVES.get(plan);
  if (!all) MOVES.set(plan, (all = new Map()));
  if (!all.has(f.id)) {
    const ev = plan.events;
    const segments = plan.fielders[f.id];
    const at = (t) => positionAt(segments, f.spot, t);
    const acts = [];
    if (ev.fielder === f.id && ev.at != null) {
      const here = at(ev.at);
      const run = segments.find((s) => Math.abs(s.t1 - ev.at) < 0.05);
      const going = run && direction(run.from, run.to);
      const before = plan.ball(ev.at - 0.25);
      let way = direction(here, before) ?? going ?? { x: 0, y: -1 };
      // Running the ball down from behind, or taking it over his shoulder, he is still facing the way he runs.
      // (and a dive is headlong, the way he was running).
      if (going && (ev.style === 'dive' || way.x * going.x + way.y * going.y < -0.2)) way = going;
      const kind = ev.kind === 'field' ? 'field' : ev.style === 'dive' ? 'dive' : 'catch';
      acts.push({ kind, at: ev.at, z: plan.ball(ev.at).z, face: angleOf(way) });
    }
    for (const th of ev.throws ?? []) {
      if (th.by === f.id) acts.push({ kind: 'throw', at: th.t0, face: angleOf(direction(at(th.t0), th.to) ?? { x: 0, y: -1 }) });
      if (th.toId === f.id) {
        // (At first he keeps a foot on the bag and stretches to it.)
        const stretch = Math.hypot(th.to.x - plan.diamond.bases.first.x, th.to.y - plan.diamond.bases.first.y) < 4;
        acts.push({ kind: 'take', at: th.t1, z: plan.ball(th.t1).z, face: angleOf(direction(th.to, plan.ball(th.t0)) ?? { x: 0, y: -1 }), stretch });
      }
    }
    for (const tag of ev.tags ?? []) if (tag.by === f.id) acts.push({ kind: 'tag', at: tag.t });
    all.set(f.id, movement(acts, OUTFIELDERS.includes(f.id)));
  }
  return all.get(f.id);
}

/**
 * A fielder at `t`: where he is, the way he faces and his pose. Running, standing or going through one of his movements; and
 * so that the glove, not his feet, is where the ball is as he gets it off the ground or out of the air, he is drawn that
 * far from it, and comes on to where he is as he brings it in.
 */
function fielderFigure(plan, f, t) {
  const ev = plan.events;
  const ball = plan.ball(t);
  const segments = plan.fielders[f.id];
  const at = positionAt(segments, f.spot, t);
  const run = activeSegment(segments, t);
  const player = { team: 'home', number: NUMBER_OF[f.id], skin: SKIN_OF[f.id], glove: 'l', mask: false };
  // Standing: watching the ball, ready for it when it is coming to him.
  let pose = t < 0.15 ? POSES.crouch : POSES.stand;
  let facing = Math.hypot(ball.x - at.x, ball.y - at.y) < 3 ? null : direction(at, ball);
  if (run) {
    // Striding by how far he has really gone: slowly as he gets going, flat out, then pulling up.
    pose = runPose(Math.hypot(at.x - run.from.x, at.y - run.from.y) / STRIDE.run);
    facing = direction(run.from, run.to);
  } else {
    const involved = ev.fielder === f.id || (ev.throws ?? []).some((th) => th.toId === f.id || th.by === f.id);
    if (involved && t >= 0.15) pose = POSES.ready;
    if (f.id === 'C' && t < 0.15) pose = POSES.catcher;
  }
  facing ??= direction(at, { x: 0, y: 0 }) ?? { x: 0, y: 1 };
  // (A pose drawn from the front has his glove hand on the right of the picture.)
  const figure = { at, facing, player: { ...player, glove: pose.view === 'front' ? 'r' : 'l', pose } };
  const move = movementAt(movesOf(plan, f), t, { pose, face: angleOf(facing) });
  if (!move) return figure;
  figure.facing = wayOf(move.face);
  figure.player = { ...player, pose: move.pose };
  if (ev.fielder === f.id && ev.at != null) {
    const next = ev.throws?.[0];
    const out = Math.min(0.4, next ? 0.6 * Math.max(0.2, next.t0 - ev.at) : 0.4);
    const k = t < ev.at ? ease((t - ev.at + MOVE_TIMES.in) / MOVE_TIMES.in) : 1 - ease((t - ev.at) / out);
    if (k > 0) {
      const glove = jointAt({ at: { x: 0, y: 0, z: 0 }, facing: figure.facing, player: figure.player }, 'lHand');
      figure.at = { x: at.x - glove.x * k, y: at.y - glove.y * k };
    }
  }
  return figure;
}

/** Where the ball is in a fielder's hands at `t`: in the glove, then (before a throw at `release`) the throwing hand. */
function handOf(plan, f, t, release) {
  const drawn = fielderFigure(plan, f, t);
  const figure = { ...drawn, at: { ...drawn.at, z: groundHeight(drawn.at.x, drawn.at.y, plan.diamond) } };
  const front = figure.player.pose.view === 'front';
  const glove = jointAt(figure, front ? 'rHand' : 'lHand');
  const bare = jointAt(figure, front ? 'lHand' : 'rHand');
  const k = release == null ? 0 : inThrowingHand(t, release);
  return { x: glove.x + (bare.x - glove.x) * k, y: glove.y + (bare.y - glove.y) * k, z: glove.z + (bare.z - glove.z) * k };
}

const HAND_BLEND = 0.16; // seconds over which the ball comes into, or leaves, a hand

/**
 * Where the ball is drawn at `t`: where the plan has it, but in the hands of whoever has it rather than at his feet,
 * and coming into and out of them smoothly.
 * @param {Plan} plan
 * @param {ReturnType<typeof fieldersOf>} fielders
 * @returns {{x:number, y:number, z:number}}
 */
export function drawnBall(plan, fielders, t) {
  const ev = plan.events;
  const p = plan.ball(t);
  if (ev.at == null || !ev.fielder || t < ev.at - HAND_BLEND) return p;
  const throws = ev.throws ?? [];
  const gap = (hand, ball) => ({ x: hand.x - ball.x, y: hand.y - ball.y, z: hand.z - ball.z });
  const shifted = (off, k) => ({ x: p.x + off.x * k, y: p.y + off.y * k, z: p.z + off.z * k });
  const into = (id, at, release) => shifted(gap(handOf(plan, fielders[id], at, release), plan.ball(at)), ease((t - at + HAND_BLEND) / HAND_BLEND));
  if (t < ev.at) return into(ev.fielder, ev.at, throws[0]?.t0);
  let holder = ev.fielder;
  for (let i = 0; i < throws.length; i++) {
    const th = throws[i];
    if (t < th.t0) return handOf(plan, fielders[holder], t, th.t0);
    if (t < th.t1) {
      const blend = Math.min(HAND_BLEND, (th.t1 - th.t0) / 2);
      if (t < th.t0 + blend) return shifted(gap(handOf(plan, fielders[th.by], th.t0, th.t0), plan.ball(th.t0)), 1 - ease((t - th.t0) / blend));
      return t > th.t1 - blend ? shifted(gap(handOf(plan, fielders[th.toId], th.t1, throws[i + 1]?.t0), plan.ball(th.t1)), ease((t - th.t1 + blend) / blend)) : p;
    }
    holder = th.toId;
  }
  return handOf(plan, fielders[holder], t, null);
}

function runnerPlayer(from, info, pose) {
  const key = from === 0 ? 'home' : BASE_ORDER[from];
  // A batter shorter or taller than usual (Strike Zone's lineups) is the whole figure scaled, and a young one has no beard.
  const size = from === 0 && info.batterScale ? { scale: info.batterScale, youth: info.batterScale < 0.85 } : {};
  const side = from === 0 ? { bats: info.batterSide ?? 'R' } : {};
  return { pose, ...size, ...side, team: 'away', helmet: true, number: from === 0 ? 10 + ((info.batters * 7) % 40) : NUMBER_OF[key], skin: SKIN_OF[key] };
}

/**
 * The fielders and runners (and the batter) at time `t` of a play.
 * @param {Plan} plan
 * @param {ReturnType<typeof fieldersOf>} fielders where each stands, how fast…
 * @param {number} t
 * @param {{batters:number, batterSide?:'R'|'L', batterScale?:number, swingAt?:import('./batting-pose.js').Vec}} info `batterSide`: a left-handed batter (Strike Zone's)
 *   stands on the other side of the plate, facing the other way (a right-handed one, as in Batter Up, if not given);
 *   `batterScale`: his height over a six-footer's; `swingAt`: where he swung (see battingPose)
 */
export function playFigures(plan, fielders, t, info) {
  const figures = [];
  const ev = plan.events;
  for (const f of Object.values(fielders)) figures.push(fielderFigure(plan, f, t));
  // The batter at the plate, then running; the runners on base.
  const batter = plan.runners.find((r) => r.from === 0);
  const callOver = plan.callAt + OUT_LEAVES;
  const lefty = info.batterSide === 'L';
  let hasBat = false; // the bat is still in the batter's hands
  for (const r of plan.runners) {
    if ((r.out || r.leaves) && t >= callOver) continue;
    let at = runnerAt(r, t);
    // A left-handed batter starts from the other side of the plate: the shift is gone by the time he is off on his first leg.
    if (lefty && r.from === 0 && r.path.length > 1) {
      const k = Math.min(1, Math.max(0, (t - r.path[0].t) / (r.path[1].t - r.path[0].t || 1)));
      at = { x: at.x + 2 * BAT_AT_BOX * (1 - k), y: at.y };
    }
    const first = r.path[0];
    const last = r.path[r.path.length - 1];
    const moving = r.path.length > 1 && t > r.path[1].t && t < last.t;
    if (moving) {
      // Facing along the leg they are on, and running by how far they have gone.
      let k = 1;
      while (k < r.path.length - 1 && t > r.path[k].t) k++;
      const from = r.path[k - 1].p;
      const to = r.path[k].p;
      if (Math.hypot(to.x - from.x, to.y - from.y) < 0.5) {
        // Off the bag, waiting to see whether a fly ball is caught: crouched, facing the next base.
        const next = r.path.slice(k).find((q) => Math.hypot(q.p.x - at.x, q.p.y - at.y) > 0.5)?.p;
        figures.push({ at, facing: next ? direction(at, next) : null, player: runnerPlayer(r.from, info, POSES.ready) });
        continue;
      }
      let covered = 0;
      for (let j = 1; j < k; j++) covered += Math.hypot(r.path[j].p.x - r.path[j - 1].p.x, r.path[j].p.y - r.path[j - 1].p.y);
      covered += Math.hypot(at.x - from.x, at.y - from.y);
      let pose = runPose(covered / STRIDE.run);
      // Sliding into the bag on a close play, feet first.
      if (r.slide && k === r.path.length - 1 && t > last.t - SLIDE_TIME) pose = blendPoses(pose, POSES.slide, ease((t - last.t + SLIDE_TIME) / 0.15));
      figures.push({ at, facing: direction(from, to), player: runnerPlayer(r.from, info, pose) });
    } else if (r.slide && r.path.length > 1 && t >= last.t && t < last.t + 1.1) {
      // Down on the bag after the slide, then up again.
      const prev = r.path[r.path.length - 2].p;
      const pose = keyframes([{ at: last.t + 0.5, pose: POSES.slide }, { at: last.t + 1.1, pose: POSES.stand }], t);
      figures.push({ at, facing: direction(prev, last.p), player: runnerPlayer(r.from, info, pose) });
    } else if (r === batter && r.to === 1 && r.path.length > 1 && t >= last.t) {
      // Past first base and back: through it on a ground ball, round it on a hit to the outfield.
      const o = overrun(OUTFIELD.includes(ev.fielder) && !r.out ? 'round' : 'through', t - last.t, undefined, { diamond: plan.diamond, most: plan.running });
      const pose = o.gait === 'stand' ? POSES.stand : runPose(o.ran / STRIDE[o.gait === 'jog' ? 'jog' : 'run'], { jog: o.gait === 'jog' });
      figures.push({ at: o.at, facing: o.facing, player: runnerPlayer(0, info, pose) });
    } else if (r === batter && t < first.t + 0.9) {
      // The batter's swing, then the follow-through, standing in the box until he goes.
      const pose = battingPose({ bats: info.batterSide ?? 'R', move: 'swing', ms: t * 1000, target: info.swingAt });
      figures.push({ at, facing: { x: lefty ? -1 : 1, y: 0 }, player: runnerPlayer(0, info, pose) });
      hasBat = true;
    } else if (r.from === 0) {
      figures.push({ at, facing: direction(at, plan.diamond.bases.first), player: runnerPlayer(0, info, POSES.stand) });
    } else {
      figures.push({ at, facing: null, player: runnerPlayer(r.from, info, t < 0.15 ? POSES.crouch : POSES.stand) });
    }
  }
  if (!hasBat) figures.push({ prop: 'bat', at: lefty ? { x: -BAT_AT.x, y: BAT_AT.y } : BAT_AT, angle: lefty ? Math.PI - 2.6 : 2.6 });
  return figures;
}

/** The ball as shapes at time `t`, seen from `eye`: bigger the further it is, so it can be seen, with a shadow and a short trail. */
export function ballShapes(plan, t, eye, diamond = plan.diamond) {
  const p = plan.ball(t);
  const distance = Math.hypot(p.x - eye.x, p.y - eye.y, p.z - eye.z);
  const r = Math.max(0.22, 0.003 * distance);
  const out = [];
  const ground = groundHeight(p.x, p.y, diamond);
  const shadow = r * (1.4 + Math.min(1, Math.max(0, p.z) / 120));
  out.push(solid('quad', { x: p.x, y: p.y, z: ground + 0.03 }, { x: shadow, y: 0, z: 0 }, { x: 0, y: shadow, z: 0 }, UP, [0, 0, 0, 0.45], { shadow: true, outline: false }));
  [0.1, 0.07, 0.04].forEach((back, i, all) => {
    const q = plan.ball(Math.max(0, t - back));
    out.push({ ...ballShape(q, r * (0.6 + ((all.length - i) / all.length) * 0.3)), colour: [0.89, 0.87, 0.82, 0.12 + 0.1 * i] });
  });
  out.push(...baseballShapes(p, r, turnAbout({ x: 0.6, y: 0.8, z: 0 }, t * 22)));
  return out;
}

// ---- The ball's tracer and where it lands ---------------------------------------------------

const TRACER = { step: 1 / 60, fade: 0.8 };

/**
 * When the ball's own flight ends, for the tracer: when it is caught or picked up, it first comes down, or (a
 * home run) a little after it clears the fence.
 * @param {Plan} plan
 */
export function flightEnd(plan) {
  const { sim, events } = plan;
  let end = sim.end.t;
  if (events.kind && events.at != null) end = Math.min(end, events.at);
  if (sim.firstGround) end = Math.min(end, sim.firstGround.t);
  if (plan.kind === 'homer' && sim.overFence) end = Math.min(end, sim.overFence.t + 0.6);
  return end;
}

/**
 * The tracer at time `t`, as television draws it: the line the ball has flown since it left the bat, up to
 * where it is now (or where its flight ended), fading away once it has. Null when there is none to draw.
 * @param {Plan} plan
 * @returns {{points: {x:number, y:number, z:number}[], alpha: number, flying: boolean}|null}
 */
export function tracerFor(plan, t) {
  const end = flightEnd(plan);
  if (t <= 0 || t > end + TRACER.fade) return null;
  const upTo = Math.min(t, end);
  const points = [];
  for (let s = 0; s < upTo; s += TRACER.step) points.push(plan.ball(s));
  points.push(plan.ball(upTo));
  if (points.length < 2) return null;
  return { points, alpha: t <= end ? 1 : 1 - (t - end) / TRACER.fade, flying: t <= end };
}

const DUST = { life: 0.9, colour: [0.74, 0.62, 0.47] };

/**
 * A puff of dust where the ball comes down, at each bounce before a fielder has it: it spreads and fades.
 * @param {Plan} plan
 * @returns {import('./fielders-choice-models.js').Shape[]}
 */
export function dustShapes(plan, t) {
  const until = plan.events.kind && plan.events.at != null ? plan.events.at : Infinity;
  const out = [];
  for (const b of plan.sim.bounces ?? []) {
    if (b.t > until) break;
    const u = (t - b.t) / DUST.life;
    if (u < 0 || u >= 1) continue;
    const r = 1 + 4.5 * Math.sqrt(u);
    out.push(solid('sphere', { x: b.x, y: b.y, z: groundHeight(b.x, b.y, plan.diamond) }, { x: r, y: 0, z: 0 }, { x: 0, y: r, z: 0 }, { x: 0, y: 0, z: r * 0.45 },
      [...DUST.colour, 0.4 * (1 - u) * (1 - u)]));
  }
  return out;
}

// ---- Fireworks -------------------------------------------------------------------------

/** Bursts of fireworks over the stands for a home run: where (normalised) and when (ms from the start of the play). */
export function fireworksFor(plan, from = plan.callAt) {
  const colours = ['#f2c14e', '#ff6b5a', '#7fb8ff', '#8ff07a', '#f7d9a8', '#e18cff'];
  const kinds = ['peony', 'ring', 'willow'];
  return Array.from({ length: 10 }, (_, i) => ({
    x: 0.12 + ((i * 0.37) % 0.76),
    y: 0.1 + ((i * 0.23) % 0.3),
    at: (from + 0.2 + i * 0.4) * 1000,
    colour: colours[i % colours.length],
    second: colours[(i + 2) % colours.length],
    kind: kinds[i % kinds.length],
  }));
}

export const FIREWORK = { rise: 450, life: 1600, sparks: 64 };

/** A number from 0 to 1 that is always the same for the same two numbers. */
function hashOf(i, seed) {
  const v = Math.sin(i * 127.1 + seed * 0.0131) * 43758.5453;
  return v - Math.floor(v);
}

/**
 * One burst at `now` (ms): the rocket climbing to it with its trail, then the sparks flying out, slowing, falling
 * and fading (a willow's hang longer and droop, a ring's go out in a circle, a peony's fill a ball). Positions are
 * normalised to the screen, `aspect` wide; each spark has where it was over the last moments too (newest first), for its
 * tail.
 * @param {{x:number, y:number, at:number, colour:string, second?:string, kind?:string}} burst
 * @returns {{rocket: {x:number, y:number, alpha:number}|null, flash: number,
 *   sparks: {x:number, y:number, tail: {x:number, y:number}[], alpha:number, colour:string}[]}}
 */
export function burstAt(burst, now, aspect = 16 / 9) {
  const t = now - burst.at;
  if (t < -FIREWORK.rise || t > FIREWORK.life) return { rocket: null, flash: 0, sparks: [] };
  if (t < 0) {
    const u = 1 + t / FIREWORK.rise;
    const climb = 1 - (1 - u) * (1 - u);
    return { rocket: { x: burst.x, y: 1.05 + (burst.y - 1.05) * climb, alpha: 0.9 }, flash: 0, sparks: [] };
  }
  const kind = burst.kind ?? 'peony';
  const s = t / 1000;
  const sparks = [];
  // Out fast, slowed by the air, and falling: x = v(1 − e^(−kt))/k, plus gravity's sag.
  const drag = kind === 'willow' ? 3.2 : 2.4;
  const gravity = kind === 'willow' ? 0.16 : 0.1;
  const where = (v, a, time) => {
    const out = (v * (1 - Math.exp(-drag * time))) / drag;
    return { x: burst.x + (Math.cos(a) * out) / aspect, y: burst.y + Math.sin(a) * out + gravity * time * time };
  };
  for (let i = 0; i < FIREWORK.sparks; i++) {
    const jitter = hashOf(i, burst.at);
    const a = ((i + (kind === 'ring' ? 0 : jitter - 0.5)) / FIREWORK.sparks) * 2 * Math.PI + burst.x * 10;
    // A ring's sparks all go as fast; a peony's at many speeds, so they fill a ball (seen flat, a disc).
    const v = kind === 'ring' ? 0.55 : 0.2 + 0.4 * Math.sqrt(hashOf(i + 101, burst.at));
    const p = where(v, a, s);
    const back = kind === 'willow' ? 0.8 : 0.14;
    const tail = [1, 2, 3, 4].map((k) => where(v, a, Math.max(0, s - (back * k) / 4)));
    const fade = 1 - t / FIREWORK.life;
    sparks.push({ x: p.x, y: p.y, tail, alpha: fade * fade, colour: i % 3 === 0 && burst.second ? burst.second : burst.colour });
  }
  return { rocket: null, flash: Math.max(0, 1 - t / 160), sparks };
}

// ---- The batter's view --------------------------------------------------------------------

/**
 * Everyone at their places for the batter's view: the fielders crouching, ready, the runners on base.
 * Nobody moves. The catcher and the plate umpire are behind the camera.
 * @param {ReturnType<typeof fieldersOf>} fielders
 * @param {import('./fielders-choice-logic.js').Bases} bases
 * @param {{batters:number}} info
 * @param {import('./fielders-choice-logic.js').Diamond} [diamond]
 */
export function restFigures(fielders, bases, info, diamond = DIAMONDS.full) {
  const figures = [];
  for (const f of Object.values(fielders)) {
    const player = { team: 'home', number: NUMBER_OF[f.id], skin: SKIN_OF[f.id], glove: 'r', mask: false, pose: f.id === 'C' ? POSES.catcher : POSES.crouch };
    figures.push({ at: f.spot, facing: { x: -f.spot.x, y: -f.spot.y }, player });
  }
  for (const base of ['first', 'second', 'third']) {
    if (!bases[base]) continue;
    const at = diamond.bases[base];
    figures.push({ at, facing: { x: -at.x, y: -at.y }, player: runnerPlayer(BASE_ORDER.indexOf(base), info, POSES.crouch) });
  }
  return figures;
}
