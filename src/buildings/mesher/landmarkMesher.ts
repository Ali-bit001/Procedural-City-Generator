/**
 * The city's big monuments, each one prop:
 *   obsTower    - observation / TV tower: tapering concrete shaft on a round visitor hall, a glazed pod
 *                 (saucer, n = 0, or sphere on three legs, n = 1), a sky deck and a banded antenna mast.
 *                 p.h = top of the shaft, p.w = shaft radius at the foot, p.d = mast height.
 *   triumphArch - a triumphal gate: two piers, one round arch through local z, attic, a bronze figure.
 *                 p.w = half width, p.h = height to the attic top, p.d = depth.
 *   minarTower  - a monument tower: a terraced star plinth, a flared fluted foot, a tapering fluted shaft
 *                 with galleries and a small domed kiosk on top. p.h = height, p.w = shaft radius.
 *   portico     - a temple front against a wall: steps, a row of columns, entablature and pediment.
 *                 p.w = width, p.d = depth (out to -z), p.h = column height, p.n = columns.
 * Each has a far version (fewer segments, no small trim) used by the distant levels of detail.
 * Local frame as every prop: origin on the ground, -z is the front.
 */
import * as THREE from 'three';
import { LocalFrame, SHAPES, col } from './MeshBuilder';
import { lathe } from './sacredMesher';
import { STYLE_ID } from '../../render/windowMaterial';
import type { Prop, PropKind } from '../spec';

export const LANDMARK_PROPS: ReadonlySet<PropKind> = new Set<PropKind>(['obsTower', 'triumphArch', 'minarTower', 'portico']);

const WHITE = col('#f2f0ea');
const RED_LIGHT = col('#ff2a1a');
const WARM_LIGHT = col('#ffd9a0');
const BRONZE = col('#8a6a3a');
const GOLD = col('#d4a93a');

/** A ring of glazed floors (curtain-wall quads, lit at night) on a polygon of radius r. */
function glassRing(L: LocalFrame, r: number, y0: number, floors: number, fh: number, segs: number, c: THREE.Color, seed: number, style: number = STYLE_ID.curtain): void {
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    const am = (a0 + a1) / 2;
    const w = 2 * r * Math.sin(Math.PI / segs);
    for (let f = 0; f < floors; f++) {
      const ya = y0 + f * fh;
      const yb = ya + fh;
      const litSeed = 1 + (((i * 0.37 + f * 0.61 + seed) % 1) * 0.98);
      L.winQuad('window', [[Math.cos(a1) * r, ya, Math.sin(a1) * r], [Math.cos(a0) * r, ya, Math.sin(a0) * r], [Math.cos(a0) * r, yb, Math.sin(a0) * r], [Math.cos(a1) * r, yb, Math.sin(a1) * r]], c, w, fh, style, litSeed, [Math.cos(am), 0, Math.sin(am)]);
    }
  }
}

/** Small lamps round a circle (deck edges, galleries): they sparkle at night. */
function lampRing(L: LocalFrame, r: number, y: number, n: number, c: THREE.Color, s = 0.18): void {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    L.box('lamp', x - s, y, z - s, x + s, y + s * 1.6, z + s, c);
  }
}

function obsTower(L: LocalFrame, p: Prop, far: boolean): void {
  const h = p.h ?? 180;
  const w = p.w ?? 6;
  const ant = p.d ?? 55;
  const sphere = (p.n ?? 0) === 1;
  const concrete = col(p.color);
  const accent = col(p.color2 ?? '#c0392b');
  const segs = far ? 8 : 16;
  const glass = col('#5f7f99');

  // Visitor hall round the foot: a low drum with a glazed ground floor.
  const hallR = w * 3.2;
  lathe(L, [[hallR, 0], [hallR, 6], [hallR * 0.94, 6.6], [0, 6.6]], segs, col('#d6d1c6'));
  if (!far) glassRing(L, hallR + 0.05, 0.4, 1, 4.6, segs, glass, 0.3, STYLE_ID.shop);

  // The shaft (on three legs for the sphere design).
  let shaftFoot = 6.6;
  if (sphere) {
    const legTop = h * 0.3;
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2 + Math.PI / 6;
      L.beam('solid', [Math.cos(a) * hallR * 1.2, 0, Math.sin(a) * hallR * 1.2], [Math.cos(a) * w * 0.7, legTop, Math.sin(a) * w * 0.7], w * 0.8, concrete);
    }
    shaftFoot = legTop - 4;
  }
  const r0 = sphere ? w * 0.7 : w;
  lathe(L, [[r0, shaftFoot], [r0 * 0.82, shaftFoot + (h - shaftFoot) * 0.45], [w * 0.62, h * 0.8], [w * 0.55, h]], far ? 8 : 12, concrete);

  // The pod.
  const yp = h * (sphere ? 0.74 : 0.78);
  if (sphere) {
    const R = w * 2.7;
    const yc = yp + R * 0.3;
    const cap = (from: number, to: number, n: number): [number, number][] => {
      const out: [number, number][] = [];
      for (let i = 0; i <= n; i++) {
        const t = from + ((to - from) * i) / n;
        out.push([Math.cos(t) * R, yc + Math.sin(t) * R]);
      }
      return out;
    };
    const band = Math.asin(0.31);
    lathe(L, [[0, yc - R], ...cap(-Math.PI / 2, -band, far ? 3 : 6).slice(1)], segs, accent);
    glassRing(L, Math.cos(band) * R, yc - 0.31 * R, 3, (0.62 * R) / 3, segs, glass, 0.7);
    lathe(L, [...cap(band, Math.PI / 2, far ? 3 : 6).slice(0, -1), [0, yc + R]], segs, accent);
    if (!far) lampRing(L, Math.cos(band) * R + 0.3, yc + 0.31 * R, 32, WARM_LIGHT);
  } else {
    const R = w * 2.5;
    lathe(L, [[w * 0.58, yp - 12], [w * 1.9, yp - 3.5], [R + 0.4, yp - 0.4], [R + 0.4, yp]], segs, concrete);
    glassRing(L, R, yp, 2, 4.5, segs, glass, 0.2);
    lathe(L, [[R + 0.6, yp + 9], [R * 0.78, yp + 11.5], [w * 0.6, yp + 12.5]], segs, accent);
    // Open-air deck rim between the two glazed floors.
    lathe(L, [[R, yp + 4.4], [R + 1.4, yp + 4.4], [R + 1.4, yp + 4.65], [R, yp + 4.65]], segs, WHITE);
    if (!far) {
      lampRing(L, R + 1.3, yp + 4.65, 40, WARM_LIGHT, 0.14);
      lampRing(L, R + 0.6, yp + 9, 32, WARM_LIGHT);
    }
    // A small sky deck higher up.
    const ys = h * 0.9;
    const rs = w * 1.25;
    lathe(L, [[w * 0.56, ys - 3], [rs, ys]], segs, concrete);
    glassRing(L, rs, ys, 1, 4, far ? 8 : 12, glass, 0.55);
    lathe(L, [[rs + 0.3, ys + 4], [w * 0.55, ys + 5]], segs, accent);
  }

  // Mast: red and white bands, tapering, with aviation lights.
  lathe(L, [[w * 0.55, h], [w * 0.36, h + 3], [0, h + 3]], far ? 8 : 12, concrete);
  const bands = far ? 3 : 6;
  for (let k = 0; k < bands; k++) {
    const y0 = h + 3 + (ant * k) / bands;
    const y1 = h + 3 + (ant * (k + 1)) / bands;
    const ra = w * (0.3 - (0.22 * k) / bands);
    const rb = w * (0.3 - (0.22 * (k + 1)) / bands);
    L.shape('solid', far ? SHAPES.cylLow : SHAPES.cyl, 0, (y0 + y1) / 2, 0, (ra + rb) / 2, y1 - y0, (ra + rb) / 2, k % 2 ? WHITE : accent);
  }
  L.box('lamp', -0.4, h + 3 + ant, -0.4, 0.4, h + 3.8 + ant, 0.4, RED_LIGHT);
  if (!far) for (const f of [0.35, 0.7]) lampRing(L, w * (0.3 - 0.22 * f) + 0.2, h + 3 + ant * f, 4, RED_LIGHT, 0.25);
}

function triumphArch(L: LocalFrame, p: Prop, far: boolean): void {
  const W = p.w ?? 20;
  const H = p.h ?? 40;
  const D = (p.d ?? 12) / 2;
  const stone = col(p.color);
  const trim = stone.clone().multiplyScalar(0.86);
  const deep = stone.clone().multiplyScalar(0.72);
  const a = W * 0.42;
  const ys = H * 0.42;
  const yA = H * 0.76;
  const N = far ? 8 : 16;
  // Piers.
  L.box('solid', -W, 0, -D, -a, yA, D, stone);
  L.box('solid', a, 0, -D, W, yA, D, stone);
  // The wall over the arch, front and back, and the arch's underside.
  const P = (t: number): [number, number] => [Math.cos(t) * a, ys + Math.sin(t) * a];
  for (let i = 0; i < N; i++) {
    const [x0, y0] = P((i / N) * Math.PI);
    const [x1, y1] = P(((i + 1) / N) * Math.PI);
    for (const s of [-1, 1]) L.poly('solid', [[x0, y0, s * D], [x1, y1, s * D], [x1, yA, s * D], [x0, yA, s * D]], stone, [0, 0, s]);
    const tm = ((i + 0.5) / N) * Math.PI;
    L.poly('solid', [[x0, y0, -D], [x1, y1, -D], [x1, y1, D], [x0, y0, D]], deep, [-Math.cos(tm), -Math.sin(tm), 0]);
  }
  // Inner faces of the piers under the arch.
  for (const s of [-1, 1]) L.poly('solid', [[s * a, 0, -D], [s * a, ys, -D], [s * a, ys, D], [s * a, 0, D]], deep, [-s, 0, 0]);
  // Plinths, impost band, cornices, attic.
  for (const s of [-1, 1]) {
    L.box('solid', s * (a - 0.2), 0, -D - 0.8, s * (W + 0.8), 1.6, D + 0.8, trim);
    L.box('solid', s * a, ys - 1, -D - 0.35, s * (W + 0.35), ys, D + 0.35, trim);
  }
  L.box('solid', -W - 0.6, yA, -D - 0.6, W + 0.6, yA + 1.4, D + 0.6, trim);
  L.box('solid', -W + 0.4, yA + 1.4, -D + 0.3, W - 0.4, H, D - 0.3, stone);
  L.box('solid', -W - 0.3, H, -D - 0.3, W + 0.3, H + 0.9, D + 0.3, trim);
  if (!far) {
    // Inscription panel on the attic, keystone, relief panels and engaged columns on the piers.
    for (const s of [-1, 1]) L.box('solid', -W * 0.6, yA + 2.6, s * (D - 0.15), W * 0.6, H - 1.6, s * (D - 0.45), deep);
    L.box('solid', -1.2, ys + a - 1.2, -D - 0.25, 1.2, ys + a + 2.2, D + 0.25, trim);
    for (const s of [-1, 1]) {
      for (const zs of [-1, 1]) {
        L.box('solid', s * (a + 1.6), ys + 2, zs * (D + 0.12), s * (W - 1.6), yA - 2, zs * (D - 0.2), trim);
        for (const f of [0.18, 0.82]) {
          const x = s * (a + (W - a) * f);
          L.shape('solid', SHAPES.cyl, x, (1.6 + yA) / 2, zs * (D + 0.55), 0.85, yA - 1.6, 0.85, stone);
        }
      }
      // A small side passage through each pier.
      L.box('solid', s * (a + (W - a) * 0.3), 1.6, -D - 0.05, s * (a + (W - a) * 0.7), ys * 0.62, D + 0.05, deep);
    }
    // Lamps along the arch edge, front and back.
    for (let i = 1; i < N; i++) {
      const [x, y] = P((i / N) * Math.PI);
      for (const s of [-1, 1]) L.box('lamp', x - 0.18, y - 0.18, s * D - 0.1, x + 0.18, y + 0.18, s * D + 0.1, WARM_LIGHT);
    }
  }
  // Bronze figure on top: a pedestal, a robed figure with raised wings, a gilded wreath.
  L.box('solid', -W * 0.22, H + 0.9, -D * 0.5, W * 0.22, H + 3.4, D * 0.5, trim);
  const y0 = H + 3.4;
  L.shape('solid', SHAPES.cone, 0, y0 + 3.2, 0, 1.6, 6.4, 1.6, BRONZE);
  L.shape('solid', SHAPES.sphere, 0, y0 + 6.9, 0, 0.75, 0.85, 0.75, BRONZE);
  for (const s of [-1, 1]) L.poly('solid', [[s * 0.6, y0 + 4.5, 0.4], [s * 4.2, y0 + 9.5, 1.2], [s * 2.8, y0 + 4.2, 0.9]], BRONZE, [0, 0, -1]);
  L.beam('solid', [0.9, y0 + 5.6, -0.3], [1.4, y0 + 9.4, -0.6], 0.25, BRONZE);
  L.shape('solid', SHAPES.tube, 1.45, y0 + 9.6, -0.6, 0.6, 0.18, 0.6, GOLD);
}

function minarTower(L: LocalFrame, p: Prop, far: boolean): void {
  const h = p.h ?? 70;
  const w = p.w ?? 4.5;
  const stone = col(p.color);
  const accent = col(p.color2 ?? '#2f7a4a');
  const trim = stone.clone().multiplyScalar(0.88);
  const segs = far ? 8 : 16;
  // Terraced plinth: three octagons, each turned against the last, so the outline reads as a star.
  let y = 0;
  [[4.6, 1.4, 0], [3.7, 1.4, Math.PI / 8], [2.9, 1.6, 0]].forEach(([r, th, rot]) => {
    lathe(L, [[w * r, y], [w * r, y + th], [0, y + th]], 8, trim, [0, 0, 0], rot + Math.PI / 8);
    y += th;
  });
  const yb = y;
  // Flared, fluted foot (the "petals"), then the tapering shaft.
  const f0 = yb + h * 0.2;
  lathe(L, [[w * 2.5, yb], [w * 1.7, yb + h * 0.05], [w * 1.25, yb + h * 0.12], [w, f0]], far ? 8 : 16, stone, [0, 0, 0], 0, far ? 0 : 0.16);
  const top = yb + h * 0.86;
  lathe(L, [[w, f0], [w * 0.66, top]], far ? 8 : 16, stone, [0, 0, 0], 0, far ? 0 : 0.05);
  // Galleries.
  for (const t of [0.45, 0.68]) {
    const gy = yb + h * t;
    const r = w * (1 - 0.34 * ((gy - f0) / (top - f0)));
    lathe(L, [[r, gy - 1.4], [r * 1.55, gy - 0.1], [r * 1.55, gy + 0.15], [r, gy + 0.15]], segs, trim);
    if (!far) {
      L.shape('solid', SHAPES.tube, 0, gy + 0.75, 0, r * 1.5, 1.2, r * 1.5, trim);
      lampRing(L, r * 1.5, gy + 1.35, 16, WARM_LIGHT, 0.14);
    }
  }
  // Kiosk on top: a platform, posts, a small dome and a spike.
  const rt = w * 0.66;
  lathe(L, [[rt, top], [rt * 1.4, top + 0.8], [rt * 1.4, top + 1.1], [0, top + 1.1]], segs, trim);
  if (!far) for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    L.beam('solid', [Math.cos(a) * rt * 1.15, top + 1.1, Math.sin(a) * rt * 1.15], [Math.cos(a) * rt * 1.15, top + 5, Math.sin(a) * rt * 1.15], 0.35, stone);
  }
  else lathe(L, [[rt * 1.1, top + 1.1], [rt * 1.1, top + 5]], 8, stone);
  const dome: [number, number][] = [[rt * 1.3, top + 5], [rt * 1.25, top + 5.9], [rt * 1.05, top + 7.2], [rt * 0.65, top + 8.3], [0, top + 8.8]];
  lathe(L, dome, segs, accent);
  L.beam('solid', [0, top + 8.6, 0], [0, top + 12, 0], 0.22, GOLD);
  if (!far) lampRing(L, rt * 1.35, top + 1.1, 12, WARM_LIGHT, 0.14);
}

function portico(L: LocalFrame, p: Prop, far: boolean): void {
  const w = p.w ?? 24;
  const d = p.d ?? 7;
  const h = p.h ?? 11;
  const n = Math.max(2, p.n ?? 6);
  const stone = col(p.color);
  const trim = stone.clone().multiplyScalar(0.9);
  const roof = col(p.color2 ?? '#7d8a8f');
  // Steps up to the stylobate.
  for (let k = 0; k < 3; k++) L.box('solid', -w / 2 - 0.9 + k * 0.3, 0, -d - 2.4 + k * 0.8, w / 2 + 0.9 - k * 0.3, 0.45 * (k + 1), 0.1, trim);
  const yb = 1.35;
  // Columns.
  const step = (w - 2) / (n - 1);
  for (let i = 0; i < n; i++) {
    const x = -w / 2 + 1 + i * step;
    L.shape('solid', far ? SHAPES.cylLow : SHAPES.cyl, x, yb + h / 2, -d + 1, 0.7, h, 0.7, stone);
    if (!far) {
      L.box('solid', x - 0.85, yb, -d + 0.15, x + 0.85, yb + 0.35, -d + 1.85, trim);
      L.box('solid', x - 0.9, yb + h - 0.4, -d + 0.1, x + 0.9, yb + h, -d + 1.9, trim);
    }
  }
  // Entablature and pediment.
  const ye = yb + h;
  L.box('solid', -w / 2, ye, -d, w / 2, ye + 1.8, 0.1, trim);
  const ya = ye + 1.8;
  const apex = ya + w * 0.17;
  L.poly('solid', [[-w / 2, ya, -d], [w / 2, ya, -d], [0, apex, -d]], stone, [0, 0, -1]);
  if (!far) L.poly('solid', [[-w / 2 + 1.2, ya + 0.3, -d - 0.05], [w / 2 - 1.2, ya + 0.3, -d - 0.05], [0, apex - 0.9, -d - 0.05]], trim, [0, 0, -1]);
  for (const s of [-1, 1]) L.poly('solid', [[s * (w / 2 + 0.4), ya - 0.1, -d - 0.4], [0, apex + 0.3, -d - 0.4], [0, apex + 0.3, 0.1], [s * (w / 2 + 0.4), ya - 0.1, 0.1]], roof, [s * 0.6, 1, 0]);
  // Lamps between the columns.
  if (!far) for (let i = 0; i < n - 1; i++) {
    const x = -w / 2 + 1 + (i + 0.5) * step;
    L.box('lamp', x - 0.25, ye - 1.2, -d + 0.8, x + 0.25, ye - 0.7, -d + 1.2, WARM_LIGHT);
  }
}

/** Draws a landmark prop; false if `p` isn't one. */
export function drawLandmark(L: LocalFrame, p: Prop, far = false): boolean {
  switch (p.kind) {
    case 'obsTower':
      obsTower(L, p, far);
      return true;
    case 'triumphArch':
      triumphArch(L, p, far);
      return true;
    case 'minarTower':
      minarTower(L, p, far);
      return true;
    case 'portico':
      portico(L, p, far);
      return true;
  }
  return false;
}
