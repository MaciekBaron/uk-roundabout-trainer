/** Keyboard state: per-frame presses (no auto-repeat), held keys and releases. */
export class Input {
  private pressed: string[] = [];
  private released: string[] = [];
  readonly held = new Map<string, number>();

  constructor() {
    window.addEventListener('keydown', (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
      if (e.repeat) return;
      this.pressed.push(e.code);
      this.held.set(e.code, 0);
    });
    window.addEventListener('keyup', (e) => {
      this.released.push(e.code);
      this.held.delete(e.code);
    });
    window.addEventListener('blur', () => this.held.clear());
  }

  /** Returns and clears this frame's presses and releases. */
  drain(dt: number): { pressed: string[]; released: string[] } {
    for (const [k, t] of this.held) this.held.set(k, t + dt);
    const out = { pressed: this.pressed, released: this.released };
    this.pressed = [];
    this.released = [];
    return out;
  }
}
