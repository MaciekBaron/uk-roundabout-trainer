import * as THREE from 'three';
import { MAX_SPEED_MPH, MPH, SPEED_STEP_MPH } from './config';
import { Cockpit, COCKPIT_LAYER, EYE, type MirrorSide } from './cockpit';
import type { Roundabout } from './roundabout';
import { clamp, DEG, norm360, smooth, yawToRotY } from './util';
import { Vehicle } from './vehicle';

export interface PlayerEvents {
  giveWay(): void;
  ringEnter(): void;
  exitStart(arm: number): void;
  exitDone(): void;
  glance(side: MirrorSide): void;
}

interface Glance {
  side: MirrorSide;
  phase: 'out' | 'hold' | 'back';
  t: number;
  hold: number;
  held: boolean;
  counted: boolean;
  from: THREE.Quaternion;
  to: THREE.Quaternion;
}

const UP = new THREE.Vector3(0, 1, 0);
const BASE_FOV = 58;
const lookQuat = (target: THREE.Vector3) =>
  new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(EYE, target, UP));

export class Player extends Vehicle {
  readonly root = new THREE.Object3D();
  readonly camera: THREE.PerspectiveCamera;
  readonly cockpit: Cockpit;
  targetSpeed = 30 / MPH;
  exitIntent = false;
  signalSince = 0;
  events!: PlayerEvents;
  private glance: Glance | null = null;
  private readonly forwardQ: THREE.Quaternion;
  private steer = 0;
  private lastYaw = 0;

  constructor(rb: Roundabout) {
    super(rb);
    this.camera = new THREE.PerspectiveCamera(BASE_FOV, 16 / 9, 0.1, 1500);
    this.camera.layers.enable(COCKPIT_LAYER);
    this.camera.position.copy(EYE);
    this.forwardQ = lookQuat(new THREE.Vector3(EYE.x, 0.95, -12));
    this.camera.quaternion.copy(this.forwardQ);
    this.root.add(this.camera);
    this.cockpit = new Cockpit(this.root);
  }

  get mph() {
    return this.speed * MPH;
  }

  get targetMph() {
    return this.targetSpeed * MPH;
  }

  setTargetMph(mph: number) {
    this.targetSpeed = clamp(mph, 0, MAX_SPEED_MPH) / MPH;
  }

  speedUp() {
    this.setTargetMph((Math.floor(this.targetMph / SPEED_STEP_MPH + 0.01) + 1) * SPEED_STEP_MPH);
  }

  slowDown() {
    this.setTargetMph((Math.ceil(this.targetMph / SPEED_STEP_MPH - 0.01) - 1) * SPEED_STEP_MPH);
  }

  protected chooseExit(_prev: number, now: number): number {
    // Allow leaving once a move into the left lane is mostly done
    if (!this.exitIntent || this.lane !== 0 || this.lcP < 0.6) return -1;
    for (const arm of this.rb.arms) {
      // Small grace past the exit's start so a slightly late command still takes it
      if (norm360(now - this.exitMark(arm.index)) < 8) return arm.index;
    }
    return -1;
  }

  protected onGiveWay() {
    this.events.giveWay();
  }
  protected onRingEnter() {
    this.events.ringEnter();
  }
  protected onExitStart(arm: number) {
    this.exitIntent = false;
    this.events.exitStart(arm);
  }
  protected onExitDone() {
    this.events.exitDone();
  }

  startGlance(side: MirrorSide) {
    const g = this.glance;
    if (g && g.side === side && g.phase !== 'back') {
      g.held = true;
      return;
    }
    this.glance = {
      side,
      phase: 'out',
      t: 0,
      hold: 0,
      held: true,
      counted: false,
      from: this.camera.quaternion.clone(),
      to: lookQuat(this.cockpit.anchor(side)),
    };
  }

  releaseGlance(side: MirrorSide) {
    if (this.glance?.side === side) this.glance.held = false;
  }

  get glancing(): MirrorSide | null {
    return this.glance && this.glance.phase !== 'back' ? this.glance.side : null;
  }

  update(dt: number) {
    const a = this.targetSpeed > this.speed ? 2.6 : -5.5;
    this.speed = a > 0 ? Math.min(this.targetSpeed, this.speed + a * dt) : Math.max(this.targetSpeed, this.speed + a * dt);
    this.step(dt);
    this.updateGlance(dt);

    // Steering wheel follows the yaw rate
    let dy = this.yaw - this.lastYaw;
    dy = ((dy + 540) % 360) - 180;
    this.lastYaw = this.yaw;
    const yawRate = dt > 0 ? (dy * DEG) / dt : 0;
    const target = clamp((yawRate * 2.7 * 15) / Math.max(this.speed, 2), -4, 4);
    this.steer += (target - this.steer) * Math.min(1, dt * 8);
    this.cockpit.wheel.rotation.z = -this.steer;

    this.root.position.copy(this.pos);
    this.root.rotation.y = yawToRotY(this.yaw);
  }

  private updateGlance(dt: number) {
    const g = this.glance;
    // Narrow the view while looking at a mirror so it's readable, like focusing on it
    const focus = g && g.phase !== 'back' ? (g.side === 'centre' ? 44 : 34) : BASE_FOV;
    const fov = this.camera.fov + (focus - this.camera.fov) * Math.min(1, dt * 10);
    if (Math.abs(fov - this.camera.fov) > 0.01) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
    if (!g) return;
    const cam = this.camera.quaternion;
    if (g.phase === 'out') {
      g.t = Math.min(1, g.t + dt / 0.2);
      cam.slerpQuaternions(g.from, g.to, smooth(g.t));
      if (g.t >= 1) g.phase = 'hold';
    } else if (g.phase === 'hold') {
      g.hold += dt;
      cam.copy(g.to);
      if (!g.counted && g.hold >= 0.15) {
        g.counted = true;
        this.events.glance(g.side);
      }
      if (!g.held && g.hold >= 0.4) {
        g.phase = 'back';
        g.t = 0;
      }
    } else {
      g.t = Math.min(1, g.t + dt / 0.22);
      cam.slerpQuaternions(g.to, this.forwardQ, smooth(g.t));
      if (g.t >= 1) this.glance = null;
    }
  }
}
