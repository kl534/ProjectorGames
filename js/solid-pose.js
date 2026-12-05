// What solid (three-dimensional) poses are made with, kept free of the browser: vectors, the joint between two bones, a
// body's spine, shoulders, hips and legs from a few numbers, smooth curves through key positions, and turning the flat
// poses of fielders-choice-players.js into solid ones so any two can be blended. batting-pose.js and fielding-pose.js
// build on it.
//
// A body is worked out in `p`, `u`, `f`: for someone standing side on, `p` is towards what his left (or lead) side is
// turned to (the pitcher, or where he throws), `u` up, and `f` the way he would face side on. A yaw of 0 (degrees) faces `f`
// and one of 90 faces `p`.

import { BODY } from './fielders-choice-players.js';
import { liftPose } from './fielders-choice-models.js';

/** @typedef {{p:number, u:number, f:number}} Vec */
/** @typedef {{r:number, u:number, f:number}} Joint3 feet to a figure's right, up and forward */

export const DEG = Math.PI / 180;
export const ARM = BODY.upperArm + BODY.forearm;
const HIP_HALF = 0.36; // from the middle of the hips to each hip joint

export const v = (p, u, f) => ({ p, u, f });
export const add = (a, b, k = 1) => v(a.p + b.p * k, a.u + b.u * k, a.f + b.f * k);
export const sub = (a, b) => add(a, b, -1);
export const dot = (a, b) => a.p * b.p + a.u * b.u + a.f * b.f;
export const length = (a) => Math.hypot(a.p, a.u, a.f);
export const unit = (a) => { const d = length(a) || 1; return v(a.p / d, a.u / d, a.f / d); };

/** The way a yaw (and how far up or down from level) points. */
export const facing = (yaw, pitch = 0) => v(Math.sin(yaw * DEG) * Math.cos(pitch * DEG), Math.sin(pitch * DEG), Math.cos(yaw * DEG) * Math.cos(pitch * DEG));
/** The way the lead side is, for hips or shoulders turned by a yaw. */
export const leadOf = (yaw) => v(Math.cos(yaw * DEG), 0, -Math.sin(yaw * DEG));

/**
 * A smooth curve through values at times that never goes past them (a monotone cubic), so the swing flows through its
 * keys at speed rather than stopping at each, and starts and ends at rest.
 */
export function curve(times, values, t) {
  const n = times.length;
  if (t <= times[0]) return values[0];
  if (t >= times[n - 1]) return values[n - 1];
  let i = 0;
  while (t > times[i + 1]) i++;
  const step = (k) => (values[k + 1] - values[k]) / (times[k + 1] - times[k]);
  const slope = (k) => {
    if (k === 0 || k === n - 1) return 0;
    const a = step(k - 1);
    const b = step(k);
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  };
  const h = times[i + 1] - times[i];
  const s = (t - times[i]) / h;
  const s2 = s * s;
  const s3 = s2 * s;
  return values[i] * (2 * s3 - 3 * s2 + 1) + slope(i) * h * (s3 - 2 * s2 + s) + values[i + 1] * (3 * s2 - 2 * s3) + slope(i + 1) * h * (s3 - s2);
}

/** The key part of the way through key frames [{at, key}] at `t`, each number on a smooth curve; keys are numbers, pairs and vectors by name. */
export function betweenKeys(frames, t) {
  const times = frames.map((fr) => fr.at);
  const like = frames[0].key;
  const out = {};
  for (const [name, value] of Object.entries(like)) {
    const on = (get) => curve(times, frames.map((fr) => get(fr.key[name])), t);
    if (typeof value === 'number') out[name] = on((x) => x);
    else if (Array.isArray(value)) out[name] = value.map((_, i) => on((x) => x[i]));
    else out[name] = Object.fromEntries(Object.keys(value).map((k) => [k, on((x) => x[k])]));
  }
  return out;
}

/** The joint between two bones `a` and `b` long from `from` to `to` (brought within reach), bent the way `pole` points. */
export function bendJoint(from, to, a, b, pole) {
  const d = sub(to, from);
  const dist = Math.max(1e-6, length(d));
  const dir = unit(d);
  const reach = Math.min(a + b - 1e-4, Math.max(Math.abs(a - b) + 1e-4, dist));
  const end = Math.abs(reach - dist) < 1e-9 ? to : add(from, dir, reach);
  const along = (a * a + reach * reach - b * b) / (2 * reach);
  let side = add(pole, dir, -dot(pole, dir));
  if (length(side) < 1e-6) side = add(v(0, -1, 0), dir, dir.u);
  return { joint: add(add(from, dir, along), unit(side), Math.sqrt(Math.max(0, a * a - along * along))), end };
}

/**
 * The trunk and legs of a key: `hip` the middle of the hips, `hipYaw` and `shoulderYaw` the way each faces, the spine tipped
 * forward (to `f`) by `bend` and away from `p` by `back`, and for each foot where it is, its yaw and how far its toes point
 * down.
 */
export function trunk(k) {
  const hip = k.hip;
  const spine = unit(v(-Math.tan(k.back * DEG), 1, Math.tan(k.bend * DEG)));
  const neck = add(hip, spine, BODY.torso);
  // The shoulders are square to the spine, however it leans.
  const flat = leadOf(k.shoulderYaw);
  const across = unit(add(flat, spine, -dot(flat, spine)));
  const hipAcross = leadOf(k.hipYaw);
  const drop = add(neck, spine, -BODY.shoulderDrop);
  const leg = (from, foot, yaw) => bendJoint(from, foot, BODY.thigh, BODY.shin, facing(yaw));
  const leadHip = add(hip, hipAcross, HIP_HALF);
  const backHip = add(hip, hipAcross, -HIP_HALF);
  const leadLeg = leg(leadHip, k.leadFoot, k.leadYaw);
  const backLeg = leg(backHip, k.backFoot, k.backYaw);
  return {
    hip, neck, spine, across, hipAcross,
    lead: { Shoulder: add(drop, across, BODY.shoulderHalf), Hip: leadHip, Knee: leadLeg.joint, Foot: leadLeg.end, Toe: facing(k.leadYaw, -k.leadToe) },
    back: { Shoulder: add(drop, across, -BODY.shoulderHalf), Hip: backHip, Knee: backLeg.joint, Foot: backLeg.end, Toe: facing(k.backYaw, -k.backToe) },
  };
}

// ---- Any pose as a solid one ---------------------------------------------------------------------------

const AHEAD = { r: 0, u: 0, f: 1 };
const ACROSS = { r: 1, u: 0, f: 0 };
const PARTS = ['Shoulder', 'Elbow', 'Hand', 'Hip', 'Knee', 'Foot', 'Toe'];

/** A pose as a solid one: each joint in three dimensions, left being the figure's own left (a pose drawn from the front has them by the screen). */
export function solidOf(pose) {
  if (pose.view === 'solid') return { ...pose, joints: { gaze: AHEAD, across: ACROSS, hipAcross: ACROSS, lToe: AHEAD, rToe: AHEAD, ...pose.joints } };
  const flat = { ...liftPose(pose) };
  const joints = { hip: flat.hip, neck: flat.neck, head: flat.head, gaze: AHEAD, across: ACROSS, hipAcross: ACROSS, lToe: AHEAD, rToe: AHEAD };
  const swap = pose.view === 'front';
  for (const part of PARTS) {
    if (part === 'Toe') continue;
    joints[`l${part}`] = flat[(swap ? 'r' : 'l') + part];
    joints[`r${part}`] = flat[(swap ? 'l' : 'r') + part];
  }
  return { view: 'solid', face: pose.face, look: { x: 0, y: 0 }, lift: pose.lift ?? 0, turn: 0, joints };
}

const unit3 = (a) => { const d = Math.hypot(a.r, a.u, a.f) || 1; return { r: a.r / d, u: a.u / d, f: a.f / d }; };

/**
 * The elbows and knees put back at a bone's length from each end of a limb, bent the way they were; one that is nearly
 * straight bends as a body does (knees to the front, elbows back and down), so that none flips as two poses are blended.
 */
export function rebone(joints) {
  const spine = sub(v(joints.neck.r, joints.neck.u, joints.neck.f), v(joints.hip.r, joints.hip.u, joints.hip.f));
  const right = v(joints.hipAcross.r, joints.hipAcross.u, joints.hipAcross.f);
  const front = unit(v(right.u * spine.f - right.f * spine.u, right.f * spine.p - right.p * spine.f, right.p * spine.u - right.u * spine.p));
  const natural = { Knee: front, Elbow: unit(add(v(0, -1, 0), front, -0.4)) };
  const as = (a) => v(a.r, a.u, a.f);
  const is = (a) => ({ r: a.p, u: a.u, f: a.f });
  for (const s of ['l', 'r']) {
    for (const [top, mid, end, a, b] of [['Shoulder', 'Elbow', 'Hand', BODY.upperArm, BODY.forearm], ['Hip', 'Knee', 'Foot', BODY.thigh, BODY.shin]]) {
      const from = as(joints[s + top]);
      const to = as(joints[s + end]);
      const was = as(joints[s + mid]);
      const pole = sub(was, add(from, sub(to, from), 0.5));
      // (A knee never bends backwards at all.)
      const want = mid === 'Knee' ? STRAIGHT - dot(pole, front) : 2 * (STRAIGHT - length(pole));
      const bent = bendJoint(from, to, a, b, add(pole, natural[mid], Math.max(0, want)));
      joints[s + mid] = is(bent.joint);
      joints[s + end] = is(bent.end);
    }
  }
  return joints;
}

const STRAIGHT = 0.35; // an elbow or knee nearer than this (feet) to the line between its ends is nearly straight
const DIRECTIONS = new Set(['gaze', 'across', 'hipAcross', 'lToe', 'rToe']);

/** A pose on smooth curves through solid key poses [{at, pose}] at `t`, its bones kept at their lengths. */
export function solidBetween(frames, t) {
  if (t <= frames[0].at) return frames[0].pose;
  if (t >= frames.at(-1).at) return frames.at(-1).pose;
  const times = frames.map((fr) => fr.at);
  const joints = {};
  for (const name of Object.keys(frames[0].pose.joints)) {
    const on = (k) => curve(times, frames.map((fr) => fr.pose.joints[name][k]), t);
    const at = { r: on('r'), u: on('u'), f: on('f') };
    joints[name] = DIRECTIONS.has(name) ? unit3(at) : at;
  }
  const next = frames.find((fr) => fr.at >= t).pose;
  return { ...next, lift: curve(times, frames.map((fr) => fr.pose.lift ?? 0), t), joints: rebone(joints) };
}

/** A pose part of the way (`k`, 0–1) from one to another, whichever way each was drawn. */
export function blendSolid(a, b, k) {
  if (k <= 0) return a;
  if (k >= 1) return b;
  return solidBetween([{ at: 0, pose: solidOf(a) }, { at: 1, pose: solidOf(b) }], k);
}
