/**
 * The railway outside the city: from where the city's line leaves the street network, past a station
 * at each town, then off the map edge on the landward side (towards "the rest of the country").
 *
 *   route    - A* on a 24 m grid over the terrain: water, towns, the island, the airport and the city
 *              are off limits, slopes and mountains cost extra, farmland a little
 *   shape    - Chaikin smoothing, resampled every 10 m, then relaxed so curves are gentle
 *   profile  - the ground averaged over ~250 m, then clamped to a 2.5 % ruling grade; it meets the
 *              highways it crosses at their level (level crossings)
 *   terrain  - cut and fill under the line with banks, trees cleared
 *   stations - a platform and station building beside the line at each town, a road into the town
 *
 * Also assembles the whole line for the trains: island end of the bridge -> city -> regional -> horizon.
 */
import { heightAt, inPolygon, type LinkPoint, type Site, type TerrainMap } from '../terrain/generate';
import { smoothstep } from '../terrain/noise';
import type { RNG } from '../core/rng';
import type { P2 } from './graph';
import type { CityLabel, Road, RoadNode } from './layout';

export interface RailPt {
  x: number;
  /** Rail top. */
  y: number;
  z: number;
}
export interface Station {
  x: number;
  z: number;
  /** Track level at the platform. */
  y: number;
  /** Unit tangent of the track and the unit normal towards the station building. */
  t: P2;
  n: P2;
  name: string;
}
export interface Railway {
  /** Regional track (rail-top heights), from the city exit to beyond the map edge. */
  regional: RailPt[];
  /** The whole line for trains, rail-top heights. */
  line: RailPt[];
  stations: Station[];
  /** Level crossings on the regional line (with highways): position, track tangent. */
  crossings: { x: number; z: number; y: number; t: P2 }[];
}

const CELL = 24;
const RAIL_TOP = 0.5;

export function routeRailway(
  map: TerrainMap,
  rng: RNG,
  ends: { a: { x: number; z: number; y: number }; b: { x: number; z: number; y: number } },
  railCity: P2[],
  bridge: { pts: LinkPoint[] } | null,
  labels: CityLabel[],
  roads: Road[],
  nodes: RoadNode[],
): Railway | null {
  const half = map.size / 2;
  const n = Math.floor(map.size / CELL);
  const city = map.sites.find((s) => s.kind === 'city')!;
  const start: P2 = [ends.b.x, ends.b.z];
  const scaled = (s: Site, k: number) => s.outline.map(([x, z]) => [s.x + (x - s.x) * k, s.z + (z - s.z) * k] as [number, number]);
  const blockers = map.sites.filter((s) => s.kind !== 'farm').map((s) => ({ s, poly: scaled(s, s.kind === 'city' ? 1.0 : s.kind === 'airport' ? 1.05 : 1.12) }));

  // ---- cost grid
  const cost = new Float32Array(n * n);
  const cx = (i: number) => -half + (i + 0.5) * CELL;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = cx(i);
      const z = cx(j);
      const k = j * n + i;
      const h = heightAt(map, x, z);
      const wi = Math.round((x + half) / map.cell);
      const wj = Math.round((z + half) / map.cell);
      const water = map.water[Math.min(map.res - 1, wj) * map.res + Math.min(map.res - 1, wi)];
      if (i < 1 || j < 1 || i > n - 2 || j > n - 2 || h < 1.2 || water) {
        cost[k] = Infinity;
        continue;
      }
      let c = 1;
      const near = Math.hypot(x - start[0], z - start[1]) < 140;
      for (const b of blockers) {
        if (b.s.kind === 'city' && near) continue;
        if (inPolygon(x, z, b.poly)) {
          c = Infinity;
          break;
        }
      }
      if (c === Infinity) {
        cost[k] = c;
        continue;
      }
      const e = CELL;
      const sx = (heightAt(map, x + e, z) - heightAt(map, x - e, z)) / (2 * e);
      const sz = (heightAt(map, x, z + e) - heightAt(map, x, z - e)) / (2 * e);
      c += Math.hypot(sx, sz) * 30;
      for (const m of map.mountains) if (Math.hypot(m.x - x, m.z - z) < m.r * 1.1) c += 4;
      if (map.sites.some((s) => s.kind === 'farm' && inPolygon(x, z, s.outline))) c += 0.3;
      cost[k] = c;
    }
  }
  const cellOf = (p: P2): [number, number] => [Math.max(0, Math.min(n - 1, Math.floor((p[0] + half) / CELL))), Math.max(0, Math.min(n - 1, Math.floor((p[1] + half) / CELL)))];
  // Make sure a waypoint's own cell is passable (they sit next to blocked areas).
  const open = (p: P2) => {
    const [i, j] = cellOf(p);
    if (!Number.isFinite(cost[j * n + i])) cost[j * n + i] = 1.5;
  };

  // ---- waypoints: the city exit, one station beside each town (nearest first), the map edge
  const towns = map.sites.filter((s) => s.kind === 'town');
  const order: Site[] = [];
  let at = start;
  const left = towns.slice();
  while (left.length) {
    left.sort((p, q) => Math.hypot(p.x - at[0], p.z - at[1]) - Math.hypot(q.x - at[0], q.z - at[1]));
    const t = left.shift()!;
    order.push(t);
    at = [t.x, t.z];
  }
  // Exit: from the last stop, away from the city and the sea, to the first dry map-edge point.
  const last: P2 = order.length ? [order[order.length - 1].x, order[order.length - 1].z] : start;
  let dOut = norm([last[0] - city.x - map.seaDir[0] * 800, last[1] - city.z - map.seaDir[1] * 800]);
  let exit: P2 | null = null;
  for (const turn of [0, 0.35, -0.35, 0.7, -0.7, 1.05, -1.05, 1.4, -1.4]) {
    const d: P2 = [dOut[0] * Math.cos(turn) - dOut[1] * Math.sin(turn), dOut[0] * Math.sin(turn) + dOut[1] * Math.cos(turn)];
    // Ray to the border (40 m in).
    const tx = d[0] > 0 ? (half - 40 - last[0]) / d[0] : d[0] < 0 ? (-half + 40 - last[0]) / d[0] : Infinity;
    const tz = d[1] > 0 ? (half - 40 - last[1]) / d[1] : d[1] < 0 ? (-half + 40 - last[1]) / d[1] : Infinity;
    const tt = Math.min(tx, tz);
    const p: P2 = [last[0] + d[0] * tt, last[1] + d[1] * tt];
    const [i, j] = cellOf(p);
    if (heightAt(map, p[0], p[1]) > 3 && Number.isFinite(cost[j * n + i] ?? Infinity)) {
      exit = p;
      dOut = d;
      break;
    }
  }

  // Stations: on each town's outline, facing the way the line comes in and goes on.
  const wps: { p: P2; town?: Site }[] = [{ p: start }];
  order.forEach((t, k) => {
    const prev = wps[wps.length - 1].p;
    const next: P2 = k + 1 < order.length ? [order[k + 1].x, order[k + 1].z] : exit ?? [t.x + dOut[0] * 500, t.z + dOut[1] * 500];
    let d = norm([norm([prev[0] - t.x, prev[1] - t.z])[0] + norm([next[0] - t.x, next[1] - t.z])[0], norm([prev[0] - t.x, prev[1] - t.z])[1] + norm([next[0] - t.x, next[1] - t.z])[1]]);
    if (!Number.isFinite(d[0]) || Math.hypot(d[0], d[1]) < 0.5) d = norm([-(next[1] - prev[1]), next[0] - prev[0]]);
    // Just outside the blocked ring round the town.
    let r = t.r * 1.2 + 30;
    for (const [x, z] of t.outline) r = Math.max(r, Math.hypot(x - t.x, z - t.z) * 1.12 + 26);
    const p: P2 = [t.x + d[0] * r, t.z + d[1] * r];
    open(p);
    wps.push({ p, town: t });
  });
  if (exit) wps.push({ p: exit });
  if (wps.length < 2) return null;

  // ---- A* per leg
  let path: P2[] = [];
  const kept: { p: P2; town?: Site }[] = [wps[0]];
  for (let w = 1; w < wps.length; w++) {
    const leg = astar(cost, n, cellOf(kept[kept.length - 1].p), cellOf(wps[w].p));
    if (!leg) continue; // unreachable: skip this stop
    const pts = leg.map(([i, j]) => [cx(i), cx(j)] as P2);
    pts[0] = kept[kept.length - 1].p;
    pts[pts.length - 1] = wps[w].p;
    path = path.length ? [...path, ...pts.slice(1)] : pts;
    kept.push(wps[w]);
  }
  if (path.length < 3) return null;
  path = smoothPath(path, kept.map((k) => k.p));
  // Straight through the stations (the platforms are straight): +-70 m round each, eased in and out.
  for (const k of kept) {
    if (!k.town) continue;
    let bi = 0;
    let bd = Infinity;
    path.forEach((p, i) => {
      const d = Math.hypot(p[0] - k.p[0], p[1] - k.p[1]);
      if (d < bd) {
        bd = d;
        bi = i;
      }
    });
    if (bi < 9 || bi > path.length - 10) continue;
    const t = norm([path[bi + 8][0] - path[bi - 8][0], path[bi + 8][1] - path[bi - 8][1]]);
    const o = path[bi];
    const W = 9;
    const next = path.map((p) => p);
    for (let q = -W; q <= W; q++) {
      const i = bi + q;
      const along = (path[i][0] - o[0]) * t[0] + (path[i][1] - o[1]) * t[1];
      const on: P2 = [o[0] + t[0] * along, o[1] + t[1] * along];
      const w = smoothstep(W, W - 3, Math.abs(q));
      next[i] = lerp(path[i], on, w);
    }
    path = next;
  }

  // Beyond the map edge: straight on into the haze for 1.8 km.
  const lastP = path[path.length - 1];
  const lastD = norm([lastP[0] - path[path.length - 6][0], lastP[1] - path[path.length - 6][1]]);
  const outside = !!exit;
  if (outside) for (let s = 10; s <= 1800; s += 10) path.push([lastP[0] + lastD[0] * s, lastP[1] + lastD[1] * s]);

  // ---- height profile
  const inMap = (p: P2) => Math.abs(p[0]) < half - 2 && Math.abs(p[1]) < half - 2;
  const ground = path.map((p) => (inMap(p) ? heightAt(map, p[0], p[1]) : horizonAt(map, p[0], p[1])));
  let y = ground.map((_, i) => {
    let s = 0;
    let c = 0;
    for (let k = Math.max(0, i - 12); k <= Math.min(ground.length - 1, i + 12); k++) {
      s += ground[k];
      c++;
    }
    return Math.max(2, s / c);
  });
  // Pinned levels: the city exit, and each highway the line crosses (level crossings).
  const pins = new Map<number, number>([[0, ends.b.y]]);
  const crossings: Railway['crossings'] = [];
  for (const l of map.links) {
    if (l.kind !== 'highway') continue;
    for (let i = 0; i + 1 < path.length; i++) {
      for (let k = 0; k + 1 < l.pts.length; k++) {
        const t = segX(path[i], path[i + 1], [l.pts[k].x, l.pts[k].z], [l.pts[k + 1].x, l.pts[k + 1].z]);
        if (!t) continue;
        const hy = l.pts[k].y + (l.pts[k + 1].y - l.pts[k].y) * t[1];
        const q = t[0] < 0.5 ? i : i + 1;
        // A short level stretch through the crossing.
        for (let d = -1; d <= 1; d++) if (q + d > 0 && q + d < path.length) pins.set(q + d, hy);
        const p = lerp(path[i], path[i + 1], t[0]);
        crossings.push({ x: p[0], z: p[1], y: hy, t: norm([path[i + 1][0] - path[i][0], path[i + 1][1] - path[i][1]]) });
      }
    }
  }
  // Ruling grade 2 %: clamp forwards and backwards, re-applying the pins, until it settles.
  const dz = 0.02 * 10;
  for (let pass = 0; pass < 12; pass++) {
    for (const [i, v] of pins) y[i] = v;
    for (let i = 1; i < y.length; i++) if (!pins.has(i)) y[i] = Math.min(y[i - 1] + dz, Math.max(y[i - 1] - dz, y[i]));
    for (let i = y.length - 2; i >= 0; i--) if (!pins.has(i)) y[i] = Math.min(y[i + 1] + dz, Math.max(y[i + 1] - dz, y[i]));
  }
  for (const [i, v] of pins) y[i] = v;

  // ---- terrain: cut and fill under the line, banks out to the ground; trees cleared
  gradeRail(map, path, y);
  const T = map.trees;
  const keep: number[] = [];
  for (let q = 0; q < T.length; q += 5) {
    let near = false;
    for (let i = 0; i < path.length && !near; i += 2) if (Math.abs(T[q] - path[i][0]) < 14 && Math.abs(T[q + 2] - path[i][1]) < 14) near = true;
    if (!near) keep.push(T[q], T[q + 1], T[q + 2], T[q + 3], T[q + 4]);
  }
  map.trees = new Float32Array(keep);

  const regional: RailPt[] = path.map((p, i) => ({ x: p[0], y: y[i] + RAIL_TOP, z: p[1] }));

  // ---- stations beside the towns, with a road into each town
  const stations: Station[] = [];
  for (const k of kept) {
    if (!k.town) continue;
    let bi = 0;
    let bd = Infinity;
    path.forEach((p, i) => {
      const d = Math.hypot(p[0] - k.p[0], p[1] - k.p[1]);
      if (d < bd) {
        bd = d;
        bi = i;
      }
    });
    const i0 = Math.max(0, bi - 3);
    const i1 = Math.min(path.length - 1, bi + 3);
    const t = norm([path[i1][0] - path[i0][0], path[i1][1] - path[i0][1]]);
    let nrm: P2 = [-t[1], t[0]];
    if (nrm[0] * (k.town.x - path[bi][0]) + nrm[1] * (k.town.z - path[bi][1]) < 0) nrm = [-nrm[0], -nrm[1]];
    const st: Station = { x: path[bi][0], z: path[bi][1], y: y[bi], t, n: nrm, name: `${k.town.name} Station` };
    stations.push(st);
    labels.push({ text: st.name, sub: '', x: st.x + nrm[0] * 12, y: st.y + 30, z: st.z + nrm[1] * 12, kind: 'landmark' });
    // Forecourt pad flattening and the access road to the nearest junction in the town.
    const fc: P2 = [st.x + nrm[0] * 24, st.z + nrm[1] * 24];
    let best: RoadNode | null = null;
    let bn = Infinity;
    for (const nd of nodes) {
      if (!inPolygon(nd.x, nd.z, scaled(k.town, 1.15))) continue;
      const d = Math.hypot(nd.x - fc[0], nd.z - fc[1]);
      if (d < bn) {
        bn = d;
        best = nd;
      }
    }
    if (best && bn < 500) {
      const steps = Math.max(1, Math.round(bn / 30));
      let prev = { x: fc[0], z: fc[1], y: st.y };
      const pts: LinkPoint[] = [prev];
      for (let s = 1; s <= steps; s++) {
        const f = s / steps;
        const p = { x: fc[0] + (best.x - fc[0]) * f, z: fc[1] + (best.z - fc[1]) * f, y: s === steps ? best.y : Math.max(1.8, heightAt(map, fc[0] + (best.x - fc[0]) * f, fc[1] + (best.z - fc[1]) * f)) };
        roads.push({ ax: prev.x, az: prev.z, ay: prev.y, bx: p.x, bz: p.z, by: p.y, hw: 4, arterial: false });
        pts.push(p);
        prev = p;
      }
      gradeLine(map, pts, 9);
    }
  }

  // ---- the whole line for trains
  const line: RailPt[] = [];
  if (bridge) {
    const B = bridge.pts;
    for (let i = B.length - 1; i >= 0; i--) {
      const a = B[Math.max(0, i - 1)];
      const b = B[Math.min(B.length - 1, i + 1)];
      const d = norm([b.x - a.x, b.z - a.z]);
      line.push({ x: B[i].x + d[1] * 4.6, y: B[i].y + 0.39, z: B[i].z - d[0] * 4.6 });
    }
  }
  // City section: the planned line between where it joins and leaves the network.
  const proj = (p: { x: number; z: number }) => {
    let bi = 0;
    let bd = Infinity;
    railCity.forEach((q, i) => {
      const d = Math.hypot(q[0] - p.x, q[1] - p.z);
      if (d < bd) {
        bd = d;
        bi = i;
      }
    });
    return bi;
  };
  const ia = proj(ends.a);
  const ib = proj(ends.b);
  line.push({ x: ends.a.x, y: ends.a.y + RAIL_TOP, z: ends.a.z });
  for (let i = ia + 1; i < ib; i++) {
    const [x, z] = railCity[i];
    line.push({ x, y: Math.max(1.6, heightAt(map, x, z)) + RAIL_TOP, z });
  }
  for (const p of regional) line.push(p);
  void rng;
  return { regional, line: densify(line, 8), stations, crossings };
}

// ---------------------------------------------------------------- helpers

function norm(v: P2): P2 {
  const l = Math.hypot(v[0], v[1]) || 1;
  return [v[0] / l, v[1] / l];
}
const lerp = (a: P2, b: P2, t: number): P2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

function segX(a: P2, b: P2, c: P2, d: P2): [number, number] | null {
  const rx = b[0] - a[0];
  const rz = b[1] - a[1];
  const sx = d[0] - c[0];
  const sz = d[1] - c[1];
  const den = rx * sz - rz * sx;
  if (Math.abs(den) < 1e-9) return null;
  const qx = c[0] - a[0];
  const qz = c[1] - a[1];
  const t = (qx * sz - qz * sx) / den;
  const u = (qx * rz - qz * rx) / den;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return [t, u];
}

/** 8-connected A* over the cost grid; returns the cell path or null. */
function astar(cost: Float32Array, n: number, s: [number, number], g: [number, number]): [number, number][] | null {
  const N = n * n;
  const gs = new Float32Array(N).fill(Infinity);
  const from = new Int32Array(N).fill(-1);
  const closed = new Uint8Array(N);
  const heap: number[] = [];
  const hf: number[] = [];
  const push = (k: number, f: number) => {
    heap.push(k);
    hf.push(f);
    let c = heap.length - 1;
    while (c > 0) {
      const p = (c - 1) >> 1;
      if (hf[p] <= hf[c]) break;
      [heap[p], heap[c]] = [heap[c], heap[p]];
      [hf[p], hf[c]] = [hf[c], hf[p]];
      c = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    const lk = heap.pop()!;
    const lf = hf.pop()!;
    if (heap.length) {
      heap[0] = lk;
      hf[0] = lf;
      let c = 0;
      for (;;) {
        const l = 2 * c + 1;
        const r = l + 1;
        let m = c;
        if (l < heap.length && hf[l] < hf[m]) m = l;
        if (r < heap.length && hf[r] < hf[m]) m = r;
        if (m === c) break;
        [heap[m], heap[c]] = [heap[c], heap[m]];
        [hf[m], hf[c]] = [hf[c], hf[m]];
        c = m;
      }
    }
    return top;
  };
  const sk = s[1] * n + s[0];
  const gk = g[1] * n + g[0];
  gs[sk] = 0;
  push(sk, 0);
  const h = (k: number) => Math.hypot((k % n) - g[0], Math.floor(k / n) - g[1]);
  while (heap.length) {
    const k = pop();
    if (closed[k]) continue;
    closed[k] = 1;
    if (k === gk) break;
    const i = k % n;
    const j = Math.floor(k / n);
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const a = i + di;
        const b = j + dj;
        if (a < 0 || b < 0 || a >= n || b >= n) continue;
        const nk = b * n + a;
        if (closed[nk] || !Number.isFinite(cost[nk])) continue;
        const c = gs[k] + Math.hypot(di, dj) * (cost[k] + cost[nk]) * 0.5;
        if (c < gs[nk]) {
          gs[nk] = c;
          from[nk] = k;
          push(nk, c + h(nk));
        }
      }
    }
  }
  if (!closed[gk]) return null;
  const out: [number, number][] = [];
  for (let k = gk; k >= 0; k = from[k]) {
    out.push([k % n, Math.floor(k / n)]);
    if (k === sk) break;
  }
  return out.reverse();
}

/** Chaikin x2, resample every 10 m, then relax (keeping the pinned waypoints in place). */
function smoothPath(p: P2[], pins: P2[]): P2[] {
  let pts = p;
  for (let it = 0; it < 2; it++) {
    const out: P2[] = [pts[0]];
    for (let i = 0; i + 1 < pts.length; i++) out.push(lerp(pts[i], pts[i + 1], 0.25), lerp(pts[i], pts[i + 1], 0.75));
    out.push(pts[pts.length - 1]);
    pts = out;
  }
  const res: P2[] = [pts[0]];
  let carry = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const L = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    let d = 10 - carry;
    while (d <= L) {
      res.push(lerp(pts[i], pts[i + 1], d / L));
      d += 10;
    }
    carry = L - (d - 10);
  }
  res.push(pts[pts.length - 1]);
  // Pin the stations: the nearest resampled point to each pin stays put.
  const pinned = new Set<number>([0, res.length - 1]);
  for (const q of pins) {
    let bi = 0;
    let bd = Infinity;
    res.forEach((r, i) => {
      const d = Math.hypot(r[0] - q[0], r[1] - q[1]);
      if (d < bd) {
        bd = d;
        bi = i;
      }
    });
    pinned.add(bi);
  }
  for (let it = 0; it < 6; it++) {
    for (let i = 1; i + 1 < res.length; i++) {
      if (pinned.has(i)) continue;
      res[i] = [(res[i - 1][0] + 2 * res[i][0] + res[i + 1][0]) / 4, (res[i - 1][1] + 2 * res[i][1] + res[i + 1][1]) / 4];
    }
  }
  return res;
}

/** The rendered horizon ring's height (bilinear over its size/16 lattice). */
function horizonAt(map: TerrainMap, x: number, z: number): number {
  const hc = map.size / 16;
  const fx = x / hc;
  const fz = z / hc;
  const a = Math.floor(fx);
  const b = Math.floor(fz);
  const tx = fx - a;
  const tz = fz - b;
  const H = (i: number, j: number) => map.horizon(i * hc, j * hc);
  return (H(a, b) * (1 - tx) + H(a + 1, b) * tx) * (1 - tz) + (H(a, b + 1) * (1 - tx) + H(a + 1, b + 1) * tx) * tz;
}

/** Cut and fill: under the track at its level, banks (about 1 in 2) easing back into the ground. */
function gradeRail(map: TerrainMap, path: P2[], y: number[]): void {
  const best = new Map<number, [number, number, number]>(); // cell -> [distance, track y, bank reach]
  const half = map.size / 2;
  path.forEach(([px, pz], i) => {
    if (Math.abs(px) > half || Math.abs(pz) > half) return;
    const g = heightAt(map, px, pz);
    const reach = 4.5 + Math.min(40, Math.abs(g - y[i]) * 2.2) + 4;
    const ir = Math.ceil(reach / map.cell);
    const ci = Math.round((px + half) / map.cell);
    const cj = Math.round((pz + half) / map.cell);
    for (let j = Math.max(0, cj - ir); j <= Math.min(map.res - 1, cj + ir); j++) {
      for (let k = Math.max(0, ci - ir); k <= Math.min(map.res - 1, ci + ir); k++) {
        const d = Math.hypot(-half + k * map.cell - px, -half + j * map.cell - pz);
        if (d > reach) continue;
        const key = j * map.res + k;
        const b = best.get(key);
        if (!b || d < b[0]) best.set(key, [d, y[i], reach]);
      }
    }
  });
  for (const [k, [d, ty, reach]] of best) {
    const target = ty - 0.45;
    map.heights[k] = target + (map.heights[k] - target) * smoothstep(3.4, reach, d);
  }
}

function gradeLine(map: TerrainMap, pts: LinkPoint[], width: number): void {
  const half = map.size / 2;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const L = Math.hypot(b.x - a.x, b.z - a.z);
    for (let s = 0; s <= L; s += 4) {
      const t = s / Math.max(1e-6, L);
      const px = a.x + (b.x - a.x) * t;
      const pz = a.z + (b.z - a.z) * t;
      const py = a.y + (b.y - a.y) * t;
      const reach = width / 2 + 8;
      const ir = Math.ceil(reach / map.cell);
      const ci = Math.round((px + half) / map.cell);
      const cj = Math.round((pz + half) / map.cell);
      for (let j = Math.max(0, cj - ir); j <= Math.min(map.res - 1, cj + ir); j++) {
        for (let k = Math.max(0, ci - ir); k <= Math.min(map.res - 1, ci + ir); k++) {
          const d = Math.hypot(-half + k * map.cell - px, -half + j * map.cell - pz);
          if (d > reach) continue;
          const key = j * map.res + k;
          map.heights[key] = py - 0.1 + (map.heights[key] - (py - 0.1)) * smoothstep(width / 2 + 0.5, reach, d);
        }
      }
    }
  }
}

/** Insert points so no step is longer than `step` metres. */
function densify(p: RailPt[], step: number): RailPt[] {
  const out: RailPt[] = [];
  for (let i = 0; i + 1 < p.length; i++) {
    const a = p[i];
    const b = p[i + 1];
    const L = Math.hypot(b.x - a.x, b.z - a.z);
    const n = Math.max(1, Math.ceil(L / step));
    for (let k = 0; k < n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n, z: a.z + ((b.z - a.z) * k) / n });
  }
  out.push(p[p.length - 1]);
  return out;
}
