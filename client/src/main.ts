import * as THREE from 'three';
import './style.css';
import { CASTLE_X, type Side } from '../../shared/constants.ts';
import { aimDirection, facing, muzzle, straight, type Vec3 } from '../../shared/ballistics.ts';
import type { ServerMessage } from '../../shared/protocol.ts';
import { FIRST_BALL_ID, PIECES, outward } from '../../shared/castle.ts';
import { Aiming } from './aim.ts';
import { Sound } from './audio.ts';
import { CameraRig } from './camera.ts';
import { Castles, RENDER_DELAY } from './castles.ts';
import { edition } from './edition.ts';
import { Effects } from './effects.ts';
import { Smashes } from './smash.ts';
import { chalkDust } from './textures.ts';
import { UI } from './ui.ts';
import { World } from './world.ts';

const canvas = document.querySelector<HTMLCanvasElement>('#scene')!;
document.documentElement.style.setProperty('--dust', chalkDust());

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.9;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

const world = new World();
const castles = new Castles(world.scene);
const effects = new Effects(world.scene);
const smashes = new Smashes(castles, effects);
const rig = new CameraRig();
const aiming = new Aiming(world.scene, canvas);
const sound = new Sound();
const ui = new UI(document.querySelector<HTMLElement>('#ui')!);
const backend = edition.createBackend();
const insetCamera = new THREE.PerspectiveCamera(42, 1.5, 0.5, 400);

let side: Side = 0;
let inBattle = false;
let vsCpu = false;
let shotsFired = 0;
let hitTarget = false;
let power: [number, number] = [0, 0];
let firedLocally = false;
let insetUntil = 0;
let warnedShaft = 0;
/** What to say about a rematch, which can arrive before the results are on screen. */
let rematchNews: [string, boolean] | null = null;
let wasOpen = [false, false];
interface Timer { id: number; due: number; f: () => void }
const timers = new Set<Timer>();
/** The game's clock, which stops while the battle is paused. */
let frozenAt: number | null = null, lost = 0;
const seconds = () => (frozenAt ?? performance.now() / 1000) - lost;

/** Runs something later, unless the battle is over by then. */
function later(ms: number, f: () => void) {
  const timer = { id: 0, due: seconds() + ms / 1000, f };
  timers.add(timer);
  if (frozenAt === null) arm(timer);
}
function arm(t: Timer) { t.id = window.setTimeout(() => { timers.delete(t); t.f(); }, (t.due - seconds()) * 1000); }

let pausing: number[] = [];
function freeze(on: boolean) {
  if (on === (frozenAt !== null)) return;
  const now = performance.now() / 1000;
  if (on) { frozenAt = now; for (const t of timers) clearTimeout(t.id); }
  else { lost += now - frozenAt!; frozenAt = null; for (const t of timers) arm(t); }
}
/** Bodies are drawn a moment late, so stop late as well, and start late by the same amount. */
function pause(on: boolean) {
  ui.paused(on);
  sound.hush(on);
  pausing.push(window.setTimeout(() => freeze(on), RENDER_DELAY * 1000));
}
function endPause() {
  for (const t of pausing) clearTimeout(t);
  pausing = [];
  freeze(false);
  sound.hush(false);
}
/** Bodies are drawn a moment late, so hold events back to match. */
const synced = (f: () => void) => later(RENDER_DELAY * 1000, f);
function clearTimers() { for (const t of timers) clearTimeout(t.id); timers.clear(); }

function pan(at: Vec3) {
  const v = new THREE.Vector3(at.x, at.y, at.z).project(rig.camera);
  return Math.abs(v.z) > 1 ? 0 : v.x * 0.7;
}
const loudness = (at: Vec3) => Math.min(1, 16 / Math.max(16, rig.camera.position.distanceTo(at as THREE.Vector3)) + 0.25);

/** Takes a used invite code out of the address. */
const dropInvite = () => history.replaceState(null, '', location.pathname);

function toMenu(code = '') {
  clearTimers();
  endPause();
  inBattle = false;
  castles.reset();
  smashes.clear();
  aiming.setActive(false);
  rig.setMode('menu');
  ui.menu(code);
}

function shootEffects(shooter: Side, pos: Vec3, dir: Vec3, strong: boolean) {
  effects.muzzle(pos, dir, strong);
  castles.turrets[shooter].recoil = strong ? 1.5 : 1;
  const volume = shooter === side ? 1 : 0.55;
  if (strong) sound.bigBoom(volume, pan(pos)); else sound.boom(volume, pan(pos));
  if (shooter === side) effects.shake = strong ? 1.6 : 0.7;
}

ui.send = m => { sound.unlock(); backend.send(m); };
ui.onKey = () => sound.key();
ui.onNudge = (k, down) => aiming.press(k, down && aiming.active);
ui.onToggle = what => {
  sound.unlock();
  if (what === 'sound') sound.toggleSound(); else sound.toggleMusic();
  return what === 'sound' ? sound.soundOn : sound.musicOn;
};
ui.onLeave = () => { backend.send({ t: 'leave' }); dropInvite(); toMenu(); };
ui.onFire = () => {
  if (!aiming.active) return;
  turnWanted = null;
  backend.send({ t: 'fire', pitch: aiming.pitch });
  aiming.setActive(false);
  shotsFired++;
  // Bang at once; the ball itself appears when the battle confirms it.
  firedLocally = true;
  const dir = aimDirection(side, straight(aiming.pitch));
  shootEffects(side, muzzle(castles.pivot(side), dir), dir, power[side] > 0);
};
let lastAimSent = 0, lastTick = 0, lastTurnSent = 0, turnWanted: number | null = null;
const clack = () => { const now = seconds(); if (now - lastTick > 0.09) { lastTick = now; sound.tick(); } };
aiming.onTurn = angle => { turnWanted = angle; clack(); };
function sendTurn(now: number) {
  if (turnWanted === null || now - lastTurnSent < 0.08) return;
  lastTurnSent = now;
  backend.send({ t: 'turn', angle: turnWanted });
  turnWanted = null;
}
aiming.onChange = pitch => {
  rig.pitch = pitch;
  castles.turrets[side].aim = pitch;
  clack();
  const now = seconds();
  if (now - lastAimSent > 0.08) { lastAimSent = now; backend.send({ t: 'aim', pitch }); }
};

castles.onTrail = at => effects.trail(at);
castles.onThud = (at, speed, size) => {
  effects.dust(at, Math.min(2.4, size));
  sound.thud(Math.min(1, (speed / 14) * Math.min(1.4, size) * loudness(at)), pan(at));
  if (size > 2) effects.shake = 1.2;
};

const unit = (v: Vec3): Vec3 => { const n = Math.hypot(v.x, v.y, v.z); return { x: v.x / n, y: v.y / n, z: v.z / n }; };

function aimTip() {
  if (power[side] > 0) return 'Free power shot! It flies fast and hits hard. Make it count!';
  if (shotsFired === 0) return 'Turn their castle to pick a wall. Aim up or down, then fire!';
  if (castles.open.size && !hitTarget) return 'Turn their castle until a target faces you, then fire at it!';
  if (shotsFired === 1) return 'Break the walls to find the 4 targets round the tower!';
  return shotsFired < 4 ? 'Knock off a cone with a flag to get a free power shot!' : '';
}

function tellRematch(text: string, possible = true) {
  rematchNews = [text, possible];
  ui.rematchNote(text, possible);
}

if (edition.pausesWhenHidden) document.addEventListener('visibilitychange', () => { if (document.hidden && inBattle) backend.send({ t: 'pause', on: true }); });

const handlers: { [K in ServerMessage['t']]: (m: Extract<ServerMessage, { t: K }>) => void } = {
  waiting: m => ui.waiting(m.code),
  error: m => ui.error(m.message),
  start: m => {
    clearTimers();
    endPause();
    side = m.side; vsCpu = m.cpu; inBattle = true;
    shotsFired = 0; hitTarget = false; power = [0, 0]; firedLocally = false; insetUntil = 0; warnedShaft = 0; wasOpen = [false, false]; rematchNews = null;
    castles.reset();
    smashes.clear();
    castles.setGunner(side, false);
    castles.setGunner((1 - side) as Side, m.cpu);
    for (const s of [0, 1] as const) castles.turrets[s].aim = m.pitches[s];
    aiming.reset(m.pitches[side]);
    Object.assign(rig, { side, pitch: aiming.pitch, ball: null });
    const arriving = rig.mode === 'menu';
    rig.setMode('gun');
    if (arriving) rig.cut(castles);
    ui.start(side, m.names, m.cpu);
    dropInvite();
  },
  phase: m => {
    aiming.setActive(m.phase === 'aim');
    if (m.phase === 'countdown') {
      const ms = m.ms ?? 4000;
      [3, 2, 1].forEach(n => { if (ms > n * 1000 - 100) later(ms - n * 1000, () => { ui.count(String(n)); sound.beep(false); }); });
      later(ms, () => { ui.count('GO!'); sound.beep(true); });
      later(ms + 900, () => ui.count(''));
    } else if (m.phase === 'aim') {
      ui.hidePanel();
      rig.setMode('gun');
      // A short gap, so that a second tap on the answer cannot land on the fire button.
      later(400, () => { if (aiming.active) { ui.aiming(aimTip(), power[side] > 0); sound.ready(); } });
    } else if (m.phase === 'reload') {
      firedLocally = false;
      ui.hidePanel();
    } else if (m.phase === 'question') rig.setMode('home');
  },
  question: m => { ui.ask(m.q); rig.setMode('home'); },
  hint: m => ui.hint(m),
  result: m => { ui.result(m); if (m.correct) { sound.correct(m.streak); castles.turrets[side].cheer = 0.8; } else sound.wrong(); },
  aim: m => { if (m.side !== side) castles.turrets[m.side].aim = m.pitch; },
  power: m => {
    const gained = m.shots > power[m.side];
    power[m.side] = m.shots;
    castles.turrets[m.side].loaded = m.shots > 0;
    if (m.side === side) aiming.power = m.shots > 0;
    ui.power(m.side, m.shots);
    if (!gained) return;
    synced(() => {
      if (m.side === side) { sound.powerUp(); ui.toast('You knocked off a flag! Fire a free POWER SHOT now!', 1800); }
      else ui.toast('They knocked off your flag! They get a free power shot.', 4000);
    });
  },
  fired: m => {
    if (m.power) castles.heat(m.ball);
    if (m.side === side) {
      rig.ball = m.ball;
      if (!firedLocally) shootEffects(side, m.pos, unit(m.vel), m.power);
      later(250, () => { if (inBattle && rig.mode === 'gun') rig.setMode('ball'); });
      later(4200, () => { if (rig.mode === 'ball') rig.setMode('gun'); });
      return;
    }
    synced(() => shootEffects(m.side, m.pos, unit(m.vel), m.power));
    insetUntil = seconds() + 4;
  },
  hit: m => synced(() => {
    const piece = PIECES[m.piece]!, force = Math.min(1.8, m.speed / 30), away = { x: -facing(m.side) * 0.8, y: 0.45, z: 0 };
    if (piece.kind === 'shaft') {
      effects.sparks(m.pos, away);
      sound.clang(force * loudness(m.pos), pan(m.pos));
      if (m.side === side && piece.side !== side && force > 0.5 && seconds() - warnedShaft > 20) {
        warnedShaft = seconds();
        ui.toast('Clang! The tower only falls when all 4 targets are hit.');
      }
    } else {
      effects.impact(m.pos, away, force);
      sound.stone(force * loudness(m.pos), pan(m.pos));
      castles.scuff(m.piece);
    }
    if (piece.side === side) { if (m.side !== side) effects.shake = Math.max(effects.shake, force * 0.8); }
    else if (m.side === side && force > 0.4) castles.turrets[side].cheer = 1.2;
  }),
  land: m => synced(() => {
    if (m.water) { effects.splash(m.pos); sound.splash(loudness(m.pos), pan(m.pos)); }
    else { effects.dust(m.pos, 1.1); sound.thud(0.7 * loudness(m.pos), pan(m.pos)); }
  }),
  gone: m => synced(() => { for (const { id, at } of castles.remove(m.ids)) effects.dust(at, id >= FIRST_BALL_ID ? 0.5 : PIECES[id]!.kind === 'plinth' ? 2.4 : 0.9); for (const s of [0, 1] as const) ui.targets(s, castles.targetsLeft(s)); }),
  target: m => synced(() => {
    const mine = m.side !== side, goal = PIECES[m.piece]!, at = castles.worldOf(goal.id, goal);
    sound.bullseye(mine);
    sound.smash(mine ? 1 : 0.7, pan(at));
    effects.splinters(at);
    effects.confetti(at, 0.5);
    effects.shake = Math.max(effects.shake, 0.6);
    smashes.smash(goal.id);
    if (mine) {
      smashes.show(m);
      hitTarget = true;
      castles.turrets[side].cheer = 2;
    }
    const more = m.left === 1 ? '1 target' : `${m.left} targets`;
    if (!m.left) ui.toast(mine ? 'That was the last target! Down it comes!' : 'They hit your last target!');
    else ui.toast(mine ? `Bullseye! ${more} to go!` : `They hit one of your targets. You have ${m.left} left.`);
  }),
  collapse: m => synced(() => {
    const goal = PIECES[m.piece]!, out = outward(goal), spot = (across: number, y: number) => castles.worldOf(goal.id, { x: goal.x + out.x * 3.8 - out.z * across, y, z: goal.z + out.z * 3.8 + out.x * across });
    const middle = spot(0, 2);
    sound.rumble(m.side === side ? 1 : 0.8, pan(middle));
    for (const across of [-3.5, -1.2, 1.2, 3.5]) {
      effects.dust(spot(across, 3.8), 0.8);
      later(500, () => effects.dust(spot(across, 0.8), 1.8));
    }
    effects.shake = Math.max(effects.shake, m.side === side ? 1 : 0.5);
  }),
  walls: m => {
    ui.walls(m.walls);
    castles.open = new Set(m.open);
    const now = [0, 1].map(s => m.open.some(id => PIECES[id]!.side === s));
    if (now[1 - side] && !wasOpen[1 - side]) ui.toast('A target is showing! Turn their castle to face it!', 4500);
    else if (now[side] && !wasOpen[side]) ui.toast('Careful! One of your targets is showing.', 4000);
    wasOpen = wasOpen.map((was, i) => was || now[i]!);
  },
  away: m => ui.toast(m.away ? 'Your opponent lost their connection. Keep playing while they come back.' : 'Your opponent is back!', 4000),
  paused: m => pause(m.on),
  over: m => {
    ui.canPause(false);
    const won = m.winner === side, loser = (1 - m.winner) as Side;
    aiming.setActive(false);
    ui.hidePanel();
    castles.open.clear();
    rig.focusSide = m.reason === 'tower' ? loser : m.winner;
    rig.setMode('finale');
    castles.turrets[m.winner].cheer = 30;
    insetUntil = 0;
    later(1100, () => {
      if (won) sound.fanfare(); else sound.commiserate();
      if (won) for (let i = 0; i < 5; i++) later(i * 450, () => effects.confetti({ x: -facing(rig.focusSide) * CASTLE_X, y: 13, z: (i - 2) * 4 }));
    });
    later(m.reason === 'tower' ? 3600 : 800, () => {
      ui.results(won, m.reason, m.stats[side], m.stats[1 - side]!, vsCpu);
      if (rematchNews) ui.rematchNote(...rematchNews);
    });
  },
  rematch: m => tellRematch(m.side === side ? 'Waiting for your opponent to say yes…' : 'Your opponent wants a rematch!'),
  left: () => tellRematch('Your opponent has gone. Head back to the menu for another battle.', false),
};

function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  rig.resize(innerWidth, innerHeight);
}
/**
 * Trades sharpness for speed on slower tablets and laptops. If a step down does not help, something
 * else is setting the pace (a browser that caps the frame rate, say), so it is undone.
 */
const best = Math.min(devicePixelRatio, 2);
let quality = best, frames = 0, spent = 0, trial: { quality: number; ms: number } | null = null, settled = false;
function adapt(dt: number) {
  if (settled || dt > 0.2) return; // Long gaps mean the tab was in the background.
  spent += dt;
  if (++frames < 60) return;
  const ms = (spent / frames) * 1000;
  frames = 0; spent = 0;
  if (trial && ms > trial.ms * 0.88) { quality = trial.quality; settled = true; }
  else if (ms > 24 && quality > 0.6) { trial = { quality, ms }; quality *= 0.75; }
  else { trial = null; return; }
  renderer.setPixelRatio(quality);
  resize();
}

/** Draws the scene again inside one of the page's picture frames. */
function drawFramed(box: HTMLElement, camera: THREE.PerspectiveCamera) {
  // Measured from the page layout, as the frame may still be growing into place.
  const w = box.clientWidth, h = box.clientHeight, x = box.offsetLeft + box.clientLeft, y = innerHeight - (box.offsetTop + box.clientTop) - h;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setScissorTest(true);
  renderer.setScissor(x, y, w, h);
  renderer.setViewport(x, y, w, h);
  effects.setViewport(h * renderer.getPixelRatio(), camera.fov);
  renderer.shadowMap.autoUpdate = false;
  renderer.render(world.scene, camera);
  renderer.shadowMap.autoUpdate = true;
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, innerWidth, innerHeight);
}

/** Your last bullseye again, in slow motion from inside the wall. */
function drawCloseup(): boolean {
  const show = inBattle && smashes.replaying && innerWidth > 620;
  ui.closeup.classList.toggle('show', show);
  if (show) smashes.staged(() => drawFramed(ui.closeup, smashes.camera));
  return show;
}

/** A small picture of your own castle while a ball is on its way to it. During a question the main view shows it. */
function drawInset() {
  const box = ui.inset, show = inBattle && seconds() < insetUntil && rig.mode !== 'finale' && rig.mode !== 'home' && innerWidth > 620;
  box.classList.toggle('show', show);
  if (!show) return;
  const f = facing(side), c = -f * CASTLE_X;
  insetCamera.position.set(c + f * 21, 13, -f * 15);
  insetCamera.lookAt(c + f * 2, 4, 0);
  drawFramed(box, insetCamera);
}

let last = seconds();
function frame() {
  const now = seconds(), raw = now - last, dt = Math.min(0.05, raw);
  last = now;
  castles.update(now, dt);
  aiming.update(dt, now, side, castles, rig.camera);
  sendTurn(now);
  effects.update(dt);
  smashes.update(dt);
  world.update(now);
  rig.covered = ui.covered;
  rig.buttons = ui.buttons;
  rig.zoomed = aiming.active;
  rig.update(dt, now, castles, effects.shake, innerWidth, innerHeight);
  castles.fadeFlags(side, inBattle && (rig.mode === 'home' || rig.mode === 'gun') ? rig.camera.position : null, dt);
  effects.setViewport(innerHeight * renderer.getPixelRatio(), rig.camera.fov);
  renderer.render(world.scene, rig.camera);
  drawInset();
  if (!drawCloseup() && frozenAt === null) adapt(raw); // The replay is brief, so it should not lower the sharpness.
}

addEventListener('resize', resize);
addEventListener('pointerdown', () => sound.unlock(), { capture: true });
addEventListener('keydown', () => sound.unlock(), { capture: true });
renderer.setPixelRatio(quality);
resize();
ui.setTool('sound', sound.soundOn);
ui.setTool('music', sound.musicOn);
ui.menu();
rig.cut(castles);
backend.connect({
  onReady: resumed => { ui.lost(false); if (!resumed) toMenu(new URLSearchParams(location.search).get('join')?.slice(0, 4) ?? ''); },
  onMessage: m => {
    // Outside a battle, drop messages that were already on their way when the player left one.
    if (inBattle || ['waiting', 'error', 'start'].includes(m.t)) (handlers[m.t] as (m: ServerMessage) => void)(m);
  },
  onSnapshot: (tick, angles, bodies) => { if (inBattle) castles.snapshot(tick, angles, bodies, seconds()); },
  onLost: () => ui.lost(true),
});
renderer.setAnimationLoop(frame);
if (import.meta.env.DEV) Object.assign(window, { game: { castles, rig, aiming, renderer, ui, backend } });
