// Bumper Blast's 2D drawing. Over the 3D picture (bumper-blast-gl.js), on a transparent canvas: the points floating up
// from what was hit and the big words (`drawOverlay`). For the 3D picture: its textures, painted once on canvases
// (`paintTexture`: the floor with its zones, points and soft shadows, the back wall, the panorama, the faces, glows).
// And, for a browser without WebGL 2, the whole world drawn flat in perspective from just behind the batter: the still
// parts painted once into a backdrop canvas (`drawBackdrop`) and the moving parts over it far to near (`drawPlay`).

import { BUMPER_BLAST_RULES, project, viewFor } from './bumper-blast-logic.js';
import { ballAt } from './bumper-blast-physics.js';

/**
 * @typedef {import('./bumper-blast-logic.js').World} World
 * @typedef {import('./bumper-blast-logic.js').Vec3} Vec3
 * @typedef {import('./bumper-blast-physics.js').SwingPlay} SwingPlay
 * @typedef {import('./bumper-blast-physics.js').PlayState} PlayState
 * @typedef {{view: ReturnType<typeof viewFor>, W:number, H:number}} Canvas3 the view, and the canvas's size in pixels
 */

const { w: FW, d: FD } = BUMPER_BLAST_RULES.field;
const FONT = "'Comic Sans MS', 'Chalkboard SE', 'Comic Neue', 'Trebuchet MS', sans-serif";
const TAU = Math.PI * 2;
const RAIL = 1.6; // how high the side rails are drawn
const WALL_TOP = 13; // how high the back wall is drawn (the ball bounces off it higher up too, unseen)

/** Each world's colours. Mid to dark backgrounds, saturated things to hit. */
export const THEMES = {
  candy: {
    sky: ['#2a1450', '#7a2f6b'],
    ground: '#4a1f48',
    zones: ['#7a2f78', '#5c2a7a'],
    best: '#a8367e',
    wall: ['#5c2370', '#8a2e6e'],
    rail: '#ff7fbf',
    railStripe: '#ffd0e6',
    bumpers: ['#ff4f9a', '#ffa23a', '#2fd0a8', '#9a7bff', '#ffcf2f'],
    post: '#ff7fbf',
    pad: '#55dd73',
    ring: '#ffcc33',
    star: '#ffd84d',
    text: '#ffe39a',
  },
  space: {
    sky: ['#050822', '#24145a'],
    ground: '#14173a',
    zones: ['#2c2f6b', '#3a2466'],
    best: '#4b3a8e',
    wall: ['#0b0f33', '#1d1450'],
    rail: '#6fb7ff',
    railStripe: '#c5e2ff',
    bumpers: ['#ff7a59', '#4fb8ff', '#c08bff', '#6fdc78', '#ffc94f'],
    post: '#6fb7ff',
    pad: '#45dcff',
    ring: '#ffd34d',
    star: '#fff09a',
    text: '#bfe3ff',
  },
  ocean: {
    sky: ['#05304a', '#0b6676'],
    ground: '#6d5532',
    zones: ['#0e4a5c', '#125466'],
    best: '#16707e',
    wall: ['#0a4a5e', '#0d6d73'],
    rail: '#ff9b73',
    railStripe: '#ffd2bf',
    bumpers: ['#ffb03b', '#ff6f91', '#58dcb6', '#a98bff', '#ffd84d'],
    post: '#ff8a7a',
    pad: '#ff6f61',
    ring: '#ffd34d',
    star: '#ffe066',
    text: '#c8fff1',
  },
};

/** The view for a canvas this size. */
export function canvasView(W, H) {
  return { view: viewFor(W / H || 1), W, H };
}

/** A world point in pixels, with `s` the pixels a field unit is there, and its depth; or null behind the eye. */
function P(c, p) {
  const q = project(p, c.view);
  if (!q) return null;
  return { x: q.x * c.W, y: q.y * c.H, s: q.scale * c.H, depth: q.depth };
}

/** A small, fixed sequence of random numbers, so the scenery and confetti are the same every time. */
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shade(hex, amount) {
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const out = amount >= 0 ? v + (255 - v) * amount : v * (1 + amount);
    return Math.round(Math.max(0, Math.min(255, out)));
  });
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}

function starPath(ctx, x, y, r, points = 5, inner = 0.48, turn = 0) {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const a = -Math.PI / 2 + turn + (i * Math.PI) / points;
    const rr = i % 2 ? r * inner : r;
    ctx[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  ctx.closePath();
}

/** Text with a dark outline, centred. */
function outlined(ctx, text, x, y, size, fill, { alpha = 1, stroke = '#1a0f2a' } = {}) {
  if (size < 3) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = `900 ${size}px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(2, size * 0.16);
  ctx.strokeStyle = stroke;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = fill;
  ctx.fillText(text, x, y);
  ctx.restore();
}

/** Fills the quad through four world points. */
function quad(ctx, c, pts, fill) {
  const q = pts.map((p) => P(c, p));
  if (q.some((p) => !p)) return;
  ctx.beginPath();
  q.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](p.x, p.y));
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

const g = (x, z) => ({ x, y: 0, z });

// ---- The backdrop -------------------------------------------------------------

/**
 * Paints everything that doesn't move in a world: the sky, the ground beyond the box, the back wall, the scoring zones
 * with their points, the side rails and the tee.
 * @param {CanvasRenderingContext2D} ctx
 * @param {World} world
 * @param {Canvas3} c
 */
export function drawBackdrop(ctx, world, c) {
  const theme = THEMES[world.id];
  const { W, H } = c;
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, theme.sky[0]);
  sky.addColorStop(1, theme.sky[1]);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);
  drawSkyScenery(ctx, world.id, c);

  // The ground, out to the horizon on every side.
  const far = 400;
  quad(ctx, c, [g(-far, -6), g(far, -6), g(far, far), g(-far, far)], theme.ground);

  drawSideScenery(ctx, world.id, c);

  // The back wall, painted, with the world's name on it.
  const wallTop = WALL_TOP;
  const tl = P(c, { x: -FW / 2, y: wallTop, z: FD });
  const br = P(c, { x: FW / 2, y: 0, z: FD });
  const wall = ctx.createLinearGradient(0, tl.y, 0, br.y);
  wall.addColorStop(0, theme.wall[0]);
  wall.addColorStop(1, theme.wall[1]);
  ctx.fillStyle = wall;
  ctx.fillRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
  drawWallArt(ctx, world, c, tl, br);
  ctx.lineWidth = Math.max(2, br.s * 0.3);
  ctx.strokeStyle = theme.rail;
  ctx.strokeRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
  const nameAt = P(c, { x: 0, y: wallTop - 1.6, z: FD });
  outlined(ctx, world.name.toUpperCase(), nameAt.x, nameAt.y, nameAt.s * 1.4, theme.text);

  // The scoring zones on the ground, the best ones brighter, each with its points.
  world.zones.forEach((row, ri) => row.forEach((points, ci) => {
    const x0 = world.zoneX[ci];
    const x1 = world.zoneX[ci + 1];
    const z0 = world.zoneZ[ri];
    const z1 = world.zoneZ[ri + 1];
    const best = points >= 1000;
    quad(ctx, c, [g(x0, z0), g(x1, z0), g(x1, z1), g(x0, z1)], best ? theme.best : theme.zones[(ri + ci) % 2]);
  }));
  // Lines between them.
  ctx.save();
  ctx.strokeStyle = shade(theme.rail, -0.2);
  ctx.globalAlpha = 0.6;
  for (const x of world.zoneX) line3(ctx, c, g(x, 0), g(x, FD), 0.12);
  for (const z of world.zoneZ) line3(ctx, c, g(-FW / 2, z), g(FW / 2, z), 0.12);
  ctx.restore();
  world.zones.forEach((row, ri) => row.forEach((points, ci) => {
    const at = P(c, g((world.zoneX[ci] + world.zoneX[ci + 1]) / 2, (world.zoneZ[ri] + world.zoneZ[ri + 1]) / 2));
    groundText(ctx, String(points), at, at.s * 2.2, theme.text);
  }));

  // The side rails: low striped fences down both sides.
  for (const x of [-FW / 2, FW / 2]) {
    quad(ctx, c, [{ x, y: 0, z: 0 }, { x, y: 0, z: FD }, { x, y: RAIL, z: FD }, { x, y: RAIL, z: 0 }], shade(theme.rail, -0.55));
    ctx.save();
    ctx.strokeStyle = theme.rail;
    line3(ctx, c, { x, y: RAIL, z: -2 }, { x, y: RAIL, z: FD }, 0.3);
    ctx.strokeStyle = theme.railStripe;
    for (let z = 0; z <= FD; z += 4) line3(ctx, c, { x, y: 0, z }, { x, y: RAIL, z }, 0.15);
    ctx.restore();
  }

  // The tee and home plate, where every ball starts.
  const plate = [g(-0.6, -0.3), g(0.6, -0.3), g(0.6, 0.3), g(0, 0.8), g(-0.6, 0.3)].map((p) => P(c, p));
  ctx.beginPath();
  plate.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](p.x, p.y));
  ctx.closePath();
  ctx.fillStyle = '#e8dcc0';
  ctx.fill();
  ctx.strokeStyle = '#2a1a10';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.strokeStyle = '#2b2b2b';
  line3(ctx, c, g(0, 0), { x: 0, y: BUMPER_BLAST_RULES.tee.y - 0.3, z: 0 }, 0.18);
}

/** A line between two world points, `width` field units wide where it starts. */
function line3(ctx, c, a, b, width) {
  const p = P(c, a);
  const q = P(c, b);
  if (!p || !q) return;
  ctx.lineWidth = Math.max(1, width * Math.min(p.s, q.s * 3));
  ctx.beginPath();
  ctx.moveTo(p.x, p.y);
  ctx.lineTo(q.x, q.y);
  ctx.stroke();
}

/** Text lying flat on the ground (squashed by how steeply the ground is seen). */
function groundText(ctx, text, at, size, fill) {
  if (!at || size < 4) return;
  ctx.save();
  ctx.translate(at.x, at.y);
  ctx.scale(1, 0.45);
  outlined(ctx, text, 0, 0, size, fill);
  ctx.restore();
}

function drawSkyScenery(ctx, id, c) {
  const { W, H } = c;
  const rand = seeded(id.length * 7);
  const horizon = P(c, g(0, 400)).y;
  if (id === 'space') {
    for (let i = 0; i < 200; i++) {
      ctx.fillStyle = `rgba(220, 230, 255, ${0.25 + rand() * 0.55})`;
      const s = Math.max(1, H * 0.003 * (0.5 + rand()));
      ctx.fillRect(rand() * W, rand() * horizon, s, s);
    }
    const glow = ctx.createRadialGradient(W * 0.2, H * 0.15, 0, W * 0.2, H * 0.15, H * 0.4);
    glow.addColorStop(0, 'rgba(122, 60, 255, 0.35)');
    glow.addColorStop(1, 'rgba(122, 60, 255, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
    ctx.beginPath();
    ctx.arc(W * 0.86, H * 0.12, H * 0.06, 0, TAU);
    ctx.fillStyle = '#c9c3b0';
    ctx.fill();
  } else if (id === 'candy') {
    ctx.save();
    ctx.globalAlpha = 0.2;
    for (let i = 0; i < 8; i++) {
      const x = rand() * W;
      const y = rand() * horizon * 0.8;
      ctx.fillStyle = i % 2 ? '#ff9fd0' : '#b9a4ff';
      for (let k = 0; k < 4; k++) {
        ctx.beginPath();
        ctx.arc(x + (k - 1.5) * H * 0.035, y + (k % 2) * H * 0.012, H * (0.035 + rand() * 0.02), 0, TAU);
        ctx.fill();
      }
    }
    ctx.restore();
  } else {
    ctx.save();
    ctx.globalAlpha = 0.08;
    ctx.fillStyle = '#d8fff6';
    for (let i = 0; i < 6; i++) {
      const x = (0.08 + i * 0.17) * W;
      ctx.beginPath();
      ctx.moveTo(x - H * 0.02, 0);
      ctx.lineTo(x + H * 0.02, 0);
      ctx.lineTo(x + H * 0.12, horizon);
      ctx.lineTo(x + H * 0.04, horizon);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    ctx.strokeStyle = 'rgba(200, 255, 245, 0.3)';
    ctx.lineWidth = Math.max(1, H * 0.002);
    for (let i = 0; i < 30; i++) {
      ctx.beginPath();
      ctx.arc(rand() * W, rand() * horizon, H * (0.004 + rand() * 0.01), 0, TAU);
      ctx.stroke();
    }
  }
}

/** Scenery on the ground beyond the rails on both sides, far to near: lollipops and gumdrops, moon rocks and little
 * planets, coral and seaweed. */
function drawSideScenery(ctx, id, c) {
  const rand = seeded(id.length * 29 + 3);
  const items = [];
  for (let i = 0; i < 26; i++) {
    const side = i % 2 ? 1 : -1;
    items.push({ x: side * (FW / 2 + 2 + rand() * 12), z: -2 + rand() * (FD + 10), k: rand(), size: 0.8 + rand() * 1.2 });
  }
  items.sort((a, b) => b.z - a.z);
  const colours = THEMES[id].bumpers;
  for (const it of items) {
    const base = P(c, g(it.x, it.z));
    if (!base) continue;
    const s = base.s * it.size;
    const colour = colours[Math.floor(it.k * colours.length)];
    ctx.save();
    if (id === 'candy') {
      if (it.k < 0.5) {
        // A lollipop.
        ctx.strokeStyle = '#f1e2c8';
        ctx.lineWidth = Math.max(1, s * 0.18);
        ctx.beginPath();
        ctx.moveTo(base.x, base.y);
        ctx.lineTo(base.x, base.y - s * 3);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(base.x, base.y - s * 3, s * 1.1, 0, TAU);
        ctx.fillStyle = colour;
        ctx.fill();
        ctx.strokeStyle = shade(colour, 0.5);
        ctx.lineWidth = Math.max(1, s * 0.15);
        ctx.beginPath();
        for (let a = 0; a < TAU * 2.5; a += 0.25) {
          const rr = (a / (TAU * 2.5)) * s;
          ctx.lineTo(base.x + Math.cos(a) * rr, base.y - s * 3 + Math.sin(a) * rr);
        }
        ctx.stroke();
      } else {
        // A gumdrop.
        ctx.beginPath();
        ctx.moveTo(base.x - s, base.y);
        ctx.quadraticCurveTo(base.x - s, base.y - s * 1.6, base.x, base.y - s * 1.6);
        ctx.quadraticCurveTo(base.x + s, base.y - s * 1.6, base.x + s, base.y);
        ctx.closePath();
        ctx.fillStyle = colour;
        ctx.fill();
        ctx.fillStyle = 'rgba(255, 255, 255, 0.3)';
        ctx.beginPath();
        ctx.ellipse(base.x - s * 0.35, base.y - s * 1.1, s * 0.2, s * 0.12, -0.5, 0, TAU);
        ctx.fill();
      }
    } else if (id === 'space') {
      if (it.k < 0.6) {
        // A moon rock.
        ctx.beginPath();
        ctx.ellipse(base.x, base.y - s * 0.4, s * 1.2, s * 0.7, 0, 0, TAU);
        ctx.fillStyle = '#5a5f7e';
        ctx.fill();
        ctx.beginPath();
        ctx.ellipse(base.x - s * 0.3, base.y - s * 0.6, s * 0.3, s * 0.15, 0, 0, TAU);
        ctx.fillStyle = '#3c4060';
        ctx.fill();
      } else {
        // A little planet floating over the ground.
        ctx.beginPath();
        ctx.arc(base.x, base.y - s * 3, s, 0, TAU);
        ctx.fillStyle = colour;
        ctx.fill();
        ctx.strokeStyle = shade(colour, 0.4);
        ctx.lineWidth = Math.max(1, s * 0.15);
        ctx.beginPath();
        ctx.ellipse(base.x, base.y - s * 3, s * 1.6, s * 0.4, -0.3, 0, TAU);
        ctx.stroke();
      }
    } else {
      // Coral, or a swaying frond of seaweed.
      ctx.lineCap = 'round';
      ctx.strokeStyle = it.k < 0.6 ? colour : '#2ea06e';
      ctx.lineWidth = Math.max(1, s * 0.3);
      ctx.beginPath();
      if (it.k < 0.6) {
        ctx.moveTo(base.x, base.y);
        ctx.lineTo(base.x, base.y - s * 2.2);
        ctx.moveTo(base.x, base.y - s);
        ctx.lineTo(base.x - s * 0.8, base.y - s * 1.9);
        ctx.moveTo(base.x, base.y - s * 1.3);
        ctx.lineTo(base.x + s * 0.8, base.y - s * 2.3);
      } else {
        for (let k = 0; k <= 8; k++) ctx[k ? 'lineTo' : 'moveTo'](base.x + Math.sin(k * 0.9) * s * 0.4, base.y - k * s * 0.45);
      }
      ctx.stroke();
    }
    ctx.restore();
  }
}

function drawWallArt(ctx, world, c, tl, br) {
  const w = br.x - tl.x;
  const h = br.y - tl.y;
  const rand = seeded(world.id.length * 13);
  ctx.save();
  ctx.beginPath();
  ctx.rect(tl.x, tl.y, w, h);
  ctx.clip();
  if (world.id === 'candy') {
    // Candy stripes and big lollipops.
    ctx.globalAlpha = 0.25;
    ctx.fillStyle = '#ff9fd0';
    for (let x = -h; x < w; x += w * 0.12) {
      ctx.beginPath();
      ctx.moveTo(tl.x + x, br.y);
      ctx.lineTo(tl.x + x + w * 0.05, br.y);
      ctx.lineTo(tl.x + x + w * 0.05 + h, tl.y);
      ctx.lineTo(tl.x + x + h, tl.y);
      ctx.fill();
    }
    ctx.globalAlpha = 0.6;
    for (const [fx, fy, c2] of [[0.15, 0.55, '#ffa23a'], [0.85, 0.5, '#2fd0a8'], [0.3, 0.8, '#ffcf2f'], [0.7, 0.82, '#9a7bff']]) {
      ctx.beginPath();
      ctx.arc(tl.x + fx * w, tl.y + fy * h, h * 0.1, 0, TAU);
      ctx.fillStyle = c2;
      ctx.fill();
    }
  } else if (world.id === 'space') {
    for (let i = 0; i < 60; i++) {
      ctx.fillStyle = `rgba(220, 230, 255, ${0.3 + rand() * 0.5})`;
      ctx.fillRect(tl.x + rand() * w, tl.y + rand() * h, 2, 2);
    }
    ctx.globalAlpha = 0.7;
    ctx.beginPath();
    ctx.arc(tl.x + w * 0.8, tl.y + h * 0.55, h * 0.18, 0, TAU);
    ctx.fillStyle = '#ff9a5c';
    ctx.fill();
    ctx.strokeStyle = '#ffd08a';
    ctx.lineWidth = h * 0.02;
    ctx.beginPath();
    ctx.ellipse(tl.x + w * 0.8, tl.y + h * 0.55, h * 0.3, h * 0.07, -0.3, 0, TAU);
    ctx.stroke();
  } else {
    // A coral reef along the bottom.
    ctx.globalAlpha = 0.7;
    for (let i = 0; i < 14; i++) {
      const x = tl.x + rand() * w;
      const tall = h * (0.15 + rand() * 0.3);
      ctx.strokeStyle = ['#ff7f6e', '#ffb347', '#c78bff', '#58dcb6'][i % 4];
      ctx.lineWidth = h * 0.025;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x, br.y);
      ctx.lineTo(x, br.y - tall);
      ctx.moveTo(x, br.y - tall * 0.5);
      ctx.lineTo(x + h * 0.05, br.y - tall * 0.8);
      ctx.moveTo(x, br.y - tall * 0.6);
      ctx.lineTo(x - h * 0.05, br.y - tall * 0.9);
      ctx.stroke();
    }
  }
  ctx.restore();
}

// ---- What moves ---------------------------------------------------------------

/**
 * @typedef {object} Frame what to draw over the backdrop
 * @property {PlayState|null} state the swing's state now, or null while aiming
 * @property {SwingPlay|null} play
 * @property {number} ms how far into the swing (Infinity while aiming: nothing turns)
 * @property {number} [endMs] how long after the last ball came to rest (for the big word), or -1
 * @property {string} [word] the big word at the end
 */

/**
 * Draws the world's moving parts for a moment of a swing (or still, while aiming), far to near.
 * @param {CanvasRenderingContext2D} ctx
 * @param {World} world
 * @param {Canvas3} c
 * @param {Frame} frame
 */
export function drawPlay(ctx, world, c, frame) {
  const theme = THEMES[world.id];
  const { state, play, ms } = frame;
  const moving = Number.isFinite(ms);
  const balls = play ? play.balls.map((path) => ({ path, at: ballAt(path, ms, play.frameMs) })).filter((b) => b.at) : [];

  // On the ground and on the back wall first: lit zones, trampolines, shadows, the jackpot.
  if (state) drawLitZones(ctx, world, c, state.zones);
  world.pads.forEach((pad, i) => drawPad(ctx, c, pad, theme, state ? state.pads.get(i) : undefined));
  for (const b of balls) drawShadow(ctx, c, b.at);
  drawJackpot(ctx, world, c, state ? state.jackpot : null, ms);

  // Everything standing or floating, far to near.
  const sprites = [];
  const add = (p, draw) => {
    const q = P(c, p);
    if (q) sprites.push({ depth: q.depth, draw: () => draw(q) });
  };
  world.bumpers.forEach((bumper, i) => add(bumper, (q) => drawBumper(ctx, world.id, q, bumper, theme.bumpers[i % theme.bumpers.length],
    state ? state.bumpers.get(i) : undefined, balls.map((b) => b.at), i)));
  world.posts.forEach((post, i) => add({ x: post.x, y: 0, z: post.z }, () => drawPost(ctx, c, post, theme.post, state ? state.posts.get(i) : undefined)));
  world.rings.forEach((ring, i) => {
    if (!(state && state.rings.has(i))) add(ring, (q) => drawRing(ctx, q, theme.ring, moving ? ms / 400 + i : 0));
  });
  world.stars.forEach((star, i) => {
    if (!(state && state.stars.has(i))) add(star, (q) => drawStar(ctx, q, theme.star, moving ? Math.sin(ms / 300 + i) * 0.3 : 0));
  });
  add(world.multiball, (q) => drawMultiball(ctx, q, state ? state.multiball : false, ms));
  for (const b of balls) add(b.at, () => drawBall(ctx, c, b.path, ms, play.frameMs));
  sprites.sort((a, b) => b.depth - a.depth);
  for (const s of sprites) s.draw();

  if (state) {
    drawSparkles(ctx, c, state);
    drawPopups(ctx, c, state);
    drawBanners(ctx, c, state, frame);
  }
}

function drawLitZones(ctx, world, c, zones) {
  for (const [key, age] of zones) {
    const row = Math.floor(key / 100);
    const column = key % 100;
    const x0 = world.zoneX[column];
    const x1 = world.zoneX[column + 1];
    const z0 = world.zoneZ[row];
    const z1 = world.zoneZ[row + 1];
    ctx.save();
    ctx.globalAlpha = 0.25 + 0.3 * Math.max(0, 1 - age / 500);
    quad(ctx, c, [g(x0, z0), g(x1, z0), g(x1, z1), g(x0, z1)], '#ffe066');
    ctx.restore();
  }
}

function drawShadow(ctx, c, at) {
  const q = P(c, g(at.x, at.z));
  if (!q) return;
  const r = BUMPER_BLAST_RULES.ballRadius * q.s * (1 + at.y * 0.05);
  ctx.save();
  ctx.globalAlpha = Math.max(0.12, 0.5 - at.y * 0.03);
  ctx.fillStyle = '#05020c';
  ctx.beginPath();
  ctx.ellipse(q.x, q.y, r * 1.2, r * 0.45, 0, 0, TAU);
  ctx.fill();
  ctx.restore();
}

function drawBumper(ctx, worldId, q, bumper, colour, age, balls, index) {
  const x = q.x;
  const y = q.y;
  const hit = age !== undefined && age < 350 ? 1 - age / 350 : 0;
  const r = bumper.r * q.s * (1 + 0.22 * hit);
  ctx.save();
  if (worldId === 'ocean') {
    ctx.fillStyle = shade(colour, -0.3);
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * TAU;
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(a - 0.15) * r * 0.95, y + Math.sin(a - 0.15) * r * 0.95);
      ctx.lineTo(x + Math.cos(a) * r * 1.25, y + Math.sin(a) * r * 1.25);
      ctx.lineTo(x + Math.cos(a + 0.15) * r * 0.95, y + Math.sin(a + 0.15) * r * 0.95);
      ctx.fill();
    }
  }
  const ringed = worldId === 'space' && index % 2 === 0;
  if (ringed) planetRing(ctx, x, y, r, colour, true);
  if (hit) {
    ctx.shadowColor = colour;
    ctx.shadowBlur = r * 0.8 * hit;
  }
  const grad = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
  grad.addColorStop(0, shade(colour, 0.35 + 0.3 * hit));
  grad.addColorStop(1, shade(colour, -0.2));
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.lineWidth = Math.max(1.5, r * 0.07);
  ctx.strokeStyle = shade(colour, -0.5);
  ctx.stroke();
  if (worldId === 'space') {
    ctx.save();
    ctx.clip();
    ctx.strokeStyle = shade(colour, -0.25);
    ctx.lineWidth = r * 0.18;
    for (const dy of [-0.45, 0.5]) {
      ctx.beginPath();
      ctx.moveTo(x - r, y + dy * r);
      ctx.quadraticCurveTo(x, y + (dy + 0.12) * r, x + r, y + dy * r);
      ctx.stroke();
    }
    ctx.restore();
  } else if (worldId === 'candy') {
    ctx.beginPath();
    ctx.ellipse(x - r * 0.4, y - r * 0.5, r * 0.25, r * 0.14, -0.6, 0, TAU);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.fill();
  }
  if (ringed) planetRing(ctx, x, y, r, colour, false);
  // The face: eyes that follow the nearest ball, a smile, and a cheer when struck.
  let look = { x: 0, y: 0 };
  let nearest = Infinity;
  for (const b of balls) {
    const d = Math.hypot(b.x - bumper.x, b.y - bumper.y, b.z - bumper.z);
    if (d < nearest) {
      nearest = d;
      look = { x: (b.x - bumper.x) / (d || 1), y: -(b.y - bumper.y) / (d || 1) };
    }
  }
  const eye = r * 0.2;
  for (const side of [-1, 1]) {
    const ex = x + side * r * 0.32;
    const ey = y - r * 0.15;
    if (hit > 0.3) {
      ctx.strokeStyle = '#1a0f2a';
      ctx.lineWidth = Math.max(1.5, r * 0.09);
      ctx.beginPath();
      ctx.moveTo(ex - eye, ey + eye * 0.3);
      ctx.lineTo(ex, ey - eye * 0.5);
      ctx.lineTo(ex + eye, ey + eye * 0.3);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(ex, ey, eye, 0, TAU);
      ctx.fillStyle = '#f4f0e6';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(ex + look.x * eye * 0.45, ey + look.y * eye * 0.45, eye * 0.5, 0, TAU);
      ctx.fillStyle = '#1a0f2a';
      ctx.fill();
    }
  }
  ctx.strokeStyle = '#1a0f2a';
  ctx.fillStyle = '#5a1030';
  ctx.lineWidth = Math.max(1.5, r * 0.08);
  ctx.beginPath();
  if (hit > 0.3) {
    ctx.ellipse(x, y + r * 0.32, r * 0.22, r * 0.2, 0, 0, TAU);
    ctx.fill();
    ctx.stroke();
  } else {
    ctx.arc(x, y + r * 0.12, r * 0.32, 0.2 * Math.PI, 0.8 * Math.PI);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(255, 120, 150, 0.45)';
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.arc(x + side * r * 0.55, y + r * 0.15, r * 0.12, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

function planetRing(ctx, x, y, r, colour, back) {
  ctx.save();
  ctx.strokeStyle = shade(colour, 0.3);
  ctx.lineWidth = r * 0.14;
  ctx.beginPath();
  ctx.ellipse(x, y, r * 1.55, r * 0.42, -0.3, back ? Math.PI : 0, back ? TAU : Math.PI);
  ctx.stroke();
  ctx.restore();
}

/** A post: a striped column standing on the ground, with a glowing cap that lights up when struck. */
function drawPost(ctx, c, post, colour, age) {
  const base = P(c, g(post.x, post.z));
  const top = P(c, { x: post.x, y: post.h, z: post.z });
  if (!base || !top) return;
  const hit = age !== undefined && age < 300 ? 1 - age / 300 : 0;
  const rb = post.r * base.s;
  const rt = post.r * top.s;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(base.x - rb, base.y);
  ctx.lineTo(top.x - rt, top.y);
  ctx.lineTo(top.x + rt, top.y);
  ctx.lineTo(base.x + rb, base.y);
  ctx.closePath();
  const grad = ctx.createLinearGradient(base.x - rb, 0, base.x + rb, 0);
  grad.addColorStop(0, shade(colour, -0.45));
  grad.addColorStop(0.4, hit ? shade(colour, 0.4) : colour);
  grad.addColorStop(1, shade(colour, -0.5));
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.clip();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.lineWidth = Math.max(1, rb * 0.35);
  for (let k = 0; k < 4; k++) {
    const u = (k + 0.5) / 4;
    const yy = base.y + (top.y - base.y) * u;
    ctx.beginPath();
    ctx.moveTo(base.x - rb * 1.2, yy + rb * 0.4);
    ctx.lineTo(base.x + rb * 1.2, yy - rb * 0.4);
    ctx.stroke();
  }
  ctx.restore();
  ctx.save();
  if (hit) {
    ctx.shadowColor = '#ffe066';
    ctx.shadowBlur = rt * 2 * hit;
  }
  ctx.beginPath();
  ctx.ellipse(top.x, top.y, rt * 1.1, rt * 0.45, 0, 0, TAU);
  ctx.fillStyle = hit ? '#fff3a0' : '#ffd84d';
  ctx.fill();
  ctx.restore();
}

function drawPad(ctx, c, pad, theme, age) {
  const hit = age !== undefined && age < 300 ? 1 - age / 300 : 0;
  const at = P(c, { x: pad.x, y: BUMPER_BLAST_RULES.pad.height, z: pad.z });
  const side = P(c, { x: pad.x + pad.r, y: BUMPER_BLAST_RULES.pad.height, z: pad.z });
  const front = P(c, { x: pad.x, y: BUMPER_BLAST_RULES.pad.height, z: pad.z - pad.r });
  if (!at || !side || !front) return;
  const rx = side.x - at.x;
  const ry = Math.max(2, front.y - at.y) * (1 - 0.25 * hit);
  ctx.save();
  // Its rim, then its springy middle.
  ctx.beginPath();
  ctx.ellipse(at.x, at.y + ry * 0.25, rx * 1.05, ry * 1.1, 0, 0, TAU);
  ctx.fillStyle = shade(theme.pad, -0.55);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(at.x, at.y, rx, ry, 0, 0, TAU);
  ctx.fillStyle = hit ? shade(theme.pad, 0.4) : theme.pad;
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(at.x, at.y, rx * 0.6, ry * 0.6, 0, 0, TAU);
  ctx.strokeStyle = shade(theme.pad, 0.5);
  ctx.lineWidth = Math.max(1.5, rx * 0.06);
  ctx.stroke();
  ctx.restore();
}

function drawRing(ctx, q, colour, turn) {
  const r = 1.2 * q.s;
  const squeeze = 0.75 + 0.25 * Math.abs(Math.cos(turn));
  ctx.save();
  ctx.lineWidth = Math.max(2, 0.32 * q.s);
  ctx.strokeStyle = shade(colour, -0.35);
  ctx.beginPath();
  ctx.ellipse(q.x, q.y, r * squeeze, r, 0, 0, TAU);
  ctx.stroke();
  ctx.lineWidth = Math.max(1, 0.18 * q.s);
  ctx.strokeStyle = colour;
  ctx.stroke();
  ctx.restore();
}

function drawStar(ctx, q, colour, turn) {
  ctx.save();
  starPath(ctx, q.x, q.y, 0.95 * q.s, 5, 0.5, turn);
  ctx.fillStyle = colour;
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, 0.1 * q.s);
  ctx.strokeStyle = shade(colour, -0.5);
  ctx.stroke();
  ctx.restore();
}

function drawMultiball(ctx, q, taken, ms) {
  const r = 1.2 * q.s;
  ctx.save();
  ctx.globalAlpha = taken ? 0.3 : 1;
  const colours = ['#ff4f6d', '#ffa23a', '#ffd84d', '#55dd73', '#4fb8ff', '#a98bff'];
  const spin = taken || !Number.isFinite(ms) ? 0 : ms / 500;
  colours.forEach((col, i) => {
    starPath(ctx, q.x, q.y, r * (1 - i * 0.12), 6, 0.55, spin * (i % 2 ? -1 : 1));
    ctx.fillStyle = col;
    ctx.fill();
  });
  outlined(ctx, 'x3', q.x, q.y, 0.7 * q.s, '#ffffff');
  outlined(ctx, 'MULTI', q.x, q.y + r * 1.25, 0.5 * q.s, '#ffd84d');
  ctx.restore();
}

function drawJackpot(ctx, world, c, age, ms) {
  const q = P(c, { x: world.jackpot.x, y: world.jackpot.y, z: FD });
  if (!q) return;
  const flash = age !== null && age < 800 ? 1 - age / 800 : 0;
  const r = BUMPER_BLAST_RULES.jackpotRadius * q.s * (1 + flash * 0.3);
  const swirl = Number.isFinite(ms) ? ms / 250 : 0;
  ctx.save();
  ['#ffd84d', '#ff7a3a', '#ff3f8e', '#7a2fff', '#1a0f2a'].forEach((col, i) => {
    ctx.beginPath();
    ctx.arc(q.x + Math.cos(swirl + i) * r * 0.05 * i, q.y + Math.sin(swirl + i) * r * 0.05 * i, r * (1 - i * 0.18), 0, TAU);
    ctx.fillStyle = col;
    ctx.fill();
  });
  if (flash) {
    ctx.globalAlpha = flash;
    ctx.beginPath();
    ctx.arc(q.x, q.y, r * 1.6, 0, TAU);
    ctx.strokeStyle = '#ffe066';
    ctx.lineWidth = r * 0.2;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  outlined(ctx, 'JACKPOT', q.x, q.y - r - 0.6 * q.s, 0.7 * q.s, '#ffd84d');
  ctx.restore();
}

const TRAIL_FRAMES = 22;

function drawBall(ctx, c, path, ms, frameMs) {
  const now = ballAt(path, ms, frameMs);
  const q = now && P(c, now);
  if (!q) return;
  const moving = ms < path.endMs;
  ctx.save();
  if (moving) {
    // A rainbow trail behind it, thinner as it gets further away.
    ctx.lineCap = 'round';
    let prev = q;
    for (let k = 1; k <= TRAIL_FRAMES; k++) {
      const p = ballAt(path, ms - k * frameMs, frameMs);
      const pq = p && P(c, p);
      if (!pq) break;
      ctx.strokeStyle = `hsla(${(ms / 4 + k * 18) % 360}, 95%, 60%, ${0.8 * (1 - k / TRAIL_FRAMES)})`;
      ctx.lineWidth = Math.max(1, 0.9 * pq.s * (1 - k / (TRAIL_FRAMES + 2)));
      ctx.beginPath();
      ctx.moveTo(prev.x, prev.y);
      ctx.lineTo(pq.x, pq.y);
      ctx.stroke();
      prev = pq;
    }
  }
  // Never smaller than a few pixels, so it can be followed all the way to the back.
  const r = Math.max(c.H * 0.006, BUMPER_BLAST_RULES.ballRadius * q.s);
  ctx.shadowColor = '#ffd84d';
  ctx.shadowBlur = moving ? r * 1.5 : r * 0.5;
  const grad = ctx.createRadialGradient(q.x - r * 0.35, q.y - r * 0.35, r * 0.1, q.x, q.y, r);
  grad.addColorStop(0, '#fff6c9');
  grad.addColorStop(1, '#f0a81c');
  ctx.beginPath();
  ctx.arc(q.x, q.y, r, 0, TAU);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.restore();
}

/** Sparkles where rings and stars were just collected. */
function drawSparkles(ctx, c, state) {
  for (const { event, age } of state.recent) {
    if (!['ring', 'star', 'jackpot', 'multiball'].includes(event.kind) || age > 500) continue;
    const q = P(c, event);
    if (!q) continue;
    const u = age / 500;
    const rand = seeded(event.index * 31 + event.kind.length);
    ctx.save();
    ctx.globalAlpha = 1 - u;
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * TAU + rand();
      const d = (0.6 + u * 2.4) * q.s;
      starPath(ctx, q.x + Math.cos(a) * d, q.y + Math.sin(a) * d, Math.max(3, 0.35 * q.s * (1 - u * 0.5)), 4, 0.4);
      ctx.fillStyle = ['#ffe066', '#ff8fc7', '#7ee0c3', '#b9a4ff'][k % 4];
      ctx.fill();
    }
    ctx.restore();
  }
}

/** The word a thing says when struck. */
function wordFor(event) {
  if (event.kind === 'bumper') return ['BONK!', 'BOING!', 'POW!', 'ZAP!', 'WHEE!'][event.index % 5];
  if (event.kind === 'post') return 'DING!';
  if (event.kind === 'pad') return 'BOING!';
  return null;
}

function drawPopups(ctx, c, state) {
  const unit = c.H * 0.045; // popups stay readable however far away they are
  for (const { event, age } of state.recent) {
    if (event.kind === 'bonus' || event.kind === 'jackpot' || event.kind === 'multiball') continue;
    const q = P(c, event);
    if (!q) continue;
    const u = age / 1000;
    const size = Math.max(unit * 0.7, Math.min(unit * 1.4, q.s * 0.9));
    const x = q.x;
    const y = q.y - size * (1 + u * 1.5);
    const pop = age < 120 ? 0.6 + (age / 120) * 0.6 : 1.2 - Math.min(0.2, (age - 120) / 600);
    const word = wordFor(event);
    if (word && age < 500) outlined(ctx, word, x, y - size * 0.9, size * 0.8 * pop, '#ff8fc7', { alpha: 1 - age / 500 });
    outlined(ctx, `+${event.points}`, x, y, size * pop, event.multiplier > 1 ? '#7ef0ff' : '#ffe066', { alpha: 1 - u * u });
  }
}

function drawConfetti(ctx, c, seed, age, count = 60) {
  const { W, H } = c;
  const rand = seeded(seed);
  const colours = ['#ff4f9a', '#ffd84d', '#55dd73', '#4fb8ff', '#a98bff', '#ff9f45'];
  const s = H * 0.02;
  for (let i = 0; i < count; i++) {
    const x0 = rand() * W;
    const speed = 0.5 + rand();
    const y = -0.05 * H + (age / 1000) * speed * H * 0.6;
    const x = x0 + Math.sin(age / 200 + i) * s;
    ctx.save();
    ctx.fillStyle = colours[i % colours.length];
    ctx.translate(x, y);
    ctx.rotate(age / 150 + i);
    ctx.fillRect(-0.5 * s, -0.25 * s, s, 0.5 * s);
    ctx.restore();
  }
}

/** The big words in the middle: SWEET SPOT!, COMBO x3!, JACKPOT!, MULTIBALL!, and the swing's word at the end. */
function drawBanners(ctx, c, state, frame) {
  const unit = c.H * 0.06;
  const cx = c.W / 2;
  const cy = c.H * 0.3;
  const grow = (age) => (age < 150 ? 0.5 + (age / 150) * 0.6 : 1.1 - Math.min(0.1, (age - 150) / 1000));
  let line = 0;
  const show = (text, age, life, colour, size = 1.6) => {
    if (age > life) return;
    const fade = age > life - 250 ? (life - age) / 250 : 1;
    outlined(ctx, text, cx, cy + line * 1.9 * unit, size * unit * grow(age), colour, { alpha: fade });
    line++;
  };
  for (const { event, age } of state.recent) {
    if (event.kind === 'bonus') show('SWEET SPOT!', age, 1000, '#7ef0ff');
    if (event.kind === 'jackpot') {
      drawConfetti(ctx, c, Math.round(event.t), age);
      show('JACKPOT!', age, 1000, '#ffd84d', 2.2);
    }
    if (event.kind === 'multiball') show('MULTIBALL!', age, 1000, '#ff8fc7', 1.8);
  }
  if (state.combo && state.combo.age < 900) show(`COMBO x${state.combo.multiplier}!`, state.combo.age, 900, '#55ff9a');
  if (frame.word && frame.endMs !== undefined && frame.endMs >= 0) {
    line = 0;
    if (state.score >= 3000) drawConfetti(ctx, c, 99, frame.endMs, 90);
    show(frame.word, frame.endMs, Infinity, '#ffd84d', 2.4);
    show(`${state.score.toLocaleString('en-US')} points`, frame.endMs, Infinity, '#ffffff', 1.1);
  }
}

// ---- Over the 3D picture ----------------------------------------------------------

/**
 * What is drawn over the 3D picture on its own transparent canvas: the points floating up from what was hit, and the
 * big words. (The rest is in the 3D picture.)
 * @param {CanvasRenderingContext2D} ctx
 * @param {Canvas3} c
 * @param {Frame} frame
 */
export function drawOverlay(ctx, c, frame) {
  ctx.clearRect(0, 0, c.W, c.H);
  if (!frame.state) return;
  drawPopups(ctx, c, frame.state);
  drawBanners(ctx, c, frame.state, frame);
}

// ---- Textures for the 3D picture ---------------------------------------------------

/** A canvas of this size, and its context. */
function canvasOf(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return { canvas, ctx: canvas.getContext('2d') };
}

/**
 * Paints one of the 3D picture's textures for a world: 'floor' (the box's floor: its zones, their points, and soft
 * shadows under what stands or floats over it), 'wall', 'sky', a bumper's 'face' and 'faceHit', and the soft shapes
 * 'glow', 'blob', 'sparkle' and 'zone'.
 * @param {string} name
 * @param {World} world
 * @returns {HTMLCanvasElement}
 */
export function paintTexture(name, world) {
  switch (name) {
    case 'floor': return paintFloor(world);
    case 'wall': return paintWall(world);
    case 'sky': return paintSky(world);
    case 'face': return paintFace(false);
    case 'faceHit': return paintFace(true);
    case 'glow': return paintRadial([[0, 'rgba(255,255,255,1)'], [0.25, 'rgba(255,255,255,0.55)'], [1, 'rgba(255,255,255,0)']]);
    case 'blob': return paintRadial([[0, 'rgba(255,255,255,0.9)'], [0.5, 'rgba(255,255,255,0.5)'], [1, 'rgba(255,255,255,0)']]);
    case 'sparkle': return paintSparkle();
    case 'zone': return paintZoneLight();
    default: throw new Error(`no texture ${name}`);
  }
}

function paintRadial(stops) {
  const { canvas, ctx } = canvasOf(128, 128);
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [at, colour] of stops) g.addColorStop(at, colour);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return canvas;
}

function paintSparkle() {
  const { canvas, ctx } = canvasOf(128, 128);
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.15, 'rgba(255,255,255,0.8)');
  g.addColorStop(0.4, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = 'rgba(255,255,255,0.95)';
  starPath(ctx, 64, 64, 62, 4, 0.12);
  ctx.fill();
  return canvas;
}

function paintZoneLight() {
  const { canvas, ctx } = canvasOf(128, 128);
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = 'rgba(255,255,255,1)';
  ctx.lineWidth = 10;
  ctx.shadowColor = '#fff';
  ctx.shadowBlur = 16;
  ctx.strokeRect(8, 8, 112, 112);
  return canvas;
}

/** A bumper's mouth and cheeks (and for a cheer, happy squinting eyes and an open mouth), on clear. */
function paintFace(hit) {
  const S = 256;
  const { canvas, ctx } = canvasOf(S, S);
  const ink = '#1a0f2a';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // Rosy cheeks.
  ctx.fillStyle = 'rgba(255, 110, 150, 0.55)';
  for (const side of [-1, 1]) {
    const g = ctx.createRadialGradient(S / 2 + side * S * 0.33, S * 0.52, 0, S / 2 + side * S * 0.33, S * 0.52, S * 0.1);
    g.addColorStop(0, 'rgba(255, 110, 150, 0.7)');
    g.addColorStop(1, 'rgba(255, 110, 150, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
  }
  if (hit) {
    // ^ ^ where the eyes were.
    ctx.strokeStyle = ink;
    ctx.lineWidth = S * 0.045;
    for (const side of [-1, 1]) {
      const x = S / 2 + side * S * 0.256;
      const y = S * 0.26;
      ctx.beginPath();
      ctx.moveTo(x - S * 0.09, y + S * 0.03);
      ctx.lineTo(x, y - S * 0.05);
      ctx.lineTo(x + S * 0.09, y + S * 0.03);
      ctx.stroke();
    }
    // A big open mouth with a tongue.
    ctx.beginPath();
    ctx.ellipse(S / 2, S * 0.56, S * 0.17, S * 0.15, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#4a0b26';
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.beginPath();
    ctx.ellipse(S / 2, S * 0.68, S * 0.12, S * 0.08, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#ff6f8f';
    ctx.fill();
    ctx.restore();
    ctx.lineWidth = S * 0.025;
    ctx.strokeStyle = ink;
    ctx.beginPath();
    ctx.ellipse(S / 2, S * 0.56, S * 0.17, S * 0.15, 0, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    // A wide smile.
    ctx.strokeStyle = ink;
    ctx.lineWidth = S * 0.04;
    ctx.beginPath();
    ctx.arc(S / 2, S * 0.42, S * 0.17, 0.18 * Math.PI, 0.82 * Math.PI);
    ctx.stroke();
  }
  return canvas;
}

/** The floor of the box, far end at the top: each zone's colour and pattern, borders, points, and soft shadows. */
function paintFloor(world) {
  const { w: FW2, d: FD2 } = BUMPER_BLAST_RULES.field;
  const near = 6; // the floor reaches this far behind the plate
  const W = 1024;
  const H = Math.round((W * (FD2 + near)) / FW2);
  const { canvas, ctx } = canvasOf(W, H);
  const theme = THEMES[world.id];
  const sx = (x) => ((x + FW2 / 2) / FW2) * W;
  const sz = (z) => ((FD2 - z) / (FD2 + near)) * H;
  const unit = W / FW2;
  ctx.fillStyle = shade(theme.zones[0], -0.35);
  ctx.fillRect(0, 0, W, H);
  const rand = seeded(world.id.length * 41);
  world.zones.forEach((row, ri) => row.forEach((points, ci) => {
    const x0 = sx(world.zoneX[ci]);
    const x1 = sx(world.zoneX[ci + 1]);
    const y0 = sz(world.zoneZ[ri + 1]);
    const y1 = sz(world.zoneZ[ri]);
    const best = points >= 1000;
    const colour = best ? theme.best : theme.zones[(ri + ci) % 2];
    const g = ctx.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, shade(colour, 0.12));
    g.addColorStop(1, shade(colour, -0.12));
    ctx.fillStyle = g;
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    // A pattern in each zone: polka dots, stars or ripples.
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, y0, x1 - x0, y1 - y0);
    ctx.clip();
    ctx.globalAlpha = 0.14;
    if (world.id === 'candy') {
      ctx.fillStyle = '#ffd6ec';
      for (let y = y0 + unit * 0.6; y < y1; y += unit * 1.4) {
        for (let x = x0 + unit * ((Math.round((y - y0) / (unit * 1.4)) % 2) * 0.7 + 0.5); x < x1; x += unit * 1.4) {
          ctx.beginPath();
          ctx.arc(x, y, unit * 0.28, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else if (world.id === 'space') {
      ctx.strokeStyle = '#9fc8ff';
      ctx.lineWidth = 2;
      for (let x = x0; x < x1; x += unit * 2) { ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, y1); ctx.stroke(); }
      for (let y = y0; y < y1; y += unit * 2) { ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); }
      ctx.globalAlpha = 0.5;
      ctx.fillStyle = '#ffffff';
      for (let k = 0; k < 20; k++) ctx.fillRect(x0 + rand() * (x1 - x0), y0 + rand() * (y1 - y0), 2, 2);
    } else {
      ctx.strokeStyle = '#d8fff6';
      ctx.lineWidth = 3;
      for (let y = y0 + unit * 0.5; y < y1; y += unit * 0.9) {
        ctx.beginPath();
        for (let x = x0; x <= x1; x += 8) ctx.lineTo(x, y + Math.sin(x / (unit * 0.8) + y) * unit * 0.12);
        ctx.stroke();
      }
    }
    ctx.restore();
    if (best) {
      ctx.save();
      ctx.strokeStyle = '#ffe066';
      ctx.globalAlpha = 0.5;
      ctx.lineWidth = unit * 0.25;
      ctx.strokeRect(x0 + unit * 0.4, y0 + unit * 0.4, x1 - x0 - unit * 0.8, y1 - y0 - unit * 0.8);
      ctx.restore();
    }
  }));
  // The near end, behind the zones: a plain strip with the batter's box marked.
  ctx.fillStyle = shade(theme.zones[1], -0.3);
  ctx.fillRect(0, sz(0), W, H - sz(0));
  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = unit * 0.12;
  for (const side of [-1, 1]) ctx.strokeRect(sx(side > 0 ? 0.9 : -2.4), sz(1.6), unit * 1.5, unit * 3.2);
  // Glowing lines between the zones.
  ctx.save();
  ctx.strokeStyle = shade(theme.rail, 0.2);
  ctx.shadowColor = theme.rail;
  ctx.shadowBlur = unit * 0.5;
  ctx.lineWidth = unit * 0.14;
  for (const x of world.zoneX) { ctx.beginPath(); ctx.moveTo(sx(x), sz(FD2)); ctx.lineTo(sx(x), sz(0)); ctx.stroke(); }
  for (const z of world.zoneZ) { ctx.beginPath(); ctx.moveTo(sx(-FW2 / 2), sz(z)); ctx.lineTo(sx(FW2 / 2), sz(z)); ctx.stroke(); }
  ctx.restore();
  // Soft shadows under the bumpers (fainter the higher they float), the posts and the trampolines.
  const shadow = (x, z, r, alpha) => {
    const g = ctx.createRadialGradient(sx(x), sz(z), 0, sx(x), sz(z), r * unit);
    g.addColorStop(0, `rgba(10, 4, 20, ${alpha})`);
    g.addColorStop(1, 'rgba(10, 4, 20, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(sx(x), sz(z), r * unit, 0, Math.PI * 2);
    ctx.fill();
  };
  for (const b of world.bumpers) shadow(b.x + b.y * 0.15, b.z + b.y * 0.2, b.r * (1.1 + b.y * 0.08), Math.max(0.15, 0.55 - b.y * 0.04));
  for (const p of world.posts) shadow(p.x + 0.4, p.z + 0.6, p.r * 2.4, 0.5);
  for (const p of world.pads) shadow(p.x, p.z, p.r * 1.35, 0.45);
  // Each zone's points, big, as if painted on the ground (squashed along it, since it is seen at a slant).
  world.zones.forEach((row, ri) => row.forEach((points, ci) => {
    const x = sx((world.zoneX[ci] + world.zoneX[ci + 1]) / 2);
    const y = sz((world.zoneZ[ri] + world.zoneZ[ri + 1]) / 2);
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1, 1.6);
    outlined(ctx, String(points), 0, 0, unit * (points >= 1000 ? 2.2 : 1.9), points >= 1000 ? '#fff3a0' : theme.text);
    ctx.restore();
  }));
  return canvas;
}

/** The back wall: the world's art and its name in big letters. */
function paintWall(world) {
  const W = 1024;
  const H = 380;
  const { canvas, ctx } = canvasOf(W, H);
  const theme = THEMES[world.id];
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, shade(theme.wall[0], 0.1));
  g.addColorStop(1, theme.wall[1]);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  drawWallArt(ctx, world, null, { x: 0, y: 0 }, { x: W, y: H });
  ctx.strokeStyle = theme.rail;
  ctx.lineWidth = 14;
  ctx.strokeRect(7, 7, W - 14, H - 14);
  outlined(ctx, world.name.toUpperCase(), W / 2, H * 0.2, H * 0.17, theme.text);
  return canvas;
}

/**
 * The panorama far behind the world, 8 times as wide as it is tall, its bottom on the ground: a sky with the world's
 * scenery (a low sun, cotton-candy clouds and hills; stars, nebulae, a moon and a ringed planet; light rays, bubbles and
 * a reef).
 */
function paintSky(world) {
  const W = 2048;
  const H = 256;
  const { canvas, ctx } = canvasOf(W, H);
  const rand = seeded(world.id.length * 53);
  const g = ctx.createLinearGradient(0, 0, 0, H);
  const stops = { candy: ['#3a1a6e', '#b8458e', '#ff9ec0'], space: ['#02031a', '#120c3a', '#2a1a6a'], ocean: ['#04263e', '#0d6a78', '#1aa0a8'] }[world.id];
  stops.forEach((c, i) => g.addColorStop(i / (stops.length - 1), c));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  if (world.id === 'candy') {
    for (const sunX of [0.18, 0.82]) {
      const sun = ctx.createRadialGradient(W * sunX, H * 0.72, 0, W * sunX, H * 0.72, H * 0.7);
      sun.addColorStop(0, 'rgba(255, 236, 190, 0.95)');
      sun.addColorStop(0.15, 'rgba(255, 200, 170, 0.55)');
      sun.addColorStop(1, 'rgba(255, 150, 190, 0)');
      ctx.fillStyle = sun;
      ctx.fillRect(0, 0, W, H);
    }
    for (let i = 0; i < 18; i++) {
      const x = rand() * W;
      const y = H * (0.12 + rand() * 0.4);
      const s = H * (0.06 + rand() * 0.05);
      ctx.fillStyle = i % 2 ? 'rgba(255, 196, 228, 0.7)' : 'rgba(210, 185, 255, 0.6)';
      for (let k = 0; k < 5; k++) {
        ctx.beginPath();
        ctx.arc(x + (k - 2) * s * 0.9, y + (k % 2) * s * 0.3, s * (0.8 + rand() * 0.5), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    for (const [colour, height, wave] of [['#8a3a7e', 0.3, 140], ['#6a2a62', 0.18, 90]]) {
      ctx.fillStyle = colour;
      ctx.beginPath();
      ctx.moveTo(0, H);
      for (let x = 0; x <= W; x += 16) ctx.lineTo(x, H * (1 - height) - Math.sin(x / wave) * H * 0.08 - Math.sin(x / 37) * H * 0.02);
      ctx.lineTo(W, H);
      ctx.fill();
    }
  } else if (world.id === 'space') {
    for (const [x, y, r, c] of [[0.15, 0.4, 0.9, '122, 60, 255'], [0.85, 0.5, 0.8, '30, 140, 255'], [0.5, 0.2, 0.5, '255, 80, 180']]) {
      const n = ctx.createRadialGradient(W * x, H * y, 0, W * x, H * y, H * r);
      n.addColorStop(0, `rgba(${c}, 0.45)`);
      n.addColorStop(1, `rgba(${c}, 0)`);
      ctx.fillStyle = n;
      ctx.fillRect(0, 0, W, H);
    }
    for (let i = 0; i < 700; i++) {
      const s = rand() < 0.08 ? 3 : rand() < 0.35 ? 2 : 1;
      ctx.fillStyle = `rgba(230, 236, 255, ${0.35 + rand() * 0.65})`;
      ctx.fillRect(rand() * W, rand() * H, s, s);
    }
    for (const [x, y, r, a, b2] of [[0.1, 0.45, 0.2, '#f0ead6', '#8f8a78'], [0.9, 0.4, 0.26, '#ffb070', '#a0502a']]) {
      const body = ctx.createRadialGradient(W * x - H * r * 0.3, H * y - H * r * 0.3, 0, W * x, H * y, H * r);
      body.addColorStop(0, a);
      body.addColorStop(1, b2);
      ctx.fillStyle = body;
      ctx.beginPath();
      ctx.arc(W * x, H * y, H * r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(255, 210, 150, 0.8)';
    ctx.lineWidth = H * 0.025;
    ctx.beginPath();
    ctx.ellipse(W * 0.9, H * 0.4, H * 0.45, H * 0.09, -0.25, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#1a1c40';
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let x = 0; x <= W; x += 24) ctx.lineTo(x, H * 0.86 - Math.abs(Math.sin(x / 70)) * H * 0.07);
    ctx.lineTo(W, H);
    ctx.fill();
  } else {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 16; i++) {
      const x = (i / 16 + rand() * 0.03) * W;
      const ray = ctx.createLinearGradient(0, 0, 0, H);
      ray.addColorStop(0, 'rgba(200, 255, 245, 0.25)');
      ray.addColorStop(1, 'rgba(200, 255, 245, 0)');
      ctx.fillStyle = ray;
      ctx.beginPath();
      ctx.moveTo(x - 15, 0);
      ctx.lineTo(x + 25, 0);
      ctx.lineTo(x + 110, H);
      ctx.lineTo(x + 40, H);
      ctx.fill();
    }
    ctx.restore();
    ctx.strokeStyle = 'rgba(210, 255, 248, 0.5)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 90; i++) {
      ctx.beginPath();
      ctx.arc(rand() * W, rand() * H * 0.8, 2 + rand() * 7, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.lineCap = 'round';
    for (let i = 0; i < 60; i++) {
      const x = rand() * W;
      const tall = H * (0.15 + rand() * 0.35);
      ctx.strokeStyle = ['#ff7f6e', '#ffb347', '#c78bff', '#58dcb6', '#2ea06e'][i % 5];
      ctx.lineWidth = 5 + rand() * 6;
      ctx.beginPath();
      ctx.moveTo(x, H);
      ctx.quadraticCurveTo(x + (rand() - 0.5) * 40, H - tall * 0.5, x + (rand() - 0.5) * 30, H - tall);
      ctx.stroke();
    }
  }
  return canvas;
}
