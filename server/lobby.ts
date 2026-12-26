import { randomBytes } from 'node:crypto';
import type { WebSocket } from 'ws';
import { RECONNECT_GRACE_MS, type Side } from '../shared/constants.ts';
import { isAllowedName, randomName } from '../shared/names.ts';
import { MAX_ANSWER, TOPICS, type ClientMessage, type CpuSkill, type Level, type PlayerSettings, type ServerMessage, type Topic } from '../shared/protocol.ts';
import { Match, type Seat } from './match.ts';

const MAX_MATCHES = Number(process.env.MAX_MATCHES ?? 25);
/** Someone waiting may switch apps to share their code, which drops the socket on many tablets. */
const WAITING_GRACE_MS = 120_000;
const MAX_MESSAGES_PER_SECOND = 60;
/** No vowels, so a code can never spell a word. */
const CODE_LETTERS = 'BCDFGHJKMPQRTVWXY';

interface Session extends Seat {
  token: string;
  ws: WebSocket | null;
  settings: PlayerSettings | null;
  game: Game | null;
  side: Side;
  waiting: { code?: string } | null;
  dropTimer: NodeJS.Timeout | undefined;
  badCodes: number;
  budget: number; budgetAt: number;
}
interface Game { match: Match; sessions: Session[]; skill: CpuSkill | null; rematch: Set<Session> }

export class Lobby {
  private sessions = new Map<string, Session>();
  private rooms = new Map<string, Session>();
  private queue: Session[] = [];
  readonly games = new Set<Game>();

  connect(ws: WebSocket) {
    let session: Session | null = null;
    ws.on('message', (data, binary) => {
      if (binary) return;
      let msg: ClientMessage;
      try { msg = JSON.parse(String(data)); } catch { return; }
      if (typeof msg !== 'object' || msg === null) return;
      if (!session) {
        if (msg.t === 'hello') session = this.hello(ws, msg.token);
        return;
      }
      if (session.ws !== ws) return;
      if (!withinBudget(session)) { ws.close(1008, 'Too many messages'); return; }
      this.handle(session, msg);
    });
    ws.on('close', () => { if (session?.ws === ws) this.dropped(session); });
    ws.on('error', () => ws.terminate());
  }

  tick() {
    for (const game of this.games) game.match.update();
  }

  private hello(ws: WebSocket, token: unknown): Session {
    const known = typeof token === 'string' ? this.sessions.get(token) : undefined;
    if (known) {
      clearTimeout(known.dropTimer);
      const old = known.ws;
      known.ws = ws;
      old?.close(4000, 'Opened somewhere else');
      known.send({ t: 'welcome', token: known.token, resumed: !!(known.game || known.waiting) });
      if (known.game) known.game.match.resume(known.side);
      else if (known.waiting) { known.send({ t: 'waiting', ...known.waiting }); this.pair(); }
      return known;
    }
    const session: Session = {
      token: randomBytes(18).toString('base64url'), ws, settings: null, game: null, side: 0, waiting: null,
      dropTimer: undefined, badCodes: 0, budget: MAX_MESSAGES_PER_SECOND, budgetAt: Date.now(),
      send(message: ServerMessage) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(message)); },
      sendBinary(data: Uint8Array) {
        // Skip frames for a connection that cannot keep up, rather than queueing them without limit.
        if (this.ws?.readyState === 1 && this.ws.bufferedAmount < 1_000_000) this.ws.send(data);
      },
    };
    this.sessions.set(session.token, session);
    session.send({ t: 'welcome', token: session.token, resumed: false });
    return session;
  }

  private handle(s: Session, msg: ClientMessage) {
    const match = s.game?.match;
    switch (msg.t) {
      case 'cpu': {
        if (!this.prepare(s, msg.me)) return;
        const skill = (['easy', 'medium', 'hard'] as const).find(k => k === msg.skill) ?? 'easy';
        this.startGame([s], skill);
        return;
      }
      case 'quick':
        if (!this.prepare(s, msg.me)) return;
        s.waiting = {};
        this.queue.push(s);
        s.send({ t: 'waiting' });
        this.pair();
        return;
      case 'create': {
        if (!this.prepare(s, msg.me)) return;
        let code: string;
        do code = Array.from(randomBytes(4), b => CODE_LETTERS[b % CODE_LETTERS.length]).join(''); while (this.rooms.has(code));
        this.rooms.set(code, s);
        s.waiting = { code };
        s.send({ t: 'waiting', code });
        return;
      }
      case 'join': {
        const code = String(msg.code).toUpperCase().trim();
        const host = this.rooms.get(code);
        if (!host || host === s || s.badCodes >= 20) {
          s.badCodes++;
          s.send({ t: 'error', message: host === s ? 'That is your own code. Send it to a friend!' : `No castle found with the code ${code.slice(0, 4)}. Check the letters and try again.` });
          return;
        }
        if (!this.prepare(s, msg.me)) return;
        this.stopWaiting(host);
        this.startGame([host, s], null);
        return;
      }
      case 'leave': this.leave(s); return;
      case 'answer':
        if (typeof msg.value === 'string' && msg.value.length <= MAX_ANSWER) match?.answer(s.side, msg.id, msg.value);
        return;
      case 'hint': match?.hint(s.side, msg.id); return;
      case 'aim':
      case 'fire':
        if (Number.isFinite(msg.pitch)) match?.[msg.t](s.side, msg.pitch);
        return;
      case 'turn': if (Number.isFinite(msg.angle)) match?.turn(s.side, msg.angle); return;
      case 'pause': match?.pause(s.side, msg.on === true); return;
      case 'rematch': this.rematch(s); return;
    }
  }

  /** Leaves whatever the player was doing and stores their settings. False if the server is full. */
  private prepare(s: Session, me: PlayerSettings): boolean {
    this.leave(s);
    if (this.games.size >= MAX_MATCHES) {
      s.send({ t: 'error', message: 'Every battlefield is busy right now. Try again in a few minutes.' });
      return false;
    }
    s.settings = cleanSettings(me);
    return true;
  }

  private pair() {
    const ready = this.queue.filter(s => s.ws);
    while (ready.length >= 2) {
      const a = ready.shift()!, b = ready.shift()!;
      this.stopWaiting(a); this.stopWaiting(b);
      this.startGame([a, b], null);
    }
  }

  private startGame(sessions: Session[], skill: CpuSkill | null) {
    const cpuSeat: Seat = { settings: null, send() {}, sendBinary() {} };
    sessions.forEach((s, i) => { s.side = i as Side; });
    const match = new Match([sessions[0]!, sessions[1] ?? cpuSeat], skill);
    const game: Game = { match, sessions, skill, rematch: new Set() };
    this.games.add(game);
    for (const s of sessions) {
      s.game = game;
      if (!s.ws) match.setAway(s.side, true, RECONNECT_GRACE_MS);
    }
  }

  private rematch(s: Session) {
    const game = s.game;
    if (!game?.match.over || !game.sessions.includes(s)) return;
    game.rematch.add(s);
    if (game.rematch.size === (game.skill ? 1 : 2)) {
      this.endGame(game);
      this.startGame(game.sessions, game.skill);
    } else {
      for (const other of game.sessions) other.send({ t: 'rematch', side: s.side });
    }
  }

  private leave(s: Session) {
    this.stopWaiting(s);
    const game = s.game;
    if (!game) return;
    s.game = null;
    if (!game.match.over) game.match.forfeit(s.side);
    const rest = game.sessions.filter(o => o !== s);
    game.sessions = rest;
    for (const o of rest) o.send({ t: 'left' });
    if (!rest.some(o => o.game === game)) this.endGame(game);
  }

  private endGame(game: Game) {
    this.games.delete(game);
    game.match.dispose();
  }

  private stopWaiting(s: Session) {
    if (s.waiting?.code) this.rooms.delete(s.waiting.code);
    this.queue = this.queue.filter(q => q !== s);
    s.waiting = null;
  }

  private dropped(s: Session) {
    s.ws = null;
    const grace = s.waiting ? WAITING_GRACE_MS : RECONNECT_GRACE_MS;
    s.game?.match.setAway(s.side, true, grace);
    s.dropTimer = setTimeout(() => {
      this.leave(s);
      this.sessions.delete(s.token);
    }, grace);
  }
}

function withinBudget(s: Session): boolean {
  const now = Date.now();
  s.budget = Math.min(MAX_MESSAGES_PER_SECOND, s.budget + ((now - s.budgetAt) / 1000) * MAX_MESSAGES_PER_SECOND);
  s.budgetAt = now;
  return --s.budget >= 0;
}

function cleanSettings(me: Partial<PlayerSettings> | undefined): PlayerSettings {
  const topics = TOPICS.filter((t: Topic) => Array.isArray(me?.topics) && me.topics.includes(t));
  return {
    name: isAllowedName(me?.name) ? me.name : randomName(),
    level: ([1, 2, 3] as Level[]).find(l => l === me?.level) ?? 2,
    topics: topics.length ? topics : [...TOPICS],
  };
}
