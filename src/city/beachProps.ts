/**
 * Static beach furniture, the pleasure pier and the lighthouse, drawn into a MeshBuilder with a
 * LocalFrame. Convention: local +z faces the sea, y = 0 is the sand (or the deck) under the item.
 */
import * as THREE from 'three';
import { LocalFrame, SHAPES, col } from '../buildings/mesher/MeshBuilder';
import { toyStuds } from '../buildings/mesher/toyMesher';
import { paint } from '../render/visualStyle';

type C = THREE.Color;
const WHITE = col('#f4f4f2');
const DARK = col('#3b3e42');
const STEEL = col('#9aa3ad');
const WOOD = col('#a8794e');
const WOOD_D = col('#7a5536');
const SAND = col('#e8d6a8');
const STRAW = col('#d9b66a');
const LAMP = col('#ffe2a0');
const RED = col('#e8352c');
const Zv = new THREE.Vector3(0, 0, 1);

export const BEACH_COLORS = ['#e8352c', '#2f7de1', '#f5c21b', '#2fbf4f', '#ff8a1f', '#9b4dd6', '#1fc4c4', '#ff6fae'];
const pc = (c: string): C => paint(c);

/** Sun umbrella: a pole and a striped canopy (8 panels, colour and white). */
export function umbrella(F: LocalFrame, color: string, x = 0, z = 0, y = 0, tilt = 0): void {
  const c = pc(color);
  const tx = x + tilt * 0.4;
  F.beam('solid', [x, y - 0.3, z], [tx, y + 2.45, z], 0.06, WHITE);
  const r = 1.3;
  for (let i = 0; i < 8; i++) {
    const a0 = (i / 8) * Math.PI * 2;
    const a1 = ((i + 1) / 8) * Math.PI * 2;
    F.poly('solid', [[tx + Math.cos(a0) * r, y + 2.0, z + Math.sin(a0) * r], [tx + Math.cos(a1) * r, y + 2.0, z + Math.sin(a1) * r], [tx, y + 2.55, z]], i % 2 ? WHITE : c, [0, 1, 0]);
  }
  F.shape('solid', SHAPES.sphere, tx, y + 2.58, z, 0.07, 0.07, 0.07, WHITE);
}

/** Thatched parasol (beach bars). */
export function thatchParasol(F: LocalFrame, x: number, z: number): void {
  F.beam('solid', [x, 0, z], [x, 2.5, z], 0.1, WOOD_D);
  F.shape('solid', SHAPES.cone, x, 2.55, z, 1.7, 0.9, 1.7, STRAW);
}

/** Towel flat on the sand, centre (x, z), long side along local z turned by `yaw`. */
export function towel(F: LocalFrame, x: number, z: number, yaw: number, color: string): void {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const p = (a: number, b: number): [number, number, number] => [x + a * c + b * s, 0.03, z - a * s + b * c];
  const k = pc(color);
  F.poly('solid', [p(-0.42, -0.9), p(0.42, -0.9), p(0.42, 0.9), p(-0.42, 0.9)], k, [0, 1, 0]);
  F.poly('solid', [p(-0.42, 0.55), p(0.42, 0.55), p(0.42, 0.68), p(-0.42, 0.68)].map(([a, , b]) => [a, 0.035, b] as [number, number, number]), WHITE, [0, 1, 0]);
}

/** Sun lounger, head end towards -z (feet to the sea). */
export function lounger(F: LocalFrame, x: number, color: string): void {
  const c = pc(color);
  F.box('solid', x - 0.33, 0.28, -0.4, x + 0.33, 0.36, 0.95, WHITE);
  F.box('solid', x - 0.3, 0.36, -0.35, x + 0.3, 0.42, 0.9, c);
  F.poly('solid', [[x - 0.32, 0.4, -0.4], [x + 0.32, 0.4, -0.4], [x + 0.32, 1.0, -0.95], [x - 0.32, 1.0, -0.95]], c, [0, 0.7, 0.7]);
  for (const zz of [-0.35, 0.9]) for (const xx of [-0.28, 0.28]) F.beam('solid', [x + xx, 0, zz], [x + xx, 0.3, zz], 0.05, WHITE);
}

/** Lifeguard tower: stilts, a lookout with a red-and-yellow hut, a ramp down to the sand, a flag. Returns the seat height. */
export function lifeguardTower(F: LocalFrame): number {
  const h = 2.4;
  for (const x of [-1, 1]) for (const z of [-1, 1]) F.beam('solid', [x, 0, z], [x * 0.95, h, z * 0.95], 0.16, WHITE);
  F.box('solid', -1.2, h, -1.2, 1.2, h + 0.18, 1.5, WOOD);
  F.box('solid', -1.0, h + 0.18, -1.0, 1.0, h + 2.0, 0.2, RED);
  F.box('solid', -0.6, h + 0.6, 0.18, 0.6, h + 1.5, 0.22, col('#2a3a4a'));
  F.poly('solid', [[-1.25, h + 2.0, -1.25], [1.25, h + 2.0, -1.25], [1.25, h + 2.0, 0.6], [-1.25, h + 2.0, 0.6]], col('#f5c21b'), [0, 1, 0]);
  toyStuds(F, -1.0, 1.0, -1.0, 0.5, h + 2.0, col('#f5c21b'), 0.55);
  for (const x of [-1.15, 1.15]) F.beam('solid', [x, h + 0.18, 1.45], [x, h + 1.1, 1.45], 0.06, WHITE);
  F.beam('solid', [-1.15, h + 1.1, 1.45], [1.15, h + 1.1, 1.45], 0.06, WHITE);
  // Ramp down the front.
  F.poly('solid', [[-0.5, h, 1.5], [0.5, h, 1.5], [0.5, 0.05, 4.8], [-0.5, 0.05, 4.8]], WOOD, [0, 1, 0.5]);
  // Flag pole.
  F.beam('solid', [1.2, h, -1.2], [1.2, h + 4.2, -1.2], 0.06, WHITE);
  F.poly('solid', [[1.25, h + 4.15, -1.2], [1.25, h + 3.55, -1.2], [2.3, h + 3.85, -1.2]], RED);
  F.box('solid', 0.2, h + 0.18, 0.4, 0.8, h + 0.65, 0.9, WHITE);
  return h + 0.65;
}

/** Beach hut: a little house with a pitched roof, its door facing the sea. */
export function beachHut(F: LocalFrame, x: number, color: string, roof: string): void {
  const c = pc(color);
  F.box('solid', x - 1.15, 0, -1.2, x + 1.15, 0.3, 1.4, WOOD_D);
  F.box('solid', x - 1.05, 0.3, -1.1, x + 1.05, 2.4, 1.1, c);
  for (let k = -0.8; k <= 0.8; k += 0.4) F.box('solid', x + k - 0.05, 0.3, 1.1, x + k + 0.05, 2.4, 1.13, WHITE);
  F.box('solid', x - 0.45, 0.3, 1.12, x + 0.45, 2.0, 1.16, col('#f4f4f2'));
  const r = pc(roof);
  F.poly('solid', [[x - 1.25, 2.4, -1.3], [x + 1.25, 2.4, -1.3], [x + 1.25, 3.25, 0], [x - 1.25, 3.25, 0]], r, [0, 1, -1]);
  F.poly('solid', [[x - 1.25, 3.25, 0], [x + 1.25, 3.25, 0], [x + 1.25, 2.4, 1.3], [x - 1.25, 2.4, 1.3]], r, [0, 1, 1]);
  F.poly('solid', [[x - 1.05, 2.4, -1.1], [x - 1.05, 2.4, 1.1], [x - 1.05, 3.2, 0]], c, [-1, 0, 0]);
  F.poly('solid', [[x + 1.05, 2.4, -1.1], [x + 1.05, 2.4, 1.1], [x + 1.05, 3.2, 0]], c, [1, 0, 0]);
}

/** Beach bar: a deck with a thatched kiosk, stools at the counter, parasols with tables, festoon lights. Returns where the barman stands (local). */
export function beachBar(F: LocalFrame, sign: string): [number, number] {
  F.box('solid', -5, 0, -3.5, 5, 0.35, 3.5, WOOD);
  for (let x = -4.6; x <= 4.6; x += 0.6) F.box('solid', x - 0.02, 0.35, -3.5, x + 0.02, 0.352, 3.5, WOOD_D);
  F.box('solid', -3.2, 0.35, -3.3, 0.6, 1.4, -1.8, WOOD_D);
  F.box('solid', -3.3, 1.4, -3.4, 0.7, 1.5, -1.7, WOOD);
  for (const x of [-3.1, 0.5]) for (const z of [-3.3, -0.4]) F.beam('solid', [x, 0.35, z], [x, 3.0, z], 0.14, WOOD_D);
  F.shape('solid', SHAPES.cone, -1.3, 3.6, -1.8, 3.2, 1.4, 2.8, STRAW);
  F.box('solid', -2.6, 2.3, -0.55, 0.0, 2.85, -0.45, pc(sign));
  for (let x = -2.4; x < 0; x += 0.8) F.box('lamp', x - 0.1, 2.45, -0.44, x + 0.1, 2.7, -0.4, LAMP);
  for (let x = -2.6; x <= 0; x += 0.9) {
    F.shape('solid', SHAPES.cylLow, x, 1.05, -1.2, 0.22, 0.06, 0.22, WOOD_D);
    F.beam('solid', [x, 0.35, -1.2], [x, 1.05, -1.2], 0.05, DARK);
  }
  for (const [x, z] of [[2.6, -1.6], [2.6, 1.8], [-1.6, 1.8]] as [number, number][]) {
    thatchParasol(F, x, z);
    F.shape('solid', SHAPES.cylLow, x, 1.05, z, 0.5, 0.06, 0.5, WOOD);
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2 + 0.5;
      F.box('solid', x + Math.cos(a) * 0.85 - 0.2, 0.35, z + Math.sin(a) * 0.85 - 0.2, x + Math.cos(a) * 0.85 + 0.2, 0.8, z + Math.sin(a) * 0.85 + 0.2, pc(BEACH_COLORS[k * 3 % 8]));
    }
  }
  // Festoon lights round the deck.
  const pts: [number, number][] = [[-5, -3.5], [5, -3.5], [5, 3.5], [-5, 3.5]];
  for (const [x, z] of pts) F.beam('solid', [x, 0.35, z], [x, 3.2, z], 0.08, WOOD_D);
  for (let i = 0; i < 4; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[(i + 1) % 4];
    const n = Math.round(Math.hypot(bx - ax, bz - az) / 0.8);
    for (let k = 0; k <= n; k++) {
      const f = k / n;
      const y = 3.1 - 0.4 * 4 * f * (1 - f);
      F.box('lamp', ax + (bx - ax) * f - 0.06, y - 0.1, az + (bz - az) * f - 0.06, ax + (bx - ax) * f + 0.06, y, az + (bz - az) * f + 0.06, [LAMP, col('#ff6b6b'), col('#7fd1ff')][k % 3]);
    }
  }
  return [-1.3, -2.6];
}

/** Ice-cream cart with its umbrella. */
export function iceCreamCart(F: LocalFrame): void {
  F.box('solid', -0.9, 0.45, -0.5, 0.9, 1.25, 0.5, WHITE);
  F.box('solid', -0.92, 0.9, -0.52, 0.92, 1.05, 0.52, col('#ff6fae'));
  F.box('glass', -0.8, 1.25, -0.4, 0.8, 1.35, 0.4, col('#c8e6f5'));
  for (const x of [-0.6, 0.6]) F.shape('solid', SHAPES.cyl, x, 0.3, 0.52, 0.3, 0.1, 0.3, DARK, Zv);
  umbrella(F, '#ff6fae', 0, -0.3, 0.6);
}

/** Beach-volleyball court (16 × 8, net along local x = 0). */
export function volleyCourt(F: LocalFrame): void {
  const rope = col('#f4f4f2');
  for (const [a, b] of [[[-8, -4], [8, -4]], [[8, -4], [8, 4]], [[8, 4], [-8, 4]], [[-8, 4], [-8, -4]]] as [number, number][][]) F.beam('solid', [a[0], 0.04, a[1]], [b[0], 0.04, b[1]], 0.06, rope);
  for (const z of [-4.8, 4.8]) F.beam('solid', [0, -0.2, z], [0, 2.55, z], 0.09, WHITE);
  F.box('solid', -0.02, 1.55, -4.6, 0.02, 2.45, 4.6, col('#2a2b2e'));
  F.box('solid', -0.04, 2.38, -4.6, 0.04, 2.47, 4.6, WHITE);
}

/** Beach football: two small goals at x = ±12 and corner flags. */
export function footballPitch(F: LocalFrame): void {
  for (const s of [-1, 1]) {
    const x = s * 12;
    for (const z of [-1.6, 1.6]) F.beam('solid', [x, 0, z], [x, 1.3, z], 0.09, WHITE);
    F.beam('solid', [x, 1.3, -1.6], [x, 1.3, 1.6], 0.09, WHITE);
    for (const z of [-1.6, 1.6]) F.beam('solid', [x, 1.3, z], [x + s * 0.9, 0, z], 0.05, WHITE);
    for (const z of [-7, 7]) {
      F.beam('solid', [x, 0, z], [x, 1.2, z], 0.04, WHITE);
      F.poly('solid', [[x, 1.2, z], [x, 0.9, z], [x + 0.4, 1.05, z]], RED);
    }
  }
}

/** Outdoor shower: a post with two heads over a duckboard. */
export function shower(F: LocalFrame): void {
  F.box('solid', -0.7, 0, -0.7, 0.7, 0.08, 0.7, WOOD);
  F.beam('solid', [0, 0, 0], [0, 2.3, 0], 0.12, STEEL);
  for (const x of [-0.45, 0.45]) {
    F.beam('solid', [0, 2.2, 0], [x, 2.2, 0], 0.06, STEEL);
    F.shape('solid', SHAPES.cylLow, x, 2.12, 0, 0.12, 0.08, 0.12, STEEL);
  }
}

/** Windbreak: striped cloth on three poles. */
export function windbreak(F: LocalFrame, x: number, z: number, color: string): void {
  const c = pc(color);
  for (let i = 0; i < 4; i++) {
    const x0 = x - 1.5 + i * 0.75;
    F.poly('solid', [[x0, 0, z], [x0 + 0.75, 0, z], [x0 + 0.75, 1.1, z], [x0, 1.1, z]], i % 2 ? WHITE : c);
  }
  for (const k of [0, 1.5, 3]) F.beam('solid', [x - 1.5 + k, -0.2, z], [x - 1.5 + k, 1.2, z], 0.05, WOOD_D);
}

/** Sandcastle. */
export function sandcastle(F: LocalFrame, x: number, z: number): void {
  F.box('solid', x - 0.5, 0, z - 0.5, x + 0.5, 0.35, z + 0.5, SAND);
  for (const [a, b] of [[-0.4, -0.4], [0.4, -0.4], [0.4, 0.4], [-0.4, 0.4]]) F.shape('solid', SHAPES.cylLow, x + a, 0.45, z + b, 0.16, 0.25, 0.16, SAND);
  F.shape('solid', SHAPES.cone, x, 0.62, z, 0.25, 0.55, 0.25, SAND);
  F.beam('solid', [x, 0.85, z], [x, 1.2, z], 0.02, DARK);
  F.poly('solid', [[x, 1.2, z], [x, 1.05, z], [x + 0.22, 1.12, z]], RED);
}

/** Surf rental: a rack of boards standing upright and a little shack. */
export function surfShack(F: LocalFrame): void {
  F.box('solid', -1.6, 0, -1.4, 1.6, 2.4, 0.6, col('#1fc4c4'));
  F.box('solid', -1.8, 2.4, -1.6, 1.8, 2.6, 0.9, WHITE);
  F.box('solid', -1.2, 0.9, 0.6, 1.2, 1.1, 0.95, WOOD);
  F.beam('solid', [-2.6, 1.3, 1.6], [2.6, 1.3, 1.6], 0.08, WOOD_D);
  for (const x of [-2.6, 2.6]) F.beam('solid', [x, 0, 1.6], [x, 1.3, 1.6], 0.1, WOOD_D);
  for (let i = 0; i < 7; i++) {
    const x = -2.2 + i * 0.72;
    F.box('solid', x - 0.25, 0, 1.45, x + 0.25, 2.1, 1.55, pc(BEACH_COLORS[(i * 3) % 8]));
  }
}

/** Swimming-zone buoy (sits on the water at y = 0). */
export function buoy(F: LocalFrame, x: number, z: number): void {
  F.shape('solid', SHAPES.sphere, x, 0.05, z, 0.35, 0.3, 0.35, col('#ff8a1f'));
}

/** Swimming raft anchored offshore. */
export function raft(F: LocalFrame): void {
  for (const x of [-1.3, 1.3]) for (const z of [-1.3, 1.3]) F.shape('solid', SHAPES.cylLow, x, -0.1, z, 0.35, 0.5, 0.35, WHITE);
  F.box('solid', -1.7, 0.15, -1.7, 1.7, 0.35, 1.7, WOOD);
  F.beam('solid', [-0.3, -0.8, 1.75], [-0.3, 1.0, 1.75], 0.05, STEEL);
  F.beam('solid', [0.3, -0.8, 1.75], [0.3, 1.0, 1.75], 0.05, STEEL);
}

/** Inflatable water park: bright floating pads, a climbing tower, a slide, joined in a ring. */
export function aquaPark(F: LocalFrame, rand: () => number): void {
  const cs = ['#2f7de1', '#f5c21b', '#ff6fae', '#2fbf4f', '#ff8a1f'];
  const n = 10;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const x = Math.cos(a) * 11;
    const z = Math.sin(a) * 7;
    const c = pc(cs[i % cs.length]);
    const big = i % 3 === 0;
    F.box('solid', x - 2.2, -0.2, z - 1.4, x + 2.2, big ? 1.4 : 0.6, z + 1.4, c);
    if (big) {
      F.box('solid', x - 1.0, 1.4, z - 0.8, x + 1.0, 3.2 + rand(), z + 0.8, pc(cs[(i + 2) % cs.length]));
      F.poly('solid', [[x - 0.8, 3.0, z], [x + 0.8, 3.0, z], [x + 0.8, 0.6, z + 3.4], [x - 0.8, 0.6, z + 3.4]], pc(cs[(i + 1) % cs.length]), [0, 1, 0.6]);
    } else {
      for (const k of [-1.2, 0, 1.2]) F.shape('solid', SHAPES.cyl, x + k, 0.9, z, 0.3, 0.6, 0.3, pc(cs[(i + 3) % cs.length]));
    }
  }
}

/** Lamp post with two lanterns (pier, boardwalk). */
export function pierLamp(F: LocalFrame, x: number, y: number, z: number): void {
  F.beam('solid', [x, y, z], [x, y + 3.8, z], 0.12, col('#2b4a3c'));
  F.beam('solid', [x - 0.5, y + 3.6, z], [x + 0.5, y + 3.6, z], 0.06, col('#2b4a3c'));
  for (const s of [-0.5, 0.5]) F.box('lamp', x + s - 0.16, y + 3.2, z - 0.16, x + s + 0.16, y + 3.6, z + 0.16, LAMP);
}

/** Park bench (facing +z). */
export function bench(F: LocalFrame, x: number, y: number, z: number): void {
  F.box('solid', x - 0.8, y + 0.42, z - 0.22, x + 0.8, y + 0.48, z + 0.22, WOOD);
  F.box('solid', x - 0.8, y + 0.55, z - 0.3, x + 0.8, y + 0.85, z - 0.24, WOOD);
  for (const s of [-0.7, 0.7]) F.box('solid', x + s - 0.04, y, z - 0.25, x + s + 0.04, y + 0.45, z + 0.2, DARK);
}

/** Helter-skelter: a striped tower with a spiral slide round it. */
export function helterSkelter(F: LocalFrame, color: string): void {
  const c = pc(color);
  const H = 12;
  for (let y = 0; y < H; y += 1.5) F.shape('solid', SHAPES.cyl, 0, y + 0.75, 0, 1.6, 1.5, 1.6, Math.round(y / 1.5) % 2 ? WHITE : c);
  F.shape('solid', SHAPES.cone, 0, H + 1.2, 0, 2.1, 2.4, 2.1, c);
  F.shape('solid', SHAPES.sphere, 0, H + 2.5, 0, 0.25, 0.25, 0.25, col('#e0b84a'));
  const n = 60;
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 6;
    const a1 = ((i + 1) / n) * Math.PI * 6;
    const y0 = H - 1 - (i / n) * (H - 1.4);
    const y1 = H - 1 - ((i + 1) / n) * (H - 1.4);
    const r = 2.6;
    F.poly('solid', [[Math.cos(a0) * 1.6, y0, Math.sin(a0) * 1.6], [Math.cos(a0) * r, y0, Math.sin(a0) * r], [Math.cos(a1) * r, y1, Math.sin(a1) * r], [Math.cos(a1) * 1.6, y1, Math.sin(a1) * 1.6]], col('#f5c21b'), [0, 1, 0]);
  }
}

/** Arcade pavilion at the pier's land end: a domed hall with bulbs and a lit sign. */
export function pierPavilion(F: LocalFrame, width: number, color: string): void {
  const c = pc(color);
  const w = width / 2;
  F.box('solid', -w, 0, 0, w, 4.6, 10, col('#f4ecd8'));
  F.box('solid', -w - 0.2, 4.6, -0.2, w + 0.2, 5.0, 10.2, c);
  F.box('solid', -2.4, 0, -0.05, 2.4, 3.6, 0.05, DARK);
  for (const s of [-1, 1]) F.box('glass', s * (w - 3.2) - 2, 1.0, -0.06, s * (w - 3.2) + 2, 3.4, 0.02, col('#9fd0f0'));
  F.shape('solid', SHAPES.sphere, 0, 5.0, 5, 3.4, 3.0, 3.4, c);
  F.shape('solid', SHAPES.sphere, 0, 8.2, 5, 0.35, 0.35, 0.35, col('#e0b84a'));
  for (const s of [-1, 1]) {
    F.shape('solid', SHAPES.cyl, s * w, 5.8, 0.6, 0.7, 2.4, 0.7, c);
    F.shape('solid', SHAPES.cone, s * w, 7.6, 0.6, 0.9, 1.4, 0.9, WHITE);
  }
  for (let x = -w; x <= w; x += 0.7) F.box('lamp', x - 0.08, 4.65, -0.32, x + 0.08, 4.85, -0.2, [LAMP, col('#ff6b6b'), col('#7fd1ff')][Math.round(x / 0.7 + 30) % 3]);
  F.box('lamp', -3.5, 5.2, -0.25, 3.5, 6.2, -0.1, col('#ff5fa2'));
}

/** Lighthouse: a stepped red-and-white tower, gallery, glazed lantern, red cap; a keeper's cottage. */
export function lighthouse(F: LocalFrame, H: number): { lamp: number } {
  const red = col('#d8322a');
  F.shape('solid', SHAPES.cyl, 0, 0.5, 0, 4.4, 1.2, 4.4, col('#b8b2a6'));
  const bands = 6;
  for (let i = 0; i < bands; i++) {
    const y0 = 1.1 + (i * (H - 1.1)) / bands;
    const y1 = 1.1 + ((i + 1) * (H - 1.1)) / bands;
    const r = 3.1 - (i / bands) * 1.2;
    F.shape('solid', SHAPES.cyl, 0, (y0 + y1) / 2, 0, r, y1 - y0, r, i % 2 ? red : WHITE);
  }
  for (let i = 0; i < 5; i++) {
    const a = i * 1.3;
    const y = 4 + (i * (H - 8)) / 5;
    const r = 3.1 - ((y - 1.1) / (H - 1.1)) * 1.2 + 0.02;
    F.box('solid', Math.cos(a) * r - 0.25, y, Math.sin(a) * r - 0.25, Math.cos(a) * r + 0.25, y + 0.9, Math.sin(a) * r + 0.25, DARK);
  }
  F.box('solid', -0.7, 1.1, 2.9, 0.7, 3.2, 3.2, col('#5a3a22'));
  // Gallery with railing, lantern, cap.
  F.shape('solid', SHAPES.cyl, 0, H + 0.15, 0, 2.7, 0.3, 2.7, DARK);
  for (let i = 0; i < 20; i++) {
    const a0 = (i / 20) * Math.PI * 2;
    const a1 = ((i + 1) / 20) * Math.PI * 2;
    F.beam('solid', [Math.cos(a0) * 2.6, H + 0.3, Math.sin(a0) * 2.6], [Math.cos(a0) * 2.6, H + 1.4, Math.sin(a0) * 2.6], 0.06, DARK);
    F.beam('solid', [Math.cos(a0) * 2.6, H + 1.4, Math.sin(a0) * 2.6], [Math.cos(a1) * 2.6, H + 1.4, Math.sin(a1) * 2.6], 0.06, DARK);
  }
  // The lantern: its glass glows at night (a lamp core inside would be hidden by the glass).
  F.shape('lamp', SHAPES.cyl, 0, H + 1.8, 0, 1.45, 3.0, 1.45, col('#fff1b8'));
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    F.beam('solid', [Math.cos(a) * 1.5, H + 0.3, Math.sin(a) * 1.5], [Math.cos(a) * 1.5, H + 3.3, Math.sin(a) * 1.5], 0.08, red);
  }
  F.shape('solid', SHAPES.cone, 0, H + 4.1, 0, 1.9, 1.6, 1.9, red);
  F.shape('solid', SHAPES.sphere, 0, H + 5.0, 0, 0.35, 0.35, 0.35, DARK);
  F.beam('solid', [0, H + 5.2, 0], [0, H + 6.2, 0], 0.05, DARK);
  // Keeper's cottage behind (inland of) the tower.
  const cx = -1;
  const cz = -9;
  F.box('solid', cx - 4, 0, cz - 2.8, cx + 4, 3.4, cz + 2.8, WHITE);
  F.poly('solid', [[cx - 4.3, 3.4, cz - 3.1], [cx + 4.3, 3.4, cz - 3.1], [cx + 4.3, 5.4, cz], [cx - 4.3, 5.4, cz]], red, [0, 1, -1]);
  F.poly('solid', [[cx - 4.3, 5.4, cz], [cx + 4.3, 5.4, cz], [cx + 4.3, 3.4, cz + 3.1], [cx - 4.3, 3.4, cz + 3.1]], red, [0, 1, 1]);
  for (const s of [-1, 1]) F.poly('solid', [[cx + s * 4, 3.4, cz - 2.8], [cx + s * 4, 3.4, cz + 2.8], [cx + s * 4, 5.3, cz]], WHITE, [s, 0, 0]);
  F.box('solid', cx + 2.2, 4.4, cz - 0.6, cx + 2.9, 6.0, cz + 0.1, col('#8a5a3a'));
  F.box('solid', cx - 0.5, 0, cz + 2.8, cx + 0.5, 2.1, cz + 2.86, col('#2f7de1'));
  for (const x of [-2.6, 2.4]) {
    F.box('solid', cx + x - 0.6, 1.2, cz + 2.8, cx + x + 0.6, 2.4, cz + 2.86, col('#2a3a4a'));
    F.box('lamp', cx + x - 0.45, 1.3, cz + 2.86, cx + x + 0.45, 2.3, cz + 2.9, col('#ffd28a'));
  }
  return { lamp: H + 1.8 };
}
