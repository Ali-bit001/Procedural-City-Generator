/**
 * Railway geometry for the whole line, double track throughout:
 *   - on the ground: a ballast bed with sloped shoulders, sleepers and rails for each track
 *   - on the viaduct (through the city and wherever the line bridges a road or a valley): a concrete deck
 *     with parapets, on hammerhead piers that stand clear of every road underneath
 *   - on the island bridge: sleepers and rails on the bridge's own rail deck
 *   - catenary: a mast outside each track every 60 m with a cantilever arm, and the contact wires
 *   - stations: an island platform between the spread tracks, with a canopy, benches, lamps and name
 *     boards; a town station adds a station building, a footbridge over the near track and a forecourt;
 *     the central station on the viaduct adds a glazed concourse under the deck with stairs up
 *   - buffer stops at the island end of the line
 *
 * Track points are rail-top heights (the bed is 0.5 m below). All flat quads, merged per ~300 m piece.
 */
import * as THREE from 'three';
import { LocalFrame, MeshBuilder, SHAPES, col } from '../buildings/mesher/MeshBuilder';
import { STYLE_ID } from '../render/windowMaterial';
import type { CityMaterials } from '../render/materials';
import { heightAt, type Link, type TerrainMap } from '../terrain/generate';
import type { Road } from './layout';
import { PLATFORM_LEN, RAIL_TOP, type Railway, type Station } from './railway';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);
const BALLAST = col('#8c8379');
const BALLAST_SIDE = col('#7a7268');
const SLEEPER = col('#5b4a3a');
const RAIL = col('#a4a8ad');
const MAST = col('#6f757b');
const WIRE = col('#2c2c2c');
const CONCRETE = col('#b3afa6');
const CONCRETE_DARK = col('#9a968e');
const PLATFORM = col('#c9c4b8');
const EDGE = col('#e8d24a');
const CANOPY = col('#7d8b96');
const RED = col('#ff2a1f');
const GREEN = col('#35e06a');

/** Half width of the viaduct deck beyond the track centrelines. */
const DECK_OUT = 3.1;
const DECK_T = 1.7;

interface Seg {
  a: number;
  b: number;
}

export function buildRailway(rw: Railway, mats: CityMaterials, map: TerrainMap, roads: Road[], links: Link[]): THREE.Group {
  const root = new THREE.Group();
  const L = rw.line;
  const N = L.length;
  // Right-hand normal at each point.
  const nrm = L.map((_, i) => {
    const a = L[Math.max(0, i - 1)];
    const b = L[Math.min(N - 1, i + 1)];
    const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    return [-(b.z - a.z) / l, (b.x - a.x) / l] as [number, number];
  });
  const bed = (i: number) => L[i].y - RAIL_TOP;
  const track = (i: number, side: number, off = 0) => {
    const o = side * rw.gap[i] + off;
    return V(L[i].x + nrm[i][0] * o, bed(i), L[i].z + nrm[i][1] * o);
  };
  const lateral = (i: number, o: number, dy: number) => V(L[i].x + nrm[i][0] * o, bed(i) + dy, L[i].z + nrm[i][1] * o);

  // Roads under the line (for placing piers): a coarse spatial hash.
  const segs: { ax: number; az: number; bx: number; bz: number; hw: number }[] = roads.filter((r) => !r.rail).map((r) => ({ ax: r.ax, az: r.az, bx: r.bx, bz: r.bz, hw: r.hw + 2 }));
  for (const l of links) {
    if (l.kind === 'bridge') continue;
    for (let k = 0; k + 1 < l.pts.length; k++) segs.push({ ax: l.pts[k].x, az: l.pts[k].z, bx: l.pts[k + 1].x, bz: l.pts[k + 1].z, hw: l.width / 2 + 2 });
  }
  const HC = 60;
  const hash = new Map<string, number[]>();
  segs.forEach((s, k) => {
    for (let x = Math.floor(Math.min(s.ax, s.bx) / HC); x <= Math.floor(Math.max(s.ax, s.bx) / HC); x++) {
      for (let z = Math.floor(Math.min(s.az, s.bz) / HC); z <= Math.floor(Math.max(s.az, s.bz) / HC); z++) {
        const key = `${x},${z}`;
        const list = hash.get(key);
        if (list) list.push(k);
        else hash.set(key, [k]);
      }
    }
  });
  const onRoad = (x: number, z: number, r: number) => {
    const list = hash.get(`${Math.floor(x / HC)},${Math.floor(z / HC)}`);
    if (!list) return false;
    for (const k of list) {
      const s = segs[k];
      if (distSeg(x, z, s.ax, s.az, s.bx, s.bz) < s.hw + r) return true;
    }
    return false;
  };
  const half = map.size / 2;
  const ground = (x: number, z: number) => (Math.abs(x) < half && Math.abs(z) < half ? heightAt(map, x, z) : -Infinity);

  // Pieces of ~40 points for culling.
  const pieces: Seg[] = [];
  for (let i = 0; i < N - 1; i += 40) pieces.push({ a: i, b: Math.min(N - 1, i + 40) });
  let mastRun = 0;
  let sleeperRun = 0;
  let pierRun = 16;
  for (const pc of pieces) {
    const b = new MeshBuilder();
    for (let i = pc.a; i < pc.b; i++) {
      const j = i + 1;
      const dl = Math.hypot(L[j].x - L[i].x, L[j].z - L[i].z);
      if (dl < 0.05) continue;
      const deck = rw.deck[i] === rw.deck[j] ? rw.deck[i] : rw.deck[i] === 'ground' || rw.deck[j] === 'ground' ? 'ground' : 'viaduct';
      const wOut = (k: number) => rw.gap[k] + DECK_OUT;
      if (deck === 'ground') {
        // Ballast: flat top over both tracks, sloped shoulders, a skirt into the ground.
        b.quad('solid', lateral(i, -wOut(i) + 1.2, 0.3), lateral(j, -wOut(j) + 1.2, 0.3), lateral(j, wOut(j) - 1.2, 0.3), lateral(i, wOut(i) - 1.2, 0.3), BALLAST, UP);
        for (const s of [-1, 1]) {
          const n = V(nrm[i][0] * s, 1, nrm[i][1] * s);
          b.quad('solid', lateral(i, s * (wOut(i) - 1.2), 0.3), lateral(j, s * (wOut(j) - 1.2), 0.3), lateral(j, s * (wOut(j) + 0.2), -0.45), lateral(i, s * (wOut(i) + 0.2), -0.45), BALLAST_SIDE, n);
          b.quad('solid', lateral(i, s * (wOut(i) + 0.2), -0.45), lateral(j, s * (wOut(j) + 0.2), -0.45), lateral(j, s * (wOut(j) + 0.2), -2.2), lateral(i, s * (wOut(i) + 0.2), -2.2), BALLAST_SIDE, V(nrm[i][0] * s, 0, nrm[i][1] * s));
        }
      } else if (deck === 'viaduct') {
        // Deck slab: ballast-coloured top, concrete sides and soffit, parapets.
        b.quad('solid', lateral(i, -wOut(i), 0.3), lateral(j, -wOut(j), 0.3), lateral(j, wOut(j), 0.3), lateral(i, wOut(i), 0.3), BALLAST, UP);
        b.quad('solid', lateral(i, wOut(i), -DECK_T), lateral(j, wOut(j), -DECK_T), lateral(j, -wOut(j), -DECK_T), lateral(i, -wOut(i), -DECK_T), CONCRETE_DARK, V(0, -1, 0));
        for (const s of [-1, 1]) {
          const out = V(nrm[i][0] * s, 0, nrm[i][1] * s);
          b.quad('solid', lateral(i, s * wOut(i), -DECK_T), lateral(j, s * wOut(j), -DECK_T), lateral(j, s * wOut(j), 1.3), lateral(i, s * wOut(i), 1.3), CONCRETE, out);
          b.quad('solid', lateral(i, s * (wOut(i) - 0.35), 0.3), lateral(j, s * (wOut(j) - 0.35), 0.3), lateral(j, s * (wOut(j) - 0.35), 1.3), lateral(i, s * (wOut(i) - 0.35), 1.3), CONCRETE, out.clone().negate());
          b.quad('solid', lateral(i, s * (wOut(i) - 0.35), 1.3), lateral(j, s * (wOut(j) - 0.35), 1.3), lateral(j, s * wOut(j), 1.3), lateral(i, s * wOut(i), 1.3), CONCRETE, UP);
        }
        // Piers about every 32 m, nudged along the line to stand clear of the roads below.
        pierRun += dl;
        if (pierRun >= 32) {
          const x = L[j].x;
          const z = L[j].z;
          const g = ground(x, z);
          const soffit = bed(j) - DECK_T;
          if (Number.isFinite(g) && soffit - g > 0.6 && !onRoad(x, z, 1.6)) {
            pierRun = 0;
            const F = new LocalFrame(b, x, 0, z, Math.atan2(nrm[j][0], nrm[j][1]));
            const w = wOut(j);
            const bottom = Math.min(g, 0.5) - 1.5;
            F.box('solid', -1.1, bottom, -1.4, 1.1, soffit - 1.1, 1.4, CONCRETE_DARK);
            // Hammerhead cap, tapering out under the deck.
            F.box('solid', -0.9, soffit - 1.1, -w + 0.6, 0.9, soffit, w - 0.6, CONCRETE);
          } else if (pierRun > 70) pierRun = 0; // a long span over a wide road
        }
        // A grass strip on the ground under the deck, stopping short of the roads that pass beneath.
        const mx = (L[i].x + L[j].x) / 2;
        const mz = (L[i].z + L[j].z) / 2;
        const gi = ground(L[i].x, L[i].z);
        const gj = ground(L[j].x, L[j].z);
        if (gi > 0.6 && gj > 0.6 && bed(i) - gi > 3 && !onRoad(mx, mz, wOut(i) + 4)) {
          const G = (k: number, o: number, g: number) => V(L[k].x + nrm[k][0] * o, g + 0.12, L[k].z + nrm[k][1] * o);
          const w0 = wOut(i) + 0.5;
          const w1 = wOut(j) + 0.5;
          b.quad('solid', G(i, -w0, gi), G(j, -w1, gj), G(j, w1, gj), G(i, w0, gi), col('#7d9f52'), UP);
        }
      }
      // Tracks: sleepers and rails.
      for (const side of [-1, 1]) {
        const A = track(i, side);
        const B = track(j, side);
        const dx = B.x - A.x;
        const dz = B.z - A.z;
        const tl = Math.hypot(dx, dz) || 1;
        const tx = dx / tl;
        const tz = dz / tl;
        const nx = -tz;
        const nz = tx;
        const P = (p: THREE.Vector3, off: number, dy: number) => V(p.x + nx * off, p.y + dy, p.z + nz * off);
        const s0 = side < 0 ? sleeperRun : (sleeperRun + 0.9) % 1.8;
        for (let s = (1.8 - s0) % 1.8; s < tl; s += 1.8) {
          const f = s / tl;
          const c = V(A.x + dx * f, A.y + (B.y - A.y) * f, A.z + dz * f);
          b.quad('solid', V(c.x - tx * 0.13 + nx * 1.25, c.y + 0.34, c.z - tz * 0.13 + nz * 1.25), V(c.x + tx * 0.13 + nx * 1.25, c.y + 0.34, c.z + tz * 0.13 + nz * 1.25), V(c.x + tx * 0.13 - nx * 1.25, c.y + 0.34, c.z + tz * 0.13 - nz * 1.25), V(c.x - tx * 0.13 - nx * 1.25, c.y + 0.34, c.z - tz * 0.13 - nz * 1.25), SLEEPER, UP);
        }
        for (const g of [-0.72, 0.72]) {
          b.quad('solid', P(A, g - 0.04, 0.5), P(B, g - 0.04, 0.5), P(B, g + 0.04, 0.5), P(A, g + 0.04, 0.5), RAIL, UP);
          for (const s of [-1, 1]) b.quad('solid', P(A, g + s * 0.04, 0.34), P(B, g + s * 0.04, 0.34), P(B, g + s * 0.04, 0.5), P(A, g + s * 0.04, 0.5), RAIL, V(nx * s, 0, nz * s));
        }
        // Contact wire over the track.
        b.quad('solid', P(A, -0.02, 6.0), P(B, -0.02, 6.0), P(B, 0.02, 6.06), P(A, 0.02, 6.06), WIRE, V(0, -1, 0));
        b.quad('solid', P(A, -0.02, 6.06), P(B, -0.02, 6.06), P(B, 0.02, 6.0), P(A, 0.02, 6.0), WIRE, UP);
      }
      sleeperRun = (sleeperRun + dl) % 1.8;
      // Catenary masts outside each track every 60 m, cantilevers reaching over the wire.
      const before = mastRun;
      mastRun += dl;
      if (Math.floor(mastRun / 60) > Math.floor(before / 60) && rw.gap[j] > 1) {
        for (const side of [-1, 1]) {
          const out = rw.gap[j] + (deck === 'viaduct' ? DECK_OUT - 0.6 : 3.0);
          const base = lateral(j, side * out, deck === 'viaduct' ? 0.3 : -0.3);
          const F = new LocalFrame(b, base.x, base.y, base.z, Math.atan2(nrm[j][0] * side, nrm[j][1] * side));
          // Local +z points outward (away from the track).
          F.box('solid', -0.13, 0, -0.13, 0.13, 7.4, 0.13, MAST);
          const reach = out - rw.gap[j] + 0.2;
          F.box('solid', -0.05, 6.8, -reach, 0.05, 6.95, 0, MAST);
          F.box('solid', -0.03, 6.06, -reach + 0.25, 0.03, 6.85, -reach + 0.35, MAST);
        }
      }
    }
    const g = b.build(mats.materials, mats.depthMaterials);
    g.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.castShadow = false;
        o.receiveShadow = true;
      }
    });
    root.add(g);
  }

  const b = new MeshBuilder();
  for (const st of rw.stations) stationMesh(b, rw, st, map);
  bufferStop(b, rw);
  const g = b.build(mats.materials, mats.depthMaterials);
  g.traverse((o) => {
    if (o instanceof THREE.Mesh) o.castShadow = false;
  });
  root.add(g);
  return root;
}

/** Buffer stops at the island end of the line, where the tracks have merged. */
function bufferStop(b: MeshBuilder, rw: Railway): void {
  const L = rw.line;
  if (L.length < 3) return;
  const p = L[1];
  const q = L[3] ?? L[2];
  const F = new LocalFrame(b, p.x, p.y - RAIL_TOP, p.z, Math.atan2(q.x - p.x, q.z - p.z));
  F.box('solid', -1.6, 0.3, -1.2, 1.6, 1.4, 0, col('#c0392b'));
  F.box('solid', -1.3, 1.0, 0, -0.9, 1.4, 0.4, col('#2b2b2b'));
  F.box('solid', 0.9, 1.0, 0, 1.3, 1.4, 0.4, col('#2b2b2b'));
  F.box('lamp', -0.2, 1.5, -0.6, 0.2, 1.8, -0.2, RED);
}

/** Frame at arc length s along the line: position (bed level), tangent and right normal. */
function frameAt(rw: Railway, s: number): { x: number; y: number; z: number; t: [number, number]; n: [number, number]; gap: number } {
  const c = rw.cum;
  let lo = 0;
  let hi = c.length - 1;
  s = Math.max(0, Math.min(c[hi], s));
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (c[m] <= s) lo = m;
    else hi = m;
  }
  const a = rw.line[lo];
  const bb = rw.line[hi];
  const f = (s - c[lo]) / Math.max(1e-6, c[hi] - c[lo]);
  const l = Math.hypot(bb.x - a.x, bb.z - a.z) || 1;
  const t: [number, number] = [(bb.x - a.x) / l, (bb.z - a.z) / l];
  return { x: a.x + (bb.x - a.x) * f, y: a.y + (bb.y - a.y) * f - RAIL_TOP, z: a.z + (bb.z - a.z) * f, t, n: [-t[1], t[0]], gap: rw.gap[lo] + (rw.gap[hi] - rw.gap[lo]) * f };
}

/**
 * Island platform between the tracks (from s - len/2 to s + len/2), with a canopy, benches, lamps and
 * name boards, plus the station's access: a town station gets a building, forecourt and footbridge; the
 * central station on the viaduct gets a concourse under the deck.
 */
function stationMesh(b: MeshBuilder, rw: Railway, st: Station, map: TerrainMap): void {
  const half = PLATFORM_LEN / 2;
  const top = 1.35;
  const step = 5;
  // Platform: built in 5 m slices that follow the track.
  for (let s = -half; s < half; s += step) {
    const A = frameAt(rw, st.s + s);
    const B = frameAt(rw, st.s + s + step);
    const w = (f: ReturnType<typeof frameAt>) => f.gap - 1.65;
    const P = (f: ReturnType<typeof frameAt>, o: number, y: number) => V(f.x + f.n[0] * o, f.y + y, f.z + f.n[1] * o);
    b.quad('solid', P(A, -w(A), top), P(B, -w(B), top), P(B, w(B), top), P(A, w(A), top), PLATFORM, UP);
    for (const side of [-1, 1]) {
      const out = V(A.n[0] * side, 0, A.n[1] * side);
      b.quad('solid', P(A, side * w(A), 0.2), P(B, side * w(B), 0.2), P(B, side * w(B), top), P(A, side * w(A), top), CONCRETE_DARK, out);
      // Yellow safety line.
      b.quad('solid', P(A, side * (w(A) - 0.75), top + 0.01), P(B, side * (w(B) - 0.75), top + 0.01), P(B, side * (w(B) - 0.45), top + 0.01), P(A, side * (w(A) - 0.45), top + 0.01), EDGE, UP);
    }
  }
  for (const end of [-1, 1]) {
    const f = frameAt(rw, st.s + end * half);
    const F = new LocalFrame(b, f.x, f.y, f.z, Math.atan2(f.t[0], f.t[1]));
    // Local +z along the track, +x is -n (left). Ramp-end wall.
    F.box('solid', -(f.gap - 1.65), 0.2, -0.15, f.gap - 1.65, top, 0.15, CONCRETE_DARK);
    // Platform-end signals for each track (green for departures).
    for (const side of [-1, 1]) {
      const sx = side * (f.gap + 2.4);
      F.box('solid', sx - 0.1, 0.3, -0.1, sx + 0.1, 4.2, 0.1, MAST);
      F.box('solid', sx - 0.25, 3.4, -0.2, sx + 0.25, 4.4, 0.1, col('#1d1d1d'));
      F.box('lamp', sx - 0.12, 3.6, -0.25, sx + 0.12, 3.8, -0.2, end * side > 0 ? GREEN : RED);
    }
  }
  // Canopy on a central row of columns, and furniture.
  const canopyHalf = half * 0.72;
  for (let s = -canopyHalf; s <= canopyHalf + 0.1; s += 10) {
    const f = frameAt(rw, st.s + s);
    const F = new LocalFrame(b, f.x, f.y, f.z, Math.atan2(f.t[0], f.t[1]));
    F.box('solid', -0.15, top, -0.15, 0.15, top + 4.4, 0.15, MAST);
    // Benches either side of the column, a lamp under the canopy edge, a name board.
    for (const side of [-1, 1]) F.box('solid', side * 1.1 - 0.25, top, -1.0, side * 1.1 + 0.25, top + 0.48, 1.0, col('#6b4a33'));
    F.box('lamp', -0.3, top + 3.9, -0.3, 0.3, top + 4.0, 0.3, col('#fff1d0'));
    if (Math.round(s / 10) % 3 === 0) {
      F.box('solid', -0.05, top + 2.4, -1.6, 0.05, top + 3.0, 1.6, col('#1f4f8a'));
      F.box('solid', -0.07, top + 2.5, -1.45, 0.07, top + 2.9, 1.45, col('#f4f4f2'));
    }
  }
  for (let s = -canopyHalf - 4; s < canopyHalf + 4; s += step) {
    const A = frameAt(rw, st.s + s);
    const B = frameAt(rw, st.s + s + step);
    const P = (f: ReturnType<typeof frameAt>, o: number, y: number) => V(f.x + f.n[0] * o, f.y + y, f.z + f.n[1] * o);
    const w = (f: ReturnType<typeof frameAt>) => f.gap - 1.4;
    // Shallow butterfly roof.
    b.quad('solid', P(A, -w(A), top + 4.7), P(B, -w(B), top + 4.7), P(B, 0, top + 4.35), P(A, 0, top + 4.35), CANOPY, UP);
    b.quad('solid', P(A, 0, top + 4.35), P(B, 0, top + 4.35), P(B, w(B), top + 4.7), P(A, w(A), top + 4.7), CANOPY, UP);
    b.quad('solid', P(A, w(A), top + 4.5), P(B, w(B), top + 4.5), P(B, -w(B), top + 4.5), P(A, -w(A), top + 4.5), CANOPY, V(0, -1, 0));
  }

  const c = frameAt(rw, st.s);
  // Local frame at the platform centre: +x towards the station side (st.n), +z along the track.
  const sideSign = c.n[0] * st.n[0] + c.n[1] * st.n[1] >= 0 ? 1 : -1;
  const ox = st.n[0];
  const oz = st.n[1];
  const F = new LocalFrame(b, c.x, c.y, c.z, Math.atan2(c.t[0], c.t[1]));
  // In F, local +x is the left of the track (-n), so the station side is at x = -sideSign * offset.
  const sx = (o: number) => -sideSign * o;
  const glass = col('#5d7486');
  if (st.kind === 'town') {
    // Station building beside the outer track, on the town side.
    const wall = col('#e3d7bf');
    const g0 = c.gap + 4.5;
    const g1 = g0 + 11;
    const x0 = Math.min(sx(g0), sx(g1));
    const x1 = Math.max(sx(g0), sx(g1));
    const gy = Math.min(heightAt(map, c.x + ox * (g0 + 5), c.z + oz * (g0 + 5)), c.y) - c.y;
    F.box('solid', x0, gy - 1, -18, x1, 6.2, 18, wall);
    F.box('solid', x0 - 0.6, 6.2, -18.8, x1 + 0.6, 6.9, 18.8, col('#9b5a3f'));
    F.box('solid', x0 + 1.2, 6.9, -16, x1 - 1.2, 8.3, 16, col('#9b5a3f'));
    // Arched windows on both long sides, a clock on the forecourt side.
    for (const xs of [x0 - 0.02, x1 + 0.02]) {
      const outSign = xs < (x0 + x1) / 2 ? -1 : 1;
      for (let z = -15; z <= 15; z += 4.3) {
        F.winQuad('window', outSign < 0 ? [[xs, 1.4, z + 1], [xs, 1.4, z - 1], [xs, 4.4, z - 1], [xs, 4.4, z + 1]] : [[xs, 1.4, z - 1], [xs, 1.4, z + 1], [xs, 4.4, z + 1], [xs, 4.4, z - 1]], wall, 2, 3, STYLE_ID.arch, 1.4, [outSign, 0, 0]);
      }
    }
    const far = sideSign > 0 ? x0 : x1;
    F.shape('solid', SHAPES.cylLow, far - sideSign * 0.08, 7.4, 0, 0.7, 0.1, 0.7, col('#fbfbf4'), V(1, 0, 0));
    // Forecourt paving out to the access road.
    const fz = 22;
    const fx0 = Math.min(sx(g1), sx(g1 + 20));
    const fx1 = Math.max(sx(g1), sx(g1 + 20));
    F.box('solid', fx0, gy - 0.6, -fz, fx1, gy + 0.05, fz, col('#b4afa3'));
    // Footbridge over the near track: stair towers on the platform and beside the building, a covered span.
    const fbY = top + 6.4;
    const pX = sx(2.2);
    const bX = sx(g0 - 1.6);
    const ax0 = Math.min(pX, bX) - 1.4;
    const ax1 = Math.max(pX, bX) + 1.4;
    for (const tx of [pX, bX]) F.box('solid', tx - 1.4, tx === pX ? top : gy, -14, tx + 1.4, fbY + 3, -9, col('#d8d6d0'));
    F.box('solid', ax0, fbY - 0.5, -13.5, ax1, fbY, -9.5, CONCRETE);
    F.box('glass', ax0 + 0.2, fbY, -13.4, ax1 - 0.2, fbY + 2.6, -9.6, glass);
    F.box('solid', ax0, fbY + 2.6, -13.7, ax1, fbY + 2.9, -9.3, CANOPY);
  } else {
    // Central station: a glazed concourse under the viaduct deck, stairs and lifts up to the platform.
    const gy = heightAt(map, c.x, c.z) - c.y;
    const w = c.gap + DECK_OUT - 1.2;
    F.box('solid', -w, gy - 0.5, -24, w, -DECK_T - 0.05, 24, col('#d8d6d0'));
    for (const xs of [-w - 0.03, w + 0.03]) {
      const outSign = xs < 0 ? 1 : -1; // local +x is left: the -x face looks right
      const h = -DECK_T - 0.4 - (gy + 0.3);
      if (h > 1.5) F.winQuad('window', outSign > 0 ? [[xs, gy + 0.3, 22], [xs, gy + 0.3, -22], [xs, gy + 0.3 + h, -22], [xs, gy + 0.3 + h, 22]] : [[xs, gy + 0.3, -22], [xs, gy + 0.3, 22], [xs, gy + 0.3 + h, 22], [xs, gy + 0.3 + h, -22]], glass, 44, h, STYLE_ID.curtain, 1.7, [-outSign, 0, 0]);
    }
    // Stair housings on the platform.
    for (const z of [-12, 12]) {
      F.box('solid', -1.6, top, z - 4, 1.6, top + 3.2, z + 4, col('#d8d6d0'));
      F.box('glass', -1.62, top + 0.4, z - 3.8, 1.62, top + 2.8, z + 3.8, glass);
    }
    // A name sign along the deck on the station side.
    F.box('solid', sx(c.gap + DECK_OUT + 0.05) - 0.1, 0.4, -14, sx(c.gap + DECK_OUT + 0.05) + 0.1, 1.2, 14, col('#1f4f8a'));
    F.box('lamp', sx(c.gap + DECK_OUT + 0.2) - 0.05, 0.6, -12, sx(c.gap + DECK_OUT + 0.2) + 0.05, 1.0, 12, col('#f4f4f2'));
  }
}

function distSeg(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(px - ax - dx * t, pz - az - dz * t);
}

/**
 * Where people walk into a station: the town station building's forecourt face, or both glazed sides of
 * the central station's concourse under the deck. Ground-level points with the outward direction.
 */
export function stationDoors(rw: Railway, st: Station, map: TerrainMap): { x: number; y: number; z: number; out: [number, number] }[] {
  const c = frameAt(rw, st.s);
  const doors: { x: number; y: number; z: number; out: [number, number] }[] = [];
  const at = (o: number, along: number, out: [number, number]) => {
    const x = c.x + st.n[0] * o + c.t[0] * along;
    const z = c.z + st.n[1] * o + c.t[1] * along;
    doors.push({ x, y: heightAt(map, x, z), z, out });
  };
  if (st.kind === 'town') {
    for (const along of [-6, 6]) at(c.gap + 4.5 + 11, along, [st.n[0], st.n[1]]);
  } else {
    const w = c.gap + DECK_OUT - 1.2;
    for (const side of [-1, 1]) for (const along of [-10, 10]) at(side * w, along, [st.n[0] * side, st.n[1] * side]);
  }
  return doors;
}
