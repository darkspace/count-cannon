import type { ClientMessage } from '../shared/protocol.ts';
import { startClock } from '../sim/clock.ts';
import { initPhysics } from '../sim/physics.ts';
import { LocalServer } from './localServer.ts';

/** Runs the battle in a thread of its own, so that heavy physics never holds up the drawing. */
const server = new LocalServer(m => postMessage(m), data => postMessage(data.buffer, { transfer: [data.buffer as ArrayBuffer] }));
const ready = initPhysics();
let stopClock: (() => void) | null = null;

onmessage = async ({ data }: MessageEvent<ClientMessage>) => {
  await ready;
  server.handle(data);
  // The clock only runs during a battle, to save the battery.
  if (server.busy) stopClock ??= startClock(() => server.tick());
  else { stopClock?.(); stopClock = null; }
};
