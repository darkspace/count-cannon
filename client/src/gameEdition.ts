import type { GameBackend } from './gameBackend.ts';

/** Everything that differs between the server and standalone builds. */
export interface GameEdition {
  createBackend(): GameBackend;
  /** Whether the menu offers battles against other people. */
  hasOnlinePlay: boolean;
  /** Whether a battle pauses by itself when the player switches to another tab or app. */
  pausesWhenHidden: boolean;
  text: {
    /** Shown when the battle is cut off. */
    lost: string;
  };
}
