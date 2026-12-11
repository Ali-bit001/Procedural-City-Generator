/**
 * Street furniture (built per chunk, hidden beyond a few hundred metres):
 *   - traffic lights at junctions of main roads: corner poles facing the oncoming traffic, mast arms
 *     over wide roads; one axis shows green, the other red (lamps glow at night)
 *   - fire hydrants along sidewalks, pad-mounted electricity transformers
 *   - utility poles with crossarms, pole-top transformers and sagging overhead wires on residential and
 *     town streets
 *   - bus stops (shelter, bench) on the arterials
 *   - metro entrances (stairs down under a glass canopy, a lit sign) in the city's centre districts
 *   - newspaper / snack kiosks, chai stalls (a cart with a stove and kettle under a striped canopy, stools)
 *   - telecom masts (a slim monopole with antenna panels and a red light) in the residential districts
 */
import * as THREE from 'three';
import { LocalFrame, MeshBuilder, SHAPES, col } from '../buildings/mesher/MeshBuilder';
import { rotFromNormal } from '../buildings/spec';
import { centroid, type P2 } from './graph';
import type { District, Pad, Road, RoadNode } from './layout';

const POLE = col('#5d6166');
const DARKBOX = col('#2b2e31');
const OFF_RED = col('#4a1c1a');
const OFF_AMBER = col('#4a3a14');
const OFF_GREEN = col('#163a22');
const RED = col('#ff3b30');
const AMBER = col('#ffb000');
const GREEN = col('#2fe070');
const HYDRANT = col('#c8312a');
const HYDRANT_CAP = col('#e7c34a');
const TRANSFORMER = col('#5f7f5a');
const CONCRETE = col('#a8a49b');
const WIRE = col('#2a2a2a');
const DRUM = col('#7c858c');
const SHELTER = col('#3f5f7a');
const BENCH = col('#8a6a48');

const METRO_DISTRICTS = new Set<District>(['cbd', 'inner', 'markaz', 'oldtown']);
const KIOSK_DISTRICTS = new Set<District>(['cbd', 'inner', 'markaz', 'townCenter', 'island']);
const CHAI_DISTRICTS = new Set<District>(['markaz', 'oldtown', 'townCenter', 'town', 'midres', 'inner']);
const MAST_DISTRICTS = new Set<District>(['suburb', 'town', 'midres', 'elite', 'rural']);
const TOY = ['#e8352c', '#2f7de1', '#f5c21b', '#2fbf4f', '#ff8a1f', '#9b4dd6', '#1fc4c4'];
const POLE_DISTRICTS = new Set<District>(['suburb', 'midres', 'town', 'townCenter', 'oldtown', 'elite', 'rural', 'markaz']);
const TRANSFORMER_DISTRICTS = new Set<District>(['cbd', 'inner', 'markaz', 'industrial', 'port', 'island']);

function h01(a: number, b: number): number {
  let h = (Math.round(a * 10) * 374761393 + Math.round(b * 10) * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Furniture for one block pad. */
export function padFurniture(b: MeshBuilder, p: Pad, metros?: { x: number; y: number; z: number }[]): void {
  if (!p.street) return;
  const P = p.pts;
  const n = P.length;
  const d = p.district ?? 'midres';
  const top = p.top;
  const poles = POLE_DISTRICTS.has(d);
  for (let i = 0; i < n; i++) {
    const a = P[i];
    const e = P[(i + 1) % n];
    const L = Math.hypot(e[0] - a[0], e[1] - a[1]);
    if (L < 20 || p.rails?.[i]) continue;
    const tx = (e[0] - a[0]) / L;
    const tz = (e[1] - a[1]) / L;
    const nx = -tz;
    const nz = tx;
    const at = (s: number, inward: number): [number, number] => [a[0] + tx * s + nx * inward, a[1] + tz * s + nz * inward];
    const outRot = rotFromNormal(-nx, -nz); // local -z towards the road
    const seed = h01(a[0], a[1]);
    const seed2 = h01(e[0], e[1]);
    const hw = p.hws?.[i] ?? 0;
    // What's already on this stretch of sidewalk (arc positions), so the extras keep clear of it.
    const used: number[] = [];
    for (let s = 12 + seed * 30; s < L - 8; s += 85) used.push(s);
    if (TRANSFORMER_DISTRICTS.has(d) && L > 60 && seed < 0.55) used.push(L * (0.3 + seed * 0.4));
    if (hw >= 6.4 && L > 90 && seed > 0.35) used.push(L * 0.5);
    const clearAt = (s: number, half: number) => s > half + 4 && s < L - half - 4 && used.every((u) => Math.abs(u - s) > half + 2.5);
    // Fire hydrants on the sidewalk, every ~85 m.
    for (let s = 12 + seed * 30; s < L - 8; s += 85) {
      const [x, z] = at(s, 1.75);
      const F = new LocalFrame(b, x, top, z, outRot);
      F.shape('solid', SHAPES.cylLow, 0, 0.35, 0, 0.16, 0.7, 0.16, HYDRANT);
      F.shape('solid', SHAPES.cylLow, 0, 0.74, 0, 0.12, 0.1, 0.12, HYDRANT_CAP);
      F.box('solid', -0.26, 0.42, -0.06, 0.26, 0.52, 0.06, HYDRANT);
    }
    // Pad-mounted transformers in the dense districts.
    if (TRANSFORMER_DISTRICTS.has(d) && L > 60 && seed < 0.55) {
      const [x, z] = at(L * (0.3 + seed * 0.4), 2.55);
      const F = new LocalFrame(b, x, top, z, outRot);
      F.box('solid', -0.85, 0, -0.5, 0.85, 0.12, 0.6, CONCRETE);
      F.box('solid', -0.75, 0.12, -0.42, 0.75, 1.35, 0.52, TRANSFORMER);
      F.box('solid', -0.6, 0.4, -0.44, -0.05, 1.2, -0.42, TRANSFORMER.clone().multiplyScalar(0.8));
      F.box('solid', 0.05, 0.4, -0.44, 0.6, 1.2, -0.42, TRANSFORMER.clone().multiplyScalar(0.8));
    }
    // Bus stops on the arterials.
    if (hw >= 6.4 && L > 90 && seed > 0.35) {
      const [x, z] = at(L * 0.5, 2.3);
      const F = new LocalFrame(b, x, top, z, outRot);
      F.box('solid', -2.2, 2.45, -0.9, 2.2, 2.6, 0.9, SHELTER);
      for (const sx of [-2.1, 2.1]) F.box('solid', sx - 0.05, 0, 0.75, sx + 0.05, 2.45, 0.85, POLE);
      F.box('glass', -2.1, 0.3, 0.78, 2.1, 2.3, 0.82, col('#9fc2d6'));
      F.box('solid', -1.5, 0.42, 0.25, 1.5, 0.5, 0.7, BENCH);
      F.box('solid', -1.6, 0, 0.3, -1.5, 0.45, 0.6, POLE);
      F.box('solid', 1.5, 0, 0.3, 1.6, 0.45, 0.6, POLE);
      F.box('window', -0.9, 0.9, 0.84, 0.9, 2.0, 0.86, col('#f2f2f2'));
    }
    // Metro entrance: stairs going down along the kerb, railed on three sides, a glass canopy and a lit sign.
    if (METRO_DISTRICTS.has(d) && hw >= 4.5 && L > 80 && seed2 < 0.16 && clearAt(L * 0.72, 3)) {
      const sAt = L * 0.72;
      used.push(sAt);
      const [x, z] = at(sAt, 2.0);
      const F = new LocalFrame(b, x, top, z, outRot);
      F.box('solid', -2.6, -0.02, -0.15, 2.6, 0.03, 1.95, col('#3a3d40'));
      for (let k = 0; k < 8; k++) F.box('solid', -2.2 + k * 0.55, 0.03, 0.05, -2.2 + k * 0.55 + 0.08, 0.05, 1.75, col('#c9ccd1'));
      for (const zz of [-0.1, 1.9]) F.box('solid', -2.6, 0, zz - 0.05, 2.6, 1.05, zz + 0.05, col('#2f6f4f'));
      F.box('solid', 2.55, 0, -0.1, 2.65, 1.05, 1.9, col('#2f6f4f'));
      for (const sx of [-2.5, 2.5]) for (const zz of [-0.1, 1.9]) F.box('solid', sx - 0.06, 0, zz - 0.06, sx + 0.06, 2.7, zz + 0.06, POLE);
      F.box('glass', -2.7, 2.7, -0.25, 2.7, 2.8, 2.05, col('#9fc2d6'));
      F.box('solid', -2.75, 2.65, -0.3, 2.75, 2.7, 2.1, POLE);
      // The sign: a lit cube on a post at the open end.
      F.box('solid', -3.05, 0, 0.85, -2.95, 3.4, 0.95, POLE);
      F.box('lamp', -3.3, 3.4, 0.6, -2.7, 4.0, 1.2, col(seed < 0.5 ? '#e8352c' : '#2f7de1'));
      const foot = F.p(1.6, 0.03, 0.9);
      metros?.push({ x: foot.x, y: foot.y, z: foot.z });
    }
    // Kiosk: a little coloured booth with a serving hatch, a lit sign and a rack of papers or snacks.
    if (KIOSK_DISTRICTS.has(d) && L > 50 && seed2 >= 0.16 && seed2 < 0.3 && clearAt(L * 0.82, 1.5)) {
      const sAt = L * 0.82;
      used.push(sAt);
      const [x, z] = at(sAt, 2.6);
      const F = new LocalFrame(b, x, top, z, outRot);
      const c = col(TOY[Math.floor(seed * TOY.length)]);
      F.box('solid', -0.95, 0, -0.7, 0.95, 2.4, 0.7, c);
      F.box('solid', -1.1, 2.4, -0.95, 1.1, 2.55, 0.85, col('#f4f4f2'));
      F.box('glass', -0.7, 1.0, -0.72, 0.7, 1.9, -0.7, col('#9fc2d6'));
      F.box('solid', -0.8, 0.95, -0.95, 0.8, 1.0, -0.7, col('#f4f4f2'));
      F.box('lamp', -0.85, 2.0, -0.74, 0.85, 2.35, -0.72, col('#fff3c4'));
      for (let k = 0; k < 4; k++) F.box('solid', -0.85 + k * 0.42, 0.25, -0.85, -0.5 + k * 0.42, 0.85, -0.72, col(TOY[(k + Math.floor(seed2 * 7)) % TOY.length]));
    }
    // Chai stall: a wooden cart with a stove and kettle under a striped canopy, plastic stools around.
    if (CHAI_DISTRICTS.has(d) && L > 40 && seed2 >= 0.3 && seed2 < 0.44 && clearAt(L * 0.2, 2)) {
      const sAt = L * 0.2;
      used.push(sAt);
      const [x, z] = at(sAt, 2.5);
      const F = new LocalFrame(b, x, top, z, outRot);
      const wood = col('#8a5a32');
      F.box('solid', -0.9, 0.25, -0.2, 0.9, 1.0, 0.55, wood);
      for (const wx of [-0.7, 0.7]) F.shape('solid', SHAPES.cylLow, wx, 0.25, 0.6, 0.25, 0.08, 0.25, col('#2a2b2e'), new THREE.Vector3(0, 0, 1));
      F.shape('solid', SHAPES.cylLow, -0.4, 1.08, 0.15, 0.22, 0.16, 0.22, col('#2a2b2e'));
      F.shape('solid', SHAPES.cylLow, -0.4, 1.3, 0.15, 0.16, 0.3, 0.16, col('#c9ccd1'));
      F.beam('solid', [-0.26, 1.32, 0.15], [-0.12, 1.42, 0.15], 0.04, col('#c9ccd1'));
      for (let k = 0; k < 3; k++) F.shape('solid', SHAPES.cylLow, 0.2 + k * 0.18, 1.06, 0.0, 0.05, 0.1, 0.05, col('#f4f4f2'));
      F.box('solid', 0.15, 1.0, 0.25, 0.75, 1.3, 0.5, col('#e9c46a'));
      // Canopy on four poles, red-and-white (or green-and-white) stripes.
      const stripe = col(seed < 0.5 ? '#e8352c' : '#2fbf4f');
      for (const px of [-1.05, 1.05]) for (const pz of [-0.35, 0.7]) F.box('solid', px - 0.04, 0, pz - 0.04, px + 0.04, 2.3, pz + 0.04, POLE);
      for (let k = 0; k < 6; k++) F.box('solid', -1.2 + k * 0.4, 2.3, -0.6, -0.8 + k * 0.4, 2.38, 0.95, k % 2 ? col('#f4f4f2') : stripe);
      F.box('lamp', -0.08, 2.05, 0.1, 0.08, 2.25, 0.26, col('#ffd28a'));
      // Stools on the street side of the cart.
      for (let k = 0; k < 3; k++) {
        const sx = -0.9 + k * 0.9 + (seed2 - 0.37) * 2;
        F.box('solid', sx - 0.18, 0, -0.95, sx + 0.18, 0.42, -0.6, col(TOY[(k * 3 + Math.floor(seed * 5)) % TOY.length]));
      }
    }
    // Telecom mast: a slim monopole by the kerb with a ring of antenna panels and a red light on top.
    if (MAST_DISTRICTS.has(d) && L > 60 && seed2 > 0.95 && nx + nz * 0.37 <= 0 && clearAt(L * 0.55, 2)) {
      const [x, z] = at(L * 0.55, 0.9);
      const F = new LocalFrame(b, x, top - 0.03, z, outRot);
      const H = 24 + seed * 8;
      F.box('solid', -0.6, 0, -0.6, 0.6, 0.25, 0.6, CONCRETE);
      F.shape('solid', SHAPES.cyl, 0, H / 2, 0, 0.32, H, 0.32, col('#c9ccd1'));
      F.shape('solid', SHAPES.cylLow, 0, H - 2.4, 0, 1.0, 0.12, 1.0, POLE);
      for (let k = 0; k < 3; k++) {
        const ang = (k / 3) * Math.PI * 2;
        const ax = Math.cos(ang) * 0.85;
        const az = Math.sin(ang) * 0.85;
        F.box('solid', ax - 0.18, H - 2.3, az - 0.18, ax + 0.18, H - 0.6, az + 0.18, col('#f4f4f2'));
      }
      F.box('lamp', -0.12, H, -0.12, 0.12, H + 0.25, 0.12, RED);
    }
    // Utility poles with wires along residential / town streets (one side of the street: CCW edges
    // whose outward normal points "east-ish", so each street gets one line, not two).
    if (poles && L > 40 && nx + nz * 0.37 > 0) {
      const k = Math.max(1, Math.round((L - 12) / 34));
      const tops: THREE.Vector3[] = [];
      for (let q = 0; q <= k; q++) {
        const s = 6 + ((L - 12) * q) / k;
        const [x, z] = at(s, 0.75);
        const F = new LocalFrame(b, x, top - 0.03, z, Math.atan2(-tz, tx));
        F.box('solid', -0.13, 0, -0.13, 0.13, 9.2, 0.13, CONCRETE);
        F.box('solid', -1.0, 8.5, -0.07, 1.0, 8.65, 0.07, POLE);
        if ((q + Math.floor(seed * 4)) % 4 === 0) {
          F.shape('solid', SHAPES.cylLow, 0, 7.2, 0.45, 0.32, 1.0, 0.32, DRUM);
          F.box('solid', -0.05, 7.0, 0.1, 0.05, 7.1, 0.3, POLE);
        }
        tops.push(F.p(0, 8.6, 0));
      }
      // Wires: three per span, sagging a little in the middle.
      for (let q = 0; q + 1 < tops.length; q++) {
        const A = tops[q];
        const B = tops[q + 1];
        for (const off of [-0.9, 0, 0.9]) {
          // Crossarms run across the street direction: offset the wires sideways along them.
          const side = new THREE.Vector3(nx, 0, nz).multiplyScalar(off);
          const p0 = A.clone().add(side).setY(A.y + 0.08);
          const p2 = B.clone().add(side).setY(B.y + 0.08);
          const p1 = p0.clone().lerp(p2, 0.5).setY((p0.y + p2.y) / 2 - 0.5);
          wire(b, p0, p1);
          wire(b, p1, p2);
        }
      }
    }
  }
}

/** A thin flat ribbon (2 triangles, both sides) for overhead wires. */
function wire(b: MeshBuilder, a: THREE.Vector3, c: THREE.Vector3): void {
  const up = new THREE.Vector3(0, 0.035, 0);
  b.quad('solid', a.clone().sub(up), c.clone().sub(up), c.clone().add(up), a.clone().add(up), WIRE, new THREE.Vector3().subVectors(c, a).cross(new THREE.Vector3(0, 1, 0)));
}

/** Traffic lights at the junctions of main roads. */
/** A signal head: which phase group it shows (0 = the first road's axis, 1 = across it), its lamp centres. */
export interface SignalHead {
  group: 0 | 1;
  red: THREE.Vector3;
  amber: THREE.Vector3;
  green: THREE.Vector3;
  /** Rotation about y of the head (lamps face local -z). */
  rot: number;
}

/** Is this junction signalised (3+ roads, at least one main road)? */
export function signalised(incident: { dir: P2; hw: number }[]): boolean {
  return incident.length >= 3 && Math.max(...incident.map((r) => r.hw)) >= 5;
}

/** The phase group of a road arriving at a junction along incident direction `dir`. */
export function signalGroup(incident: { dir: P2; hw: number }[], dir: P2): 0 | 1 {
  const a0 = incident[0].dir;
  return Math.abs(dir[0] * a0[0] + dir[1] * a0[1]) > 0.7 ? 0 : 1;
}

/**
 * Traffic signals at junctions of main roads: a pole on the right of each approach (with a mast arm
 * over wide roads) and a three-lamp head facing the oncoming traffic. The lamps are drawn unlit here;
 * the traffic system lights them in its signal cycle (see signalHeads).
 */
export function junctionSignals(b: MeshBuilder, n: RoadNode, incident: { dir: P2; hw: number }[]): SignalHead[] {
  if (!signalised(incident)) return [];
  const heads: SignalHead[] = [];
  for (const r of incident) {
    const d = r.dir;
    // Traffic arrives heading t = -d; the pole stands on its right-hand side.
    const t: P2 = [-d[0], -d[1]];
    const right: P2 = [-t[1], t[0]];
    const dist = n.r + 2.2;
    const x = n.x + d[0] * dist + right[0] * (r.hw + 1.3);
    const z = n.z + d[1] * dist + right[1] * (r.hw + 1.3);
    const rot = rotFromNormal(d[0], d[1]);
    const F = new LocalFrame(b, x, n.y + 0.15, z, rot);
    F.box('solid', -0.09, 0, -0.09, 0.09, 4.6, 0.09, POLE);
    // Mast arm across wide roads, reaching towards the road centre (local +x once the head faces the
    // oncoming traffic along local -z).
    const reach = r.hw >= 5.5 ? r.hw * 0.8 : 0;
    const lx = reach;
    if (reach) F.box('solid', -0.05, 4.45, -0.06, lx + 0.1, 4.55, 0.06, POLE);
    const hx = lx;
    const hy = reach ? 3.3 : 2.6;
    F.box('solid', hx - 0.26, hy, -0.02, hx + 0.26, hy + 1.25, 0.3, DARKBOX);
    F.box('solid', hx - 0.16, hy + 0.86, -0.07, hx + 0.16, hy + 1.16, -0.02, OFF_RED);
    F.box('solid', hx - 0.16, hy + 0.48, -0.07, hx + 0.16, hy + 0.78, -0.02, OFF_AMBER);
    F.box('solid', hx - 0.16, hy + 0.1, -0.07, hx + 0.16, hy + 0.4, -0.02, OFF_GREEN);
    // Visors over each lamp.
    for (const yy of [hy + 1.16, hy + 0.78, hy + 0.4]) F.box('solid', hx - 0.2, yy, -0.3, hx + 0.2, yy + 0.04, -0.02, DARKBOX);
    heads.push({ group: signalGroup(incident, d), red: F.p(hx, hy + 1.01, -0.06), amber: F.p(hx, hy + 0.63, -0.06), green: F.p(hx, hy + 0.25, -0.06), rot });
  }
  void RED;
  void GREEN;
  void AMBER;
  return heads;
}

/** Incident road directions at each junction (matched by endpoint position). */
export function incidence(roads: Road[]): Map<string, { dir: P2; hw: number }[]> {
  const m = new Map<string, { dir: P2; hw: number }[]>();
  const key = (x: number, z: number) => `${Math.round(x * 2)},${Math.round(z * 2)}`;
  for (const r of roads) {
    const L = Math.hypot(r.bx - r.ax, r.bz - r.az) || 1;
    const d: P2 = [(r.bx - r.ax) / L, (r.bz - r.az) / L];
    for (const [k, dir] of [[key(r.ax, r.az), d], [key(r.bx, r.bz), [-d[0], -d[1]] as P2]] as [string, P2][]) {
      let l = m.get(k);
      if (!l) m.set(k, (l = []));
      l.push({ dir, hw: r.hw });
    }
  }
  return m;
}
export const nodeKey = (x: number, z: number) => `${Math.round(x * 2)},${Math.round(z * 2)}`;

/** Centre of a pad (for chunking). */
export function padCentre(p: Pad): P2 {
  return centroid(p.pts);
}
