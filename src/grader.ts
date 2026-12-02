import {
  EXIT_MIRROR_WINDOW,
  EXIT_START_BEFORE,
  LANE_MIRROR_WINDOW,
  MAX_ENTRY_SPEED,
  MAX_RING_SPEED,
  MIN_EXIT_SIGNAL_TIME,
  MIRROR_WINDOW,
  MPH,
  SIGN_D,
  SIGNAL_DEADLINE_D,
  SOLID_LINE_D,
} from './config';
import type { MirrorSide } from './cockpit';
import type { Player } from './player';
import { Roundabout, type Category } from './roundabout';
import { ordinal } from './util';
import type { LongHazards } from './traffic';
import type { Signal, Vehicle } from './vehicle';

export type ItemStatus = 'pending' | 'pass' | 'fail' | 'skip';
export interface Item {
  id: string;
  label: string;
  status: ItemStatus;
  note: string;
}

export interface Result {
  number: number;
  dest: string;
  exit: number;
  cat: Category;
  items: Item[];
  passed: number;
  failed: number;
}

export interface GraderCallbacks {
  fail(msg: string): void;
  pass(msg: string): void;
  info(msg: string): void;
  changed(): void;
}

const KEY: Record<MirrorSide | 'sigLeft' | 'sigRight', string> = { left: 'A', centre: 'S', right: 'D', sigLeft: 'Q', sigRight: 'E' };
const sigKey = (s: 'left' | 'right') => (s === 'left' ? KEY.sigLeft : KEY.sigRight);

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

export const CAT_LABEL: Record<Category, string> = {
  left: 'turning left',
  ahead: 'going straight ahead',
  right: 'turning right',
};

/** Tracks one roundabout's worth of Mirror-Signal-Manoeuvre procedure and judges it. */
export class Grader {
  rb!: Roundabout;
  targetArm = 1;
  k = 1;
  cat: Category = 'left';
  number = 0;
  items: Item[] = [];
  now = 0;
  private glances: { side: MirrorSide; t: number }[] = [];
  private beganAt = 0;
  private laps = 0;
  private windowOpen = false;
  private signalOnInWindow = false;
  private alongsideT = 0;
  private closeT = 0;

  constructor(private cb: GraderCallbacks) {}

  get dest() {
    return this.rb.arms[this.targetArm].name;
  }
  get catSide(): 'left' | 'right' {
    return this.cat === 'right' ? 'right' : 'left';
  }
  get targetT() {
    return this.rb.arms[this.targetArm].T;
  }
  /** Travelled angle at which signalling left for the exit becomes correct. */
  private get windowMark() {
    const base = this.k === 1 ? 10 : this.rb.arms[this.k - 1].T - 20;
    return base + 360 * this.laps;
  }
  private get exitMark() {
    return this.targetT - EXIT_START_BEFORE + 360 * this.laps;
  }

  begin(rb: Roundabout, targetArm: number, now: number) {
    this.rb = rb;
    this.targetArm = targetArm;
    this.k = targetArm;
    this.cat = Roundabout.category(rb.arms[targetArm].T);
    this.number++;
    this.beganAt = now;
    this.laps = 0;
    this.windowOpen = false;
    this.signalOnInWindow = false;
    this.glances = this.glances.filter((g) => now - g.t < MIRROR_WINDOW);
    const side = this.catSide;
    const defs: [string, string][] = [];
    if (this.cat === 'ahead') {
      defs.push(['mirrorsApproach', 'Centre mirror check on approach'], ['noSignalApproach', 'No signal on approach']);
    } else {
      defs.push(['mirrorsSignal', `Mirrors (centre + ${side}) before signalling`], ['signalApproach', `Signal ${side} in good time`]);
    }
    defs.push(['lane', `Approach in the ${this.cat === 'right' ? 'right' : 'left'} lane`]);
    defs.push(['giveWay', 'Give way to traffic from the right'], ['speed', 'Safe speed on approach and on the roundabout']);
    if (this.cat === 'left') defs.push(['keepSignal', 'Keep signalling left until you exit']);
    if (this.cat === 'right') defs.push(['keepSignal', 'Keep signalling right until passing the exit before yours']);
    if (this.cat !== 'left') {
      defs.push(['mirrorsExitSignal', 'Mirrors (centre + left) before signalling to exit']);
      defs.push(['signalExit', this.k === 1 ? 'Signal left once on the roundabout' : 'Signal left after passing the exit before yours']);
    }
    defs.push(['exitMirror', 'Left mirror check before leaving'], ['exit', 'Take the correct exit']);
    defs.push(['laneDiscipline', 'Mirror + signal before every lane change'], ['longVehicles', 'Give long vehicles room']);
    defs.push(['safety', 'No collisions or unsafe moves']);
    this.items = defs.map(([id, label]) => ({ id, label, status: 'pending', note: '' }));
    this.cb.changed();
  }

  private item(id: string) {
    return this.items.find((i) => i.id === id);
  }

  private pass(id: string, note = '') {
    const it = this.item(id);
    if (!it || it.status !== 'pending') return;
    it.status = 'pass';
    it.note = note;
    this.cb.pass(it.label);
    this.cb.changed();
  }

  private fail(id: string, note: string) {
    const it = this.item(id);
    if (!it || it.status === 'fail') return;
    it.status = 'fail';
    it.note = note;
    this.cb.fail(note);
    this.cb.changed();
  }

  private status(id: string) {
    return this.item(id)?.status;
  }

  private recent(side: MirrorSide, window: number) {
    return this.glances.some((g) => g.side === side && this.now - g.t <= window);
  }

  private glancedSince(side: MirrorSide, t: number) {
    return this.glances.some((g) => g.side === side && g.t >= t);
  }

  private active(p: Player) {
    return p.rb === this.rb;
  }

  onGlance(side: MirrorSide) {
    this.glances.push({ side, t: this.now });
    if (this.glances.length > 40) this.glances.shift();
  }

  /** Mirrors to check before signalling towards `side`; empty if done. */
  private missingMirrors(side: 'left' | 'right', window = MIRROR_WINDOW): string[] {
    const miss: string[] = [];
    if (!this.recent('centre', window)) miss.push('centre');
    if (!this.recent(side, window)) miss.push(side);
    return miss;
  }

  onSignal(p: Player, prev: Signal) {
    if (!this.active(p)) return;
    const sig = p.signal;
    if (p.seg === 'approach') {
      if (!sig) return;
      if (this.cat === 'ahead') {
        this.fail('noSignalApproach', 'Going straight ahead: don’t signal on the approach');
        return;
      }
      if (sig !== this.catSide) {
        this.fail('signalApproach', `Wrong signal: you need to signal ${this.catSide} for ${this.dest}`);
        return;
      }
      const miss = this.missingMirrors(sig);
      if (miss.length === 0) this.pass('mirrorsSignal');
      else if (this.status('mirrorsSignal') === 'pending')
        this.fail('mirrorsSignal', `Signalled without checking the ${miss.join(' and ')} mirror${miss.length > 1 ? 's' : ''} first (Mirror → Signal)`);
      if (p.d >= SIGNAL_DEADLINE_D) this.pass('signalApproach');
      else this.fail('signalApproach', `Signalled ${sig} too late: only ${Math.round(p.d)} m from the give-way line`);
      return;
    }
    if (p.seg !== 'entry' && p.seg !== 'ring') return;
    const inWindow = p.seg === 'ring' ? p.travelled >= this.windowMark : this.k === 1;
    if (this.cat === 'left') {
      if (prev === 'left' && sig !== 'left') this.fail('keepSignal', 'Stopped signalling left before leaving the roundabout');
      if (sig === 'right') this.fail('keepSignal', 'Signalled right while turning left: that misleads other drivers');
      return;
    }
    if (this.cat === 'right' && prev === 'right' && sig !== 'right' && !inWindow) {
      this.fail('keepSignal', 'Stopped signalling right too early: keep it on until you pass the exit before yours');
    }
    if (sig === 'right' && this.cat === 'ahead') this.fail('signalExit', 'Signalled right while going ahead: that misleads other drivers');
    if (sig === 'left') {
      if (!inWindow) {
        this.fail('signalExit', 'Signalled left too early: others may think you’re taking an earlier exit');
      } else {
        this.signalOnInWindow = true;
        const miss = this.missingMirrors('left');
        if (miss.length === 0) this.pass('mirrorsExitSignal');
        else this.fail('mirrorsExitSignal', `Signalled to exit without checking the ${miss.join(' and ')} mirror${miss.length > 1 ? 's' : ''}`);
      }
    }
  }

  onLaneChange(p: Player, side: 'left' | 'right', blocked: boolean) {
    if (!this.active(p)) return;
    const problems: string[] = [];
    if (!this.recent(side, LANE_MIRROR_WINDOW)) problems.push(`checking the ${side} mirror`);
    if (p.signal !== side) problems.push(`signalling ${side}`);
    if (problems.length) this.fail('laneDiscipline', `Moved ${side} without ${problems.join(' or ')}`);
    if (blocked) this.fail('safety', `Moved ${side} into a lane with a vehicle in it: check mirrors and blind spot`);
    if (p.seg === 'approach' && p.d < SOLID_LINE_D) this.fail('lane', 'Changed lanes too late, across the solid line near the junction');
  }

  onGiveWay(p: Player, conflict: Vehicle | null) {
    if (!this.active(p)) return;
    const side = this.catSide;
    if (this.cat === 'ahead') {
      if (p.signal) this.fail('noSignalApproach', `Entered signalling ${p.signal} while going straight ahead`);
      else this.pass('noSignalApproach');
      if (this.glancedSince('centre', this.beganAt)) this.pass('mirrorsApproach');
      else this.fail('mirrorsApproach', 'No centre mirror check on the approach');
    } else {
      if (p.signal !== side) {
        const s = this.status('signalApproach');
        if (s === 'pending') this.fail('signalApproach', `Didn’t signal ${side} on the approach`);
        else if (s === 'pass') this.fail('signalApproach', `Your ${side} signal was off as you entered the roundabout`);
      }
      // Never signalled: the missing signal is already the fault
      const ms = this.item('mirrorsSignal');
      if (ms?.status === 'pending') ms.status = 'skip';
    }
    const want = this.cat === 'right' ? 1 : 0;
    if (p.lane !== want) this.fail('lane', `Entered from the ${p.lane ? 'right' : 'left'} lane: ${this.dest} needs the ${want ? 'right' : 'left'} lane`);
    else this.pass('lane');
    if (p.speed > MAX_ENTRY_SPEED) this.fail('speed', `Entered at ${Math.round(p.speed * MPH)} mph: slow down for the roundabout`);
    if (conflict?.long) {
      this.fail('giveWay', `Pulled out in front of a ${conflict.spec.kind}: give way to the right`);
      this.fail('longVehicles', `Long vehicles need extra time and room: wait for the ${conflict.spec.kind} to clear`);
    } else if (conflict) this.fail('giveWay', 'Pulled out in front of traffic on the roundabout: give way to the right');
    else this.pass('giveWay');
  }

  update(p: Player) {
    if (!this.active(p) || p.seg !== 'ring') return;
    if (p.speed > MAX_RING_SPEED) this.fail('speed', `Too fast on the roundabout (${Math.round(p.speed * MPH)} mph)`);
    const t = p.travelled;
    if (!this.windowOpen && t >= this.windowMark) {
      this.windowOpen = true;
      if (this.cat === 'right') {
        if (p.signal === 'right') this.pass('keepSignal');
        else this.fail('keepSignal', 'Not signalling right while going round to your exit');
      }
    }
    if (t >= this.exitMark + 1) {
      // Went past the exit; going round again is allowed
      this.laps++;
      this.windowOpen = false;
      if (this.signalOnInWindow && this.status('signalExit') !== 'fail') this.fail('signalExit', 'Signalled left and then didn’t take the exit');
      this.signalOnInWindow = false;
      this.cb.info(`Missed the exit for ${this.dest}. Go round again.`);
    }
  }

  /** Rule 187: don't sit alongside or tailgate long vehicles. */
  updateLong(p: Player, h: LongHazards, dt: number) {
    if (!this.active(p)) return;
    this.alongsideT = h.alongside ? this.alongsideT + dt : 0;
    if (this.alongsideT > 0.5 && h.alongside) {
      this.fail('longVehicles', `Drove alongside a ${h.alongside.spec.kind} on the roundabout: it may need both lanes, so hang back`);
    }
    const tooClose = h.ahead && p.speed > 2 && h.gap < Math.max(5, p.speed * 1.2);
    this.closeT = tooClose ? this.closeT + dt : 0;
    if (this.closeT > 1.5 && h.ahead) {
      this.fail('longVehicles', `Too close behind a ${h.ahead.spec.kind}: hang back so you can see past it and it has room to swing`);
    }
  }

  onExitStart(p: Player, arm: number) {
    if (!this.active(p)) return;
    if (arm === this.targetArm) this.pass('exit');
    else if (arm === 0) this.fail('exit', `Went back the way you came: ${this.dest} was the ${ordinal(this.k)} exit`);
    else this.fail('exit', `Took the ${ordinal(arm)} exit (${this.rb.arms[arm].name}): ${this.dest} was the ${ordinal(this.k)} exit`);

    if (this.recent('left', EXIT_MIRROR_WINDOW)) this.pass('exitMirror');
    else this.fail('exitMirror', 'No left mirror check before leaving: watch for cyclists on your left');

    if (this.cat === 'left') {
      if (p.signal === 'left') this.pass('keepSignal');
      else this.fail('keepSignal', 'Not signalling left as you left the roundabout');
      return;
    }
    if (p.signal !== 'left') this.fail('signalExit', 'Didn’t signal left to leave the roundabout');
    else if (this.now - p.signalSince < MIN_EXIT_SIGNAL_TIME) this.fail('signalExit', 'Signalled left too late: give others time to react');
    else this.pass('signalExit');
    const me = this.item('mirrorsExitSignal');
    if (me?.status === 'pending') {
      if (this.status('signalExit') === 'fail' && p.signal === 'left') me.status = 'skip';
      else this.fail('mirrorsExitSignal', 'No mirror check before signalling to exit');
    }
  }

  onCollision() {
    this.fail('safety', 'Collision! Watch your speed and the traffic around you');
  }

  finish(): Result {
    for (const it of this.items) {
      if (it.status !== 'pending') continue;
      it.status = ['speed', 'laneDiscipline', 'longVehicles', 'safety', 'giveWay'].includes(it.id) ? 'pass' : 'skip';
    }
    const passed = this.items.filter((i) => i.status === 'pass').length;
    const failed = this.items.filter((i) => i.status === 'fail').length;
    return { number: this.number, dest: this.dest, exit: this.k, cat: this.cat, items: this.items.map((i) => ({ ...i })), passed, failed };
  }

  /** Next thing a learner should do (coach mode). */
  coach(p: Player, conflict: boolean, hazards?: LongHazards): string {
    if (!this.active(p)) return '';
    const warn = hazards ? this.longWarning(p, hazards) : '';
    const text = this.coachStep(p, conflict);
    return warn ? `<span class="warn">⚠ ${warn}</span>${text ? '<br>' + text : ''}` : text;
  }

  private longWarning(p: Player, h: LongHazards): string {
    if (h.alongside) return `${cap(h.alongside.spec.kind)} alongside: drop back (<kbd>↓</kbd>). It may need both lanes.`;
    if (h.ahead && h.gap < 30) {
      const v = h.ahead;
      const odd = v.seg === 'approach' && v.signal === 'right' && v.lane === 0 ? ' It’s signalling right from the left lane, which long vehicles may do.' : '';
      return `${cap(v.spec.kind)} ahead: hang back and give it room.${odd}`;
    }
    return '';
  }

  private coachStep(p: Player, conflict: boolean): string {
    const exitInfo = `${this.dest} is the <b>${ordinal(this.k)} exit</b>, ${CAT_LABEL[this.cat]}.`;
    if (p.seg === 'approach') {
      if (p.d > SIGN_D + 25) return `Look out for the direction sign for <b>${this.dest}</b>.`;
      const step = this.approachStep(p, conflict);
      return `${exitInfo}<br>${step}`;
    }
    if (p.seg === 'entry' || p.seg === 'ring') return this.ringStep(p);
    return '';
  }

  private approachStep(p: Player, conflict: boolean): string {
    const side = this.catSide;
    if (this.cat === 'ahead') {
      if (p.signal) return `No signal when going ahead. Cancel it (${sigKey(p.signal)}).`;
      if (!this.glancedSince('centre', this.beganAt)) return `Check your centre mirror (<kbd>${KEY.centre}</kbd>).`;
      if (p.lane !== 0) return 'Move back to the left lane (<kbd>←</kbd>), with mirror and signal first.';
    } else {
      if (p.signal !== side) {
        const miss = this.missingMirrors(side);
        if (miss.length) return `Mirrors first: check the ${miss[0]} mirror (<kbd>${KEY[miss[0] as MirrorSide]}</kbd>).`;
        return `Now signal ${side} (<kbd>${sigKey(side)}</kbd>).`;
      }
      if (this.cat === 'right' && p.lane !== 1 && !p.changingLane) {
        if (!this.recent('right', LANE_MIRROR_WINDOW)) return 'Check the right mirror again before moving over (<kbd>D</kbd>).';
        return 'Move into the right lane (<kbd>→</kbd>).';
      }
      if (this.cat === 'left' && p.lane !== 0) return 'Move back to the left lane (<kbd>←</kbd>).';
    }
    if (p.d < 70 && p.speed > MAX_ENTRY_SPEED) return 'Slow down for the roundabout (<kbd>↓</kbd>).';
    if (this.k === 1 && !p.exitIntent && p.d < 60) return 'The 1st exit comes up quickly: press <kbd>←</kbd> now to take it.';
    if (p.d < 35) {
      if (conflict) return 'Traffic coming from the right: <b>give way</b> (<kbd>↓</kbd> to stop).';
      if (p.speed < 1) return 'Clear to the right: go (<kbd>↑</kbd>).';
      return 'Look right: if it’s clear, keep going.';
    }
    return 'Good. Hold your lane and speed.';
  }

  private ringStep(p: Player): string {
    const t = p.seg === 'ring' ? p.travelled : 0;
    const exitPrompt = p.exitIntent
      ? 'Leaving at the next exit…'
      : `Press <kbd>←</kbd> to take the next exit${this.nextExitIsTarget(p) ? ` (${this.dest})` : ''}.`;
    if (this.cat === 'left') {
      if (p.signal !== 'left') return 'Keep signalling left (<kbd>Q</kbd>).';
      if (p.lane !== 0) return 'Get back into the left lane (<kbd>←</kbd>).';
      if (!this.recent('left', EXIT_MIRROR_WINDOW)) return 'Check the left mirror before you leave (<kbd>A</kbd>).';
      return this.nextExitIsTarget(p) ? exitPrompt : 'Stay in lane.';
    }
    const inWindow = p.seg === 'ring' ? t >= this.windowMark : this.k === 1;
    if (!inWindow) {
      const prev = this.k > 1 ? `the ${ordinal(this.k - 1)} exit (${this.rb.arms[this.k - 1].name})` : 'the entry';
      const miss = this.missingMirrors('left');
      if (p.seg === 'ring' && t >= this.windowMark - 30 && miss.length) {
        return `Coming up to ${prev}. Get ready: check the ${miss[0]} mirror (<kbd>${KEY[miss[0] as MirrorSide]}</kbd>).`;
      }
      if (this.cat === 'right') return p.signal === 'right' ? `Keep signalling right in the right lane until you pass ${prev}.` : 'Signal right (<kbd>E</kbd>) until you pass the exit before yours.';
      return `Stay in the left lane. No signal until you pass ${prev}.`;
    }
    if (p.signal !== 'left') {
      const miss = this.missingMirrors('left');
      if (miss.length) return `Passing the exit before yours. Check the ${miss[0]} mirror (<kbd>${KEY[miss[0] as MirrorSide]}</kbd>).`;
      return 'Signal left to leave (<kbd>Q</kbd>).';
    }
    if (p.lane !== 0) {
      if (!this.recent('left', LANE_MIRROR_WINDOW)) return 'Check the left mirror before moving over (<kbd>A</kbd>).';
      return 'Move into the left lane (<kbd>←</kbd>).';
    }
    if (!this.recent('left', EXIT_MIRROR_WINDOW)) return 'Check the left mirror before you leave (<kbd>A</kbd>).';
    return exitPrompt;
  }

  /** True when the next exit the player will reach is their target. */
  private nextExitIsTarget(p: Player): boolean {
    if (p.seg !== 'ring') return this.k === 1;
    const t = p.travelled % 360;
    const marks = this.rb.arms.map((a) => ({ i: a.index, m: a.T - EXIT_START_BEFORE })).filter((x) => x.m > t).sort((a, b) => a.m - b.m);
    return marks[0]?.i === this.targetArm;
  }
}
