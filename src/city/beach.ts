/**
 * Beaches and lighthouses: where they go (the layout's part; `leisure.ts` furnishes and animates them).
 *
 *   - Beaches: the sand between the city's waterfront and the sea, and the island district's beach ring.
 *     Rays are marched out to sea (parallel ones along the city's coast, radial ones round the island)
 *     to find the waterline; from there the sand is walked inland until it meets anything built (a road,
 *     a lot, the port, the railway, a bridge) or the ground rises. Runs of deep enough sand become beaches,
 *     resampled to a station every few metres (waterline point, seaward normal, depth of sand inland).
 *   - Lighthouses: one on the most seaward headland near the city, one on the nearest wild islet.
 *
 * Everything here decides the layout, so it uses the deterministic maths.
 */
import * as DM from '../core/dmath';
import type { RNG } from '../core/rng';
import { heightAt, slopeAt, type TerrainMap } from '../terrain/generate';
import { inPoly, type P2 } from './graph';
import type { PortLand } from './portMesh';
import type { Railway } from './railway';
import type { Motorway } from './motorway';

export interface BeachStation {
  /** Waterline point. */
  x: number;
  z: number;
  /** Unit vector out to sea. */
  nx: number;
  nz: number;
  /** Sand inland of the waterline, m (to the first thing built, or where the ground rises). */
  depth: number;
}

export interface Beach {
  name: string;
  /** Index into the map's sites (the city or the island district). */
  site: number;
  /** A station every `step` m along the waterline. */
  stations: BeachStation[];
  step: number;
  /** Station the pleasure pier goes out from (-1: none). */
  pier: number;
  /** Pier length out to sea (m). */
  pierLen: number;
}

export interface Lighthouse {
  x: number;
  y: number;
  z: number;
  /** Yaw facing out to sea. */
  rot: number;
  /** Tower height. */
  h: number;
  seed: number;
  islet: boolean;
}

export interface BeachCtx {
  map: TerrainMap;
  rng: RNG;
  roads: { ax: number; az: number; bx: number; bz: number; hw: number }[];
  lots: { plan: { w: number; d: number }; matrix: { elements: ArrayLike<number> } }[];
  pads: { pts: P2[] }[];
  portLand: PortLand[];
  railway: Railway | null;
  motorway: Motorway | null;
  labels: { text: string; sub: string; x: number; y: number; z: number; kind: 'site' | 'landmark' | 'district' }[];
}

const STEP = 6;
const NAMES = ['Sunset Beach', 'Golden Sands', 'Palm Beach', 'Coral Bay', 'Seaview Beach', 'Silver Strand', 'Shell Beach', 'Sandy Cove'];

function distSeg(x: number, z: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const l = dx * dx + dz * dz;
  const t = l > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l)) : 0;
  return Math.hypot(x - ax - dx * t, z - az - dz * t);
}

/** Is (x, z) within `m` of anything built? (A spatial hash over roads, lots, pads and the rest.) */
function builtIndex(c: BeachCtx): (x: number, z: number, m: number) => boolean {
  const C = 60;
  const R = 20; // largest margin asked for
  type Item = (x: number, z: number, m: number) => boolean;
  const hash = new Map<number, Item[]>();
  const key = (i: number, j: number) => i * 100003 + j;
  const add = (x0: number, z0: number, x1: number, z1: number, f: Item) => {
    for (let i = Math.floor((x0 - R) / C); i <= Math.floor((x1 + R) / C); i++) {
      for (let j = Math.floor((z0 - R) / C); j <= Math.floor((z1 + R) / C); j++) {
        const k = key(i, j);
        const l = hash.get(k);
        if (l) l.push(f);
        else hash.set(k, [f]);
      }
    }
  };
  const seg = (ax: number, az: number, bx: number, bz: number, hw: number) =>
    add(Math.min(ax, bx) - hw, Math.min(az, bz) - hw, Math.max(ax, bx) + hw, Math.max(az, bz) + hw, (x, z, m) => distSeg(x, z, ax, az, bx, bz) < hw + m);
  for (const r of c.roads) seg(r.ax, r.az, r.bx, r.bz, r.hw + 3);
  for (const l of c.lots) {
    const e = l.matrix.elements;
    // Local x = (p - o) . (e0, e2), local z = (p - o) . (e8, e10).
    const ox = e[12];
    const oz = e[14];
    const { w, d } = l.plan;
    const cs = [[0, 0], [w, 0], [w, d], [0, d]].map(([a, b]) => [ox + e[0] * a + e[8] * b, oz + e[2] * a + e[10] * b]);
    add(Math.min(...cs.map((p) => p[0])), Math.min(...cs.map((p) => p[1])), Math.max(...cs.map((p) => p[0])), Math.max(...cs.map((p) => p[1])), (x, z, m) => {
      const lx = (x - ox) * e[0] + (z - oz) * e[2];
      const lz = (x - ox) * e[8] + (z - oz) * e[10];
      return lx > -m && lx < w + m && lz > -m && lz < d + m;
    });
  }
  for (const p of c.pads) {
    const xs = p.pts.map((q) => q[0]);
    const zs = p.pts.map((q) => q[1]);
    add(Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs), (x, z, m) => {
      if (inPoly(x, z, p.pts)) return true;
      for (let i = 0; i < p.pts.length; i++) {
        const a = p.pts[i];
        const b = p.pts[(i + 1) % p.pts.length];
        if (distSeg(x, z, a[0], a[1], b[0], b[1]) < m) return true;
      }
      return false;
    });
  }
  for (const l of c.map.links) {
    for (let i = 0; i + 1 < l.pts.length; i++) seg(l.pts[i].x, l.pts[i].z, l.pts[i + 1].x, l.pts[i + 1].z, l.width / 2 + (l.kind === 'bridge' ? 14 : 4));
  }
  if (c.railway) {
    const L = c.railway.line;
    for (let i = 0; i + 1 < L.length; i++) seg(L[i].x, L[i].z, L[i + 1].x, L[i + 1].z, c.railway.gap[i] + 5);
  }
  if (c.motorway) {
    const P = c.motorway.pts;
    for (let i = 0; i + 1 < P.length; i++) seg(P[i].x, P[i].z, P[i + 1].x, P[i + 1].z, 18);
  }
  // The port: well clear of the quays and ships.
  const portR: [number, number, number][] = c.portLand.map((p) => [p.x, p.z, p.len / 2 + p.w + 60]);
  return (x, z, m) => {
    for (const [px, pz, r] of portR) if (Math.hypot(x - px, z - pz) < r + m) return true;
    for (const s of c.map.sites) if (s.kind === 'airport' && Math.hypot(x - s.x, z - s.z) < s.r * 1.2 + m) return true;
    const l = hash.get(key(Math.floor(x / C), Math.floor(z / C)));
    if (!l) return false;
    for (const f of l) if (f(x, z, m)) return true;
    return false;
  };
}

const sampleIdx = (map: TerrainMap, x: number, z: number) => {
  const i = Math.max(0, Math.min(map.res - 1, Math.round((x + map.size / 2) / map.cell)));
  const j = Math.max(0, Math.min(map.res - 1, Math.round((z + map.size / 2) / map.cell)));
  return j * map.res + i;
};
const isSea = (map: TerrainMap, x: number, z: number) => map.water[sampleIdx(map, x, z)] === 1 || heightAt(map, x, z) < -0.05;
const inMap = (map: TerrainMap, x: number, z: number, m = 60) => Math.abs(x) < map.size / 2 - m && Math.abs(z) < map.size / 2 - m;

export function planBeaches(c: BeachCtx): { beaches: Beach[]; lighthouses: Lighthouse[] } {
  const { map, rng } = c;
  const built = builtIndex(c);
  const cityIdx = map.sites.findIndex((s) => s.kind === 'city');
  if (cityIdx < 0) return { beaches: [], lighthouses: [] };
  const city = map.sites[cityIdx];
  const R = city.r;
  const v: P2 = [map.seaDir[0], map.seaDir[1]];
  const along: P2 = [-v[1], v[0]];

  // ---- Lighthouses first (the beaches keep clear of them).
  const lighthouses: Lighthouse[] = [];
  const seaFrac = (x: number, z: number) => {
    let n = 0;
    let s = 0;
    for (const r of [70, 150]) {
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2;
        n++;
        if (isSea(map, x + DM.cos(a) * r, z + DM.sin(a) * r)) s++;
      }
    }
    return s / n;
  };
  {
    let best: { x: number; z: number; s: number } | null = null;
    const res = map.res;
    for (let j = 2; j < res - 2; j += 2) {
      for (let i = 2; i < res - 2; i += 2) {
        const k = j * res + i;
        if (map.water[k] !== 0) continue;
        const h = map.heights[k];
        if (h < 0.8 || h > 30) continue;
        const x = i * map.cell - map.size / 2;
        const z = j * map.cell - map.size / 2;
        const d = Math.hypot(x - city.x, z - city.z);
        if (d < R * 0.85 || d > R * 3.2 || !inMap(map, x, z, 200)) continue;
        if (map.islands.some((il) => Math.hypot(x - il.x, z - il.z) < il.r * 1.6)) continue;
        // On the shore: sea within 30 m.
        if (![0, 1, 2, 3, 4, 5, 6, 7].some((q) => isSea(map, x + DM.cos(q * 0.785398) * 30, z + DM.sin(q * 0.785398) * 30))) continue;
        if (slopeAt(map, x, z) > 0.3 || built(x, z, 16)) continue;
        const s = seaFrac(x, z) - d / (R * 12);
        if (!best || s > best.s) best = { x, z, s };
      }
    }
    if (best && best.s > 0.42) lighthouses.push(lighthouseAt(map, best.x, best.z, rng, false));
    // The nearest wild islet: on its highest gentle ground.
    const islets = map.islands.filter((i) => !i.district).sort((a, b) => Math.hypot(a.x - city.x, a.z - city.z) - Math.hypot(b.x - city.x, b.z - city.z));
    for (const isl of islets.slice(0, 1)) {
      let top: { x: number; z: number; h: number } | null = null;
      for (let r = 0; r < isl.r; r += 8) {
        for (let k = 0; k < 24; k++) {
          const a = (k / 24) * Math.PI * 2;
          const x = isl.x + DM.cos(a) * r;
          const z = isl.z + DM.sin(a) * r;
          const h = heightAt(map, x, z);
          if (h < 1.5 || slopeAt(map, x, z) > 0.35) continue;
          if (!top || h > top.h) top = { x, z, h };
        }
      }
      if (top) lighthouses.push(lighthouseAt(map, top.x, top.z, rng, true));
    }
    // Their ground: no trees round them.
    if (lighthouses.length) {
      const T = map.trees;
      const keep: number[] = [];
      for (let i = 0; i + 4 < T.length; i += 5) {
        if (lighthouses.some((l) => Math.hypot(T[i] - l.x, T[i + 2] - l.z) < 16)) continue;
        keep.push(T[i], T[i + 1], T[i + 2], T[i + 3], T[i + 4]);
      }
      map.trees = Float32Array.from(keep);
    }
  }
  const nearLighthouse = (x: number, z: number) => lighthouses.some((l) => Math.hypot(x - l.x, z - l.z) < 45);

  // ---- Beaches.
  /** Waterline along a ray (first sea after at least 30 m of land), or null. */
  const waterline = (ox: number, oz: number, dx: number, dz: number, from: number, to: number): P2 | null => {
    let land = 0;
    let prev: P2 | null = null;
    for (let w = from; w <= to; w += 3) {
      const x = ox + dx * w;
      const z = oz + dz * w;
      if (!inMap(map, x, z)) return null;
      if (isSea(map, x, z)) {
        if (land >= 30 && prev) {
          // Refine: the zero crossing between the last land point and this one.
          let a = w - 3;
          let b = w;
          for (let it = 0; it < 6; it++) {
            const m = (a + b) / 2;
            if (isSea(map, ox + dx * m, oz + dz * m)) b = m;
            else a = m;
          }
          return [ox + dx * a, oz + dz * a];
        }
        land = 0;
      } else land += 3;
      prev = [x, z];
    }
    return null;
  };

  type Raw = { x: number; z: number; ok: boolean };
  const runsFrom = (raw: (P2 | null)[], seaward: (p: P2) => P2, maxDist: (p: P2) => boolean): BeachStation[][] => {
    // Smooth the waterline (within continuous stretches), then take the normals and the sand depth.
    const pts: (Raw | null)[] = raw.map((p) => (p && maxDist(p) ? { x: p[0], z: p[1], ok: true } : null));
    for (let it = 0; it < 3; it++) {
      const nx = pts.map((p, i) => {
        const a = pts[i - 1];
        const b = pts[i + 1];
        if (!p || !a || !b || Math.hypot(a.x - p.x, a.z - p.z) > 20 || Math.hypot(b.x - p.x, b.z - p.z) > 20) return p;
        return { x: (a.x + p.x * 2 + b.x) / 4, z: (a.z + p.z * 2 + b.z) / 4, ok: true };
      });
      for (let i = 0; i < pts.length; i++) pts[i] = nx[i];
    }
    const st: (BeachStation | null)[] = pts.map((p, i) => {
      if (!p) return null;
      const a = pts[i - 1] ?? p;
      const b = pts[i + 1] ?? p;
      let tx = b.x - a.x;
      let tz = b.z - a.z;
      const tl = Math.hypot(tx, tz);
      if (tl < 1e-6) return null;
      tx /= tl;
      tz /= tl;
      let n: P2 = [tz, -tx];
      const sw = seaward([p.x, p.z]);
      if (n[0] * sw[0] + n[1] * sw[1] < 0) n = [-n[0], -n[1]];
      // The waterline itself must be clear of the port, bridges and the like.
      if (built(p.x, p.z, 6) || nearLighthouse(p.x, p.z)) return null;
      let depth = 0;
      for (let d = 2; d <= 170; d += 2) {
        const x = p.x - n[0] * d;
        const z = p.z - n[1] * d;
        // (The first few metres may still read as sea on the sample grid.)
        if (d > 8 && (isSea(map, x, z) || slopeAt(map, x, z) > 0.22)) break;
        if (map.water[sampleIdx(map, x, z)] === 2 || heightAt(map, x, z) > 3.6 || built(x, z, 2) || nearLighthouse(x, z)) break;
        depth = d;
      }
      return depth >= 26 ? { x: p.x, z: p.z, nx: n[0], nz: n[1], depth } : null;
    });
    const runs: BeachStation[][] = [];
    let cur: BeachStation[] = [];
    // Runs of stations; a lone missing station (or two) doesn't break one.
    let missed = 0;
    for (const s of st) {
      const prev = cur[cur.length - 1];
      if (!s) {
        if (++missed > 2 && cur.length) {
          runs.push(cur);
          cur = [];
        }
        continue;
      }
      if (!prev || Math.hypot(s.x - prev.x, s.z - prev.z) < 30 * (1 + missed)) cur.push(s);
      else {
        if (cur.length) runs.push(cur);
        cur = [s];
      }
      missed = 0;
    }
    if (cur.length) runs.push(cur);
    return runs.map(resample).filter((r) => r.length * STEP >= 150);
  };

  const beaches: Beach[] = [];
  const names = NAMES.slice();
  for (let i = names.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    [names[i], names[j]] = [names[j], names[i]];
  }
  // The city's coast: rays parallel to the sea direction.
  {
    const raw: (P2 | null)[] = [];
    for (let u = -R * 2.4; u <= R * 2.4; u += 8) raw.push(waterline(city.x + along[0] * u, city.z + along[1] * u, v[0], v[1], -R * 1.2, R * 2.6));
    const runs = runsFrom(raw, () => v, (p) => Math.hypot(p[0] - city.x, p[1] - city.z) < R * 1.9);
    runs.sort((a, b) => b.length - a.length);
    let total = 0;
    for (const r of runs) {
      if (beaches.length >= 4 || total > 3600) break;
      total += r.length * STEP;
      beaches.push({ name: names[beaches.length % names.length], site: cityIdx, stations: r, step: STEP, pier: -1, pierLen: 0 });
    }
  }
  // The island district's beach ring: rays out from its centre.
  const islIdx = map.sites.findIndex((s) => s.kind === 'island');
  const isl = map.islands.find((i) => i.district);
  if (islIdx >= 0 && isl) {
    const raw: (P2 | null)[] = [];
    // Start opposite the bridge, so the run breaks where the bridge lands.
    const br = map.links.find((l) => l.kind === 'bridge');
    const end = br ? br.pts[br.pts.length - 1] : { x: isl.x - v[0], z: isl.z - v[1] };
    const a0 = DM.atan2(end.z - isl.z, end.x - isl.x) + Math.PI;
    const n = Math.max(48, Math.round((Math.PI * 2 * isl.r) / 8));
    for (let k = 0; k < n; k++) {
      const a = a0 + (k / n) * Math.PI * 2;
      raw.push(waterline(isl.x, isl.z, DM.cos(a), DM.sin(a), 0, isl.r * 1.7));
    }
    const runs = runsFrom(raw, (p) => {
      const l = Math.hypot(p[0] - isl.x, p[1] - isl.z) || 1;
      return [(p[0] - isl.x) / l, (p[1] - isl.z) / l];
    }, () => true);
    runs.sort((a, b) => b.length - a.length);
    for (const r of runs.slice(0, 2)) beaches.push({ name: 'Lagoon Beach', site: islIdx, stations: r, step: STEP, pier: -1, pierLen: 0 });
  }

  // ---- The pleasure pier: off the middle of the longest city beach, where the sea in front is open.
  const main = beaches.filter((b) => b.site === cityIdx).sort((a, b) => b.stations.length - a.stations.length)[0];
  if (main && main.stations.length * STEP >= 300) {
    const S = main.stations;
    const len = 150 + rng.range(0, 50);
    let best = -1;
    let bestScore = -Infinity;
    for (let i = Math.floor(S.length * 0.25); i < S.length * 0.75; i++) {
      const s = S[i];
      let ok = true;
      for (let d = 0; d <= len + 40 && ok; d += 6) {
        for (const w of [-24, 0, 24]) {
          const x = s.x + s.nx * d - s.nz * w;
          const z = s.z + s.nz * d + s.nx * w;
          if (!isSea(map, x, z) || built(x, z, 10)) ok = false;
        }
      }
      if (!ok) continue;
      const score = s.depth - Math.abs(i - S.length / 2) * 0.3;
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
    if (best >= 0) {
      main.pier = best;
      main.pierLen = len;
    }
  }

  // Labels.
  for (const b of beaches) {
    const s = b.stations[Math.floor(b.stations.length / 2)];
    const d = s.depth * 0.4;
    if (!c.labels.some((l) => l.text === b.name)) c.labels.push({ text: b.name, sub: '', x: s.x - s.nx * d, y: 60, z: s.z - s.nz * d, kind: 'landmark' });
  }
  for (const l of lighthouses) c.labels.push({ text: 'Lighthouse', sub: '', x: l.x, y: l.y + l.h + 30, z: l.z, kind: 'landmark' });
  return { beaches, lighthouses };
}

/** A run of stations resampled to one every STEP m along the waterline. */
function resample(run: BeachStation[]): BeachStation[] {
  if (run.length < 2) return [];
  const cum = [0];
  for (let i = 1; i < run.length; i++) cum.push(cum[i - 1] + Math.hypot(run[i].x - run[i - 1].x, run[i].z - run[i - 1].z));
  const L = cum[cum.length - 1];
  const out: BeachStation[] = [];
  let j = 0;
  for (let s = 0; s <= L; s += STEP) {
    while (j + 1 < run.length - 1 && cum[j + 1] < s) j++;
    const a = run[j];
    const b = run[j + 1];
    const f = Math.max(0, Math.min(1, (s - cum[j]) / Math.max(1e-6, cum[j + 1] - cum[j])));
    const nx = a.nx + (b.nx - a.nx) * f;
    const nz = a.nz + (b.nz - a.nz) * f;
    const nl = Math.hypot(nx, nz) || 1;
    out.push({ x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f, nx: nx / nl, nz: nz / nl, depth: Math.min(a.depth, b.depth) });
  }
  // The sand depth changes smoothly (a lone shallow station shouldn't notch the boardwalk).
  for (let it = 0; it < 2; it++) for (let i = 1; i < out.length - 1; i++) out[i].depth = Math.min(out[i].depth, (out[i - 1].depth + out[i].depth * 2 + out[i + 1].depth) / 4 + 4);
  return out;
}

function lighthouseAt(map: TerrainMap, x: number, z: number, rng: RNG, islet: boolean): Lighthouse {
  // Face the open sea: the direction with the most water.
  let best = 0;
  let bestN = -1;
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2;
    let n = 0;
    for (const r of [60, 120, 200]) if (isSea(map, x + DM.cos(a) * r, z + DM.sin(a) * r)) n++;
    if (n > bestN) {
      bestN = n;
      best = a;
    }
  }
  return { x, y: heightAt(map, x, z), z, rot: best, h: rng.range(26, 36), seed: rng.int(1, 1 << 30), islet };
}
