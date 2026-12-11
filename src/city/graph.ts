import * as DM from '../core/dmath';
/**
 * Planar road graph: merge any set of road polylines into one network (crossings split, nearby ends
 * snapped together, short stubs dropped), then trace its faces - the city blocks.
 *
 * Plus the polygon helpers the block / lot packing needs: area, containment, inset (offset) polygons,
 * rectangle overlap.
 */

export type P2 = [number, number];

export interface GraphEdge {
  a: number;
  b: number;
  /** Asphalt half width. */
  hw: number;
  major: boolean;
  /** Green belt width kept clear beside this road (sector avenues, the old city's garden ring). */
  belt: number;
  /** A railway, not a road. */
  rail: boolean;
}

export interface Face {
  /** Node indices, counter-clockwise (positive area in x/z with the shoelace formula below). */
  nodes: number[];
  /** Edge index for each side: side i runs nodes[i] -> nodes[i + 1]. */
  edges: number[];
  area: number;
}

interface Seg {
  a: P2;
  b: P2;
  hw: number;
  major: boolean;
  belt: number;
  rail: boolean;
}

export class RoadGraph {
  nodes: P2[] = [];
  edges: GraphEdge[] = [];
  private segs: Seg[] = [];

  addPolyline(pts: P2[], hw: number, major: boolean, belt = 0, rail = false): void {
    for (let i = 0; i + 1 < pts.length; i++) {
      if (Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]) > 0.5) this.segs.push({ a: pts[i], b: pts[i + 1], hw, major, belt, rail });
    }
  }

  /**
   * Split every segment at its crossings with the others, snap points within `snap` metres together,
   * and build unique edges. Then repeatedly drop dangling stubs shorter than `minStub`.
   */
  build(snap = 7, minStub = 22): void {
    const S = this.segs;
    // Crossings: spatial hash on 60 m cells.
    const cellSize = 60;
    const grid = new Map<string, number[]>();
    S.forEach((s, i) => {
      const x0 = Math.floor(Math.min(s.a[0], s.b[0]) / cellSize);
      const x1 = Math.floor(Math.max(s.a[0], s.b[0]) / cellSize);
      const z0 = Math.floor(Math.min(s.a[1], s.b[1]) / cellSize);
      const z1 = Math.floor(Math.max(s.a[1], s.b[1]) / cellSize);
      for (let x = x0; x <= x1; x++) {
        for (let z = z0; z <= z1; z++) {
          const k = `${x},${z}`;
          let l = grid.get(k);
          if (!l) grid.set(k, (l = []));
          l.push(i);
        }
      }
    });
    const cuts: number[][] = S.map(() => [0, 1]);
    const seen = new Set<number>();
    for (const list of grid.values()) {
      for (let p = 0; p < list.length; p++) {
        for (let q = p + 1; q < list.length; q++) {
          const i = Math.min(list[p], list[q]);
          const j = Math.max(list[p], list[q]);
          const key = i * 1_000_003 + j;
          if (seen.has(key)) continue;
          seen.add(key);
          const t = segX(S[i].a, S[i].b, S[j].a, S[j].b);
          if (t) {
            cuts[i].push(t[0]);
            cuts[j].push(t[1]);
          }
        }
      }
    }
    // Nodes with snapping (hash on snap-sized cells).
    const nodeGrid = new Map<string, number[]>();
    const nodeAt = (p: P2): number => {
      const cx = Math.floor(p[0] / snap);
      const cz = Math.floor(p[1] / snap);
      let best = -1;
      let bd = snap;
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          for (const n of nodeGrid.get(`${cx + dx},${cz + dz}`) ?? []) {
            const d = Math.hypot(this.nodes[n][0] - p[0], this.nodes[n][1] - p[1]);
            if (d < bd) {
              bd = d;
              best = n;
            }
          }
        }
      }
      if (best >= 0) return best;
      this.nodes.push([p[0], p[1]]);
      const k = `${cx},${cz}`;
      let l = nodeGrid.get(k);
      if (!l) nodeGrid.set(k, (l = []));
      l.push(this.nodes.length - 1);
      return this.nodes.length - 1;
    };
    // Majors first, so their points win the snapping.
    const order = S.map((_, i) => i).sort((a, b) => Number(S[b].major) - Number(S[a].major));
    const edgeMap = new Map<string, number>();
    for (const i of order) {
      const s = S[i];
      const ts = [...new Set(cuts[i].map((t) => Math.round(t * 1e5) / 1e5))].sort((a, b) => a - b);
      let prev = nodeAt(lerp2(s.a, s.b, ts[0]));
      for (let k = 1; k < ts.length; k++) {
        const cur = nodeAt(lerp2(s.a, s.b, ts[k]));
        if (cur !== prev) {
          const key = prev < cur ? `${prev},${cur}` : `${cur},${prev}`;
          const e = edgeMap.get(key);
          if (e === undefined) {
            edgeMap.set(key, this.edges.length);
            this.edges.push({ a: prev, b: cur, hw: s.hw, major: s.major, belt: s.belt, rail: s.rail });
          } else {
            this.edges[e].hw = Math.max(this.edges[e].hw, s.hw);
            this.edges[e].belt = Math.max(this.edges[e].belt, s.belt);
            this.edges[e].rail ||= s.rail;
            this.edges[e].major ||= s.major;
          }
        }
        prev = cur;
      }
    }
    this.pruneStubs(minStub);
    this.compact();
  }

  degree(): number[] {
    const d = new Array(this.nodes.length).fill(0);
    for (const e of this.edges) {
      d[e.a]++;
      d[e.b]++;
    }
    return d;
  }

  private pruneStubs(minStub: number): void {
    for (let pass = 0; pass < 6; pass++) {
      const d = this.degree();
      const before = this.edges.length;
      this.edges = this.edges.filter((e) => {
        const len = Math.hypot(this.nodes[e.a][0] - this.nodes[e.b][0], this.nodes[e.a][1] - this.nodes[e.b][1]);
        return !((d[e.a] === 1 || d[e.b] === 1) && len < minStub);
      });
      if (this.edges.length === before) break;
    }
  }

  /** Keep only nodes that have edges; reindex. */
  compact(): void {
    const used = new Map<number, number>();
    const nodes: P2[] = [];
    const id = (n: number) => {
      let m = used.get(n);
      if (m === undefined) {
        used.set(n, (m = nodes.length));
        nodes.push(this.nodes[n]);
      }
      return m;
    };
    this.edges = this.edges.map((e) => ({ ...e, a: id(e.a), b: id(e.b) }));
    this.nodes = nodes;
  }

  /** Drop every dead-end chain (repeatedly remove edges with a degree-1 end): only loops remain. */
  core(): void {
    for (;;) {
      const d = this.degree();
      const before = this.edges.length;
      this.edges = this.edges.filter((e) => d[e.a] > 1 && d[e.b] > 1);
      if (this.edges.length === before) break;
    }
    this.compact();
  }

  /** Remove edges by predicate, then compact. */
  removeEdges(drop: (e: GraphEdge, i: number) => boolean): void {
    this.edges = this.edges.filter((e, i) => !drop(e, i));
    this.compact();
  }

  /**
   * Bounded faces, traced by always taking the sharpest left turn. Returns CCW faces only (the outer
   * boundary of each component comes out clockwise and is skipped).
   */
  faces(): Face[] {
    const N = this.nodes;
    const out = new Map<number, { to: number; edge: number; ang: number }[]>();
    this.edges.forEach((e, i) => {
      for (const [u, v] of [[e.a, e.b], [e.b, e.a]]) {
        let l = out.get(u);
        if (!l) out.set(u, (l = []));
        l.push({ to: v, edge: i, ang: DM.atan2(N[v][1] - N[u][1], N[v][0] - N[u][0]) });
      }
    });
    for (const l of out.values()) l.sort((a, b) => a.ang - b.ang);
    const used = new Set<string>();
    const faces: Face[] = [];
    for (const [u0, list] of out) {
      for (const h of list) {
        const startKey = `${u0}>${h.to}`;
        if (used.has(startKey)) continue;
        const nodes: number[] = [];
        const edges: number[] = [];
        let u = u0;
        let cur = h;
        let ok = true;
        for (let guard = 0; guard < 400; guard++) {
          const key = `${u}>${cur.to}`;
          if (used.has(key)) {
            ok = key === startKey && nodes.length > 0;
            break;
          }
          used.add(key);
          nodes.push(u);
          edges.push(cur.edge);
          // At cur.to, the next half-edge is the one just clockwise of the way back (next in CCW order
          // after the reverse direction): that traces faces on the left.
          const v = cur.to;
          const lv = out.get(v)!;
          const back = DM.atan2(N[u][1] - N[v][1], N[u][0] - N[v][0]);
          let idx = lv.findIndex((x) => x.to === u && Math.abs(x.ang - back) < 1e-9);
          if (idx < 0) idx = lv.findIndex((x) => x.to === u);
          const next = lv[(idx - 1 + lv.length) % lv.length];
          u = v;
          cur = next;
          if (u === u0 && cur.to === h.to) {
            ok = true;
            break;
          }
        }
        if (!ok || nodes.length < 3) continue;
        const pts = nodes.map((n) => N[n]);
        const a = polyArea(pts);
        if (a > 0) faces.push({ nodes, edges, area: a });
      }
    }
    return faces;
  }
}

// ---------------------------------------------------------------- polygon helpers

export function lerp2(a: P2, b: P2, t: number): P2 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** Crossing parameters (t on ab, u on cd), endpoints included with a small tolerance. */
export function segCross(a: P2, b: P2, c: P2, d: P2): [number, number] | null {
  return segX(a, b, c, d);
}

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
  const eps = 1e-6;
  if (t < -eps || t > 1 + eps || u < -eps || u > 1 + eps) return null;
  return [Math.min(1, Math.max(0, t)), Math.min(1, Math.max(0, u))];
}

/** Signed area (positive = counter-clockwise in a right-handed x/z plane viewed with z down the page). */
export function polyArea(p: P2[]): number {
  let s = 0;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) s += (p[j][0] * p[i][1] - p[i][0] * p[j][1]);
  return s / 2;
}

export function inPoly(x: number, z: number, p: P2[]): boolean {
  let c = false;
  for (let a = 0, b = p.length - 1; a < p.length; b = a++) {
    const [xa, za] = p[a];
    const [xb, zb] = p[b];
    if (za > z !== zb > z && x < ((xb - xa) * (z - za)) / (zb - za) + xa) c = !c;
  }
  return c;
}

export function centroid(p: P2[]): P2 {
  let x = 0;
  let z = 0;
  for (const q of p) {
    x += q[0];
    z += q[1];
  }
  return [x / p.length, z / p.length];
}

/** Remove vertices where the outline barely turns (< `deg`) and very short edges. */
export function simplify(p: P2[], deg = 9, minEdge = 3): { pts: P2[]; keep: number[] } {
  let idx = p.map((_, i) => i);
  for (let pass = 0; pass < 4; pass++) {
    const next: number[] = [];
    const n = idx.length;
    if (n <= 3) break;
    for (let k = 0; k < n; k++) {
      const a = p[idx[(k - 1 + n) % n]];
      const b = p[idx[k]];
      const c = p[idx[(k + 1) % n]];
      const a1 = DM.atan2(b[1] - a[1], b[0] - a[0]);
      const a2 = DM.atan2(c[1] - b[1], c[0] - b[0]);
      let turn = Math.abs(a2 - a1);
      if (turn > Math.PI) turn = Math.PI * 2 - turn;
      const short = Math.hypot(c[0] - b[0], c[1] - b[1]) < minEdge && Math.hypot(b[0] - a[0], b[1] - a[1]) < minEdge;
      if (turn * (180 / Math.PI) < deg || short) continue;
      next.push(idx[k]);
    }
    if (next.length === idx.length || next.length < 3) break;
    idx = next;
  }
  return { pts: idx.map((i) => p[i]), keep: idx };
}

/**
 * Inset a CCW polygon by per-edge distances (edge i runs p[i] -> p[i+1]). Returns null if the result
 * folds over (too thin) or loses its orientation.
 */
export function inset(p: P2[], d: number[] | number): P2[] | null {
  const n = p.length;
  const dist = (i: number) => (typeof d === 'number' ? d : d[i]);
  // Offset line for each edge: a point and a direction; CCW -> inward normal is (-dz, dx).
  const lines = p.map((a, i) => {
    const b = p[(i + 1) % n];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const dx = (b[0] - a[0]) / L;
    const dz = (b[1] - a[1]) / L;
    const nx = -dz;
    const nz = dx;
    return { px: a[0] + nx * dist(i), pz: a[1] + nz * dist(i), dx, dz };
  });
  const out: P2[] = [];
  for (let i = 0; i < n; i++) {
    const l1 = lines[(i - 1 + n) % n];
    const l2 = lines[i];
    const den = l1.dx * l2.dz - l1.dz * l2.dx;
    if (Math.abs(den) < 1e-4) {
      out.push([l2.px, l2.pz]);
      continue;
    }
    const t = ((l2.px - l1.px) * l2.dz - (l2.pz - l1.pz) * l2.dx) / den;
    out.push([l1.px + l1.dx * t, l1.pz + l1.dz * t]);
  }
  if (polyArea(out) <= 0) return null;
  // Every inset edge must keep its direction (no folded edges).
  for (let i = 0; i < n; i++) {
    const a = out[i];
    const b = out[(i + 1) % n];
    const o = p[i];
    const q = p[(i + 1) % n];
    if ((b[0] - a[0]) * (q[0] - o[0]) + (b[1] - a[1]) * (q[1] - o[1]) <= 0) return null;
  }
  if (selfIntersects(out)) return null;
  return out;
}

export function selfIntersects(p: P2[]): boolean {
  const n = p.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const t = segX(p[i], p[(i + 1) % n], p[j], p[(j + 1) % n]);
      if (t && t[0] > 1e-4 && t[0] < 1 - 1e-4) return true;
    }
  }
  return false;
}

/** Rectangle as 4 corners. */
export type Rect4 = [P2, P2, P2, P2];

/** Separating-axis overlap test for two convex quads, shrunk by `tol` metres. */
export function quadsOverlap(a: Rect4, b: Rect4, tol = 0.3): boolean {
  for (const poly of [a, b]) {
    for (let i = 0; i < 4; i++) {
      const p = poly[i];
      const q = poly[(i + 1) % 4];
      const nx = -(q[1] - p[1]);
      const nz = q[0] - p[0];
      const L = Math.hypot(nx, nz) || 1;
      let amin = Infinity;
      let amax = -Infinity;
      let bmin = Infinity;
      let bmax = -Infinity;
      for (const v of a) {
        const s = (v[0] * nx + v[1] * nz) / L;
        amin = Math.min(amin, s);
        amax = Math.max(amax, s);
      }
      for (const v of b) {
        const s = (v[0] * nx + v[1] * nz) / L;
        bmin = Math.min(bmin, s);
        bmax = Math.max(bmax, s);
      }
      if (amax - tol <= bmin || bmax - tol <= amin) return false;
    }
  }
  return true;
}

/** Clip segment ab to the inside of polygon p: returns the inside pieces. */
export function clipToPoly(a: P2, b: P2, p: P2[]): [P2, P2][] {
  const ts = [0, 1];
  for (let i = 0; i < p.length; i++) {
    const t = segX(a, b, p[i], p[(i + 1) % p.length]);
    if (t) ts.push(t[0]);
  }
  ts.sort((x, y) => x - y);
  const out: [P2, P2][] = [];
  for (let k = 0; k + 1 < ts.length; k++) {
    if (ts[k + 1] - ts[k] < 1e-6) continue;
    const m = lerp2(a, b, (ts[k] + ts[k + 1]) / 2);
    if (inPoly(m[0], m[1], p)) out.push([lerp2(a, b, ts[k]), lerp2(a, b, ts[k + 1])]);
  }
  return out;
}
