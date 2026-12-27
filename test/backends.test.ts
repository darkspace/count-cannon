import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import WebSocket, { WebSocketServer } from 'ws';
import type { GameBackend } from '../client/src/gameBackend.ts';
import { LocalBackend } from '../client/src/localBackend.ts';
import { WebSocketBackend } from '../client/src/webSocketBackend.ts';
import { LocalServer } from '../local/localServer.ts';
import { Lobby } from '../server/lobby.ts';
import { TICK_RATE } from '../shared/constants.ts';
import type { ClientMessage } from '../shared/protocol.ts';
import { initPhysics } from '../sim/physics.ts';
import { Bot } from './bot.ts';

const lobby = new Lobby();
let http: Server, local: LocalServer;

/** Runs the standalone battle here instead of in a browser thread, so that the test can hurry it along. */
class FakeWorker {
  onmessage: (e: { data: unknown }) => void = () => {};
  constructor() {
    const reply = (data: unknown) => { const copy = structuredClone(data); queueMicrotask(() => this.onmessage({ data: copy })); };
    local = new LocalServer(reply, data => reply(data.buffer));
  }
  postMessage(m: ClientMessage) { local.handle(structuredClone(m)); }
}

beforeAll(async () => {
  await initPhysics();
  http = createServer();
  new WebSocketServer({ server: http }).on('connection', ws => lobby.connect(ws));
  await new Promise<void>(ok => http.listen(0, '127.0.0.1', ok));
  const saved = new Map<string, string>();
  vi.stubGlobal('location', new URL(`http://127.0.0.1:${(http.address() as AddressInfo).port}`));
  vi.stubGlobal('sessionStorage', { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v) });
  vi.stubGlobal('WebSocket', WebSocket);
  vi.stubGlobal('Worker', FakeWorker);
});
afterAll(() => { vi.unstubAllGlobals(); http.closeAllConnections(); http.close(); });

/** The scripted player, going through the client's own code. */
class BackendBot extends Bot {
  private backend: GameBackend;
  constructor(backend: GameBackend) { super(''); this.backend = backend; }
  override connect() {
    return new Promise<void>((ok, fail) => this.backend.connect({
      onReady: resumed => { expect(resumed).toBe(false); ok(); },
      onMessage: m => this.receive(m),
      onSnapshot: (_tick, angles) => this.onSnapshot(angles),
      onLost: () => fail(new Error('Lost the battle')),
    }));
  }
  override send(m: ClientMessage) { this.backend.send(m); }
}

/** Every kind of message a battle sent, with the names of what is in it. */
const kinds = (bot: Bot) => new Set(bot.log.map(m => `${m.t}: ${Object.keys(m).sort().join(' ')}`));

describe('server and standalone builds', () => {
  const seen: Record<string, Set<string>> = {};
  const backends: [string, () => GameBackend, () => void][] = [
    ['game server', () => new WebSocketBackend(), () => lobby.tick()],
    ['browser alone', () => new LocalBackend(), () => local.tick()],
  ];

  it.each(backends)('play a whole battle, pause, play again and leave: %s', async (name, create, tick) => {
    const bot = new BackendBot(create());
    const play = async (seconds: number, until = () => false) => {
      for (let i = 0; i < seconds * TICK_RATE && !until(); i++) { tick(); if (i % 6 === 0) await new Promise(r => setTimeout(r, 1)); }
    };
    await bot.connect();
    bot.send({ t: 'cpu', me: bot.me, skill: 'easy' });
    expect(await bot.until('start')).toMatchObject({ side: 0, cpu: true, names: [bot.me.name, expect.any(String)] });
    bot.send({ t: 'pause', on: true });
    await bot.until('paused');
    const before = bot.snapshots;
    await play(10);
    expect(bot.snapshots).toBe(before);
    bot.send({ t: 'pause', on: false });
    await play(5, () => !!bot.last('question'));
    bot.send({ t: 'hint', id: bot.last('question')!.q.id });
    await play(300, () => !!bot.last('over'));
    expect(bot.last('over')).toMatchObject({ winner: 0, reason: 'tower' });
    expect(bot.last('over')!.stats[0].firstTry).toBeGreaterThan(3);
    seen[name] = kinds(bot);

    bot.log = [];
    bot.playing = false;
    bot.send({ t: 'rematch' });
    expect((await bot.until('start')).names[0]).toBe(bot.me.name);
    bot.send({ t: 'leave' });
    await play(1);
    bot.log = [];
    await play(5);
    expect(bot.log).toEqual([]);
  });

  it('tell the player the same things', () => {
    // Which other messages come up depends on how the walls happen to fall.
    const always = ['start', 'phase', 'question', 'result', 'aim', 'fired', 'hit', 'gone', 'walls', 'target', 'collapse', 'paused', 'over'];
    const [server, alone] = backends.map(([name]) => new Set([...seen[name]!].filter(k => always.includes(k.split(':')[0]!))));
    expect([...alone!].sort()).toEqual([...server!].sort());
    for (const t of always) expect([...alone!].some(k => k.startsWith(`${t}:`)), t).toBe(true);
  });

  it('standalone cleans up what the browser sends, and ignores nonsense', () => {
    const sent: { t: string }[] = [], server = new LocalServer(m => sent.push(m), () => {});
    for (const junk of [{ t: 'rematch' }, { t: 'fire', pitch: 0 }, { t: 'nope' }]) server.handle(junk as ClientMessage);
    expect(server.busy).toBe(false);
    server.handle({ t: 'cpu', me: { name: '<b>rude</b>', level: 9, topics: [] }, skill: 'x' } as unknown as ClientMessage);
    expect(sent[0]).toMatchObject({ t: 'start', names: [expect.not.stringContaining('rude'), 'Rusty the Robot'] });
    server.handle({ t: 'rematch' }); // only once it is over
    expect(sent.filter(m => m.t === 'start')).toHaveLength(1);
    server.handle({ t: 'leave' });
    expect(server.busy).toBe(false);
  });
});
