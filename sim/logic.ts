import { COLORS, SHAPES, shapeCode, type Color, type Shape } from '../shared/tiles.ts';
import type { Question } from './questions.ts';
import { int, pick, shuffle, type Rng } from './random.ts';

/** Logic puzzles. Each maker checks that its clues lead to one answer only. */

const shapes = (r: Rng, n: number) => shuffle(r, [...SHAPES]).slice(0, n);
const plural = (n: number, s: Shape) => (n === 1 ? s : `${s}s`);

// --- Starter ---

/**
 * Three pictures share a shape, a colour or a number and one does not. Everything else about them is
 * either all the same or all different, so nothing else can make a picture the odd one out.
 */
const oddOneOut = (r: Rng): Question => {
  const rule = pick(r, ['shape', 'colour', 'number'] as const);
  const s = shapes(r, 4), [c1, c2] = shuffle(r, [...COLORS]) as [Color, Color], counts = shuffle(r, [1, 2, 3, 4]), n = pick(r, [1, 2, 3]);
  const picture = (i: number) =>
    rule === 'shape' ? shapeCode(s[i ? 0 : 1]!, c1, counts[i]!) : rule === 'colour' ? shapeCode(s[0]!, i ? c1 : c2, counts[i]!) : shapeCode(s[i]!, c1, i ? n : n + 1);
  return {
    topic: 'logic', prompt: 'Which is the odd one out?', answer: picture(0), choices: shuffle(r, [0, 1, 2, 3].map(picture)),
    hint: { shape: 'Look at the shapes. Three are the same.', colour: 'Look at the colours. Three are the same.', number: 'Count each one. Three have the same number.' }[rule],
  };
};

interface Look { shape: Shape; color: Color; count: number }
/** Four pictures and two clues. It takes both clues to find the one that fits. */
const whoIsIt = (r: Rng): Question => {
  for (;;) {
    const s = shapes(r, 3), looks = new Map<string, Look>();
    while (looks.size < 4) { const x = { shape: pick(r, s), color: pick(r, COLORS), count: int(r, 1, 2) }; looks.set(shapeCode(x.shape, x.color, x.count), x); }
    const all = [...looks.values()], me = all[0]!;
    const clues: [string, (x: Look) => boolean][] = [
      [`My colour is ${me.color}.`, x => x.color === me.color],
      [`My shape is a ${me.shape}.`, x => x.shape === me.shape],
      [me.count === 1 ? 'There is only one of me.' : 'There are two of me.', x => x.count === me.count],
      ...COLORS.filter(c => c !== me.color).map((c): [string, (x: Look) => boolean] => [`My colour is not ${c}.`, x => x.color !== c]),
      ...s.filter(t => t !== me.shape).map((t): [string, (x: Look) => boolean] => [`My shape is not a ${t}.`, x => x.shape !== t]),
    ];
    const [a, b] = shuffle(r, clues) as [typeof clues[0], typeof clues[0]];
    if (all.filter(x => a[1](x) && b[1](x)).length !== 1 || all.filter(a[1]).length === 1 || all.filter(b[1]).length === 1) continue;
    return {
      topic: 'logic', prompt: `${a[0]} ${b[0]} Which one am I?`, answer: shapeCode(me.shape, me.color, me.count), choices: shuffle(r, [...looks.keys()]),
      hint: 'Use the first clue to rule some out. Then use the second clue on the ones left.',
    };
  }
};

// --- Standard ---

const mysteryNumber = (r: Rng): Question => {
  for (;;) {
    const n = int(r, 5, 60), low = n - int(r, 1, 6), high = n + int(r, 1, 6), digits = (x: number) => Math.floor(x / 10) + (x % 10);
    if (low < 1) continue;
    const between = Array.from({ length: high - low - 1 }, (_, i) => low + 1 + i);
    const facts: [string, (x: number) => boolean][] = [
      [n % 2 ? 'I am odd.' : 'I am even.', x => x % 2 === n % 2],
      ...[3, 5, 10].filter(k => n % k === 0).map((k): [string, (x: number) => boolean] => [`You say me when you count in ${k}s from 0.`, x => x % k === 0]),
      ...(n > 9 ? [[`My two digits add up to ${digits(n)}.`, (x: number) => x > 9 && digits(x) === digits(n)] as [string, (x: number) => boolean]] : []),
    ];
    const [fact, fits] = pick(r, facts);
    if (between.length < 2 || between.filter(fits).length !== 1) continue;
    return {
      topic: 'logic', prompt: `I am more than ${low} and less than ${high}. ${fact} What number am I?`, answer: String(n),
      hint: `The numbers in between are ${between.join(', ')}. Try each one with the other clue.`,
    };
  }
};

/** One side of a scale balances the other, so the same trade works for more, or fewer, of them. */
const balance = (r: Rng): Question => {
  const [a, b] = shapes(r, 2) as [Shape, Shape], [ca, cb] = shuffle(r, [...COLORS]) as [Color, Color];
  const have = int(r, 1, 2), each = int(r, 2, have === 1 ? 5 : 3), ask = pick(r, [1, 2, 3, 4, 5].filter(n => n !== have));
  return {
    topic: 'logic', prompt: `How many ${b}s balance ${ask} ${plural(ask, a)}?`, answer: String(ask * each),
    visual: { type: 'scales', scales: [[shapeCode(a, ca, have), shapeCode(b, cb, have * each)], [shapeCode(a, ca, ask), null]] },
    hint: have === 1 ? `Swap each ${a} for ${each} ${b}s.` : `First find what 1 ${a} balances: share ${have * each} ${b}s between ${have}.`,
  };
};

// --- Challenge ---

const pictureSums = (r: Rng): Question => {
  const [a, b, c] = shapes(r, 3).map((s, i) => shapeCode(s, COLORS[i]!)) as [string, string, string];
  const same = int(r, 2, 3), x = int(r, 2, 9);
  let y = int(r, 1, 12);
  if (y === x) y++;
  const z = int(r, 1, 9), sums = [`${Array(same).fill(a).join(' + ')} = ${same * x}`];
  sums.push(y < x && r() < 0.5 ? `${a} − ${b} = ${x - y}` : `${a} + ${b} = ${x + y}`);
  const longer = r() < 0.5;
  if (longer) sums.push(z < y && r() < 0.5 ? `${b} − ${c} = ${y - z}` : `${b} + ${c} = ${y + z}`);
  return {
    topic: 'logic', prompt: `What is ${longer ? c : b} ?`, answer: String(longer ? z : y), visual: { type: 'sums', sums },
    hint: `Start at the top: ${same} of the same make ${same * x}, so each one is ${x}. Use that in the next line.`,
  };
};

const numberMachine = (r: Rng): Question => {
  const kind = pick(r, ['add', 'take', 'times', 'two', 'two'] as const);
  const by = kind === 'add' || kind === 'take' ? 1 : int(r, kind === 'two' ? 2 : 3, 5), plus = kind === 'times' ? 0 : kind === 'two' ? pick(r, [-1, 1, 2, 3]) : int(r, 3, 12) * (kind === 'add' ? 1 : -1);
  const run = (n: number) => n * by + plus;
  // Two pairs settle a rule like this, so three leave no doubt.
  const ins = shuffle(r, Array.from({ length: by === 1 ? 15 : 9 }, (_, i) => i + (kind === 'take' ? 13 : 1))).slice(0, 4), first = ins[0]!;
  const hint = kind === 'add' ? `How much do you add to ${first} to make ${run(first)}? Check it on the others.`
    : kind === 'take' ? `How much do you take from ${first} to leave ${run(first)}? Check it on the others.`
    : kind === 'times' ? `What do you multiply ${first} by to make ${run(first)}? Check it on the others.`
    : `It does two things. First it multiplies by ${by}. What does it do next?`;
  return { topic: 'logic', prompt: `What does ${ins[3]} turn into?`, answer: String(run(ins[3]!)), visual: { type: 'machine', pairs: ins.slice(0, 3).map(n => [n, run(n)]), ask: ins[3]! }, hint };
};

export const LOGIC = { oddOneOut, whoIsIt, mysteryNumber, balance, pictureSums, numberMachine };
