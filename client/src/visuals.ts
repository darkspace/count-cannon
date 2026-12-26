import type { Visual } from '../../shared/protocol.ts';
import { TILE_CODE, parseTile, type Shape } from '../../shared/tiles.ts';

const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const svg = (w: number, h: number, label: string, body: string) => `<svg class="visual" viewBox="0 0 ${w} ${h}" role="img" aria-label="${label}">${body}</svg>`;

/** Draws the picture that goes with a question or hint, in chalk. */
export function drawVisual(v: Visual): string {
  switch (v.type) {
    case 'array': {
      const s = 14;
      return svg(v.cols * s + 4, v.rows * s + 4, `${v.rows} rows of ${v.cols} dots`,
        range(v.rows).map(r => range(v.cols).map(c => `<circle cx="${c * s + 9}" cy="${r * s + 9}" r="4.6" fill="${r % 2 ? 'var(--blue)' : 'var(--yellow)'}"/>`).join('')).join(''));
    }
    case 'groups': {
      const across = Math.min(v.groups, 6), down = Math.ceil(v.groups / across), cols = Math.ceil(Math.sqrt(v.size)), rows = Math.ceil(v.size / cols);
      const w = cols * 8 + 8, h = rows * 8 + 8;
      return svg(across * (w + 6), down * (h + 6), `${v.groups} groups of ${v.size}`, range(v.groups).map(g => {
        const x = (g % across) * (w + 6) + 3, y = Math.floor(g / across) * (h + 6) + 3;
        return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" class="line thin"/>` +
          range(v.size).map(i => `<circle cx="${x + 8 + (i % cols) * 8}" cy="${y + 8 + Math.floor(i / cols) * 8}" r="2.9" fill="var(--yellow)"/>`).join('');
      }).join(''));
    }
    case 'fraction': return svg(204, 54, `A bar in ${v.parts} equal parts with ${v.shaded} shaded`, bar(v.shaded, v.parts, 2, 44));
    case 'compare': return svg(250, 78, `${v.a.join('/')} beside ${v.b.join('/')}`,
      [v.a, v.b].map(([n, d], i) => bar(n, d, 2 + i * 40, 32) + `<text x="212" y="${24 + i * 40}" class="label">${n}/${d}</text>`).join(''));
    case 'rect': {
      const k = Math.min(150 / v.w, 78 / v.h), w = v.w * k, h = v.h * k;
      const grid = v.grid ? range(v.w - 1).map(i => `<path d="M${30 + (i + 1) * k} 22v${h}" class="line faint"/>`).join('') + range(v.h - 1).map(i => `<path d="M30 ${22 + (i + 1) * k}h${w}" class="line faint"/>`).join('') : '';
      return svg(w + 78, h + 28, `A rectangle ${v.w} ${v.unit} wide and ${v.h} ${v.unit} tall`,
        `<rect x="30" y="22" width="${w}" height="${h}" class="line" fill="rgba(143,208,255,.16)"/>${grid}<text x="${30 + w / 2}" y="15" class="label" text-anchor="middle">${v.w} ${v.unit}</text><text x="${38 + w}" y="${27 + h / 2}" class="label">${v.h} ${v.unit}</text>`);
    }
    case 'clock': {
      const hand = (deg: number, len: number, width: number, color: string) => `<path d="M60 60L${60 + Math.sin(deg * Math.PI / 180) * len} ${60 - Math.cos(deg * Math.PI / 180) * len}" stroke="${color}" stroke-width="${width}" stroke-linecap="round"/>`;
      return svg(120, 120, 'A clock face', `<circle cx="60" cy="60" r="57" class="line"/>` +
        range(60).map(i => { const a = i * Math.PI / 30, r = i % 5 ? 53 : 50; return `<path d="M${60 + Math.sin(a) * r} ${60 - Math.cos(a) * r}L${60 + Math.sin(a) * 55} ${60 - Math.cos(a) * 55}" class="line ${i % 5 ? 'faint' : 'thin'}"/>`; }).join('') +
        range(12).map(i => { const n = i + 1, a = n * Math.PI / 6; return `<text x="${60 + Math.sin(a) * 41}" y="${64.5 - Math.cos(a) * 41}" class="label small" text-anchor="middle">${n}</text>`; }).join('') +
        hand((v.h % 12) * 30 + v.m / 2, 24, 5, 'var(--yellow)') + hand(v.m * 6, 37, 3, 'var(--blue)') + '<circle cx="60" cy="60" r="4" fill="var(--chalk)"/>');
    }
    case 'line': {
      const x = 20 + ((v.at - v.from) / (v.to - v.from)) * 200;
      return svg(240, 62, `A number line from ${v.from} to ${v.to} with ${v.at} marked`, `<path d="M20 34H220" class="line"/>` +
        range(11).map(i => `<path d="M${20 + i * 20} ${i % 5 ? 30 : 25}v${i % 5 ? 8 : 18}" class="line thin"/>`).join('') +
        `<text x="20" y="58" class="label small" text-anchor="middle">${v.from}</text><text x="220" y="58" class="label small" text-anchor="middle">${v.to}</text><circle cx="${x}" cy="34" r="6" fill="var(--yellow)"/><text x="${x}" y="17" class="label small" text-anchor="middle">${v.at}</text>`);
    }
    case 'tiles': return drawTiles(v);
    case 'scales': {
      const pan = (x: number, code: string | null) => `<path d="M${x - 27} 48h54q-6 12-27 12t-27-12z" class="line" fill="#f6f2e41f"/>` +
        (code ? `<g transform="translate(${x - 22} 3) scale(1.1)">${tile(code).body}</g>` : `<rect x="${x - 19}" y="6" width="38" height="38" rx="7" class="line" fill="none" stroke-dasharray="6 5"/><text x="${x}" y="33" text-anchor="middle" style="font-size:24px">?</text>`);
      return svg(v.scales.length * 142 - 6, 88, v.scales.map(([a, b]) => `${tile(a).label} balance ${b ? tile(b).label : 'how many?'}`).join('; '), v.scales.map(([a, b], i) =>
        `<g transform="translate(${i * 142} 0)">${pan(32, a)}${pan(104, b)}<path d="M32 60v6H104v-6M68 66v18M54 85h28" class="line"/></g>`).join(''));
    }
    case 'sums': {
      const lines = v.sums.map(s => s.split(' ')), wide = Math.max(...lines.map(l => l.length));
      // The equals signs line up, so shorter sums start further in.
      return svg(wide * 30 + 8, lines.length * 38, v.sums.map(s => s.replace(TILE_CODE, c => tile(c).label)).join('; '), lines.map((l, y) => l.map((word, i) => {
        const x = (wide - l.length + i) * 30;
        return word.startsWith('#') ? `<g transform="translate(${x} ${y * 38 + 3}) scale(.8)">${tile(word).body}</g>` : `<text x="${x + 16}" y="${y * 38 + 27}" text-anchor="middle" style="font-size:22px">${word}</text>`;
      }).join('')).join('')).replace('class="visual"', `class="visual ${lines.length > 2 ? 'tall' : ''}"`);
    }
    case 'machine': {
      const all: [number, number | string][] = [...v.pairs, [v.ask, '?']];
      return svg(all.length * 58, 100, all.map(([a, b]) => `${a} becomes ${b}`).join('; '), `<rect x="2" y="33" width="${all.length * 58 - 4}" height="34" rx="9" class="line" fill="rgba(143,208,255,.16)"/>` + all.map(([a, b], i) => {
        const x = i * 58 + 29;
        return `<text x="${x}" y="22" text-anchor="middle" style="font-size:22px">${a}</text><path d="M${x} 41v17m-6-6 6 6 6-6" class="line"/><text x="${x}" y="92" text-anchor="middle" style="font-size:22px;fill:var(--yellow)">${b}</text>`;
      }).join(''));
    }
  }
}

const INK = { yellow: 'var(--yellow)', blue: '#6fbcf5', red: '#ff7a66' };
const polygon = (...points: [number, number][]) => `<path d="M${points.map(p => p.map(n => n.toFixed(2)).join(' ')).join('L')}Z"/>`;
/** Each shape fits a circle of radius 1 or so. */
const OUTLINE: Record<Shape, string> = {
  circle: '<circle r=".88"/>',
  square: '<rect x="-.8" y="-.8" width="1.6" height="1.6" rx=".08"/>',
  triangle: polygon([0, -0.92], [0.98, 0.76], [-0.98, 0.76]),
  star: polygon(...range(10).map(i => [Math.sin(i * Math.PI / 5) * (i % 2 ? 0.45 : 1.04), 0.06 - Math.cos(i * Math.PI / 5) * (i % 2 ? 0.45 : 1.04)] as [number, number])),
  heart: '<path d="M0 .92C-1.5-.1-.95-.95-.45-.85-.2-.8 0-.6 0-.38 0-.6.2-.8.45-.85.95-.95 1.5-.1 0 .92Z"/>',
  arrow: polygon([0, -1], [0.85, -0.05], [0.33, -0.05], [0.33, 0.95], [-0.33, 0.95], [-0.33, -0.05], [-0.85, -0.05]),
};
const HEADINGS = ['up', 'up and right', 'right', 'down and right', 'down', 'down and left', 'left', 'up and left'];
/** Where to put 1 to 6 shapes, as rows. */
const SPREAD = [[1], [2], [1, 2], [2, 2], [2, 3], [3, 3]];

/** The inside of a tile, 40 units square, and words for it. */
function tile(code: string): { body: string; label: string } {
  const t = parseTile(code), dot = (x: number, y: number, r: number) => `<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${r.toFixed(2)}" fill="var(--yellow)"/>`;
  if (t.kind === 'grid') return {
    body: [...t.cells].map((c, i) => `<rect x="${3 + (i % 3) * 11.6}" y="${3 + Math.floor(i / 3) * 11.6}" width="10.8" height="10.8" rx="1.6" fill="${c === '1' ? 'var(--yellow)' : '#0004'}" stroke="#f6f2e480" stroke-width=".8"/>`).join(''),
    label: `Squares: ${[0, 3, 6].map(i => [...t.cells.slice(i, i + 3)].map(c => (c === '1' ? 'filled' : 'empty')).join(' ')).join(', ')}`,
  };
  if (t.kind !== 'shape') {
    const gap = Math.min(9, 36 / t.n), left = 20 - ((t.n - 1) * gap) / 2, top = 38 - gap / 2 - (t.n - 1) * gap;
    return {
      body: range(t.n).map(row => range(t.kind === 'stairs' ? row + 1 : t.n).map(col => dot(left + (t.kind === 'stairs' ? (t.n - 1 - row) / 2 + col : col) * gap, top + row * gap, gap * 0.4)).join('')).join(''),
      label: t.kind === 'stairs' ? `Dots in rows of ${range(t.n).map(i => i + 1).join(', ')}` : `${t.n} rows of ${t.n} dots`,
    };
  }
  const rows = SPREAD[t.count - 1]!, size = [16, 9, 8.6, 8.6, 6, 6][t.count - 1]!;
  const spots = rows.flatMap((n, y) => range(n).map(x => [20 + (x - (n - 1) / 2) * size * 2.1, 20 + (y - (rows.length - 1) / 2) * size * 2.2]));
  return {
    body: spots.map(([x, y]) => `<g transform="translate(${x!.toFixed(2)} ${y!.toFixed(2)}) rotate(${t.turn}) scale(${size})" fill="${INK[t.color]}" stroke="#14251f" stroke-width="${1.2 / size}" stroke-linejoin="round">${OUTLINE[t.shape]}</g>`).join(''),
    label: t.shape === 'arrow' ? `${t.color} arrow pointing ${HEADINGS[t.turn / 45]}` : `${t.count} ${t.color} ${t.shape}${t.count > 1 ? 's' : ''}`,
  };
}

/** One small picture on its own, for an answer button or a line of text. */
export function drawTile(code: string): string {
  const { body, label } = tile(code);
  return `<svg class="tile" viewBox="0 0 40 40" role="img" aria-label="${label}">${body}</svg>`;
}

function drawTiles(v: Extract<Visual, { type: 'tiles' }>): string {
  const across = v.across ?? v.tiles.length, step = 46, wide = v.link ? 34 : 0;
  const at = (i: number) => [(i % across) * (step + wide) + 4, Math.floor(i / across) * step + 4] as const;
  const w = across * step + (across - 1) * wide + 2, h = Math.ceil(v.tiles.length / across) * step + 2;
  const label = v.tiles.map(t => (t ? tile(t).label : 'missing')).join('; ');
  const links = {
    same: '<path d="M55 20h16M55 28h16" class="line"/>',
    mirror: '<path d="M63 1v46" class="line" stroke-dasharray="5 5"/>',
    turn: '<path d="M53 30a10 10 0 1 1 19 1" class="line"/><path d="M67 29l5 4 4-6" class="line"/>',
  };
  return svg(w, h, label, v.tiles.map((t, i) => {
    const [x, y] = at(i);
    const box = t && v.mark !== i ? '' : `<rect x="${x - 1.5}" y="${y - 1.5}" width="43" height="43" rx="7" class="line" fill="none" ${t ? 'style="stroke:var(--green)"' : 'stroke-dasharray="6 5"'}/>`;
    return `${box}<g transform="translate(${x} ${y})">${t ? tile(t).body : '<text x="20" y="28" text-anchor="middle" style="font-size:24px">?</text>'}</g>`;
  }).join('') + (v.link ? links[v.link] : '')).replace('class="visual"', `class="visual ${h > 100 ? 'tall' : 'strip'}"`);
}

function bar(n: number, d: number, y: number, h: number) {
  const w = 200 / d;
  return range(d).map(i => `<rect x="${2 + i * w}" y="${y}" width="${w}" height="${h}" class="line" fill="${i < n ? 'var(--yellow)' : 'transparent'}"/>`).join('');
}

/** 5 x 7 letters, one number per row, most significant bit on the left. */
const FONT: Record<string, number[]> = {
  A: [14, 17, 17, 31, 17, 17, 17], C: [14, 17, 16, 16, 16, 17, 14], D: [30, 17, 17, 17, 17, 17, 30], E: [31, 16, 16, 30, 16, 16, 31], F: [31, 16, 16, 30, 16, 16, 16],
  G: [14, 17, 16, 23, 17, 17, 14], I: [14, 4, 4, 4, 4, 4, 14], L: [16, 16, 16, 16, 16, 16, 31], M: [17, 27, 21, 21, 17, 17, 17], N: [17, 25, 21, 19, 17, 17, 17], O: [14, 17, 17, 17, 17, 17, 14],
  R: [30, 17, 17, 30, 20, 18, 17], S: [15, 16, 16, 14, 1, 1, 30], T: [31, 4, 4, 4, 4, 4, 4], U: [17, 17, 17, 17, 17, 17, 14], V: [17, 17, 17, 17, 17, 10, 4], W: [17, 17, 17, 21, 21, 27, 17], Y: [17, 17, 10, 4, 4, 4, 4],
  '1': [4, 12, 4, 4, 4, 4, 14], '2': [14, 17, 1, 6, 8, 16, 31], '3': [30, 1, 1, 14, 1, 1, 30], '!': [4, 4, 4, 4, 4, 0, 4], ' ': [0, 0, 0, 0, 0, 0, 0],
};

/** Lettering laid from little stones, like the castles. */
export function brickText(text: string, colors: string[]): string {
  const s = 10, h = 8;
  let out = '', x0 = 0, n = 0;
  for (const ch of text) {
    const rows = FONT[ch] ?? FONT[' ']!;
    const width = ch === ' ' ? 3 : 5;
    rows.forEach((bits, y) => {
      for (let x = 0; x < width;) {
        if (!(bits & (16 >> x))) { x++; continue; }
        // Bricks are one or two cells long, with the joints staggered from row to row.
        const long = (x + y) % 2 === 0 && x + 1 < width && bits & (8 >> x) ? 2 : 1;
        out += `<rect x="${x0 + x * s + 0.5}" y="${y * h + 0.5}" width="${long * s - 1}" height="${h - 1}" rx="1.8" fill="${colors[(n++ * 7 + y) % colors.length]}"/>`;
        x += long;
      }
    });
    x0 += (width + 1) * s;
  }
  return `<svg class="bricks" viewBox="0 0 ${x0 - s} ${7 * h}" role="img" aria-label="${text}">${out}</svg>`;
}
