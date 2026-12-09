// Mind the Kittens' pictures, as SVG markup: the raccoon peeking up out of the
// grass (head and shoulders), a kitten crouched ready in its place on the field
// (front on, paws spread over the ground it covers), how each looks once hit,
// and the stars round a bonked raccoon's head.
// Mid to dark colours, no white, like every game's picture.

/** Kitten coats: fur, stripes, and the lighter muzzle and paws. */
export const COATS = [
  { fur: '#e08a3c', stripe: '#a95a22', light: '#efb77e' }, // ginger
  { fur: '#8d909b', stripe: '#575a64', light: '#b9bcc6' }, // grey tabby
  { fur: '#9a6a44', stripe: '#5e3c24', light: '#c99b72' }, // brown tabby
];

const svg = (viewBox, body) => `<svg viewBox="${viewBox}" preserveAspectRatio="none" aria-hidden="true">${body}</svg>`;

/** Eyes: open (a glint), dizzy (crosses) or startled (wide rings). */
function eyes(xs, y, { r, iris, look }) {
  return xs.map((x) => {
    if (look === 'dizzy') {
      return `<path d="M${x - r} ${y - r}L${x + r} ${y + r}M${x + r} ${y - r}L${x - r} ${y + r}" stroke="#141414" stroke-width="3" stroke-linecap="round"/>`;
    }
    if (look === 'startled') {
      return `<circle cx="${x}" cy="${y}" r="${r * 1.25}" fill="#e6e0c8" stroke="#141414" stroke-width="1.5"/>`
        + `<circle cx="${x}" cy="${y}" r="${r * 0.35}" fill="#141414"/>`;
    }
    return `<ellipse cx="${x}" cy="${y}" rx="${r}" ry="${r * 1.1}" fill="${iris}"/>`
      + `<ellipse cx="${x}" cy="${y + 0.5}" rx="${r * 0.38}" ry="${r * 0.85}" fill="#141414"/>`
      + `<circle cx="${x - r * 0.35}" cy="${y - r * 0.45}" r="${r * 0.25}" fill="#d8d8c8"/>`;
  }).join('');
}

/**
 * A raccoon peeking up out of the grass: grey, with its black mask and ringed ears, grinning.
 * @param {{dizzy?: boolean}} [options] dizzy: just bonked
 */
export function raccoonSvg({ dizzy = false } = {}) {
  return svg('0 0 100 110', `
    <ellipse cx="50" cy="104" rx="40" ry="24" fill="#5f636d"/>
    <circle cx="22" cy="24" r="13" fill="#4f525b"/><circle cx="22" cy="24" r="6.5" fill="#26272c"/>
    <circle cx="78" cy="24" r="13" fill="#4f525b"/><circle cx="78" cy="24" r="6.5" fill="#26272c"/>
    <ellipse cx="50" cy="54" rx="38" ry="31" fill="#868b96"/>
    <path d="M50 26 L46 44 L54 44Z" fill="#43464e"/>
    <path d="M18 64 Q30 84 50 82 Q70 84 82 64 Q66 70 50 66 Q34 70 18 64Z" fill="#b3b7c0"/>
    <path d="M13 50 Q28 34 50 45 Q72 34 87 50 Q76 64 60 58 Q50 55 40 58 Q24 64 13 50Z" fill="#1c1d21"/>
    ${eyes([35, 65], 50, { r: 5.5, iris: '#e3bf4f', look: dizzy ? 'dizzy' : 'open' })}
    <ellipse cx="50" cy="69" rx="15" ry="10" fill="#c2c5cc"/>
    <ellipse cx="50" cy="63" rx="5.5" ry="3.8" fill="#141414"/>
    ${dizzy
    ? '<ellipse cx="50" cy="74" rx="4" ry="3" fill="#141414"/>'
    : '<path d="M41 71 Q50 78 59 71" stroke="#141414" stroke-width="2.2" fill="none" stroke-linecap="round"/>'}
    <ellipse cx="27" cy="104" rx="10" ry="6" fill="#33353b"/>
    <ellipse cx="73" cy="104" rx="10" ry="6" fill="#33353b"/>`);
}

/**
 * A kitten crouched ready where its fielder would stand, front on, paws spread wide along the ground: drawn 160 by
 * 72, 2 / 0.9 as wide as it is tall, the shape of the ground it covers and its height (`tall` in
 * MIND_THE_KITTENS_RULES), so the picture stretches it only a little.
 * @param {typeof COATS[number]} coat
 * @param {{startled?: boolean}} [options] startled: just hit by the ball, fur on end and paws flung up
 */
export function kittenSvg(coat, { startled = false } = {}) {
  const { fur, stripe, light } = coat;
  const ears = startled
    // Flattened back.
    ? `<path d="M62 22 L50 8 L74 12Z" fill="${fur}"/><path d="M98 22 L110 8 L86 12Z" fill="${fur}"/>`
    : `<path d="M62 20 L62 1 L76 11Z" fill="${fur}"/><path d="M98 20 L98 1 L84 11Z" fill="${fur}"/>`
      + '<path d="M65 15 L65 6 L72 11Z" fill="#c97f8d"/><path d="M95 15 L95 6 L88 11Z" fill="#c97f8d"/>';
  // Front legs out to either side, paws on the ground (flung up when startled).
  const paw = startled ? [[44, 46, 12, 18], [116, 46, 148, 18]] : [[48, 54, 12, 66], [112, 54, 148, 66]];
  const legs = paw.map(([x1, y1, x2, y2]) => `<path d="M${x1} ${y1} L${x2} ${y2}" stroke="${fur}" stroke-width="11" stroke-linecap="round"/>`
    + `<ellipse cx="${x2}" cy="${y2}" rx="8" ry="5" fill="${light}"/>`).join('');
  return svg('0 0 160 72', `
    <path d="M124 56 Q152 52 144 ${startled ? 18 : 30}" stroke="${fur}" stroke-width="${startled ? 11 : 7}" fill="none" stroke-linecap="round"/>
    ${legs}
    <ellipse cx="80" cy="${startled ? 50 : 54}" rx="${startled ? 50 : 46}" ry="${startled ? 21 : 17}" fill="${fur}"/>
    <path d="M52 46 L58 52 M48 56 L56 58 M108 46 L102 52 M112 56 L104 58" stroke="${stripe}" stroke-width="3.5" stroke-linecap="round"/>
    <ellipse cx="80" cy="60" rx="17" ry="10" fill="${light}"/>
    <ellipse cx="70" cy="69" rx="7" ry="3.5" fill="${light}"/>
    <ellipse cx="90" cy="69" rx="7" ry="3.5" fill="${light}"/>
    ${ears}
    <ellipse cx="80" cy="28" rx="22" ry="19" fill="${fur}"/>
    <path d="M75 11 L76 18 M80 10 L80 18 M85 11 L84 18" stroke="${stripe}" stroke-width="2.5" stroke-linecap="round"/>
    <ellipse cx="80" cy="37" rx="10" ry="6.5" fill="${light}"/>
    ${eyes([71, 89], 27, { r: 5, iris: '#79b45c', look: startled ? 'startled' : 'open' })}
    <path d="M77 34 L83 34 L80 37Z" fill="#c97f8d"/>
    ${startled
    ? '<ellipse cx="80" cy="41" rx="3.5" ry="3.5" fill="#4a1e24"/>'
    : '<path d="M76 39 Q78 41 80 39 Q82 41 84 39" stroke="#3a2a22" stroke-width="1.4" fill="none" stroke-linecap="round"/>'}
    <path d="M70 36 L52 33 M70 39 L53 41 M90 36 L108 33 M90 39 L107 41" stroke="#3a2a22" stroke-width="1"/>`);
}

/** Stars circling a bonked raccoon's head: yellow, each its own element so CSS can send them round. */
export function starsSvg() {
  const star = (cx, cy, r) => {
    const points = Array.from({ length: 10 }, (_, i) => {
      const a = (i * Math.PI) / 5 - Math.PI / 2;
      const d = i % 2 ? r * 0.45 : r;
      return `${(cx + d * Math.cos(a)).toFixed(1)},${(cy + d * Math.sin(a)).toFixed(1)}`;
    }).join(' ');
    return `<polygon class="mk-star" points="${points}" fill="#f2c230" stroke="#8a5a10" stroke-width="1.5"/>`;
  };
  return `<svg viewBox="0 0 100 40" aria-hidden="true">${star(20, 22, 11)}${star(50, 14, 13)}${star(80, 22, 11)}</svg>`;
}
