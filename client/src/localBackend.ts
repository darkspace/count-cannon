import { decodeSnapshot, type ClientMessage, type ServerMessage } from '../../shared/protocol.ts';
import type { BackendHandlers, GameBackend } from './gameBackend.ts';

/** Plays against the computer with no server: the battle runs in a browser thread of its own (see local/localWorker.ts). */
export class LocalBackend implements GameBackend {
  private worker: Worker | null = null;

  connect(handlers: BackendHandlers) {
    const worker = new Worker(new URL('../../local/localWorker.ts', import.meta.url), { type: 'module' });
    this.worker = worker;
    worker.onmessage = ({ data }: MessageEvent<ServerMessage | ArrayBuffer>) => {
      if (!(data instanceof ArrayBuffer)) { handlers.onMessage(data); return; }
      const { tick, angles, bodies } = decodeSnapshot(data);
      handlers.onSnapshot(tick, angles, bodies);
    };
    worker.onerror = () => { worker.terminate(); handlers.onLost(); };
    handlers.onReady(false); // Anything sent before the thread is up waits in its queue.
  }

  send(m: ClientMessage) { this.worker?.postMessage(m); }
}
