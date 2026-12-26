import { decodeSnapshot, type BodyState, type ClientMessage, type ServerMessage } from '../../shared/protocol.ts';

type Handlers = { [K in ServerMessage['t']]?: (m: Extract<ServerMessage, { t: K }>) => void };

/** The socket to the server. Reconnects by itself and picks the same battle back up. */
export class Net {
  onSnapshot: (tick: number, angles: [number, number], bodies: BodyState[]) => void = () => {};
  /** Lets the game drop messages that were already on their way when the player left a battle. */
  accepts: (type: ServerMessage['t']) => boolean = () => true;
  onStatus: (online: boolean) => void = () => {};
  private ws: WebSocket | null = null;
  private retry = 0;
  private handlers: Handlers = {};
  private pending: ClientMessage[] = [];
  private ready = false;

  on(handlers: Handlers) { this.handlers = handlers; }

  connect() {
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onopen = () => {
      const token = sessionStorage.getItem('token');
      ws.send(JSON.stringify({ t: 'hello', ...(token && { token }) } satisfies ClientMessage));
    };
    ws.onmessage = e => {
      if (typeof e.data !== 'string') {
        const { tick, angles, bodies } = decodeSnapshot(e.data as ArrayBuffer);
        this.onSnapshot(tick, angles, bodies);
        return;
      }
      const m = JSON.parse(e.data) as ServerMessage;
      if (m.t === 'welcome') {
        sessionStorage.setItem('token', m.token);
        this.retry = 0;
        this.ready = true;
        this.onStatus(true);
      }
      if (this.accepts(m.t)) (this.handlers[m.t] as ((m: ServerMessage) => void) | undefined)?.(m);
      if (m.t === 'welcome') for (const p of this.pending.splice(0)) this.send(p);
    };
    ws.onclose = e => {
      this.ready = false;
      if (e.code === 4000) { this.onStatus(false); return; } // Taken over by another tab.
      this.onStatus(false);
      setTimeout(() => this.connect(), Math.min(4000, 300 * 2 ** this.retry++));
    };
  }

  send(m: ClientMessage) {
    if (this.ready && this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
    else if (m.t !== 'aim' && m.t !== 'fire' && m.t !== 'answer' && m.t !== 'hint' && m.t !== 'turn') this.pending.push(m);
  }
}
