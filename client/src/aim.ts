import type * as THREE from 'three';
import { aimDirection, muzzle, solveAim, straight, trajectoryPoint, type Vec3 } from '../../shared/ballistics.ts';
import { BALL_SPEED, POWER_SPEED, clamp, type Side } from '../../shared/constants.ts';
import { castleX } from '../../shared/spin.ts';
import type { Castles } from './castles.ts';
import { Sight } from './sight.ts';

/** Which way each key turns the enemy's castle and tilts the barrel. The left key brings the castle's near side round to the right. */
const KEYS: Record<string, [number, number]> = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1], a: [1, 0], d: [-1, 0], w: [0, 1], s: [0, -1] };
/** Balls that land further than this from the middle of the valley, in metres, are lost behind the hills. */
const OUT_OF_SIGHT = 90;
/** The fastest a held key turns the castle, in radians a second. */
const KEY_TURN = Math.PI / 3;

/** Turns drags, keys and the on-screen arrows into movement of the enemy's castle and the barrel, and circles the spot the ball will hit. */
export class Aiming {
  pitch = 0.04;
  active = false;
  private strong = false;
  /** Where the circle was last drawn, for which cannon. */
  private spot: { side: Side; pivot: Vec3; at: Vec3 } | null = null;
  onChange: (pitch: number) => void = () => {};
  onTurn: (angle: number) => void = () => {};
  /** Where the enemy's castle has been told to turn to. Null until the player turns it. */
  private turnTo: number | null = null;
  private turnHold = 0;
  /** How far a drag has asked the castle to turn since the last frame. */
  private dragged = 0;
  private held = new Set<string>();
  private drag: { id: number; x: number; y: number } | null = null;
  private sight: Sight;
  private hold = 0;

  constructor(scene: THREE.Scene, surface: HTMLElement) {
    this.sight = new Sight(scene);

    surface.addEventListener('pointerdown', e => { if (this.active) { this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY }; surface.setPointerCapture(e.pointerId); } });
    surface.addEventListener('pointermove', e => {
      if (!this.drag || this.drag.id !== e.pointerId || !this.active) return;
      // A drag right across the screen is half a turn, the same way round as the keys.
      const width = Math.min(innerWidth, 900);
      this.dragged += ((this.drag.x - e.clientX) * Math.PI) / width;
      this.tilt(((this.drag.y - e.clientY) * 0.55) / width);
      this.drag.x = e.clientX; this.drag.y = e.clientY;
    });
    for (const end of ['pointerup', 'pointercancel'] as const) surface.addEventListener(end, () => { this.drag = null; });
    addEventListener('keydown', e => { const key = keyName(e); if (KEYS[key] && this.active) { this.held.add(key); e.preventDefault(); } });
    addEventListener('keyup', e => this.held.delete(keyName(e)));
    addEventListener('blur', () => this.held.clear());
  }

  /** Gets ready for a new battle, or for coming back to one. */
  reset(pitch: number) { this.setActive(false); this.pitch = pitch; this.strong = false; this.spot = null; }

  get power() { return this.strong; }
  /** The next ball flies at three times the speed. The barrel tilts to suit, so that it still points at the same spot. */
  set power(on: boolean) {
    if (on === this.strong) return;
    this.strong = on;
    const { spot } = this, aim = spot && solveAim(spot.side, spot.pivot, spot.at, on ? POWER_SPEED : BALL_SPEED);
    if (aim) this.tilt(aim.pitch - this.pitch);
  }

  /** For the on-screen arrow buttons. */
  press(key: string, down: boolean) { if (down) this.held.add(key); else this.held.delete(key); }

  setActive(on: boolean) { this.active = on; this.turnTo = null; this.dragged = 0; if (!on) { this.drag = null; this.held.clear(); } }

  private tilt(by: number) {
    if (!by) return;
    this.pitch = straight(this.pitch + by).pitch;
    this.onChange(this.pitch);
  }

  update(dt: number, now: number, side: Side, castles: Castles, camera: THREE.Camera) {
    let turn = 0, y = 0;
    if (this.active) for (const k of this.held) { turn += KEYS[k]![0]; y += KEYS[k]![1]; }
    // Both start slowly for fine changes, then speed up while the key stays down.
    this.hold = y ? this.hold + dt : 0;
    this.turnHold = turn ? this.turnHold + dt : 0;
    this.tilt(Math.sign(y) * Math.min(0.32, 0.05 + this.hold * 0.25) * dt);
    const by = this.dragged + Math.sign(turn) * Math.min(KEY_TURN, 0.2 + this.turnHold * 1.5) * dt;
    this.dragged = 0;
    if (by) {
      // Never ask for more than the castle can reach by going the same way round.
      const at = castles.angles[1 - side]!;
      this.turnTo = clamp((this.turnTo ?? at) + by, at - 2.5, at + 2.5);
      this.onTurn(this.turnTo);
    }

    this.sight.hide();
    if (!this.active) return;
    const speed = this.power ? POWER_SPEED : BALL_SPEED, pivot = castles.pivot(side), dir = aimDirection(side, straight(this.pitch)), from = muzzle(pivot, dir);
    const enemy = (1 - side) as Side, lands = castles.landing(enemy, from, dir, speed), x = castleX(enemy);
    // A shot that flies far beyond the castle lands out of sight, so mark where it passes over instead.
    const over = !lands || Math.abs(lands.at.x) > OUT_OF_SIGHT;
    const spot = over ? { at: trajectoryPoint(from, dir, (x - from.x) / (dir.x * speed), speed), ground: false } : lands;
    this.spot = { side, pivot: { x: pivot.x, y: pivot.y, z: pivot.z }, at: spot.at };
    this.sight.show(spot.at, spot.ground, over, this.power, now, camera);
  }
}

const keyName = (e: KeyboardEvent) => (e.key.length === 1 ? e.key.toLowerCase() : e.key);
