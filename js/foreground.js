// The picture half of the hit detector: from camera frames, finds the pixels
// that show something new (the foreground) and groups them into blobs. Works on
// greyscale (luma) frames, so it can be unit-tested without a browser.
//
// Background: keep a slowly updated picture of the scene without the ball.
// Pixels that differ from it are "foreground": something that has just appeared
// or is moving (this sees the whole ball, even when it is slow). Big blobs are
// ignored: those are people, not balls.
//
// People are more than one big blob: where their clothes match the picture they
// break up into many small blobs (hands, the edges of limbs, a head). So every
// blob must look like what is thrown by itself (judgeBall; a game says what that
// is, BALLS in ball-detector.js): not wider than it can be, and, once it is big
// enough to tell, round or a streak of it in one frame, filling the ellipse its
// pixels spread over (not ragged, hollow or bent like the edge of a limb) and not
// longer than it can look; and with next to nothing else new round it, as far as
// half its width, which a piece of a person (beside the rest of them) or the bat
// at contact always has. A long blob's own line beyond its ends doesn't count, as
// the faint tail of a Nerf Vortex can come apart from its body.
//
// Optionally (personZone, ticked in Setup), there is also a person zone. The
// picture is cut into a coarse grid of cells, and a cell with a good share of
// foreground in it is busy. Busy cells that join up and hold enough foreground
// between them (far more than a ball, or the blur of a bat) are a person, a
// shadow, or what one left behind (a ghost); so are the cells of a blob that was
// too big to be a ball. Those cells, a margin round them, and for a moment after
// (personHoldMs: they flicker as the person moves) are the person zone: a blob
// whose centre is in it is not followed at all. That hides a ball for its first
// metre or two off a player, so it is off unless asked for. The zone is given as
// boxes (personBoxes) too, and as cells (personCells and cellOf), for the camera
// view.
//
// The camera may adjust its exposure, which makes the whole picture brighter or
// darker at once, and lights that flicker make each frame (and, down the frame,
// each row) a little brighter or darker than the last. Each frame, that change is
// measured and allowed for, so it isn't taken for something new. While it is
// changing, the edges of white (over-exposed) areas, which grow and shrink with
// it, are not judged at all.

// Brightness at which the camera picture is over-exposed (white).
const WHITE = 250;

// The exposure change is measured in this many bands of brightness, each this wide.
const EXPOSURE_BANDS = 16;
const BAND_WIDTH = 256 / EXPOSURE_BANDS;

// Each row's gain is measured on background pixels at least this bright: about GAIN_ROW_TARGET pixels spread along each row, a row's own gain from at least GAIN_ROW_SAMPLES of them (else the nearest such row's), and no
// gain at all unless GAIN_MIN_SAMPLES were found.
const GAIN_MIN_LUMA = 20;
const GAIN_ROW_TARGET = 48;
const GAIN_ROW_SAMPLES = 8;
const GAIN_ROW_CAP = 96;
const GAIN_MIN_SAMPLES = 50;

// The gain alone is enough when this fraction of those pixels end up within half the threshold of the background.
const GAIN_FIT_FRACTION = 0.8;

// The exposure is moving (and the edges of white areas with it) if the rows' gain has changed since the last frame by
// more than this on average, or by more than STILL_SPREAD between rows (standard deviation: lights that flicker move
// whole bands of rows 10–20% from frame to frame), or the tone curve changed. (One row's gain is the median of a few
// dozen noisy pixels, good to a percent or so; the average of all of them, to a tenth of that. The rows' highest and
// lowest are no use: noise alone moves them.)
const STILL_GAIN = 0.01;
const STILL_SPREAD = 0.03;

// …or the gain still makes up for more than this (see followExposure).
const SETTLED_GAIN = 0.02;

export class ForegroundFinder {
  /**
   * @param {object} args
   * @param {number} args.width analysed frame width in pixels
   * @param {number} args.height analysed frame height in pixels
   * @param {object} args.opts the detector's settings (BALL_DETECTOR_DEFAULTS with any overrides)
   */
  constructor({ width, height, opts }) {
    this.width = width;
    this.height = height;
    this.opts = opts;

    const n = width * height;
    this.background = null;
    this.foreground = new Uint8Array(n);
    // How much each pixel varies from frame to frame (mean squared difference from the background).
    this.noise = new Float32Array(n);
    // Whether the last frame's exposure was moving (followExposure): only then are the edges of white areas followed.
    this.exposureMoving = false;
    // The frame with its overall gain divided out (see followExposure).
    this.normalised = new Float32Array(n);
    // Each row's gain, and the ratios it is the median of (see followExposure).
    this.rowGain = new Float32Array(height);
    this.lastRowGain = new Float32Array(height); // the last frame's, to tell whether the exposure is moving
    this.hasLastGain = false;
    this.rowBuf = new Float32Array(height * GAIN_ROW_CAP);
    this.rowCount = new Uint16Array(height);
    this.nearestAbove = new Float32Array(height);
    this.distAbove = new Int32Array(height);
    this.rowOf = new Uint16Array(n);
    for (let i = 0; i < n; i++) this.rowOf[i] = Math.floor(i / width);
    // The person zone's grid: square cells, each pixel's cell worked out once, and what is counted in them.
    const cell = Math.max(2, Math.round(opts.personCell * width));
    this.cell = cell;
    this.cols = Math.ceil(width / cell);
    this.rows = Math.ceil(height / cell);
    const cells = this.cols * this.rows;
    this.cellOf = new Uint16Array(n);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) this.cellOf[y * width + x] = Math.floor(y / cell) * this.cols + Math.floor(x / cell);
    }
    this.cellPixels = new Uint16Array(cells); // pixels in the cell
    for (const c of this.cellOf) this.cellPixels[c]++;
    this.cellFg = new Uint16Array(cells); // foreground pixels in the cell this frame
    this.cellUntil = new Float64Array(cells); // until when the cell counts as a person's (ms)
    this.cellStamp = new Int32Array(cells); // which blob last touched the cell
    this.label = new Int32Array(n); // which blob each foreground pixel is in (its stamp; see findBlobs)
    this.stamp = 0;
    this.cellList = new Int32Array(cells);
    this.cellSeen = new Uint8Array(cells);
    this.cellStack = new Int32Array(cells);
    this.cellGroup = new Int32Array(cells);
    this.personCells = new Uint8Array(cells); // the person zone: 1 = a person is (or just was) here, or next to here
    this.personUntil = 0; // when the latest cell stops counting
    /** @type {{x0:number, y0:number, x1:number, y1:number}[]} the zone's parts, normalised camera coords */
    this.personBoxes = [];
    /** @type {{x:number, y:number, area:number, why:string}[]} the last frame's blobs that didn't look like what is thrown */
    this.notBalls = [];
  }

  /** Whether a point of the camera picture (normalised camera coords) is in the person zone. */
  personAt(p) {
    const col = Math.floor((p.x * this.width) / this.cell);
    const row = Math.floor((p.y * this.height) / this.cell);
    return col >= 0 && col < this.cols && row >= 0 && row < this.rows && this.personCells[row * this.cols + col] === 1;
  }

  /**
   * Brings the background to this frame's exposure.
   * The camera's tone curve makes dark areas change more than bright ones, so
   * the change is measured separately for each band of brightness: the median
   * change of background pixels in that band (leaving out ones that aren't
   * background). Between bands, it is interpolated.
   * @param {Float32Array} luma
   * @param {number} [settle] how far (0–1) a gain that has stayed put is taken into the background this frame (the
   *   background rate), so the background comes back to the picture and the gain to 1
   * @returns {ArrayLike<number>} the frame to compare with the background: this one, or a copy with the flicker taken out
   */
  followExposure(luma, settle = 0) {
    const { background: bg, foreground: fg } = this;
    const n = luma.length;
    const step = Math.max(1, Math.floor(n / this.opts.exposureSamples));
    // Lights that flicker (LEDs, against a fast camera) scale the picture by a different amount every
    // frame, and down the frame too: each row is exposed a little later than the one above and sees
    // the lights at another point of their cycle (bands of rows 10-20% brighter or darker). So first
    // find each row's gain, the median ratio of its pixels to the background over those bright
    // enough to measure, and divide it out of the frame. The background itself stays as it was
    // (scaling it each frame would add up the errors).
    const { height, rowGain, rowBuf, rowCount, rowOf } = this;
    const ratioStep = Math.max(1, Math.floor(this.width / GAIN_ROW_TARGET));
    rowCount.fill(0);
    this.exposureMoving = false;
    let sampled = 0;
    for (let i = 0; i < n; i += ratioStep) {
      if (bg[i] < GAIN_MIN_LUMA || bg[i] >= WHITE || luma[i] >= WHITE) continue;
      const y = rowOf[i];
      if (rowCount[y] >= GAIN_ROW_CAP) continue;
      rowBuf[y * GAIN_ROW_CAP + rowCount[y]++] = luma[i] / bg[i];
      sampled++;
    }
    let gainFits = false;
    if (sampled >= GAIN_MIN_SAMPLES) {
      // A row's own gain where it has enough pixels, else that of the nearest row that has.
      let measured = 0;
      for (let y = 0; y < height; y++) {
        const count = rowCount[y];
        if (count >= GAIN_ROW_SAMPLES) {
          rowGain[y] = nthSmallest(rowBuf, y * GAIN_ROW_CAP, count, count >> 1);
          measured++;
        } else {
          rowGain[y] = NaN;
        }
      }
      if (measured) this.fillGaps();
      else rowGain.fill(rowBuf[0] || 1);
      // Whether the gain is changing since the last frame (the exposure moving, lights flickering).
      const { lastRowGain } = this;
      let changing = !this.hasLastGain;
      let total = 0;
      if (this.hasLastGain) {
        let sum = 0;
        let squares = 0;
        for (let y = 0; y < height; y++) {
          const d = rowGain[y] - lastRowGain[y];
          sum += d;
          squares += d * d;
          total += rowGain[y];
        }
        const mean = sum / height;
        const spread = Math.sqrt(Math.max(0, squares / height - mean * mean));
        changing = Math.abs(mean) > STILL_GAIN || spread > STILL_SPREAD;
      } else {
        for (let y = 0; y < height; y++) total += rowGain[y];
      }
      lastRowGain.set(rowGain);
      this.hasLastGain = true;
      const offset = total / height - 1;
      // While the gain changes, or still makes up for much (a pixel near white is divided by it in one frame and not
      // the next, as white isn't), the edges of white areas can't be judged.
      this.exposureMoving = changing || Math.abs(offset) > SETTLED_GAIN;
      // A gain that stays put is the background a little off the picture: it is taken into the background at the
      // background's own rate, so the gain comes back to 1 (else it would make up for it for ever, and the background
      // never follow the picture).
      if (!changing && settle > 0 && Math.abs(offset) > 0.002) {
        for (let i = 0; i < n; i++) if (bg[i] < WHITE) bg[i] *= 1 + settle * (rowGain[rowOf[i]] - 1);
      }
      const norm = this.normalised;
      // Pixels at white (over-exposed) have no gain to divide out.
      for (let i = 0; i < n; i++) {
        const gain = rowGain[rowOf[i]];
        norm[i] = luma[i] >= WHITE || Math.abs(gain - 1) <= 0.002 ? luma[i] : Math.min(255, luma[i] / gain);
      }
      luma = norm;
      // How much of the picture those gains bring back to the background (the rest is something new, or the tone curve).
      const close = this.opts.threshold / 256;
      let fits = 0;
      for (let y = 0; y < height; y++) {
        const base = y * GAIN_ROW_CAP;
        for (let k = 0; k < rowCount[y]; k++) if (Math.abs(rowBuf[base + k] - rowGain[y]) <= close) fits++;
      }
      gainFits = fits >= GAIN_FIT_FRACTION * sampled;
    }
    // A flicker is only a gain: no need to go looking for a tone curve, which sparse bands get wrong.
    if (gainFits) return luma;
    const changes = Array.from({ length: EXPOSURE_BANDS }, () => []);
    for (let i = 0; i < n; i += step) {
      if (fg[i]) continue;
      changes[Math.min(EXPOSURE_BANDS - 1, Math.max(0, Math.floor(bg[i] / BAND_WIDTH)))].push(luma[i] - bg[i]);
    }
    // Each band's median change, where enough of the picture is that bright.
    const known = [];
    for (let b = 0; b < EXPOSURE_BANDS; b++) {
      const c = changes[b];
      if (c.length < 20) continue;
      known.push({ at: (b + 0.5) * BAND_WIDTH, change: nthSmallest(c, 0, c.length, c.length >> 1) });
    }
    if (!known.length || known.every((k) => Math.abs(k.change) < 0.5)) return luma;
    this.exposureMoving = true;
    // Change at every brightness 0–255, interpolated between the bands measured.
    const table = new Float32Array(256);
    for (let v = 0, k = 0; v < 256; v++) {
      while (k < known.length - 1 && known[k + 1].at <= v) k++;
      const a = known[k];
      const b = known[Math.min(k + 1, known.length - 1)];
      const u = b.at > a.at ? Math.min(1, Math.max(0, (v - a.at) / (b.at - a.at))) : 0;
      table[v] = a.change + u * (b.change - a.change);
    }
    const adjust = (v) => Math.min(255, Math.max(0, v + table[Math.min(255, Math.max(0, Math.round(v)))]));
    for (let i = 0; i < n; i++) bg[i] = adjust(bg[i]);
    return luma;
  }

  /** Gives each row that has no gain of its own that of the nearest row that has one. */
  fillGaps() {
    const { height, rowGain, nearestAbove, distAbove } = this;
    let above = NaN;
    for (let y = 0, d = 0; y < height; y++) {
      if (!Number.isNaN(rowGain[y])) { above = rowGain[y]; d = 0; } else d++;
      nearestAbove[y] = above;
      distAbove[y] = d;
    }
    let below = NaN;
    for (let y = height - 1, d = 0; y >= 0; y--) {
      if (!Number.isNaN(rowGain[y])) { below = rowGain[y]; d = 0; continue; }
      d++;
      rowGain[y] = Number.isNaN(below) || (!Number.isNaN(nearestAbove[y]) && distAbove[y] <= d) ? nearestAbove[y] : below;
    }
  }

  resetBackground(luma) {
    this.background = Float32Array.from(luma);
    this.hasLastGain = false;
    this.foreground.fill(0);
    // Anyone in it is part of the new background.
    this.cellFg.fill(0);
    this.cellUntil.fill(0);
    this.personCells.fill(0);
    this.personUntil = 0;
    this.personBoxes = [];
    this.notBalls = [];
  }

  findForeground(luma, { background: backgroundRate, foreground: foregroundRate, noise: noiseRate }) {
    const { threshold: th, noiseFactor } = this.opts;
    const { noise, background: bg, foreground: fg } = this;
    // A ball passing adds at most this much to a pixel's flicker.
    const maxNoise = 4 * th * th;
    fg.fill(0);
    let count = 0;
    for (let i = 0; i < luma.length; i++) {
      const diff = luma[i] - bg[i];
      if (this.exposureMoving && this.onWhiteEdge(i)) {
        // A white (over-exposed) area grows and shrinks as the exposure
        // changes, so its edge can't be judged: just follow it. Only then: a
        // ball passing in front of a small white spot (a marker on the wall)
        // would be followed into it, and the spot come back as a ghost of itself.
        bg[i] = luma[i];
        continue;
      }
      noise[i] += noiseRate * (Math.min(maxNoise, diff * diff) - noise[i]);
      const limit = Math.max(th, noiseFactor * Math.sqrt(noise[i]));
      if (diff > limit || diff < -limit) {
        fg[i] = 1;
        count++;
        bg[i] += foregroundRate * diff;
      } else {
        bg[i] += backgroundRate * diff;
      }
    }
    return count;
  }

  /** Whether pixel i is on the edge of a white area of the background (white and not white around it). */
  onWhiteEdge(i) {
    const { background: bg, width, height } = this;
    const x = i % width;
    const y = (i - x) / width;
    let white = false;
    let other = false;
    for (let dy = -1; dy <= 1; dy++) {
      if (y + dy < 0 || y + dy >= height) continue;
      for (let dx = -1; dx <= 1; dx++) {
        if (x + dx < 0 || x + dx >= width) continue;
        if (bg[i + dy * width + dx] >= WHITE) white = true;
        else other = true;
      }
    }
    return white && other;
  }

  /**
   * The ball blobs of the last frame: foreground in groups, not too small and not too big, each looking like what is
   * thrown (judgeBall; those that don't are kept in notBalls), and, with personZone, not in the person zone (see the
   * top of this file), which this works out from the same groups.
   * @param {number} [time] the frame's time (ms), for how long the zone is held
   */
  findBlobs(time = 0) {
    const {
      width, height, foreground, label, cellOf, cellFg, cellStamp, cellList, cellUntil,
    } = this;
    const zone = this.opts.personZone;
    const maxArea = this.opts.maxBlobFraction * foreground.length;
    const heldUntil = time + this.opts.personHoldMs;
    // Each foreground pixel is labelled with its blob's stamp; anything above this one is this frame's.
    const frameStamp = this.stamp;
    const stack = [];
    const found = [];
    const sums = [];
    let total = 0;
    for (let start = 0; start < foreground.length; start++) {
      if (!foreground[start] || label[start] > frameStamp) continue;
      let area = 0;
      let sx = 0;
      let sy = 0;
      let sxx = 0;
      let syy = 0;
      let sxy = 0;
      let x0 = width;
      let y0 = height;
      let x1 = 0;
      let y1 = 0;
      let touched = 0;
      const stamp = ++this.stamp;
      label[start] = stamp;
      stack.push(start);
      while (stack.length) {
        const i = stack.pop();
        const x = i % width;
        const y = (i - x) / width;
        area++;
        sx += x;
        sy += y;
        sxx += x * x;
        syy += y * y;
        sxy += x * y;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        if (zone) {
          const c = cellOf[i];
          cellFg[c]++;
          if (cellStamp[c] !== stamp) {
            cellStamp[c] = stamp;
            cellList[touched++] = c;
          }
        }
        // 8 neighbours: a fast, blurry ball can break up diagonally.
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
            const j = ny * width + nx;
            if (foreground[j] && label[j] <= frameStamp) {
              label[j] = stamp;
              stack.push(j);
            }
          }
        }
      }
      total += area;
      // Too big to be a ball: a person, whose cells are the person's, busy or not.
      if (area > maxArea) {
        if (!zone) continue;
        for (let k = 0; k < touched; k++) cellUntil[cellList[k]] = heldUntil;
        this.personUntil = Math.max(this.personUntil, heldUntil);
        continue;
      }
      if (area < this.opts.minBlobArea) continue;
      found.push({ x: (sx / area + 0.5) / width, y: (sy / area + 0.5) / height, area });
      sums.push({
        area, sx, sy, sxx, syy, sxy, x0, y0, x1, y1, stamp,
      });
    }
    if (zone) this.findPeople(time, total);
    // Judged once every blob has been labelled, so the clutter round one counts all the others.
    this.notBalls = [];
    return found.filter((blob, k) => {
      if (zone && this.personAt(blob)) return false;
      const shape = shapeOf(sums[k]);
      const why = judgeBall(shape, this.clutterAround(sums[k], shape), width, this.opts);
      if (why) this.notBalls.push({ ...blob, why });
      return !why;
    });
  }

  /**
   * How many foreground pixels there are round a blob, not its own: in its box grown by half its width (at least
   * ringPixels) on every side. Those on a long blob's own line (beyond its ends, as wide as it is) are left out.
   * @param {{x0:number, y0:number, x1:number, y1:number, stamp:number}} sums the blob's box and label
   * @param {ReturnType<typeof shapeOf>} shape
   */
  clutterAround({ x0, y0, x1, y1, stamp }, {
    minor, major, cx, cy, ux, uy,
  }) {
    const { width, height, foreground, label } = this;
    const m = Math.max(this.opts.ringPixels, Math.ceil(minor / 2));
    const long = major >= 2 * minor;
    const halfWidth = minor / 2 + 1;
    let count = 0;
    for (let y = Math.max(0, y0 - m); y <= Math.min(height - 1, y1 + m); y++) {
      for (let x = Math.max(0, x0 - m), i = y * width + x; x <= Math.min(width - 1, x1 + m); x++, i++) {
        if (!foreground[i] || label[i] === stamp) continue;
        // How far off the blob's long axis (pixels).
        if (long && Math.abs((x - cx) * uy - (y - cy) * ux) <= halfWidth) continue;
        count++;
      }
    }
    return count;
  }

  /**
   * Works out the person zone from the foreground counted in each cell (findBlobs), and clears the counts.
   * @param {number} time frame time (ms)
   * @param {number} total foreground pixels in the frame
   */
  findPeople(time, total) {
    const {
      cols, rows, cellFg, cellUntil, cellSeen, cellStack, cellGroup, personCells,
    } = this;
    const {
      personCellFill, personMinFraction, personMarginCells, personHoldMs,
    } = this.opts;
    // Nothing in the frame, and nothing held from before: no zone.
    if (!total && time >= this.personUntil) {
      if (this.personBoxes.length) {
        personCells.fill(0);
        this.personBoxes = [];
      }
      return;
    }
    const cells = cols * rows;
    const minPixels = personMinFraction * this.width * this.height;
    // Busy cells that touch (8 ways) are one group; one holding enough foreground is a person.
    if (total >= minPixels) {
      cellSeen.fill(0);
      for (let start = 0; start < cells; start++) {
        if (cellSeen[start] || !this.busy(start, personCellFill)) continue;
        let sum = 0;
        let members = 0;
        let top = 0;
        cellSeen[start] = 1;
        cellStack[top++] = start;
        while (top) {
          const c = cellStack[--top];
          sum += cellFg[c];
          cellGroup[members++] = c;
          const col = c % cols;
          const row = (c - col) / cols;
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              const nc = col + dx;
              const nr = row + dy;
              if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
              const j = nr * cols + nc;
              if (!cellSeen[j] && this.busy(j, personCellFill)) {
                cellSeen[j] = 1;
                cellStack[top++] = j;
              }
            }
          }
        }
        if (sum < minPixels) continue;
        for (let k = 0; k < members; k++) cellUntil[cellGroup[k]] = time + personHoldMs;
        this.personUntil = Math.max(this.personUntil, time + personHoldMs);
      }
    }
    cellFg.fill(0);
    // The zone: the cells held, and a margin round them.
    personCells.fill(0);
    const m = personMarginCells;
    for (let c = 0; c < cells; c++) {
      if (cellUntil[c] <= time) continue;
      const col = c % cols;
      const row = (c - col) / cols;
      for (let r = Math.max(0, row - m); r <= Math.min(rows - 1, row + m); r++) {
        for (let k = Math.max(0, col - m); k <= Math.min(cols - 1, col + m); k++) personCells[r * cols + k] = 1;
      }
    }
    this.personBoxes = this.boxesOfZone();
  }

  /** Whether a cell has at least `fill` of its pixels in the foreground. */
  busy(c, fill) {
    return this.cellFg[c] > 0 && this.cellFg[c] >= fill * this.cellPixels[c];
  }

  /** The parts of the person zone (cells that touch, 8 ways), as boxes in normalised camera coordinates. */
  boxesOfZone() {
    const {
      cols, rows, cell, width, height, personCells, cellSeen, cellStack,
    } = this;
    const boxes = [];
    cellSeen.fill(0);
    for (let start = 0; start < cols * rows; start++) {
      if (!personCells[start] || cellSeen[start]) continue;
      let c0 = cols;
      let r0 = rows;
      let c1 = -1;
      let r1 = -1;
      let top = 0;
      cellSeen[start] = 1;
      cellStack[top++] = start;
      while (top) {
        const c = cellStack[--top];
        const col = c % cols;
        const row = (c - col) / cols;
        c0 = Math.min(c0, col);
        c1 = Math.max(c1, col);
        r0 = Math.min(r0, row);
        r1 = Math.max(r1, row);
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nc = col + dx;
            const nr = row + dy;
            if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
            const j = nr * cols + nc;
            if (personCells[j] && !cellSeen[j]) {
              cellSeen[j] = 1;
              cellStack[top++] = j;
            }
          }
        }
      }
      boxes.push({
        x0: (c0 * cell) / width,
        y0: (r0 * cell) / height,
        x1: Math.min(1, ((c1 + 1) * cell) / width),
        y1: Math.min(1, ((r1 + 1) * cell) / height),
      });
    }
    return boxes;
  }
}

/**
 * A blob's spread, from the sums of its pixels' places: the axes of the ellipse with the same spread (each pixel a
 * whole square, so even one pixel has a size), in pixels, and how much of that ellipse its pixels fill.
 * @param {{area:number, sx:number, sy:number, sxx:number, syy:number, sxy:number}} sums
 * @returns {{area:number, major:number, minor:number, fill:number, cx:number, cy:number, ux:number, uy:number}}
 *   cx, cy: its middle (pixels); ux, uy: the way its long axis points
 */
export function shapeOf({ area, sx, sy, sxx, syy, sxy }) {
  const mx = sx / area;
  const my = sy / area;
  const vxx = sxx / area - mx * mx + 1 / 12;
  const vyy = syy / area - my * my + 1 / 12;
  const vxy = sxy / area - mx * my;
  const half = (vxx + vyy) / 2;
  const root = Math.sqrt(((vxx - vyy) / 2) ** 2 + vxy * vxy);
  const big = half + root;
  const small = Math.max(1 / 12, half - root);
  // A uniform ellipse with semi-axes a and b spreads a²/4 and b²/4 along them.
  const angle = 0.5 * Math.atan2(2 * vxy, vxx - vyy);
  return {
    area,
    major: 4 * Math.sqrt(big),
    minor: 4 * Math.sqrt(small),
    fill: area / (4 * Math.PI * Math.sqrt(big * small)),
    cx: mx,
    cy: my,
    ux: Math.cos(angle),
    uy: Math.sin(angle),
  };
}

/**
 * Whether a blob looks like what is thrown (BALL_DETECTOR_DEFAULTS, BALLS): null if it does, else why not.
 * @param {ReturnType<typeof shapeOf>} shape shapeOf the blob
 * @param {number} clutter foreground pixels round it that aren't its own (clutterAround)
 * @param {number} width the frame's width in pixels
 * @param {object} opts the detector's settings
 * @returns {null | 'ragged' | 'long' | 'wide' | 'crowded'}
 */
export function judgeBall(shape, clutter, width, opts) {
  const pixels = shape.area;
  if (shape.minor > opts.maxBallWidth * width) return 'wide';
  if (pixels >= opts.shapeMinArea) {
    if (shape.fill < opts.minFill) return 'ragged';
    if (shape.major > opts.maxElongation * shape.minor) return 'long';
  }
  if (clutter > 1 + opts.ringClutter * pixels) return 'crowded';
  return null;
}

/**
 * The k-th smallest (from 0) of the n numbers at a[start…], what sorting them would put at k, found
 * without sorting (Hoare's quickselect, in place): it runs on every frame's medians.
 * @param {number[] | Float32Array} a
 */
export function nthSmallest(a, start, n, k) {
  let lo = start;
  let hi = start + n - 1;
  const at = start + k;
  while (lo < hi) {
    const pivot = a[(lo + hi) >> 1];
    let i = lo;
    let j = hi;
    while (i <= j) {
      while (a[i] < pivot) i++;
      while (a[j] > pivot) j--;
      if (i <= j) {
        const t = a[i];
        a[i] = a[j];
        a[j] = t;
        i++;
        j--;
      }
    }
    if (at <= j) hi = j;
    else if (at >= i) lo = i;
    else break;
  }
  return a[at];
}
