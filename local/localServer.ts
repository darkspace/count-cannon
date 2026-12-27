import type { ClientMessage, CpuSkill, PlayerSettings, ServerMessage } from '../shared/protocol.ts';
import { CPU_SEAT, Match } from '../sim/match.ts';
import { cleanSettings, cleanSkill } from '../sim/settings.ts';

/** Stands in for the game server when playing without one: one player at a time, against the computer. */
export class LocalServer {
  private match: Match | null = null;
  private last: { me: PlayerSettings; skill: CpuSkill } | null = null;
  private send: (message: ServerMessage) => void;
  private sendBinary: (data: Uint8Array) => void;

  constructor(send: (message: ServerMessage) => void, sendBinary: (data: Uint8Array) => void) {
    this.send = send; this.sendBinary = sendBinary;
  }

  get busy() { return !!this.match; }
  tick() { this.match?.update(); }

  handle(msg: ClientMessage) {
    switch (msg.t) {
      case 'cpu': this.start(cleanSettings(msg.me), cleanSkill(msg.skill)); return;
      case 'rematch': if (this.last && this.match?.over) this.start(this.last.me, this.last.skill); return;
      case 'leave': this.stop(); return;
      default: this.match?.handle(0, msg);
    }
  }

  private start(me: PlayerSettings, skill: CpuSkill) {
    this.stop();
    this.last = { me, skill };
    this.match = new Match([{ settings: me, send: this.send, sendBinary: this.sendBinary }, CPU_SEAT], skill);
  }

  private stop() {
    this.match?.dispose();
    this.match = null;
  }
}
