// Bumper Blast's pinball physics, kept free of the browser so it can be unit-tested: a swing's ball flown off the tee
// at the angle, spray and speed it left the bat, away from the players into a 3D world of floating bumpers, posts and
// trampolines on the ground, walls, rings, stars, the jackpot in the back wall and the multiball star, until every
// ball has come to rest on the ground in one of the scoring zones. The whole swing is worked out in advance, in fixed
// steps, and handed back as each ball's positions at every frame and a list of what happened when (with the points),
// which the game plays back and the tests check. Nothing in it is random: the same swing in the same world always
// plays the same.
//
// Positions are in field units (bumper-blast-logic.js: x right, y up, z away from the batter); times are ms.

import { BUMPER_BLAST_RULES, flySpeed, multiplierFor, zoneAt, zonePoints } from './bumper-blast-logic.js';

/**
 * @typedef {import('./bumper-blast-logic.js').Vec3} Vec3
 * @typedef {import('./bumper-blast-logic.js').World} World
 * @typedef {import('./bumper-blast-logic.js').SwingLaunch} SwingLaunch
 *
 * @typedef {object} BallPath one ball of a swing (the first off the bat, any others from the multiball star)
 * @property {number} id 0 for the ball off the bat
 * @property {number} startFrame the frame it appears on
 * @property {number[]} xs its x at each frame from startFrame on
 * @property {number[]} ys
 * @property {number[]} zs
 * @property {number} endMs when it came to rest (or was stopped)
 * @property {{row:number, column:number}|null} zone the zone it ended in
 *
 * @typedef {'bonus'|'bumper'|'post'|'pad'|'ring'|'star'|'jackpot'|'multiball'|'zone'|'wall'} EventKind
 * @typedef {object} SwingEvent something that happened in a swing
 * @property {number} t ms after the ball left the bat
 * @property {EventKind} kind
 * @property {number} index which bumper, post, pad, ring or star (for a zone, row × 100 + column; -1 for none)
 * @property {number} ball which ball
 * @property {number} x where, in field units
 * @property {number} y
 * @property {number} z
 * @property {number} points scored (already multiplied)
 * @property {number} multiplier the combo multiplier it was scored at
 * @property {number} speed how fast the ball struck (field units a second), for how loud a sound is
 *
 * @typedef {object} SwingPlay
 * @property {BallPath[]} balls
 * @property {SwingEvent[]} events in time order
 * @property {number} score the whole swing's points
 * @property {number} hits the combo count it reached
 * @property {number} multiplier the highest multiplier it reached
 * @property {number} durationMs when the last ball came to rest
 * @property {number} frameMs
 * @property {number} frames how many frames the play has
 */

const DEG = Math.PI / 180;

/** How much of their kick the bumpers and trampolines still have at a moment of a swing (1 down to 0). */
export function kickScale(t, rules = BUMPER_BLAST_RULES) {
  const { fromMs, toMs } = rules.fade;
  return Math.max(0, Math.min(1, (toMs - t) / (toMs - fromMs)));
}

/** The ball's velocity off the bat for a launch (field units a second). */
export function launchVelocity(launch, rules = BUMPER_BLAST_RULES) {
  const angle = Math.max(rules.launch.min, Math.min(rules.launch.max, launch.angle)) * DEG;
  const azimuth = Math.max(-rules.launch.azimuth, Math.min(rules.launch.azimuth, launch.azimuth ?? 0)) * DEG;
  const speed = flySpeed(launch.mph, rules);
  return {
    x: speed * Math.cos(angle) * Math.sin(azimuth),
    y: speed * Math.sin(angle),
    z: speed * Math.cos(angle) * Math.cos(azimuth),
  };
}

/** The flat sides of the box: each a plane, the way into the box, and what it is. */
function planesOf(rules) {
  const { w, d, h } = rules.field;
  return [
    { axis: 'y', at: 0, sign: 1, kind: 'ground' },
    { axis: 'y', at: h, sign: -1, kind: 'wall' },
    { axis: 'x', at: -w / 2, sign: 1, kind: 'rail' },
    { axis: 'x', at: w / 2, sign: -1, kind: 'rail' },
    { axis: 'z', at: d, sign: -1, kind: 'rail' },
    { axis: 'z', at: rules.netZ, sign: 1, kind: 'wall' },
  ];
}

/**
 * Plays a whole swing in a world.
 * @param {SwingLaunch} launch the angle (degrees up), azimuth (degrees right) and speed (mph) the ball left the bat at
 * @param {World} world
 * @param {typeof BUMPER_BLAST_RULES} [rules]
 * @returns {SwingPlay}
 */
export function playSwing(launch, world, rules = BUMPER_BLAST_RULES) {
  const dt = rules.stepMs / 1000;
  const r = rules.ballRadius;
  const planes = planesOf(rules);
  const angle = Math.max(rules.launch.min, Math.min(rules.launch.max, launch.angle));

  /** @type {SwingEvent[]} */
  const events = [];
  /** @type {BallPath[]} */
  const paths = [];
  const balls = [];
  let hits = 0;
  let score = 0;
  let topMultiplier = 1;
  const ringsTaken = new Set();
  const starsTaken = new Set();
  let multiballTaken = false;
  const cool = new Map(); // `${ball}:${kind}:${index}` → the time (ms) it can score again
  const ready = (t, key) => (cool.get(key) ?? -Infinity) <= t;

  const addBall = (p, vel, t) => {
    const id = balls.length;
    const path = { id, startFrame: Math.ceil(t / rules.frameMs - 1e-9), xs: [], ys: [], zs: [], endMs: 0, zone: null };
    paths.push(path);
    balls.push({ id, x: p.x, y: p.y, z: p.z, vx: vel.x, vy: vel.y, vz: vel.z, done: false, path, slowMs: 0, stuckMs: 0, jackpot: false });
  };

  const award = (t, kind, index, ball, at, base, struck = 0) => {
    if (rules.comboKinds.includes(kind)) hits++;
    const multiplier = multiplierFor(hits, rules);
    topMultiplier = Math.max(topMultiplier, multiplier);
    const points = base * (kind === 'bonus' ? 1 : multiplier);
    score += points;
    events.push({ t, kind, index, ball: ball.id, x: at.x, y: at.y, z: at.z, points, multiplier, speed: struck });
  };

  addBall(rules.tee, launchVelocity(launch, rules), 0);
  // A swing in the sweet spot (a line drive or a fly ball, not a grounder or a pop-up) earns its bonus at once.
  if (angle >= rules.sweetSpot.min && angle <= rules.sweetSpot.max) {
    award(0, 'bonus', -1, balls[0], rules.tee, rules.points.sweetSpot);
  }

  const record = () => {
    for (const ball of balls) {
      if (ball.done) continue;
      ball.path.xs.push(ball.x);
      ball.path.ys.push(ball.y);
      ball.path.zs.push(ball.z);
    }
  };
  record();

  const finish = (ball, t) => {
    ball.done = true;
    const zone = zoneAt(ball.x, ball.z, world);
    ball.path.endMs = t;
    ball.path.zone = zone;
    ball.path.xs.push(ball.x);
    ball.path.ys.push(ball.y);
    ball.path.zs.push(ball.z);
    award(t, 'zone', zone.row * 100 + zone.column, ball, { x: ball.x, y: 0, z: ball.z }, zonePoints(zone, world));
  };

  const steps = Math.ceil(rules.maxMs / rules.stepMs);
  const frameEvery = Math.round(rules.frameMs / rules.stepMs);
  for (let step = 1; step <= steps; step++) {
    const t = Math.min(step * rules.stepMs, rules.maxMs); // (never a rounding error past the end)
    const tire = kickScale(t, rules);
    const springy = 0.5 + 0.5 * tire; // everything bounces less once the kicks have faded
    for (const ball of balls) {
      if (ball.done) continue;
      ball.vy -= rules.gravity * dt;
      ball.x += ball.vx * dt;
      ball.y += ball.vy * dt;
      ball.z += ball.vz * dt;

      // Bumpers: a kick away from each one struck.
      world.bumpers.forEach((bumper, i) => {
        const dx = ball.x - bumper.x;
        const dy = ball.y - bumper.y;
        const dz = ball.z - bumper.z;
        const dist = Math.hypot(dx, dy, dz);
        const reach = bumper.r + r;
        if (dist >= reach || dist === 0) return;
        const n = { x: dx / dist, y: dy / dist, z: dz / dist };
        ball.x += n.x * (reach - dist);
        ball.y += n.y * (reach - dist);
        ball.z += n.z * (reach - dist);
        const vn = ball.vx * n.x + ball.vy * n.y + ball.vz * n.z;
        const struck = Math.max(0, -vn);
        if (vn < 0) {
          const k = (1 + rules.bumper.restitution * springy) * vn;
          ball.vx -= k * n.x;
          ball.vy -= k * n.y;
          ball.vz -= k * n.z;
        }
        const kick = rules.bumper.kick * tire;
        const out = ball.vx * n.x + ball.vy * n.y + ball.vz * n.z;
        if (out < kick) {
          ball.vx += n.x * (kick - out);
          ball.vy += n.y * (kick - out);
          ball.vz += n.z * (kick - out);
        }
        const key = `${ball.id}:bumper:${i}`;
        if (ready(t, key)) {
          cool.set(key, t + rules.coolMs);
          award(t, 'bumper', i, ball, { x: ball.x - n.x * r, y: ball.y - n.y * r, z: ball.z - n.z * r }, rules.points.bumper, struck);
        }
      });

      // Posts: a kick away from the side of one struck, or a bounce off its top.
      world.posts.forEach((p, i) => {
        const dx = ball.x - p.x;
        const dz = ball.z - p.z;
        const across = Math.hypot(dx, dz);
        if (across >= p.r + r || ball.y - r >= p.h) return;
        let struck = 0;
        if (ball.y > p.h && across < p.r) {
          // On its top.
          ball.y = p.h + r;
          struck = Math.max(0, -ball.vy);
          ball.vy = Math.max(struck * rules.bumper.restitution * springy, rules.bumper.kick * tire * 0.6);
        } else {
          if (across === 0) return;
          const n = { x: dx / across, z: dz / across };
          ball.x = p.x + n.x * (p.r + r);
          ball.z = p.z + n.z * (p.r + r);
          const vn = ball.vx * n.x + ball.vz * n.z;
          struck = Math.max(0, -vn);
          if (vn < 0) {
            const k = (1 + rules.bumper.restitution * springy) * vn;
            ball.vx -= k * n.x;
            ball.vz -= k * n.z;
          }
          const kick = rules.bumper.kick * tire;
          const out = ball.vx * n.x + ball.vz * n.z;
          if (out < kick) {
            ball.vx += n.x * (kick - out);
            ball.vz += n.z * (kick - out);
          }
        }
        const key = `${ball.id}:post:${i}`;
        if (ready(t, key)) {
          cool.set(key, t + rules.coolMs);
          award(t, 'post', i, ball, { x: ball.x, y: ball.y, z: ball.z }, rules.points.post, struck);
        }
      });

      // Trampolines: landing on one throws the ball up, and on away from its middle.
      let onPad = false;
      world.pads.forEach((pad, i) => {
        const dx = ball.x - pad.x;
        const dz = ball.z - pad.z;
        const across = Math.hypot(dx, dz);
        if (across > pad.r || ball.y - r > rules.pad.height || ball.vy > 0) return;
        onPad = true;
        ball.y = rules.pad.height + r;
        const struck = -ball.vy;
        ball.vy = Math.max(struck * rules.pad.restitution * springy, rules.pad.kick * tire);
        const push = rules.pad.push * tire;
        const ux = across > 1e-6 ? dx / across : 0;
        const uz = across > 1e-6 ? dz / across : 1;
        const out = ball.vx * ux + ball.vz * uz;
        if (out < push) {
          ball.vx += ux * (push - out);
          ball.vz += uz * (push - out);
        }
        const key = `${ball.id}:pad:${i}`;
        if (ready(t, key)) {
          cool.set(key, t + rules.coolMs);
          award(t, 'pad', i, ball, { x: ball.x, y: rules.pad.height, z: ball.z }, rules.points.pad, struck);
        }
      });

      // The ground, the walls, the unseen roof and the net.
      let onGround = false;
      for (const plane of planes) {
        const pos = ball[plane.axis];
        const gap = (pos - plane.at) * plane.sign;
        if (gap >= r) continue;
        ball[plane.axis] = plane.at + plane.sign * r;
        const vKey = `v${plane.axis}`;
        const vn = ball[vKey] * plane.sign;
        const ground = plane.kind === 'ground';
        if (ground) onGround = true;
        if (vn >= 0) continue;
        const e = (ground ? rules.ground.restitution : rules.wall.restitution) * springy;
        // A rail sends the ball back into play at least its kick fast.
        const out = plane.kind === 'rail' ? Math.max(-vn * e, rules.wall.kick * tire) : -vn * e;
        ball[vKey] = out * plane.sign;
        if (!ground) {
          for (const other of ['vx', 'vy', 'vz']) if (other !== vKey) ball[other] *= 1 - rules.wall.friction;
        }
        if (-vn > rules.wall.soundSpeed && ready(t, `${ball.id}:wall`)) {
          cool.set(`${ball.id}:wall`, t + rules.coolMs);
          events.push({ t, kind: 'wall', index: -1, ball: ball.id, x: ball.x, y: ball.y, z: ball.z, points: 0, multiplier: multiplierFor(hits, rules), speed: -vn });
        }
      }
      if (onGround && !onPad) {
        // Rolling along the ground slows it down.
        const drag = rules.ground.drag + (rules.ground.tiredDrag - rules.ground.drag) * (1 - tire);
        const keep = Math.exp(-drag * dt);
        ball.vx *= keep;
        ball.vz *= keep;
      }

      // Rings and stars: once a swing each.
      world.rings.forEach((ring, i) => {
        if (ringsTaken.has(i) || Math.hypot(ball.x - ring.x, ball.y - ring.y, ball.z - ring.z) > rules.ringRadius) return;
        ringsTaken.add(i);
        award(t, 'ring', i, ball, ring, rules.points.ring);
      });
      world.stars.forEach((star, i) => {
        if (starsTaken.has(i) || Math.hypot(ball.x - star.x, ball.y - star.y, ball.z - star.z) > rules.starRadius + r) return;
        starsTaken.add(i);
        award(t, 'star', i, ball, star, rules.points.star);
      });

      // The jackpot in the back wall: once a ball, and it spits the ball back out.
      const hole = { x: world.jackpot.x, y: world.jackpot.y, z: rules.field.d };
      if (!ball.jackpot && Math.hypot(ball.x - hole.x, ball.y - hole.y, ball.z - hole.z) < rules.jackpotRadius + r) {
        ball.jackpot = true;
        award(t, 'jackpot', 0, ball, hole, rules.points.jackpot);
        ball.x = hole.x;
        ball.y = hole.y;
        ball.z = hole.z - r - 0.05;
        ball.vx = world.jackpot.spit.x;
        ball.vy = world.jackpot.spit.y;
        ball.vz = world.jackpot.spit.z;
      }

      // The multiball star: once a swing, two more balls fly off it.
      const multi = world.multiball;
      if (!multiballTaken && Math.hypot(ball.x - multi.x, ball.y - multi.y, ball.z - multi.z) < rules.multiballRadius + r) {
        multiballTaken = true;
        award(t, 'multiball', 0, ball, multi, rules.points.multiball);
        const speed = Math.max(rules.multiballSpeed, Math.hypot(ball.vx, ball.vy, ball.vz));
        const heading = Math.atan2(ball.vx, ball.vz);
        const up = Math.atan2(ball.vy, Math.hypot(ball.vx, ball.vz));
        for (const turn of [rules.multiballSpread, -rules.multiballSpread]) {
          addBall(multi, {
            x: speed * Math.cos(up) * Math.sin(heading + turn),
            y: speed * Math.sin(up),
            z: speed * Math.cos(up) * Math.cos(heading + turn),
          }, t);
        }
      }

      // Never faster than the steps can follow.
      const v = Math.hypot(ball.vx, ball.vy, ball.vz);
      if (v > rules.speed.cap) {
        ball.vx *= rules.speed.cap / v;
        ball.vy *= rules.speed.cap / v;
        ball.vz *= rules.speed.cap / v;
      }

      // At rest on the ground: done. Stuck anywhere for long: it stops where it is.
      const slow = Math.hypot(ball.vx, ball.vy, ball.vz) < rules.settle.speed;
      ball.slowMs = slow && ball.y < rules.settle.height ? ball.slowMs + rules.stepMs : 0;
      ball.stuckMs = slow ? ball.stuckMs + rules.stepMs : 0;
      if (ball.slowMs >= rules.settle.ms || ball.stuckMs >= rules.settle.stuckMs) finish(ball, t);
    }
    if (step % frameEvery === 0) record();
    if (balls.every((b) => b.done)) break;
  }
  // Out of time: whatever is still moving stops where it is.
  for (const ball of balls) if (!ball.done) finish(ball, rules.maxMs);

  events.sort((a, b) => a.t - b.t);
  const durationMs = Math.max(...paths.map((p) => p.endMs));
  const frames = Math.max(...paths.map((p) => p.startFrame + p.xs.length));
  return { balls: paths, events, score, hits, multiplier: topMultiplier, durationMs, frameMs: rules.frameMs, frames };
}

/**
 * Where a ball of a play is at a moment (ms), or null if it hasn't appeared yet. After it came to rest, where it rests.
 * @param {BallPath} path
 * @param {number} ms
 * @param {number} frameMs
 * @returns {Vec3|null}
 */
export function ballAt(path, ms, frameMs) {
  const f = ms / frameMs - path.startFrame;
  if (f < 0) return null;
  const last = path.xs.length - 1;
  if (f >= last) return { x: path.xs[last], y: path.ys[last], z: path.zs[last] };
  const i = Math.floor(f);
  const u = f - i;
  const mix = (a) => a[i] + (a[i + 1] - a[i]) * u;
  return { x: mix(path.xs), y: mix(path.ys), z: mix(path.zs) };
}

/**
 * @typedef {object} PlayState what a swing's play shows at a moment
 * @property {number} score points so far
 * @property {number} multiplier the combo multiplier now
 * @property {Set<number>} rings the rings collected
 * @property {Set<number>} stars the stars collected
 * @property {boolean} multiball whether the multiball star has been taken
 * @property {Map<number, number>} bumpers ms since each bumper was last struck (only those struck)
 * @property {Map<number, number>} posts ms since each post was last struck
 * @property {Map<number, number>} pads ms since each trampoline was last struck
 * @property {Map<number, number>} zones ms since a ball came to rest in each zone (keyed row × 100 + column)
 * @property {number|null} jackpot ms since the jackpot, if it has been hit
 * @property {{event: SwingEvent, age: number}[]} recent the scoring events of the last `withinMs`
 * @property {{multiplier: number, age: number}|null} combo the last time the multiplier went up
 */

/**
 * What a play shows at `ms` after the ball left the bat: everything that has happened by then.
 * @param {SwingPlay} play
 * @param {number} ms
 * @param {number} [withinMs] how far back `recent` goes
 * @returns {PlayState}
 */
export function stateAt(play, ms, withinMs = 1000) {
  /** @type {PlayState} */
  const state = {
    score: 0, multiplier: 1, rings: new Set(), stars: new Set(), multiball: false,
    bumpers: new Map(), posts: new Map(), pads: new Map(), zones: new Map(), jackpot: null, recent: [], combo: null,
  };
  for (const event of play.events) {
    if (event.t > ms) break;
    const age = ms - event.t;
    state.score += event.points;
    if (event.multiplier > state.multiplier && event.kind !== 'bonus') state.combo = { multiplier: event.multiplier, age };
    state.multiplier = Math.max(state.multiplier, event.multiplier);
    if (event.kind === 'ring') state.rings.add(event.index);
    else if (event.kind === 'star') state.stars.add(event.index);
    else if (event.kind === 'multiball') state.multiball = true;
    else if (event.kind === 'bumper') state.bumpers.set(event.index, age);
    else if (event.kind === 'post') state.posts.set(event.index, age);
    else if (event.kind === 'pad') state.pads.set(event.index, age);
    else if (event.kind === 'zone') state.zones.set(event.index, age);
    else if (event.kind === 'jackpot') state.jackpot = age;
    if (event.points > 0 && age <= withinMs) state.recent.push({ event, age });
  }
  return state;
}
