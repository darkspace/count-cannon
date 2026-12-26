/**
 * Small pictures for pattern questions. Each has a short code, such as `#star.yellow.2.0`, so it can
 * be used as an answer or put in a line of text like any other string.
 */
export const SHAPES = ['circle', 'square', 'triangle', 'star', 'heart'] as const;
export const COLORS = ['yellow', 'blue', 'red'] as const;
export type Shape = (typeof SHAPES)[number] | 'arrow';
export type Color = (typeof COLORS)[number];

export type Tile =
  /** One to six of a shape, turned clockwise by `turn` degrees. */
  | { kind: 'shape'; shape: Shape; color: Color; count: number; turn: number }
  /** A 3 x 3 square of cells, row by row; 1 is filled in. */
  | { kind: 'grid'; cells: string }
  /** Dots stacked in a triangle with `n` rows, or a square `n` across. */
  | { kind: 'stairs' | 'block'; n: number };

export const shapeCode = (shape: Shape, color: Color, count = 1, turn = 0) => `#${shape}.${color}.${count}.${((turn % 360) + 360) % 360}`;
export const gridCode = (cells: string) => `#grid.${cells}`;
export const dotsCode = (kind: 'stairs' | 'block', n: number) => `#${kind}.${n}`;

/** Finds the codes in a piece of text. */
export const TILE_CODE = /#[a-z]+(?:\.[a-z0-9]+)+/g;

export function parseTile(code: string): Tile {
  const [kind, a, b, c] = code.slice(1).split('.') as [string, string, string?, string?];
  if (kind === 'grid') return { kind, cells: a };
  if (kind === 'stairs' || kind === 'block') return { kind, n: Number(a) };
  return { kind: 'shape', shape: kind as Shape, color: a as Color, count: Number(b), turn: Number(c) };
}
