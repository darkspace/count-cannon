/**
 * A scripted player that talks to the server exactly as the browser does.
 * Run against a live server: tsx test/bot.ts <CODE> [seconds per action], to join someone's battle.
 */
import WebSocket from 'ws';
import { BASE_HEIGHT, PIECES, TARGET_IDS } from '../shared/castle.ts';
import { BALL_SPEED, PIVOT_ABOVE_SHAFT_BOTTOM, POWER_SPEED, type Side } from '../shared/constants.ts';
import type { ClientMessage, PlayerSettings, ServerMessage, Welcome } from '../shared/protocol.ts';
import { aimAt, castleX, faceOn, nearestTurn } from '../shared/spin.ts';

type Message = ServerMessage | Welcome;

export class Bot {
  ws!: WebSocket;
  log: Message[] = [];
  snapshots = 0;
  token = '';
  side: Side = 0;
  playing = true;
  /** Snapshots to wait before each action, so that two bots do not play in step. */
  lag = 0;
  private waiting: { at: number; f: () => void }[] = [];
  readonly me: PlayerSettings = { name: 'Dame Clever Otter', level: 1, topics: ['addsub'] };
  private angles: [number, number] = [0, 0];
  private aiming = false;
  private power = false;
  private down = new Set<number>();
  private url: string;
  private delay: number;
  constructor(url: string, delay = 0) { this.url = url; this.delay = delay; }

  async connect() {
    this.ws = new WebSocket(this.url);
    this.ws.on('message', (data, binary) => { if (binary) this.onSnapshot([(data as Buffer).readFloatBE(4), (data as Buffer).readFloatBE(8)]); else this.receive(JSON.parse(String(data)) as Message); });
    await new Promise((ok, fail) => { this.ws.once('open', ok); this.ws.once('error', fail); });
    this.send({ t: 'hello', ...(this.token && { token: this.token }) });
    await this.until('welcome');
  }
  send(m: ClientMessage) { this.ws.send(JSON.stringify(m)); }
  last<T extends Message['t']>(t: T) { return this.log.findLast(m => m.t === t) as Extract<Message, { t: T }> | undefined; }
  async until<T extends Message['t']>(t: T, ms = 5000) {
    const end = Date.now() + ms;
    while (!this.last(t)) {
      if (Date.now() > end) throw new Error(`No "${t}" message arrived`);
      await new Promise(r => setTimeout(r, 2));
    }
    return this.last(t)!;
  }

  protected onSnapshot(angles: [number, number]) {
    this.snapshots++;
    this.angles = angles;
    if (this.aiming) this.fireWhenReady();
    const due = this.waiting.filter(w => w.at <= this.snapshots);
    this.waiting = this.waiting.filter(w => w.at > this.snapshots);
    for (const w of due) w.f();
  }

  protected receive(m: Message) {
    this.log.push(m);
    if (m.t === 'welcome') this.token = m.token;
    if (m.t === 'start') { this.side = m.side; this.aiming = this.power = false; this.down.clear(); }
    if (m.t === 'gone') for (const id of m.ids) this.down.add(id);
    if (m.t === 'power' && m.side === this.side) this.power = m.shots > 0;
    if (!this.playing) return;
    const act = (f: () => void) => { if (this.delay) setTimeout(f, this.delay * 1000); else if (this.lag) this.waiting.push({ at: this.snapshots + this.lag, f }); else f(); };
    if (m.t === 'question') {
      act(() => this.send({ t: 'answer', id: m.q.id, value: String(solve(m.q.prompt)) }));
    } else if (m.t === 'phase' && m.phase === 'aim') act(() => { this.aiming = true; });
  }
  /** Turns the next target to face it, then fires. Shots at one still behind its wall break the wall. */
  private fireWhenReady() {
    const enemy = (1 - this.side) as Side, pivot = { x: castleX(this.side), y: BASE_HEIGHT + PIVOT_ABOVE_SHAFT_BOTTOM, z: 0 }, angle = this.angles[enemy];
    const target = PIECES[TARGET_IDS[enemy].find(id => !this.down.has(id)) ?? TARGET_IDS[enemy][0]!]!, want = nearestTurn(angle, faceOn(target));
    if (Math.abs(want - angle) > 0.02) { this.send({ t: 'turn', angle: want }); return; }
    this.aiming = false;
    this.send({ t: 'fire', pitch: aimAt(target, pivot, angle, this.power ? POWER_SPEED : BALL_SPEED)!.aim.pitch });
  }
}

/** Works out "Add & subtract" questions at Starter, where a level 1 player always stays. */
export function solve(prompt: string): number {
  const [x, y] = prompt.match(/\d+/g)!.map(Number) as [number, number];
  if (prompt.includes('once each')) {
    const [a, b] = prompt.match(/using (\d) and (\d)/)!.slice(1), odd = prompt.includes(' odd ');
    const fits = [Number(a! + b!), Number(b! + a!)].filter(n => (n % 2 === 1) === odd);
    return prompt.includes('greatest') ? Math.max(...fits) : Math.min(...fits);
  }
  if (prompt.startsWith('Round')) return Math.floor(x / 10 + 0.5) * 10;
  return prompt.includes('−') ? x - y : x + y;
}

if (process.argv[1]?.endsWith('bot.ts')) {
  const [code, delay = '2'] = process.argv.slice(2);
  void (async () => {
    const bot = new Bot(process.env.URL ?? 'ws://localhost:3000/ws', Number(delay));
    await bot.connect();
    bot.send(code ? { t: 'join', me: bot.me, code } : { t: 'quick', me: bot.me });
    await bot.until('start', 600_000);
    console.log('Bot joined the battle');
    const over = await bot.until('over', 1_200_000);
    console.log(over.winner === bot.side ? 'Bot won' : 'Bot lost', over.reason);
    bot.send({ t: 'rematch' });
    setTimeout(() => process.exit(0), 20_000);
  })();
}
