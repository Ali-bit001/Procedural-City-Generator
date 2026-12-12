/**
 * What the player's car drives on and bumps into: the triangles of the scene's own static meshes
 * (streets, pads, bridge, motorway, port, airport, buildings...), so what you see is what you hit.
 *
 * Each mesh is indexed (a grid of triangles) the first time the car comes near it, which keeps the cost
 * to a few small meshes at a time. Flat-ish triangles are ground, steep ones are walls. The terrain's
 * height comes straight from the map, and its forest trunks are small crosses of wall.
 */
import * as THREE from 'three';
import { heightAt, type TerrainMap } from '../terrain/generate';

const CELL = 6;
/** Triangles at least this flat (|normal.y|) are ground; the others are walls. */
const FLAT = 0.6;
/** Buckets that are never solid. */
const SOFT = new Set(['lamp', 'water']);

class TriIndex {
  /** 9 numbers per triangle, world space. */
  private tri: Float32Array;
  private flat: Uint8Array;
  private cell = CELL;
  private x0 = 0;
  private z0 = 0;
  private nx = 0;
  private nz = 0;
  private start = new Int32Array(1);
  private items = new Int32Array(0);
  private seen: Int32Array;
  private stamp = 0;

  /** `ceil`: leave out triangles wholly above this height (roofs and upper floors). */
  constructor(mesh: THREE.Mesh, ceil: ((x: number, z: number) => number) | null) {
    const g = mesh.geometry;
    const pos = g.getAttribute('position');
    const idx = g.index;
    const n = Math.floor((idx ? idx.count : pos.count) / 3);
    const tri = new Float32Array(n * 9);
    const flat = new Uint8Array(n);
    const e = mesh.matrixWorld.elements;
    let m = 0;
    let x0 = Infinity;
    let z0 = Infinity;
    let x1 = -Infinity;
    let z1 = -Infinity;
    for (let t = 0; t < n; t++) {
      const o = m * 9;
      for (let k = 0; k < 3; k++) {
        const i = idx ? idx.getX(t * 3 + k) : t * 3 + k;
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        tri[o + k * 3] = e[0] * x + e[4] * y + e[8] * z + e[12];
        tri[o + k * 3 + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
        tri[o + k * 3 + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
      }
      if (ceil && Math.min(tri[o + 1], tri[o + 4], tri[o + 7]) > ceil(tri[o], tri[o + 2])) continue;
      const ux = tri[o + 3] - tri[o];
      const uy = tri[o + 4] - tri[o + 1];
      const uz = tri[o + 5] - tri[o + 2];
      const vx = tri[o + 6] - tri[o];
      const vy = tri[o + 7] - tri[o + 1];
      const vz = tri[o + 8] - tri[o + 2];
      const ny = uz * vx - ux * vz;
      const l = Math.hypot(uy * vz - uz * vy, ny, ux * vy - uy * vx);
      if (l < 1e-7) continue;
      flat[m] = Math.abs(ny) / l >= FLAT ? 1 : 0;
      for (let k = 0; k < 9; k += 3) {
        x0 = Math.min(x0, tri[o + k]);
        x1 = Math.max(x1, tri[o + k]);
        z0 = Math.min(z0, tri[o + k + 2]);
        z1 = Math.max(z1, tri[o + k + 2]);
      }
      m++;
    }
    this.tri = tri.slice(0, m * 9);
    this.flat = flat.slice(0, m);
    this.seen = new Int32Array(m);
    if (!m) return;
    this.cell = Math.max(CELL, Math.max(x1 - x0, z1 - z0) / 400);
    this.x0 = x0;
    this.z0 = z0;
    this.nx = Math.floor((x1 - x0) / this.cell) + 1;
    this.nz = Math.floor((z1 - z0) / this.cell) + 1;
    // Count, then fill (one list, with where each cell's part starts).
    const count = new Int32Array(this.nx * this.nz + 1);
    const each = (t: number, fn: (c: number) => void) => {
      const o = t * 9;
      const T = this.tri;
      const a0 = Math.floor((Math.min(T[o], T[o + 3], T[o + 6]) - x0) / this.cell);
      const a1 = Math.floor((Math.max(T[o], T[o + 3], T[o + 6]) - x0) / this.cell);
      const b0 = Math.floor((Math.min(T[o + 2], T[o + 5], T[o + 8]) - z0) / this.cell);
      const b1 = Math.floor((Math.max(T[o + 2], T[o + 5], T[o + 8]) - z0) / this.cell);
      for (let b = b0; b <= b1; b++) for (let a = a0; a <= a1; a++) fn(b * this.nx + a);
    };
    for (let t = 0; t < m; t++) each(t, (c) => count[c + 1]++);
    for (let c = 1; c < count.length; c++) count[c] += count[c - 1];
    this.start = count;
    this.items = new Int32Array(count[count.length - 1]);
    const at = count.slice();
    for (let t = 0; t < m; t++) each(t, (c) => (this.items[at[c]++] = t));
  }

  /** Highest ground at (x, z) that is no higher than `limit` (-Infinity: none). */
  ground(x: number, z: number, limit: number): number {
    const a = Math.floor((x - this.x0) / this.cell);
    const b = Math.floor((z - this.z0) / this.cell);
    if (a < 0 || b < 0 || a >= this.nx || b >= this.nz) return -Infinity;
    const T = this.tri;
    const c = b * this.nx + a;
    let best = -Infinity;
    for (let k = this.start[c]; k < this.start[c + 1]; k++) {
      const t = this.items[k];
      if (!this.flat[t]) continue;
      const o = t * 9;
      const cx = T[o + 6];
      const cz = T[o + 8];
      const ax = T[o] - cx;
      const az = T[o + 2] - cz;
      const bx = T[o + 3] - cx;
      const bz = T[o + 5] - cz;
      const d = ax * bz - bx * az;
      const u = ((x - cx) * bz - bx * (z - cz)) / d;
      const v = (ax * (z - cz) - (x - cx) * az) / d;
      if (!(u >= -1e-4 && v >= -1e-4 && u + v <= 1.0001)) continue;
      const y = u * T[o + 1] + v * T[o + 4] + (1 - u - v) * T[o + 7];
      if (y <= limit && y > best) best = y;
    }
    return best;
  }

  /** Every steep triangle with a grid cell in the box (each once). */
  walls(x0: number, z0: number, x1: number, z1: number, fn: (T: Float32Array, o: number) => void): void {
    this.stamp++;
    const a0 = Math.max(0, Math.floor((x0 - this.x0) / this.cell));
    const a1 = Math.min(this.nx - 1, Math.floor((x1 - this.x0) / this.cell));
    const b0 = Math.max(0, Math.floor((z0 - this.z0) / this.cell));
    const b1 = Math.min(this.nz - 1, Math.floor((z1 - this.z0) / this.cell));
    for (let b = b0; b <= b1; b++) {
      for (let a = a0; a <= a1; a++) {
        const c = b * this.nx + a;
        for (let k = this.start[c]; k < this.start[c + 1]; k++) {
          const t = this.items[k];
          if (this.flat[t] || this.seen[t] === this.stamp) continue;
          this.seen[t] = this.stamp;
          fn(this.tri, t * 9);
        }
      }
    }
  }
}

export interface DriveWorldOptions {
  map: TerrainMap;
  /** Groups that don't change while driving. */
  fixed: THREE.Object3D[];
  /** The building groups standing near (x, z) right now (they come and go with the detail level). */
  buildings: (x: number, z: number, r: number) => THREE.Object3D[];
}

export class DriveWorld {
  private readonly map: TerrainMap;
  private readonly fixed: THREE.Mesh[] = [];
  private readonly buildings: DriveWorldOptions['buildings'];
  private index = new WeakMap<THREE.Mesh, TriIndex>();
  private active: TriIndex[] = [];
  /** Forest trees (offsets into map.trees) by 12 m cell. */
  private trunks = new Map<number, number[]>();
  private readonly sphere = new THREE.Sphere();

  constructor(o: DriveWorldOptions) {
    this.map = o.map;
    this.buildings = o.buildings;
    for (const g of o.fixed) this.collect(g, this.fixed);
    const T = o.map.trees;
    for (let q = 0; q < T.length; q += 5) {
      const key = this.trunkKey(Math.floor(T[q] / 12), Math.floor(T[q + 2] / 12));
      const l = this.trunks.get(key);
      if (l) l.push(q);
      else this.trunks.set(key, [q]);
    }
  }

  private trunkKey(cx: number, cz: number): number {
    return cx * 100003 + cz;
  }

  private collect(g: THREE.Object3D, out: THREE.Mesh[]): void {
    g.traverse((m) => {
      // ('far': the distant stand-in for something that's there in full as well.)
      if (!(m instanceof THREE.Mesh) || m instanceof THREE.InstancedMesh || SOFT.has(m.name) || m.parent?.name === 'far') return;
      m.updateWorldMatrix(true, false);
      out.push(m);
    });
  }

  /** Make ready the meshes within `r` of (x, z): call as the car moves on. */
  focus(x: number, z: number, r = 30): void {
    const near: TriIndex[] = [];
    const visit = (m: THREE.Mesh, ceil: ((x: number, z: number) => number) | null) => {
      if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere();
      const s = this.sphere.copy(m.geometry.boundingSphere!).applyMatrix4(m.matrixWorld);
      if (Math.hypot(s.center.x - x, s.center.z - z) > s.radius + r) return;
      let ix = this.index.get(m);
      if (!ix) this.index.set(m, (ix = new TriIndex(m, ceil)));
      near.push(ix);
    };
    for (const m of this.fixed) visit(m, null);
    const list: THREE.Mesh[] = [];
    for (const g of this.buildings(x, z, r)) this.collect(g, list);
    const ceil = (a: number, b: number) => heightAt(this.map, a, b) + 8;
    for (const m of list) visit(m, ceil);
    this.active = near;
  }

  /** The ground under (x, z) for something at height up to `limit`: the highest surface not above it. */
  ground(x: number, z: number, limit: number): { y: number; paved: boolean } {
    let y = -Infinity;
    for (const ix of this.active) y = Math.max(y, ix.ground(x, z, limit));
    const t = heightAt(this.map, x, z);
    return t > y ? { y: t, paved: y > t - 0.5 } : { y, paved: true };
  }

  /**
   * Walls between heights lo and hi around (x, z), each as its plan-view segment. Triangles are clipped
   * to the height band first, so only the part at the car's own height counts.
   */
  walls(x: number, z: number, r: number, lo: number, hi: number, fn: (ax: number, az: number, bx: number, bz: number) => void): void {
    for (const ix of this.active) {
      ix.walls(x - r, z - r, x + r, z + r, (T, o) => {
        if (clip(T, o, lo, hi)) fn(SEG[0], SEG[1], SEG[2], SEG[3]);
      });
    }
    const T = this.map.trees;
    for (let a = Math.floor((x - r) / 12); a <= Math.floor((x + r) / 12); a++) {
      for (let b = Math.floor((z - r) / 12); b <= Math.floor((z + r) / 12); b++) {
        for (const q of this.trunks.get(this.trunkKey(a, b)) ?? []) {
          if (T[q + 1] > hi || T[q + 1] + 2 < lo) continue;
          const w = 0.22 * T[q + 3];
          fn(T[q] - w, T[q + 2], T[q] + w, T[q + 2]);
          fn(T[q], T[q + 2] - w, T[q], T[q + 2] + w);
        }
      }
    }
  }

  /** How far along a -> b the view is clear of big walls (1: all the way). Posts, rails and leaves don't count. */
  clear(a: THREE.Vector3, b: THREE.Vector3): number {
    let best = 1;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    for (const ix of this.active) {
      ix.walls(Math.min(a.x, b.x), Math.min(a.z, b.z), Math.max(a.x, b.x), Math.max(a.z, b.z), (T, o) => {
        const tall = Math.max(T[o + 1], T[o + 4], T[o + 7]) - Math.min(T[o + 1], T[o + 4], T[o + 7]);
        const e1x = T[o + 3] - T[o];
        const e1y = T[o + 4] - T[o + 1];
        const e1z = T[o + 5] - T[o + 2];
        const e2x = T[o + 6] - T[o];
        const e2y = T[o + 7] - T[o + 1];
        const e2z = T[o + 8] - T[o + 2];
        if (tall < 1.5 || Math.max(Math.hypot(e1x, e1z), Math.hypot(e2x, e2z)) < 1.5) return;
        // Ray against triangle (Möller-Trumbore).
        const px = dy * e2z - dz * e2y;
        const py = dz * e2x - dx * e2z;
        const pz = dx * e2y - dy * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-9) return;
        const sx = a.x - T[o];
        const sy = a.y - T[o + 1];
        const sz = a.z - T[o + 2];
        const u = (sx * px + sy * py + sz * pz) / det;
        if (u < 0 || u > 1) return;
        const qx = sy * e1z - sz * e1y;
        const qy = sz * e1x - sx * e1z;
        const qz = sx * e1y - sy * e1x;
        const v = (dx * qx + dy * qy + dz * qz) / det;
        if (v < 0 || u + v > 1) return;
        const t = (e2x * qx + e2y * qy + e2z * qz) / det;
        if (t > 0.02 && t < best) best = t;
      });
    }
    return best;
  }
}

// Scratch polygons (a triangle cut by two planes has at most 5 corners).
const P = new Float64Array(3 * 8);
const Q = new Float64Array(3 * 8);
/** The last clipped triangle's plan segment: ax, az, bx, bz. */
const SEG = new Float64Array(4);

/** Cut a triangle to the band between two heights and leave its longest extent in plan in SEG (false: none of it is there). */
function clip(T: Float32Array, o: number, lo: number, hi: number): boolean {
  if (Math.max(T[o + 1], T[o + 4], T[o + 7]) < lo || Math.min(T[o + 1], T[o + 4], T[o + 7]) > hi) return false;
  for (let k = 0; k < 9; k++) P[k] = T[o + k];
  const n = cutAt(Q, P, cutAt(P, Q, 3, lo, 1), hi, -1);
  if (n < 2) return false;
  let best = -1;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const d = (P[i * 3] - P[j * 3]) ** 2 + (P[i * 3 + 2] - P[j * 3 + 2]) ** 2;
      if (d <= best) continue;
      best = d;
      SEG[0] = P[i * 3];
      SEG[1] = P[i * 3 + 2];
      SEG[2] = P[j * 3];
      SEG[3] = P[j * 3 + 2];
    }
  }
  return true;
}

/** Keep the part of a polygon with sign * y >= sign * h; returns its corner count. */
function cutAt(src: Float64Array, dst: Float64Array, n: number, h: number, sign: number): number {
  let m = 0;
  for (let i = 0; i < n; i++) {
    const a = i * 3;
    const b = ((i + 1) % n) * 3;
    const da = (src[a + 1] - h) * sign;
    const db = (src[b + 1] - h) * sign;
    if (da >= 0) {
      for (let k = 0; k < 3; k++) dst[m * 3 + k] = src[a + k];
      m++;
    }
    if (da >= 0 !== db >= 0) {
      const f = da / (da - db);
      for (let k = 0; k < 3; k++) dst[m * 3 + k] = src[a + k] + (src[b + k] - src[a + k]) * f;
      m++;
    }
  }
  return m;
}
