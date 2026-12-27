import type { Level, QuestionView, Topic, Visual } from '../shared/protocol.ts';
import { LOGIC } from './logic.ts';
import { PICTURES } from './pictures.ts';
import { int, pick, shuffle, type Rng } from './random.ts';

export interface Question {
  topic: Topic;
  prompt: string;
  answer: string;
  choices?: string[];
  unit?: string;
  visual?: Visual;
  /** Shown when the player asks, or after a first wrong try. It helps with the working and never states the answer. */
  hint: string;
  /** Shown once the question is over, and with the hint unless it holds the answer (see `toHint`). */
  hintVisual?: Visual;
}

type Maker = (r: Rng) => Question;

const range = (lo: number, hi: number) => Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);

const clock = (minutes: number) => {
  const h = Math.floor(minutes / 60) % 12 || 12;
  return `${h}:${String(minutes % 60).padStart(2, '0')}`;
};

// --- Times and divide ---

const times = (r: Rng, as: number[], maxB: number): Question => {
  const a = pick(r, as), b = int(r, 2, maxB);
  const [x, y] = r() < 0.5 ? [a, b] : [b, a];
  return {
    topic: 'times', prompt: `${x} × ${y} = ?`, answer: String(x * y),
    hint: y > 2 ? `Try ${x} × ${y - 1} = ${x * (y - 1)}, then add one more ${x}.` : `That is ${x} + ${x}.`,
    hintVisual: { type: 'array', rows: x, cols: y },
  };
};
const divide = (r: Rng, bs: number[], maxQ: number): Question => {
  const b = pick(r, bs), q = int(r, 2, maxQ);
  return {
    topic: 'times', prompt: `${b * q} ÷ ${b} = ?`, answer: String(q),
    hint: `Think: ${b} times what makes ${b * q}?`,
    hintVisual: { type: 'groups', groups: b, size: q },
  };
};
const missingFactor: Maker = r => {
  const a = int(r, 3, 9), b = int(r, 2, 10);
  return {
    topic: 'times', prompt: r() < 0.5 ? `${a} × ? = ${a * b}` : `? × ${a} = ${a * b}`, answer: String(b),
    hint: `Count up in ${a}s until you reach ${a * b}. How many jumps?`,
  };
};
const timesStory: Maker = r => {
  const a = int(r, 3, 9), b = int(r, 3, 9);
  const [prompt, hint] = pick(r, [
    [`There are ${a} carts. Each cart holds ${b} cannonballs. How many cannonballs in all?`, `${a} groups of ${b} means ${a} × ${b}.`],
    [`A castle has ${a} towers with ${b} flags on each. How many flags?`, `${a} groups of ${b} means ${a} × ${b}.`],
    [`${a} knights each carry ${b} apples. How many apples altogether?`, `${a} groups of ${b} means ${a} × ${b}.`],
  ] as const);
  return { topic: 'times', prompt, answer: String(a * b), hint, hintVisual: { type: 'groups', groups: a, size: b } };
};
const shareStory: Maker = r => {
  const a = int(r, 2, 9), b = int(r, 3, 9);
  const prompt = pick(r, [
    `${a * b} gold coins are shared equally between ${a} knights. How many coins does each knight get?`,
    `${a * b} stones are stacked in ${a} equal piles. How many stones in each pile?`,
  ]);
  return { topic: 'times', prompt, answer: String(b), hint: `Sharing equally means ${a * b} ÷ ${a}.`, hintVisual: { type: 'groups', groups: a, size: b } };
};
const timesTens: Maker = r => {
  const a = int(r, 2, 9), b = int(r, 2, 9);
  return { topic: 'times', prompt: `${a} × ${b * 10} = ?`, answer: String(a * b * 10), hint: `Work out ${a} × ${b}, then make it ten times bigger.` };
};
const twoStep: Maker = r => {
  const a = int(r, 3, 8), b = int(r, 3, 9), c = int(r, 2, Math.min(15, a * b - 1));
  return {
    topic: 'times', prompt: `You have ${a} boxes of ${b} cannonballs. You fire ${c}. How many are left?`, answer: String(a * b - c),
    hint: `First find ${a} × ${b}. Then take away ${c}.`,
  };
};

// --- Add and subtract ---

const add = (r: Rng, lo: number, hi: number): Question => {
  const a = int(r, lo, hi), b = int(r, lo, hi);
  const big = hi > 100 ? 100 : 10;
  return {
    topic: 'addsub', prompt: `${a} + ${b} = ?`, answer: String(a + b),
    hint: b % big ? `Split it up: ${a} + ${b - (b % big)} = ${a + b - (b % big)}, then add ${b % big}.` : `Only the ${big === 100 ? 'hundreds' : 'tens'} change. Add ${b / big} more of them.`,
  };
};
const subtract = (r: Rng, lo: number, hi: number): Question => {
  const x = int(r, lo, hi), y = int(r, lo, hi);
  const a = Math.max(x, y) + 1, b = Math.min(x, y);
  const big = hi > 100 ? 100 : 10;
  return {
    topic: 'addsub', prompt: `${a} − ${b} = ?`, answer: String(a - b),
    hint: b % big ? `Split it up: ${a} − ${b - (b % big)} = ${a - b + (b % big)}, then take away ${b % big}.` : `Only the ${big === 100 ? 'hundreds' : 'tens'} change. Take away ${b / big} of them.`,
  };
};
/** Two-digit sums for Starter: under 100, and no column ever carries or borrows. */
const easySum = (r: Rng, op: '+' | '−'): Question => {
  const t1 = int(r, 1, 8), t2 = int(r, 1, 9 - t1), o1 = int(r, 0, 9), o2 = int(r, 0, 9 - o1);
  const a = t1 * 10 + o1, b = t2 * 10 + o2;
  if (op === '+') return {
    topic: 'addsub', prompt: `${a} + ${b} = ?`, answer: String(a + b),
    hint: `Add the tens: ${t1 * 10} + ${t2 * 10}. Add the ones: ${o1} + ${o2}. Then put them together.`,
  };
  return {
    topic: 'addsub', prompt: `${a + b} − ${b} = ?`, answer: String(a),
    hint: `Take away the tens: ${(t1 + t2) * 10} − ${t2 * 10}. Take away the ones: ${o1 + o2} − ${o2}. Then put them together.`,
  };
};
/** One-digit sums that stay under 10. */
const tinySum = (r: Rng, op: '+' | '−'): Question => {
  const a = int(r, 1, 8), b = int(r, 1, 9 - a);
  if (op === '+') return { topic: 'addsub', prompt: `${a} + ${b} = ?`, answer: String(a + b), hint: `Start at ${Math.max(a, b)} and count on ${Math.min(a, b)} more.` };
  return { topic: 'addsub', prompt: `${a + b} − ${b} = ?`, answer: String(a), hint: `Start at ${a + b} and count back ${b}.` };
};
/** Whole tens, such as 30 + 40. */
const tensSum = (r: Rng, op: '+' | '−'): Question => {
  const a = int(r, 1, 8), b = int(r, 1, 9 - a);
  if (op === '+') return { topic: 'addsub', prompt: `${a * 10} + ${b * 10} = ?`, answer: String((a + b) * 10), hint: `Think in tens: what do ${a} tens and ${b} tens make?` };
  return { topic: 'addsub', prompt: `${(a + b) * 10} − ${b * 10} = ?`, answer: String(a * 10), hint: `Think in tens: what is ${a + b} tens take away ${b} tens?` };
};
/** A two-digit number and a one-digit one, such as 23 + 5. */
const addOnes: Maker = r => {
  const t = int(r, 1, 5), o = int(r, 1, 8), b = int(r, 1, 9 - o), a = t * 10 + o;
  return { topic: 'addsub', prompt: `${a} + ${b} = ?`, answer: String(a + b), hint: `The tens stay the same. Just add the ones: ${o} + ${b}.` };
};
const round = (r: Rng, to: 10 | 100, most = 98): Question => {
  let n = to === 10 ? int(r, 11, most) : int(r, 110, 940);
  if (n % to === 0) n += 3;
  const low = Math.floor(n / to) * to;
  return {
    topic: 'addsub', prompt: `Round ${n} to the nearest ${to === 10 ? 'ten' : 'hundred'}.`, answer: String(Math.floor(n / to + 0.5) * to),
    hint: `Is ${n} closer to ${low} or ${low + to}? Halfway rounds up.`, hintVisual: { type: 'line', from: low, to: low + to, at: n },
  };
};
const missingAddend = (r: Rng, hi: number): Question => {
  const a = int(r, 12, hi), b = int(r, 12, hi);
  return { topic: 'addsub', prompt: `${a} + ? = ${a + b}`, answer: String(b), hint: `Work out ${a + b} − ${a}.` };
};
const addStory: Maker = r => {
  const a = int(r, 120, 480), b = int(r, 110, 390);
  if (r() < 0.5) return { topic: 'addsub', prompt: `One wall uses ${a} stones and another uses ${b}. How many stones altogether?`, answer: String(a + b), hint: `Altogether means add: ${a} + ${b}.` };
  return { topic: 'addsub', prompt: `The castle had ${a + b} stones. ${b} were knocked down. How many still stand?`, answer: String(a), hint: `Knocked down means take away: ${a + b} − ${b}.` };
};
/** The greatest or smallest odd or even number that uses each digit once, such as 4321 from 1, 2, 3 and 4. */
const makeNumber = (r: Rng, size: 2 | 3 | 4): Question => {
  const odd = int(r, 0, 1), greatest = r() < 0.5, fits = (d: number) => d % 2 === odd;
  // A 0 only comes up in 'greatest' questions: as it cannot go first, the hint's rule can fail for the smallest number.
  // From three digits up there is a mix of odd and even ones, so the last digit always needs some thought.
  let digits: number[];
  do digits = shuffle(r, range(size === 4 && greatest ? 0 : 1, 9)).slice(0, size); while (!digits.some(fits) || (size > 2 && digits.every(fits)));
  const up = digits.toSorted((a, b) => a - b), last = greatest ? up.find(fits)! : up.findLast(fits)!;
  const rest = up.filter(d => d !== last);
  if (greatest) rest.reverse();
  const kind = odd ? 'odd' : 'even', [far, near] = greatest ? ['smallest', 'biggest'] : ['biggest', 'smallest'];
  const end = digits.filter(fits).length > 1 ? `your ${far} ${kind} digit` : `the ${kind} digit`;
  return {
    topic: 'addsub', prompt: `What is the ${greatest ? 'greatest' : 'smallest'} ${size}-digit ${kind} number you can make using ${digits.slice(0, -1).join(', ')} and ${digits.at(-1)} once each?`,
    answer: [...rest, last].join(''),
    hint: `${odd ? 'Odd' : 'Even'} numbers end in an ${kind} digit, so put ${end} last. ${size === 2 ? 'The other one goes first.' : `Then line up the rest, ${near} first.`}`,
  };
};

// --- Fractions ---

const frac = (n: number, d: number) => `${n}/${d}`;
const nameFraction = (r: Rng, parts = [2, 3, 4, 6, 8]): Question => {
  const d = pick(r, parts), n = int(r, 1, d - 1);
  const wrong = new Set([frac(d - n, d), frac(n, d + 1), frac(n + 1, d), frac(n, d - n), frac(1, d + 2)]);
  wrong.delete(frac(n, d));
  // Drop any option worth the same amount as the right answer.
  const options = [...wrong].filter(w => { const [a, b] = w.split('/').map(Number) as [number, number]; return a * d !== n * b; }).slice(0, 3);
  return {
    topic: 'times', prompt: 'What fraction is shaded?', answer: frac(n, d), choices: shuffle(r, [frac(n, d), ...options]),
    visual: { type: 'fraction', parts: d, shaded: n }, hint: 'Shaded parts go on top. All the parts go on the bottom.',
  };
};
const compareFractions = (r: Rng, sameParts = false): Question => {
  let a: [number, number], b: [number, number], hint: string;
  if (sameParts || r() < 0.5) {
    const d = pick(r, [3, 4, 6, 8]), x = int(r, 1, d - 1);
    let y = int(r, 1, d - 1);
    if (y === x) y = x === d - 1 ? x - 1 : x + 1;
    a = [x, d]; b = [y, d]; hint = 'The pieces are the same size, so more pieces is bigger.';
  } else {
    const [d1, d2] = shuffle(r, [2, 3, 4, 6, 8]) as [number, number];
    const n = int(r, 1, Math.min(d1, d2) - 1);
    a = [n, d1]; b = [n, d2]; hint = 'Cutting into more parts makes each part smaller.';
  }
  return {
    topic: 'times', prompt: 'Which fraction is bigger?', answer: a[0] / a[1] > b[0] / b[1] ? frac(...a) : frac(...b), choices: [frac(...a), frac(...b)],
    hint, hintVisual: { type: 'compare', a, b },
  };
};
const equivalent: Maker = r => {
  const [n, d] = pick(r, [[1, 2], [1, 3], [2, 3], [1, 4], [3, 4]] as const), k = pick(r, d === 2 ? [2, 3, 4] : [2]);
  return {
    topic: 'times', prompt: `${n}/${d} = ?/${d * k}`, answer: String(n * k), hint: `The bottom was multiplied by ${k}. Do the same to the top.`,
    hintVisual: { type: 'compare', a: [n, d], b: [n * k, d * k] },
  };
};
const fractionOf = (r: Rng, parts = [2, 3, 4, 5], most = 9): Question => {
  const d = pick(r, parts), q = int(r, 2, most);
  return {
    topic: 'times', prompt: `What is 1/${d} of ${d * q}?`, answer: String(q), hint: `Share ${d * q} into ${d} equal groups.`,
    hintVisual: { type: 'groups', groups: d, size: q },
  };
};

// --- Shapes, time and patterns ---

const readClock = (r: Rng, step = 5): Question => {
  const t = int(r, 1, 12) * 60 + int(r, 0, 60 / step - 1) * step;
  const h = Math.floor(t / 60) % 12, m = t % 60;
  const options = new Set<string>();
  // The usual slips: hands swapped, wrong hour, five minutes out.
  for (const w of [Math.floor(m / 5) * 60 + h * 5, t + 60, t + 5, t + 30]) if (clock(w) !== clock(t)) options.add(clock(w));
  return {
    topic: 'measure', prompt: 'What time is it?', answer: clock(t), choices: shuffle(r, [clock(t), ...[...options].slice(0, 3)]),
    visual: { type: 'clock', h, m }, hint: 'The short hand shows the hour. Count round in 5s for the long hand.',
  };
};
const perimeter = (r: Rng, easy = false): Question => {
  const w = int(r, 3, easy ? 6 : 12), h = int(r, 2, easy ? 9 - w : 9);
  return {
    topic: 'measure', prompt: 'What is the perimeter?', answer: String(2 * (w + h)), unit: 'm', visual: { type: 'rect', w, h, unit: 'm', grid: false },
    hint: `Walk all the way round: ${w} + ${h} + ${w} + ${h}.`,
  };
};
const area: Maker = r => {
  const w = int(r, 3, 10), h = int(r, 2, 8);
  return {
    topic: 'measure', prompt: 'What is the area?', answer: String(w * h), unit: 'square m', visual: { type: 'rect', w, h, unit: 'm', grid: true },
    hint: `Count ${h} rows with ${w} squares in each.`,
  };
};
const missingSide: Maker = r => {
  const w = int(r, 3, 10), h = int(r, 2, 9);
  return {
    topic: 'measure', prompt: `A rectangle has an area of ${w * h} square metres. One side is ${w} m. How long is the other side?`, answer: String(h), unit: 'm',
    hint: `${w} times what makes ${w * h}?`,
  };
};
const pattern = (r: Rng, steps: number[], easy = false): Question => {
  const s = pick(r, steps);
  // The easy ones count in tables (5, 10, 15 …) and stay under 100.
  const start = easy ? int(r, 1, Math.min(9, Math.floor(99 / s) - 4)) * s : int(r, 0, 9) * (r() < 0.5 ? s : 1) + s;
  const seq = [0, 1, 2, 3, 4].map(i => start + i * s);
  const gap = int(r, 2, 4);
  return {
    topic: 'measure', prompt: `${seq.map((v, i) => (i === gap ? '?' : v)).join(',  ')}`, answer: String(seq[gap]),
    hint: `Each number goes up by ${s}.`,
  };
};
const elapsed: Maker = r => {
  const start = int(r, 1, 11) * 60 + int(r, 0, 10) * 5, len = int(r, 2, 11) * 5;
  const toHour = 60 - (start % 60);
  return {
    topic: 'measure', prompt: `The battle starts at ${clock(start)} and ends at ${clock(start + len)}. How many minutes long is it?`, answer: String(len), unit: 'minutes',
    hint: toHour < len ? `It is ${toHour} minutes to ${clock(start + toHour)}. Then keep counting.` : `Count on in 5s from ${clock(start)}.`,
  };
};

/** Fractions come under times, as sharing into equal parts is dividing. Level 1 (Starter) keeps every number under 100, with no carrying or borrowing. */
const BANK: Record<Topic, Record<Level, Maker[]>> = {
  times: {
    1: [r => times(r, [2, 5, 10], 9), r => times(r, [3, 4], 6), r => divide(r, [2, 5, 10], 9), r => nameFraction(r)],
    2: [r => times(r, range(3, 9), 10), r => times(r, range(3, 9), 10), r => divide(r, range(3, 9), 10), missingFactor, timesStory, shareStory, r => nameFraction(r), r => compareFractions(r), r => fractionOf(r)],
    3: [r => times(r, range(6, 12), 12), r => divide(r, range(6, 12), 12), missingFactor, timesTens, twoStep, shareStory, r => compareFractions(r), equivalent, r => fractionOf(r)],
  },
  addsub: {
    1: [r => easySum(r, '+'), r => easySum(r, '−'), r => round(r, 10, 89), r => makeNumber(r, 2)],
    2: [r => add(r, 105, 490), r => subtract(r, 105, 600), r => round(r, 10), r => round(r, 100), r => missingAddend(r, 60), r => makeNumber(r, 3)],
    3: [r => add(r, 155, 499), r => subtract(r, 155, 990), r => round(r, 100), r => missingAddend(r, 300), addStory, r => makeNumber(r, 4)],
  },
  measure: {
    1: [r => readClock(r), r => perimeter(r, true), r => pattern(r, [2, 5, 10], true)],
    2: [r => readClock(r), r => perimeter(r), area, r => pattern(r, [3, 4, 6, 25])],
    3: [area, missingSide, elapsed, r => pattern(r, [6, 7, 8, 9, 50])],
  },
  logic: {
    1: [PICTURES[1], PICTURES[1], LOGIC.oddOneOut, LOGIC.whoIsIt, LOGIC.whoIsIt],
    2: [PICTURES[2], PICTURES[2], LOGIC.mysteryNumber, LOGIC.balance],
    3: [PICTURES[3], PICTURES[3], LOGIC.pictureSums, LOGIC.numberMachine],
  },
};

/** Easier questions still, mixed in with the Starter ones so that quick wins come along often. */
const WARM_UPS: Record<Topic, Maker[]> = {
  times: [r => times(r, [2], 5), r => times(r, [5, 10], 5), r => divide(r, [2], 5), r => nameFraction(r, [2, 3, 4]), r => compareFractions(r, true), r => fractionOf(r, [2], 5)],
  addsub: [r => tinySum(r, '+'), r => tinySum(r, '−'), r => tensSum(r, '+'), r => tensSum(r, '−'), addOnes],
  measure: [r => readClock(r, 30), r => pattern(r, [1, 2, 10], true)],
  logic: [PICTURES[1], LOGIC.oddOneOut],
};
/** The share of Starter questions that are warm-ups. */
const WARM_UP_SHARE = 0.4;

export function makeQuestion(topic: Topic, level: Level, r: Rng = Math.random): Question {
  if (level === 1 && r() < WARM_UP_SHARE) return pick(r, WARM_UPS[topic])(r);
  return pick(r, BANK[topic][level])(r);
}

export function isCorrect(q: Question, value: string): boolean {
  const given = value.trim();
  if (q.choices) return given === q.answer;
  return /^\d{1,6}$/.test(given) && Number(given) === Number(q.answer);
}

/** Chooses questions for one player: rotates topics, adapts difficulty and brings back missed questions. */
export class QuestionPicker {
  level: Level;
  private run = 0;
  private misses = 0;
  private recent: string[] = [];
  private retry: { q: Question; after: number }[] = [];
  private asked = 0;
  private bag: Topic[] = [];
  private start: Level;
  private topics: Topic[];
  private rng: Rng;

  constructor(start: Level, topics: Topic[], rng: Rng = Math.random) {
    this.start = start; this.topics = topics; this.rng = rng;
    this.level = start;
  }

  next(): Question {
    this.asked++;
    const due = this.retry.findIndex(x => x.after <= this.asked);
    if (due >= 0) return this.retry.splice(due, 1)[0]!.q;
    if (this.bag.length === 0) this.bag = shuffle(this.rng, [...this.topics]);
    const topic = this.bag.pop()!;
    let q = makeQuestion(topic, this.level, this.rng);
    // Picture questions share their prompts, so compare the picture too.
    const key = (x: Question) => `${x.prompt}|${x.answer}|${JSON.stringify(x.visual ?? [...(x.choices ?? [])].sort())}`;
    for (let i = 0; i < 10 && this.recent.includes(key(q)); i++) q = makeQuestion(topic, this.level, this.rng);
    this.recent = [...this.recent.slice(-14), key(q)];
    return q;
  }

  /**
   * Two misses in a row steps down, four in a row right first time steps back up. The level the player
   * picked is the highest it goes.
   */
  record(q: Question, firstTry: boolean, solved: boolean) {
    if (firstTry) {
      this.misses = 0;
      if (++this.run >= 4) { this.run = 0; this.level = Math.min(this.start, this.level + 1) as Level; }
      return;
    }
    this.run = 0;
    if (++this.misses >= 2) { this.misses = 0; this.level = Math.max(1, this.level - 1) as Level; }
    if (!solved) this.retry.push({ q, after: this.asked + 3 });
  }
}

/** What a player may see before answering. Finished patterns and matching fractions would show the answer, so those wait. */
export function toHint(q: Question): { hint: string; visual?: Visual } {
  const v = q.hintVisual, tells = v?.type === 'tiles' || (v?.type === 'compare' && !q.choices);
  return { hint: q.hint, ...(v && !tells && { visual: v }) };
}

export function toView(q: Question, id: number): QuestionView {
  const { topic, prompt, choices, unit, visual } = q;
  return { id, topic, prompt, ...(choices && { choices }), ...(unit && { unit }), ...(visual && { visual }) };
}
