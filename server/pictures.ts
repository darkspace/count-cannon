import { COLORS, SHAPES, dotsCode, gridCode, shapeCode, type Color, type Shape } from '../shared/tiles.ts';
import type { Visual } from '../shared/protocol.ts';
import type { Question } from './questions.ts';
import { int, pick, shuffle, type Rng } from './random.ts';

/** Picture pattern questions. The answers are pictures too, written as tile codes (see shared/tiles.ts). */

type Tiles = Extract<Visual, { type: 'tiles' }>;

/** Hides one picture and offers it with three wrong ones. The first of `wrong` are the likeliest slips. */
function missing(r: Rng, prompt: string, tiles: string[], gap: number, wrong: string[], hint: string, look: Partial<Tiles> = {}): Question {
  const answer = tiles[gap]!, others = [...new Set(wrong)].filter(w => w !== answer).slice(0, 3);
  const visual: Tiles = { type: 'tiles', tiles: tiles.map((t, i) => (i === gap ? null : t)), ...look };
  return { topic: 'logic', prompt, answer, choices: shuffle(r, [answer, ...others]), visual, hint, hintVisual: { ...visual, tiles, mark: gap } };
}
const shapes = (r: Rng, n: number) => shuffle(r, [...SHAPES]).slice(0, n);
const colors = (r: Rng) => shuffle(r, [...COLORS]);
/** Every mix of these shapes and colours, in no special order. */
const mixes = (r: Rng, of: Shape[], by: Color[], count = 1) => shuffle(r, of.flatMap(s => by.map(c => shapeCode(s, c, count))));

// --- Rows that repeat ---

/** A row made by repeating a short group. The group is seen whole at least twice. */
function repeating(r: Rng, units: string[], inside: boolean): Question {
  const letters = pick(r, units), n = letters.length, s = shapes(r, 4), c = colors(r);
  const unit = [...letters].map(l => { const i = 'ABC'.indexOf(l); return shapeCode(s[i]!, c[i]!); });
  const length = Math.min(9, 2 * n + int(r, 1, 2)), tiles = Array.from({ length }, (_, i) => unit[i % n]!);
  const gap = inside ? int(r, n, length - 2) : length - 1;
  return missing(r, inside ? 'Which one is missing?' : 'What comes next?', tiles, gap, [...shuffle(r, [...unit]), shapeCode(s[3]!, c[0]!), ...mixes(r, s, c)],
    `The same ${n} pictures repeat. Say them aloud as you go along the row.`);
}
/** Shape and colour each keep their own rhythm, one in twos and the other in threes. */
const twoRhythms = (r: Rng): Question => {
  const byShape = r() < 0.5, s = shapes(r, byShape ? 3 : 2), c = colors(r).slice(0, byShape ? 2 : 3);
  const length = int(r, 7, 8), tiles = Array.from({ length }, (_, i) => shapeCode(s[i % s.length]!, c[i % c.length]!));
  return missing(r, 'What comes next?', tiles, length - 1, mixes(r, s, c), 'Look at the shapes on their own first. Then look at the colours on their own.');
};
/** One more each time. */
const oneMore = (r: Rng): Question => {
  const s = pick(r, SHAPES), c = pick(r, COLORS), from = int(r, 1, 3), of = (n: number) => shapeCode(s, c, n);
  return missing(r, 'What comes next?', [0, 1, 2, 3].map(i => of(from + i)), 3, shuffle(r, [1, 2, 3, 4, 5, 6].map(of)), 'Count each picture. There is one more every time.');
};
/** An arrow that turns by the same amount each time, and may swap colours as it goes. */
function turning(r: Rng, steps: number[], swap: boolean): Question {
  const step = pick(r, steps), start = int(r, 0, 7) * 45, [c1, c2] = colors(r) as [Color, Color];
  const at = (i: number) => shapeCode('arrow', swap && i % 2 ? c2 : c1, 1, start + i * step), length = 6, last = start + 5 * step;
  const wrong = [shapeCode('arrow', swap ? c1 : c2, 1, last), ...[180, 45, -45, 90, -90].map(d => shapeCode('arrow', swap ? c2 : c1, 1, last + d))];
  const way = step > 0 ? 'right' : 'left', size = Math.abs(step);
  const hint = size === 45 ? `The arrow turns a little to the ${way} each time.` : size === 90 ? `The arrow makes a quarter turn to the ${way} each time.` : `The arrow makes a big turn to the ${way} each time, more than a quarter turn.`;
  return missing(r, 'What comes next?', Array.from({ length }, (_, i) => at(i)), length - 1, swap ? wrong : shuffle(r, wrong.slice(1)),
    hint + (swap ? ' Watch the colour too.' : ''));
}

// --- Patterns of squares ---

const moved = (cells: string, places: number[]) => places.map(i => cells[i]!).join('');
/** Where each cell comes from after the move. */
const MIRROR = [2, 1, 0, 5, 4, 3, 8, 7, 6], RIGHT = [6, 3, 0, 7, 4, 1, 8, 5, 2], LEFT = [2, 5, 8, 1, 4, 7, 0, 3, 6], HALF = [8, 7, 6, 5, 4, 3, 2, 1, 0], FLIP = [6, 7, 8, 3, 4, 5, 0, 1, 2];
/** Patterns of four or five cells that look different however they are turned or flipped, so only one answer can be right. */
const LOPSIDED = Array.from({ length: 512 }, (_, n) => n.toString(2).padStart(9, '0')).filter(cells => {
  const filled = [...cells].filter(c => c === '1').length, looks = [MIRROR, RIGHT, LEFT, HALF, FLIP, [0, 3, 6, 1, 4, 7, 2, 5, 8], [8, 5, 2, 7, 4, 1, 6, 3, 0]].map(m => moved(cells, m));
  return (filled === 4 || filled === 5) && new Set([cells, ...looks]).size === 8;
});
/** The same pattern with one filled cell moved. */
const nearly = (r: Rng, cells: string) => {
  const out: string[] = [];
  for (let i = 0; i < 9; i++) for (let j = 0; j < 9; j++) if (cells[i] === '1' && cells[j] === '0') out.push([...cells].map((c, k) => (k === i ? '0' : k === j ? '1' : c)).join(''));
  return shuffle(r, out);
};
const square = (r: Rng, prompt: string, places: number[] | null, slips: number[][], link: Tiles['link'], hint: string): Question => {
  const cells = pick(r, LOPSIDED), answer = places ? moved(cells, places) : cells;
  const wrong = [...slips.map(s => moved(cells, s)), ...nearly(r, answer)];
  return missing(r, prompt, [gridCode(cells), gridCode(answer)], 1, wrong.map(gridCode), hint, { link });
};
const SAME = [0, 1, 2, 3, 4, 5, 6, 7, 8];
const matching = (r: Rng) => square(r, 'Find the one that matches.', null, [], 'same', 'Check one row at a time, from the top.');
const mirrored = (r: Rng) => square(r, 'Which is the mirror picture?', MIRROR, [SAME, pick(r, [HALF, FLIP])], 'mirror', 'Left and right swap over. The top stays at the top.');
const turned = (r: Rng) => square(r, 'Which shows a quarter turn to the right?', RIGHT, [LEFT, pick(r, [HALF, MIRROR])], 'turn', 'The top row becomes the right-hand side.');

// --- Challenge ---

/** A 3 x 3 table with a rule for the rows and another for the columns. */
const table = (r: Rng): Question => {
  const s = shapes(r, 3), c = colors(r), rule = int(r, 0, 2), gap = int(r, 0, 8);
  const cell = (row: number, col: number) =>
    rule === 0 ? shapeCode(s[row]!, c[col]!) : rule === 1 ? shapeCode(s[row]!, c[row]!, col + 1) : shapeCode(s[(row + col) % 3]!, c[row]!);
  const tiles = [0, 1, 2].flatMap(row => [0, 1, 2].map(col => cell(row, col))), row = Math.floor(gap / 3), col = gap % 3;
  // Pictures from the same row or column break only one of the two rules, so they are the tempting ones.
  const near = tiles.filter((_, i) => i !== gap && (Math.floor(i / 3) === row || i % 3 === col));
  return missing(r, 'Which one is missing?', tiles, gap, shuffle(r, near),
    ['Each row has one shape. Each column has one colour.', 'Each row has one shape. The number goes up by one along the row.', 'Each row has one colour, and every shape once.'][rule]!, { across: 3 });
};
const growing = (r: Rng): Question => {
  const kind = pick(r, ['stairs', 'block'] as const), from = int(r, 1, 3), n = from + 3;
  const total = kind === 'stairs' ? (n * (n + 1)) / 2 : n * n, before = (n * (n - 1)) / 2;
  return {
    topic: 'logic', prompt: 'How many dots will the next picture have?', answer: String(total), visual: { type: 'tiles', tiles: [...[0, 1, 2].map(i => dotsCode(kind, from + i)), null] },
    hint: kind === 'stairs' ? `Each picture gets a new bottom row. The next row has ${n} dots, so add ${n} to ${before}.` : `Each picture is a square. The next one has ${n} rows of ${n}.`,
  };
};

export const PICTURES = {
  1: (r: Rng) => pick(r, [(q: Rng) => repeating(q, ['AB', 'AAB', 'ABB', 'ABC'], false), oneMore, matching])(r),
  2: (r: Rng) => pick(r, [(q: Rng) => repeating(q, ['ABC', 'AABB', 'ABAC', 'ABBC'], true), twoRhythms, (q: Rng) => turning(q, [45, 90, -90], false), mirrored])(r),
  3: (r: Rng) => pick(r, [table, table, growing, (q: Rng) => turning(q, [-45, 135, -135], true), turned])(r),
};
