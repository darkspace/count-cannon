import type { GameEdition } from './gameEdition.ts';
import { LocalBackend } from './localBackend.ts';

/** The edition that plays against the computer, all in the browser. It takes the place of edition.ts in the standalone build. */
export const edition: GameEdition = {
  createBackend: () => new LocalBackend(),
  hasOnlinePlay: false,
  pausesWhenHidden: true,
  text: { lost: 'Something went wrong. Refresh the page to play again.' },
};
