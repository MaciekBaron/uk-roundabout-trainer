import * as THREE from 'three';
import {
  APRON_W,
  GIVEWAY_ALONG as GW,
  ISLAND_R,
  LANE_LAT,
  LANE_W,
  MEDIAN_HALF,
  RING_DIVIDER_R,
  RING_EDGE_R,
  ROAD_HALF,
  SIGN_D,
  SOLID_LINE_D,
} from './config';
import type { Roundabout } from './roundabout';
import { chevronTexture, giveWayTexture, makeDirectionSign, SIGN_CANVAS } from './signs';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { DEG, dir, rand } from './util';

// Shared materials
const asphaltMat = new THREE.MeshLambertMaterial({ color: 0x4a4c50 });
const markMat = new THREE.MeshBasicMaterial({
  color: 0xeeeeee,
  polygonOffset: true,
  polygonOffsetFactor: -2,
  polygonOffsetUnits: -2,
});
const kerbMat = new THREE.MeshLambertMaterial({ color: 0x9a9a94 });
const islandMat = new THREE.MeshLambertMaterial({ color: 0x6a9a40 });
const apronMat = new THREE.MeshLambertMaterial({ color: 0x9c7f6c });
const hedgeMat = new THREE.MeshLambertMaterial({ color: 0x3f6b2a });
const postMat = new THREE.MeshLambertMaterial({ color: 0x8c9096 });
const signBackMat = new THREE.MeshLambertMaterial({ color: 0x70757a });
const trunkMat = new THREE.MeshLambertMaterial({ color: 0x5a4030 });
const crownMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
const bushMat = new THREE.MeshLambertMaterial({ color: 0x3d6a26, flatShading: true });
let giveWayMat: THREE.Material | null = null;
let chevronMat: THREE.Material | null = null;

const trunkGeo = new THREE.CylinderGeometry(0.18, 0.28, 2.6, 6).translate(0, 1.3, 0);
const crownGeo = new THREE.IcosahedronGeometry(2.4, 0).translate(0, 4.2, 0);

/** Accumulates flat triangles on the ground plane into one geometry. */
class Flat {
  pos: number[] = [];
  constructor(private y: number) {}
  tri(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) {
    // Wind every triangle to face up (counter-clockwise seen from above)
    const cross = (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z);
    if (cross < 0) [b, c] = [c, b];
    this.pos.push(a.x, this.y, a.z, b.x, this.y, b.z, c.x, this.y, c.z);
  }
  quad(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    const n = new Float32Array(this.pos.length);
    for (let i = 1; i < n.length; i += 3) n[i] = 1;
    g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
    return g;
  }
}

export function buildRoundabout(rb: Roundabout) {
  const g = rb.group;
  const road = new Flat(0);
  const marks = new Flat(0.02);
  // Overrun apron around the island for long vehicles' trailers
  const apron = new Flat(0.03);
  const P = (arm: number, along: number, lat: number) => rb.armPoint(arm, along, lat);
  const R = (b: number, r: number) => rb.ringPoint(b, r);

  // Ring surface
  const segs = 120;
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * 360;
    const a1 = ((i + 1) / segs) * 360;
    road.quad(R(a0, ISLAND_R), R(a1, ISLAND_R), R(a1, RING_EDGE_R), R(a0, RING_EDGE_R));
    apron.quad(R(a0, ISLAND_R - APRON_W), R(a1, ISLAND_R - APRON_W), R(a1, ISLAND_R), R(a0, ISLAND_R));
  }
  // Ring lane divider (dashed)
  const circ = 2 * Math.PI * RING_DIVIDER_R;
  const dashes = Math.floor(circ / 5);
  for (let i = 0; i < dashes; i++) {
    const a0 = (i / dashes) * 360;
    const a1 = a0 + (2 / circ) * 360;
    marks.quad(R(a0, RING_DIVIDER_R - 0.06), R(a1, RING_DIVIDER_R - 0.06), R(a1, RING_DIVIDER_R + 0.06), R(a0, RING_DIVIDER_R + 0.06));
  }

  const strip = (arm: number, a0: number, a1: number, lat: number, w: number) =>
    marks.quad(P(arm, a0, lat - w / 2), P(arm, a1, lat - w / 2), P(arm, a1, lat + w / 2), P(arm, a0, lat + w / 2));
  const dashed = (arm: number, a0: number, a1: number, lat: number, w: number, on: number, off: number) => {
    for (let a = a0; a + on <= a1; a += on + off) strip(arm, a, a + on, lat, w);
  };
  // Arrow in arm-local (along, lat) space
  const arrow = (arm: number, s: [number, number], e: [number, number], head: boolean) => {
    const dx = e[0] - s[0];
    const dy = e[1] - s[1];
    const len = Math.hypot(dx, dy);
    const ux = dx / len;
    const uy = dy / len;
    const nx = -uy;
    const ny = ux;
    const hb: [number, number] = head ? [e[0] - ux * 1.3, e[1] - uy * 1.3] : e;
    const sw = 0.16;
    marks.quad(
      P(arm, s[0] + nx * sw, s[1] + ny * sw),
      P(arm, hb[0] + nx * sw, hb[1] + ny * sw),
      P(arm, hb[0] - nx * sw, hb[1] - ny * sw),
      P(arm, s[0] - nx * sw, s[1] - ny * sw),
    );
    if (head) marks.tri(P(arm, hb[0] + nx * 0.55, hb[1] + ny * 0.55), P(arm, e[0], e[1]), P(arm, hb[0] - nx * 0.55, hb[1] - ny * 0.55));
  };

  rb.arms.forEach((arm, i) => {
    const len = arm.length;
    const b = arm.bearing;
    road.quad(P(i, 18, -ROAD_HALF), P(i, len, -ROAD_HALF), P(i, len, ROAD_HALF), P(i, 18, ROAD_HALF));
    // Edge lines
    strip(i, 27, len, ROAD_HALF - 0.25, 0.15);
    strip(i, 27, len, -ROAD_HALF + 0.25, 0.15);
    // Inbound lane divider: solid near the junction, dashed further out
    const lineLat = MEDIAN_HALF + LANE_W;
    strip(i, GW + 1, GW + SOLID_LINE_D, lineLat, 0.13);
    dashed(i, GW + SOLID_LINE_D + 3, len, lineLat, 0.12, 3, 6);
    dashed(i, 30, len, -lineLat, 0.12, 3, 6);
    // Give-way double dashed line across the inbound lanes
    for (const off of [0, 0.7]) {
      for (let l = MEDIAN_HALF + 0.2; l < ROAD_HALF - 0.3; l += 0.95) {
        marks.quad(P(i, GW + off - 0.15, l), P(i, GW + off + 0.15, l), P(i, GW + off + 0.15, l + 0.6), P(i, GW + off - 0.15, l + 0.6));
      }
    }
    // Lane arrows: left lane ahead+left, right lane right
    for (const base of [GW + 6, GW + 38]) {
      const L = LANE_LAT[0];
      const Rl = LANE_LAT[1];
      arrow(i, [base + 6, L], [base, L], true);
      arrow(i, [base + 4.2, L], [base + 2.4, L + 1.5], true);
      arrow(i, [base + 6, Rl], [base + 3, Rl], false);
      arrow(i, [base + 3.15, Rl], [base + 1.8, Rl - 1.5], true);
    }

    // Central reservation
    const mLen = len - 27;
    const median = new THREE.Mesh(new THREE.BoxGeometry(MEDIAN_HALF * 2, 0.15, mLen), kerbMat);
    median.position.copy(P(i, 27 + mLen / 2, 0)).setY(0.075);
    median.rotation.y = -b * DEG;
    median.receiveShadow = true;
    g.add(median);
    rb.disposables.push(median.geometry);

    // Hedges
    const hLen = len - 34;
    for (const side of [-1, 1]) {
      const hedge = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.9, hLen), hedgeMat);
      hedge.position.copy(P(i, 34 + hLen / 2, side * 18.5)).setY(0.95);
      hedge.rotation.y = -b * DEG;
      hedge.castShadow = hedge.receiveShadow = true;
      g.add(hedge);
      rb.disposables.push(hedge.geometry);
    }

    // Give-way sign
    const gw = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.1), (giveWayMat ??= new THREE.MeshLambertMaterial({ map: giveWayTexture(), alphaTest: 0.5 })));
    gw.position.copy(P(i, GW + 3, ROAD_HALF + 1.4)).setY(2.0);
    gw.rotation.y = (180 - b) * DEG;
    g.add(gw);
    addPost(g, P(i, GW + 3.05, ROAD_HALF + 1.4), 1.6);

    // Chevrons on the island facing this entry
    const chev = new THREE.Mesh(new THREE.PlaneGeometry(2.8, 0.88), (chevronMat ??= new THREE.MeshLambertMaterial({ map: chevronTexture() })));
    chev.position.copy(R(b + 8, ISLAND_R - APRON_W - 0.6)).setY(1.1);
    chev.rotation.y = (180 - (b + 8)) * DEG;
    g.add(chev);
    addPost(g, R(b + 8, ISLAND_R - APRON_W - 0.65), 0.7);
  });

  const roadMesh = new THREE.Mesh(road.build(), asphaltMat);
  roadMesh.receiveShadow = true;
  const markMesh = new THREE.Mesh(marks.build(), markMat);
  const apronMesh = new THREE.Mesh(apron.build(), apronMat);
  apronMesh.receiveShadow = true;
  g.add(roadMesh, markMesh, apronMesh);
  rb.disposables.push(roadMesh.geometry, markMesh.geometry, apronMesh.geometry);

  // Central island
  const island = new THREE.Mesh(new THREE.CylinderGeometry(ISLAND_R - APRON_W, ISLAND_R - APRON_W, 0.3, 64), [kerbMat, islandMat, islandMat]);
  island.position.copy(rb.centre).setY(0.15);
  island.receiveShadow = true;
  g.add(island);
  rb.disposables.push(island.geometry);

  buildDirectionSign(rb);
  buildTrees(rb);
  mergeStatic(rb);
}

function addPost(g: THREE.Group, at: THREE.Vector3, h: number) {
  const post = new THREE.Mesh(postGeo, postMat);
  post.scale.y = h;
  post.position.copy(at).setY(h / 2);
  post.castShadow = true;
  g.add(post);
}
const postGeo = new THREE.CylinderGeometry(0.05, 0.05, 1, 6);

function buildDirectionSign(rb: Roundabout) {
  const tex = makeDirectionSign(rb);
  const w = 9.2;
  const h = (w * SIGN_CANVAS.h) / SIGN_CANVAS.w;
  const front = new THREE.MeshLambertMaterial({ map: tex });
  const board = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.08), [signBackMat, signBackMat, signBackMat, signBackMat, front, signBackMat]);
  const base = rb.armPoint(0, GIVEWAY_SIGN_ALONG, ROAD_HALF + 4.9);
  board.position.copy(base).setY(1.6 + h / 2);
  const b = rb.arms[0].bearing;
  board.rotation.y = (180 - (b - 12)) * DEG;
  board.castShadow = true;
  rb.group.add(board);
  const across = dir(b + 90 - 12);
  for (const s of [-1, 1]) {
    const p = base.clone().addScaledVector(across, s * w * 0.35);
    const post = new THREE.Mesh(postGeo, postMat);
    post.scale.set(2, 1.6 + h, 2);
    post.position.copy(p).setY((1.6 + h) / 2);
    // Behind the board, away from approaching drivers
    post.position.addScaledVector(dir(b - 12), -0.12);
    rb.group.add(post);
  }
  rb.disposables.push(tex, front, board.geometry);
}
const GIVEWAY_SIGN_ALONG = GW + SIGN_D;

function buildTrees(rb: Roundabout) {
  const N = 260;
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, N);
  const crowns = new THREE.InstancedMesh(crownGeo, crownMat, N);
  trunks.castShadow = crowns.castShadow = true;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  const col = new THREE.Color();
  const tmp = new THREE.Vector3();
  let placed = 0;
  for (let tries = 0; tries < N * 20 && placed < N; tries++) {
    const a = rand(0, 360);
    const r = rand(RING_EDGE_R + 8, 175);
    p.copy(rb.centre).addScaledVector(dir(a), r);
    let ok = true;
    tmp.subVectors(p, rb.centre);
    for (const arm of rb.arms) {
      const along = tmp.dot(dir(arm.bearing));
      const lat = tmp.dot(dir(arm.bearing + 90));
      // Roads continue past the drawn arm into the next roundabout, so keep the whole corridor clear
      if (along > 0 && Math.abs(lat) < 19.5) ok = false;
    }
    // Clear sight line to the direction sign
    const sAlong = tmp.dot(dir(rb.arms[0].bearing));
    const sLat = tmp.dot(dir(rb.arms[0].bearing + 90));
    if (sAlong > GIVEWAY_SIGN_ALONG - 15 && sAlong < GIVEWAY_SIGN_ALONG + 120 && sLat > 0 && sLat < 32) ok = false;
    if (!ok) continue;
    const sc = rand(0.7, 1.5);
    q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, rand(0, Math.PI * 2));
    s.set(sc, sc * rand(0.85, 1.3), sc);
    m.compose(p, q, s);
    trunks.setMatrixAt(placed, m);
    crowns.setMatrixAt(placed, m);
    crowns.setColorAt(placed, col.setHSL(rand(0.22, 0.32), rand(0.35, 0.55), rand(0.22, 0.34)));
    placed++;
  }
  trunks.count = crowns.count = placed;
  rb.group.add(trunks, crowns);
  rb.disposables.push(trunks, crowns);

  // Bushes on the island
  for (let i = 0; i < 6; i++) {
    const bush = new THREE.Mesh(crownGeo, bushMat);
    const sc = rand(0.35, 0.6);
    bush.scale.setScalar(sc);
    bush.position.copy(rb.centre).addScaledVector(dir(rand(0, 360)), rand(0, ISLAND_R - APRON_W - 5));
    bush.position.y = 0.3 - 4.2 * sc + 1.2 * sc;
    bush.castShadow = true;
    rb.group.add(bush);
  }
}

/**
 * Bakes the roundabout's plain meshes into one mesh per material (and shadow setup), so kerbs,
 * hedges, posts and signs cost a handful of draw calls instead of dozens in every render pass.
 */
function mergeStatic(rb: Roundabout) {
  const g = rb.group;
  g.updateMatrixWorld(true);
  const buckets = new Map<string, { mat: THREE.Material; cast: boolean; receive: boolean; geos: THREE.BufferGeometry[] }>();
  for (const child of [...g.children]) {
    if (!(child instanceof THREE.Mesh) || child instanceof THREE.InstancedMesh || Array.isArray(child.material)) continue;
    const geo = child.geometry as THREE.BufferGeometry;
    const attrs = Object.keys(geo.attributes).sort().join(',');
    const key = [child.material.uuid, child.castShadow, child.receiveShadow, !!geo.index, attrs].join('|');
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = { mat: child.material, cast: child.castShadow, receive: child.receiveShadow, geos: [] }));
    b.geos.push(geo.clone().applyMatrix4(child.matrixWorld));
    g.remove(child);
  }
  for (const b of buckets.values()) {
    const geo = mergeGeometries(b.geos)!;
    b.geos.forEach((x) => x.dispose());
    const m = new THREE.Mesh(geo, b.mat);
    m.castShadow = b.cast;
    m.receiveShadow = b.receive;
    g.add(m);
    rb.disposables.push(geo);
  }
}
