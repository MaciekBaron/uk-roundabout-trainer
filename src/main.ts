import * as THREE from 'three';
import { FIRST_ENTRY_LEN, SEP, START_D, ARM_LEN, EXIT_END_ALONG, GIVEWAY_ALONG } from './config';
import { Sfx } from './audio';
import { Grader, type Result } from './grader';
import { Hud, type Mode } from './hud';
import { Input } from './input';
import { Player } from './player';
import { buildRoundabout } from './roadBuilder';
import { Roundabout } from './roundabout';
import { setMaxAnisotropy } from './signs';
import { Traffic } from './traffic';
import { dir, randInt } from './util';
import type { Signal } from './vehicle';
import type { MirrorSide } from './cockpit';
import { World } from './world';
import { Quality, QUALITY_LABEL } from './quality';

const MIRROR_KEYS: Record<string, MirrorSide> = { KeyA: 'left', KeyS: 'centre', KeyD: 'right' };

class Game {
  readonly renderer: THREE.WebGLRenderer;
  readonly world = new World();
  readonly hud = new Hud();
  readonly input = new Input();
  readonly sfx = new Sfx();
  readonly traffic: Traffic;
  readonly grader: Grader;
  player!: Player;
  target!: Roundabout;
  mode: Mode = 'coach';
  time = 0;
  paused = true;
  /** Simulation speed multiplier (debug only). */
  timeScale = 1;
  started = false;
  results: Result[] = [];
  private blinkT = 0;
  private blinkOn = false;
  private timer = new THREE.Timer();
  readonly quality: Quality;
  private frameNo = 0;
  private showStats = false;

  constructor() {
    // Ask for the discrete GPU on dual-GPU machines
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.info.autoReset = false;
    this.quality = new Quality(this.renderer, () => this.updateCamera());
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    setMaxAnisotropy(this.renderer.capabilities.getMaxAnisotropy());
    document.querySelector('#app')!.appendChild(this.renderer.domElement);

    this.traffic = new Traffic(this.world.scene);
    this.grader = new Grader({
      fail: (m) => {
        this.hud.toast(m, 'bad');
        this.sfx.fault();
      },
      pass: (m) => {
        if (this.mode === 'coach') {
          this.hud.toast(m, 'good');
          this.sfx.good();
        }
      },
      info: (m) => this.hud.toast(m, 'info'),
      changed: () => this.hud.setChecklist(this.grader.items, this.mode === 'coach'),
    });

    this.setup();
    addEventListener('resize', () => this.resize());
    addEventListener('blur', () => this.started && this.pause(true));
    this.resize();
    this.showStart();
    this.renderer.setAnimationLoop(() => this.frame());
  }

  private setup() {
    const first = new Roundabout(new THREE.Vector3(0, 0, 0), 180, FIRST_ENTRY_LEN);
    buildRoundabout(first);
    this.world.scene.add(first.group);
    this.player = new Player(first);
    this.world.scene.add(this.player.root);
    this.player.events = {
      giveWay: () => this.onGiveWay(),
      ringEnter: () => {},
      exitStart: (arm) => this.onExitStart(arm),
      exitDone: () => this.onExitDone(),
      glance: (side) => {
        this.grader.onGlance(side);
        this.sfx.glance();
      },
    };
    this.player.placeApproach(first, 0, START_D, 0);
    this.player.speed = this.player.targetSpeed;
    this.player.update(0);
    this.target = first;
    this.traffic.populate(first, [this.player]);
    this.beginTarget(first);
  }

  private beginTarget(rb: Roundabout) {
    this.target = rb;
    this.grader.begin(rb, randInt(1, rb.arms.length - 1), this.time);
    this.hud.setDestination(this.grader.dest, this.grader.number);
  }

  private get all() {
    return [this.player, ...this.traffic.cars];
  }

  private onGiveWay() {
    const c = this.traffic.conflict(this.target, 0, this.all, 2.6, 8, this.player);
    this.grader.onGiveWay(this.player, c && this.player.speed > 0.3 ? c : null);
  }

  private onExitStart(arm: number) {
    this.grader.onExitStart(this.player, arm);
    const rb = this.player.rb;
    if (!rb.next) this.createNext(rb, arm);
  }

  private onExitDone() {
    const p = this.player;
    const rb = p.rb;
    const result = this.grader.finish();
    this.results.push(result);
    this.hud.showDebrief(result);
    if (result.failed === 0) this.sfx.chime();
    this.setSignal(null, false);
    p.placeApproach(rb.next!, 0, SEP - EXIT_END_ALONG - GIVEWAY_ALONG, 0);
    this.beginTarget(rb.next!);
  }

  private createNext(rb: Roundabout, arm: number) {
    const b = rb.arms[arm].bearing;
    const centre = rb.centre.clone().addScaledVector(dir(b), SEP);
    const next = new Roundabout(centre, b + 180, SEP - ARM_LEN);
    buildRoundabout(next);
    this.world.scene.add(next.group);
    rb.next = next;
    rb.linkArm = arm;
    next.prev = rb;
    if (rb.prev) {
      this.traffic.removeFor(rb.prev);
      rb.prev.dispose(this.world.scene);
      rb.prev = null;
    }
    this.traffic.populate(next, this.all);
  }

  private setSignal(sig: Signal, notify = true) {
    const p = this.player;
    const prev = p.signal;
    p.signal = sig;
    if (sig) {
      p.signalSince = this.time;
      this.blinkT = 0;
      this.blinkOn = true;
    }
    if (notify) this.grader.onSignal(p, prev);
  }

  private handleInput(dt: number) {
    const { pressed, released } = this.input.drain(dt);
    const p = this.player;
    for (const k of pressed) {
      if (k === 'KeyP' || k === 'Escape') return this.pause(!this.paused);
      if (k === 'KeyH') this.hud.toggleKeys();
      if (k === 'KeyF') this.showStats = !this.showStats;
      if (this.paused) continue;
      switch (k) {
        case 'ArrowUp':
        case 'KeyW':
          p.speedUp();
          break;
        case 'ArrowDown':
          p.slowDown();
          break;
        case 'ArrowLeft':
          this.requestLane('left');
          break;
        case 'ArrowRight':
          this.requestLane('right');
          break;
        case 'KeyQ':
          this.setSignal(p.signal === 'left' ? null : 'left');
          break;
        case 'KeyE':
          this.setSignal(p.signal === 'right' ? null : 'right');
          break;
      }
      if (MIRROR_KEYS[k]) p.startGlance(MIRROR_KEYS[k]);
    }
    for (const k of released) if (MIRROR_KEYS[k]) p.releaseGlance(MIRROR_KEYS[k]);
    if (this.paused) return;
    // Holding up/down keeps changing the set speed
    const hold = (code: string) => (this.input.held.get(code) ?? 0) > 0.35;
    if (hold('ArrowUp')) p.setTargetMph(p.targetMph + 12 * dt);
    if (hold('ArrowDown')) p.setTargetMph(p.targetMph - 15 * dt);
  }

  private requestLane(side: 'left' | 'right') {
    const p = this.player;
    if (p.changingLane) {
      // Queue the exit while still moving into the left lane
      if (p.seg === 'ring' && side === 'left' && p.lane === 0 && !p.exitIntent) {
        p.exitIntent = true;
        this.hud.toast('Taking the next exit', 'info');
      }
      return;
    }
    if (p.seg === 'approach') {
      const lane = side === 'left' ? 0 : 1;
      // Left lane, close to the line: commit to the first exit (it comes up quickly after joining)
      if (side === 'left' && p.lane === 0 && p.d < 60 && !p.exitIntent) {
        p.exitIntent = true;
        this.hud.toast('Taking the first exit', 'info');
        return;
      }
      if (p.lane === lane || p.d < 3) return;
      this.changeLane(lane, side);
    } else if (p.seg === 'ring') {
      if (side === 'left') {
        if (p.lane === 1) this.changeLane(0, side);
        else if (!p.exitIntent) {
          p.exitIntent = true;
          this.hud.toast('Taking the next exit', 'info');
        }
      } else if (p.exitIntent) {
        p.exitIntent = false;
        this.hud.toast('Staying on the roundabout', 'info');
      } else if (p.lane === 0) this.changeLane(1, side);
    } else if (p.seg === 'entry') {
      if (side === 'left' && p.lane === 0) {
        p.exitIntent = true;
        this.hud.toast('Taking the next exit', 'info');
      } else if (side === 'right') p.exitIntent = false;
    }
  }

  private changeLane(lane: number, side: 'left' | 'right') {
    const p = this.player;
    const blocked = !!this.traffic.laneBlocked(p, side);
    if (!p.startLaneChange(lane)) return;
    if (lane === 1) p.exitIntent = false;
    this.grader.onLaneChange(p, side, blocked);
  }

  pause(on: boolean) {
    if (!this.started) return;
    this.paused = on;
    if (on) this.showPause();
    else this.hud.hideOverlay();
  }

  private showStart() {
    this.hud.showOverlay(`
      <div class="card">
        <h1>Roundabout trainer</h1>
        <p>Build the <b>Mirror → Signal → Position → Speed → Look</b> habit for UK roundabouts.</p>
        <p>You’ll be told a destination. Read the map sign on the approach to work out which exit you need, then
        do the right checks at the right time. The car drives itself. You set the speed, choose lanes, glance at the mirrors and signal.</p>
        <ul>
          <li><b>Left</b> (1st exit, usually): mirrors (centre + left), signal left, left lane, keep signalling.</li>
          <li><b>Ahead</b>: centre mirror, no signal on approach, left lane. Signal left after passing the exit before yours.</li>
          <li><b>Right</b>: mirrors (centre + right), signal right, move to the right lane. After passing the exit before yours: mirrors, signal left, move left, exit.</li>
          <li>Always <b>give way to traffic from the right</b>. Mirrors only count if you actually glance at them.</li>
        </ul>
        <div class="keys-grid">
          <div><kbd>↑</kbd>/<kbd>↓</kbd> speed</div><div><kbd>←</kbd>/<kbd>→</kbd> lane · <kbd>←</kbd> on roundabout = take next exit</div>
          <div><kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd> left / centre / right mirror</div><div><kbd>Q</kbd> / <kbd>E</kbd> signal left / right</div>
        </div>
        <div class="buttons">
          <button data-mode="coach">Coach mode<small>Prompts and live checklist</small></button>
          <button data-mode="test">Test mode<small>No prompts, debrief only</small></button>
        </div>
      </div>`);
    document.querySelectorAll<HTMLButtonElement>('#overlay button[data-mode]').forEach((b) =>
      b.addEventListener('click', () => {
        this.mode = b.dataset.mode as Mode;
        this.sfx.init();
        this.started = true;
        this.paused = false;
        this.hud.hideOverlay();
        this.hud.setChecklist(this.grader.items, this.mode === 'coach');
        (document.activeElement as HTMLElement | null)?.blur();
      }),
    );
  }

  private showPause() {
    const r = this.results;
    const passed = r.reduce((a, x) => a + x.passed, 0);
    const failed = r.reduce((a, x) => a + x.failed, 0);
    const clean = r.filter((x) => x.failed === 0).length;
    const counts = new Map<string, number>();
    for (const x of r) for (const i of x.items) if (i.status === 'fail') counts.set(i.label, (counts.get(i.label) ?? 0) + 1);
    const worst = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 4);
    this.hud.showOverlay(`
      <div class="card">
        <h1>Paused</h1>
        <p>Roundabouts completed: <b>${r.length}</b> · clean runs: <b>${clean}</b> · checks passed: <b>${passed}/${passed + failed}</b></p>
        ${worst.length ? `<p>Most common faults:</p><ul>${worst.map(([l, n]) => `<li>${l} (${n}×)</li>`).join('')}</ul>` : ''}
        <div class="buttons">
          <button data-act="resume">Resume<small>or press P</small></button>
          <button data-act="mode">Switch to ${this.mode === 'coach' ? 'test' : 'coach'} mode<small>takes effect now</small></button>
          <button data-act="gfx">Graphics<small>${QUALITY_LABEL[this.quality.mode]}</small></button>
        </div>
        <p class="hint">Press <kbd>F</kbd> while driving to show frame rate and resolution.</p>
      </div>`);
    document.querySelector('#overlay [data-act="resume"]')!.addEventListener('click', () => this.pause(false));
    document.querySelector('#overlay [data-act="gfx"]')!.addEventListener('click', () => {
      this.quality.cycle();
      this.showPause();
    });
    document.querySelector('#overlay [data-act="mode"]')!.addEventListener('click', () => {
      this.mode = this.mode === 'coach' ? 'test' : 'coach';
      this.hud.setChecklist(this.grader.items, this.mode === 'coach');
      this.pause(false);
    });
  }

  private resize() {
    this.quality.apply();
  }

  private updateCamera() {
    if (!this.player) return;
    this.player.camera.aspect = innerWidth / innerHeight;
    this.player.camera.updateProjectionMatrix();
  }

  private frame() {
    this.timer.update();
    const realDt = this.timer.getDelta();
    this.quality.update(realDt);
    const dt = Math.min(0.05, realDt) * this.timeScale;
    this.frameNo++;
    this.renderer.info.reset();
    this.handleInput(dt);
    const p = this.player;
    if (!this.paused) {
      this.time += dt;
      this.grader.now = this.time;
      p.update(dt);
      this.traffic.update(dt, p, this.target);
      const hit = this.traffic.collision(p, this.time);
      if (hit) {
        p.speed = 0;
        p.targetSpeed = 0;
        hit.speed = 0;
        hit.ignorePlayer = 3;
        this.grader.onCollision();
      }
      this.grader.update(p);
      const hazards = this.traffic.longHazards(p);
      this.grader.updateLong(p, hazards, dt);
      this.hud.tick(dt);

      if (p.signal) {
        this.blinkT += dt;
        if (this.blinkT >= 0.38) {
          this.blinkT = 0;
          this.blinkOn = !this.blinkOn;
          this.sfx.tick(this.blinkOn);
        }
      }
      this.hud.setIndicators(p.signal, this.blinkOn);
      this.hud.setSpeed(p.mph, p.targetMph);
      this.hud.setGlance(p.glancing);
      const conflict = !!this.traffic.conflict(this.target, 0, this.all, 3, 10, p);
      this.hud.setCoach(this.mode === 'coach' && this.started ? this.grader.coach(p, conflict, hazards) : '');
      this.hud.setStatus(this.statusText());
    }
    this.world.follow(p.pos);
    this.renderer.shadowMap.needsUpdate = true;
    p.cockpit.renderMirrors(this.renderer, this.world.scene, this.frameNo, p.glancing, this.quality.mode === 'performance');
    this.renderer.render(this.world.scene, p.camera);
    if (this.showStats) {
      const c = this.renderer.domElement;
      const q = this.quality;
      this.hud.setStats(
        `${q.fps.toFixed(0)} fps · ${q.frameMs.toFixed(1)} ms<br>${c.width}×${c.height}${q.mode === 'auto' ? ` (${Math.round(q.scale * 100)}%)` : ''} · ${q.mode}<br>${this.renderer.info.render.calls} draw calls · ${this.traffic.cars.length} vehicles`,
      );
    } else this.hud.setStats('');
  }

  private statusText() {
    const p = this.player;
    const lane = p.seg === 'ring' ? (p.lane ? 'inner (right) lane' : 'outer (left) lane') : p.lane ? 'right lane' : 'left lane';
    const parts = [lane];
    if (p.seg === 'approach' && p.rb === this.target && p.d < 300) parts.push(`${Math.max(0, Math.round(p.d))} m to give way`);
    if (p.exitIntent) parts.push('<b>taking next exit</b>');
    return parts.join(' · ');
  }
}

const game = new Game();
// Handy for debugging in the console
if (import.meta.env.DEV) (window as unknown as { game: Game }).game = game;
