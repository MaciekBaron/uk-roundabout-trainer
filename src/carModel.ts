import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { pick, yawToRotY } from './util';
import type { Vehicle } from './vehicle';

export interface VehicleModel {
  readonly group: THREE.Group;
  setIndicators(sig: 'left' | 'right' | null, on: boolean): void;
  setBrake(on: boolean): void;
  sync(v: Vehicle): void;
}

// Static parts of every vehicle are merged into one vertex-coloured mesh, and each set of lamps
// into one mesh, so a car costs 4 draw calls per pass instead of ~13.
const paintMat = new THREE.MeshLambertMaterial({ vertexColors: true });
const indOff = new THREE.MeshBasicMaterial({ color: 0x7a4a10 });
const indOn = new THREE.MeshBasicMaterial({ color: 0xffa31a });
const brakeOff = new THREE.MeshBasicMaterial({ color: 0x5a0d0d });
const brakeOn = new THREE.MeshBasicMaterial({ color: 0xff2a2a });

const GLASS = 0x1b2430;
const TYRE = 0x151515;
const HEADLIGHT = 0xf4f1e0;
const DARK = 0x202226;

type Part = [geo: THREE.BufferGeometry, color: number, x: number, y: number, z: number];
type Pos = [x: number, y: number, z: number];

const tmpColor = new THREE.Color();
const cache = new Map<string, THREE.BufferGeometry>();
const cached = (key: string, make: () => THREE.BufferGeometry) => {
  let g = cache.get(key);
  if (!g) cache.set(key, (g = make()));
  return g;
};

/** Bakes positions and colours into one geometry. */
function merged(parts: Part[]): THREE.BufferGeometry {
  const geos = parts.map(([geo, color, x, y, z]) => {
    const g = geo.clone().translate(x, y, z);
    tmpColor.setHex(color);
    const n = g.attributes.position.count;
    const c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) c.set([tmpColor.r, tmpColor.g, tmpColor.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    return g;
  });
  const out = mergeGeometries(geos)!;
  geos.forEach((g) => g.dispose());
  return out;
}

const lampGeo = new THREE.BoxGeometry(0.22, 0.12, 0.08);
const lampSet = (key: string, at: Pos[]) => cached(key, () => mergeGeometries(at.map(([x, y, z]) => lampGeo.clone().translate(x, y, z)))!);

const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const wheelGeo = new THREE.CylinderGeometry(0.33, 0.33, 0.24, 12).rotateZ(Math.PI / 2);
const bigWheelGeo = new THREE.CylinderGeometry(0.5, 0.5, 0.35, 14).rotateZ(Math.PI / 2);
const wheels = (geo: THREE.BufferGeometry, x: number, y: number, zs: number[]): Part[] =>
  zs.flatMap((z) => [[geo, TYRE, -x, y, z] as Part, [geo, TYRE, x, y, z] as Part]);

abstract class BaseModel implements VehicleModel {
  readonly group = new THREE.Group();
  protected left: THREE.Mesh[] = [];
  protected right: THREE.Mesh[] = [];
  protected brakes: THREE.Mesh[] = [];

  protected add(parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, cast = false) {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = cast;
    parent.add(m);
    return m;
  }

  setIndicators(sig: 'left' | 'right' | null, on: boolean) {
    for (const m of this.left) m.material = sig === 'left' && on ? indOn : indOff;
    for (const m of this.right) m.material = sig === 'right' && on ? indOn : indOff;
  }

  setBrake(on: boolean) {
    for (const m of this.brakes) m.material = on ? brakeOn : brakeOff;
  }

  abstract sync(v: Vehicle): void;
}

const COLOURS = [0xb3261e, 0x1f4e9c, 0xdedede, 0x222326, 0x8a8f96, 0x2e6b3a, 0xd9a21b, 0x5b2a86, 0x9fb7cf, 0x6e1f2b, 0xf2f2ee];
const carBody = box(1.8, 0.7, 4.3);
const carCabin = box(1.6, 0.58, 2.2);
const vanBody = box(1.95, 1.75, 3.6);
const vanCab = box(1.95, 1.0, 1.1);
const vanGlass = box(1.9, 0.6, 0.5);
const smallLamp = box(0.22, 0.12, 0.06);

export class CarModel extends BaseModel {
  constructor() {
    super();
    const van = Math.random() < 0.15;
    const colour = van ? pick([0xf2f2ee, 0xdedede, 0x1f4e9c]) : pick(COLOURS);
    const z = 2.17;
    const body = cached(`car:${van}:${colour}`, () =>
      merged([
        ...(van
          ? ([
              [vanBody, colour, 0, 1.15, 0.45],
              [vanCab, colour, 0, 0.78, -1.85],
              [vanGlass, GLASS, 0, 1.45, -1.55],
            ] as Part[])
          : ([
              [carBody, colour, 0, 0.62, 0],
              [carCabin, GLASS, 0, 1.26, 0.25],
            ] as Part[])),
        ...wheels(wheelGeo, 0.86, 0.33, [-1.35, 1.35]),
        [smallLamp, HEADLIGHT, -0.6, 0.72, -z],
        [smallLamp, HEADLIGHT, 0.6, 0.72, -z],
      ]),
    );
    this.add(this.group, body, paintMat, true);
    // Left is -x (forward is -z)
    this.left.push(this.add(this.group, lampSet('car:L', [[-0.82, 0.72, -z], [-0.82, 0.82, z]]), indOff));
    this.right.push(this.add(this.group, lampSet('car:R', [[0.82, 0.72, -z], [0.82, 0.82, z]]), indOff));
    this.brakes.push(this.add(this.group, lampSet('car:B', [[-0.55, 0.82, z], [0.55, 0.82, z]]), brakeOff));
  }

  sync(v: Vehicle) {
    this.group.position.copy(v.pos);
    this.group.rotation.y = yawToRotY(v.yaw);
  }
}

const TRAILERS = [0xf0f0ec, 0xdedede, 0x1d4f91, 0xa32020, 0x2f6b3a, 0x70757a];
const CABS = [0xf0f0ec, 0x1d4f91, 0xb3261e, 0x222326, 0xd9a21b];
const BUSES = [0xb71c1c, 0x1565c0, 0x2e7d32, 0xf2b705, 0x5b2a86];

/** Articulated lorry: the cab follows the path, the trailer pivots at the kingpin. */
export class LorryModel extends BaseModel {
  private cab = new THREE.Group();
  private trailer = new THREE.Group();

  constructor() {
    super();
    const cabColour = pick(CABS);
    const trailerColour = pick(TRAILERS);
    // Cab: origin at the front axle
    const cab = cached(`cab:${cabColour}`, () =>
      merged([
        [box(2.5, 2.7, 2.3), cabColour, 0, 2.0, -0.4],
        [box(2.3, 0.9, 0.12), GLASS, 0, 2.5, -1.6],
        [box(1.1, 0.35, 4.2), DARK, 0, 0.8, 2.0],
        ...wheels(bigWheelGeo, 1.08, 0.5, [0, 3.6]),
      ]),
    );
    this.add(this.cab, cab, paintMat, true);
    this.left.push(this.add(this.cab, lampSet('cab:L', [[-1.15, 0.9, -1.58]]), indOff));
    this.right.push(this.add(this.cab, lampSet('cab:R', [[1.15, 0.9, -1.58]]), indOff));
    // Trailer: origin at the kingpin, extends backwards (+z)
    const len = 13.6;
    const front = -1.2;
    const rear = front + len + 0.03;
    const trailer = cached(`trailer:${trailerColour}`, () =>
      merged([
        [box(2.55, 2.8, len), trailerColour, 0, 2.65, front + len / 2],
        [box(2.3, 0.15, 0.1), DARK, 0, 0.6, front + len],
        [box(1.3, 0.3, len - 0.4), DARK, 0, 1.1, front + len / 2],
        ...wheels(bigWheelGeo, 1.08, 0.5, [9.5, 10.2, 10.9]),
      ]),
    );
    this.add(this.trailer, trailer, paintMat, true);
    this.left.push(this.add(this.trailer, lampSet('trl:L', [[-1.1, 1.1, rear]]), indOff));
    this.right.push(this.add(this.trailer, lampSet('trl:R', [[1.1, 1.1, rear]]), indOff));
    this.brakes.push(this.add(this.trailer, lampSet('trl:B', [[-0.8, 1.1, rear], [0.8, 1.1, rear]]), brakeOff));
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
export class BusModel extends BaseModel {
  constructor() {
    super();
    const colour = pick(BUSES);
    // Origin at the front axle, rear axle at z = 6.4
    const body = cached(`bus:${colour}`, () =>
      merged([
        [box(2.55, 2.85, 12), colour, 0, 1.78, 3.4],
        [box(2.7, 0.95, 10.4), GLASS, 0, 2.35, 3.7],
        [box(2.3, 1.5, 0.12), GLASS, 0, 2.1, -2.66],
        ...wheels(bigWheelGeo, 1.08, 0.5, [0, 6.4]),
      ]),
    );
    this.add(this.group, body, paintMat, true);
    this.left.push(this.add(this.group, lampSet('bus:L', [[-1.1, 0.8, -2.64], [-1.1, 1.0, 9.44]]), indOff));
    this.right.push(this.add(this.group, lampSet('bus:R', [[1.1, 0.8, -2.64], [1.1, 1.0, 9.44]]), indOff));
    this.brakes.push(this.add(this.group, lampSet('bus:B', [[-0.8, 1.0, 9.44], [0.8, 1.0, 9.44]]), brakeOff));
  }

  sync(v: Vehicle) {
    this.group.position.copy(v.pos);
    this.group.rotation.y = yawToRotY(v.rearYaw);
  }
}
