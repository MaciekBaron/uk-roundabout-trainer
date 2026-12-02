import * as THREE from 'three';

export type MirrorSide = 'left' | 'centre' | 'right';

/** Cockpit geometry lives on layer 1 so mirror cameras (layer 0 only) don't see it. */
export const COCKPIT_LAYER = 1;

/** Driver's eye in car-local space (right-hand drive, forward is -z). */
export const EYE = new THREE.Vector3(0.37, 1.22, 0.05);

interface Mirror {
  side: MirrorSide;
  cam: THREE.PerspectiveCamera;
  rt: THREE.WebGLRenderTarget;
  /** Point the driver looks at when glancing, car-local. */
  anchor: THREE.Vector3;
}

const dashMat = new THREE.MeshLambertMaterial({ color: 0x232427 });
const trimMat = new THREE.MeshLambertMaterial({ color: 0x2e3034 });
const paintMat = new THREE.MeshLambertMaterial({ color: 0x8c1c22 });
const blackMat = new THREE.MeshLambertMaterial({ color: 0x0d0d0e });

/** Plane with horizontally flipped UVs so a rear-facing camera reads as a reflection. */
function mirrorGlass(w: number, h: number, tex: THREE.Texture) {
  const geo = new THREE.PlaneGeometry(w, h);
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i));
  return new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, fog: false }));
}

export class Cockpit {
  readonly group = new THREE.Group();
  readonly wheel = new THREE.Group();
  readonly mirrors: Mirror[] = [];

  constructor(carRoot: THREE.Object3D) {
    const g = this.group;
    const box = (w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, rx = 0) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      m.rotation.x = rx;
      g.add(m);
      return m;
    };
    // Dashboard and bonnet
    box(1.66, 0.1, 0.6, dashMat, 0, 0.86, -1.0);
    box(1.66, 0.35, 0.1, trimMat, 0, 0.7, -0.7);
    box(0.4, 0.1, 0.2, blackMat, EYE.x, 0.94, -0.86);
    box(1.76, 0.08, 1.9, paintMat, 0, 0.8, -2.25, 0.05);
    // Pillars, roof, doors
    for (const x of [-0.8, 0.8]) {
      box(0.09, 0.78, 0.09, trimMat, x, 1.24, -0.74, 0.81);
      box(0.08, 0.07, 1.6, trimMat, x * 1.03, 0.95, -0.05);
      box(0.06, 0.55, 1.6, dashMat, x * 1.07, 0.67, -0.05);
      box(0.09, 0.6, 0.09, trimMat, x, 1.3, 0.75);
    }
    box(1.66, 0.08, 1.4, trimMat, 0, 1.55, 0.05);

    // Steering wheel
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.02, 8, 32), blackMat);
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.035, 0.02), blackMat);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.04, 12).rotateX(Math.PI / 2), trimMat);
    const spokeDown = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.18, 0.02), blackMat);
    spokeDown.position.y = -0.09;
    this.wheel.add(rim, spoke, hub, spokeDown);
    const wheelMount = new THREE.Group();
    wheelMount.position.set(EYE.x, 0.86, -0.55);
    wheelMount.rotation.x = -0.45;
    wheelMount.add(this.wheel);
    g.add(wheelMount);

    // Mirrors: housing, glass, and a camera looking back from each
    const make = (side: MirrorSide, glassPos: THREE.Vector3, w: number, h: number, camPos: THREE.Vector3, camYaw: number, fov: number, res: [number, number]) => {
      const rt = new THREE.WebGLRenderTarget(res[0], res[1]);
      rt.texture.colorSpace = THREE.SRGBColorSpace;
      const glass = mirrorGlass(w, h, rt.texture);
      glass.position.copy(glassPos);
      glass.lookAt(EYE);
      const housing = new THREE.Mesh(new THREE.BoxGeometry(w + 0.04, h + 0.04, 0.07), side === 'centre' ? blackMat : paintMat);
      housing.position.copy(glassPos);
      housing.quaternion.copy(glass.quaternion);
      housing.translateZ(-0.04);
      g.add(glass, housing);
      // Fog is opaque by 300 m, so there's nothing to see further back
      const cam = new THREE.PerspectiveCamera(fov, w / h, 0.3, 320);
      cam.position.copy(camPos);
      cam.rotation.order = 'YXZ';
      cam.rotation.set(-0.03, camYaw, 0);
      cam.layers.set(0);
      carRoot.add(cam);
      this.mirrors.push({ side, cam, rt, anchor: glassPos.clone() });
    };
    make('right', new THREE.Vector3(1.0, 1.0, -0.68), 0.22, 0.14, new THREE.Vector3(1.02, 1.03, -0.66), Math.PI + 0.11, 22, [320, 204]);
    make('left', new THREE.Vector3(-1.0, 1.0, -0.68), 0.22, 0.14, new THREE.Vector3(-1.02, 1.03, -0.66), Math.PI - 0.11, 22, [320, 204]);
    make('centre', new THREE.Vector3(0.0, 1.42, -0.58), 0.27, 0.085, new THREE.Vector3(0, 1.38, 0.6), Math.PI, 13, [512, 162]);
    const stem = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.1, 0.02), blackMat);
    stem.position.set(0, 1.5, -0.6);
    g.add(stem);

    g.traverse((o) => o.layers.set(COCKPIT_LAYER));
    carRoot.add(g);
  }

  anchor(side: MirrorSide) {
    return this.mirrors.find((m) => m.side === side)!.anchor;
  }

  /**
   * Each mirror is a full scene render, so they share the work: the centre mirror (always in view)
   * updates every frame, side mirrors alternate unless you're looking at one.
   */
  renderMirrors(renderer: THREE.WebGLRenderer, scene: THREE.Scene, frame: number, glancing: MirrorSide | null, low: boolean) {
    const every = (n: number) => frame % n === 0;
    for (const m of this.mirrors) {
      const due =
        m.side === glancing ||
        (m.side === 'centre' ? (low ? every(2) : true) : low ? frame % 4 === (m.side === 'left' ? 1 : 3) : frame % 2 === (m.side === 'left' ? 0 : 1));
      if (!due) continue;
      renderer.setRenderTarget(m.rt);
      renderer.render(scene, m.cam);
    }
    renderer.setRenderTarget(null);
  }
}
