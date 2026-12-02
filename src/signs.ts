import * as THREE from 'three';
import type { Roundabout } from './roundabout';
import { DEG } from './util';

export let maxAnisotropy = 1;
export function setMaxAnisotropy(n: number) {
  maxAnisotropy = n;
}

const FONT = '"Helvetica Neue", Arial, sans-serif';

function canvasTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export const SIGN_CANVAS = { w: 1480, h: 900 };

/** UK-style map-type advance direction sign, laid out to match the roundabout's arms. */
export function makeDirectionSign(rb: Roundabout): THREE.CanvasTexture {
  const { w: W, h: H } = SIGN_CANVAS;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const green = rb.primary;
  const bg = green ? '#00703c' : '#ffffff';
  const fg = green ? '#ffffff' : '#111111';
  const routeCol = green ? '#ffd200' : '#111111';

  roundRect(ctx, 0, 0, W, H, 40);
  ctx.fillStyle = bg;
  ctx.fill();
  roundRect(ctx, 16, 16, W - 32, H - 32, 30);
  ctx.lineWidth = 10;
  ctx.strokeStyle = fg;
  ctx.stroke();

  const cx = W / 2;
  const cy = 540;
  const R = 62;
  const armLen = 125;
  ctx.strokeStyle = fg;
  ctx.lineCap = 'butt';

  // Approach stem (your road) is drawn wider
  ctx.lineWidth = 46;
  ctx.beginPath();
  ctx.moveTo(cx, H - 36);
  ctx.lineTo(cx, cy + R);
  ctx.stroke();

  ctx.lineWidth = 26;
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.stroke();

  const exits = rb.arms.slice(1);
  const busy = exits.length >= 4;
  const armPts: { x: number; y: number; arm: number }[] = [];
  const labels: Label[] = [];
  for (const arm of exits) {
    const rel = (arm.T - 180) * DEG;
    const vx = Math.sin(rel);
    const vy = -Math.cos(rel);
    ctx.lineWidth = 26;
    ctx.beginPath();
    ctx.moveTo(cx + vx * R, cy + vy * R);
    ctx.lineTo(cx + vx * (R + armLen), cy + vy * (R + armLen));
    ctx.stroke();
    for (let s = R; s <= R + armLen; s += 20) armPts.push({ x: cx + vx * s, y: cy + vy * s, arm: arm.index });

    const lx = cx + vx * (R + armLen + 18);
    const ly = cy + vy * (R + armLen + 18);
    labels.push(layoutLabel(ctx, arm.index, lx, ly, vx, vy, arm.name, arm.route, fg, routeCol, W, H, busy ? 0.82 : 1));
  }
  // The approach stem is an obstacle too
  for (let y = cy + R; y < H; y += 20) armPts.push({ x: cx, y, arm: 0 });
  resolveOverlaps(labels, armPts, H);
  for (const l of labels) drawLabel(ctx, l);
  return canvasTexture(canvas);
}

interface Label {
  arm: number;
  lines: { text: string; color: string; size: number }[];
  align: CanvasTextAlign;
  x: number;
  top: number;
  w: number;
  h: number;
  vy: number;
}

const lineH = (s: number) => s * 1.08;

/** Greedy word wrap at the given font size (leaves ctx.font set). */
function wrapWords(ctx: CanvasRenderingContext2D, text: string, size: number, maxW: number): string[] {
  ctx.font = `bold ${size}px ${FONT}`;
  const lines: string[] = [];
  for (const word of text.split(' ')) {
    const last = lines[lines.length - 1];
    if (last !== undefined && ctx.measureText(`${last} ${word}`).width <= maxW) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}
const PAD = 14;

/** Measures a label and positions it at the end of its arm. */
function layoutLabel(
  ctx: CanvasRenderingContext2D,
  arm: number,
  x: number,
  y: number,
  vx: number,
  vy: number,
  name: string,
  route: string | null,
  fg: string,
  routeCol: string,
  W: number,
  H: number,
  scale: number,
): Label {
  const align: CanvasTextAlign = vx > 0.35 ? 'left' : vx < -0.35 ? 'right' : 'center';
  const maxW = align === 'center' ? 700 : align === 'left' ? W - 40 - x : x - 40;
  const lines: Label['lines'] = [];
  if (route) lines.push({ text: `(${route})`, color: routeCol, size: Math.round(60 * scale) });
  // Prefer wrapping onto up to three lines; only shrink if a single word won't fit
  let size = Math.round(84 * scale);
  let nameLines = wrapWords(ctx, name, size, maxW);
  while (size > 34 && (nameLines.length > 3 || nameLines.some((l) => ctx.measureText(l).width > maxW))) {
    size -= 2;
    nameLines = wrapWords(ctx, name, size, maxW);
  }
  for (const l of nameLines) lines.push({ text: l, color: fg, size });

  let w = 0;
  for (const l of lines) {
    ctx.font = `bold ${l.size}px ${FONT}`;
    w = Math.max(w, ctx.measureText(l.text).width);
  }
  const h = lines.reduce((a, l) => a + lineH(l.size), 0);
  let top: number;
  if (vy < -0.6) top = y - h;
  else if (vy > 0.6) top = y;
  else top = y - h / 2;
  top = Math.max(30, Math.min(top, H - 30 - h));
  return { arm, lines, align, x, top, w, h, vy };
}

const rectOf = (l: Label) => {
  const left = l.align === 'left' ? l.x : l.align === 'right' ? l.x - l.w : l.x - l.w / 2;
  return { left, right: left + l.w, top: l.top, bottom: l.top + l.h };
};

/** Nudges labels vertically until they clear each other and the diagram's lines. */
function resolveOverlaps(labels: Label[], pts: { x: number; y: number; arm: number }[], H: number) {
  const clamp = (l: Label) => (l.top = Math.max(30, Math.min(l.top, H - 30 - l.h)));
  for (let iter = 0; iter < 80; iter++) {
    let moved = false;
    for (let i = 0; i < labels.length; i++) {
      for (let j = i + 1; j < labels.length; j++) {
        const a = rectOf(labels[i]);
        const b = rectOf(labels[j]);
        if (a.left >= b.right + PAD || b.left >= a.right + PAD || a.top >= b.bottom + PAD || b.top >= a.bottom + PAD) continue;
        // Move the more vertical arm's label further along its own direction
        const [mover, other] = Math.abs(labels[i].vy) >= Math.abs(labels[j].vy) ? [labels[i], labels[j]] : [labels[j], labels[i]];
        const mr = rectOf(mover);
        const or = rectOf(other);
        const up = mover.vy < 0 || (mover.vy === 0 && mr.top < or.top);
        const before = mover.top;
        mover.top = up ? or.top - PAD - mover.h : or.bottom + PAD;
        clamp(mover);
        if (mover.top === before || overlaps(rectOf(mover), rectOf(other))) {
          // Hit the edge: push the other one the opposite way instead
          other.top = up ? rectOf(mover).bottom + PAD : mover.top - PAD - other.h;
          clamp(other);
        }
        moved = true;
      }
    }
    for (const l of labels) {
      const r = rectOf(l);
      if (pts.some((p) => p.arm !== l.arm && p.x > r.left - 16 && p.x < r.right + 16 && p.y > r.top - 16 && p.y < r.bottom + 16)) {
        l.top += l.vy < 0 ? -10 : 10;
        clamp(l);
        moved = true;
      }
    }
    if (!moved) break;
  }
}

const overlaps = (a: ReturnType<typeof rectOf>, b: ReturnType<typeof rectOf>) =>
  !(a.left >= b.right + PAD || b.left >= a.right + PAD || a.top >= b.bottom + PAD || b.top >= a.bottom + PAD);

function drawLabel(ctx: CanvasRenderingContext2D, l: Label) {
  ctx.textAlign = l.align;
  ctx.textBaseline = 'top';
  let top = l.top;
  for (const line of l.lines) {
    ctx.font = `bold ${line.size}px ${FONT}`;
    ctx.fillStyle = line.color;
    ctx.fillText(line.text, l.x, top);
    top += lineH(line.size);
  }
}

let giveWayTex: THREE.CanvasTexture | null = null;
export function giveWayTexture(): THREE.CanvasTexture {
  if (giveWayTex) return giveWayTex;
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d')!;
  const tri = (inset: number) => {
    ctx.beginPath();
    ctx.moveTo(10 + inset * 1.7, 20 + inset);
    ctx.lineTo(246 - inset * 1.7, 20 + inset);
    ctx.lineTo(128, 236 - inset * 2);
    ctx.closePath();
  };
  ctx.fillStyle = '#c8102e';
  tri(0);
  ctx.fill();
  ctx.fillStyle = '#fff';
  tri(26);
  ctx.fill();
  ctx.fillStyle = '#111';
  ctx.textAlign = 'center';
  ctx.font = `bold 34px ${FONT}`;
  ctx.fillText('GIVE', 128, 92);
  ctx.fillText('WAY', 128, 128);
  giveWayTex = canvasTexture(c);
  return giveWayTex;
}

let chevronTex: THREE.CanvasTexture | null = null;
export function chevronTexture(): THREE.CanvasTexture {
  if (chevronTex) return chevronTex;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 160;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#111';
  ctx.fillRect(0, 0, 512, 160);
  ctx.fillStyle = '#fff';
  for (let i = 0; i < 4; i++) {
    const x = 40 + i * 120;
    ctx.beginPath();
    ctx.moveTo(x, 80);
    ctx.lineTo(x + 60, 15);
    ctx.lineTo(x + 95, 15);
    ctx.lineTo(x + 35, 80);
    ctx.lineTo(x + 95, 145);
    ctx.lineTo(x + 60, 145);
    ctx.closePath();
    ctx.fill();
  }
  chevronTex = canvasTexture(c);
  return chevronTex;
}

export function grassTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#5f8a3a';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 5000; i++) {
    const g = 110 + Math.random() * 60;
    ctx.fillStyle = `rgba(${g * 0.55},${g},${g * 0.35},0.5)`;
    ctx.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  }
  const tex = canvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}
