import type { GameEdition } from './gameEdition.ts';
import { WebSocketBackend } from './webSocketBackend.ts';

/** The edition that plays on a game server. The standalone build puts editionStandalone.ts in its place (see vite.config.ts). */
export const edition: GameEdition = {
  createBackend: () => new WebSocketBackend(),
  hasOnlinePlay: true,
  pausesWhenHidden: false,
  text: { lost: 'Connection lost. Trying to get you back…' },
};
