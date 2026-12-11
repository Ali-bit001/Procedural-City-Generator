/**
 * Corner buildings for the angled corners of city blocks (where avenues meet at other than a right angle
 * and rectangular lots leave a wedge empty).
 *
 *   Lot      -> convex outline: the block corner at index 0, the first street edge 0 -> 1 (z = 0), the
 *               second street edge from the last vertex back to the corner
 *   Building -> wings: two wings following both streets round a back courtyard (a concave V / L
 *               footprint made of two convex volumes) when both frontages are long enough
 *             | wedge: the whole outline, set back from the streets (a "flatiron")
 *   Height   -> by district (offices downtown, flats and shops elsewhere), with a lit crown band on tall ones
 */
import { RNG } from '../../core/rng';
import { jitterHex } from '../../core/color';
import { MIDRISE_PALETTES, TOWER_PALETTES } from '../styles/palettes';
import type { HouseModel, PolyMass, Prop, WindowStyle } from '../spec';

type Pt = [number, number];

export interface CornerSpec {
  seed: number;
  lotWidth: number;
  lotDepth: number;
  /** Convex lot outline in lot coordinates (the chamfered corner cut off). */
  poly: Pt[];
  /** The street corner (where the two street lines meet) and the far ends of the two frontages. */
  corner?: [Pt, Pt, Pt];
  /** Floors range. */
  floors: [number, number];
  /** Downtown: glass and stone offices; otherwise painted plaster flats over shops. */
  office: boolean;
}

const sub = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]];
const add = (a: Pt, b: Pt): Pt => [a[0] + b[0], a[1] + b[1]];
const mul = (a: Pt, k: number): Pt => [a[0] * k, a[1] * k];
const len = (a: Pt) => Math.hypot(a[0], a[1]);
const unit = (a: Pt): Pt => mul(a, 1 / (len(a) || 1));
/** Inward normal of edge a -> b for a polygon wound like the lot outline (interior to the left in x-z). */
const inward = (a: Pt, b: Pt): Pt => {
  const t = unit(sub(b, a));
  return [-t[1], t[0]];
};

/** Intersection of the lines p + s*u and q + t*v (null if parallel). */
function meet(p: Pt, u: Pt, q: Pt, v: Pt): Pt | null {
  const den = u[0] * v[1] - u[1] * v[0];
  if (Math.abs(den) < 1e-6) return null;
  const s = ((q[0] - p[0]) * v[1] - (q[1] - p[1]) * v[0]) / den;
  return add(p, mul(u, s));
}

/** Convex polygon `P` cut down to the convex region `C` (Sutherland-Hodgman), or null if little is left. */
function clipConvex(P: Pt[], C: Pt[]): Pt[] | null {
  // Orientation of C, so "inside" is the same side of every edge.
  let area = 0;
  for (let i = 0; i < C.length; i++) area += C[i][0] * C[(i + 1) % C.length][1] - C[(i + 1) % C.length][0] * C[i][1];
  const sgn = Math.sign(area) || 1;
  let out = P;
  for (let i = 0; i < C.length && out.length; i++) {
    const a = C[i];
    const b = C[(i + 1) % C.length];
    const side = (p: Pt) => sgn * ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]));
    const next: Pt[] = [];
    for (let k = 0; k < out.length; k++) {
      const p = out[k];
      const q = out[(k + 1) % out.length];
      const sp = side(p);
      const sq = side(q);
      if (sp >= 0) next.push(p);
      if ((sp >= 0) !== (sq >= 0)) {
        const f = sp / (sp - sq);
        next.push([p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f]);
      }
    }
    out = next;
  }
  let a2 = 0;
  for (let i = 0; i < out.length; i++) a2 += out[i][0] * out[(i + 1) % out.length][1] - out[(i + 1) % out.length][0] * out[i][1];
  return out.length >= 3 && Math.abs(a2) / 2 > 15 ? out : null;
}

/** The convex polygon shrunk by `d` on every edge (null if it vanishes). */
function insetConvex(P: Pt[], d: number): Pt[] | null {
  const n = P.length;
  const lines = P.map((a, i) => {
    const b = P[(i + 1) % n];
    return { p: add(a, mul(inward(a, b), d)), u: unit(sub(b, a)) };
  });
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const A = lines[(i + n - 1) % n];
    const B = lines[i];
    const q = meet(A.p, A.u, B.p, B.u);
    if (!q) return null;
    out.push(q);
  }
  // Still wound the same way and not inverted.
  let area = 0;
  for (let i = 0; i < n; i++) area += out[i][0] * out[(i + 1) % n][1] - out[(i + 1) % n][0] * out[i][1];
  let area0 = 0;
  for (let i = 0; i < n; i++) area0 += P[i][0] * P[(i + 1) % n][1] - P[(i + 1) % n][0] * P[i][1];
  return Math.sign(area) === Math.sign(area0) && Math.abs(area) > 20 ? out : null;
}

export function generateCorner(spec: CornerSpec): HouseModel {
  const rng = new RNG(spec.seed);
  const P = spec.poly;
  const n = P.length;
  const [V, A1, A2] = spec.corner ?? [P[0], P[1], P[n - 1]]; // the corner, the far ends along both streets
  const u1 = unit(sub(A1, V));
  const u2 = unit(sub(A2, V));
  // Into the block from each street (the side the lot is on).
  const mid: Pt = [P.reduce((s, p) => s + p[0], 0) / n, P.reduce((s, p) => s + p[1], 0) / n];
  const toward = (o: Pt, dir: Pt): Pt => {
    const nn: Pt = [-dir[1], dir[0]];
    return (mid[0] - o[0]) * nn[0] + (mid[1] - o[1]) * nn[1] >= 0 ? nn : mul(nn, -1);
  };
  const n1 = toward(V, u1);
  const n2 = toward(V, u2);
  const body = insetConvex(P, 0.8);
  const floors = rng.int(spec.floors[0], spec.floors[1]);
  let facade: WindowStyle;
  let frame: string;
  let roof: string;
  let paving: string;
  if (spec.office) {
    const glass = rng.chance(0.6);
    const pal = TOWER_PALETTES[glass ? 'glass' : 'stone'];
    facade = glass ? 'curtain' : 'grid';
    frame = jitterHex(rng.pick(pal.frames), rng, 0.03);
    roof = rng.pick(pal.roofs);
    paving = rng.pick(pal.paving);
  } else {
    const pal = MIDRISE_PALETTES[rng.pick(['southAsian', 'mainStreet', 'modern'] as const)];
    facade = 'grid';
    frame = jitterHex(rng.pick(pal.walls), rng, 0.04);
    roof = rng.pick(pal.roofs);
    paving = rng.pick(pal.paving);
  }
  const fh = spec.office ? rng.range(3.7, 4.0) : rng.range(3.1, 3.4);
  const setback = 0.8;
  const leg1 = len(sub(A1, V));
  const leg2 = len(sub(A2, V));
  const depth = Math.min(rng.range(10, 14), Math.min(leg1, leg2) * 0.42);
  const polyMasses: PolyMass[] = [];
  const mass = (poly: Pt[], f: number): PolyMass => ({
    poly, baseY: 0, floors: f, floorHeight: fh, facade, frameColor: frame, lobby: spec.office, roofColor: roof, litChance: spec.office ? 0.55 : 0.45, parapet: true,
  });
  // The two streets, set back a little.
  const s1p = add(V, mul(n1, setback));
  const s2p = add(V, mul(n2, setback));
  const Vs = meet(s1p, u1, s2p, u2) ?? V;
  let label = 'wedge';
  const wings = leg1 > depth * 1.8 && leg2 > depth * 1.8 && rng.chance(0.7);
  if (wings) {
    // Two wings: the inner corner where the back lines of both meet; each wing a convex quad.
    const back1 = add(Vs, mul(n1, depth));
    const back2 = add(Vs, mul(n2, depth));
    const inner = meet(back1, u1, back2, u2);
    const e1 = add(Vs, mul(u1, leg1 - setback * 2));
    const e2 = add(Vs, mul(u2, leg2 - setback * 2));
    const wingA = inner && body ? clipConvex([Vs, e1, add(e1, mul(n1, depth)), inner], body) : null;
    const wingB = inner && body ? clipConvex([Vs, inner, add(e2, mul(n2, depth)), e2], body) : null;
    if (wingA && wingB) {
      label = 'two wings round a courtyard';
      polyMasses.push(mass(wingA, floors), mass(wingB, rng.chance(0.4) ? Math.max(spec.floors[0], floors - rng.int(1, 3)) : floors));
    }
  }
  if (!polyMasses.length) {
    if (body) {
      polyMasses.push(mass(body, floors));
      // Downtown wedges step back once near the top.
      if (spec.office && floors > 10 && rng.chance(0.6)) {
        const k = rng.int(3, 6);
        polyMasses[0].floors = floors - k;
        const top = insetConvex(body, rng.range(2, 3.5));
        if (top) polyMasses.push({ ...mass(top, k), baseY: (floors - k) * fh, lobby: false });
        else polyMasses[0].floors = floors;
      }
    }
  }
  const height = Math.max(0, ...polyMasses.map((m) => m.baseY + m.floors * m.floorHeight));
  const tallest = polyMasses.reduce((a, b) => (b.baseY + b.floors * b.floorHeight > a.baseY + a.floors * a.floorHeight ? b : a), polyMasses[0]);
  if (tallest && spec.office) tallest.crownLight = rng.chance(0.4);
  // Rooftop clutter: water tanks on the flats, AC units on the offices.
  const props: Prop[] = [];
  for (const m of polyMasses) {
    const cx = m.poly.reduce((s, p) => s + p[0], 0) / m.poly.length;
    const cz = m.poly.reduce((s, p) => s + p[1], 0) / m.poly.length;
    const y = m.baseY + m.floors * m.floorHeight + 0.02;
    if (m.baseY > 0) continue;
    props.push(spec.office ? { kind: 'acUnit', x: cx, y, z: cz, rot: 0, color: '#cfd2d4' } : { kind: 'waterTank', x: cx, y, z: cz, rot: 0, color: rng.pick(['#2b2b2b', '#1f6fb5', '#f2f2f2']) });
  }
  return {
    seed: spec.seed,
    style: spec.office ? 'office' : 'flats',
    lot: { width: spec.lotWidth, depth: spec.lotDepth, poly: P },
    lawnColor: paving,
    trimColor: frame,
    foundationColor: '#8f8a83',
    pavingColor: paving,
    masses: [],
    openings: [],
    porches: [],
    chimneys: [],
    driveways: [],
    paths: [],
    fences: [],
    trees: [],
    balconies: [],
    paved: true,
    polyMasses,
    height,
    props,
    lights: [],
    streetTreeXs: [],
    info: {
      type: spec.office ? 'corner offices' : 'corner flats',
      footprint: label,
      floors: String(floors),
      height: `${Math.round(height)} m`,
      volumes: polyMasses.length,
      lot: `${spec.lotWidth.toFixed(1)} × ${spec.lotDepth.toFixed(1)} m (angled corner)`,
    },
  };
}
