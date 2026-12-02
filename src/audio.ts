/** Tiny WebAudio sound effects, no assets needed. */
export class Sfx {
  private ctx: AudioContext | null = null;
  muted = false;

  init() {
    if (!this.ctx) this.ctx = new AudioContext();
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  private tone(freq: number, dur: number, type: OscillatorType, vol: number, endFreq = freq, delay = 0) {
    const ctx = this.ctx;
    if (!ctx || this.muted) return;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(endFreq, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(ctx.destination);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  tick(on: boolean) {
    this.tone(on ? 1900 : 1500, 0.025, 'square', 0.04);
  }
  fault() {
    this.tone(330, 0.16, 'sawtooth', 0.07, 220);
    this.tone(220, 0.22, 'sawtooth', 0.07, 150, 0.15);
  }
  good() {
    this.tone(880, 0.09, 'sine', 0.05, 1320);
  }
  glance() {
    this.tone(500, 0.05, 'triangle', 0.025, 650);
  }
  chime() {
    this.tone(660, 0.15, 'sine', 0.07);
    this.tone(990, 0.25, 'sine', 0.07, 990, 0.12);
  }
}
