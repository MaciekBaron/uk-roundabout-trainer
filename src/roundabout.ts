import * as THREE from 'three';
import { ARM_LEN } from './config';
import { destinationNames, routeNumber } from './towns';
import { dir, norm360, rand, pick } from './util';

export type Category = 'left' | 'ahead' | 'right';

export interface Arm {
  index: number;
  /** Absolute compass bearing of the arm, pointing outward from the centre. */
  bearing: number;
  /** Clockwise angle travelled from the entry arm (arm 0) to reach this arm. Entry arm = 360. */
  T: number;
  name: string;
  route: string | null;
  length: number;
}

/** Category boundaries in degrees travelled from the entry (180 = 12 o'clock). */
const LEFT_MAX = 135;
const AHEAD_MAX = 192;

const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();
let nextId = 1;

/** Random exit angles (travelled from entry), keeping clear of left/ahead/right boundaries. */
function generateExitAngles(): number[] {
  // Exits excluding the entry: 2 (T-junction style), 3 (crossroads) or 4 (five-arm)
  const n = pick([2, 3, 3, 3, 4, 4]);
  // Spacing leaves time for mirrors, signal and a lane change between exits; busier roundabouts are tighter
  const minGap = n >= 4 ? 62 : 72;
  for (let tries = 0; tries < 5000; tries++) {
    const ts = Array.from({ length: n }, () => rand(72, 302)).sort((a, b) => a - b);
    let ok = true;
    for (let i = 1; i < n; i++) if (ts[i] - ts[i - 1] < minGap) ok = false;
    for (const t of ts) if (Math.abs(t - LEFT_MAX) < 12 || Math.abs(t - AHEAD_MAX) < 10) ok = false;
    if (ok) return ts.map(Math.round);
  }
  return [90, 180, 270];
}

export class Roundabout {
  readonly id = nextId++;
  readonly centre: THREE.Vector3;
  readonly arms: Arm[];
  readonly group = new THREE.Group();
  readonly primary = Math.random() < 0.6;
  prev: Roundabout | null = null;
  next: Roundabout | null = null;
  /** Arm that connects to `next`. */
  linkArm = -1;
  disposed = false;
  readonly disposables: { dispose(): void }[] = [];

  constructor(centre: THREE.Vector3, entryBearing: number, entryLen: number) {
    this.centre = centre.clone();
    const ts = generateExitAngles();
    const names = destinationNames(ts.length + 1);
    this.arms = [{ index: 0, bearing: norm360(entryBearing), T: 360, name: names[0], route: null, length: entryLen }];
    ts.forEach((t, i) =>
      this.arms.push({
        index: i + 1,
        bearing: norm360(entryBearing + t),
        T: t,
        name: names[i + 1],
        route: Math.random() < 0.55 ? routeNumber() : null,
        length: ARM_LEN,
      }),
    );
  }

  /** Clockwise angle from one arm to another (same arm = full circle). */
  travel(fromArm: number, toArm: number): number {
    const t = norm360(this.arms[toArm].bearing - this.arms[fromArm].bearing);
    return t < 0.01 ? 360 : t;
  }

  /** World point at `along` metres out from the centre along an arm, `lat` metres to the inbound-left side. */
  armPoint(arm: number, along: number, lat: number, out = new THREE.Vector3()): THREE.Vector3 {
    const b = this.arms[arm].bearing;
    return out.copy(this.centre).addScaledVector(dir(b, tmpA), along).addScaledVector(dir(b + 90, tmpB), lat);
  }

  ringPoint(bearing: number, r: number, out = new THREE.Vector3()): THREE.Vector3 {
    return out.copy(this.centre).addScaledVector(dir(bearing, tmpA), r);
  }

  /**
   * The "12 o'clock rule": exits up to 12 o'clock use the left lane (signal left only if clearly left),
   * anything past 12 o'clock uses the right lane with a right signal.
   */
  static category(T: number): Category {
    return T < LEFT_MAX ? 'left' : T <= AHEAD_MAX ? 'ahead' : 'right';
  }

  dispose(scene: THREE.Scene) {
    scene.remove(this.group);
    for (const d of this.disposables) d.dispose();
    this.disposed = true;
  }
}
