/**
 * The railway: a double-track electrified line from the island (over the bridge) through the city on a
 * viaduct, out past a station at each town, then off the map edge on the landward side.
 *
 *   city     - the planned line through the city runs on a viaduct high enough to clear every street
 *              under it, so no street is cut and there are no level crossings
 *   route    - outside the city: A* on a 24 m grid over the terrain (water, towns, the island, the
 *              airport, the city and the power station are off limits; slopes and mountains cost extra)
 *   shape    - Chaikin smoothing, resampled every 10 m, then relaxed so curves are gentle
 *   profile  - the ground averaged over ~250 m, clamped to a 2 % ruling grade, lifted over every road
 *              and highway it crosses (rail overbridges) and level through the stations
 *   terrain  - cut and fill under the line where it runs on the ground (viaduct where it is high)
 *   stations - island platforms between the tracks (the tracks spread apart round them): the central
 *              station on the viaduct, and one beside each town with a footbridge and a road into town
 *
 * The whole line runs island end -> bridge -> city -> towns -> beyond the horizon.
 */
import { BRIDGE, heightAt, inPolygon, type Link, type LinkPoint, type Site, type TerrainMap } from '../terrain/generate';
import { smoothstep } from '../terrain/noise';
import type { P2 } from './graph';
import type { CityLabel, Road, RoadNode } from './layout';
import * as DM from '../core/dmath';

export interface RailPt {
  x: number;
  /** Rail top. */
  y: number;
  z: number;
}
export type RailDeck = 'bridge' | 'viaduct' | 'ground';
export interface Station {
  x: number;
  z: number;
  /** Track bed level at the platform. */
  y: number;
  /** Unit tangent of the track and the unit normal towards the station building. */
  t: P2;
  n: P2;
  name: string;
  /** Arc length along the line. */
  s: number;
  kind: 'central' | 'town';
}
export interface Railway {
  /** The whole line's centreline, rail-top heights, a point every ~8 m. */
  line: RailPt[];
  /** Per line point: arc length. */
  cum: number[];
  /** Per line point: half the distance between the two tracks (0 where they merge at the ends). */
  gap: number[];
  /** Per line point: what carries the track. */
  deck: RailDeck[];
  stations: Station[];
}

const CELL = 24;
export const RAIL_TOP = 0.5;
/** Track bed above the ground on the city viaduct, and above a road the line bridges over. */
const VIADUCT = 7.4;
const OVER_ROAD = 7.2;
/** Half the distance between the tracks; round an island platform. */
export const TRACK_HALF = BRIDGE.trackGap / 2;
export const PLATFORM_HALF = 5.4;
export const PLATFORM_LEN = 130;

export function routeRailway(
  map: TerrainMap,
  ends: { a: { x: number; z: number; y: number }; b: { x: number; z: number; y: number } },
  railCity: P2[],
  bridge: Link | null,
  labels: CityLabel[],
  roads: Road[],
  nodes: RoadNode[],
  central: P2 | null,
  avoid: P2[][],
): Railway | null {
  const half = map.size / 2;
  const n = Math.floor(map.size / CELL);
  const city = map.sites.find((s) => s.kind === 'city')!;
  const start: P2 = [ends.b.x, ends.b.z];
  const scaled = (s: Site, k: number) => s.outline.map(([x, z]) => [s.x + (x - s.x) * k, s.z + (z - s.z) * k] as [number, number]);
  const blockers = map.sites.filter((s) => s.kind !== 'farm').map((s) => ({ s, poly: scaled(s, s.kind === 'city' ? 1.0 : s.kind === 'airport' ? 1.05 : 1.12) }));
  const roadSegs = roads.filter((r) => !r.rail);

  // ---- the city section: the planned line from the waterfront (or the bridge) to where it leaves the network
  let ib = 0;
  let bd0 = Infinity;
  railCity.forEach((q, i) => {
    const d = Math.hypot(q[0] - ends.b.x, q[1] - ends.b.z);
    if (d < bd0) {
      bd0 = d;
      ib = i;
    }
  });
  const cityPts = resample([...railCity.slice(0, Math.max(1, ib)), [ends.b.x, ends.b.z]], 8);
  const cityCum = cumOf(cityPts);
  const cityY = cityPts.map(([x, z]) => Math.max(0.5, heightAt(map, x, z)) + VIADUCT);
  smoothArr(cityY, 8);
  // Every street under the line: the deck clears it.
  for (const c of crossingsOf(cityPts, roadSegs)) liftAround(cityY, cityCum, c.s, c.y + OVER_ROAD, 14);
  gradeUp(cityY, cityCum, 0.03);

  // ---- cost grid for the line outside the city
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
      if (c !== Infinity && avoid.some((p) => inPolyGrow(x, z, p, 30))) c = Infinity;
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
  // Running alongside a highway costs extra, so the line crosses highways squarely instead of following them.
  {
    const near = new Uint8Array(n * n);
    for (const l of map.links) {
      if (l.kind === 'bridge') continue;
      for (const p of l.pts) {
        const [ci, cj] = cellOf([p.x, p.z]);
        for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
          const i = ci + di;
          const j = cj + dj;
          if (i < 0 || j < 0 || i >= n || j >= n || Math.hypot(cx(i) - p.x, cx(j) - p.z) > 40) continue;
          near[j * n + i] = 1;
        }
      }
    }
    for (let k = 0; k < n * n; k++) if (near[k] && Number.isFinite(cost[k])) cost[k] += 6;
  }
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
    const d: P2 = [dOut[0] * DM.cos(turn) - dOut[1] * DM.sin(turn), dOut[0] * DM.sin(turn) + dOut[1] * DM.cos(turn)];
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
    let r = t.r * 1.2 + 34;
    for (const [x, z] of t.outline) r = Math.max(r, Math.hypot(x - t.x, z - t.z) * 1.12 + 30);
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
  const nearestIdx = (p: P2) => {
    let bi = 0;
    let bd = Infinity;
    path.forEach((q, i) => {
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (d < bd) {
        bd = d;
        bi = i;
      }
    });
    return bi;
  };
  // Straight through the stations (the platforms are straight): +-110 m round each, eased in and out.
  for (const k of kept) {
    if (!k.town) continue;
    const bi = nearestIdx(k.p);
    if (bi < 12 || bi > path.length - 13) continue;
    const t = norm([path[bi + 11][0] - path[bi - 11][0], path[bi + 11][1] - path[bi - 11][1]]);
    const o = path[bi];
    const W = 12;
    const next = path.map((p) => p);
    for (let q = -W; q <= W; q++) {
      const i = bi + q;
      const along = (path[i][0] - o[0]) * t[0] + (path[i][1] - o[1]) * t[1];
      next[i] = lerp(path[i], [o[0] + t[0] * along, o[1] + t[1] * along], smoothstep(W, W - 3, Math.abs(q)));
    }
    path = next;
  }

  // Beyond the map edge: straight on into the haze for 1.8 km.
  const lastP = path[path.length - 1];
  const lastD = norm([lastP[0] - path[path.length - 6][0], lastP[1] - path[path.length - 6][1]]);
  if (exit) for (let s = 10; s <= 1800; s += 10) path.push([lastP[0] + lastD[0] * s, lastP[1] + lastD[1] * s]);

  // ---- height profile (track bed)
  const inMap = (p: P2) => Math.abs(p[0]) < half - 2 && Math.abs(p[1]) < half - 2;
  const ground = path.map((p) => (inMap(p) ? heightAt(map, p[0], p[1]) : horizonAt(map, p[0], p[1])));
  const y = ground.map((_, i) => {
    let s = 0;
    let c = 0;
    for (let k = Math.max(0, i - 12); k <= Math.min(ground.length - 1, i + 12); k++) {
      s += ground[k];
      c++;
    }
    return Math.max(2, s / c);
  });
  // Ruling grade 2 % over the ground: clamp forwards and backwards until it settles (cuts and fills).
  const dz = 0.02 * 10;
  for (let pass = 0; pass < 6; pass++) {
    for (let i = 1; i < y.length; i++) y[i] = Math.min(y[i - 1] + dz, Math.max(y[i - 1] - dz, y[i]));
    for (let i = y.length - 2; i >= 0; i--) y[i] = Math.min(y[i + 1] + dz, Math.max(y[i + 1] - dz, y[i]));
  }
  // Over every road and highway it crosses, the line rises on 2 % ramps to bridge it.
  const pathCum = cumOf(path);
  const overs: number[] = [];
  const hwSegs: Road[] = [];
  for (const l of map.links) {
    if (l.kind === 'bridge') continue;
    for (let k = 0; k + 1 < l.pts.length; k++) hwSegs.push({ ax: l.pts[k].x, az: l.pts[k].z, ay: l.pts[k].y, bx: l.pts[k + 1].x, bz: l.pts[k + 1].z, by: l.pts[k + 1].y, hw: l.width / 2, arterial: true });
  }
  for (const c of crossingsOf(path, [...hwSegs, ...roadSegs])) {
    if (c.s < 30) continue; // the city exit itself
    liftAround(y, pathCum, c.s, c.y + OVER_ROAD, 20);
    overs.push(c.s);
  }
  gradeUp(y, pathCum, 0.02);
  // Out of the city: down off the viaduct (or up to it) at no more than 2 %.
  const yEnd = cityY[cityY.length - 1];
  for (let i = 0; i < y.length; i++) y[i] = Math.min(Math.max(y[i], yEnd - 0.02 * pathCum[i]), yEnd + 0.02 * pathCum[i]);
  // The stations are level along their platforms, at the line's own height there.
  const stIdx = kept.filter((k) => k.town).map((k) => nearestIdx(k.p));
  for (const bi of stIdx) {
    let lv = -Infinity;
    for (let d = -8; d <= 8; d++) if (bi + d >= 0 && bi + d < y.length) lv = Math.max(lv, y[bi + d]);
    for (let d = -14; d <= 14; d++) {
      const i = bi + d;
      if (i < 0 || i >= y.length) continue;
      y[i] = y[i] + (lv - y[i]) * smoothstep(14, 8, Math.abs(d));
    }
  }
  clearHorizon(map, path, y, 6, 0.8);
  gradeUp(y, pathCum, 0.025);
  // High stretches and road overbridges are viaduct; the rest sits on an embankment or in a cutting.
  const regDeck: RailDeck[] = path.map((_, i) => (y[i] - ground[i] > 3.6 || overs.some((s) => Math.abs(s - pathCum[i]) < 24) ? 'viaduct' : 'ground'));
  // No viaduct islands of a point or two: short ground gaps between viaducts become viaduct.
  for (let i = 1; i + 1 < regDeck.length; i++) {
    if (regDeck[i] !== 'ground') continue;
    let j = i;
    while (j < regDeck.length && regDeck[j] === 'ground') j++;
    if (regDeck[i - 1] === 'viaduct' && j < regDeck.length && j - i < 4) for (let k = i; k < j; k++) regDeck[k] = 'viaduct';
    i = j;
  }

  // ---- terrain: cut and fill under the line on the ground, banks out to the ground; trees cleared
  gradeRail(map, path, y, regDeck);
  const T = map.trees;
  const keep: number[] = [];
  const all = [...cityPts, ...path];
  for (let q = 0; q < T.length; q += 5) {
    let near = false;
    for (let i = 0; i < all.length && !near; i += 2) if (Math.abs(T[q] - all[i][0]) < 16 && Math.abs(T[q + 2] - all[i][1]) < 16) near = true;
    if (!near) keep.push(T[q], T[q + 1], T[q + 2], T[q + 3], T[q + 4]);
  }
  map.trees = new Float32Array(keep);

  // ---- town stations, with a road into each town
  const stations: Station[] = [];
  kept.filter((k) => k.town).forEach((k, si) => {
    const town = k.town!;
    const bi = stIdx[si];
    const i0 = Math.max(0, bi - 4);
    const i1 = Math.min(path.length - 1, bi + 4);
    const t = norm([path[i1][0] - path[i0][0], path[i1][1] - path[i0][1]]);
    let nrm: P2 = [-t[1], t[0]];
    if (nrm[0] * (town.x - path[bi][0]) + nrm[1] * (town.z - path[bi][1]) < 0) nrm = [-nrm[0], -nrm[1]];
    const st: Station = { x: path[bi][0], z: path[bi][1], y: y[bi], t, n: nrm, name: `${town.name} Station`, s: 0, kind: 'town' };
    stations.push(st);
    labels.push({ text: st.name, sub: '', x: st.x + nrm[0] * 14, y: st.y + 30, z: st.z + nrm[1] * 14, kind: 'landmark' });
    // The forecourt in front of the station building, and the access road to the nearest junction in the town.
    const fc: P2 = [st.x + nrm[0] * 30, st.z + nrm[1] * 30];
    let best: RoadNode | null = null;
    let bn = Infinity;
    for (const nd of nodes) {
      if (!inPolygon(nd.x, nd.z, scaled(town, 1.15))) continue;
      const d = Math.hypot(nd.x - fc[0], nd.z - fc[1]);
      if (d < bn) {
        bn = d;
        best = nd;
      }
    }
    if (best && bn < 500) {
      const steps = Math.max(1, Math.round(bn / 30));
      let prev = { x: fc[0], z: fc[1], y: Math.max(1.8, Math.min(st.y, heightAt(map, fc[0], fc[1]))) };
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
  });

  // ---- the whole line: island end -> bridge -> city viaduct -> regional -> horizon
  const raw: { x: number; y: number; z: number; deck: RailDeck }[] = [];
  if (bridge) {
    const B = bridge.pts;
    // The rail deck climbs off the bridge towards the city viaduct at 3 %, never below the road deck.
    const fromLanding = cumOf(B.map((p) => [p.x, p.z] as P2));
    const railY = B.map((p, i) => Math.max(p.y, cityY[0] - fromLanding[i] * 0.03));
    bridge.railY = railY;
    for (let i = B.length - 1; i >= 0; i--) {
      const a = B[Math.max(0, i - 1)];
      const b = B[Math.min(B.length - 1, i + 1)];
      const d = norm([b.x - a.x, b.z - a.z]);
      raw.push({ x: B[i].x + d[1] * BRIDGE.railOff, y: railY[i], z: B[i].z - d[0] * BRIDGE.railOff, deck: 'bridge' });
    }
  }
  cityPts.forEach(([x, z], i) => raw.push({ x, y: cityY[i], z, deck: 'viaduct' }));
  path.forEach(([x, z], i) => {
    if (i > 0) raw.push({ x, y: y[i], z, deck: regDeck[i] });
  });
  const dense = densifyRaw(raw, 8);
  const line: RailPt[] = dense.map((p) => ({ x: p.x, y: p.y + RAIL_TOP, z: p.z }));
  const deck = dense.map((p) => p.deck);
  const cum = cumOf(line.map((p) => [p.x, p.z] as P2));
  const lineIdx = (x: number, z: number) => {
    let bi = 0;
    let bd = Infinity;
    line.forEach((q, i) => {
      const d = Math.hypot(q.x - x, q.z - z);
      if (d < bd) {
        bd = d;
        bi = i;
      }
    });
    return bi;
  };
  for (const st of stations) st.s = cum[lineIdx(st.x, st.z)];
  // The central station: an island platform on the viaduct beside the station building.
  if (central) {
    const bi = lineIdx(central[0], central[1]);
    const i0 = Math.max(0, bi - 4);
    const i1 = Math.min(line.length - 1, bi + 4);
    const t = norm([line[i1].x - line[i0].x, line[i1].z - line[i0].z]);
    let nrm: P2 = [-t[1], t[0]];
    if (nrm[0] * (central[0] - line[bi].x) + nrm[1] * (central[1] - line[bi].z) < 0) nrm = [-nrm[0], -nrm[1]];
    const s = cum[bi];
    if (s > PLATFORM_LEN + 120 && s < cum[cum.length - 1] - PLATFORM_LEN - 120 && deck[bi] !== 'bridge') {
      stations.push({ x: line[bi].x, z: line[bi].z, y: line[bi].y - RAIL_TOP, t, n: nrm, name: 'Central Station', s, kind: 'central' });
    }
  }
  stations.sort((p, q) => p.s - q.s);
  // Track spacing: the tracks spread round each island platform and merge at both ends of the line.
  const total = cum[cum.length - 1];
  const gap = cum.map((s) => {
    let g = TRACK_HALF;
    for (const st of stations) g = Math.max(g, TRACK_HALF + (PLATFORM_HALF - TRACK_HALF) * smoothstep(PLATFORM_LEN / 2 + 70, PLATFORM_LEN / 2 + 8, Math.abs(s - st.s)));
    return g * smoothstep(0, 110, Math.min(s, total - s));
  });
  // Straighten the line through the central station's platform too (the city line can wander a little).
  for (const st of stations) {
    if (st.kind !== 'central') continue;
    for (let i = 0; i < line.length; i++) {
      const d = cum[i] - st.s;
      if (Math.abs(d) > PLATFORM_LEN / 2 + 60) continue;
      const w = smoothstep(PLATFORM_LEN / 2 + 60, PLATFORM_LEN / 2 + 10, Math.abs(d));
      line[i].x += (st.x + st.t[0] * d - line[i].x) * w;
      line[i].z += (st.z + st.t[1] * d - line[i].z) * w;
      line[i].y += (st.y + RAIL_TOP - line[i].y) * w;
    }
  }
  return { line, cum, gap, deck, stations };
}

/** Where a polyline crosses any of the roads: arc length along the polyline and the road's height there. */
export function crossingsOf(pts: P2[], roads: Road[]): { s: number; y: number }[] {
  const out: { s: number; y: number }[] = [];
  const cum = cumOf(pts);
  let x0 = Infinity;
  let x1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  for (const [x, z] of pts) {
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    z0 = Math.min(z0, z);
    z1 = Math.max(z1, z);
  }
  for (const r of roads) {
    if (Math.max(r.ax, r.bx) < x0 || Math.min(r.ax, r.bx) > x1 || Math.max(r.az, r.bz) < z0 || Math.min(r.az, r.bz) > z1) continue;
    for (let i = 0; i + 1 < pts.length; i++) {
      const t = segX(pts[i], pts[i + 1], [r.ax, r.az], [r.bx, r.bz]);
      if (!t) continue;
      out.push({ s: cum[i] + (cum[i + 1] - cum[i]) * t[0], y: r.ay + (r.by - r.ay) * t[1] });
    }
  }
  return out;
}

/** Raise the profile to at least `v` within `w` metres of arc length s. */
export function liftAround(y: number[], cum: number[], s: number, v: number, w: number): void {
  for (let i = 0; i < y.length; i++) if (Math.abs(cum[i] - s) <= w) y[i] = Math.max(y[i], v);
}

/** Only ever raise, so that no point falls faster than `grade` from its neighbours (ramps up to the high points). */
export function gradeUp(y: number[], cum: number[], grade: number): void {
  for (let i = 1; i < y.length; i++) y[i] = Math.max(y[i], y[i - 1] - grade * (cum[i] - cum[i - 1]));
  for (let i = y.length - 2; i >= 0; i--) y[i] = Math.max(y[i], y[i + 1] - grade * (cum[i + 1] - cum[i]));
}

export function smoothArr(y: number[], r: number): void {
  const src = y.slice();
  for (let i = 0; i < y.length; i++) {
    let s = 0;
    let c = 0;
    for (let k = Math.max(0, i - r); k <= Math.min(y.length - 1, i + r); k++) {
      s += src[k];
      c++;
    }
    y[i] = s / c;
  }
}

export function cumOf(p: P2[]): number[] {
  const out = [0];
  for (let i = 1; i < p.length; i++) out.push(out[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
  return out;
}

/** Points every `step` metres or less along a polyline (ends kept). */
export function resample(p: P2[], step: number): P2[] {
  const out: P2[] = [p[0]];
  for (let i = 0; i + 1 < p.length; i++) {
    const L = Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]);
    if (L < 0.5) continue;
    const k = Math.max(1, Math.ceil(L / step));
    for (let q = 1; q <= k; q++) out.push(lerp(p[i], p[i + 1], q / k));
  }
  return out;
}

export function inPolyGrow(x: number, z: number, p: P2[], grow: number): boolean {
  if (inPolygon(x, z, p)) return true;
  for (let i = 0; i < p.length; i++) {
    const a = p[i];
    const b = p[(i + 1) % p.length];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
    if (Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t) < grow) return true;
  }
  return false;
}

/** Insert points so no step is longer than `step` metres. */
function densifyRaw(p: { x: number; y: number; z: number; deck: RailDeck }[], step: number): { x: number; y: number; z: number; deck: RailDeck }[] {
  const out: { x: number; y: number; z: number; deck: RailDeck }[] = [];
  for (let i = 0; i + 1 < p.length; i++) {
    const a = p[i];
    const b = p[i + 1];
    const L = Math.hypot(b.x - a.x, b.z - a.z);
    if (L < 0.5) continue;
    const n = Math.max(1, Math.ceil(L / step));
    for (let k = 0; k < n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n, z: a.z + ((b.z - a.z) * k) / n, deck: k === 0 || a.deck === b.deck ? a.deck : 'viaduct' });
  }
  out.push(p[p.length - 1]);
  return out;
}

// ---------------------------------------------------------------- helpers

function norm(v: P2): P2 {
  const l = Math.hypot(v[0], v[1]) || 1;
  return [v[0] / l, v[1] / l];
}
const lerp = (a: P2, b: P2, t: number): P2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

export function segX(a: P2, b: P2, c: P2, d: P2): [number, number] | null {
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
export function astar(cost: Float32Array, n: number, s: [number, number], g: [number, number]): [number, number][] | null {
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
export function smoothPath(p: P2[], pins: P2[]): P2[] {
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

/** The horizon ring's height exactly as rendered: two triangles per size/16 cell, the map's own heights along its edge. */
export function horizonAt(map: TerrainMap, x: number, z: number): number {
  const hc = map.size / 16;
  const fx = x / hc;
  const fz = z / hc;
  const a = Math.floor(fx);
  const b = Math.floor(fz);
  const tx = fx - a;
  const tz = fz - b;
  const edge = map.size / 2 + 1;
  const H = (i: number, j: number) => (Math.abs(i * hc) <= edge && Math.abs(j * hc) <= edge ? heightAt(map, i * hc, j * hc) : map.horizon(i * hc, j * hc));
  if (tx + tz <= 1) return H(a, b) * (1 - tx - tz) + H(a + 1, b) * tx + H(a, b + 1) * tz;
  return H(a + 1, b + 1) * (tx + tz - 1) + H(a + 1, b) * (1 - tz) + H(a, b + 1) * (1 - tx);
}

/**
 * Past the map edge nothing is graded, so a line's heights `y` are raised there to clear the highest the
 * horizon's ground gets across its width (grade them up to that afterwards).
 */
export function clearHorizon(map: TerrainMap, path: P2[], y: number[], hw: number, by: number): void {
  const half = map.size / 2;
  path.forEach((p, i) => {
    if (Math.abs(p[0]) < half - hw - 12 && Math.abs(p[1]) < half - hw - 12) return;
    const a = path[Math.max(0, i - 1)];
    const b = path[Math.min(path.length - 1, i + 1)];
    const d = norm([b[0] - a[0], b[1] - a[1]]);
    for (let k = -3; k <= 3; k++) {
      const o = (hw * k) / 3;
      for (const f of [-10, -5, 0, 5, 10]) {
        const x = p[0] - d[1] * o + d[0] * f;
        const z = p[1] + d[0] * o + d[1] * f;
        if (Math.abs(x) > half - 1 || Math.abs(z) > half - 1) y[i] = Math.max(y[i], horizonAt(map, x, z) + by);
      }
    }
  });
}

/** Cut and fill: under the track at its level, banks (about 1 in 2) easing back into the ground. Viaducts stand on the ground as it is. */
function gradeRail(map: TerrainMap, path: P2[], y: number[], deck: RailDeck[]): void {
  const best = new Map<number, [number, number, number]>(); // cell -> [distance, track y, bank reach]
  const half = map.size / 2;
  path.forEach(([px, pz], i) => {
    if (Math.abs(px) > half || Math.abs(pz) > half || deck[i] !== 'ground') return;
    const g = heightAt(map, px, pz);
    const reach = 7 + Math.min(30, Math.abs(g - y[i]) * 2.2) + 4;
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
    map.heights[k] = target + (map.heights[k] - target) * smoothstep(6, reach, d);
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
