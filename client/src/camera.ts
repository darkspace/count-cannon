import * as THREE from 'three';
import { CASTLE_X, type Side } from '../../shared/constants.ts';
import { aimDirection, facing, straight } from '../../shared/ballistics.ts';
import type { Castles } from './castles.ts';

export type Shot = 'menu' | 'home' | 'gun' | 'ball' | 'finale';

/** Moves the camera between its set pieces: behind the player's whole castle, behind the cannon, following a ball, and circling the ruins. */
export class CameraRig {
  readonly camera = new THREE.PerspectiveCamera(50, 1, 0.3, 600);
  mode: Shot = 'menu';
  side: Side = 0;
  /** How far the player's barrel tilts. */
  pitch = 0;
  ball: number | null = null;
  focusSide: Side = 1;
  /** Pixels of the screen's bottom edge that a panel covers; the view slides up to stay clear of it. */
  covered = 0;
  /** Pixels from the top of the screen to the bottom of the round buttons. */
  buttons = 0;
  /** Leans in on the enemy castle while aiming. */
  zoomed = false;
  private coveredNow = 0;
  private pos = new THREE.Vector3(0, 24, 60);
  private look = new THREE.Vector3(0, 3, 0);
  private lastBall = new THREE.Vector3();
  private modeAge = 0;
  private calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

  setMode(mode: Shot) {
    if (mode !== this.mode) { this.mode = mode; this.modeAge = 0; }
  }

  resize(w: number, h: number) {
    const aspect = w / h;
    this.camera.aspect = aspect;
    // Hold the sideways view on tall screens, so both corner towers stay visible on a phone.
    const vertical = 46, minHorizontal = 44;
    const needed = (2 * Math.atan(Math.tan((minHorizontal * Math.PI) / 360) / aspect) * 180) / Math.PI;
    this.camera.fov = Math.min(80, Math.max(vertical, needed));
    this.camera.updateProjectionMatrix();
  }

  update(dt: number, now: number, castles: Castles, shake: number, w: number, h: number) {
    this.modeAge += dt;
    const f = facing(this.side);
    const wantPos = new THREE.Vector3(), wantLook = new THREE.Vector3();
    let speed = 4;
    if (this.mode === 'menu') {
      const a = now * (this.calm ? 0.01 : 0.045);
      wantPos.set(Math.sin(a) * 52, 19 + Math.sin(now * 0.13) * 3, Math.cos(a) * 52);
      wantLook.set(0, 3, 0);
      speed = 1.5;
    } else if (this.mode === 'finale') {
      const a = now * 0.22, c = -facing(this.focusSide) * CASTLE_X;
      wantPos.set(c + Math.sin(a) * 25, 13, Math.cos(a) * 25);
      wantLook.set(c, 4, 0);
      speed = 1.6;
    } else if (this.mode === 'home') {
      // Behind the player's whole castle, high enough for the distant one to show above their tower.
      // The less room there is above the question, the further back it goes.
      const c = -f * CASTLE_X, focal = h / 2 / Math.tan((this.camera.fov * Math.PI) / 360), room = Math.max(1, h - this.covered - this.buttons) / focal;
      const back = Math.min(1.5, Math.max(1, 0.62 / room)), away = 21.3 * back, high = 15.7 + (back - 1) * 5.3;
      wantPos.set(c - f * away, high, 0);
      // Tilt so that the top of the distant castle stays just below the buttons.
      const slope = Math.min(0.325, (high - 12) / (away + 2 * CASTLE_X) + room / 2);
      wantLook.set(c + f * 20, high - (away + 20) * slope, 0);
      speed = this.calm ? 2 : 3;
    } else {
      const pivot = castles.pivot(this.side), dir = aimDirection(this.side, straight(0));
      wantPos.copy(pivot).addScaledVector(dir as THREE.Vector3, -7.2);
      wantPos.y += 3.1;
      wantLook.copy(pivot).addScaledVector(aimDirection(this.side, { yaw: 0, pitch: this.pitch * 0.55 - 0.1 }) as THREE.Vector3, 40);
      speed = 7;
      const ball = this.ball === null ? undefined : castles.ballPosition(this.ball);
      if (ball) this.lastBall.copy(ball);
      if (this.mode === 'ball') {
        // Chase the shot, then watch the wall from close by.
        if (this.modeAge < 0.3 && !ball) this.lastBall.copy(pivot).addScaledVector(dir as THREE.Vector3, 6);
        const reach = Math.min(13, Math.max(-20, this.lastBall.x * f - 19));
        wantPos.set(f * reach, 9.5, f * 7 + this.lastBall.z * 0.35);
        wantLook.set(f * Math.min(CASTLE_X, this.lastBall.x * f + 2), Math.max(2.5, this.lastBall.y * 0.7), this.lastBall.z * 0.6);
        speed = this.calm ? 2 : 3.4;
      }
    }
    const k = 1 - Math.exp(-speed * dt);
    this.pos.lerp(wantPos, k);
    this.look.lerp(wantLook, k);
    this.camera.position.copy(this.pos);
    if (shake > 0.01 && !this.calm) {
      this.camera.position.x += Math.sin(now * 71) * shake * 0.3;
      this.camera.position.y += Math.sin(now * 93 + 1) * shake * 0.3;
    }
    this.camera.lookAt(this.look);
    // Both castles have to fit between the round buttons and the question.
    const above = this.mode === 'home' ? this.buttons : 0;
    this.coveredNow += (this.covered - above - this.coveredNow) * (1 - Math.exp(-7 * dt));
    this.camera.zoom += ((this.zoomed ? 1.32 : 1) - this.camera.zoom) * (1 - Math.exp(-5 * dt));
    this.camera.setViewOffset(w, h, 0, this.coveredNow * 0.5, w, h);
  }

  /** Jumps straight to the wanted view, for the start of a battle. */
  cut(castles: Castles) { this.update(100, 0, castles, 0, innerWidth, innerHeight); }
}
