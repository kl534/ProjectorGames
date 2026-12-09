// How a fielder gets a ball and throws it, as one movement in three dimensions, kept free of the browser so it is
// unit-tested. A fielder's work in a play is a list of acts, each at its moment: getting the ball (off the ground, or out
// of the air, or a throw), throwing it, and putting a tag on. `movement` turns them into key positions through which
// `movementAt` runs smoothly: down to a ground ball and up out of it with the ball brought in to the belly, the feet
// gathered under him, side on with the arm back, through the release and round to the follow-through, the body turning
// from the ball to the target meanwhile. However long he has between getting the ball and letting it go, the keys
// are spread over it, so he never stops and starts again.
//
// Every fielder throws right-handed, with his glove on his left hand.

import { BODY, POSES, reachPose } from './fielders-choice-players.js';
import { ARM, add, bendJoint, blendSolid, curve, facing, rebone, solidBetween, solidOf, trunk, unit, v } from './solid-pose.js';

/**
 * @typedef {{kind:'field'|'catch'|'dive'|'take', at:number, z:number, face:number, stretch?:boolean}} Get the moment the ball is in his
 *   glove, how high, and the way he faces for it (radians on the field, from +x); `stretch` with a foot kept on the bag
 * @typedef {{kind:'throw', at:number, face:number}} Throw the moment it leaves his hand, and the way to the target
 * @typedef {{kind:'tag', at:number}} Tag
 * @typedef {Get|Throw|Tag} Act
 */

/** How long before a get he goes into it, and after an act he is out of it; a throw's parts before and after its release (seconds). */
export const MOVE_TIMES = { in: 0.32, out: 0.35, gather: 0.42, cocked: 0.15, follow: 0.16, held: 0.12, after: 0.4 };

/** The key positions for throwing: `p` is towards the target and `f` to the thrower's right, so a yaw of 90 faces the target. */
const THROW = {
  // Coming up with the ball in both hands at the belt, feet under him.
  funnel: {
    hip: v(-0.1, 2.35, 0), hipYaw: 80, shoulderYaw: 75, bend: 4, back: -30,
    leadFoot: v(0.45, 0, -0.6), leadYaw: 75, leadToe: 0, backFoot: v(-0.25, 0, 0.6), backYaw: 85, backToe: 0,
    glove: v(0.85, 2.7, -0.1), hand: v(0.9, 2.85, 0.1), leadPole: v(-0.3, -0.6, -1), backPole: v(-0.3, -0.6, 1), gaze: [85, -20],
  },
  // Turned half side on, hands together at the chest, the front foot off the ground: a hop on the back one.
  gather: {
    hip: v(0, 2.72, -0.05), hipYaw: 25, shoulderYaw: 15, bend: 8, back: 0,
    leadFoot: v(0.55, 0.3, 0), leadYaw: 45, leadToe: 15, backFoot: v(-0.25, 0, 0), backYaw: 5, backToe: 0,
    glove: v(0.1, 4.0, 0.95), hand: v(0.05, 4.05, 0.88), leadPole: v(0.6, -1, 0.2), backPole: v(-0.8, -0.8, 0.2), gaze: [84, -2],
  },
  // The stride: side on, the glove out to the target and the arm up behind, the elbow at the shoulder.
  cocked: {
    hip: v(0.1, 2.48, -0.08), hipYaw: 32, shoulderYaw: 2, bend: 6, back: 10,
    leadFoot: v(1.55, 0, 0.1), leadYaw: 60, leadToe: 0, backFoot: v(-1.15, 0.05, 0), backYaw: 8, backToe: 8,
    glove: v(1.5, 4.55, 0.35), hand: v(-1.25, 5.15, 0.15), leadPole: v(0, -1, 0.4), backPole: v(-1, -0.5, -0.1), gaze: [88, -2],
  },
  // Letting go: chest to the target, over the front leg, the hand out in front, the glove pulled in.
  release: {
    hip: v(0.55, 2.45, 0), hipYaw: 86, shoulderYaw: 98, bend: -5, back: -20,
    leadFoot: v(1.55, 0, 0.1), leadYaw: 80, leadToe: 0, backFoot: v(-0.85, 0.32, 0.1), backYaw: 62, backToe: 42,
    glove: v(1.35, 3.35, -0.55), hand: v(2.25, 5.1, 0.95), leadPole: v(-0.6, -0.8, -0.7), backPole: v(-0.2, -0.3, 1), gaze: [90, -4],
  },
  // Round and down across the body, the back leg coming through.
  follow: {
    hip: v(0.85, 2.42, 0), hipYaw: 100, shoulderYaw: 130, bend: -4, back: -42,
    leadFoot: v(1.55, 0, 0.1), leadYaw: 85, leadToe: 0, backFoot: v(0.35, 0.3, 0.4), backYaw: 84, backToe: 38,
    glove: v(1.7, 3.0, -0.95), hand: v(2.45, 2.5, -0.45), leadPole: v(-0.8, -0.5, -0.8), backPole: v(0.4, -0.3, 1), gaze: [90, -2],
  },
};

// Getting the ball, facing it: `p` is towards it.
const SCOOP = {
  hip: v(-0.35, 1.5, 0), hipYaw: 90, shoulderYaw: 90, bend: 0, back: -60,
  leadFoot: v(0.4, 0, -1.0), leadYaw: 70, leadToe: 0, backFoot: v(-0.2, 0, 1.0), backYaw: 108, backToe: 0,
  glove: v(1.75, 0.3, -0.2), hand: v(1.65, 0.75, 0.15), leadPole: v(-0.2, 0.2, -1), backPole: v(-0.2, 0.2, 1), gaze: [90, -50],
};
const UPRIGHT = {
  hip: v(-0.05, 2.9, 0), hipYaw: 90, shoulderYaw: 82, bend: 0, back: -6,
  leadFoot: v(0.3, 0, -0.55), leadYaw: 80, leadToe: 0, backFoot: v(-0.2, 0, 0.55), backYaw: 98, backToe: 0,
  glove: v(1.15, 3.4, -0.3), hand: v(0.95, 3.35, 0.15), leadPole: v(-0.2, -0.9, -0.8), backPole: v(-0.2, -0.9, 0.8), gaze: [90, 0],
};

// The first baseman's stretch for a throw: the back foot on the bag behind him, the long stride and the glove to the ball.
const STRETCH = {
  hip: v(0.05, 2.1, 0), hipYaw: 70, shoulderYaw: 55, bend: 0, back: -24,
  leadFoot: v(1.6, 0, -0.1), leadYaw: 85, leadToe: 0, backFoot: v(-1.3, 0.12, 0.1), backYaw: 35, backToe: 30,
  glove: v(2.3, 3.4, -0.2), hand: v(0.3, 3.0, 1.15), leadPole: v(-0.2, -0.9, -0.5), backPole: v(-0.6, -0.6, 0.8), gaze: [90, 0],
};

/** A key as a pose: the arms put on to its hands, with `p` forward and `f` to the figure's right. */
function poseOf(k, { face = 'focus', lift = 0 } = {}) {
  const body = trunk(k);
  const arm = (shoulder, hand, pole) => {
    const { joint, end } = bendJoint(shoulder, hand, BODY.upperArm, BODY.forearm, pole);
    return { Elbow: joint, Hand: end };
  };
  const lead = { ...body.lead, ...arm(body.lead.Shoulder, k.glove, k.leadPole) };
  const back = { ...body.back, ...arm(body.back.Shoulder, k.hand, k.backPole) };
  const way = (a) => ({ r: a.f, u: a.u, f: a.p });
  const at = (a) => ({ r: a.f, u: a.u + lift, f: a.p });
  const spot = (name, a) => (name === 'Toe' ? way(a) : at(a));
  const joints = { hip: at(body.hip), neck: at(body.neck), head: at(add(body.neck, unit(add(body.spine, v(0, 1.2, 0))), BODY.neck)), gaze: way(facing(...k.gaze)) };
  for (const [name, a] of Object.entries(lead)) joints[`l${name}`] = spot(name, a);
  for (const [name, a] of Object.entries(back)) joints[`r${name}`] = spot(name, a);
  // Across the shoulders and the hips to his right: away from his lead side.
  joints.across = way(v(-body.across.p, -body.across.u, -body.across.f));
  joints.hipAcross = way(v(-body.hipAcross.p, -body.hipAcross.u, -body.hipAcross.f));
  return { view: 'solid', face, look: { x: 0, y: 0 }, lift, turn: 0, joints: rebone(joints) };
}

const mixKeys = (a, b, k) => {
  const mix = (x, y) => (typeof x === 'number' ? x + (y - x) * k
    : Array.isArray(x) ? x.map((_, i) => mix(x[i], y[i])) : Object.fromEntries(Object.keys(x).map((n) => [n, mix(x[n], y[n])])));
  return mix(a, b);
};

/** Getting a ball `z` feet up, in front of him: down for a low one, up on his toes for a high one, off the ground for one higher still. */
export function getPose(z) {
  if (z < 3.2) {
    const k = Math.max(0, Math.min(1, (z - 0.3) / 2.9));
    const key = mixKeys(SCOOP, UPRIGHT, k);
    return poseOf({ ...key, glove: { ...key.glove, u: Math.max(0.3, z) } });
  }
  const shoulder = trunk(UPRIGHT).lead.Shoulder;
  const highest = shoulder.u + ARM - 0.15;
  const lift = Math.max(0, z - highest);
  const u = z - lift;
  // The higher it is, the nearer over his head.
  const out = Math.min(1.15, Math.sqrt(Math.max(0.01, (ARM - 0.05) ** 2 - (u - shoulder.u) ** 2)) + shoulder.p);
  const glove = v(out, u, -0.35);
  const two = z < 6.6 ? add(glove, v(-0.15, -0.15, 0.45)) : v(0.5, 4.2, 0.9);
  const key = { ...UPRIGHT, glove, hand: two, gaze: [90, Math.min(55, Math.max(0, (u - 4.6) * 28))] };
  if (lift > 0.3) Object.assign(key, { leadFoot: v(0.2, 0.15, -0.4), leadToe: 30, backFoot: v(-0.35, 0.5, 0.35), backToe: 45 });
  return poseOf(key, { lift, face: lift > 0.3 ? 'yell' : 'focus' });
}

/** Stretching for a throw `z` feet up, a foot on the bag. */
export function stretchPose(z) {
  const u = Math.max(1, Math.min(5, z));
  return poseOf({ ...STRETCH, glove: { ...STRETCH.glove, u, p: 2.3 - 0.15 * Math.abs(u - 3.4) } });
}

const THROWS = Object.fromEntries(Object.entries(THROW).map(([name, key]) => [name, poseOf(key)]));
const CHEST = poseOf({ ...UPRIGHT, glove: v(0.75, 3.4, -0.1), hand: v(0.75, 3.5, 0.12), back: -8 });
// Laid out headlong for a ball, the glove out in front, and down on the grass.
const LAID_OUT = {
  hip: v(-1.1, 1.15, 0), hipYaw: 90, shoulderYaw: 90, bend: 0, back: -80,
  leadFoot: v(-3.9, 1.0, -0.4), leadYaw: 90, leadToe: 70, backFoot: v(-3.7, 1.35, 0.4), backYaw: 90, backToe: 70,
  glove: v(2.45, 1.2, -0.45), hand: v(1.9, 0.75, 0.8), leadPole: v(0, -0.6, -1), backPole: v(0, -0.6, 1), gaze: [90, 8],
};
const DOWN = poseOf({
  ...LAID_OUT, hip: v(-1.1, 0.42, 0), back: -86, leadFoot: v(-3.9, 0.3, -0.45), backFoot: v(-3.75, 0.45, 0.45),
  glove: v(2.4, 0.4, -0.5), hand: v(1.2, 0.25, 1.0),
});
const divePose = (z) => poseOf({ ...LAID_OUT, glove: { ...LAID_OUT.glove, u: Math.max(0.5, Math.min(2.6, z)) } }, { face: 'yell' });
const CROUCH = solidOf(POSES.crouch);
const TAG = solidOf(reachPose({ x: 1.3, y: 0.45 }).pose);

/** An outfielder's hop into his throw: the gather off the ground. */
const HOP = (() => {
  const key = THROW.gather;
  return poseOf({ ...key, backFoot: v(-0.2, 0.12, 0), backToe: 22 }, { lift: 0.4 });
})();

/** The turn to add to `from` to get to `to` the short way round. */
export function turnBetween(from, to) {
  const d = to - from;
  return d - Math.round(d / (2 * Math.PI)) * 2 * Math.PI;
}

/**
 * A fielder's acts (in time order) as movements: each a stretch of time with the key positions and the way he faces
 * through it. Acts that run into each other are one movement.
 * @param {Act[]} acts
 * @param {boolean} [hops] he crow-hops into a throw (an outfielder)
 * @returns {{start:number, full:number, leave:number, end:number, frames:{at:number, pose:object}[], faces:{at:number, face:number|null}[]}[]}
 */
export function movement(acts, hops = false) {
  const T = MOVE_TIMES;
  const groups = [];
  let got = null;
  for (const act of [...acts].sort((a, b) => a.at - b.at)) {
    const frames = [];
    const faces = [];
    let start;
    if (act.kind === 'throw') {
      const since = got?.at ?? act.at - 0.6;
      const hold = Math.max(0.2, act.at - since);
      const cocked = act.at - Math.min(T.cocked, 0.28 * hold);
      const gather = Math.max(since + 0.5 * hold, act.at - T.gather);
      start = since;
      if (got?.kind === 'field') frames.push({ at: since + 0.24 * hold, pose: THROWS.funnel });
      else if (got?.kind === 'dive') frames.push({ at: since + 0.18 * hold, pose: DOWN }, { at: since + 0.4 * hold, pose: CROUCH });
      else frames.push({ at: since + 0.22 * hold, pose: CHEST });
      // (With time to spare he is up and set, watching his man get there.)
      if (gather - (since + 0.5 * hold) > 0.2) frames.push({ at: since + 0.3 + 0.2 * (gather - since), pose: THROWS.gather });
      frames.push({ at: gather, pose: hops ? HOP : THROWS.gather }, { at: cocked, pose: THROWS.cocked }, { at: act.at, pose: THROWS.release },
        { at: act.at + T.follow, pose: THROWS.follow }, { at: act.at + T.follow + T.held, pose: THROWS.follow });
      faces.push({ at: since + 0.12 * hold, face: got?.face ?? act.face }, { at: cocked, face: act.face }, { at: act.at + T.follow + T.held, face: act.face });
      got = null;
    } else if (act.kind === 'tag') {
      start = act.at - 0.15;
      frames.push({ at: act.at, pose: TAG }, { at: act.at + 0.2, pose: TAG });
    } else {
      start = act.at - T.in;
      const pose = act.kind === 'dive' ? divePose(act.z) : act.stretch ? stretchPose(act.z) : getPose(act.z);
      frames.push({ at: act.at, pose });
      faces.push({ at: act.at, face: act.face });
      got = act;
    }
    const last = groups.at(-1);
    if (last && start <= last.frames.at(-1).at + T.out + T.in) {
      last.frames.push(...frames);
      last.faces.push(...faces);
    } else groups.push({ start, frames, faces, acts: [] });
    groups.at(-1).acts.push(act);
  }
  for (const g of groups) {
    // Two acts on top of each other (a hand-off): in order, a moment apart.
    g.frames.sort((a, b) => a.at - b.at);
    const tail = g.acts.at(-1);
    if (tail.kind === 'field') g.frames.push({ at: tail.at + 0.35, pose: THROWS.funnel }, { at: tail.at + 0.7, pose: CHEST });
    if (tail.kind === 'catch' || tail.kind === 'take') g.frames.push({ at: tail.at + 0.14, pose: g.frames.at(-1).pose }, { at: tail.at + 0.4, pose: CHEST });
    if (tail.kind === 'dive') g.frames.push({ at: tail.at + 0.16, pose: DOWN }, { at: tail.at + 0.5, pose: DOWN }, { at: tail.at + 0.95, pose: CROUCH });
    g.full = g.frames[0].at;
    g.leave = g.frames.at(-1).at;
    g.end = g.leave + (tail.kind === 'throw' ? T.after : T.out);
    let face = null;
    for (const f of g.faces) {
      if (face !== null) f.face = face + turnBetween(face, f.face);
      face = f.face;
    }
  }
  return groups;
}

const smooth = (u) => { const k = Math.max(0, Math.min(1, u)); return k * k * (3 - 2 * k); };

/**
 * A fielder at `t`, whose running or standing (`base`: a pose, and the way he faces in radians) his movements carry him
 * out of and back into.
 * @param {ReturnType<typeof movement>} groups
 * @returns {{pose:object, face:number, weight:number}|null} null while he is in none of them
 */
export function movementAt(groups, t, base) {
  const g = groups.find((q) => t > q.start && t < q.end);
  if (!g) return null;
  const weight = t < g.full ? smooth((t - g.start) / (g.full - g.start)) : t > g.leave ? 1 - smooth((t - g.leave) / (g.end - g.leave)) : 1;
  const pose = solidBetween(g.frames, t);
  let face = base.face;
  if (g.faces.length) {
    const at = g.faces.length === 1 ? g.faces[0].face : curve(g.faces.map((q) => q.at), g.faces.map((q) => q.face), t);
    face = base.face + turnBetween(base.face, at) * weight;
  }
  return { pose: blendSolid(base.pose, pose, weight), face, weight };
}

/** Which hand has the ball at `t`, as far from the glove (0) to the throwing hand (1), for someone who throws it at `release`. */
export function inThrowingHand(t, release) {
  return smooth((t - release + MOVE_TIMES.gather) / 0.2);
}
