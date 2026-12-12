/**
 * Motorway geometry: two three-lane carriageways (lane lines, edge lines, hard shoulders) with a concrete
 * median barrier and twin-arm lamp columns, guardrails along the verges, and bridges (deck slab,
 * parapets, piers that stand clear of the roads below) wherever it rises over a road.
 * The cloverleaf interchange: the crossroad carried over the motorway on a bridge (dual carriageway,
 * median barrier), four loop ramps and four outer ramps (decks and piers where they are raised), and
 * overhead gantry signs on the approaches.
 */
import * as THREE from 'three';
import { LocalFrame, MeshBuilder, col } from '../buildings/mesher/MeshBuilder';
import type { CityMaterials } from '../render/materials';
import { heightAt, type Link, type TerrainMap } from '../terrain/generate';
import type { Road } from './layout';
import { MW, type MPt, type Motorway } from './motorway';
import { horizonAt } from './railway';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);
const ASPH = col('#45474b');
const ASPH_RAMP = col('#4a4c50');
const WHITE = col('#ecebe4');
const YELLOW = col('#e2c048');
const CONC = col('#b9b5ac');
const CONC_DARK = col('#9a968e');
const STEEL = col('#9aa0a6');
const SKIRT = col('#6e6a60');

interface RibbonOpts {
  /** Half width at point i. */
  hw: (i: number) => number;
  /** Solid edge lines (white), and the left edge in yellow (ramps). */
  edges?: 'white' | 'ramp';
  /** Offsets of dashed lane lines. */
  lanes?: number[];
  /** Solid lines (offsets), e.g. the inner edges beside a median. */
  solid?: number[];
  /** A concrete barrier down the middle. */
  median?: boolean;
  /** Guardrails along the verges where it's on the ground. */
  guard?: (i: number) => boolean;
  color?: THREE.Color;
  /** Which road this is (its own footprint doesn't block its piers). */
  tag: string;
}

export function buildMotorway(mw: Motorway, mats: CityMaterials, map: TerrainMap, roads: Road[], links: Link[]): THREE.Group {
  const root = new THREE.Group();
  const half = map.size / 2;
  const ground = (x: number, z: number) => (Math.abs(x) < half - 1 && Math.abs(z) < half - 1 ? heightAt(map, x, z) : horizonAt(map, x, z));
  // Roads underneath (for pier placement): roads, highways, and the motorway itself for the ramps and overpass.
  const segs: { ax: number; az: number; bx: number; bz: number; hw: number; tag: string }[] = roads.filter((r) => !r.rail).map((r) => ({ ax: r.ax, az: r.az, bx: r.bx, bz: r.bz, hw: r.hw + 1.5, tag: 'road' }));
  for (const l of links) {
    if (l.kind === 'bridge') continue;
    for (let k = 0; k + 1 < l.pts.length; k++) segs.push({ ax: l.pts[k].x, az: l.pts[k].z, bx: l.pts[k + 1].x, bz: l.pts[k + 1].z, hw: l.width / 2 + 1.5, tag: l.kind === 'motorway' ? 'mw' : 'road' });
  }
  const ic = mw.interchange;
  ic.ramps.forEach((r, ri) => {
    for (let k = 0; k + 1 < r.length; k++) segs.push({ ax: r[k].x, az: r[k].z, bx: r[k + 1].x, bz: r[k + 1].z, hw: MW.rampHw + 1, tag: `ramp${ri}` });
  });
  for (let k = 0; k + 1 < ic.cross.length; k++) segs.push({ ax: ic.cross[k].x, az: ic.cross[k].z, bx: ic.cross[k + 1].x, bz: ic.cross[k + 1].z, hw: MW.crossHw + 1, tag: 'cross' });
  const HC = 60;
  const hash = new Map<string, number[]>();
  segs.forEach((s, k) => {
    for (let x = Math.floor((Math.min(s.ax, s.bx) - s.hw) / HC); x <= Math.floor((Math.max(s.ax, s.bx) + s.hw) / HC); x++) {
      for (let z = Math.floor((Math.min(s.az, s.bz) - s.hw) / HC); z <= Math.floor((Math.max(s.az, s.bz) + s.hw) / HC); z++) {
        const key = `${x},${z}`;
        const list = hash.get(key);
        if (list) list.push(k);
        else hash.set(key, [k]);
      }
    }
  });
  /** Is (x, z) on a road other than the one being built (tagged `self`)? */
  const onRoad = (x: number, z: number, r: number, self: string) => {
    const list = hash.get(`${Math.floor(x / HC)},${Math.floor(z / HC)}`);
    if (!list) return false;
    for (const k of list) {
      const s = segs[k];
      if (s.tag !== self && distSeg(x, z, s.ax, s.az, s.bx, s.bz) < s.hw + r) return true;
    }
    return false;
  };

  const piece = (draw: (b: MeshBuilder) => void) => {
    const b = new MeshBuilder();
    draw(b);
    const g = b.build(mats.materials, mats.depthMaterials);
    g.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.castShadow = false;
        o.receiveShadow = true;
      }
    });
    root.add(g);
  };

  /** A road ribbon along pts (any height): deck and piers where raised, skirts where on the ground. */
  const ribbon = (b: MeshBuilder, pts: MPt[], o: RibbonOpts, from = 0, to = pts.length - 1) => {
    const N = pts.length;
    const nrm = pts.map((_, i) => {
      const a = pts[Math.max(0, i - 1)];
      const c = pts[Math.min(N - 1, i + 1)];
      const l = Math.hypot(c.x - a.x, c.z - a.z) || 1;
      return [-(c.z - a.z) / l, (c.x - a.x) / l] as [number, number];
    });
    const at = (i: number, off: number, dy: number) => V(pts[i].x + nrm[i][0] * off, pts[i].y + dy, pts[i].z + nrm[i][1] * off);
    let pierRun = 14;
    let dash = 0;
    let post = 0;
    for (let i = from; i < to; i++) {
      const j = i + 1;
      const dl = Math.hypot(pts[j].x - pts[i].x, pts[j].z - pts[i].z);
      if (dl < 0.05) continue;
      const hi = o.hw(i);
      const hj = o.hw(j);
      const gi = ground(pts[i].x, pts[i].z);
      const gj = ground(pts[j].x, pts[j].z);
      const raised = pts[i].y - gi > 1.8 && pts[j].y - gj > 1.8;
      b.quad('solid', at(i, -hi, 0.05), at(j, -hj, 0.05), at(j, hj, 0.05), at(i, hi, 0.05), o.color ?? ASPH, UP);
      // Markings.
      const line = (oi: number, oj: number, w: number, c: THREE.Color) => b.quad('solid', at(i, oi - w, 0.07), at(j, oj - w, 0.07), at(j, oj + w, 0.07), at(i, oi + w, 0.07), c, UP);
      if (o.edges) {
        line(-hi + 0.5, -hj + 0.5, 0.1, o.edges === 'ramp' ? YELLOW : WHITE);
        line(hi - 0.5, hj - 0.5, 0.1, WHITE);
      }
      for (const s of o.solid ?? []) line(s, s, 0.1, WHITE);
      dash += dl;
      if (o.lanes && dash % 12 < 6) for (const s of o.lanes) line(s, s, 0.08, WHITE);
      if (o.median) {
        // Concrete median barrier.
        b.quad('solid', at(i, -0.35, 0.05), at(j, -0.35, 0.05), at(j, -0.15, 0.9), at(i, -0.15, 0.9), CONC, V(-nrm[i][0], 0.4, -nrm[i][1]));
        b.quad('solid', at(i, 0.15, 0.9), at(j, 0.15, 0.9), at(j, 0.35, 0.05), at(i, 0.35, 0.05), CONC, V(nrm[i][0], 0.4, nrm[i][1]));
        b.quad('solid', at(i, -0.15, 0.9), at(j, -0.15, 0.9), at(j, 0.15, 0.9), at(i, 0.15, 0.9), CONC, UP);
      }
      for (const s of [-1, 1]) {
        const ei = s * hi;
        const ej = s * hj;
        const out = V(nrm[i][0] * s, 0, nrm[i][1] * s);
        if (raised) {
          // Deck slab edge and soffit, concrete parapet.
          b.quad('solid', at(i, ei, -1.4), at(j, ej, -1.4), at(j, ej, 1.0), at(i, ei, 1.0), CONC, out);
          b.quad('solid', at(i, ei - s * 0.35, 0.05), at(j, ej - s * 0.35, 0.05), at(j, ej - s * 0.35, 1.0), at(i, ei - s * 0.35, 1.0), CONC, out.clone().negate());
          b.quad('solid', at(i, ei - s * 0.35, 1.0), at(j, ej - s * 0.35, 1.0), at(j, ej, 1.0), at(i, ei, 1.0), CONC, UP);
        } else {
          b.quad('solid', at(i, ei, -2.2), at(j, ej, -2.2), at(j, ej, 0.05), at(i, ei, 0.05), SKIRT, out);
          if (o.guard?.(i)) {
            const gi2 = ei + s * 0.6;
            const gj2 = ej + s * 0.6;
            b.quad('solid', at(i, gi2, 0.55), at(j, gj2, 0.55), at(j, gj2, 0.85), at(i, gi2, 0.85), STEEL, out);
            b.quad('solid', at(i, gi2, 0.85), at(j, gj2, 0.85), at(j, gj2, 0.55), at(i, gi2, 0.55), STEEL, out.clone().negate());
          }
        }
      }
      if (raised) b.quad('solid', at(i, hi, -1.4), at(j, hj, -1.4), at(j, -hj, -1.4), at(i, -hi, -1.4), CONC_DARK, V(0, -1, 0));
      else if (o.guard?.(i)) {
        post += dl;
        if (post > 6) {
          post = 0;
          for (const s of [-1, 1]) {
            const p = at(j, s * (hj + 0.6), 0);
            const F = new LocalFrame(b, p.x, p.y, p.z, 0);
            F.box('solid', -0.07, -0.3, -0.07, 0.07, 0.85, 0.07, STEEL);
          }
        }
      }
      // Piers under raised stretches, clear of the roads below.
      if (raised) {
        pierRun += dl;
        const g = Math.min(gi, gj);
        if (pierRun > 28 && Number.isFinite(g)) {
          const p = pts[j];
          if (!onRoad(p.x, p.z, 1.6, o.tag)) {
            pierRun = 0;
            const F = new LocalFrame(b, p.x, 0, p.z, Math.atan2(nrm[j][0], nrm[j][1]));
            const w = hj;
            const cols = w > 8 ? [-w * 0.55, w * 0.55] : [0];
            for (const c of cols) F.box('solid', -0.8, g - 1, c - 0.8, 0.8, p.y - 2.4, c + 0.8, CONC_DARK);
            F.box('solid', -0.9, p.y - 2.4, -w + 0.8, 0.9, p.y - 1.4, w - 0.8, CONC);
          }
        }
      }
    }
  };

  // ---- Motorway main line, in pieces of ~400 m for culling.
  const P = mw.pts;
  const icD = (p: MPt) => Math.hypot(p.x - ic.x, p.z - ic.z);
  const mainHw = () => MW.half;
  for (let a = 0; a < P.length - 1; a += 40) {
    piece((b) => {
      ribbon(b, P, { hw: mainHw, edges: 'white', lanes: [-5.6, -9.2, 5.6, 9.2], solid: [-2.0, 2.0, -12.8, 12.8], median: true, guard: (i) => icD(P[i]) > 230, tag: 'mw' }, a, Math.min(P.length - 1, a + 40));
      // Twin-arm lamp columns in the median every 60 m.
      for (let i = a; i < Math.min(P.length - 1, a + 40); i += 6) {
        const p = P[i];
        const q = P[i + 1];
        const F = new LocalFrame(b, p.x, p.y, p.z, Math.atan2(q.x - p.x, q.z - p.z));
        F.box('solid', -0.15, 0.9, -0.15, 0.15, 12, 0.15, STEEL);
        for (const s of [-1, 1]) {
          F.beam('solid', [0, 11.8, 0], [s * 3.2, 12.3, 0], 0.12, STEEL);
          F.box('lamp', s * 3.2 - 0.5, 12.05, -0.25, s * 3.2 + 0.5, 12.25, 0.25, col('#ffe6b0'));
        }
      }
    });
  }

  // ---- The interchange: overpass, ramps, gantry signs.
  piece((b) => {
    const C = ic.cross;
    const vOf = (k: number) => -MW.crossReach + k * 6;
    ribbon(b, C, {
      hw: (k) => MW.crossHw - (MW.crossHw - 5.2) * Math.max(0, Math.min(1, (Math.abs(vOf(k)) - 165) / 30)),
      edges: 'white',
      lanes: [-4.8, 4.8],
      median: true,
      guard: () => true,
      tag: 'cross',
    });
    ic.ramps.forEach((r, ri) => ribbon(b, r, { hw: () => MW.rampHw, edges: 'ramp', guard: () => true, color: ASPH_RAMP, tag: `ramp${ri}` }));
    // Gantry signs over both carriageways on each approach.
    for (const su of [-1, 1]) {
      const u = su * 240;
      const base = { x: ic.x + ic.u[0] * u, z: ic.z + ic.u[1] * u };
      let best = P[0];
      let bd = Infinity;
      for (const p of P) {
        const d = Math.hypot(p.x - base.x, p.z - base.z);
        if (d < bd) {
          bd = d;
          best = p;
        }
      }
      const F = new LocalFrame(b, best.x, best.y, best.z, Math.atan2(ic.u[0], ic.u[1]));
      // Local z along the motorway, x across it.
      for (const x of [-MW.half - 1.5, MW.half + 1.5]) F.box('solid', x - 0.3, 0, -0.3, x + 0.3, 8.2, 0.3, STEEL);
      F.box('solid', -MW.half - 1.8, 7.6, -0.5, MW.half + 1.8, 8.4, 0.5, STEEL);
      for (const side of [-1, 1]) {
        const xc = side * 9;
        const zf = -su * side * 0.6; // boards face the traffic coming towards the interchange on that side
        F.box('solid', xc - 6, 8.4, zf - 0.15, xc + 6, 12, zf + 0.15, col('#1f6b3a'));
        const face = zf - Math.sign(zf) * 0.17;
        for (let k = 0; k < 3; k++) F.box('solid', xc - 4.8, 10.9 - k * 0.8, face - 0.03, xc + 1.5 - k * 1.4, 11.2 - k * 0.8, face + 0.03, WHITE);
        F.box('solid', xc + 3.2, 9.0, face - 0.03, xc + 3.6, 11.2, face + 0.03, WHITE);
        F.beam('solid', [xc + 3.4, 11.6, face], [xc + 4.2, 10.8, face], 0.3, WHITE);
        F.beam('solid', [xc + 3.4, 11.6, face], [xc + 2.6, 10.8, face], 0.3, WHITE);
        F.box('lamp', xc - 5.8, 8.25, zf - 0.6, xc + 5.8, 8.4, zf + 0.6, col('#f4f0e0'));
      }
    }
    // A few lamp columns round the loops.
    for (const r of ic.ramps) for (let k = 6; k < r.length - 4; k += 12) {
      const p = r[k];
      const q = r[k + 1];
      const l = Math.hypot(q.x - p.x, q.z - p.z) || 1;
      const ox = (-(q.z - p.z) / l) * (MW.rampHw + 1.2);
      const oz = ((q.x - p.x) / l) * (MW.rampHw + 1.2);
      const F = new LocalFrame(b, p.x + ox, p.y, p.z + oz, Math.atan2(-ox, -oz));
      F.box('solid', -0.12, 0, -0.12, 0.12, 9, 0.12, STEEL);
      F.beam('solid', [0, 8.8, 0], [0, 9.2, 2.4], 0.1, STEEL);
      F.box('lamp', -0.3, 8.95, 2.1, 0.3, 9.15, 2.8, col('#ffe6b0'));
    }
  });
  return root;
}

function distSeg(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(px - ax - dx * t, pz - az - dz * t);
}
