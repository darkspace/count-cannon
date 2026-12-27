import { TICK_RATE } from '../shared/constants.ts';

/** Calls `tick` at the physics rate until the function it returns is called. */
export function startClock(tick: () => void): () => void {
  const step = 1000 / TICK_RATE;
  let next = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    if (now - next > 250) next = now - step; // After a stall, skip ahead instead of racing to catch up.
    while (next <= now) { tick(); next += step; }
  }, 4);
  return () => clearInterval(timer);
}
