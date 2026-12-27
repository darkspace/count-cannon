import type { BodyState, ClientMessage, ServerMessage } from '../../shared/protocol.ts';

export interface BackendHandlers {
  /** The backend can start battles. `resumed` means the player is already in one, or waiting for one. */
  onReady(resumed: boolean): void;
  onMessage(m: ServerMessage): void;
  onSnapshot(tick: number, angles: [number, number], bodies: BodyState[]): void;
  /** The battle was cut off. If it can be picked up again, `onReady` follows. */
  onLost(): void;
}

/** The line between the page and whatever runs the battle. The messages are the same whichever carries them. */
export interface GameBackend {
  connect(handlers: BackendHandlers): void;
  send(m: ClientMessage): void;
}
