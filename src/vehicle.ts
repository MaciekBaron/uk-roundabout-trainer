import * as THREE from 'three';
import {
  ENTRY_JOIN,
  EXIT_END_ALONG,
  EXIT_START_BEFORE,
  GIVEWAY_ALONG as GW,
  LANE_LAT,
  RING_DIVIDER_R,
  RING_LANE_R,
} from './config';
import type { Roundabout } from './roundabout';
import { bearingOf, clamp, crossed, DEG, dir, lerp, smooth } from './util';

export type Seg = 'approach' | 'entry' | 'ring' | 'exit' | 'depart';
export type Signal = 'left' | 'right' | null;

const tmp = new THREE.Vector3();
const tmpF = new THREE.Vector3();
const tmpU = new THREE.Vector3();
const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();

/**
 * Body shape. `pos` is the front axle (cars: the centre). Long vehicles have a pivot (rear axle for a bus,
 * kingpin for an articulated lorry) and a rear axle that's dragged behind it, so trailers cut corners.
 */
export interface BodySpec {
  kind: 'car' | 'bus' | 'lorry';
  width: number;
  /** pos → front bumper */
  front: number;
  /** pos → pivot, measured backwards */
  hitch: number;
  /** pivot → rear axle */
  wheelbase: number;
  /** rear axle → rear bumper */
  overhang: number;
  /** Trailer body ahead of the kingpin (lorries) */
  trailerFront: number;
}
export const CAR: BodySpec = { kind: 'car', width: 1.8, front: 2.2, hitch: 0, wheelbase: 0, overhang: 0, trailerFront: 0 };
export const BUS: BodySpec = { kind: 'bus', width: 2.55, front: 2.6, hitch: 0, wheelbase: 6.4, overhang: 3.0, trailerFront: 0 };
export const LORRY: BodySpec = { kind: 'lorry', width: 2.55, front: 1.5, hitch: 3.3, wheelbase: 10.2, overhang: 2.2, trailerFront: 1.2 };

/**
 * A vehicle that follows the road network: straight approach on an arm, a bezier entry onto the ring,
 * circulating clockwise, a bezier exit, then departing along the exit arm.
 */
export class Vehicle {
  rb: Roundabout;
  /** Arm the vehicle entered from (its reference for `travelled`). */
  arm = 0;
  seg: Seg = 'approach';
  /** Approach: distance to the give-way line. */
  d = 0;
  /** Depart: distance out from the centre along the exit arm. */
  along = 0;
  /** 0 = left/outer lane, 1 = right/inner lane. */
  lane = 0;
  lat = LANE_LAT[0];
  r = RING_LANE_R[0];
  private from = 0;
  private to = 0;
  /** Lane change progress, 1 = settled. */
  lcP = 1;
  /** Ring: degrees travelled clockwise from the entry arm's bearing. */
  travelled = 0;
  curve: THREE.CubicBezierCurve3 | null = null;
  curveLen = 1;
  s = 0;
  exitArm = -1;
  speed = 0;
  signal: Signal = null;
  readonly pos = new THREE.Vector3();
  /** Heading as a compass bearing. */
  yaw = 0;
  /** Bearing of the vehicle from its roundabout's centre. */
  bearing = 0;
  readonly spec: BodySpec;
  /** Circles approximating the body (radius = half the width), for following and collisions. */
  readonly pts: THREE.Vector3[] = [];
  readonly frontPt = new THREE.Vector3();
  readonly pivot = new THREE.Vector3();
  readonly rearAxle = new THREE.Vector3();
  private rearInit = false;
  private lastLat = 0;
  private lastR = 0;

  constructor(rb: Roundabout, spec: BodySpec = CAR) {
    this.rb = rb;
    this.spec = spec;
  }

  get long() {
    return this.spec.kind !== 'car';
  }

  get radius() {
    return this.spec.width / 2;
  }

  /** Long vehicles straddle both ring lanes. */
  ringR(lane: number) {
    return this.long ? RING_DIVIDER_R + 0.3 : RING_LANE_R[lane];
  }

  entryJoin(lane: number) {
    return this.long ? 40 : ENTRY_JOIN[lane];
  }

  get changingLane() {
    return this.lcP < 1;
  }

  get armBearing() {
    return this.rb.arms[this.arm].bearing;
  }

  placeApproach(rb: Roundabout, arm: number, d: number, lane: number) {
    this.rb = rb;
    this.arm = arm;
    this.seg = 'approach';
    this.d = d;
    this.lane = lane;
    this.lat = this.lastLat = LANE_LAT[lane];
    this.lcP = 1;
    this.curve = null;
    this.rearInit = false;
    this.updatePose(0);
  }

  placeRing(rb: Roundabout, arm: number, travelled: number, lane: number) {
    this.rb = rb;
    this.arm = arm;
    this.seg = 'ring';
    this.travelled = travelled;
    this.lane = lane;
    this.r = this.lastR = this.ringR(lane);
    this.lcP = 1;
    this.rearInit = false;
    this.updatePose(0);
  }

  startLaneChange(lane: number): boolean {
    if (lane === this.lane || this.changingLane) return false;
    if (this.seg === 'approach') {
      this.from = this.lat;
      this.to = LANE_LAT[lane];
    } else if (this.seg === 'depart') {
      this.from = this.lat;
      this.to = -LANE_LAT[lane];
    } else if (this.seg === 'ring') {
      this.from = this.r;
      this.to = RING_LANE_R[lane];
    } else return false;
    this.lane = lane;
    this.lcP = 0;
    return true;
  }

  /** Arm to exit at if the vehicle crossed an exit's start point this step, else -1. */
  protected chooseExit(_prev: number, _now: number): number {
    return -1;
  }
  protected onGiveWay() {}
  protected onRingEnter() {}
  protected onExitStart(_arm: number) {}
  protected onExitDone() {}

  /** Exit start marks for the given arm, in travelled degrees. */
  exitMark(arm: number) {
    return this.rb.travel(this.arm, arm) - EXIT_START_BEFORE;
  }

  /** True if this step crossed the start of the exit for `arm`. */
  protected crossedExit(prev: number, now: number, arm: number) {
    return crossed(prev, now, this.exitMark(arm));
  }

  step(dt: number) {
    const dist = this.speed * dt;
    if (this.lcP < 1) {
      this.lcP = Math.min(1, this.lcP + (dt / 1.6) * clamp(this.speed / 4, 0, 1));
      const v = lerp(this.from, this.to, smooth(this.lcP));
      if (this.seg === 'ring') this.r = v;
      else this.lat = v;
    }
    switch (this.seg) {
      case 'approach':
        this.d -= dist;
        if (this.d <= 0) this.beginEntry();
        break;
      case 'entry':
        this.s += dist;
        if (this.s >= this.curveLen) {
          this.seg = 'ring';
          this.travelled = this.entryJoin(this.lane);
          this.r = this.lastR = this.ringR(this.lane);
          // Straddling long vehicles count as being in the left lane, so they can exit
          if (this.long) this.lane = 0;
          this.curve = null;
          this.onRingEnter();
        }
        break;
      case 'ring': {
        const prev = this.travelled;
        this.travelled += dist / this.r / DEG;
        const j = this.chooseExit(prev, this.travelled);
        if (j >= 0) this.beginExit(j);
        break;
      }
      case 'exit':
        this.s += dist;
        if (this.s >= this.curveLen) this.finishExit();
        break;
      case 'depart':
        this.along += dist;
        break;
    }
    this.updatePose(dt);
  }

  private beginEntry() {
    this.lcP = 1;
    this.lat = LANE_LAT[this.lane];
    const b = this.armBearing;
    const p0 = this.rb.armPoint(this.arm, GW, this.lat);
    const join = b + this.entryJoin(this.lane);
    const p3 = this.rb.ringPoint(join, this.ringR(this.lane));
    const k = this.lane === 0 && !this.long ? 4.5 : 6;
    this.curve = new THREE.CubicBezierCurve3(
      p0,
      p0.clone().addScaledVector(dir(b + 180), k),
      p3.clone().addScaledVector(dir(join + 90), -k),
      p3,
    );
    this.curveLen = this.curve.getLength();
    this.s = 0;
    this.seg = 'entry';
    this.onGiveWay();
  }

  private beginExit(j: number) {
    this.lcP = 1;
    const bear = this.armBearing + this.travelled;
    const p0 = this.rb.ringPoint(bear, this.r);
    const bx = this.rb.arms[j].bearing;
    const p3 = this.rb.armPoint(j, EXIT_END_ALONG, -LANE_LAT[0]);
    this.curve = new THREE.CubicBezierCurve3(
      p0,
      p0.clone().addScaledVector(dir(bear + 90), 6),
      p3.clone().addScaledVector(dir(bx), -10),
      p3,
    );
    this.curveLen = this.curve.getLength();
    this.s = 0;
    this.exitArm = j;
    this.seg = 'exit';
    this.onExitStart(j);
  }

  protected finishExit() {
    this.seg = 'depart';
    this.along = EXIT_END_ALONG;
    this.lane = 0;
    this.lat = this.lastLat = -LANE_LAT[0];
    this.curve = null;
    this.onExitDone();
  }

  updatePose(dt: number) {
    const v = Math.max(this.speed, 0.5);
    switch (this.seg) {
      case 'approach': {
        this.rb.armPoint(this.arm, GW + this.d, this.lat, this.pos);
        const latVel = dt > 0 ? (this.lat - this.lastLat) / dt : 0;
        this.yaw = this.armBearing + 180 - Math.atan2(latVel, v) / DEG;
        break;
      }
      case 'depart': {
        this.rb.armPoint(this.exitArm, this.along, this.lat, this.pos);
        const latVel = dt > 0 ? (this.lat - this.lastLat) / dt : 0;
        this.yaw = this.rb.arms[this.exitArm].bearing + Math.atan2(latVel, v) / DEG;
        break;
      }
      case 'ring': {
        const bear = this.armBearing + this.travelled;
        this.rb.ringPoint(bear, this.r, this.pos);
        const rVel = dt > 0 ? (this.r - this.lastR) / dt : 0;
        this.yaw = bear + 90 - Math.atan2(rVel, v) / DEG;
        break;
      }
      case 'entry':
      case 'exit': {
        const u = clamp(this.s / this.curveLen, 0, 1);
        this.curve!.getPointAt(u, this.pos);
        this.yaw = bearingOf(this.curve!.getTangentAt(u, tmp));
        break;
      }
    }
    this.bearing = bearingOf(tmp.subVectors(this.pos, this.rb.centre));
    this.lastLat = this.lat;
    this.lastR = this.r;
    this.updateBody();
  }

  private updateBody() {
    const s = this.spec;
    const fwd = dir(this.yaw, tmpF);
    this.frontPt.copy(this.pos).addScaledVector(fwd, s.front);
    let n = 0;
    const pt = (v: THREE.Vector3) => {
      if (!this.pts[n]) this.pts[n] = new THREE.Vector3();
      this.pts[n++].copy(v);
    };
    const segment = (a: THREE.Vector3, b: THREE.Vector3) => {
      const len = a.distanceTo(b);
      const inset = Math.min(this.radius * 0.8, len / 2);
      const count = Math.max(1, Math.ceil((len - 2 * inset) / 2.0) + 1);
      for (let i = 0; i < count; i++) {
        const t = count === 1 ? 0.5 : (inset + ((len - 2 * inset) * i) / (count - 1)) / len;
        pt(tmp.lerpVectors(a, b, t));
      }
    };
    if (!this.long) {
      pt(tmp.copy(this.pos).addScaledVector(fwd, 1.15));
      pt(tmp.copy(this.pos).addScaledVector(fwd, -1.15));
    } else {
      // Rear axle is dragged towards the pivot (a tractrix), so it cuts inside on bends
      this.pivot.copy(this.pos).addScaledVector(fwd, -s.hitch);
      if (!this.rearInit) {
        this.rearAxle.copy(this.pivot).addScaledVector(fwd, -s.wheelbase);
        this.rearInit = true;
      } else {
        const d = tmpU.subVectors(this.pivot, this.rearAxle).setY(0).normalize();
        this.rearAxle.copy(this.pivot).addScaledVector(d, -s.wheelbase);
      }
      const back = tmpU.subVectors(this.rearAxle, this.pivot).normalize();
      if (s.kind === 'lorry') {
        segment(this.frontPt, tmpA.copy(this.pos).addScaledVector(fwd, -(s.hitch - 0.4)));
        segment(tmpA.copy(this.pivot).addScaledVector(back, -s.trailerFront), tmpB.copy(this.pivot).addScaledVector(back, s.wheelbase + s.overhang));
      } else {
        // Rigid bus: the whole body lies along the rear axle → front axle line
        this.frontPt.copy(this.pivot).addScaledVector(back, -s.front);
        segment(this.frontPt, tmpB.copy(this.pivot).addScaledVector(back, s.wheelbase + s.overhang));
      }
    }
    this.pts.length = n;
  }

  /** Heading of the rear body (trailer or rigid bus) as a bearing. */
  get rearYaw() {
    return bearingOf(tmp.subVectors(this.pivot, this.rearAxle));
  }
}
