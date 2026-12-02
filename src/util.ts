import * as THREE from 'three';

export const DEG = Math.PI / 180;

/** Unit vector on the ground plane for a compass bearing (0 = north = -z, 90 = east = +x). */
export function dir(bearing: number, out = new THREE.Vector3()): THREE.Vector3 {
  const b = bearing * DEG;
  return out.set(Math.sin(b), 0, -Math.cos(b));
}

export function bearingOf(v: THREE.Vector3): number {
  return norm360(Math.atan2(v.x, -v.z) / DEG);
}

export const norm360 = (a: number) => ((a % 360) + 360) % 360;
export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (t: number) => t * t * (3 - 2 * t);
export const rand = (a: number, b: number) => a + Math.random() * (b - a);
export const randInt = (a: number, b: number) => Math.floor(rand(a, b + 1));
export const pick = <T>(arr: readonly T[]): T => arr[Math.floor(Math.random() * arr.length)];

/** True if a monotonically increasing angle passed `mark` (mod 360) between prev and now. */
export function crossed(prev: number, now: number, mark: number): boolean {
  return Math.floor((now - mark) / 360) > Math.floor((prev - mark) / 360);
}

/** Rotation.y that points an object's -z axis along a bearing. */
export const yawToRotY = (bearing: number) => -bearing * DEG;

export function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
