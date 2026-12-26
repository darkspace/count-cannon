import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocketServer } from 'ws';
import { Lobby } from '../server/lobby.ts';
import { initPhysics } from '../server/physics.ts';
import { TICK_RATE } from '../shared/constants.ts';
import { Bot } from './bot.ts';

let http: Server, url: string;
const lobby = new Lobby();
beforeAll(async () => {
  await initPhysics();
  http = createServer();
  new WebSocketServer({ server: http }).on('connection', ws => lobby.connect(ws));
  await new Promise<void>(ok => http.listen(0, '127.0.0.1', ok));
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}`;
});
afterAll(() => { http.closeAllConnections(); http.close(); });

const breathe = () => new Promise(r => setTimeout(r, 1));
/** Runs game time as fast as the machine allows, letting messages through every few ticks. */
async function play(seconds: number, until = () => false) {
  for (let i = 0; i < seconds * TICK_RATE && !until(); i++) { lobby.tick(); if (i % 6 === 0) await breathe(); }
}
async function bots(playing: boolean) {
  const a = new Bot(url), b = new Bot(url);
  a.playing = b.playing = playing;
  await Promise.all([a.connect(), b.connect()]);
  return [a, b] as const;
}

describe('online play', () => {
  it('accepts picture answers at every level', async () => {
    for (const level of [1, 2, 3] as const) {
      const [a] = await bots(false);
      a.send({ t: 'cpu', me: { ...a.me, level, topics: ['logic'] }, skill: 'easy' });
      await a.until('start');
      let pictures = 0;
      // Missed questions come back, so it learns the answers as it goes, as a child would.
      const known = new Map<string, string>();
      for (let id = 1; pictures < 6 && id < 60; id++) {
        await play(12, () => a.last('question')?.q.id === id);
        const { q } = a.last('question')!, key = q.prompt + JSON.stringify([q.visual, q.choices?.toSorted()]), answer = known.get(key);
        expect(q.id).toBe(id);
        if (q.choices?.[0]!.startsWith('#')) pictures++;
        for (let final = false; !final;) {
          a.log = a.log.filter(m => m.t !== 'result');
          a.send({ t: 'answer', id, value: answer ?? q.choices?.[id % q.choices.length] ?? '99999' });
          const result = await a.until('result', 1000);
          final = result.final;
          if (result.answer) known.set(key, result.answer);
          if (answer) expect(result.correct).toBe(true);
          if (result.correct) a.send({ t: 'fire', pitch: 0.5 });
        }
      }
      expect(pictures).toBe(6);
      a.send({ t: 'leave' });
      a.ws.close();
    }
  });

  it('plays a whole battle by invite code, then a rematch', async () => {
    const [a, b] = await bots(true);
    b.lag = 9;
    a.send({ t: 'create', me: a.me });
    const { code } = await a.until('waiting');
    expect(code).toMatch(/^[B-Z]{4}$/);
    b.send({ t: 'join', me: b.me, code: code!.toLowerCase() });
    await Promise.all([a.until('start'), b.until('start')]);
    expect([a.side, b.side]).toEqual([0, 1]);
    await play(300, () => !!a.last('over') && !!b.last('over'));
    const over = a.last('over')!;
    expect(over).toEqual(b.last('over'));
    expect(over.reason).toBe('tower');
    expect(over.stats[0].firstTry).toBeGreaterThan(3);
    expect(a.snapshots).toBeGreaterThan(200);
    console.log(`bots: ${over.stats.map(s => s.shots).join(' v ')} shots`);

    a.log = []; b.log = [];
    a.send({ t: 'rematch' });
    await b.until('rematch');
    b.send({ t: 'rematch' });
    await Promise.all([a.until('start'), b.until('start')]);
    a.send({ t: 'leave' });
    expect(await b.until('over')).toMatchObject({ reason: 'left', winner: b.side });
    expect(a.last('over')).toBeUndefined(); // the one who left goes straight to the menu
  });

  it('pairs up strangers and rejects a wrong code', async () => {
    const [a, b] = await bots(false);
    a.send({ t: 'join', me: a.me, code: 'ZZZZ' });
    expect((await a.until('error')).message).toContain('ZZZZ');
    a.send({ t: 'quick', me: { ...a.me, name: '<b>rude</b>' } });
    b.send({ t: 'quick', me: b.me });
    const start = await b.until('start');
    await a.until('start');
    expect(start.names.join()).not.toContain('rude');
    a.send({ t: 'leave' });
  });

  it('lets a dropped player back into the same battle', async () => {
    const [a, b] = await bots(false);
    a.send({ t: 'quick', me: a.me }); b.send({ t: 'quick', me: b.me });
    await Promise.all([a.until('start'), b.until('start')]);
    await play(5);
    const q = await a.until('question');
    a.ws.terminate();
    await b.until('away');
    a.log = [];
    await a.connect();
    expect(a.last('welcome')!.resumed).toBe(true);
    expect((await a.until('question')).q).toEqual(q.q);
    b.log = b.log.filter(m => m.t !== 'away');
    a.send({ t: 'leave' });
  });

  it('survives nonsense and floods', async () => {
    const [a] = await bots(false);
    for (const junk of ['', '{', 'null', '[]', '{"t":"aim"}', '{"t":"fire","pitch":"x"}', '{"t":"answer"}', '{"t":"join"}', '{"t":"cpu","me":null}']) a.ws.send(junk);
    await a.until('start');
    const closed = new Promise(r => a.ws.once('close', r));
    for (let i = 0; i < 300; i++) a.send({ t: 'aim', pitch: 0 });
    expect(await closed).toBe(1008);
  });
});
