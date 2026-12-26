import { seeded } from './textures.ts';

/** Every sound is synthesised here with the Web Audio API; there are no audio files. */
export class Sound {
  private ctx: AudioContext | null = null;
  private fx!: GainNode;
  private musicBus!: GainNode;
  private noise!: AudioBuffer;
  private strings = new Map<number, AudioBuffer>();
  private nextBar = 0;
  private bar = 0;
  private hushed = false;
  soundOn = localStorage.getItem('sound') !== 'off';
  musicOn = localStorage.getItem('music') !== 'off';

  /** Browsers only allow sound after a tap or key press, so call this from one. */
  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') void this.ctx.resume(); return; }
    const ctx = (this.ctx = new AudioContext());
    const out = ctx.createDynamicsCompressor();
    out.threshold.value = -14; out.ratio.value = 5;
    out.connect(ctx.destination);
    this.fx = ctx.createGain(); this.fx.connect(out);
    this.musicBus = ctx.createGain(); this.musicBus.connect(out);
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.applyVolume();
    this.wind();
    this.nextBar = ctx.currentTime + 0.4;
    setInterval(() => this.schedule(), 200);
  }

  /** Silent while the battle is paused. */
  hush(on: boolean) { this.hushed = on; this.applyVolume(); }
  toggleSound() { this.soundOn = !this.soundOn; localStorage.setItem('sound', this.soundOn ? 'on' : 'off'); this.applyVolume(); }
  toggleMusic() { this.musicOn = !this.musicOn; localStorage.setItem('music', this.musicOn ? 'on' : 'off'); this.applyVolume(); }
  private applyVolume() {
    if (!this.ctx) return;
    this.fx.gain.setTargetAtTime(this.soundOn && !this.hushed ? 0.9 : 0, this.ctx.currentTime, 0.03);
    this.musicBus.gain.setTargetAtTime(this.musicOn && !this.hushed ? 0.2 : 0, this.ctx.currentTime, 0.1);
  }

  private envelope(peak: number, attack: number, decay: number, pan = 0, at = 0): { node: GainNode; t: number } {
    const ctx = this.ctx!, t = ctx.currentTime + at, g = ctx.createGain(), p = ctx.createStereoPanner();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    p.pan.value = Math.max(-0.9, Math.min(0.9, pan));
    g.connect(p).connect(this.fx);
    return { node: g, t };
  }
  private tone(type: OscillatorType, from: number, to: number, peak: number, attack: number, decay: number, at = 0, pan = 0) {
    if (!this.ctx) return;
    const { node, t } = this.envelope(peak, attack, decay, pan, at), o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(from, t);
    o.frequency.exponentialRampToValueAtTime(to, t + attack + decay);
    o.connect(node); o.start(t); o.stop(t + attack + decay + 0.05);
  }
  private hiss(type: BiquadFilterType, from: number, to: number, q: number, peak: number, attack: number, decay: number, at = 0, pan = 0) {
    if (!this.ctx) return;
    const { node, t } = this.envelope(peak, attack, decay, pan, at), s = this.ctx.createBufferSource(), f = this.ctx.createBiquadFilter();
    s.buffer = this.noise;
    f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(from, t);
    f.frequency.exponentialRampToValueAtTime(to, t + attack + decay);
    s.connect(f).connect(node);
    s.start(t, Math.random()); s.stop(t + attack + decay + 0.05);
  }

  boom(volume: number, pan = 0) {
    this.tone('sine', 130, 32, 1.0 * volume, 0.004, 0.6, 0, pan);
    this.hiss('lowpass', 2600, 120, 0.7, 0.9 * volume, 0.003, 0.5, 0, pan);
    this.hiss('lowpass', 420, 70, 0.7, 0.35 * volume, 0.06, 1.5, 0.05, pan);
  }
  /** A power shot: a sharp crack, a much deeper and longer boom, then echoes rolling round the valley. */
  bigBoom(volume: number, pan = 0) {
    this.hiss('highpass', 1800, 700, 0.7, 0.8 * volume, 0.001, 0.09, 0, pan);
    this.tone('sine', 105, 23, 1.6 * volume, 0.004, 1.5, 0, pan);
    this.tone('triangle', 210, 34, 0.8 * volume, 0.003, 0.7, 0, pan);
    this.hiss('lowpass', 3600, 90, 0.8, 1.4 * volume, 0.003, 1.0, 0, pan);
    this.hiss('lowpass', 380, 45, 0.7, 0.8 * volume, 0.08, 3.2, 0.06, pan);
    [0.42, 0.8, 1.25].forEach((at, i) => {
      const level = (0.42 * volume) / (i + 1), side = i % 2 ? 0.7 : -0.7;
      this.tone('sine', 80, 28, level, 0.02, 0.7, at, side);
      this.hiss('lowpass', 900, 90, 0.7, level, 0.03, 0.8, at, side);
    });
  }
  powerUp() {
    this.tone('sawtooth', 110, 880, 0.12, 0.05, 0.5);
    [659, 880, 1319].forEach((f, i) => this.tone('triangle', f, f, 0.26, 0.005, 0.35, 0.28 + i * 0.08));
  }
  stone(volume: number, pan = 0) {
    this.tone('triangle', 170 + Math.random() * 60, 52, 0.7 * volume, 0.002, 0.2, 0, pan);
    this.hiss('bandpass', 1500 + Math.random() * 700, 320, 0.9, 0.8 * volume, 0.002, 0.24, 0, pan);
    for (let i = 0; i < 4; i++) this.hiss('bandpass', 1700 + Math.random() * 1800, 900, 5, 0.22 * volume, 0.002, 0.05, 0.08 + Math.random() * 0.35, pan);
  }
  thud(volume: number, pan = 0) {
    this.tone('sine', 95 + Math.random() * 30, 40, 0.6 * volume, 0.003, 0.22, 0, pan);
    this.hiss('lowpass', 900, 180, 0.8, 0.4 * volume, 0.002, 0.18, 0, pan);
  }
  clang(volume: number, pan = 0) {
    for (const [ratio, level] of [[1, 0.4], [2.76, 0.25], [5.4, 0.14], [8.9, 0.07]] as const) this.tone('sine', 215 * ratio, 212 * ratio, level * volume, 0.002, 1.3 / Math.sqrt(ratio), 0, pan);
    this.hiss('highpass', 3000, 2000, 0.7, 0.3 * volume, 0.001, 0.06, 0, pan);
  }
  /** A target struck: a bright bell for your own shot, a dull one when it is your castle. */
  bullseye(mine: boolean) {
    const f = mine ? 988 : 330;
    for (const [ratio, level, decay] of [[1, 0.4, 1.2], [2.4, 0.18, 0.7], [4.1, 0.1, 0.4]] as const) this.tone('sine', f * ratio, f * ratio, level, 0.002, decay);
    if (mine) [1175, 1480, 1976].forEach((n, i) => this.tone('triangle', n, n, 0.2, 0.004, 0.25, 0.12 + i * 0.08));
    this.hiss('bandpass', 900, 300, 1, 0.6, 0.002, 0.2);
  }
  /** Wood splintering: a hard crack, then snaps and bits of plank clattering down. */
  smash(volume: number, pan = 0) {
    this.hiss('highpass', 2400, 900, 0.7, 0.8 * volume, 0.001, 0.07, 0, pan);
    this.tone('triangle', 240, 70, 0.8 * volume, 0.002, 0.16, 0, pan);
    for (let i = 0; i < 6; i++) this.hiss('bandpass', 1400 + Math.random() * 2200, 700, 4, 0.7 * volume, 0.001, 0.05, 0.02 + Math.random() * 0.16, pan);
    for (let i = 0; i < 8; i++) {
      const f = 260 + Math.random() * 420, at = 0.45 + Math.random() * 1.1;
      this.tone('triangle', f, f * 0.8, 0.22 * volume, 0.001, 0.07, at, pan);
      this.hiss('bandpass', f * 4, f * 3, 3, 0.14 * volume, 0.001, 0.04, at, pan);
    }
  }
  /** A whole wall coming down: a low growl as it trembles, then a heavy crash of stone. */
  rumble(volume: number, pan = 0) {
    this.hiss('lowpass', 160, 320, 0.8, 0.8 * volume, 0.35, 0.5, 0, pan);
    this.hiss('lowpass', 1300, 80, 0.7, 0.9 * volume, 0.08, 1.8, 0.65, pan);
    this.tone('sine', 70, 28, 0.9 * volume, 0.03, 1.3, 0.75, pan);
    for (let i = 0; i < 10; i++) this.hiss('bandpass', 500 + Math.random() * 1300, 300, 3, 0.35 * volume, 0.002, 0.12, 0.7 + Math.random() * 1.1, pan);
  }
  splash(volume: number, pan = 0) {
    this.hiss('bandpass', 700, 2200, 0.8, 0.7 * volume, 0.02, 0.6, 0, pan);
    this.tone('sine', 260, 90, 0.3 * volume, 0.01, 0.25, 0.03, pan);
  }
  key() { this.tone('triangle', 620, 480, 0.12, 0.002, 0.06); }
  tick() { this.tone('square', 1500, 1100, 0.025, 0.001, 0.03); }
  ready() { this.tone('triangle', 330, 330, 0.2, 0.005, 0.14); this.tone('triangle', 440, 440, 0.2, 0.005, 0.2, 0.1); }
  correct(streak: number) {
    const lift = 2 ** (Math.min(streak, 6) / 12);
    [523, 659, 784, 1047].forEach((f, i) => { this.tone('triangle', f * lift, f * lift, 0.28, 0.005, 0.28, i * 0.07); this.tone('sine', f * 2 * lift, f * 2 * lift, 0.07, 0.005, 0.2, i * 0.07); });
  }
  wrong() { this.tone('triangle', 294, 290, 0.24, 0.01, 0.2); this.tone('triangle', 233, 228, 0.24, 0.01, 0.34, 0.17); }
  beep(last: boolean) { this.tone('triangle', last ? 880 : 440, last ? 880 : 440, 0.35, 0.005, last ? 0.6 : 0.18); }
  fanfare() {
    ([[392, 0, 0.14], [392, 0.15, 0.14], [392, 0.3, 0.14], [523, 0.45, 0.4], [659, 0.87, 0.4], [784, 1.3, 1.1]] as const).forEach(([f, at, len]) => {
      for (const [r, v] of [[1, 0.17], [1.5, 0.07], [2, 0.06]] as const) this.tone('sawtooth', f * r, f * r, v * 0.7, 0.02, len, at);
    });
  }
  commiserate() { ([[392, 0], [370, 0.28], [349, 0.56], [330, 0.84]] as const).forEach(([f, at]) => this.tone('triangle', f, f * 0.98, 0.25, 0.02, at > 0.8 ? 0.9 : 0.28, at)); }

  private wind() {
    const ctx = this.ctx!, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(), lfo = ctx.createOscillator(), depth = ctx.createGain();
    s.buffer = this.noise; s.loop = true;
    f.type = 'bandpass'; f.frequency.value = 420; f.Q.value = 0.6;
    g.gain.value = 0.022; lfo.frequency.value = 0.11; depth.gain.value = 0.012;
    lfo.connect(depth).connect(g.gain);
    s.connect(f).connect(g).connect(this.fx);
    s.start(); lfo.start();
  }

  /** A plucked string by the Karplus-Strong method: a burst of noise smoothed round a short loop. */
  private pluck(midi: number): AudioBuffer {
    let buffer = this.strings.get(midi);
    if (!buffer) {
      const rate = this.ctx!.sampleRate, period = Math.round(rate / (440 * 2 ** ((midi - 69) / 12)));
      buffer = this.ctx!.createBuffer(1, rate * 1.8, rate);
      const d = buffer.getChannelData(0), r = seeded(midi);
      for (let i = 0; i < period; i++) d[i] = r() * 2 - 1;
      for (let i = period; i < d.length; i++) d[i] = 0.4975 * (d[i - period]! + d[i - period + 1]!);
      this.strings.set(midi, buffer);
    }
    return buffer;
  }

  /** A gentle lute tune in D dorian, written a bar at a time. */
  private schedule() {
    const ctx = this.ctx!;
    if (ctx.currentTime > this.nextBar + 1) this.nextBar = ctx.currentTime + 0.1;
    if (ctx.currentTime < this.nextBar - 0.5) return;
    const beat = 0.34, chords = [[50, 57, 62, 65], [48, 55, 60, 64], [50, 57, 62, 65], [45, 57, 60, 64], [53, 60, 65, 69], [48, 55, 60, 64], [45, 57, 60, 64], [50, 57, 62, 65]];
    const tune = [[74, 0, 72, 69, 72, 0], [67, 0, 69, 72, 0, 0], [74, 0, 77, 76, 74, 0], [69, 0, 0, 0, 72, 0], [77, 0, 76, 74, 72, 0], [76, 0, 72, 67, 0, 0], [69, 72, 74, 76, 72, 0], [74, 0, 0, 0, 0, 0]];
    const chord = chords[this.bar % 8]!, melody = tune[this.bar % 8]!, rest = Math.floor(this.bar / 8) % 3 === 2;
    const play = (midi: number, at: number, level: number, pan: number) => {
      const s = ctx.createBufferSource(), g = ctx.createGain(), p = ctx.createStereoPanner();
      s.buffer = this.pluck(midi); g.gain.value = level; p.pan.value = pan;
      s.connect(g).connect(p).connect(this.musicBus);
      s.start(at);
    };
    [0, 2, 1, 3, 2, 1].forEach((n, i) => play(chord[n]!, this.nextBar + i * beat, i ? 0.42 : 0.65, -0.25));
    if (!rest) melody.forEach((n, i) => { if (n) play(n, this.nextBar + i * beat, 0.6, 0.25); });
    this.nextBar += beat * 6;
    this.bar++;
  }
}
