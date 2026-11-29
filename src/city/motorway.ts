/**
 * The motorway: a dual three-lane carriageway that enters the region at one map edge and leaves at
 * another, passing the city on its landward side, with a full cloverleaf interchange where it meets one
 * of the city's highways (the city entry).
 *
 *   plan     - pick a highway out of the city and a point on it ~300 m past the built-up edge; the
 *              motorway crosses it there at right angles (a straight run of +-300 m), and the highway
 *              is straightened through the interchange
 *   route    - A* on a 24 m grid from each end of that straight run out to a dry map-edge point: water,
 *              towns, the city, the airport and the island are off limits, slopes, mountains, farmland and
 *              running alongside other highways cost extra; Chaikin-smoothed, straight on past the map edge
 *   profile  - (finish, once every other road outside the city exists) the ground averaged and held to a
 *              4 % grade, level through the interchange, lifted on bridges over every road it crosses
 *   ramps    - four 270-degree loop ramps and four outer ramps, the highway carried over the motorway
 *              on a bridge
 */
import { heightAt, inPolygon, type Link, type LinkPoint, type Site, type TerrainMap } from '../terrain/generate';
import { smoothstep } from '../terrain/noise';
import type { P2 } from './graph';
import type { Road } from './layout';
import { astar, crossingsOf, cumOf, gradeUp, horizonAt, liftAround, smoothPath } from './railway';

export interface MPt {
  x: number;
  y: number;
  z: number;
}
export interface Interchange {
  /** Centre (on the motorway, at its level). */
  x: number;
  y: number;
  z: number;
  /** Unit directions: along the motorway, and along the crossroad (towards the town end of the highway). */
  u: P2;
  v: P2;
  /** The crossroad centreline over the motorway, and the eight ramps (world positions). */
  cross: MPt[];
  ramps: MPt[][];
}
export interface Motorway {
  /** Centreline at carriageway level, a point every ~10 m (continuing past the map edges). */
  pts: MPt[];
  /** Per point: on a bridge (over a road or a dip) or on the ground. */
  bridge: boolean[];
  interchange: Interchange;
}
export interface MotorwayPlan {
  path: P2[];
  /** Index range of the straight run through the interchange. */
  straight: [number, number];
  I: P2;
  m: P2;
  h: P2;
  /** The highway it crosses (before it is cut round the interchange). */
  link: Link;
  /** The crossed road was made for the motorway (a new city entry road): the caller adds it to the map. */
  newLink: boolean;
}

const CELL = 24;
export const MW = { half: 16.5, rampHw: 3.6, crossHw: 9.5, loopR: 42, crossReach: 195, straight: 260, over: 7.2 };

/** Choose where the motorway meets the city's highways and route it to the map edges. */
export function planMotorway(map: TerrainMap, nodes: { x: number; z: number; y: number; rail?: string }[]): MotorwayPlan | null {
  const half = map.size / 2;
  const city = map.sites.find((s) => s.kind === 'city')!;
  const scaled = (s: Site, k: number) => s.outline.map(([x, z]) => [s.x + (x - s.x) * k, s.z + (z - s.z) * k] as [number, number]);
  const cityPoly = scaled(city, 1.12);
  const others = map.sites.filter((s) => s.kind !== 'city' && s.kind !== 'farm').map((s) => scaled(s, s.kind === 'town' ? 1.12 : 1.08));
  const dry = (x: number, z: number) => Math.abs(x) < half - 30 && Math.abs(z) < half - 30 && heightAt(map, x, z) > 1.5 && map.water[sampleIdx(map, x, z)] === 0;
  // Candidate crossings: on each highway, ~260 m past where it leaves the city, with room on the far side.
  const cands: { I: P2; h: P2; link: Link; score: number; newLink: boolean }[] = [];
  const roomy = (I: P2) => {
    for (let r = 0; r <= 230; r += 46) for (let k = 0; k < 12; k++) {
      const x = I[0] + Math.cos((k / 12) * Math.PI * 2) * r;
      const z = I[1] + Math.sin((k / 12) * Math.PI * 2) * r;
      if (!dry(x, z) || (r <= 184 && inPolygon(x, z, cityPoly)) || others.some((p) => inPolygon(x, z, p))) return false;
    }
    return true;
  };
  const inlandOf = (I: P2) => -((I[0] - city.x) * map.seaDir[0] + (I[1] - city.z) * map.seaDir[1]);
  for (const l of map.links) {
    if (l.kind !== 'highway' || l.pts.length < 4) continue;
    const P = l.pts.map((p) => [p.x, p.z] as P2);
    const cum = cumOf(P);
    let k0 = P.findIndex(([x, z]) => !inPolygon(x, z, cityPoly));
    if (k0 < 0) continue;
    const at = (s: number): P2 => {
      let i = 1;
      while (i < cum.length - 1 && cum[i] < s) i++;
      const f = (s - cum[i - 1]) / Math.max(1e-6, cum[i] - cum[i - 1]);
      return [P[i - 1][0] + (P[i][0] - P[i - 1][0]) * f, P[i - 1][1] + (P[i][1] - P[i - 1][1]) * f];
    };
    // Points past the city with dry, open ground all round them for the interchange (nearest first).
    let found = 0;
    for (let sI = cum[k0] + 200; sI < cum[cum.length - 1] - 230 && found < 4; sI += 20) {
      const I = at(sI);
      if (!roomy(I)) continue;
      const a = at(sI - 120);
      const b = at(sI + 120);
      // Prefer the landward side (the motorway then runs behind the city, not along the coast) and the
      // spot nearest the city.
      cands.push({ I, h: norm([b[0] - a[0], b[1] - a[1]]), link: l, score: inlandOf(I) - found * 200, newLink: false });
      found++;
      sI += 60;
    }
  }
  // Fallback: a new city entry road straight out from the city's landward edge through the interchange,
  // then on to the nearest town (or a short way out).
  {
    const towns = map.sites.filter((t) => t.kind === 'town');
    const base = Math.atan2(-map.seaDir[1], -map.seaDir[0]);
    for (const turn of [0, 0.4, -0.4, 0.8, -0.8, 1.2, -1.2]) {
      const d: P2 = [Math.cos(base + turn), Math.sin(base + turn)];
      let edge = 0;
      for (let r = 0; r < map.size; r += 10) {
        if (!inPolygon(city.x + d[0] * r, city.z + d[1] * r, cityPoly)) {
          edge = r;
          break;
        }
      }
      const I: P2 = [city.x + d[0] * (edge + 240), city.z + d[1] * (edge + 240)];
      if (!roomy(I)) continue;
      let start: { x: number; z: number; y: number } | null = null;
      let bd = Infinity;
      for (const nd of nodes) {
        if (nd.rail) continue;
        const dd = Math.hypot(nd.x - (city.x + d[0] * edge), nd.z - (city.z + d[1] * edge));
        if (dd < bd) {
          bd = dd;
          start = nd;
        }
      }
      if (!start || bd > 250) continue;
      const far: P2 = [I[0] + d[0] * (MW.crossReach + 40), I[1] + d[1] * (MW.crossReach + 40)];
      let to: P2 = [I[0] + d[0] * (MW.crossReach + 160), I[1] + d[1] * (MW.crossReach + 160)];
      const near = towns.map((t) => ({ t, d: Math.hypot(t.x - far[0], t.z - far[1]) })).sort((p, q) => p.d - q.d)[0];
      if (near && near.d < 1600) to = [near.t.x, near.t.z];
      const way: P2[] = [[start.x, start.z], [city.x + d[0] * edge, city.z + d[1] * edge], I, far, to];
      const pts: LinkPoint[] = [];
      for (let q = 0; q + 1 < way.length; q++) {
        const A = way[q];
        const B = way[q + 1];
        const L = Math.hypot(B[0] - A[0], B[1] - A[1]);
        const n = Math.max(1, Math.round(L / 10));
        for (let w = 0; w < n; w++) pts.push({ x: A[0] + ((B[0] - A[0]) * w) / n, z: A[1] + ((B[1] - A[1]) * w) / n, y: 0 });
      }
      pts.push({ x: to[0], z: to[1], y: 0 });
      if (pts.some((p) => !dry(p.x, p.z) && Math.hypot(p.x - start!.x, p.z - start!.z) > 40)) continue;
      const link: Link = { kind: 'highway', from: map.sites.indexOf(city), to: near && near.d < 1600 ? map.sites.indexOf(near.t) : -1, width: 10, pts };
      cands.push({ I, h: d, link, score: -1e9 + inlandOf(I), newLink: true });
    }
  }
  cands.sort((p, q) => q.score - p.score);

  const n = Math.floor(map.size / CELL);
  const cx = (i: number) => -half + (i + 0.5) * CELL;
  const cellOf = (p: P2): [number, number] => [Math.max(0, Math.min(n - 1, Math.floor((p[0] + half) / CELL))), Math.max(0, Math.min(n - 1, Math.floor((p[1] + half) / CELL)))];
  const baseCost = new Float32Array(n * n);
  const hwNear = new Uint8Array(n * n);
  for (const l of map.links) {
    if (l.kind !== 'highway') continue;
    for (const p of l.pts) {
      const [ci, cj] = cellOf([p.x, p.z]);
      for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
        const i = ci + di;
        const j = cj + dj;
        if (i >= 0 && j >= 0 && i < n && j < n && Math.hypot(cx(i) - p.x, cx(j) - p.z) < 45) hwNear[j * n + i] = 1;
      }
    }
  }
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = cx(i);
      const z = cx(j);
      const k = j * n + i;
      const hgt = heightAt(map, x, z);
      if (hgt < 1.2 || map.water[sampleIdx(map, x, z)] || inPolygon(x, z, cityPoly) || others.some((p) => inPolygon(x, z, p))) {
        baseCost[k] = Infinity;
        continue;
      }
      const e = CELL;
      const sx = (heightAt(map, x + e, z) - heightAt(map, x - e, z)) / (2 * e);
      const sz = (heightAt(map, x, z + e) - heightAt(map, x, z - e)) / (2 * e);
      let c = 1 + Math.hypot(sx, sz) * 40;
      for (const mt of map.mountains) if (Math.hypot(mt.x - x, mt.z - z) < mt.r * 1.15) c += 8;
      if (map.sites.some((s) => s.kind === 'farm' && inPolygon(x, z, s.outline))) c += 3;
      if (inPolygon(x, z, scaled(city, 1.3))) c += 3;
      if (hwNear[k]) c += 5;
      baseCost[k] = c;
    }
  }
  for (const cand of cands) {
    const cost = baseCost.slice();
    // The interchange's own ground is off limits (the run through it is laid straight).
    {
      const [ci, cj] = cellOf(cand.I);
      const rr = Math.ceil(230 / CELL);
      for (let j = Math.max(0, cj - rr); j <= Math.min(n - 1, cj + rr); j++) for (let i = Math.max(0, ci - rr); i <= Math.min(n - 1, ci + rr); i++) if (Math.hypot(cx(i) - cand.I[0], cx(j) - cand.I[1]) < 230) cost[j * n + i] = Infinity;
    }
    const { I, h, link } = cand;
    for (const skew of [0, 0.3, -0.3]) {
    const m: P2 = [-h[1] * Math.cos(skew) + h[0] * Math.sin(skew), h[0] * Math.cos(skew) + h[1] * Math.sin(skew)];
    // Each end: the first dry map-edge point found by turning a ray off the motorway's direction.
    const edgeTarget = (dir: P2): P2 | null => {
      for (const turn of [0, 0.25, -0.25, 0.5, -0.5, 0.75, -0.75, 1.0, -1.0, 1.25, -1.25]) {
        const d: P2 = [dir[0] * Math.cos(turn) - dir[1] * Math.sin(turn), dir[0] * Math.sin(turn) + dir[1] * Math.cos(turn)];
        const tx = d[0] > 0 ? (half - 50 - I[0]) / d[0] : d[0] < 0 ? (-half + 50 - I[0]) / d[0] : Infinity;
        const tz = d[1] > 0 ? (half - 50 - I[1]) / d[1] : d[1] < 0 ? (-half + 50 - I[1]) / d[1] : Infinity;
        const p: P2 = [I[0] + d[0] * Math.min(tx, tz), I[1] + d[1] * Math.min(tx, tz)];
        const [i, j] = cellOf(p);
        if (Number.isFinite(cost[j * n + i])) return p;
      }
      return null;
    };
    const ends: P2[] = [];
    const legs: P2[][] = [];
    for (const side of [-1, 1]) {
      const from: P2 = [I[0] + m[0] * side * MW.straight, I[1] + m[1] * side * MW.straight];
      const [fi, fj] = cellOf(from);
      if (!Number.isFinite(cost[fj * n + fi])) break;
      const target = edgeTarget([m[0] * side, m[1] * side]);
      if (!target) break;
      const leg = astar(cost, n, cellOf(from), cellOf(target));
      if (!leg || leg.length < 3) break;
      const pts = leg.map(([i, j]) => [cx(i), cx(j)] as P2);
      pts[0] = from;
      pts[pts.length - 1] = target;
      legs.push(pts);
      ends.push(target);
    }
    if (legs.length < 2) continue;
    // Edge A -> straight run -> edge B, smoothed; the straight run's points pinned.
    const run: P2[] = [];
    for (let s = -MW.straight; s <= MW.straight + 0.1; s += 10) run.push([I[0] + m[0] * s, I[1] + m[1] * s]);
    let path = [...legs[0].slice().reverse(), ...run.slice(1, -1), ...legs[1]];
    path = smoothPath(path, run);
    // Re-straighten the run (the relaxation pulls its neighbours) and find its indices.
    let i0 = 0;
    let bd = Infinity;
    path.forEach((p, i) => {
      const d = Math.hypot(p[0] - run[0][0], p[1] - run[0][1]);
      if (d < bd) {
        bd = d;
        i0 = i;
      }
    });
    const i1 = Math.min(path.length - 1, i0 + run.length - 1);
    for (let i = i0; i <= i1; i++) path[i] = run[Math.min(run.length - 1, i - i0)];
    // Beyond the map edges: straight on into the haze.
    const extend = (p: P2[], atStart: boolean) => {
      const a = atStart ? p[0] : p[p.length - 1];
      const b = atStart ? p[5] : p[p.length - 6];
      const d = norm([a[0] - b[0], a[1] - b[1]]);
      const add: P2[] = [];
      for (let s = 10; s <= 1500; s += 10) add.push([a[0] + d[0] * s, a[1] + d[1] * s]);
      return add;
    };
    const pre = extend(path, true).reverse();
    const post = extend(path, false);
    path = [...pre, ...path, ...post];
    return { path, straight: [i0 + pre.length, i1 + pre.length], I, m, h, link, newLink: cand.newLink };
    }
  }
  return null;
}

/**
 * Heights, bridges, the interchange geometry, terrain grading; the crossed highway is straightened and
 * cut round the interchange. Call once every other road outside the city exists.
 */
export function finishMotorway(map: TerrainMap, plan: MotorwayPlan, roads: Road[]): Motorway {
  const half = map.size / 2;
  const { path, I, m, h } = plan;
  const inMap = (p: P2) => Math.abs(p[0]) < half - 2 && Math.abs(p[1]) < half - 2;
  const ground = path.map((p) => (inMap(p) ? heightAt(map, p[0], p[1]) : horizonAt(map, p[0], p[1])));
  const cum = cumOf(path);
  let y = ground.map((_, i) => {
    let s = 0;
    let c = 0;
    for (let k = Math.max(0, i - 12); k <= Math.min(ground.length - 1, i + 12); k++) {
      s += ground[k];
      c++;
    }
    return Math.max(2, s / c);
  });
  // Level through the interchange.
  const [i0, i1] = plan.straight;
  let yI = 0;
  for (let i = i0; i <= i1; i++) yI += ground[i];
  yI = Math.max(2, yI / (i1 - i0 + 1));
  const pins = new Set<number>();
  for (let i = i0 - 4; i <= i1 + 4; i++) if (i >= 0 && i < y.length) {
    y[i] = yI;
    pins.add(i);
  }
  const dz = 0.04 * 10;
  for (let pass = 0; pass < 8; pass++) {
    for (let i = 1; i < y.length; i++) if (!pins.has(i)) y[i] = Math.min(y[i - 1] + dz, Math.max(y[i - 1] - dz, y[i]));
    for (let i = y.length - 2; i >= 0; i--) if (!pins.has(i)) y[i] = Math.min(y[i + 1] + dz, Math.max(y[i + 1] - dz, y[i]));
  }
  // Over every other road and highway it crosses (not the crossroad at the interchange).
  const segs: Road[] = roads.filter((r) => !r.rail);
  for (const l of map.links) {
    if (l.kind !== 'highway') continue;
    for (let k = 0; k + 1 < l.pts.length; k++) segs.push({ ax: l.pts[k].x, az: l.pts[k].z, ay: l.pts[k].y, bx: l.pts[k + 1].x, bz: l.pts[k + 1].z, by: l.pts[k + 1].y, hw: l.width / 2, arterial: true });
  }
  const sMid = (cum[i0] + cum[i1]) / 2;
  const overs: number[] = [];
  for (const c of crossingsOf(path, segs)) {
    if (Math.abs(c.s - sMid) < MW.straight + 30) continue;
    liftAround(y, cum, c.s, c.y + MW.over, 26);
    overs.push(c.s);
  }
  gradeUp(y, cum, 0.035);
  const bridge = path.map((_, i) => y[i] - ground[i] > 3 || overs.some((s) => Math.abs(s - cum[i]) < 30));
  const pts: MPt[] = path.map(([x, z], i) => ({ x, y: y[i], z }));

  // ---- Interchange geometry in its own frame: u along the motorway, v along the crossroad.
  const W = (u: number, v: number): P2 => [I[0] + m[0] * u + h[0] * v, I[1] + m[1] * u + h[1] * v];
  const crossY = (v: number) => yI + MW.over * smoothstep(185, 32, Math.abs(v));
  const cross: MPt[] = [];
  for (let v = -MW.crossReach; v <= MW.crossReach + 0.1; v += 6) {
    const [x, z] = W(0, v);
    cross.push({ x, y: crossY(v), z });
  }
  const R = MW.loopR;
  const mEdge = MW.half + MW.rampHw; // ramp centreline beside the motorway
  const cEdge = MW.crossHw + MW.rampHw; // ramp centreline beside the crossroad
  const ramps: MPt[][] = [];
  for (const sx of [-1, 1]) {
    for (const sv of [-1, 1]) {
      // Loop ramp: 270 degrees round a centre in the quadrant, tangent to both roads.
      const C: P2 = [sx * (cEdge + R), sv * (mEdge + R)];
      const am = Math.atan2(-sv, 0);
      const ac = Math.atan2(0, -sx);
      let d = ac - am;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      const sweep = d - Math.sign(d) * Math.PI * 2;
      const loop: [number, number, number][] = []; // u, v, height fraction marker (-1 lead-in, 0..1 arc, 2 lead-out)
      const tIn: P2 = [-Math.sin(am) * Math.sign(sweep), Math.cos(am) * Math.sign(sweep)];
      const Tm: P2 = [C[0] + Math.cos(am) * R, C[1] + Math.sin(am) * R];
      for (let s = 50; s > 0; s -= 10) loop.push([Tm[0] - tIn[0] * s, Tm[1] - tIn[1] * s, -1]);
      const steps = 40;
      for (let k = 0; k <= steps; k++) {
        const a = am + (sweep * k) / steps;
        loop.push([C[0] + Math.cos(a) * R, C[1] + Math.sin(a) * R, k / steps]);
      }
      const Tc: P2 = [C[0] + Math.cos(ac) * R, C[1] + Math.sin(ac) * R];
      const tOut: P2 = [-Math.sin(ac) * Math.sign(sweep), Math.cos(ac) * Math.sign(sweep)];
      for (let s = 8; s <= 32; s += 8) loop.push([Tc[0] + tOut[0] * s, Tc[1] + tOut[1] * s, 2]);
      const yEnd = crossY(Tc[1]);
      ramps.push(loop.map(([u, v, f]) => {
        const [x, z] = W(u, v);
        const yy = f < 0 ? yI : f > 1 ? crossY(v) : yI + (yEnd - yI) * smoothstep(0, 1, f);
        return { x, y: yy, z };
      }));
      // Outer ramp: from the motorway beyond the loop round its outside to the crossroad beyond it.
      const P0: P2 = [sx * (cEdge + 2 * R + 60), sv * mEdge];
      const P3: P2 = [sx * cEdge, sv * (mEdge + 2 * R + 45)];
      const P1: P2 = [sx * (cEdge + 2 * R + 10), sv * mEdge];
      const P2_: P2 = [sx * cEdge, sv * (mEdge + 2 * R - 10)];
      let curve: P2[] = [];
      for (let k = 0; k <= 30; k++) {
        const t = k / 30;
        const a = (1 - t) ** 3;
        const b = 3 * (1 - t) ** 2 * t;
        const c = 3 * (1 - t) * t * t;
        const e = t ** 3;
        curve.push([a * P0[0] + b * P1[0] + c * P2_[0] + e * P3[0], a * P0[1] + b * P1[1] + c * P2_[1] + e * P3[1]]);
      }
      // Keep it clear of the loop: push out, relax, repeat.
      for (let it = 0; it < 12; it++) {
        curve = curve.map((p, k) => {
          if (k === 0 || k === curve.length - 1) return p;
          const dx = p[0] - C[0];
          const dv = p[1] - C[1];
          const dd = Math.hypot(dx, dv);
          const min = R + 2 * MW.rampHw + 8;
          return dd < min ? [C[0] + (dx / dd) * min, C[1] + (dv / dd) * min] : p;
        });
        curve = curve.map((p, k) => (k === 0 || k === curve.length - 1 ? p : [(curve[k - 1][0] + 2 * p[0] + curve[k + 1][0]) / 4, (curve[k - 1][1] + 2 * p[1] + curve[k + 1][1]) / 4]));
      }
      const outer: [number, number, number][] = [];
      for (let s = 50; s > 0; s -= 10) outer.push([P0[0] + sx * s, P0[1], -1]);
      curve.forEach((p, k) => outer.push([p[0], p[1], k / (curve.length - 1)]));
      for (let s = 8; s <= 24; s += 8) outer.push([P3[0], P3[1] + sv * s, 2]);
      const yE = crossY(P3[1]);
      ramps.push(outer.map(([u, v, f]) => {
        const [x, z] = W(u, v);
        const yy = f < 0 ? yI : f > 1 ? crossY(v) : yI + (yE - yI) * smoothstep(0, 1, f);
        return { x, y: yy, z };
      }));
    }
  }

  // ---- The crossed highway: straightened through the interchange and cut round it (the interchange
  // carries it), its ends brought to the interchange's level.
  const link = plan.link;
  const L = link.pts;
  const along = (p: LinkPoint) => (p.x - I[0]) * h[0] + (p.z - I[1]) * h[1];
  const before = L.filter((p) => along(p) < -MW.crossReach);
  const after = L.filter((p) => along(p) > MW.crossReach);
  const ease = (pts: LinkPoint[], fromEnd: boolean, v: number) => {
    const end = W(0, v);
    const n = pts.length;
    for (let q = 0; q < n; q++) {
      const k = fromEnd ? n - 1 - q : q;
      const w = smoothstep(14, 0, q);
      const p = pts[k];
      // Pull the points near the cut onto the crossroad's line and level.
      const off = (p.x - I[0]) * m[0] + (p.z - I[1]) * m[1];
      pts[k] = { x: p.x - m[0] * off * w, z: p.z - m[1] * off * w, y: p.y + (yI - p.y) * w };
    }
    if (fromEnd) pts.push({ x: end[0], z: end[1], y: yI });
    else pts.unshift({ x: end[0], z: end[1], y: yI });
  };
  ease(before, true, -MW.crossReach);
  ease(after, false, MW.crossReach);
  const idx = map.links.indexOf(link);
  map.links.splice(idx, 1, { ...link, pts: before }, { ...link, pts: after });
  map.links.push({ kind: 'motorway', from: -1, to: -1, width: MW.half * 2, pts: pts.filter((p) => inMap([p.x, p.z])) });

  // ---- Terrain: the interchange flattened; cut and fill under the motorway where it's on the ground.
  const cell = map.cell;
  const fill = (px: number, pz: number, py: number, hw: number, reach: number) => {
    const ir = Math.ceil(reach / cell);
    const ci = Math.round((px + half) / cell);
    const cj = Math.round((pz + half) / cell);
    for (let j = Math.max(0, cj - ir); j <= Math.min(map.res - 1, cj + ir); j++) {
      for (let k = Math.max(0, ci - ir); k <= Math.min(map.res - 1, ci + ir); k++) {
        const d = Math.hypot(-half + k * cell - px, -half + j * cell - pz);
        if (d > reach) continue;
        const key = j * map.res + k;
        const t = py - 0.15;
        map.heights[key] = t + (map.heights[key] - t) * smoothstep(hw, reach, d);
      }
    }
  };
  fill(I[0], I[1], yI, 215, 260);
  path.forEach(([x, z], i) => {
    if (!inMap([x, z]) || bridge[i]) return;
    fill(x, z, y[i], MW.half + 2, MW.half + 8 + Math.min(30, Math.abs(ground[i] - y[i]) * 2.2));
  });
  // Trees cleared off the corridor and the interchange.
  const T = map.trees;
  const keep: number[] = [];
  for (let q = 0; q < T.length; q += 5) {
    const x = T[q];
    const z = T[q + 2];
    let near = Math.hypot(x - I[0], z - I[1]) < 330;
    for (let i = 0; i < path.length && !near; i += 2) if (Math.abs(x - path[i][0]) < 30 && Math.abs(z - path[i][1]) < 30) near = true;
    if (!near) keep.push(T[q], heightAt(map, x, z), z, T[q + 3], T[q + 4]);
  }
  map.trees = new Float32Array(keep);

  return { pts, bridge, interchange: { x: I[0], y: yI, z: I[1], u: m, v: h, cross, ramps } };
}

function norm(v: P2): P2 {
  const l = Math.hypot(v[0], v[1]) || 1;
  return [v[0] / l, v[1] / l];
}

function sampleIdx(map: TerrainMap, x: number, z: number): number {
  const i = Math.max(0, Math.min(map.res - 1, Math.round((x + map.size / 2) / map.cell)));
  const j = Math.max(0, Math.min(map.res - 1, Math.round((z + map.size / 2) / map.cell)));
  return j * map.res + i;
}
