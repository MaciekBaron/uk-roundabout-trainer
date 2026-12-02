import * as THREE from 'three';
import { pick, yawToRotY } from './util';
import type { Vehicle } from './vehicle';

export interface VehicleModel {
  readonly group: THREE.Group;
  setIndicators(sig: 'left' | 'right' | null, on: boolean): void;
  setBrake(on: boolean): void;
  sync(v: Vehicle): void;
}

const COLOURS = [0xb3261e, 0x1f4e9c, 0xdedede, 0x222326, 0x8a8f96, 0x2e6b3a, 0xd9a21b, 0x5b2a86, 0x9fb7cf, 0x6e1f2b, 0xf2f2ee];
const bodyMats = new Map<number, THREE.MeshLambertMaterial>();
const bodyMat = (c: number) => {
  let m = bodyMats.get(c);
  if (!m) bodyMats.set(c, (m = new THREE.MeshLambertMaterial({ color: c })));
  return m;
};

// Offset so glass panels never z-fight with the body behind them at a distance
const glassMat = new THREE.MeshLambertMaterial({ color: 0x1b2430, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
const tyreMat = new THREE.MeshLambertMaterial({ color: 0x151515 });
const indOff = new THREE.MeshBasicMaterial({ color: 0x7a4a10 });
const indOn = new THREE.MeshBasicMaterial({ color: 0xffa31a });
const brakeOff = new THREE.MeshBasicMaterial({ color: 0x5a0d0d });
const brakeOn = new THREE.MeshBasicMaterial({ color: 0xff2a2a });
const headMat = new THREE.MeshBasicMaterial({ color: 0xf4f1e0 });

const carBody = new THREE.BoxGeometry(1.8, 0.7, 4.3).translate(0, 0.62, 0);
const carCabin = new THREE.BoxGeometry(1.6, 0.58, 2.2).translate(0, 1.26, 0.25);
const vanBody = new THREE.BoxGeometry(1.95, 1.75, 3.6).translate(0, 1.15, 0.45);
const vanCab = new THREE.BoxGeometry(1.95, 1.0, 1.1).translate(0, 0.78, -1.85);
const vanGlass = new THREE.BoxGeometry(1.9, 0.6, 0.5).translate(0, 1.45, -1.55);
const wheelGeo = new THREE.CylinderGeometry(0.33, 0.33, 0.24, 12).rotateZ(Math.PI / 2);
const lampGeo = new THREE.BoxGeometry(0.22, 0.12, 0.06);

export class CarModel implements VehicleModel {
  readonly group = new THREE.Group();
  private ind: { left: THREE.Mesh[]; right: THREE.Mesh[] } = { left: [], right: [] };
  private brakes: THREE.Mesh[] = [];

  constructor() {
    const van = Math.random() < 0.15;
    const body = bodyMat(van ? pick([0xf2f2ee, 0xdedede, 0x1f4e9c]) : pick(COLOURS));
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, cast = true) => {
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = cast;
      this.group.add(m);
      return m;
    };
    if (van) {
      add(vanBody, body);
      add(vanCab, body);
      add(vanGlass, glassMat, false);
    } else {
      add(carBody, body);
      add(carCabin, glassMat);
    }
    for (const x of [-0.86, 0.86]) for (const z of [-1.35, 1.35]) add(wheelGeo, tyreMat, false).position.set(x, 0.33, z);

    const lamp = (mat: THREE.Material, x: number, y: number, z: number) => {
      const m = add(lampGeo, mat, false);
      m.position.set(x, y, z);
      return m;
    };
    const rearZ = 2.17;
    const frontZ = -2.17;
    lamp(headMat, -0.6, 0.72, frontZ);
    lamp(headMat, 0.6, 0.72, frontZ);
    // Left is -x (forward is -z)
    this.ind.left.push(lamp(indOff, -0.82, 0.72, frontZ), lamp(indOff, -0.82, 0.82, rearZ));
    this.ind.right.push(lamp(indOff, 0.82, 0.72, frontZ), lamp(indOff, 0.82, 0.82, rearZ));
    this.brakes.push(lamp(brakeOff, -0.55, 0.82, rearZ), lamp(brakeOff, 0.55, 0.82, rearZ));
  }

  setIndicators(sig: 'left' | 'right' | null, on: boolean) {
    for (const m of this.ind.left) m.material = sig === 'left' && on ? indOn : indOff;
    for (const m of this.ind.right) m.material = sig === 'right' && on ? indOn : indOff;
  }

  setBrake(on: boolean) {
    for (const m of this.brakes) m.material = on ? brakeOn : brakeOff;
  }

  sync(v: Vehicle) {
    this.group.position.copy(v.pos);
    this.group.rotation.y = yawToRotY(v.yaw);
  }
}

/** Shared lamp/indicator handling for long vehicles. Local space: forward is -z. */
abstract class LongModel implements VehicleModel {
  readonly group = new THREE.Group();
  protected ind: { left: THREE.Mesh[]; right: THREE.Mesh[] } = { left: [], right: [] };
  protected brakes: THREE.Mesh[] = [];

  protected mesh(parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, cast = true) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = cast;
    parent.add(m);
    return m;
  }

  protected wheels(parent: THREE.Object3D, z: number, halfTrack = 1.08) {
    for (const x of [-halfTrack, halfTrack]) this.mesh(parent, bigWheelGeo, tyreMat, x, 0.5, z, false);
  }

  protected lamps(parent: THREE.Object3D, z: number, y: number, halfW: number, brake: boolean) {
    this.ind.left.push(this.mesh(parent, lampGeo, indOff, -halfW, y, z, false));
    this.ind.right.push(this.mesh(parent, lampGeo, indOff, halfW, y, z, false));
    if (brake) this.brakes.push(this.mesh(parent, lampGeo, brakeOff, -halfW + 0.3, y, z, false), this.mesh(parent, lampGeo, brakeOff, halfW - 0.3, y, z, false));
  }

  setIndicators(sig: 'left' | 'right' | null, on: boolean) {
    for (const m of this.ind.left) m.material = sig === 'left' && on ? indOn : indOff;
    for (const m of this.ind.right) m.material = sig === 'right' && on ? indOn : indOff;
  }

  setBrake(on: boolean) {
    for (const m of this.brakes) m.material = on ? brakeOn : brakeOff;
  }

  abstract sync(v: Vehicle): void;
}

const bigWheelGeo = new THREE.CylinderGeometry(0.5, 0.5, 0.35, 14).rotateZ(Math.PI / 2);
const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const cabGeo = box(2.5, 2.7, 2.3);
const cabGlassGeo = box(2.3, 0.9, 0.12);
const chassisGeo = box(1.1, 0.35, 4.2);
const trailerGeo = box(2.55, 2.8, 13.6);
const underrunGeo = box(2.3, 0.15, 0.1);
const busBodyGeo = box(2.55, 2.85, 12);
const busGlassGeo = box(2.7, 0.95, 10.4);
const busScreenGeo = box(2.3, 1.5, 0.12);
const darkMat = new THREE.MeshLambertMaterial({ color: 0x202226 });
const TRAILERS = [0xf0f0ec, 0xdedede, 0x1d4f91, 0xa32020, 0x2f6b3a, 0x70757a];
const CABS = [0xf0f0ec, 0x1d4f91, 0xb3261e, 0x222326, 0xd9a21b];
const BUSES = [0xb71c1c, 0x1565c0, 0x2e7d32, 0xf2b705, 0x5b2a86];

/** Articulated lorry: the cab follows the path, the trailer pivots at the kingpin. */
export class LorryModel extends LongModel {
  private cab = new THREE.Group();
  private trailer = new THREE.Group();

  constructor() {
    super();
    const cabMat = bodyMat(pick(CABS));
    // Cab: origin at front axle
    this.mesh(this.cab, cabGeo, cabMat, 0, 2.0, -0.4);
    this.mesh(this.cab, cabGlassGeo, glassMat, 0, 2.5, -1.6, false);
    this.mesh(this.cab, chassisGeo, darkMat, 0, 0.8, 2.0);
    this.wheels(this.cab, 0);
    this.wheels(this.cab, 3.6);
    this.lamps(this.cab, -1.56, 0.9, 1.15, false);
    // Trailer: origin at kingpin, extends backwards (+z)
    const len = 13.6;
    const front = -1.2;
    this.mesh(this.trailer, trailerGeo, bodyMat(pick(TRAILERS)), 0, 2.65, front + len / 2);
    for (const z of [9.5, 10.2, 10.9]) this.wheels(this.trailer, z);
    this.mesh(this.trailer, underrunGeo, darkMat, 0, 0.6, front + len, false);
    this.lamps(this.trailer, front + len + 0.02, 1.1, 1.1, true);
    this.group.add(this.cab, this.trailer);
  }

  sync(v: Vehicle) {
    this.cab.position.copy(v.pos);
    this.cab.rotation.y = yawToRotY(v.yaw);
    this.trailer.position.copy(v.pivot);
    this.trailer.rotation.y = yawToRotY(v.rearYaw);
  }
}

/** Rigid single-deck bus, oriented along its rear axle → front axle line. */
export class BusModel extends LongModel {
  constructor() {
    super();
    // Origin at front axle, rear axle at z = 6.4
    const body = bodyMat(pick(BUSES));
    this.mesh(this.group, busBodyGeo, body, 0, 1.78, 3.4);
    this.mesh(this.group, busGlassGeo, glassMat, 0, 2.35, 3.7, false);
    this.mesh(this.group, busScreenGeo, glassMat, 0, 2.1, -2.66, false);
    this.wheels(this.group, 0);
    this.wheels(this.group, 6.4);
    this.lamps(this.group, -2.62, 0.8, 1.1, false);
    this.lamps(this.group, 9.42, 1.0, 1.1, true);
  }

  sync(v: Vehicle) {
    this.group.position.copy(v.pos);
    this.group.rotation.y = yawToRotY(v.rearYaw);
  }
}
