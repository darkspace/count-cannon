import { describe, expect, it } from 'vitest';
import { QuestionPicker, isCorrect, makeQuestion, toHint, toView } from '../server/questions.ts';
import { LOGIC } from '../server/logic.ts';
import { MAX_ANSWER, TOPICS, type Level, type Visual } from '../shared/protocol.ts';

const each = (n: number, f: (q: ReturnType<typeof makeQuestion>, level: Level) => void) => {
  for (const topic of TOPICS) for (const level of [1, 2, 3] as Level[]) for (let i = 0; i < n; i++) f(makeQuestion(topic, level), level);
};

describe('questions', () => {
  it('always have a sensible, checkable answer', () => {
    each(3000, q => {
      expect(q.prompt + q.hint).not.toMatch(/NaN|undefined|Infinity|-\d/);
      if (q.choices) {
        expect(q.choices.filter(c => c === q.answer)).toHaveLength(1);
        expect(new Set(q.choices).size).toBe(q.choices.length);
        expect(q.choices.length).toBeGreaterThanOrEqual(2);
      } else {
        expect(q.answer).toMatch(/^\d+$/);
        expect(Number(q.answer)).toBeLessThanOrEqual(q.prompt.includes('4-digit') ? 9876 : 1000);
      }
      expect(isCorrect(q, q.answer)).toBe(true);
      for (const c of q.choices ?? []) expect(c.length).toBeLessThanOrEqual(MAX_ANSWER);
    });
  });

  it('have arithmetically right answers', () => {
    each(3000, q => {
      const m = q.prompt.match(/^(\d+|\?) ([×÷+−]) (\d+|\?) = (\d+|\?)$/);
      if (!m) return;
      const [a, b, c] = [m[1], m[3], m[4]].map(v => Number(v === '?' ? q.answer : v)) as [number, number, number];
      expect({ '×': a * b, '÷': a / b, '+': a + b, '−': a - b }[m[2] as '×']).toBe(c);
    });
  });

  it('never offer a wrong fraction worth the same as the answer, and pick the bigger one', () => {
    const val = (s: string) => { const [n, d] = s.split('/').map(Number) as [number, number]; return n / d; };
    for (let i = 0; i < 5000; i++) {
      const q = makeQuestion('times', ((i % 3) + 1) as Level);
      if (!q.choices) continue;
      expect(q.choices.filter(c => val(c) === val(q.answer))).toHaveLength(1);
      if (q.prompt.includes('bigger')) expect(val(q.answer)).toBe(Math.max(...q.choices.map(val)));
    }
  });

  it('stay under 100 with no carrying or borrowing at Starter, however well the player does', () => {
    for (const topic of TOPICS) {
      const p = new QuestionPicker(1, [topic]);
      for (let i = 0; i < 4000; i++) {
        const q = p.next();
        p.record(q, true, true);
        const numbers = `${q.prompt} ${q.hint} ${q.choices ? '' : q.answer}`.match(/\d+/g) ?? [];
        expect(Math.max(0, ...numbers.map(Number)), q.prompt).toBeLessThan(100);
        const m = q.prompt.match(/^(\d+) ([+−]) (\d+) = \?$/);
        if (!m) continue;
        const [a, b] = [Number(m[1]), Number(m[3])];
        if (m[2] === '+') expect((a % 10) + (b % 10), q.prompt).toBeLessThan(10);
        else expect(a % 10, q.prompt).toBeGreaterThanOrEqual(b % 10);
      }
      expect(p.level).toBe(1);
    }
  });

  it('mix some easier questions in at Starter only', () => {
    const tiny = (level: Level) => Array.from({ length: 4000 }, () => makeQuestion('addsub', level)).filter(q => /^\d [+−] \d = \?$/.test(q.prompt)).length / 4000;
    expect(tiny(1)).toBeGreaterThan(0.1);
    expect(tiny(1)).toBeLessThan(0.25);
    expect(tiny(2) + tiny(3)).toBe(0);
  });

  it('greatest and smallest numbers: right for every set of digits, with one more digit at each level', () => {
    const orders = (d: string[]): string[] => (d.length < 2 ? d : d.flatMap((x, i) => orders(d.toSpliced(i, 1)).map(rest => x + rest)));
    for (const level of [1, 2, 3] as Level[]) {
      const list = Array.from({ length: 12000 }, () => makeQuestion('addsub', level)).filter(q => q.prompt.includes('once each'));
      expect(list.length / 12000).toBeGreaterThan(0.1);
      expect(list.length / 12000).toBeLessThan(0.25);
      const kinds = new Set<string>();
      for (const q of list) {
        const [, most, size, kind, digits] = q.prompt.match(/^What is the (greatest|smallest) (\d)-digit (odd|even) number you can make using (.+) once each\?$/)!;
        const all = digits!.match(/\d/g)!, fits = orders(all).filter(n => n[0] !== '0' && Number(n) % 2 === (kind === 'odd' ? 1 : 0)).map(Number);
        expect(Number(size)).toBe(level + 1);
        expect(new Set(all).size).toBe(level + 1);
        expect(Number(q.answer), q.prompt).toBe(most === 'greatest' ? Math.max(...fits) : Math.min(...fits));
        kinds.add(`${most} ${kind}`);
      }
      expect(kinds.size).toBe(4);
    }
  });

  it('do not leak the answer to the client', () => {
    each(200, q => {
      const view = toView(q, 1);
      expect(view).not.toHaveProperty('answer');
      expect(view).not.toHaveProperty('hint');
    });
  });

  it('all have a hint that does not state the answer', () => {
    each(3000, q => {
      const { hint, visual } = toHint(q);
      expect(hint.length).toBeGreaterThan(10);
      expect(hint, q.prompt).not.toMatch(new RegExp(`= ${q.answer}(?!\\d)`));
      expect(hint).not.toContain('#');
      expect(visual?.type).not.toBe('tiles');
      if (/^\d\/\d = /.test(q.prompt)) expect(visual).toBeUndefined();
    });
  });

  it('reject junk answers', () => {
    const q = makeQuestion('addsub', 1); // always typed, never multiple choice
    for (const bad of ['', ' ', 'abc', '1e3', '-4', `${q.answer}.0`]) expect(isCorrect(q, bad)).toBe(false);
    expect(isCorrect(q, ` 0${q.answer} `)).toBe(true);
  });
});

describe('picture patterns', () => {
  const pictures = (level: Level, n = 3000) => Array.from({ length: n }, () => makeQuestion('logic', level)).filter(q => q.visual?.type === 'tiles');

  it('turn up at every level, with one right picture among four', () => {
    for (const level of [1, 2, 3] as Level[]) {
      const list = pictures(level);
      expect(list.length / 3000).toBeGreaterThan(0.35);
      expect(list.length / 3000).toBeLessThan(0.65);
      for (const q of list) {
        const v = q.visual as Extract<Visual, { type: 'tiles' }>;
        expect(v.tiles.filter(t => t === null)).toHaveLength(1);
        if (!q.choices) { expect(level).toBe(3); continue; }
        expect(q.choices).toHaveLength(4);
        const full = q.hintVisual as typeof v;
        expect(full.tiles[full.mark!]).toBe(q.answer);
        expect(v.tiles[full.mark!]).toBeNull();
        for (const c of [...q.choices, ...full.tiles]) expect(c).toMatch(/^#(grid\.[01]{9}|(circle|square|triangle|star|heart|arrow)\.(yellow|blue|red)\.[1-6]\.(0|45|90|135|180|225|270|315))$/);
      }
    }
  });

  it('follow their own rules', () => {
    const flip = (g: string) => [0, 3, 6].map(i => [...g.slice(i, i + 3)].reverse().join('')).join('');
    const right = (g: string) => [6, 3, 0, 7, 4, 1, 8, 5, 2].map(i => g[i]).join('');
    const seen = new Set<string>();
    for (const level of [1, 2, 3] as Level[]) for (const q of pictures(level)) {
      const v = q.visual as Extract<Visual, { type: 'tiles' }>, full = (q.hintVisual as typeof v | undefined)?.tiles as string[] | undefined;
      if (v.link) {
        seen.add(v.link);
        const [a, b] = full!.map(t => t.split('.')[1]!) as [string, string];
        expect(b).toBe({ same: a, mirror: flip(a), turn: right(a) }[v.link]);
      } else if (!q.choices) {
        const [kind, n] = v.tiles[2]!.slice(1).split('.'), next = Number(n) + 1;
        seen.add(kind!);
        expect(Number(q.answer)).toBe(kind === 'block' ? next ** 2 : (next * (next + 1)) / 2);
      } else if (v.across) {
        seen.add('table');
        expect(new Set(full).size).toBe(9);
      } else if (q.answer.startsWith('#arrow')) {
        seen.add('arrow');
        const turns = full!.map(t => Number(t.split('.')[3])), steps = turns.slice(1).map((t, i) => (t - turns[i]! + 360) % 360);
        expect(new Set(steps).size).toBe(1);
      } else if (full!.some(t => t.split('.')[2] !== '1')) {
        seen.add('more');
        expect(full!.map(t => Number(t.split('.')[2])).every((n, i, all) => n === all[0]! + i)).toBe(true);
      } else {
        // Shapes and colours each repeat, with two whole turns on show.
        seen.add('row');
        for (const part of [0, 1]) expect([2, 3, 4].some(p => full!.every((t, i) => i < p || t.split('.')[part] === full![i - p]!.split('.')[part])), full!.join(' ')).toBe(true);
      }
    }
    expect([...seen].sort()).toEqual(['arrow', 'block', 'mirror', 'more', 'row', 'same', 'stairs', 'table', 'turn']);
  });
});

describe('logic puzzles', () => {
  type Q = ReturnType<typeof makeQuestion>;
  const many = (make: (r: () => number) => Q, f: (q: Q) => void, n = 3000) => { const seen = new Set<string>(); for (let i = 0; i < n; i++) { const q = make(Math.random); f(q); seen.add(q.prompt + q.answer + JSON.stringify(q.visual ?? q.choices?.toSorted())); } return seen.size; };
  const look = (code: string) => { const [shape, color, count] = code.slice(1).split('.'); return { shape: shape!, color: color!, count: Number(count) }; };

  it('odd one out: only one picture can be the odd one', () => {
    expect(many(LOGIC.oddOneOut, q => {
      const odd = (['shape', 'color', 'count'] as const).flatMap(k => {
        const values = q.choices!.map(c => look(c)[k]), alone = q.choices!.filter((_, i) => values.filter(v => v === values[i]).length === 1);
        expect(new Set(values).size === 2 ? alone.length : 1).toBe(1);
        return new Set(values).size === 2 ? alone : [];
      });
      expect(odd).toEqual([q.answer]);
    })).toBeGreaterThan(200);
  });

  it('who is it: the clues fit one picture, and both are needed', () => {
    expect(many(LOGIC.whoIsIt, q => {
      const clues = q.prompt.split('. ').slice(0, 2).map(c => (code: string) => {
        const x = look(code), word = c.split(' ').at(-1)!, not = c.includes(' not ');
        if (c.startsWith('There')) return x.count === (c.includes('one') ? 1 : 2);
        return ((c.includes('colour') ? x.color : x.shape) === word) !== not;
      });
      expect(q.choices!.filter(c => clues.every(f => f(c)))).toEqual([q.answer]);
      for (const f of clues) expect(q.choices!.filter(f).length).toBeGreaterThan(1);
    })).toBeGreaterThan(1000);
  });

  it('mystery number: no other whole number fits', () => {
    expect(many(LOGIC.mysteryNumber, q => {
      const [low, high] = q.prompt.match(/\d+/g)!.map(Number) as [number, number], step = q.prompt.match(/count in (\d+)s/), digits = q.prompt.match(/add up to (\d+)/);
      const fits = Array.from({ length: 200 }, (_, n) => n).filter(n => n > low && n < high && (step ? n % Number(step[1]) === 0 : digits ? n > 9 && [...String(n)].reduce((a, d) => a + Number(d), 0) === Number(digits[1]) : n % 2 === (q.prompt.includes('odd') ? 1 : 0)));
      expect(fits, q.prompt).toEqual([Number(q.answer)]);
    })).toBeGreaterThan(300);
  });

  it('balance scales: the trade is the same on both', () => {
    expect(many(LOGIC.balance, q => {
      if (q.visual?.type !== 'scales') throw new Error('No scales');
      const [[a, b], [c]] = q.visual.scales as [[string, string], [string, null]];
      expect(Number(q.answer) * look(a).count).toBe(look(b).count * look(c).count);
      expect(look(b).count).toBeLessThanOrEqual(6);
      expect(q.prompt).toBe(`How many ${look(b).shape}s balance ${look(c).count} ${look(c).shape}${look(c).count > 1 ? 's' : ''}?`);
    })).toBeGreaterThan(1000);
  });

  it('picture sums: working down the lines gives the answer', () => {
    expect(many(LOGIC.pictureSums, q => {
      if (q.visual?.type !== 'sums') throw new Error('No sums');
      const known = new Map<string, number>();
      q.visual.sums.forEach((sum, i) => {
        const w = sum.split(' '), total = Number(w.at(-1));
        if (i === 0) { known.set(w[0]!, total / ((w.length - 1) / 2)); return; }
        const a = known.get(w[0]!)!;
        known.set(w[2]!, w[1] === '+' ? total - a : a - total);
      });
      expect(known.get(q.prompt.match(/#\S+/)![0])).toBe(Number(q.answer));
      expect([...known.values()].every(v => Number.isInteger(v) && v > 0)).toBe(true);
    })).toBeGreaterThan(1000);
  });

  it('number machine: one rule fits every pair', () => {
    expect(many(LOGIC.numberMachine, q => {
      if (q.visual?.type !== 'machine') throw new Error('No machine');
      const [[a, x], [b, y], [c, z]] = q.visual.pairs as [[number, number], [number, number], [number, number]], by = (y - x) / (b - a), plus = x - a * by;
      expect(c * by + plus).toBe(z);
      expect(q.visual.ask * by + plus).toBe(Number(q.answer));
      expect(Math.min(x, y, z, Number(q.answer))).toBeGreaterThan(0);
      expect(new Set([a, b, c, q.visual.ask]).size).toBe(4);
    })).toBeGreaterThan(1000);
  });

  it('each belong to one level, and fractions now come with multiply and divide', () => {
    const kinds = (level: Level) => new Set(Array.from({ length: 2000 }, () => makeQuestion('logic', level)).map(q => q.visual?.type ?? (q.choices ? q.prompt.startsWith('Which is the odd') ? 'odd' : 'who' : 'number')));
    expect([...kinds(1)].sort()).toEqual(['odd', 'tiles', 'who']);
    expect([...kinds(2)].sort()).toEqual(['number', 'scales', 'tiles']);
    expect([...kinds(3)].sort()).toEqual(['machine', 'sums', 'tiles']);
    for (const level of [1, 2, 3] as Level[]) {
      const fractions = Array.from({ length: 3000 }, () => makeQuestion('times', level)).filter(q => /fraction|\d\/\d/.test(q.prompt)).length / 3000;
      expect(fractions).toBeGreaterThan(0.25);
      expect(fractions).toBeLessThan(0.45);
    }
  });
});

describe('question picker', () => {
  it('steps down after two misses and back up after four right, but never above the level picked', () => {
    for (const start of [1, 2, 3] as Level[]) {
      const p = new QuestionPicker(start, ['times']);
      const right = (n: number) => { for (let i = 0; i < n; i++) p.record(p.next(), true, true); };
      const wrong = (n: number) => { for (let i = 0; i < n; i++) p.record(p.next(), false, true); };
      right(12);
      expect(p.level).toBe(start);
      wrong(2);
      expect(p.level).toBe(Math.max(1, start - 1));
      right(3);
      expect(p.level).toBe(Math.max(1, start - 1));
      right(1);
      expect(p.level).toBe(start);
      wrong(8);
      expect(p.level).toBe(1);
      right(20);
      expect(p.level).toBe(start);
    }
  });
  it('brings a missed question back three questions later', () => {
    const p = new QuestionPicker(1, ['times']);
    const missed = p.next();
    p.record(missed, false, false);
    expect([p.next(), p.next(), p.next()][2]).toBe(missed);
  });
  it('only asks the chosen topics', () => {
    const p = new QuestionPicker(1, ['logic', 'measure']);
    const seen = new Set(Array.from({ length: 40 }, () => p.next().topic));
    expect([...seen].sort()).toEqual(['logic', 'measure']);
  });
});
