/**
 * Streets and block pads as merged meshes, split into square chunks (for frustum culling):
 *   - roads: sloped asphalt with skirts, lane markings (double yellow + dashed lanes on arterials,
 *     dashed centre line on streets) and zebra crossings near the junctions
 *   - junctions: asphalt discs
 *   - blocks (any shape): curb, grass verge and sidewalk bands following the outline, district-coloured
 *     ground inside, curb faces down to the street, street lamps every ~30 m facing the road
 */
import * as THREE from 'three';
import { MeshBuilder, col } from '../buildings/mesher/MeshBuilder';
import { drawLight } from '../buildings/mesher/propMesher';
import { rotFromNormal } from '../buildings/spec';
import type { CityMaterials } from '../render/materials';
import { centroid, inset, type P2 } from './graph';
import { STYLE_ID } from '../render/windowMaterial';
import type { CityLayout, Pad, Road, RoadNode } from './layout';
import { incidence, junctionSignals, nodeKey, padFurniture } from './furniture';
import { crossingGear, trackMesh, type TrackPt } from './railMesh';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);
const ASPHALT = col('#4a4d52');
const ASPHALT_JN = col('#484b50');
const SKIRT = col('#3c3e42');
const YELLOW = col('#e2c048');
const WHITE = col('#e9e6dc');
const CURB = col('#b9b6ae');
const VERGE = col('#78a54f');
const WALK = col('#cfcac0');
const WALL = col('#a39d90');

export interface StreetScene {
  root: THREE.Group;
  /** Street furniture per chunk (hide beyond a few hundred metres). */
  furniture: { group: THREE.Group; centre: THREE.Vector3 }[];
}

export function buildStreets(layout: CityLayout, mats: CityMaterials, chunkSize = 220): StreetScene {
  const root = new THREE.Group();
  const builders = new Map<string, MeshBuilder>();
  const furnB = new Map<string, MeshBuilder>();
  const keyOf = (x: number, z: number) => `${Math.floor(x / chunkSize)},${Math.floor(z / chunkSize)}`;
  const at = (x: number, z: number) => {
    const key = keyOf(x, z);
    let b = builders.get(key);
    if (!b) builders.set(key, (b = new MeshBuilder()));
    return b;
  };
  const furn = (x: number, z: number) => {
    const key = keyOf(x, z);
    let b = furnB.get(key);
    if (!b) furnB.set(key, (b = new MeshBuilder()));
    return b;
  };
  const inc = incidence(layout.roads.filter((r) => !r.rail));
  // Track direction at each rail node (for the crossing gear).
  const railDir = new Map<string, P2>();
  for (const r of layout.roads) {
    if (!r.rail) continue;
    const L = Math.hypot(r.bx - r.ax, r.bz - r.az) || 1;
    const d: P2 = [(r.bx - r.ax) / L, (r.bz - r.az) / L];
    railDir.set(nodeKey(r.ax, r.az), d);
    railDir.set(nodeKey(r.bx, r.bz), d);
  }
  for (const n of layout.nodes) {
    if (n.rail === 'crossing') {
      const d = railDir.get(nodeKey(n.x, n.z));
      if (d) crossingGear(furn(n.x, n.z), n.x, n.y + 0.15, n.z, d, n.r - 0.6);
    } else junctionSignals(furn(n.x, n.z), n, inc.get(nodeKey(n.x, n.z)) ?? []);
  }
  for (const r of layout.roads) roadMesh(at((r.ax + r.bx) / 2, (r.az + r.bz) / 2), r);
  for (const n of layout.nodes) nodeMesh(at(n.x, n.z), n);
  for (const p of layout.pads) {
    const c = centroid(p.pts);
    padMesh(at(c[0], c[1]), p);
    padFurniture(furn(c[0], c[1]), p);
  }
  for (const b of builders.values()) {
    const g = b.build(mats.materials, mats.depthMaterials);
    g.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.castShadow = false;
        o.receiveShadow = true;
      }
    });
    root.add(g);
  }
  const furniture: StreetScene['furniture'] = [];
  for (const [key, b] of furnB) {
    const g = b.build(mats.materials, mats.depthMaterials);
    g.traverse((o) => {
      if (o instanceof THREE.Mesh) o.castShadow = false;
    });
    const [cx, cz] = key.split(',').map(Number);
    furniture.push({ group: g, centre: new THREE.Vector3((cx + 0.5) * chunkSize, 0, (cz + 0.5) * chunkSize) });
    root.add(g);
  }
  return { root, furniture };
}

/** Point on a road at distance s from a, lateral offset `off` (+ = right of a->b), lifted by `lift`. */
function roadPt(r: Road, s: number, off: number, lift: number): THREE.Vector3 {
  const L = Math.hypot(r.bx - r.ax, r.bz - r.az) || 1;
  const dx = (r.bx - r.ax) / L;
  const dz = (r.bz - r.az) / L;
  const t = s / L;
  return V(r.ax + dx * s - dz * off, r.ay + (r.by - r.ay) * t + lift, r.az + dz * s + dx * off);
}

function stripe(b: MeshBuilder, r: Road, s0: number, s1: number, o0: number, o1: number, c: THREE.Color, lift = 0.02): void {
  b.quad('solid', roadPt(r, s0, o0, lift), roadPt(r, s1, o0, lift), roadPt(r, s1, o1, lift), roadPt(r, s0, o1, lift), c, UP);
}

/** A railway segment in the city: track, flush (crossing panel) for the first / last few metres at level crossings. */
function railRoadMesh(b: MeshBuilder, r: Road): void {
  const L = Math.hypot(r.bx - r.ax, r.bz - r.az);
  if (L < 0.5) return;
  const at = (s: number, flush: boolean): TrackPt => {
    const t = Math.max(0, Math.min(1, s / L));
    return { x: r.ax + (r.bx - r.ax) * t, y: r.ay + (r.by - r.ay) * t, z: r.az + (r.bz - r.az) * t, flush };
  };
  const fa = r.crossA ? Math.min(L / 2, r.crossA + 1.5) : 0;
  const fb = r.crossB ? Math.min(L / 2, r.crossB + 1.5) : 0;
  const pts: TrackPt[] = [];
  if (fa) pts.push(at(0, true), at(fa, true));
  pts.push(at(fa, false), at(L - fb, false));
  if (fb) pts.push(at(L - fb, true), at(L, true));
  trackMesh(b, pts, (Math.abs(r.ax * 7.3 + r.az * 3.1) % 60));
}

function roadMesh(b: MeshBuilder, r: Road): void {
  if (r.rail) {
    railRoadMesh(b, r);
    return;
  }
  const L = Math.hypot(r.bx - r.ax, r.bz - r.az);
  if (L < 1) return;
  const hw = r.hw;
  stripe(b, r, 0, L, -hw, hw, ASPHALT, 0);
  for (const side of [-1, 1]) {
    const a = roadPt(r, 0, side * hw, 0);
    const c = roadPt(r, L, side * hw, 0);
    b.quad('solid', a, c, c.clone().setY(c.y - 1.5), a.clone().setY(a.y - 1.5), SKIRT, roadPt(r, L / 2, side * (hw + 1), 0).sub(roadPt(r, L / 2, 0, 0)));
  }
  // Markings stay clear of the junction discs at both ends.
  const trim = hw + 7;
  if (L < trim * 2 + 4) return;
  if (r.arterial) {
    stripe(b, r, trim, L - trim, -0.28, -0.13, YELLOW);
    stripe(b, r, trim, L - trim, 0.13, 0.28, YELLOW);
    for (const lane of [-hw / 2, hw / 2]) for (let s = trim; s < L - trim - 3; s += 9) stripe(b, r, s, s + 3, lane - 0.07, lane + 0.07, WHITE);
  } else if (hw >= 3.5) {
    for (let s = trim; s < L - trim - 3; s += 9) stripe(b, r, s, s + 3, -0.08, 0.08, YELLOW);
  }
  if (L > 45) {
    for (const s0 of [trim - 4.5, L - trim + 1.5]) {
      for (let o = -hw + 0.6; o < hw - 0.6; o += 1.1) stripe(b, r, s0, s0 + 3, o, o + 0.55, WHITE);
    }
  }
}

function nodeMesh(b: MeshBuilder, n: RoadNode): void {
  if (n.rail === 'only') return;
  const seg = 14;
  const y = n.y + 0.004;
  for (let k = 0; k < seg; k++) {
    const a0 = (k / seg) * Math.PI * 2;
    const a1 = ((k + 1) / seg) * Math.PI * 2;
    b.tri('solid', V(n.x, y, n.z), V(n.x + Math.cos(a0) * n.r, y, n.z + Math.sin(a0) * n.r), V(n.x + Math.cos(a1) * n.r, y, n.z + Math.sin(a1) * n.r), ASPHALT_JN, UP);
  }
}

/** Fill a simple polygon (CCW, x/z) at height y. */
function fillPoly(b: MeshBuilder, pts: P2[], y: number, c: THREE.Color): void {
  const tris = THREE.ShapeUtils.triangulateShape(pts.map(([x, z]) => new THREE.Vector2(x, z)), []);
  for (const [i, j, k] of tris) b.tri('solid', V(pts[i][0], y, pts[i][1]), V(pts[j][0], y, pts[j][1]), V(pts[k][0], y, pts[k][1]), c, UP);
}

/** Band between two polygons with matching vertices. */
function band(b: MeshBuilder, outer: P2[], inner: P2[], y: number, c: THREE.Color): void {
  const n = outer.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    b.quad('solid', V(outer[i][0], y, outer[i][1]), V(outer[j][0], y, outer[j][1]), V(inner[j][0], y, inner[j][1]), V(inner[i][0], y, inner[i][1]), c, UP);
  }
}

function padMesh(b: MeshBuilder, p: Pad): void {
  const P = p.pts;
  const n = P.length;
  const c = centroid(P);
  const top = p.top;
  // Curb faces / retaining walls down to below the street.
  for (let i = 0; i < n; i++) {
    const [ax, az] = P[i];
    const [bx, bz] = P[(i + 1) % n];
    const mx = (ax + bx) / 2 - c[0];
    const mz = (az + bz) / 2 - c[1];
    b.quad('solid', V(ax, p.bottom, az), V(bx, p.bottom, bz), V(bx, top, bz), V(ax, top, az), p.street ? CURB : WALL, V(mx, 0, mz));
  }
  if (!p.street) {
    fillPoly(b, P, top, col(p.inner));
    return;
  }
  const c02 = inset(P, 0.2);
  const c14 = c02 && inset(P, 1.4);
  const c30 = c14 && inset(P, 3);
  if (!c02 || !c14 || !c30) {
    fillPoly(b, P, top, WALK);
    return;
  }
  band(b, P, c02, top, CURB);
  band(b, c02, c14, top - 0.03, VERGE);
  band(b, c14, c30, top, WALK);
  fillPoly(b, c30, top - 0.02, col(p.inner));
  // Street lamps along each side, facing the road.
  for (let i = 0; i < n; i++) {
    const a = P[i];
    const e = P[(i + 1) % n];
    const L = Math.hypot(e[0] - a[0], e[1] - a[1]);
    if (L < 14) continue;
    const tx = (e[0] - a[0]) / L;
    const tz = (e[1] - a[1]) / L;
    // CCW outline: inward normal is (-tz, tx).
    const nx = -tz;
    const nz = tx;
    if (p.rails?.[i]) {
      // Railway side: a mesh fence along the block, no lamps.
      const f0 = V(a[0] + nx * 0.4, top, a[1] + nz * 0.4);
      const f1 = V(e[0] + nx * 0.4, top, e[1] + nz * 0.4);
      b.winQuad('cutout', f0, f1, f1.clone().setY(top + 1.9), f0.clone().setY(top + 1.9), col('#5d6166'), L, 1.9, STYLE_ID.iron, 0.5, V(-nx, 0, -nz));
      continue;
    }
    const k = Math.max(1, Math.round((L - 12) / 30));
    for (let q = 0; q < k; q++) {
      const s = 6 + ((L - 12) * (q + 0.5)) / k;
      drawLight(b, { kind: 'streetLamp', x: a[0] + tx * s + nx * 0.45, y: top - 0.03, z: a[1] + tz * s + nz * 0.45, rot: rotFromNormal(-nx, -nz) });
    }
  }
}
