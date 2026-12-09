// The lens checkerboard as a PDF, to exact size: a letter page (landscape) of 10 × 7 squares of 24 mm (9 × 6
// inner corners, as lens-screen.js looks for), with a 100 mm and a 4 inch bar to check the print against. Written
// by hand (no dependencies): the squares are vector rectangles placed in millimetres, and the file asks to be
// printed at actual size (/PrintScaling /None, which Acrobat and Chrome's viewer honour), where an SVG printed from
// a browser is shrunk to the printer's margins. `node print/checkerboard-pdf.js` writes
// print/checkerboard-letter.pdf; tests/checkerboard-pdf.test.js checks the file is what this makes.

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** The sheet, in millimetres: the page, the board's top-left corner, its squares, and the check bars. */
export const SHEET = {
  page: { width: 279.4, height: 215.9 },
  board: { left: 19.7, top: 14, square: 24, cols: 10, rows: 7 },
  bars: { left: 19.7, mm: { top: 192, length: 100 }, inch: { top: 200, length: 101.6 } },
};

const PT = 72 / 25.4; // points in a millimetre

/** The squares of the board (the dark ones), in millimetres from the page's top-left corner. */
export function darkSquares({ left, top, square, cols, rows } = SHEET.board) {
  const out = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if ((r + c) % 2 === 0) out.push({ x: left + c * square, y: top + r * square, width: square, height: square });
    }
  }
  return out;
}

const num = (v) => String(Number(v.toFixed(4)));
const text = (s) => `(${s.replace(/[\\()]/g, (ch) => `\\${ch}`)})`;

/** The page's drawing: rectangles in millimetres from the top-left (the y axis turned down), then the words. */
function contents() {
  const { page, bars } = SHEET;
  const rect = ({ x, y, width, height }) => `${num(x)} ${num(y)} ${num(width)} ${num(height)} re`;
  const bar = (top, length) => [
    rect({ x: bars.left, y: top, width: length, height: 1.5 }),
    rect({ x: bars.left, y: top - 2, width: 0.4, height: 5.5 }),
    rect({ x: bars.left + length - 0.4, y: top - 2, width: 0.4, height: 5.5 }),
  ];
  const shapes = [
    ...darkSquares().map(rect),
    ...bar(bars.mm.top, bars.mm.length),
    ...bar(bars.inch.top, bars.inch.length),
  ];
  // Words in points, upright: each line's baseline, in millimetres down the page.
  const words = (x, yMm, s, size = 10) => `BT /F1 ${size} Tf ${num(x * PT)} ${num((page.height - yMm) * PT)} Td ${text(s)} Tj ET`;
  const after = bars.left + bars.mm.length + 4;
  return [
    'q',
    // Millimetres, to full precision: points are 72 to the inch, 25.4 mm.
    `${PT.toFixed(9)} 0 0 ${(-PT).toFixed(9)} 0 ${num(page.height * PT)} cm`,
    '0 g',
    ...shapes.map((s) => `${s} f`),
    'Q',
    '0 g',
    words(after, bars.mm.top + 1.5, 'This bar is 100 mm, and each square 24 mm.'),
    words(after, bars.inch.top + 1.5, 'This bar is 4 inches. If either is off, the printer scaled the page.'),
    words(bars.left, 207.5, 'Print at Actual size (100%), not Fit to page, on a laser printer: inkjet black can vanish in infrared.', 8),
  ].join('\n');
}

/**
 * The whole PDF file.
 * @returns {Buffer}
 */
export function checkerboardPdf() {
  const { page } = SHEET;
  const stream = contents();
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /PrintScaling /None /Duplex /Simplex /PickTrayByPDFSize true >> >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(page.width * PT)} ${num(page.height * PT)}] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`,
    `<< /Title ${text('Lens calibration checkerboard, letter: 10 x 7 squares of 24 mm')} /Creator ${text('Projector Games')} >>`,
  ];
  let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const path = fileURLToPath(new URL('./checkerboard-letter.pdf', import.meta.url));
  writeFileSync(path, checkerboardPdf());
  console.log(`Wrote ${path}`);
}
