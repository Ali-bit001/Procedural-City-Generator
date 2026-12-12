/**
 * Fairground rides for the theme parks and the pleasure pier: a big wheel, a roller coaster, a carousel,
 * a swing ride, a drop tower, a swinging pirate ship, teacups and bumper cars.
 *
 * Each ride is drawn in two halves: what stands still (legs, masts, track, platforms; merged into one
 * static builder with everything else) and what moves (the wheel and its gondolas, horses, seats, the
 * ship, the coaster's cars...). The moving parts are instances in a shared `Parts` pool, one instanced
 * mesh per part kind and material, so all the rides in the region take a few dozen draw calls; each
 * ride's `update` just writes its parts' matrices. Rides run in cycles (load, run, slow down) on their
 * own clocks, and their bulbs light up at night (the city's lamp material).
 */
import * as THREE from 'three';
import { LocalFrame, MeshBuilder, SHAPES, col } from '../buildings/mesher/MeshBuilder';
import { toyStuds } from '../buildings/mesher/toyMesher';
import type { CityMaterials } from '../render/materials';
import { paint } from '../render/visualStyle';
import { HAIR, SHIRT, SKIN } from './toyPeople';

export interface RideFrame {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface Ride {
  kind: string;
  /** Centre (for the camera and distance checks). */
  at: THREE.Vector3;
  update(t: number, dt: number): void;
}

const Zv = new THREE.Vector3(0, 0, 1);
const WHITE = col('#f4f4f2');
const STEEL = col('#9aa3ad');
const DARK = col('#3b3e42');
const GOLD = col('#e0b84a');
const BULB = col('#ffe2a0');
const BULBS = ['#ffe2a0', '#ff6b6b', '#7fd1ff', '#9dff8a', '#ffd84a', '#ff9be0'].map(col);

// ---------------------------------------------------------------- part pool

type Draw = (fixed: LocalFrame, tinted: LocalFrame) => void;

interface Kind {
  draw: Draw;
  colors: THREE.Color[];
  meshes: THREE.InstancedMesh[];
  dirty: boolean;
}

const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

/**
 * Instanced moving parts. `define` a kind (drawn at the origin: `fixed` in its own colours, `tinted` in
 * white, tinted per instance), `add` instances, `build` once, then `set` matrices each frame.
 */
export class Parts {
  private kinds = new Map<string, Kind>();

  has(kind: string): boolean {
    return this.kinds.has(kind);
  }

  define(kind: string, draw: Draw): void {
    if (!this.kinds.has(kind)) this.kinds.set(kind, { draw, colors: [], meshes: [], dirty: false });
  }

  add(kind: string, color = '#ffffff'): number {
    const k = this.kinds.get(kind)!;
    k.colors.push(new THREE.Color(paint(color)));
    return k.colors.length - 1;
  }

  set(kind: string, i: number, m: THREE.Matrix4): void {
    const k = this.kinds.get(kind)!;
    for (const mesh of k.meshes) mesh.setMatrixAt(i, m);
    k.dirty = true;
  }

  hide(kind: string, i: number): void {
    this.set(kind, i, ZERO);
  }

  build(root: THREE.Object3D, mats: CityMaterials): void {
    for (const k of this.kinds.values()) {
      if (!k.colors.length) continue;
      const fb = new MeshBuilder();
      const tb = new MeshBuilder();
      k.draw(new LocalFrame(fb, 0, 0, 0, 0), new LocalFrame(tb, 0, 0, 0, 0));
      for (const [b, tint] of [[fb, false], [tb, true]] as [MeshBuilder, boolean][]) {
        const g = b.build(mats.materials);
        for (const child of g.children) {
          const src = child as THREE.Mesh;
          const im = new THREE.InstancedMesh(src.geometry, src.material, k.colors.length);
          im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
          im.frustumCulled = false;
          im.castShadow = src.name === 'solid';
          im.receiveShadow = src.name !== 'lamp';
          if (tint) k.colors.forEach((c, i) => im.setColorAt(i, c));
          for (let i = 0; i < k.colors.length; i++) im.setMatrixAt(i, ZERO);
          k.meshes.push(im);
          root.add(im);
        }
      }
    }
  }

  /** Upload the matrices that changed this frame. */
  flush(): void {
    for (const k of this.kinds.values()) {
      if (!k.dirty) continue;
      for (const m of k.meshes) m.instanceMatrix.needsUpdate = true;
      k.dirty = false;
    }
  }

  dispose(): void {
    for (const k of this.kinds.values()) for (const m of k.meshes) m.geometry.dispose();
    this.kinds.clear();
  }
}

// ---------------------------------------------------------------- helpers

const frameMatrix = (f: RideFrame) => new THREE.Matrix4().makeRotationY(f.yaw).setPosition(f.x, f.y, f.z);
const _m = new THREE.Matrix4();
const _n = new THREE.Matrix4();

/** A seated rider (blocky figure from the hips up, legs forward), facing +z, hips at the origin. */
function rider(L: LocalFrame, x: number, y: number, z: number, k: number, yaw = 0): void {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const P = (a: number, b: number): [number, number] => [x + a * c + b * s, z - a * s + b * c];
  const m = (a: string[], i: number) => a[((i % a.length) + a.length) % a.length];
  const skin = col(m(SKIN, k));
  const shirt = col(m(SHIRT, k * 3 + 1));
  const hair = col(m(HAIR, k * 5 + 2));
  const box = (a0: number, y0: number, b0: number, a1: number, y1: number, b1: number, cc: THREE.Color) => {
    const [cx, cz] = P((a0 + a1) / 2, (b0 + b1) / 2);
    const hw = Math.abs(a1 - a0) / 2;
    const hd = Math.abs(b1 - b0) / 2;
    // Axis-aligned when yaw is a quarter turn; good enough for seated riders.
    const swap = Math.abs(s) > 0.7;
    L.box('solid', cx - (swap ? hd : hw), y + y0, cz - (swap ? hw : hd), cx + (swap ? hd : hw), y + y1, cz + (swap ? hw : hd), cc);
  };
  box(-0.26, 0, -0.14, 0.26, 0.6, 0.14, shirt);
  box(-0.19, 0.6, -0.18, 0.19, 0.98, 0.18, skin);
  box(-0.21, 0.88, -0.2, 0.21, 1.02, 0.15, hair);
  box(-0.24, -0.05, 0.1, 0.24, 0.18, 0.55, col('#2a3a5a'));
}

/** Ring of bulbs (lamp bucket) round the y axis. */
function bulbRing(L: LocalFrame, r: number, y: number, n: number, colorful = true): void {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const c = colorful ? BULBS[i % BULBS.length] : BULB;
    L.box('lamp', Math.cos(a) * r - 0.09, y - 0.09, Math.sin(a) * r - 0.09, Math.cos(a) * r + 0.09, y + 0.09, Math.sin(a) * r + 0.09, c);
  }
}

/** Disc made of n sectors, alternating between the fixed (white) and tinted builders: a striped canopy. */
function stripedCone(F: LocalFrame, T: LocalFrame, r: number, y0: number, y1: number, n: number, rIn = 0): void {
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2;
    const a1 = ((i + 1) / n) * Math.PI * 2;
    const L = i % 2 ? F : T;
    const p0: [number, number, number] = [Math.cos(a0) * r, y0, Math.sin(a0) * r];
    const p1: [number, number, number] = [Math.cos(a1) * r, y0, Math.sin(a1) * r];
    if (rIn > 0) {
      const q0: [number, number, number] = [Math.cos(a0) * rIn, y1, Math.sin(a0) * rIn];
      const q1: [number, number, number] = [Math.cos(a1) * rIn, y1, Math.sin(a1) * rIn];
      L.poly('solid', [p0, p1, q1, q0], WHITE, [0, 1, 0]);
    } else L.poly('solid', [p0, p1, [0, y1, 0]], WHITE, [0, 1, 0]);
  }
}

/** Run / stop cycle: 0..1 how fast the ride is going (eased up and down). */
function cycle(t: number, run: number, stop: number, ramp: number, phase: number): number {
  const u = (t + phase) % (run + stop);
  if (u > run) return 0;
  return Math.min(1, u / ramp, (run - u) / ramp);
}

/** Low safety fence round a circle (posts and two rails), with a gap facing +z (the entrance). */
function ringFence(F: LocalFrame, r: number, c = WHITE): void {
  const n = Math.max(12, Math.round((Math.PI * 2 * r) / 2.5));
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2;
    const a1 = ((i + 1) / n) * Math.PI * 2;
    if (Math.abs(Math.atan2(Math.cos(a0), Math.sin(a0))) < 0.25) continue; // gap at +z
    const p = (a: number, y: number): [number, number, number] => [Math.cos(a) * r, y, Math.sin(a) * r];
    F.beam('solid', p(a0, 0), p(a0, 1.05), 0.08, c);
    F.beam('solid', p(a0, 1.0), p(a1, 1.0), 0.06, c);
    F.beam('solid', p(a0, 0.5), p(a1, 0.5), 0.05, c);
  }
}

// ---------------------------------------------------------------- big wheel

/** Big wheel of radius R: A-frame legs, axle at R + 3, gondolas hanging from the rim (wheel plane x-y). */
export function bigWheel(S: MeshBuilder, P: Parts, f: RideFrame, R: number, color: string, phase: number): Ride {
  const F = new LocalFrame(S, f.x, f.y, f.z, f.yaw);
  const H = R + 4;
  const leg = col('#e9ecef');
  for (const z of [-1, 1]) {
    for (const x of [-1, 1]) F.beam('solid', [x * R * 0.55, 0, z * 4.4], [0, H, z * 2.95], 0.6, leg);
    F.beam('solid', [-R * 0.29, H * 0.48, z * 3.7], [R * 0.29, H * 0.48, z * 3.7], 0.35, leg);
    for (const x of [-1, 1]) F.box('solid', x * R * 0.55 - 0.8, -0.3, z * 4.4 - 0.8, x * R * 0.55 + 0.8, 0.25, z * 4.4 + 0.8, col('#b8b2a6'));
  }
  F.shape('solid', SHAPES.cyl, 0, H, 0, 0.55, 6.6, 0.55, STEEL, Zv);
  // Boarding platform under the lowest gondola, with steps and a little ticket booth.
  F.box('solid', -3.4, 0, -2.2, 3.4, 0.9, 2.2, col('#c9c2b4'));
  F.box('solid', -1.4, 0, 2.2, 1.4, 0.45, 3.4, col('#c9c2b4'));
  const bx = R * 0.55 + 3;
  F.box('solid', bx - 1.3, 0, 3.5, bx + 1.3, 2.6, 5.5, paint(color));
  F.box('solid', bx - 1.5, 2.6, 3.3, bx + 1.5, 2.85, 5.7, WHITE);
  toyStuds(F, bx - 1.3, bx + 1.3, 3.5, 5.5, 2.85, WHITE, 0.6);
  // The wheel itself: two rims, spokes, ties, bulbs (one kind per radius).
  const rimKind = `wheel:${R.toFixed(1)}`;
  const n = Math.max(10, Math.round((Math.PI * 2 * R) / 6.6));
  P.define(rimKind, (L, T) => {
    const N = n * 2;
    for (const z of [-2.4, 2.4]) {
      for (let i = 0; i < N; i++) {
        const a0 = (i / N) * Math.PI * 2;
        const a1 = ((i + 1) / N) * Math.PI * 2;
        T.beam('solid', [Math.cos(a0) * R, Math.sin(a0) * R, z], [Math.cos(a1) * R, Math.sin(a1) * R, z], 0.36, WHITE);
        T.beam('solid', [Math.cos(a0) * R * 0.86, Math.sin(a0) * R * 0.86, z], [Math.cos(a1) * R * 0.86, Math.sin(a1) * R * 0.86, z], 0.22, WHITE);
        L.box('lamp', Math.cos(a0) * R - 0.12, Math.sin(a0) * R - 0.12, z - 0.12 + Math.sign(z) * 0.3, Math.cos(a0) * R + 0.12, Math.sin(a0) * R + 0.12, z + 0.12 + Math.sign(z) * 0.3, BULBS[i % BULBS.length]);
      }
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        L.beam('solid', [Math.cos(a) * 1.2, Math.sin(a) * 1.2, z * 0.6], [Math.cos(a) * R, Math.sin(a) * R, z], 0.14, leg);
        L.beam('solid', [Math.cos(a) * R * 0.86, Math.sin(a) * R * 0.86, z], [Math.cos(a + Math.PI / n) * R, Math.sin(a + Math.PI / n) * R, z], 0.1, leg);
        for (let k = 1; k < 4; k++) L.box('lamp', Math.cos(a) * R * k * 0.24 - 0.1, Math.sin(a) * R * k * 0.24 - 0.1, z - 0.1, Math.cos(a) * R * k * 0.24 + 0.1, Math.sin(a) * R * k * 0.24 + 0.1, z + 0.1, BULB);
      }
    }
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      L.beam('solid', [Math.cos(a) * R, Math.sin(a) * R, -2.4], [Math.cos(a) * R, Math.sin(a) * R, 2.4], 0.22, STEEL);
    }
    L.shape('solid', SHAPES.cyl, 0, 0, 0, 1.6, 2.4, 1.6, GOLD, Zv);
  });
  P.define('gondola', (L, T) => {
    // Pivot at the origin; the cabin hangs below.
    for (const x of [-0.7, 0.7]) L.beam('solid', [0, 0, 0], [x, -1.0, 0], 0.08, STEEL);
    L.box('solid', -1.05, -1.15, -0.95, 1.05, -1.0, 0.95, WHITE);
    toyStuds(L, -0.9, 0.9, -0.8, 0.8, -1.0, WHITE, 0.6);
    T.box('solid', -0.95, -2.95, -0.85, 0.95, -2.05, 0.85, WHITE);
    L.box('glass', -0.92, -2.05, -0.82, 0.92, -1.2, 0.82, col('#9fd0f0'));
    for (const x of [-0.95, 0.95]) for (const z of [-0.85, 0.85]) L.beam('solid', [x, -2.1, z], [x, -1.15, z], 0.08, WHITE);
    rider(L, -0.4, -2.6, 0.25, 3, Math.PI);
    rider(L, 0.4, -2.6, -0.25, 6, 0);
  });
  const rim = P.add(rimKind, color);
  const gond = Array.from({ length: n }, (_, i) => P.add('gondola', ['#e8352c', '#2f7de1', '#f5c21b', '#2fbf4f', '#ff8a1f', '#9b4dd6'][i % 6]));
  const base = frameMatrix(f);
  const at = new THREE.Vector3(0, H, 0).applyMatrix4(base);
  const w = (Math.PI * 2) / 150;
  return {
    kind: 'wheel',
    at,
    update(t) {
      const a = t * w + phase;
      P.set(rimKind, rim, _m.copy(base).multiply(_n.makeTranslation(0, H, 0)).multiply(_n.makeRotationZ(a)));
      gond.forEach((g, i) => {
        const b = a + (i / n) * Math.PI * 2;
        _m.copy(base).multiply(_n.makeTranslation(Math.cos(b) * R, H + Math.sin(b) * R, 0)).multiply(_n.makeRotationZ(Math.sin(t * 0.7 + i) * 0.04));
        P.set('gondola', g, _m);
      });
    },
  };
}

// ---------------------------------------------------------------- carousel

export function carousel(S: MeshBuilder, P: Parts, f: RideFrame, color: string, phase: number): Ride {
  const F = new LocalFrame(S, f.x, f.y, f.z, f.yaw);
  F.shape('solid', SHAPES.cyl, 0, 0.27, 0, 8.7, 0.55, 8.7, col('#c9b8a0'));
  for (let i = 0; i < 3; i++) F.box('solid', -1.2, 0, 8.6 + i * 0.4, 1.2, 0.55 - i * 0.18, 9.0 + i * 0.4, col('#c9b8a0'));
  ringFence(F, 10);
  P.define('carouselTop', (L, T) => {
    L.shape('solid', SHAPES.cyl, 0, 0.65, 0, 8.2, 0.2, 8.2, col('#8a5a3a'));
    L.shape('solid', SHAPES.cyl, 0, 3.4, 0, 1.3, 5.4, 1.3, GOLD);
    L.shape('lamp', SHAPES.cyl, 0, 3.0, 0, 1.36, 1.6, 1.36, col('#ffe9b8'));
    stripedCone(L, T, 8.6, 5.6, 8.4, 16);
    // Scalloped valance with bulbs, a finial on top.
    for (let i = 0; i < 16; i++) {
      const a0 = (i / 16) * Math.PI * 2;
      const a1 = ((i + 1) / 16) * Math.PI * 2;
      (i % 2 ? T : L).poly('solid', [[Math.cos(a0) * 8.6, 5.6, Math.sin(a0) * 8.6], [Math.cos(a1) * 8.6, 5.6, Math.sin(a1) * 8.6], [Math.cos((a0 + a1) / 2) * 8.6, 4.8, Math.sin((a0 + a1) / 2) * 8.6]], WHITE);
    }
    bulbRing(L, 8.65, 5.45, 32);
    bulbRing(L, 1.45, 5.8, 10, false);
    L.shape('solid', SHAPES.cyl, 0, 5.7, 0, 8.4, 0.12, 8.4, GOLD);
    L.shape('solid', SHAPES.sphere, 0, 8.6, 0, 0.45, 0.45, 0.45, GOLD);
    L.beam('solid', [0, 8.9, 0], [0, 10.2, 0], 0.08, DARK);
    T.poly('solid', [[0, 10.2, 0], [0, 9.6, 0], [1.0, 9.9, 0]], WHITE);
  });
  const horse = (withRider: boolean) => (L: LocalFrame, T: LocalFrame) => {
    L.beam('solid', [0, -0.4, 0], [0, 4.9, 0], 0.09, GOLD);
    T.box('solid', -0.22, 1.0, -0.7, 0.22, 1.45, 0.55, WHITE);
    T.box('solid', -0.15, 1.35, 0.45, 0.15, 2.0, 0.75, WHITE);
    T.box('solid', -0.13, 1.75, 0.7, 0.13, 1.98, 1.05, WHITE);
    for (const [x, z, k] of [[-0.14, -0.55, -0.4], [0.14, -0.55, 0.3], [-0.14, 0.4, 0.5], [0.14, 0.4, -0.2]] as [number, number, number][]) L.beam('solid', [x, 1.05, z], [x, 0.45, z + k * 0.6], 0.1, WHITE);
    L.box('solid', -0.24, 1.45, -0.3, 0.24, 1.55, 0.2, col('#c0392b'));
    L.box('solid', -0.05, 1.6, 0.4, 0.05, 2.05, 0.75, col('#3a2a1a'));
    if (withRider) rider(L, 0, 1.55, -0.1, 4);
  };
  P.define('horse', horse(false));
  P.define('horseRider', horse(true));
  const top = P.add('carouselTop', color);
  const HC = ['#f4f4f2', '#f2e3c4', '#2a2b2e', '#8a5a3a', '#c7ccd1'];
  const horses: { kind: string; i: number; r: number; a: number }[] = [];
  let k = 0;
  for (const [r, n] of [[5.2, 8], [7.0, 11]] as [number, number][]) {
    for (let i = 0; i < n; i++) {
      const kind = (k * 7) % 5 < 2 ? 'horseRider' : 'horse';
      horses.push({ kind, i: P.add(kind, HC[k % HC.length]), r, a: (i / n) * Math.PI * 2 + r });
      k++;
    }
  }
  const base = frameMatrix(f);
  let ang = phase;
  return {
    kind: 'carousel',
    at: new THREE.Vector3(0, 4, 0).applyMatrix4(base),
    update(t, dt) {
      ang += cycle(t, 50, 14, 6, phase * 10) * 0.55 * dt;
      P.set('carouselTop', top, _m.copy(base).multiply(_n.makeRotationY(ang)));
      for (const h of horses) {
        const b = h.a + ang;
        _m.copy(base).multiply(_n.makeRotationY(b)).multiply(_n.makeTranslation(0, 0.4 + 0.32 * Math.sin(ang * 3 + h.a * 2), h.r)).multiply(_n.makeRotationY(Math.PI / 2));
        P.set(h.kind, h.i, _m);
      }
    },
  };
}

// ---------------------------------------------------------------- swing ride

export function swingRide(S: MeshBuilder, P: Parts, f: RideFrame, color: string, phase: number): Ride {
  const F = new LocalFrame(S, f.x, f.y, f.z, f.yaw);
  const c = paint(color);
  F.shape('solid', SHAPES.cyl, 0, 0.3, 0, 4.2, 0.6, 4.2, col('#c9b8a0'));
  F.shape('solid', SHAPES.cyl, 0, 8, 0, 0.9, 16, 0.9, c);
  for (let y = 2; y < 15; y += 3) F.shape('lamp', SHAPES.cyl, 0, y, 0, 0.95, 0.25, 0.95, BULB);
  ringFence(F, 15);
  P.define('swingCrown', (L, T) => {
    stripedCone(L, T, 6.2, 0, 2.6, 14);
    L.shape('solid', SHAPES.cyl, 0, -0.15, 0, 6.2, 0.3, 6.2, GOLD);
    bulbRing(L, 6.25, -0.15, 28);
    L.shape('solid', SHAPES.cyl, 0, 2.6, 0, 1.2, 0.8, 1.2, GOLD);
    L.shape('solid', SHAPES.sphere, 0, 3.4, 0, 0.5, 0.5, 0.5, GOLD);
  });
  P.define('swingSeat', (L, T) => {
    for (const z of [-0.3, 0.3]) L.beam('solid', [0, 0, z], [0, -6, z], 0.04, STEEL);
    T.box('solid', -0.35, -6.45, -0.35, 0.35, -6.3, 0.35, WHITE);
    T.box('solid', -0.4, -6.45, -0.35, -0.3, -5.8, 0.35, WHITE);
    rider(L, 0, -6.3, 0, 2, Math.PI / 2);
  });
  const crown = P.add('swingCrown', color);
  const n = 16;
  const seats = Array.from({ length: n }, (_, i) => P.add('swingSeat', ['#f5c21b', '#2f7de1', '#e8352c', '#2fbf4f'][i % 4]));
  const base = frameMatrix(f);
  let ang = 0;
  return {
    kind: 'swing',
    at: new THREE.Vector3(0, 10, 0).applyMatrix4(base),
    update(t, dt) {
      const u = cycle(t, 46, 16, 8, phase * 10);
      const w = 1.45 * u;
      ang += w * dt;
      const hc = 7.2 + 4.8 * Math.min(1, u * 3);
      let tilt = 0;
      for (let it = 0; it < 3; it++) tilt = Math.atan((w * w * (6.2 + 6 * Math.sin(tilt))) / 9.81);
      P.set('swingCrown', crown, _m.copy(base).multiply(_n.makeTranslation(0, hc, 0)).multiply(_n.makeRotationY(ang)));
      for (let i = 0; i < n; i++) {
        const b = ang + (i / n) * Math.PI * 2;
        _m.copy(base).multiply(_n.makeTranslation(0, hc - 0.2, 0)).multiply(_n.makeRotationY(b)).multiply(_n.makeTranslation(0, 0, 6)).multiply(_n.makeRotationX(-tilt));
        P.set('swingSeat', seats[i], _m);
      }
    },
  };
}

// ---------------------------------------------------------------- drop tower

export function dropTower(S: MeshBuilder, P: Parts, f: RideFrame, color: string, phase: number, H = 56): Ride {
  const F = new LocalFrame(S, f.x, f.y, f.z, f.yaw);
  const c = paint(color);
  F.shape('solid', SHAPES.cyl, 0, 0.3, 0, 5, 0.6, 5, col('#c9b8a0'));
  const w = 1.1;
  for (const x of [-w, w]) for (const z of [-w, w]) F.beam('solid', [x, 0, z], [x, H, z], 0.32, c);
  for (let y = 3; y < H; y += 3.5) {
    F.beam('solid', [-w, y, -w], [w, y + 3.5, -w], 0.1, WHITE);
    F.beam('solid', [w, y, w], [-w, y + 3.5, w], 0.1, WHITE);
    F.beam('solid', [-w, y, -w], [-w, y + 3.5, w], 0.1, WHITE);
    F.beam('solid', [w, y, w], [w, y + 3.5, -w], 0.1, WHITE);
  }
  F.box('solid', -1.9, H, -1.9, 1.9, H + 2.6, 1.9, c);
  F.box('solid', -2.1, H + 2.6, -2.1, 2.1, H + 3.0, 2.1, WHITE);
  for (const x of [-2.15, 2.15]) for (let y = H + 0.4; y < H + 2.4; y += 0.6) F.box('lamp', x - 0.05, y, -1.6, x + 0.05, y + 0.25, 1.6, BULBS[Math.floor(y) % BULBS.length]);
  F.box('lamp', -0.2, H + 3.0, -0.2, 0.2, H + 3.5, 0.2, col('#ff3b30'));
  ringFence(F, 7);
  P.define('dropRing', (L, T) => {
    const n = 12;
    T.shape('solid', SHAPES.cyl, 0, 0.2, 0, 3.0, 0.5, 3.0, WHITE);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const x = Math.cos(a) * 2.6;
      const z = Math.sin(a) * 2.6;
      L.box('solid', x - 0.35, -0.6, z - 0.35, x + 0.35, 0.0, z + 0.35, DARK);
      // Riders sit facing out, legs dangling.
      rider(L, x * 1.1, -0.55, z * 1.1, i, Math.atan2(x, z));
      L.box('lamp', Math.cos(a) * 3.05 - 0.08, 0.35, Math.sin(a) * 3.05 - 0.08, Math.cos(a) * 3.05 + 0.08, 0.5, Math.sin(a) * 3.05 + 0.08, BULBS[i % BULBS.length]);
    }
    L.shape('solid', SHAPES.cyl, 0, 0.8, 0, 1.6, 1.2, 1.6, STEEL);
  });
  const ring = P.add('dropRing', color);
  const base = frameMatrix(f);
  const top = H - 7;
  const low = 1.6;
  return {
    kind: 'drop',
    at: new THREE.Vector3(0, H / 2, 0).applyMatrix4(base),
    update(t) {
      const u = (t + phase * 40) % 46;
      let y: number;
      if (u < 10) y = low;
      else if (u < 30) {
        const k = (u - 10) / 20;
        y = low + (top - low) * k * k * (3 - 2 * k);
      } else if (u < 34) y = top;
      else {
        // Free fall, then the brakes.
        const tf = u - 34;
        const fall = 0.5 * 9.81 * tf * tf;
        const brakeAt = top - 16;
        const tb = Math.sqrt((2 * (top - brakeAt)) / 9.81);
        if (top - fall > brakeAt) y = top - fall;
        else {
          const v0 = 9.81 * tb;
          const td = tf - tb;
          const dec = (v0 * v0) / (2 * (brakeAt - low - 2));
          const tStop = v0 / dec;
          y = td < tStop ? brakeAt - (v0 * td - 0.5 * dec * td * td) : Math.max(low, low + 2 - (td - tStop) * 0.7);
        }
      }
      P.set('dropRing', ring, _m.copy(base).multiply(_n.makeTranslation(0, y, 0)));
    },
  };
}

// ---------------------------------------------------------------- pirate ship

export function pirateShip(S: MeshBuilder, P: Parts, f: RideFrame, color: string, phase: number): Ride {
  const F = new LocalFrame(S, f.x, f.y, f.z, f.yaw);
  const PIV = 12.5;
  const frame = col('#e9ecef');
  for (const z of [-1, 1]) {
    for (const x of [-1, 1]) F.beam('solid', [x * 7.5, 0, z * 5.2], [0, PIV, z * 3.4], 0.55, frame);
    F.beam('solid', [-3.8, PIV * 0.5, z * 4.3], [3.8, PIV * 0.5, z * 4.3], 0.3, frame);
  }
  F.shape('solid', SHAPES.cyl, 0, PIV, 0, 0.45, 7.2, 0.45, STEEL, Zv);
  F.box('solid', -7.5, 0, -3.0, 7.5, 0.6, 3.0, col('#c9b8a0'));
  F.box('solid', -2, 0, 3.0, 2, 0.3, 4.2, col('#c9b8a0'));
  P.define('ship', (L, T) => {
    // Pivot at the origin; the hull below. Length along x.
    const hull = col('#7a4a2a');
    // The keel follows an arc about the pivot, so the ship clears the platform by the same gap all the
    // way through its swing.
    const KR = PIV - 1.1;
    const yb = -KR;
    const keel = (x: number) => -Math.sqrt(KR * KR - x * x);
    const top = (x: number) => yb + 1.6 + 1.6 * (x / 7.2) ** 2;
    const wide = (x: number) => 1.9 - 1.1 * (x / 7.2) ** 4;
    const HN = 12;
    for (let k = 0; k < HN; k++) {
      const x0 = -7.2 + (14.4 * k) / HN;
      const x1 = -7.2 + (14.4 * (k + 1)) / HN;
      const [w0, w1] = [wide(x0), wide(x1)];
      L.poly('solid', [[x0, keel(x0), -w0 * 0.6], [x1, keel(x1), -w1 * 0.6], [x1, keel(x1), w1 * 0.6], [x0, keel(x0), w0 * 0.6]], hull, [0, -1, 0]);
      L.poly('solid', [[x0, top(x0), -w0], [x0, top(x0), w0], [x1, top(x1), w1], [x1, top(x1), -w1]], col('#a9743f'), [0, 1, 0]);
      for (const z of [-1, 1]) {
        L.poly('solid', [[x0, keel(x0), z * w0 * 0.6], [x1, keel(x1), z * w1 * 0.6], [x1, top(x1), z * w1], [x0, top(x0), z * w0]], hull, [0, -0.2, z]);
        // Gunwale: a bulwark in the ride's colour above the deck.
        const g = 0.55;
        T.poly('solid', [[x0, top(x0), z * w0], [x1, top(x1), z * w1], [x1, top(x1) + g, z * w1], [x0, top(x0) + g, z * w0]], WHITE, [0, 0, z]);
        T.poly('solid', [[x0, top(x0), z * (w0 - 0.12)], [x1, top(x1), z * (w1 - 0.12)], [x1, top(x1) + g, z * (w1 - 0.12)], [x0, top(x0) + g, z * (w0 - 0.12)]], WHITE, [0, 0, -z]);
        T.poly('solid', [[x0, top(x0) + g, z * (w0 - 0.12)], [x1, top(x1) + g, z * (w1 - 0.12)], [x1, top(x1) + g, z * w1], [x0, top(x0) + g, z * w0]], WHITE, [0, 1, 0]);
      }
    }
    for (const e of [-1, 1]) {
      const w = wide(7.2);
      L.poly('solid', [[e * 7.2, keel(7.2), -w * 0.6], [e * 7.2, keel(7.2), w * 0.6], [e * 7.2, top(7.2) + 0.55, w], [e * 7.2, top(7.2) + 0.55, -w]], hull, [e, 0, 0]);
    }
    // Bowsprit, raised so that it stays inside the keel's arc.
    L.beam('solid', [7.1, yb + 3.4, 0], [8.8, yb + 4.6, 0], 0.28, hull);
    for (let x = -4.8; x <= 4.8; x += 1.6) {
      const w = wide(x) - 0.2;
      L.box('solid', x - 0.3, top(x) - 0.1, -w, x + 0.3, top(x) + 0.3, w, col('#5a3a22'));
      for (const z of [-1.0, 0, 1.0]) rider(L, x, top(x) + 0.3, z, Math.round(x * 3 + z * 7 + 20), Math.PI / 2);
    }
    L.beam('solid', [0, yb + 1.6, 0], [0, yb + 8.5, 0], 0.22, hull);
    T.poly('solid', [[0.15, yb + 8, -1.4], [0.15, yb + 8, 1.4], [0.15, yb + 4, 1.6], [0.15, yb + 4, -1.6]], WHITE);
    L.poly('solid', [[0.1, yb + 8.5, 0], [0.1, yb + 8.0, 0], [1.2, yb + 8.25, 0]], DARK);
    for (const z of [-1.8, 1.8]) for (const x of [-5, 5]) L.beam('solid', [0, 0, z * 0.9], [x, top(x) + 0.4, z * 0.92], 0.3, col('#c9ccd1'));
    for (let x = -6.5; x <= 6.5; x += 1.3) for (const z of [-1, 1]) L.box('lamp', x - 0.08, top(x) + 0.55, z * (wide(x) - 0.06) - 0.08, x + 0.08, top(x) + 0.7, z * (wide(x) - 0.06) + 0.08, BULBS[Math.round(x + 7) % BULBS.length]);
  });
  const ship = P.add('ship', color);
  const base = frameMatrix(f);
  return {
    kind: 'pirate',
    at: new THREE.Vector3(0, 7, 0).applyMatrix4(base),
    update(t) {
      const u = (t + phase * 50) % 60;
      const amp = u < 45 ? 1.1 * Math.min(1, u / 14, (45 - u) / 14) : 0;
      const th = amp * Math.sin((u * Math.PI * 2) / 6.6);
      P.set('ship', ship, _m.copy(base).multiply(_n.makeTranslation(0, PIV, 0)).multiply(_n.makeRotationZ(th)));
    },
  };
}

// ---------------------------------------------------------------- teacups

export function teacups(S: MeshBuilder, P: Parts, f: RideFrame, color: string, phase: number): Ride {
  const F = new LocalFrame(S, f.x, f.y, f.z, f.yaw);
  const c = paint(color);
  F.shape('solid', SHAPES.cyl, 0, 0.2, 0, 9.8, 0.4, 9.8, col('#c9b8a0'));
  // The teapot in the middle.
  F.shape('solid', SHAPES.sphere, 0, 2.6, 0, 1.8, 1.5, 1.8, c);
  F.shape('solid', SHAPES.cyl, 0, 4.2, 0, 0.9, 0.4, 0.9, WHITE);
  F.shape('solid', SHAPES.sphere, 0, 4.6, 0, 0.35, 0.35, 0.35, GOLD);
  F.beam('solid', [1.6, 2.6, 0], [2.7, 3.6, 0], 0.4, c);
  F.beam('solid', [-1.6, 3.0, 0], [-2.4, 2.4, 0], 0.3, WHITE);
  ringFence(F, 10.3);
  P.define('cupDeck', (L, T) => {
    for (let i = 0; i < 12; i++) {
      const a0 = (i / 12) * Math.PI * 2;
      const a1 = ((i + 1) / 12) * Math.PI * 2;
      (i % 2 ? L : T).poly('solid', [[Math.cos(a0) * 2.2, 0.45, Math.sin(a0) * 2.2], [Math.cos(a1) * 2.2, 0.45, Math.sin(a1) * 2.2], [Math.cos(a1) * 9.2, 0.45, Math.sin(a1) * 9.2], [Math.cos(a0) * 9.2, 0.45, Math.sin(a0) * 9.2]], WHITE, [0, 1, 0]);
    }
    bulbRing(L, 9.3, 0.5, 30);
  });
  P.define('cup', (L, T) => {
    T.shape('solid', SHAPES.cyl, 0, 1.0, 0, 1.25, 1.1, 1.25, WHITE);
    L.shape('solid', SHAPES.cyl, 0, 1.58, 0, 1.3, 0.1, 1.3, WHITE);
    L.shape('solid', SHAPES.cyl, 0, 0.5, 0, 0.7, 0.2, 0.7, GOLD);
    L.beam('solid', [1.25, 1.3, 0], [1.6, 1.0, 0], 0.18, WHITE);
    L.shape('solid', SHAPES.cyl, 0, 1.4, 0, 0.35, 0.5, 0.35, DARK);
    rider(L, -0.6, 0.9, 0.3, 1, Math.PI / 2);
    rider(L, 0.5, 0.9, -0.4, 5, -Math.PI / 2);
  });
  const deck = P.add('cupDeck', color);
  const CC = ['#ff6fae', '#7fd1ff', '#f5c21b', '#9dff8a', '#c58cf2', '#ff8a1f', '#f4f4f2', '#1fc4c4'];
  const cups = Array.from({ length: 8 }, (_, i) => P.add('cup', CC[i]));
  const base = frameMatrix(f);
  let a = phase;
  let spin = 0;
  return {
    kind: 'teacups',
    at: new THREE.Vector3(0, 2, 0).applyMatrix4(base),
    update(t, dt) {
      const u = cycle(t, 40, 12, 5, phase * 9);
      a += u * 0.4 * dt;
      spin += u * 1.5 * dt;
      P.set('cupDeck', deck, _m.copy(base).multiply(_n.makeRotationY(a)));
      cups.forEach((cI, i) => {
        const b = a + (i / 8) * Math.PI * 2;
        _m.copy(base).multiply(_n.makeRotationY(b)).multiply(_n.makeTranslation(0, 0.45, 6)).multiply(_n.makeRotationY(spin * (i % 2 ? 1 : -1.3) + i));
        P.set('cup', cI, _m);
      });
    },
  };
}

// ---------------------------------------------------------------- bumper cars

export function bumperCars(S: MeshBuilder, P: Parts, f: RideFrame, color: string, phase: number, rand: () => number): Ride {
  const F = new LocalFrame(S, f.x, f.y, f.z, f.yaw);
  const c = paint(color);
  const W = 12;
  const D = 8;
  F.box('solid', -W - 0.6, 0, -D - 0.6, W + 0.6, 0.18, D + 0.6, col('#4a4f57'));
  F.box('solid', -W, 0.18, -D, W, 0.2, D, col('#2c3036'));
  for (const [a, b] of [[[-W, -D], [W, -D]], [[W, -D], [W, D]], [[W, D], [-W, D]], [[-W, D], [-W, -D]]] as [number, number][][]) {
    F.beam('solid', [a[0], 0.45, a[1]], [b[0], 0.45, b[1]], 0.45, col('#f5c21b'));
  }
  for (const x of [-W, 0, W]) for (const z of [-D, D]) F.beam('solid', [x, 0.2, z], [x, 4.8, z], 0.3, c);
  F.box('solid', -W - 0.8, 4.8, -D - 0.8, W + 0.8, 5.4, D + 0.8, c);
  F.box('solid', -W - 0.9, 5.4, -D - 0.9, W + 0.9, 5.6, D + 0.9, WHITE);
  toyStuds(F, -W, W, -D, D, 5.6, WHITE, 2.2);
  for (let x = -W + 2; x < W; x += 4) for (let z = -D + 2; z < D; z += 4) F.box('lamp', x - 0.25, 4.65, z - 0.25, x + 0.25, 4.8, z + 0.25, BULBS[(x + z + 40) % BULBS.length]);
  for (let x = -W; x <= W; x += 1.2) F.box('lamp', x - 0.08, 5.0, D + 0.82, x + 0.08, 5.2, D + 0.9, BULBS[Math.round(x + 20) % BULBS.length]);
  P.define('bumper', (L, T) => {
    L.box('solid', -0.85, 0.2, -1.15, 0.85, 0.5, 1.15, DARK);
    T.box('solid', -0.75, 0.5, -1.0, 0.75, 0.95, 1.0, WHITE);
    T.box('solid', -0.75, 0.95, -1.0, 0.75, 1.3, -0.5, WHITE);
    L.beam('solid', [0, 0.9, -0.9], [0, 4.6, -0.9], 0.06, STEEL);
    L.box('lamp', -0.1, 4.45, -1.0, 0.1, 4.6, -0.8, col('#fff2a8'));
    rider(L, 0, 0.7, 0.05, 3);
  });
  const CC = ['#e8352c', '#2f7de1', '#f5c21b', '#2fbf4f', '#ff8a1f', '#9b4dd6', '#1fc4c4', '#ff6fae', '#f4f4f2'];
  const cars = CC.map((cc, i) => ({ i: P.add('bumper', cc), x: (rand() * 2 - 1) * (W - 2), z: (rand() * 2 - 1) * (D - 2), h: rand() * 6.28, turn: 0, v: 0, k: i }));
  const base = frameMatrix(f);
  return {
    kind: 'bumper',
    at: new THREE.Vector3(0, 2, 0).applyMatrix4(base),
    update(t, dt) {
      const run = cycle(t, 55, 12, 2, phase * 8) > 0;
      for (const car of cars) {
        car.v += ((run ? 2.6 : 0) - car.v) * Math.min(1, dt * 2);
        if (rand() < dt * 0.6) car.turn = (rand() * 2 - 1) * 1.4;
        car.h += car.turn * dt * (car.v / 2.6);
        car.x += Math.sin(car.h) * car.v * dt;
        car.z += Math.cos(car.h) * car.v * dt;
        // Off the boards and off each other.
        if (Math.abs(car.x) > W - 1.2) {
          car.x = Math.sign(car.x) * (W - 1.2);
          car.h = -car.h;
        }
        if (Math.abs(car.z) > D - 1.2) {
          car.z = Math.sign(car.z) * (D - 1.2);
          car.h = Math.PI - car.h;
        }
      }
      for (let i = 0; i < cars.length; i++) {
        for (let j = 0; j < i; j++) {
          const a = cars[i];
          const b = cars[j];
          const dx = a.x - b.x;
          const dz = a.z - b.z;
          const d = Math.hypot(dx, dz);
          if (d < 2.1 && d > 1e-6) {
            const push = (2.1 - d) / 2;
            a.x += (dx / d) * push;
            a.z += (dz / d) * push;
            b.x -= (dx / d) * push;
            b.z -= (dz / d) * push;
            a.h = Math.atan2(dx, dz) + (rand() - 0.5);
            b.h = Math.atan2(-dx, -dz) + (rand() - 0.5);
          }
        }
      }
      for (const car of cars) P.set('bumper', car.i, _m.copy(base).multiply(_n.makeTranslation(car.x, 0.2, car.z)).multiply(_n.makeRotationY(car.h)));
    },
  };
}

// ---------------------------------------------------------------- roller coaster

interface TrackPt {
  p: THREE.Vector3;
  up: THREE.Vector3;
  /** Chain lift here. */
  lift: boolean;
  /** Brakes / station here. */
  brake: boolean;
}

/**
 * A looping coaster in a w × d rectangle: a racetrack plan with the station and the lift hill on one
 * straight, the first drop round a banked turn, a camelback and a vertical loop down the other straight,
 * and a banked turn back into the brakes.
 */
function coasterTrack(w: number, d: number, Hmax: number): TrackPt[] {
  const Z = d / 2 - 7;
  const Xs = w / 2 - 6 - Z;
  const pts: TrackPt[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  const push = (x: number, y: number, z: number, u = up, lift = false, brake = false) => pts.push({ p: new THREE.Vector3(x, y, z), up: u.clone().normalize(), lift, brake });
  const yStation = 1.6;
  const straight = 2 * Xs;
  // Straight A (z = -Z, going +x): station, then the lift hill.
  const sta = Math.min(18, straight * 0.3);
  for (let s = 0; s <= straight; s += 1) {
    const x = -Xs + s;
    let y = yStation;
    if (s > sta) y = yStation + Math.min(Hmax - yStation, (s - sta) * 0.85);
    push(x, y, -Z, up, s > sta, s <= sta);
  }
  const yTop = pts[pts.length - 1].p.y;
  // Turn 1 (round x = +Xs), dropping to 3 m, banked.
  const turn = (cx: number, a0: number, y0: number, y1: number, ease: (k: number) => number, dirSign: number) => {
    const n = Math.round(Math.PI * Z);
    for (let i = 1; i <= n; i++) {
      const k = i / n;
      const a = a0 + dirSign * Math.PI * k;
      const x = cx + Math.cos(a) * Z;
      const z = Math.sin(a) * Z;
      const y = y0 + (y1 - y0) * ease(k);
      const inward = new THREE.Vector3(-Math.cos(a), 0, -Math.sin(a));
      push(x, y, z, up.clone().addScaledVector(inward, 0.45 * Math.sin(Math.PI * k)));
    }
  };
  turn(Xs, -Math.PI / 2, yTop, 3, (k) => (k < 0.25 ? 0.15 * (k / 0.25) : 0.15 + 0.85 * Math.sin(((k - 0.25) / 0.75) * Math.PI * 0.5)), 1);
  // Straight B (z = +Z, going -x): camelback, then the loop.
  const camel = straight * 0.35;
  const loopAt = straight * 0.62;
  const R = 6.5;
  const shift = 3.2;
  let off = 0;
  for (let s = 1; s <= straight; s += 1) {
    const x = Xs - s;
    if (s < camel) {
      push(x, 3 + 9 * Math.sin((s / camel) * Math.PI), Z);
      continue;
    }
    if (s >= loopAt && off === 0) {
      // The loop: forward is -x, sideways drift of `shift` towards the inside (-z).
      const n = Math.round(Math.PI * 2 * R);
      for (let i = 0; i <= n; i++) {
        const th = (i / n) * Math.PI * 2;
        const cx = x;
        const zz = Z - shift * (th / (Math.PI * 2));
        const px = cx - R * Math.sin(th);
        const py = 3 + R - R * Math.cos(th);
        const u = new THREE.Vector3(px - cx, py - (3 + R), 0).multiplyScalar(-1 / R);
        push(px, py, zz, u);
      }
      off = shift;
      continue;
    }
    // After the loop, drift back to the line over the rest of the straight.
    const k = off ? Math.min(1, (s - loopAt) / Math.max(1, straight - loopAt)) : 0;
    push(x, 3, Z - off * (1 - k * k * (3 - 2 * k)));
  }
  // Turn 2 (round x = -Xs) back to station height, then the brakes.
  turn(-Xs, Math.PI / 2, 3, yStation, (k) => k * k * (3 - 2 * k), 1);
  // The last stretch (it ends where the station begins, closing the circuit) is the brake run.
  pts.pop();
  for (let i = pts.length - 14; i < pts.length; i++) pts[i].brake = true;
  return pts;
}

export function coaster(S: MeshBuilder, P: Parts, f: RideFrame, w: number, d: number, color: string, phase: number, rand: () => number): Ride {
  const F = new LocalFrame(S, f.x, f.y, f.z, f.yaw);
  const Hmax = Math.min(28, 14 + w * 0.12);
  const T = coasterTrack(w, d, Hmax);
  const n = T.length;
  // Arc length (closed).
  const cum = [0];
  for (let i = 1; i <= n; i++) cum.push(cum[i - 1] + T[i % n].p.distanceTo(T[i - 1].p));
  const L = cum[n];
  const rail = paint(color);
  const sup = col('#e9ecef');
  const side = new THREE.Vector3();
  const tan = new THREE.Vector3();
  const v3 = (v: THREE.Vector3): [number, number, number] => [v.x, v.y, v.z];
  for (let i = 0; i < n; i++) {
    const a = T[i];
    const b = T[(i + 1) % n];
    tan.subVectors(b.p, a.p).normalize();
    side.crossVectors(tan, a.up).normalize();
    const sideB = new THREE.Vector3().crossVectors(tan, b.up).normalize();
    for (const k of [-0.55, 0.55]) F.beam('solid', v3(a.p.clone().addScaledVector(side, k)), v3(b.p.clone().addScaledVector(sideB, k)), 0.16, rail);
    F.beam('solid', v3(a.p.clone().addScaledVector(a.up, -0.45)), v3(b.p.clone().addScaledVector(b.up, -0.45)), 0.32, rail);
    if (i % 2 === 0) F.beam('solid', v3(a.p.clone().addScaledVector(side, -0.6).addScaledVector(a.up, -0.08)), v3(a.p.clone().addScaledVector(side, 0.6).addScaledVector(a.up, -0.08)), 0.09, DARK);
    if (a.lift) F.beam('solid', v3(a.p.clone().addScaledVector(a.up, 0.02)), v3(b.p.clone().addScaledVector(b.up, 0.02)), 0.1, DARK);
    // Supports every few metres where the track runs upright.
    if (i % 5 === 0 && a.up.y > 0.6 && a.p.y > 1.2) {
      const bot = a.p.clone().addScaledVector(a.up, -0.6);
      F.beam('solid', [bot.x, 0, bot.z], v3(bot), 0.36, sup);
      if (a.p.y > 9) F.beam('solid', [bot.x - side.x * 2.4, 0, bot.z - side.z * 2.4], v3(bot), 0.2, sup);
      F.box('solid', bot.x - 0.5, -0.2, bot.z - 0.5, bot.x + 0.5, 0.2, bot.z + 0.5, col('#b8b2a6'));
    }
  }
  // Loop legs: two A-frames under the loop.
  const loopPts = T.filter((t) => t.up.y < 0.2);
  if (loopPts.length) {
    const top = loopPts.reduce((a, b) => (b.p.y > a.p.y ? b : a));
    for (const s of [-1, 1]) F.beam('solid', [top.p.x + s * 5, 0, top.p.z], [top.p.x, top.p.y - 0.6, top.p.z], 0.45, sup);
  }
  // Station: platform, canopy, queue rails.
  const st = T.filter((t) => t.brake && t.p.y < 2.5);
  if (st.length) {
    const xs = st.map((t) => t.p.x);
    const x0 = Math.min(...xs) - 1;
    const x1 = Math.max(...xs) + 1;
    const z = st[0].p.z;
    F.box('solid', x0, 0, z + 1.2, x1, 1.0, z + 4.2, col('#c9c2b4'));
    for (const x of [x0 + 0.3, (x0 + x1) / 2, x1 - 0.3]) for (const zz of [z - 1.6, z + 4.0]) F.beam('solid', [x, 0, zz], [x, 4.6, zz], 0.25, rail);
    F.box('solid', x0 - 0.4, 4.6, z - 2.0, x1 + 0.4, 5.0, z + 4.6, WHITE);
    F.box('solid', x0 - 0.5, 5.0, z - 2.1, x1 + 0.5, 5.25, z + 4.7, rail);
    for (let x = x0; x < x1; x += 1.5) F.box('lamp', x - 0.08, 4.4, z - 2.05, x + 0.08, 4.6, z - 1.95, BULBS[Math.round(x + 50) % BULBS.length]);
    for (let k = 0; k < 4; k++) F.beam('solid', [x0, 0.9, z + 5 + k * 1.2], [x1, 0.9, z + 5 + k * 1.2], 0.06, STEEL);
  }
  P.define('coasterCar', (L2, T2) => {
    T2.box('solid', -0.75, 0.0, -1.25, 0.75, 0.75, 1.25, WHITE);
    L2.box('solid', -0.8, -0.35, -1.2, 0.8, 0.0, 1.2, DARK);
    T2.box('solid', -0.7, 0.75, 1.0, 0.7, 1.05, 1.25, WHITE);
    for (const z of [-0.55, 0.5]) {
      rider(L2, -0.35, 0.3, z, Math.round(z * 10 + 7));
      rider(L2, 0.35, 0.3, z, Math.round(z * 10 + 11));
      L2.box('solid', -0.7, 0.95, z + 0.45, 0.7, 1.05, z + 0.55, GOLD);
    }
  });
  const CARS = 5;
  const cars = Array.from({ length: CARS }, (_, i) => P.add('coasterCar', ['#e8352c', '#f5c21b', '#2f7de1', '#2fbf4f', '#ff8a1f'][(i + Math.floor(rand() * 5)) % 5]));
  const base = frameMatrix(f);
  // Where things are along the track.
  let stationAt = 0;
  for (let i = 0; i < n; i++) if (T[i].brake && T[i].p.y < 2.5 && cum[i] < L * 0.3) stationAt = cum[i];
  const yTop = Math.max(...T.map((t) => t.p.y));
  const sample = (s: number, out: { p: THREE.Vector3; t: THREE.Vector3; u: THREE.Vector3 }) => {
    s = ((s % L) + L) % L;
    let lo = 0;
    let hi = n;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= s) lo = mid;
      else hi = mid;
    }
    const a = T[lo];
    const b = T[(lo + 1) % n];
    const k = (s - cum[lo]) / Math.max(1e-6, cum[lo + 1] - cum[lo]);
    out.p.lerpVectors(a.p, b.p, k);
    out.t.subVectors(b.p, a.p).normalize();
    out.u.lerpVectors(a.up, b.up, k).normalize();
    return lo;
  };
  const tmp = { p: new THREE.Vector3(), t: new THREE.Vector3(), u: new THREE.Vector3() };
  const basis = new THREE.Matrix4();
  const sx = new THREE.Vector3();
  let s = stationAt;
  let v = 0;
  let wait = 6 + phase * 6;
  let riding = false;
  return {
    kind: 'coaster',
    at: new THREE.Vector3(0, Hmax / 2, 0).applyMatrix4(base),
    update(_t, dt) {
      dt = Math.min(dt, 0.1);
      if (wait > 0) {
        wait -= dt;
        v = 0;
        if (wait <= 0) v = 2;
      } else {
        const i = sample(s, tmp);
        const lap = ((s % L) + L) % L;
        if (T[i].lift) {
          v = 3.6;
          riding = true;
        } else if (!riding) v = 2; // rolling out of the station to the chain
        else if (T[i].brake) {
          // Brakes, then a stop at the station.
          const toStation = (stationAt - lap + L) % L;
          v = Math.max(0.8, Math.min(v, Math.sqrt(2 * 1.6 * toStation) + 0.4));
          if (toStation < 0.3) {
            v = 0;
            wait = 9;
            riding = false;
          }
        } else v = Math.sqrt(Math.max(4, 3.6 * 3.6 + 2 * 9.81 * (yTop - tmp.p.y) * 0.9));
        s += v * dt;
      }
      for (let k = 0; k < CARS; k++) {
        sample(s - k * 2.7, tmp);
        sx.crossVectors(tmp.u, tmp.t).normalize();
        const uy = new THREE.Vector3().crossVectors(tmp.t, sx).normalize();
        basis.makeBasis(sx, uy, tmp.t).setPosition(tmp.p.x, tmp.p.y, tmp.p.z);
        P.set('coasterCar', cars[k], _m.copy(base).multiply(basis));
      }
    },
  };
}

