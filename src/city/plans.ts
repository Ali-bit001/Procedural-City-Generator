/**
 * City plan types, modelled on real cities, and the zoning model they share.
 *
 *   radial  - Paris / Washington: star avenues out of a central hub, ring boulevards
 *   grid    - Barcelona's Eixample (square blocks with chamfered corners, the Diagonal) or Manhattan
 *             (long thin blocks between avenues, Broadway cutting across)
 *   sectors - Islamabad: square sectors between wide avenues with green belts, a markaz (commercial
 *             core) in each, the Blue Area downtown strip along the main avenue, named like "F-7"
 *   oldcity - Lahore / Delhi: a walled city of tight lanes inside a circular road and garden ring,
 *             the colonial Civil Lines beside it, planned "phases" (each its own grid) beyond
 *
 * Zoning combines the classic urban-geography models:
 *   - concentric rings (Burgess): downtown -> mixed inner ring -> residential densities falling outward
 *   - sectors (Hoyt): industry and the port along one stretch of coast and the highway, workers'
 *     housing next to it, the upmarket district on the other side along the water / the hills
 *   - multiple nuclei: markazes and local high streets as sub-centres
 *   - corridors: lots fronting main roads become shops and mid-rises (handled in the layout)
 */
import type { RNG } from '../core/rng';
import type { Noise2D } from '../terrain/noise';
import type { Site, TerrainMap } from '../terrain/generate';
import type { P2 } from './graph';
import type { District } from './layout';

export type PlanType = 'radial' | 'grid' | 'sectors' | 'oldcity';
export const PLAN_TYPES: PlanType[] = ['radial', 'grid', 'sectors', 'oldcity'];
export const PLAN_NAMES: Record<PlanType, string> = {
  radial: 'Radial (Paris)',
  grid: 'Grid (Barcelona / Manhattan)',
  sectors: 'Sectors (Islamabad)',
  oldcity: 'Old city + phases (Lahore)',
};

export interface Major {
  pts: P2[];
  hw: number;
  /** Green belt kept beside it. */
  belt?: number;
  /** The railway line (meshed as track, crossed at level crossings). */
  rail?: boolean;
}

/** How side streets are laid out in one area between main roads. */
export interface SideSpec {
  /** Direction of the "A" streets' spacing (the other family runs across it). */
  dir: P2;
  /** Lattice origin: lines sit at origin + k * step (+ offset). */
  origin: P2;
  stepA: number;
  stepB: number;
  offA: number;
  offB: number;
  hw: number;
  irregular: boolean;
  /** Skip lattice lines whose index is a multiple of this (they coincide with avenues). */
  skipEvery?: number;
}

export interface AreaInfo {
  c: P2;
  ang: number;
  district: District;
  raw: P2[];
  area: number;
}

export interface CityPlan {
  type: PlanType;
  variant: string;
  /** Downtown centre. */
  cbd: P2;
  majors: Major[];
  district: (x: number, z: number) => District;
  /** Side-street layout per area; null = default (district spacing, turned to the area's main road). */
  side: (a: AreaInfo, rng: RNG) => SideSpec | null;
  /** Cut block corners by this much (Barcelona's chamfers). */
  chamfer: number;
  /** A name for a major area (or null). */
  areaName: (a: AreaInfo, index: number) => string | null;
  /** Where the big landmarks want to be: [u, w] in the city frame, as fractions of R. */
  landmarkBias: { mosque: P2; university: P2; hospital: P2; stadium: P2 };
}

export interface PlanCtx {
  rng: RNG;
  noise: Noise2D;
  map: TerrainMap;
  h0: (x: number, z: number) => number;
  city: Site;
  /** Bridge landing (or the waterfront point downtown faces). */
  landing: P2;
  /** Unit vector inland. */
  v: P2;
  /** Unit vector along the coast. */
  along: P2;
  R: number;
  /** Industry / port side along the coast: +1 or -1 in `along`. */
  indSign: number;
}

export function pickPlan(rng: RNG, forced?: string | null): PlanType {
  if (forced && (PLAN_TYPES as string[]).includes(forced)) return forced as PlanType;
  return rng.weighted<PlanType>([['radial', 1], ['grid', 1], ['sectors', 1], ['oldcity', 1]]);
}

export function makeCityPlan(type: PlanType, ctx: PlanCtx): CityPlan {
  switch (type) {
    case 'grid':
      return gridPlan(ctx);
    case 'sectors':
      return sectorPlan(ctx);
    case 'oldcity':
      return oldCityPlan(ctx);
    default:
      return radialPlan(ctx);
  }
}

// ---------------------------------------------------------------- frame helpers

function framed(ctx: PlanCtx, c: P2) {
  const { v, along } = ctx;
  return {
    at: (u: number, w: number): P2 => [c[0] + along[0] * u + v[0] * w, c[1] + along[1] * u + v[1] * w],
    uw: (x: number, z: number): [number, number] => {
      const dx = x - c[0];
      const dz = z - c[1];
      return [dx * along[0] + dz * along[1], dx * v[0] + dz * v[1]];
    },
  };
}

/** Distance from (x, z) to the sea, marching seaward (capped at `cap`). */
function coastDist(ctx: PlanCtx, x: number, z: number, cap = 500): number {
  for (let d = 0; d < cap; d += 20) if (ctx.h0(x - ctx.v[0] * d, z - ctx.v[1] * d) < 0.5) return d;
  return cap;
}

/**
 * Shared zoning: concentric rings round the CBD, a Hoyt sector of industry / port on one side of the
 * coast and the upmarket district on the other, sub-centres where the plan says so.
 */
function zoning(ctx: PlanCtx, cbd: P2, o: { isCbd: (u: number, w: number, dc: number) => boolean; isOld?: (x: number, z: number) => boolean; isMarkaz?: (x: number, z: number) => boolean; rings?: [number, number, number] }) {
  const { R, indSign, noise } = ctx;
  const f = framed(ctx, cbd);
  const [rInner, rMid] = o.rings ?? [0.5, 0.8, 1];
  return (x: number, z: number): District => {
    const [u, w] = f.uw(x, z);
    const dc = Math.hypot(u, w) / R + 0.06 * noise.fbm(x * 0.003, z * 0.003, 2);
    if (o.isOld?.(x, z)) return 'oldtown';
    if (o.isCbd(u, w, dc)) return 'cbd';
    // Hoyt sector: industry along the coast and the highway on one side...
    if (u * indSign > R * 0.45 && dc > 0.3) {
      const cd = coastDist(ctx, x, z, 300);
      if (cd < 260) return 'port';
      // A bounded industrial belt, not the whole flank of the city.
      if (w < R * 0.45 && w > -R * 0.6 && u * indSign < R * 1.15) return 'industrial';
    }
    if (o.isMarkaz?.(x, z)) return 'markaz';
    // ...and the upmarket district on the other, by the water.
    if (u * indSign < -R * 0.25 && dc > 0.32 && coastDist(ctx, x, z, 420) < 400) return 'elite';
    if (dc < rInner) return 'inner';
    if (dc < rMid) return 'midres';
    return 'suburb';
  };
}

// ---------------------------------------------------------------- road shapes

/** A gently wandering road from `start` heading `dir` for `len` metres, a point every `step`. */
export function wander(rng: RNG, noise: Noise2D, start: P2, dir: P2, len: number, step: number, curl: number): P2[] {
  const pts: P2[] = [start];
  let a = Math.atan2(dir[1], dir[0]);
  let [x, z] = start;
  const off = rng.range(0, 100);
  for (let s = 0; s < len; s += step) {
    a += curl * noise.noise(off + s * 0.004, off * 0.7);
    x += Math.cos(a) * step;
    z += Math.sin(a) * step;
    pts.push([x, z]);
  }
  return pts;
}

/** A ring road round `c` of radius r (warped by `warp`), one point every ~45 m. */
export function ring(noise: Noise2D, c: P2, r: number, warp: number, hw: number, belt = 0): Major {
  const n = Math.max(12, Math.round((Math.PI * 2 * r) / 45));
  const pts: P2[] = [];
  const off = c[0] * 0.01;
  for (let k = 0; k <= n; k++) {
    const a = (k / n) * Math.PI * 2;
    const rr = r * (1 + warp * noise.fbm(Math.cos(a) * 1.3 + off, Math.sin(a) * 1.3 - off, 2));
    pts.push([c[0] + Math.cos(a) * rr, c[1] + Math.sin(a) * rr]);
  }
  return { pts, hw, belt };
}

/** A road round a site's outline, scaled by k about its centre. */
export function perimeter(s: Site, k: number, hw: number): Major {
  const pts = s.outline.map(([x, z]) => [s.x + (x - s.x) * k, s.z + (z - s.z) * k] as P2);
  pts.push(pts[0]);
  return { pts, hw };
}

/** A drive following the coast `inland` metres in, across the city's width. */
export function waterfront(ctx: PlanCtx, c: P2, inland: number, hw: number): Major[] {
  const { v, along, R, h0 } = ctx;
  const pts: P2[] = [];
  for (let u = -R * 1.4; u <= R * 1.4; u += 40) {
    let found: P2 | null = null;
    for (let w = -R * 1.2; w < R * 0.6; w += 6) {
      const x = c[0] + along[0] * u + v[0] * w;
      const z = c[1] + along[1] * u + v[1] * w;
      if (h0(x, z) > 1.5) {
        found = [x + v[0] * inland, z + v[1] * inland];
        break;
      }
    }
    if (found) pts.push(found);
  }
  for (let it = 0; it < 3; it++) for (let i = 1; i < pts.length - 1; i++) pts[i] = [(pts[i - 1][0] + pts[i][0] * 2 + pts[i + 1][0]) / 4, (pts[i - 1][1] + pts[i][1] * 2 + pts[i + 1][1]) / 4];
  return pts.length > 2 ? [{ pts, hw }] : [];
}

function line(a: P2, b: P2, step = 45): P2[] {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const n = Math.max(1, Math.round(L / step));
  return Array.from({ length: n + 1 }, (_, k) => [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n] as P2);
}

// ---------------------------------------------------------------- radial (Paris)

function radialPlan(ctx: PlanCtx): CityPlan {
  const { rng, noise, R, v, landing, city, indSign } = ctx;
  const c: P2 = [landing[0] + v[0] * R * 0.3, landing[1] + v[1] * R * 0.3];
  const f = framed(ctx, c);
  const majors: Major[] = [{ pts: wander(rng, noise, landing, v, R * 1.6, 45, 0.05), hw: 7.5 }];
  const n = 7;
  const a0 = Math.atan2(v[1], v[0]);
  for (let k = 1; k < n; k++) {
    const a = a0 + (k / n) * Math.PI * 2 + rng.range(-0.18, 0.18);
    majors.push({ pts: wander(rng, noise, c, [Math.cos(a), Math.sin(a)], R * 1.7, 45, 0.09), hw: 7 });
  }
  for (const [rf, hw] of [[0.28, 6], [0.55, 6.5], [0.85, 6], [1.18, 6], [1.5, 5.5]] as [number, number][]) majors.push(ring(noise, c, R * rf, 0.08, hw));
  majors.push(perimeter(city, 0.96, 5), ...waterfront(ctx, c, 45, 6));
  const district = zoning(ctx, c, {
    isCbd: (_u, _w, dc) => dc < 0.26,
    // The old quarter: the waterfront flank of downtown, away from the port.
    isOld: (x, z) => {
      const [u, w] = f.uw(x, z);
      return Math.hypot(u, w) / R < 0.46 && u * indSign < -R * 0.08 && w < R * 0.2;
    },
  });
  const names = new Map<District, string[]>([
    ['cbd', ['Downtown']],
    ['oldtown', ['Old Quarter']],
    ['port', ['Port']],
    ['industrial', ['Industrial Estate']],
    ['elite', ['Bayside', 'Les Hauts']],
    ['inner', ['Saint-Michel', 'Opera', 'Le Marais', 'Bastille']],
    ['midres', ['Belleville', 'Montmartre', 'Batignolles', 'La Villette']],
    ['suburb', ['Neuilly', 'Vincennes', 'Clichy', 'Montreuil', 'Boulogne']],
  ]);
  return {
    type: 'radial',
    variant: 'Paris',
    cbd: c,
    majors,
    district,
    side: () => null,
    chamfer: 0,
    areaName: nameBy(names),
    landmarkBias: { mosque: [-indSign * 0.25, 0.05], university: [-0.3, 0.95], hospital: [0.2, 0.4], stadium: [0.4, 0.75] },
  };
}

// ---------------------------------------------------------------- grid (Barcelona / Manhattan)

function gridPlan(ctx: PlanCtx): CityPlan {
  const { rng, noise, R, v, along, landing, city, indSign } = ctx;
  const eixample = rng.chance(0.55);
  const c: P2 = [landing[0] + v[0] * R * 0.32, landing[1] + v[1] * R * 0.32];
  const f = framed(ctx, c);
  // Block pitch (centreline to centreline) along and across; avenues every few lines.
  const pu = eixample ? 118 : 250;
  const pw = eixample ? 118 : 82;
  const avEveryU = eixample ? 3 : 1;
  const avEveryW = eixample ? 3 : 5;
  const ext = R * 1.8;
  const majors: Major[] = [];
  for (let k = -Math.ceil(ext / pu); k <= Math.ceil(ext / pu); k++) {
    if (k % avEveryU !== 0) continue;
    majors.push({ pts: line(f.at(k * pu, -ext), f.at(k * pu, ext)), hw: eixample ? 7.5 : 7 });
  }
  for (let k = -Math.ceil(ext / pw); k <= Math.ceil(ext / pw); k++) {
    if (k % avEveryW !== 0) continue;
    majors.push({ pts: line(f.at(-ext, k * pw), f.at(ext, k * pw)), hw: 7 });
  }
  // Diagonals: Barcelona's Diagonal (straight, 45 degrees) / Manhattan's Broadway (wandering, shallow).
  if (eixample) {
    const d = 0.75 * (rng.chance(0.5) ? 1 : -1);
    const dir: P2 = [along[0] * Math.cos(d) + v[0] * Math.sin(d), along[1] * Math.cos(d) + v[1] * Math.sin(d)];
    majors.push({ pts: line([c[0] - dir[0] * ext, c[1] - dir[1] * ext], [c[0] + dir[0] * ext, c[1] + dir[1] * ext]), hw: 8 });
  } else {
    const a0 = Math.atan2(v[1], v[0]) + 0.35 * (rng.chance(0.5) ? 1 : -1);
    const start: P2 = [c[0] - Math.cos(a0) * R * 1.2, c[1] - Math.sin(a0) * R * 1.2];
    majors.push({ pts: wander(rng, noise, start, [Math.cos(a0), Math.sin(a0)], R * 2.6, 45, 0.06), hw: 7 });
  }
  majors.push(perimeter(city, 0.96, 5), ...waterfront(ctx, c, 45, 6));
  const district = zoning(ctx, c, {
    isCbd: (u, w, dc) => (eixample ? dc < 0.25 : Math.abs(w - R * 0.15) < R * 0.22 && Math.abs(u) < R * 0.45),
    // The medieval core (Barcelona's Gothic Quarter) by the old harbour, outside the grid.
    isOld: (x, z) => {
      const [u, w] = f.uw(x, z);
      return eixample && Math.hypot(u + indSign * R * 0.18, w + R * 0.18) < R * 0.24;
    },
  });
  const names = new Map<District, string[]>(
    eixample
      ? [['cbd', ['Eixample']], ['oldtown', ['Gothic Quarter']], ['port', ['Port Vell']], ['industrial', ['Poblenou']], ['elite', ['Pedralbes']], ['inner', ['Gracia', 'Sant Antoni']], ['midres', ['Sants', 'Les Corts', 'Horta']], ['suburb', ['Sarria', 'Nou Barris']]]
      : [['cbd', ['Midtown']], ['port', ['Red Hook']], ['industrial', ['Long Island City']], ['elite', ['Upper East Side']], ['inner', ['Chelsea', 'Gramercy', 'Murray Hill']], ['midres', ['Harlem', 'Hell\'s Kitchen', 'East Village']], ['suburb', ['Inwood', 'Astoria', 'Flushing']], ['oldtown', ['Downtown']]],
  );
  return {
    type: 'grid',
    variant: eixample ? 'Barcelona' : 'Manhattan',
    cbd: c,
    majors,
    district,
    side: (a) =>
      a.district === 'oldtown'
        ? null
        : { dir: along, origin: c, stepA: pu, stepB: pw, offA: 0, offB: 0, hw: eixample ? 5 : 4.5, irregular: false, skipEvery: 0 },
    chamfer: eixample ? 11 : 0,
    areaName: nameBy(names),
    landmarkBias: { mosque: [indSign * -0.2, 0.3], university: [0.4, 0.9], hospital: [-0.3, 0.5], stadium: [-0.5, 0.8] },
  };
}

// ---------------------------------------------------------------- sectors (Islamabad)

function sectorPlan(ctx: PlanCtx): CityPlan {
  const { rng, R, v, along, landing, city } = ctx;
  const S = Math.round(R * 0.44);
  // The grid starts a little inland of the waterfront; the main avenue runs straight inland.
  const o: P2 = [landing[0] + v[0] * S * 0.25, landing[1] + v[1] * S * 0.25];
  const f = framed(ctx, o);
  const ext = R * 1.9;
  const majors: Major[] = [];
  for (let k = -Math.ceil(ext / S); k <= Math.ceil(ext / S); k++) {
    // Columns of sectors are split by avenues; the k = 0 one is the main avenue.
    majors.push({ pts: line(f.at(k * S + S / 2, -S * 0.3), f.at(k * S + S / 2, ext)), hw: 9, belt: 22 });
  }
  for (let k = 0; k <= Math.ceil(ext / S); k++) majors.push({ pts: line(f.at(-ext, k * S), f.at(ext, k * S)), hw: 9, belt: 22 });
  majors.push({ pts: line(f.at(0, -S * 0.3), f.at(0, ext)), hw: 10 });
  majors.push(perimeter(city, 0.96, 5), ...waterfront(ctx, o, 45, 6));
  const center = (x: number, z: number): [number, number, number, number] => {
    const [u, w] = f.uw(x, z);
    const i = Math.floor((u + S / 2) / S);
    const j = Math.floor(w / S);
    return [i, j, i * S, (j + 0.5) * S];
  };
  const district = zoning(ctx, f.at(0, S * 1.2), {
    // The Blue Area: towers along the main avenue through the middle rows.
    isCbd: (u, w) => Math.abs(u) < 0.28 * S && w > -S * 0.4 && w < S * 1.3,
    isMarkaz: (x, z) => {
      const [u, w] = f.uw(x, z);
      const [, , cu, cw] = center(x, z);
      return Math.abs(u - cu) < S * 0.16 && Math.abs(w - cw) < S * 0.16;
    },
    rings: [0.45, 0.95, 1],
  });
  const letters = ['I', 'H', 'G', 'F', 'E', 'D'];
  const jitter = rng.range(-0.06, 0.06);
  const dir: P2 = [along[0] * Math.cos(jitter) + v[0] * Math.sin(jitter), along[1] * Math.cos(jitter) + v[1] * Math.sin(jitter)];
  return {
    type: 'sectors',
    variant: 'Islamabad',
    cbd: f.at(0, S * 0.5),
    majors,
    district,
    side: (a) => {
      if (a.district === 'industrial' || a.district === 'port') return null;
      const [, , cu, cw] = center(a.c[0], a.c[1]);
      return { dir, origin: f.at(cu, cw), stepA: S / 5, stepB: S / 6.5, offA: S / 10, offB: S / 13, hw: 4, irregular: false };
    },
    chamfer: 0,
    areaName: (a) => {
      if (a.area < S * S * 0.45) return null;
      const [i, j] = center(a.c[0], a.c[1]);
      const letter = letters[Math.max(0, Math.min(letters.length - 1, j))];
      return a.district === 'cbd' ? 'Blue Area' : `${letter}-${7 + i}`;
    },
    landmarkBias: { mosque: [0, 2.0], university: [0.9, 1.9], hospital: [-0.6, 1.2], stadium: [1.0, 1.1] },
  };
}

// ---------------------------------------------------------------- old city + phases (Lahore)

function oldCityPlan(ctx: PlanCtx): CityPlan {
  const { rng, noise, R, v, landing, city, indSign } = ctx;
  const oc: P2 = [landing[0] + v[0] * R * 0.3, landing[1] + v[1] * R * 0.3];
  const oR = R * 0.2;
  const f = framed(ctx, oc);
  const majors: Major[] = [
    // The Circular Road round the walled city, with its garden ring.
    ring(noise, oc, oR, 0.05, 6.5, 26),
    // The Mall: from the waterfront through the gate and on inland.
    { pts: wander(rng, noise, landing, v, R * 1.6, 45, 0.04), hw: 8 },
  ];
  const a0 = Math.atan2(v[1], v[0]);
  for (let k = 1; k < 6; k++) {
    const a = a0 + (k / 6) * Math.PI * 2 + rng.range(-0.2, 0.2);
    // Start inside the circular road so the radial always crosses it (a dangling end would be pruned).
    const start: P2 = [oc[0] + Math.cos(a) * oR * 0.8, oc[1] + Math.sin(a) * oR * 0.8];
    majors.push({ pts: wander(rng, noise, start, [Math.cos(a), Math.sin(a)], R * 1.6, 45, 0.12), hw: 7 });
  }
  // Canal road / ring road: big loose loops further out.
  for (const [rf, hw] of [[0.62, 6.5], [1.05, 7], [1.45, 6]] as [number, number][]) majors.push(ring(noise, oc, R * rf, 0.12, hw));
  majors.push(perimeter(city, 0.96, 5), ...waterfront(ctx, oc, 45, 6));
  const inOld = (x: number, z: number) => Math.hypot(x - oc[0], z - oc[1]) < oR * 0.97;
  const district = zoning(ctx, [oc[0] + v[0] * R * 0.35, oc[1] + v[1] * R * 0.35], {
    isOld: inOld,
    isCbd: (u, w, dc) => dc < 0.22,
  });
  // Civil Lines: the colonial district next to the old city, on the upmarket side.
  const district2 = (x: number, z: number): District => {
    const d = district(x, z);
    const [u, w] = f.uw(x, z);
    if (d !== 'oldtown' && d !== 'cbd' && d !== 'port' && d !== 'industrial' && Math.hypot(u, w) < R * 0.5 && u * indSign < 0) return 'elite';
    return d;
  };
  const phases = ['DHA Phase 1', 'DHA Phase 2', 'DHA Phase 3', 'DHA Phase 4', 'DHA Phase 5', 'DHA Phase 6', 'Model Town', 'Gulberg', 'Johar Town', 'Garden Town', 'Faisal Town', 'Township', 'Iqbal Town', 'Wapda Town'];
  let pi = 0;
  return {
    type: 'oldcity',
    variant: 'Lahore',
    cbd: [oc[0] + v[0] * R * 0.35, oc[1] + v[1] * R * 0.35],
    majors,
    district: district2,
    side: (a, r) => {
      if (a.district === 'oldtown') return null;
      // Each housing scheme was planned on its own: its own grid angle.
      const ang = a.ang + r.range(-0.6, 0.6);
      return { dir: [Math.cos(ang), Math.sin(ang)], origin: a.c, stepA: a.district === 'elite' ? 150 : 110, stepB: a.district === 'elite' ? 110 : 62, offA: r.range(0, 60), offB: r.range(0, 40), hw: a.district === 'elite' ? 4.5 : 4, irregular: false };
    },
    chamfer: 0,
    areaName: (a) => {
      if (a.district === 'oldtown') return 'Walled City';
      if (a.district === 'elite') return 'Civil Lines';
      if (a.district === 'cbd') return 'The Mall';
      if (a.district === 'port') return 'Port Qasim';
      if (a.district === 'industrial') return 'Kot Lakhpat';
      if (a.area < 90000) return null;
      return phases[pi++ % phases.length];
    },
    landmarkBias: { mosque: [0, 0], university: [0.5, 1.1], hospital: [-0.4, 0.7], stadium: [0.6, 0.9] },
  };
}

function nameBy(names: Map<District, string[]>) {
  const used = new Map<District, number>();
  return (a: AreaInfo): string | null => {
    const list = names.get(a.district);
    if (!list || a.area < 60000) return null;
    const k = used.get(a.district) ?? 0;
    used.set(a.district, k + 1);
    return k < list.length ? list[k] : null;
  };
}
