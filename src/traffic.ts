import * as THREE from 'three';
import { GIVEWAY_ALONG as GW, ISLAND_R, LONG_CHANCE, MAX_AI, MAX_LONG, RING_EDGE_R, SEP } from './config';
import { BusModel, CarModel, LorryModel, type VehicleModel } from './carModel';
import { Roundabout } from './roundabout';
import { bearingOf, clamp, DEG, dir, norm360, pick, rand } from './util';
import { BUS, CAR, LORRY, Vehicle, type BodySpec } from './vehicle';

const tmp = new THREE.Vector3();
const fwd = new THREE.Vector3();
const right = new THREE.Vector3();

export class AICar extends Vehicle {
  readonly model: VehicleModel;
  cruise: number;
  ringCruise: number;
  accel: number;
  stuck = 0;
  /** Seconds spent waiting at the give-way line; makes drivers accept smaller gaps. */
  waited = 0;
  ghost = 0;
  /** After hitting the player: ignore them (only) while the two separate. */
  ignorePlayer = 0;
  dead = false;
  lastHit = -99;

  constructor(rb: Roundabout, exitArm: number, spec: BodySpec = CAR) {
    super(rb, spec);
    this.exitArm = exitArm;
    this.model = spec.kind === 'lorry' ? new LorryModel() : spec.kind === 'bus' ? new BusModel() : new CarModel();
    this.cruise = this.long ? rand(11, 12.5) : rand(12.5, 15);
    this.ringCruise = this.long ? rand(5.2, 6.2) : rand(7, 8.5);
    this.accel = this.long ? 1.3 : 2.6;
  }

  protected chooseExit(prev: number, now: number): number {
    if (this.lane !== 0 || this.changingLane) return -1;
    return this.crossedExit(prev, now, this.exitArm) ? this.exitArm : -1;
  }

  get exitT() {
    return this.rb.travel(this.arm, this.exitArm);
  }

  desiredSignal(): 'left' | 'right' | null {
    const cat = Roundabout.category(this.exitT);
    switch (this.seg) {
      case 'approach':
        return this.d > 90 ? null : cat === 'left' ? 'left' : cat === 'right' ? 'right' : null;
      case 'entry':
      case 'ring':
        if (this.seg === 'ring' && this.travelled % 360 > this.exitT - 60) return 'left';
        return cat === 'left' ? 'left' : cat === 'right' ? 'right' : null;
      case 'exit':
        return 'left';
      default:
        return null;
    }
  }
}

/** Free distance from `me`'s front bumper to the nearest body ahead in its path. */
function gapAhead(me: Vehicle, others: Vehicle[]): number {
  let best = Infinity;
  dir(me.yaw, fwd);
  dir(me.yaw + 90, right);
  const C = me.rb.centre;
  const onRing = me.seg === 'ring';
  const myBear = onRing ? bearingOf(tmp.subVectors(me.frontPt, C)) : 0;
  for (const o of others) {
    if (o === me || o.pos.distanceToSquared(me.pos) > 80 * 80) continue;
    // Don't pull up alongside a long vehicle near the junction: it swings across both lanes
    // Only the other vehicle yields (the rear one if both are long), otherwise they'd wait for each other
    const besideLong =
      o.long &&
      (!me.long || o.d < me.d) &&
      me.seg === 'approach' &&
      me.d < 70 &&
      o.rb === me.rb &&
      o.arm === me.arm &&
      (o.seg === 'approach' || o.seg === 'entry');
    const reach = besideLong ? 6 : me.radius + o.radius + 0.3;
    // On the ring, measure along the circle so leaders round the bend aren't lost
    const ringPair = onRing && o.rb === me.rb && o.seg !== 'approach' && o.seg !== 'depart';
    for (const q of o.pts) {
      if (ringPair) {
        tmp.subVectors(q, C);
        if (Math.abs(tmp.length() - me.r) > reach) continue;
        const arc = norm360(bearingOf(tmp) - myBear);
        if (arc < 150) best = Math.min(best, arc * DEG * me.r - o.radius);
      } else {
        tmp.subVectors(q, me.frontPt);
        const f = tmp.dot(fwd);
        if (f < -0.5 || f > 60) continue;
        if (Math.abs(tmp.dot(right)) < reach) best = Math.min(best, f - o.radius);
      }
    }
  }
  return best;
}

export interface LongHazards {
  /** Long vehicle beside the player on the roundabout. */
  alongside: AICar | null;
  /** Nearest long vehicle ahead in the player's path, and the gap to it. */
  ahead: AICar | null;
  gap: number;
}

export class Traffic {
  cars: AICar[] = [];
  private armTimers = new Map<string, number>();
  private behindTimer = 4;
  private blinkT = 0;
  density = 1;

  constructor(private scene: THREE.Scene) {}

  /**
   * First vehicle on the ring that the entrant at `arm` must give way to.
   * `horizon` is the time gap in seconds that counts as a conflict; long vehicles get more room.
   */
  conflict(rb: Roundabout, arm: number, all: Vehicle[], horizon: number, minGap: number, self?: Vehicle): Vehicle | null {
    const b = rb.arms[arm].bearing;
    for (const v of all) {
      if (v === self || v.rb !== rb) continue;
      const onRing = v.seg === 'ring' || (v.seg === 'entry' && v.arm !== arm) || (v.long && v.seg === 'exit');
      if (!onRing) continue;
      // Cars about to exit at this arm don't conflict
      if (!v.long && v instanceof AICar && v.exitArm === arm && v.lane === 0 && v.seg === 'ring') {
        if (norm360(b - v.bearing) < 70) continue;
      }
      const h = v.long ? horizon * 1.4 : horizon;
      const gap = v.long ? minGap + 10 : minGap;
      for (const q of v.pts) {
        tmp.subVectors(q, rb.centre);
        const r = tmp.length();
        if (r > RING_EDGE_R + 0.5 || r < ISLAND_R - 2) continue;
        const up = norm360(b + 12 - bearingOf(tmp));
        if (up > 110) continue;
        if (up * DEG * r < Math.max(gap, v.speed * h)) return v;
      }
    }
    return null;
  }

  /** A vehicle in the adjacent lane on `side` close enough to make a lane change unsafe. */
  laneBlocked(me: Vehicle, side: 'left' | 'right', others: Vehicle[] = this.cars): Vehicle | null {
    dir(me.yaw, fwd);
    dir(me.yaw + 90, right);
    const sign = side === 'right' ? 1 : -1;
    for (const c of others) {
      if (c === me) continue;
      const closing = Math.max(0, c.speed - me.speed);
      for (const q of c.pts) {
        tmp.subVectors(q, me.pos);
        const l = tmp.dot(right) * sign;
        if (l < 1.2 || l > 6) continue;
        const f = tmp.dot(fwd);
        if (f > -(7 + closing * 2.2) && f < 5) return c;
      }
    }
    return null;
  }

  collision(player: Vehicle, now: number): AICar | null {
    for (const c of this.cars) {
      if (c.ignorePlayer > 0 || now - c.lastHit < 3) continue;
      const reach = player.radius + c.radius - 0.1;
      for (const a of player.pts) {
        for (const q of c.pts) {
          if (a.distanceToSquared(q) < reach * reach) {
            c.lastHit = now;
            return c;
          }
        }
      }
    }
    return null;
  }

  longHazards(p: Vehicle): LongHazards {
    const res: LongHazards = { alongside: null, ahead: null, gap: Infinity };
    dir(p.yaw, fwd);
    dir(p.yaw + 90, right);
    const onRoundabout = (v: Vehicle) => v.seg === 'entry' || v.seg === 'ring' || v.seg === 'exit';
    for (const c of this.cars) {
      if (!c.long || c.rb !== p.rb || c.pos.distanceTo(p.pos) > 70) continue;
      for (const q of c.pts) {
        tmp.subVectors(q, p.frontPt);
        const f = tmp.dot(fwd);
        const l = Math.abs(tmp.dot(right));
        if (f > -1 && l < p.radius + c.radius + 0.3 && f - c.radius < res.gap) {
          res.gap = f - c.radius;
          res.ahead = c;
        }
        tmp.subVectors(q, p.pos);
        const fs = tmp.dot(fwd);
        const ls = Math.abs(tmp.dot(right));
        if (onRoundabout(p) && onRoundabout(c) && Math.abs(fs) < 3.5 && ls > 0.8 && ls < 4.8) res.alongside = c;
      }
    }
    return res;
  }

  private add(c: AICar) {
    c.updatePose(0);
    this.cars.push(c);
    this.scene.add(c.model.group);
    c.model.sync(c);
  }

  private exitFor(rb: Roundabout, from: number, lane?: number): number {
    const options = rb.arms.filter((a) => a.index !== from).map((a) => a.index);
    if (lane === undefined) return pick(options);
    const ok = options.filter((j) => (Roundabout.category(rb.travel(from, j)) === 'right') === (lane === 1));
    return ok.length ? pick(ok) : -1;
  }

  private laneFor(rb: Roundabout, from: number, exit: number) {
    return Roundabout.category(rb.travel(from, exit)) === 'right' ? 1 : 0;
  }

  private pickSpec(): BodySpec {
    const longs = this.cars.filter((c) => c.long).length;
    if (longs >= MAX_LONG || Math.random() > LONG_CHANCE) return CAR;
    return Math.random() < 0.65 ? LORRY : BUS;
  }

  private spotFree(rb: Roundabout, arm: number, d: number, lane: number, all: Vehicle[], long: boolean) {
    return !all.some(
      (v) => v.rb === rb && v.arm === arm && v.seg === 'approach' && v.lane === lane && Math.abs(v.d - d) < (long || v.long ? 32 : 18),
    );
  }

  spawnApproach(rb: Roundabout, arm: number, d: number, all: Vehicle[], lane?: number, spec = this.pickSpec()) {
    const exit = this.exitFor(rb, arm, lane);
    if (exit < 0) return;
    let l = lane ?? this.laneFor(rb, arm, exit);
    // Highway Code rule 187: long vehicles may approach in the left lane even when turning right
    if (lane === undefined && spec !== CAR && l === 1 && Math.random() < 0.5) l = 0;
    if (!this.spotFree(rb, arm, d, l, all, spec !== CAR)) return;
    const c = new AICar(rb, exit, spec);
    c.placeApproach(rb, arm, d, l);
    c.speed = c.cruise;
    this.add(c);
    return c;
  }

  /** Seed a new roundabout with some traffic. */
  populate(rb: Roundabout, all: Vehicle[]) {
    for (let i = 1; i < rb.arms.length; i++) this.spawnApproach(rb, i, rand(40, 110), all);
    const n = Math.round(rand(2, 4) * this.density);
    for (let k = 0; k < n; k++) {
      const from = 1 + Math.floor(Math.random() * (rb.arms.length - 1));
      const exit = this.exitFor(rb, from);
      const lane = this.laneFor(rb, from, exit);
      const T = rb.travel(from, exit);
      const t = rand(45, Math.max(50, T - 40));
      // Only cars here: a trailer can't start mid-bend
      const c = new AICar(rb, exit);
      c.placeRing(rb, from, t, lane === 1 && t > T - 80 ? 0 : lane);
      c.speed = c.ringCruise;
      if (!all.some((v) => v.pos.distanceTo(c.pos) < 12) && !this.cars.some((v) => v.pos.distanceTo(c.pos) < 12)) this.add(c);
    }
  }

  removeFor(rb: Roundabout) {
    for (const c of this.cars) if (c.rb === rb) c.dead = true;
    this.prune();
  }

  private prune() {
    this.cars = this.cars.filter((c) => {
      if (c.dead) this.scene.remove(c.model.group);
      return !c.dead;
    });
  }

  update(dt: number, player: Vehicle, target: Roundabout) {
    const all: Vehicle[] = [player, ...this.cars];
    this.blinkT = (this.blinkT + dt) % 0.8;
    const blinkOn = this.blinkT < 0.4;

    for (const c of this.cars) {
      this.think(c, dt, all, player);
      c.step(dt);
      // Move out to the left lane before the exit, but only into a gap
      if (!c.long && c.seg === 'ring' && c.lane === 1 && !c.changingLane && c.travelled % 360 > c.exitT - 85 && !this.laneBlocked(c, 'left', all)) {
        c.startLaneChange(0);
      }
      c.signal = c.desiredSignal();
      c.model.setIndicators(c.signal, blinkOn);
      c.model.sync(c);

      if (c.seg === 'depart') {
        const rb = c.rb;
        if (rb.next && rb.linkArm === c.exitArm && !rb.next.disposed) {
          // Carry on to the next roundabout
          const lane = c.lane;
          const lat = -c.lat;
          c.placeApproach(rb.next, 0, SEP - c.along - GW, lane);
          c.lat = lat;
          const e = this.exitFor(rb.next, 0, lane);
          c.exitArm = e >= 0 ? e : this.exitFor(rb.next, 0);
          if (!c.long && c.exitArm >= 0 && this.laneFor(rb.next, 0, c.exitArm) !== lane) c.startLaneChange(1 - lane);
        } else if (c.along > rb.arms[c.exitArm].length - 4) c.dead = true;
      }
      if (c.rb.disposed || c.pos.distanceTo(player.pos) > 320) c.dead = true;
    }
    this.prune();

    if (this.cars.length >= MAX_AI) return;
    // Side-arm traffic for the roundabout the player is heading to
    for (let i = 1; i < target.arms.length; i++) {
      const key = `${target.id}:${i}`;
      const t = (this.armTimers.get(key) ?? rand(1, 5)) - dt;
      if (t <= 0) {
        this.spawnApproach(target, i, rand(118, 136), all);
        this.armTimers.set(key, rand(4, 11) / this.density);
      } else this.armTimers.set(key, t);
    }
    // Traffic catching up behind the player
    if (player.rb === target && player.seg === 'approach' && player.d > 50) {
      this.behindTimer -= dt;
      if (this.behindTimer <= 0) {
        this.behindTimer = rand(6, 14) / this.density;
        const lane = Math.random() < 0.55 ? 1 : 0;
        const d = player.d + rand(115, 140);
        if (d < target.arms[0].length - GW - 5) {
          const c = this.spawnApproach(target, 0, d, all, lane);
          if (c) c.cruise = c.long ? rand(13, 14) : rand(15, 17.5);
        }
      }
    }
  }

  private think(c: AICar, dt: number, all: Vehicle[], player: Vehicle) {
    let v = c.cruise;
    switch (c.seg) {
      case 'approach': {
        if (c.d < 60) v = Math.min(v, (c.long ? 4.5 : 6) + c.d * 0.13);
        // Long vehicles want a bigger gap, but get less fussy the longer they wait
        const patience = clamp(1 - c.waited / 12, 0, 1);
        const horizon = 3.2 + (c.long ? 1.3 : 0) * patience - 0.6 * (1 - patience);
        const minGap = 12 + (c.long ? 8 : 0) * patience;
        if (c.d < 2 && c.speed < 0.5) c.waited += dt;
        if (c.d < 32 && this.conflict(c.rb, c.arm, all, horizon, minGap, c)) {
          v = Math.min(v, Math.sqrt(Math.max(0, 2 * 3 * (c.d - 0.8))));
          if (c.d < 1.2) v = 0;
        }
        break;
      }
      case 'entry':
      case 'ring':
        v = c.ringCruise;
        break;
      case 'exit':
        v = c.ringCruise + (c.cruise - c.ringCruise) * clamp(c.s / c.curveLen, 0, 1);
        break;
    }
    if (c.ghost > 0) c.ghost -= dt;
    if (c.ignorePlayer > 0) c.ignorePlayer -= dt;
    const others = c.ghost > 0 ? [player] : c.ignorePlayer > 0 ? all.filter((v) => v !== player) : all;
    const gap = gapAhead(c, others);
    v = Math.min(v, Math.max(0, (gap - 1.5) / 1.1));
    const braking = v < c.speed - 0.3;
    c.model.setBrake(braking || c.speed < 0.3);
    c.speed = v > c.speed ? Math.min(v, c.speed + c.accel * dt) : Math.max(v, c.speed - 8 * dt);

    // Ghosting is a last resort for jams on the roundabout itself; approach queues just wait
    if (c.speed < 0.2 && c.seg !== 'approach' && c.seg !== 'depart') c.stuck += dt;
    else c.stuck = 0;
    if (c.stuck > 6) {
      c.ghost = 2.5;
      c.stuck = 0;
    }
  }
}
