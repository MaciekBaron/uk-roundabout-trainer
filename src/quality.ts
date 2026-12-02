import type * as THREE from 'three';

export type QualityMode = 'auto' | 'high' | 'performance';
export const QUALITY_MODES: QualityMode[] = ['auto', 'high', 'performance'];
export const QUALITY_LABEL: Record<QualityMode, string> = {
  auto: 'Auto (adjusts resolution)',
  high: 'High (native resolution)',
  performance: 'Performance (lower resolution)',
};

/** Max rendered pixels per mode. Cost scales with pixels, so 4K/5K screens are capped. */
const PIXEL_BUDGET: Record<QualityMode, number> = {
  // Auto starts at native (up to 4K) and only drops when frames are actually missed
  auto: 3840 * 2160,
  high: 3840 * 2160,
  performance: 1600 * 900,
};
const MIN_SCALE = 0.5;
const STORAGE_KEY = 'roundabout.quality';

/**
 * Picks the renderer's pixel ratio. In auto mode it also watches frame times and lowers the
 * resolution when frames are being missed, then creeps back up when there's headroom.
 */
export class Quality {
  mode: QualityMode;
  /** Dynamic multiplier on top of the budgeted ratio (auto mode only). */
  scale = 1;
  private ceiling = 1;
  private refresh = 1 / 60;
  private acc = 0;
  private frames = 0;
  private dts: number[] = [];
  private goodWindows = 0;
  private sinceDrop = 0;
  fps = 0;
  frameMs = 0;

  constructor(private renderer: THREE.WebGLRenderer, private onChange: () => void) {
    const saved = localStorage.getItem(STORAGE_KEY) as QualityMode | null;
    this.mode = saved && QUALITY_MODES.includes(saved) ? saved : 'auto';
  }

  setMode(mode: QualityMode) {
    this.mode = mode;
    this.scale = this.ceiling = 1;
    localStorage.setItem(STORAGE_KEY, mode);
    this.apply();
  }

  cycle() {
    this.setMode(QUALITY_MODES[(QUALITY_MODES.indexOf(this.mode) + 1) % QUALITY_MODES.length]);
  }

  get pixelRatio() {
    const css = innerWidth * innerHeight;
    const budgeted = Math.min(devicePixelRatio, 2, Math.sqrt(PIXEL_BUDGET[this.mode] / css));
    return budgeted * (this.mode === 'auto' ? this.scale : 1);
  }

  apply() {
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(innerWidth, innerHeight);
    this.onChange();
  }

  /** Call once per frame with the real (unscaled) frame time in seconds. */
  update(realDt: number) {
    if (realDt <= 0 || realDt > 0.1) return; // tab switches, debugger pauses
    this.acc += realDt;
    this.frames++;
    this.dts.push(realDt);
    if (this.acc < 1) return;

    const avg = this.acc / this.frames;
    this.fps = this.frames / this.acc;
    this.frameMs = avg * 1000;
    // Display refresh interval: a low percentile of frame times (single short frames are timer noise),
    // drifting up slowly in case the window moves to a different screen
    this.dts.sort((a, b) => a - b);
    const p10 = this.dts[Math.floor(this.dts.length * 0.1)];
    this.refresh = Math.min(Math.max(p10, 1 / 240), this.refresh * 1.02);
    this.acc = 0;
    this.frames = 0;
    this.dts = [];
    this.sinceDrop++;
    if (this.mode !== 'auto') return;

    // Missing frames, or simply below 45 fps whatever the screen
    const slow = avg > this.refresh * 1.35 || avg > 1 / 45;
    if (slow && this.scale > MIN_SCALE) {
      this.ceiling = this.scale;
      this.scale = Math.max(MIN_SCALE, this.scale * 0.85);
      this.goodWindows = 0;
      this.sinceDrop = 0;
      this.apply();
    } else if (avg < this.refresh * 1.12) {
      this.goodWindows++;
      // Let the ceiling recover slowly so it can retry a higher resolution later
      if (this.sinceDrop > 30) this.ceiling = Math.min(1, this.ceiling + 0.05);
      const limit = Math.min(1, this.ceiling - 0.01);
      if (this.goodWindows >= 4 && this.scale < limit) {
        this.scale = Math.min(limit, this.scale + 0.05);
        this.goodWindows = 0;
        this.apply();
      }
    } else this.goodWindows = 0;
  }
}
