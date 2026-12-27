import { decodeSnapshot, type ClientMessage, type ServerMessage, type Welcome } from '../../shared/protocol.ts';
import type { BackendHandlers, GameBackend } from './gameBackend.ts';

/** Plays on a game server. Reconnects by itself and picks the same battle back up. */
export class WebSocketBackend implements GameBackend {
  private ws: WebSocket | null = null;
  private retry = 0;
  private pending: ClientMessage[] = [];
  private ready = false;

  connect(handlers: BackendHandlers) {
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
        handlers.onSnapshot(tick, angles, bodies);
        return;
      }
      const m = JSON.parse(e.data) as ServerMessage | Welcome;
      if (m.t !== 'welcome') { handlers.onMessage(m); return; }
      sessionStorage.setItem('token', m.token);
      this.retry = 0;
      this.ready = true;
      handlers.onReady(m.resumed);
      for (const p of this.pending.splice(0)) this.send(p);
    };
    ws.onclose = e => {
      this.ready = false;
      handlers.onLost();
      if (e.code === 4000) return; // Taken over by another tab.
      setTimeout(() => this.connect(handlers), Math.min(4000, 300 * 2 ** this.retry++));
    };
  }

  send(m: ClientMessage) {
    if (this.ready && this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
    else if (m.t !== 'aim' && m.t !== 'fire' && m.t !== 'answer' && m.t !== 'hint' && m.t !== 'turn') this.pending.push(m);
  }
}
