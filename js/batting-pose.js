// How a batter stands, takes a pitch and swings, in three dimensions, kept free of the browser so it is unit-tested. A
// flat drawing can't hold a swing (the hips turn, then the shoulders, then the bat comes round), so unlike the poses in
// fielders-choice-players.js these are solid: `battingPose` gives each joint as feet to the batter's right, up and
// forward, with the hips, shoulders, feet and eyes turned their own ways, as fielders-choice-models.js draws them.
//
// Everything is worked out for a batter facing the plate, in feet from between his feet: `p` towards the pitcher, `u` up
// and `f` forward, to the plate. He has a lead side (towards the pitcher: a right-hander's left) and a back side; which
// is left and which right is decided only at the end (`handed`), so a left-hander is exactly a right-hander's mirror
// image. Angles are in degrees: a yaw of 0 faces the plate and 90 the pitcher; the bat's azimuth is 0 pointing at the
// catcher, 90 over the plate, 180 at the pitcher and 270 behind the batter. The key positions say where the hips, feet,
// hands and bat are, and the elbows and knees follow from the length of the bones.

import { BODY } from './fielders-choice-players.js';
import { ARM, DEG, add, bendJoint, betweenKeys, facing, length, sub, trunk, unit, v } from './solid-pose.js';

/** @typedef {import('./solid-pose.js').Vec} Vec towards the pitcher, up, and forward to the plate */

const HANDS_APART = 0.15; // each hand this far along the handle from the middle of the grip
/** From the middle of the grip to the end of the bat, and to the part of it that should meet the ball. */
export const BAT = { tip: 2.5, sweet: 2.0, sweetMin: 1.6, sweetMax: 2.3 };

/** The middle of the strike zone as a batter in the box sees it, over the front of the plate: where he swings if not told. */
export const DEFAULT_TARGET = { p: 1.4, u: 2.5, f: 2.8 };
// He doesn't chase further than this, however far off the pitch was (feet).
const TARGET_LIMITS = { p: [0.8, 1.6], u: [1.2, 4.4], f: [1.5, 4] };

/** When each part of a swing comes, in milliseconds from meeting the ball. */
export const SWING_MS = { stance: -260, load: -170, plant: -95, slot: -42, contact: 0, extend: 60, wrap: 130, finish: 220 };

const clamp = (x, [lo, hi]) => Math.max(lo, Math.min(hi, x));

/** The way the bat points. */
const batDirection = (az, el) => v(-Math.cos(az * DEG) * Math.cos(el * DEG), Math.sin(el * DEG), Math.sin(az * DEG) * Math.cos(el * DEG));

/**
 * The key positions. `hip` is the middle of the hips; `bend` tips the spine forward (to the plate) and `back` towards the
 * catcher; each foot has its yaw and how far its toes point down (a raised heel); `grip` is the middle of the two hands
 * on the bat; `leadPole` and `backPole` are the ways the elbows point; `gaze` is the yaw and pitch of the eyes.
 */
const KEYS = {
  // Side on to the pitcher, feet a little wider than the shoulders, knees bent, bat up over the back shoulder.
  stance: {
    hip: v(-0.06, 2.8, -0.24), hipYaw: 0, shoulderYaw: -8, bend: 17, back: 2,
    leadFoot: v(0.95, 0, 0), leadYaw: 14, leadToe: 0, backFoot: v(-0.95, 0, 0), backYaw: -2, backToe: 0,
    grip: v(-0.82, 4.36, 0.78), az: -42, el: 52, leadPole: v(0.1, -1, 0.35), backPole: v(-0.75, -0.7, 0.05), gaze: [80, -6],
  },
  // The weight goes back and the front knee lifts; the hands go back as the shoulders turn in.
  load: {
    hip: v(-0.26, 2.75, -0.24), hipYaw: -12, shoulderYaw: -22, bend: 18, back: 3,
    leadFoot: v(0.85, 0.32, 0.05), leadYaw: 4, leadToe: 22, backFoot: v(-0.95, 0, 0), backYaw: -2, backToe: 0,
    grip: v(-1.15, 4.4, 0.66), az: -52, el: 46, leadPole: v(0.1, -1, 0.35), backPole: v(-0.75, -0.65, -0.1), gaze: [80, -6],
  },
  // The front foot is down, the hips have begun to open, and the hands are still back.
  plant: {
    hip: v(0.0, 2.68, -0.24), hipYaw: 22, shoulderYaw: -16, bend: 20, back: 6,
    leadFoot: v(1.3, 0, 0.05), leadYaw: 38, leadToe: 0, backFoot: v(-0.95, 0.04, 0), backYaw: 14, backToe: 5,
    grip: v(-0.95, 4.1, 0.82), az: -28, el: 34, leadPole: v(0.15, -1, 0.3), backPole: v(-0.6, -0.8, 0.1), gaze: [82, -9],
  },
  // The back elbow tucks in and the bat lies flat behind the hands.
  slot: {
    hip: v(0.1, 2.64, -0.22), hipYaw: 54, shoulderYaw: 20, bend: 22, back: 9,
    leadFoot: v(1.3, 0, 0.05), leadYaw: 45, leadToe: 0, backFoot: v(-0.92, 0.14, 0), backYaw: 40, backToe: 18,
    grip: v(-0.02, 3.5, 1.12), az: 22, el: 4, leadPole: v(0.2, -0.9, 0.2), backPole: v(-0.3, -1, 0.1), gaze: [84, -17],
  },
  // The ball (aimed at it by `contactKey`): hips open against a firm front leg, the head down behind it.
  contact: {
    hip: v(0.17, 2.67, -0.18), hipYaw: 76, shoulderYaw: 55, bend: 22, back: 12,
    leadFoot: v(1.3, 0, 0.05), leadYaw: 50, leadToe: 0, backFoot: v(-0.85, 0.26, 0), backYaw: 64, backToe: 32,
    grip: v(0.95, 3.1, 0.9), az: 90, el: -14, leadPole: v(0.1, -0.85, -0.4), backPole: v(-0.35, -1, 0.1), gaze: [62, -32],
  },
  // Both arms out long, through the ball.
  extend: {
    hip: v(0.22, 2.7, -0.16), hipYaw: 86, shoulderYaw: 84, bend: 18, back: 13,
    leadFoot: v(1.3, 0, 0.05), leadYaw: 52, leadToe: 0, backFoot: v(-0.82, 0.32, 0.02), backYaw: 74, backToe: 38,
    grip: v(1.4, 3.6, 0.6), az: 168, el: 0, leadPole: v(0, -0.8, -0.6), backPole: v(-0.1, -1, 0.2), gaze: [74, -20],
  },
  // Round and up over the front shoulder.
  wrap: {
    hip: v(0.25, 2.73, -0.16), hipYaw: 92, shoulderYaw: 106, bend: 13, back: 10,
    leadFoot: v(1.3, 0, 0.05), leadYaw: 54, leadToe: 0, backFoot: v(-0.78, 0.36, 0.03), backYaw: 80, backToe: 42,
    grip: v(0.92, 4.5, -0.3), az: 252, el: 22, leadPole: v(0.1, -0.7, -0.7), backPole: v(0.5, -0.8, 0.4), gaze: [86, -2],
  },
  finish: {
    hip: v(0.27, 2.75, -0.15), hipYaw: 95, shoulderYaw: 120, bend: 9, back: 7,
    leadFoot: v(1.3, 0, 0.05), leadYaw: 55, leadToe: 0, backFoot: v(-0.75, 0.38, 0.03), backYaw: 82, backToe: 44,
    grip: v(0.42, 4.85, -0.62), az: 318, el: -8, leadPole: v(0.2, -0.75, -0.7), backPole: v(0.75, -0.55, 0.4), gaze: [90, 4],
  },
  // A pitch let go by: the stride taken, the hands kept back, the eyes following the ball in.
  watch: {
    hip: v(-0.04, 2.74, -0.24), hipYaw: 10, shoulderYaw: -14, bend: 18, back: 4,
    leadFoot: v(1.15, 0, 0.03), leadYaw: 26, leadToe: 0, backFoot: v(-0.95, 0, 0), backYaw: 4, backToe: 0,
    grip: v(-0.98, 4.33, 0.75), az: -40, el: 46, leadPole: v(0.1, -1, 0.35), backPole: v(-0.7, -0.75, 0.05), gaze: [58, -26],
  },
  past: {
    hip: v(-0.05, 2.75, -0.24), hipYaw: 8, shoulderYaw: -12, bend: 17, back: 3,
    leadFoot: v(1.15, 0, 0.03), leadYaw: 26, leadToe: 0, backFoot: v(-0.95, 0, 0), backYaw: 4, backToe: 0,
    grip: v(-0.92, 4.33, 0.77), az: -40, el: 48, leadPole: v(0.1, -1, 0.35), backPole: v(-0.7, -0.75, 0.05), gaze: [25, -22],
  },
};

/** The contact key with the bat laid on the ball at `target`: the knees, the spine and the hands go down or out to it. */
function contactKey(target) {
  const t = v(clamp(target.p, TARGET_LIMITS.p), clamp(target.u, TARGET_LIMITS.u), clamp(target.f, TARGET_LIMITS.f));
  const key = KEYS.contact;
  const low = DEFAULT_TARGET.u - t.u; // + for a low pitch
  const out = t.f - DEFAULT_TARGET.f; // + for an outside one
  const hip = add(key.hip, v(0, Math.max(-0.3, Math.min(0.1, -0.16 * low)), 0.1 * out));
  const bend = key.bend + clamp(7 * low, [-10, 12]) + clamp(9 * out, [-12, 10]);
  let grip = add(key.grip, v(out < 0 ? -0.15 * out : -0.1 * out, -0.5 * low, 0.38 * out));
  // An inside pitch is hit further along the hands' way, with the bat no closer to the ball than its thick part.
  const reach = length(sub(t, grip));
  const dir = unit(sub(t, grip));
  grip = add(grip, dir, reach - clamp(reach, [BAT.sweetMin, BAT.sweetMax]));
  return { ...key, hip, bend, grip, target: t };
}

// ---- The bones ---------------------------------------------------------------------------------------

/** Everything about a key's body: every joint, for a lead and a back side. */
function skeleton(k, target = null) {
  const body = trunk(k);
  const leadShoulder = body.lead.Shoulder;
  const backShoulder = body.back.Shoulder;

  // The hands on the bat, brought to where both arms reach.
  let grip = k.grip;
  let dir = batDirection(k.az, k.el);
  for (let i = 0; i < 16; i++) {
    if (target) dir = unit(sub(target, grip));
    for (const [shoulder, along] of [[leadShoulder, -HANDS_APART], [backShoulder, HANDS_APART]]) {
      const hand = add(grip, dir, along);
      const gap = sub(hand, shoulder);
      const over = length(gap) - (ARM - 0.03);
      if (over > 0) grip = add(grip, unit(gap), -over);
    }
  }
  if (target) dir = unit(sub(target, grip));
  const leadHand = add(grip, dir, -HANDS_APART);
  const backHand = add(grip, dir, HANDS_APART);

  const arm = (shoulder, hand, pole) => ({ Elbow: bendJoint(shoulder, hand, BODY.upperArm, BODY.forearm, pole).joint, Hand: hand });
  return {
    ...body, head: add(body.neck, unit(v(0, 1, 0.22)), BODY.neck),
    lead: { ...body.lead, ...arm(leadShoulder, leadHand, k.leadPole) },
    back: { ...body.back, ...arm(backShoulder, backHand, k.backPole) },
    gaze: facing(k.gaze[0], k.gaze[1]), grip, dir, batTip: add(grip, dir, BAT.tip),
  };
}

/**
 * A pose to draw, from a skeleton with a lead and a back side: a right-hander's lead side is his left, towards the
 * pitcher as he faces the plate, and a left-hander's is his right.
 * @param {'R'|'L'} bats
 */
function handed(sk, bats, face) {
  const k = bats === 'L' ? 1 : -1; // how much of the figure's right the pitcher is
  const at = (a) => ({ r: k * a.p, u: a.u, f: a.f });
  const joints = { hip: at(sk.hip), neck: at(sk.neck), head: at(sk.head), batTip: at(sk.batTip), gaze: at(sk.gaze) };
  const [leadSide, backSide] = bats === 'L' ? ['r', 'l'] : ['l', 'r'];
  for (const [side, part] of [[leadSide, sk.lead], [backSide, sk.back]]) {
    for (const [name, a] of Object.entries(part)) joints[side + name] = at(a);
  }
  // Across the shoulders and the hips to his right.
  const right = (a) => at(v(k * a.p, k * a.u, k * a.f));
  joints.across = right(sk.across);
  joints.hipAcross = right(sk.hipAcross);
  return { view: 'solid', face, look: { x: 0, y: 0 }, lift: 0, turn: 0, joints };
}

/**
 * A batter's pose `ms` milliseconds from when the ball reaches the plate (before it, less than 0).
 * @param {object} [o]
 * @param {'R'|'L'} [o.bats]
 * @param {'stance'|'swing'|'take'} [o.move] standing in, swinging, or letting the pitch go
 * @param {number} [o.ms]
 * @param {Vec} [o.target] where his bat should be as the ball comes (feet at his own size), for a swing
 * @returns {import('./fielders-choice-players.js').Pose}
 */
export function battingPose({ bats = 'R', move = 'stance', ms = 0, target = DEFAULT_TARGET } = {}) {
  if (move === 'stance') return handed(skeleton(KEYS.stance), bats, 'focus');
  if (move === 'take') {
    const key = betweenKeys([
      { at: SWING_MS.stance, key: KEYS.stance }, { at: -150, key: KEYS.load }, { at: 0, key: KEYS.watch },
      { at: 200, key: KEYS.past }, { at: 650, key: KEYS.stance },
    ], ms);
    return handed(skeleton(key), bats, 'focus');
  }
  // At the ball the bat points exactly at the target; the angles either side run on from there.
  const contact = contactKey(target);
  const { dir, grip } = skeleton(contact, contact.target);
  const aimed = { ...contact, grip, az: Math.atan2(dir.f, -dir.p) / DEG, el: Math.asin(dir.u) / DEG };
  // The hands come through the slot low for a low pitch.
  const slot = { ...KEYS.slot, grip: add(KEYS.slot.grip, v(0, 0.35 * (contact.target.u - DEFAULT_TARGET.u), 0)), el: KEYS.slot.el + 0.4 * (aimed.el + 14) };
  const key = betweenKeys(Object.entries(SWING_MS).map(([name, at]) => ({ at, key: name === 'contact' ? aimed : name === 'slot' ? slot : KEYS[name] })), ms);
  return handed(skeleton(key), bats, ms > SWING_MS.wrap ? 'neutral' : 'focus');
}
