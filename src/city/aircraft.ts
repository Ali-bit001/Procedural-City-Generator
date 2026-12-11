/**
 * Aircraft and airport ground equipment, drawn into a MeshBuilder through a LocalFrame.
 *
 * Aircraft (nose towards local +z, wheels on y = 0, left wing towards +x):
 *   narrow   - twin-engine narrow-body (~38 m): low swept wing with winglets, engines on pylons
 *   wide     - twin-engine wide-body (~63 m): bigger fuselage, big fans, six-wheel bogies
 *   jumbo    - four-engine double-decker (~70 m): upper-deck hump, four engines
 *   regional - high-wing turboprop (~27 m): T-tail, propellers
 * Each has a tapered nose with a cockpit windscreen, an upswept tail cone, cabin window lines, door
 * outlines, a belly fairing, wings with thickness, a fin in the airline's colours, tailplanes, landing
 * gear (optional, so flying aircraft can retract it) and navigation lights.
 *
 * Ground equipment (prop convention: front at local -z): baggage tug and carts, belt loader, catering
 * truck on its scissor lift, fuel tanker, mobile passenger stairs, pushback tug, ground power unit,
 * cones.
 *
 * All in the toy style shared with the cars: bright plastic liveries, chunky tyres with white hubs, and round
 * studs along the top of the fuselage, the wings and the flat tops of the ground equipment.
 */
import * as THREE from 'three';
import { LocalFrame, MeshBuilder, SHAPES, col } from '../buildings/mesher/MeshBuilder';
import { toyStuds, toyWheel } from '../buildings/mesher/toyMesher';
import { isToy, paint } from '../render/visualStyle';

export type PlaneType = 'narrow' | 'wide' | 'jumbo' | 'regional';
export interface Livery {
  body: string;
  tail: string;
  stripe: string;
  engine: string;
  belly: string;
}
export interface PlaneSpec {
  type: PlaneType;
  livery: Livery;
}

export const LIVERIES: Livery[] = [
  { body: '#f4f4f2', tail: '#2fbf4f', stripe: '#2fbf4f', engine: '#f4f4f2', belly: '#d9dcdf' },
  { body: '#f4f4f2', tail: '#e8352c', stripe: '#e8352c', engine: '#e8352c', belly: '#f4f4f2' },
  { body: '#f4f4f2', tail: '#2f7de1', stripe: '#f5c21b', engine: '#2f7de1', belly: '#2f7de1' },
  { body: '#f4f4f2', tail: '#ff8a1f', stripe: '#ff8a1f', engine: '#9aa3ad', belly: '#f4f4f2' },
  { body: '#f4f4f2', tail: '#9b4dd6', stripe: '#9b4dd6', engine: '#f4f4f2', belly: '#d9dcdf' },
  { body: '#2a2b2e', tail: '#2a2b2e', stripe: '#f5c21b', engine: '#f5c21b', belly: '#2a2b2e' },
  { body: '#f4f4f2', tail: '#1fc4c4', stripe: '#1fc4c4', engine: '#1fc4c4', belly: '#9aa3ad' },
  { body: '#f5c21b', tail: '#e8352c', stripe: '#e8352c', engine: '#f4f4f2', belly: '#f5c21b' },
];

export interface PlaneDims {
  len: number;
  /** Fuselage radius and centre height. */
  r: number;
  yc: number;
  span: number;
  rootChord: number;
  tipChord: number;
  /** Leading-edge sweep (dz per dx). */
  sweep: number;
  /** Root leading edge (z) and wing height at the root. */
  wingLE: number;
  wingY: number;
  dihedral: number;
  /** Engine stations across the span (x of each engine on one side), nacelle radius and length. */
  engX: number[];
  engR: number;
  engLen: number;
  finH: number;
  stabSpan: number;
  /** Forward left door (L1): z and sill height. */
  doorZ: number;
  doorY: number;
  /** Rear door (L2/L4) z. */
  aftDoorZ: number;
  highWing: boolean;
  tTail: boolean;
}

export function planeDims(type: PlaneType): PlaneDims {
  switch (type) {
    case 'wide':
      return { len: 63, r: 2.95, yc: 5.1, span: 60, rootChord: 11.5, tipChord: 2.6, sweep: 0.58, wingLE: 6.5, wingY: 3.2, dihedral: 0.085, engX: [10.2], engR: 1.65, engLen: 7, finH: 10.5, stabSpan: 21, doorZ: 24.5, doorY: 4.6, aftDoorZ: -20, highWing: false, tTail: false };
    case 'jumbo':
      return { len: 70, r: 3.2, yc: 5.3, span: 64, rootChord: 13, tipChord: 3, sweep: 0.66, wingLE: 6, wingY: 3.3, dihedral: 0.08, engX: [11.5, 21], engR: 1.35, engLen: 5.8, finH: 11.5, stabSpan: 22, doorZ: 27, doorY: 4.8, aftDoorZ: -24, highWing: false, tTail: false };
    case 'regional':
      return { len: 27, r: 1.35, yc: 2.25, span: 27, rootChord: 2.6, tipChord: 1.5, sweep: 0.04, wingLE: 2.2, wingY: 3.4, dihedral: 0, engX: [4.1], engR: 0.55, engLen: 4.2, finH: 4.8, stabSpan: 8, doorZ: 10.2, doorY: 1.6, aftDoorZ: -9, highWing: true, tTail: true };
    default:
      return { len: 38, r: 2.0, yc: 3.35, span: 34, rootChord: 6.6, tipChord: 1.6, sweep: 0.55, wingLE: 3.5, wingY: 1.95, dihedral: 0.09, engX: [5.8], engR: 1.0, engLen: 4.4, finH: 6.8, stabSpan: 12.5, doorZ: 15.2, doorY: 3.1, aftDoorZ: -14.5, highWing: false, tTail: false };
  }
}

const Z = new THREE.Vector3(0, 0, 1);
const X = new THREE.Vector3(1, 0, 0);
const DARK = col('#1d2a35');
const STEEL = col('#9aa3ad');
const GREY = col('#d5d9de');

/** A big round stud (sized for an aircraft) at (x, y, z). */
function stud(P: LocalFrame, x: number, y: number, z: number, r: number, c: THREE.Color): void {
  if (!isToy()) return;
  P.shape('solid', SHAPES.cylLow, x, y + r * 0.35, z, r, r * 0.7, r, c);
}

/**
 * Draw an aircraft into b0 through frame P0. `parts`: everything, the airframe only (gear retracted), or the
 * landing gear only (so a flying aircraft can raise it).
 */
export function drawPlane(b0: MeshBuilder, P0: LocalFrame, spec: PlaneSpec, parts: 'all' | 'body' | 'gear' = 'all'): void {
  const gearOnly = parts === 'gear';
  const b = gearOnly ? new MeshBuilder() : b0;
  const P = gearOnly ? new LocalFrame(b, 0, 0, 0, 0) : P0;
  const d = planeDims(spec.type);
  const lv = spec.livery;
  const body = paint(lv.body);
  const tail = paint(lv.tail);
  const stripe = paint(lv.stripe);
  const engine = paint(lv.engine);
  const belly = paint(lv.belly);
  const { len, r, yc } = d;
  const noseLen = r * 2.1;
  const tailLen = r * 3.4;
  const zN = len / 2 - noseLen; // front end of the cylinder
  const zT = -len / 2 + tailLen; // rear end of the cylinder
  // ---- Fuselage: cylinder, nose ellipsoid, upswept tail cone.
  P.shape('solid', SHAPES.cyl, 0, yc, (zN + zT) / 2, r, zN - zT, r, body, Z);
  P.shape('solid', SHAPES.sphere, 0, yc - r * 0.06, zN, r, noseLen, r * 0.96, body, Z);
  const up = new THREE.Vector3(0, 0.24, -1).normalize();
  P.shape('solid', SHAPES.cone, 0, yc + up.y * tailLen * 0.5, zT + up.z * tailLen * 0.5, r, tailLen, r, body, up);
  // Belly colour along the lower fuselage.
  if (lv.belly !== lv.body) P.box('solid', -r * 0.82, yc - r * 1.0, zT + 1, r * 0.82, yc - r * 0.55, zN - 1, belly);
  // Cheatline and cabin windows on both sides.
  const wy = yc + r * 0.22;
  for (const s of [-1, 1]) {
    P.box('solid', s * (r - 0.02) - 0.03, yc - r * 0.12, zT + 0.5, s * (r - 0.02) + 0.03, yc - r * 0.02, zN + 0.4, stripe);
    P.box('glass', s * (r - 0.02) - 0.03, wy, zT + 1.8, s * (r - 0.02) + 0.03, wy + Math.max(0.22, r * 0.14), zN - 0.8, DARK);
    // Door outlines.
    for (const dz of [d.doorZ - 1, d.aftDoorZ]) {
      const h = Math.min(1.9, r * 0.9);
      for (const zz of [dz - 0.45, dz + 0.45]) P.box('solid', s * (r - 0.02) - 0.035, wy - h * 0.55, zz - 0.04, s * (r - 0.02) + 0.035, wy + h * 0.45, zz + 0.04, GREY);
    }
  }
  // Two rows of studs along the crown of the fuselage.
  {
    const sr = Math.max(0.22, r * 0.13);
    const pitch = sr * 3.4;
    for (let z = zT + 1; z < zN - 0.5; z += pitch) for (const sx of [-0.32, 0.32]) stud(P, sx * r, yc + r * Math.sqrt(1 - sx * sx) - 0.04, z, sr, body);
  }
  // Cockpit windscreen wrapping the top of the nose.
  P.box('glass', -r * 0.72, yc + r * 0.32, zN + noseLen * 0.18, r * 0.72, yc + r * 0.58, zN + noseLen * 0.5, DARK);
  // Upper deck hump (jumbo).
  if (spec.type === 'jumbo') {
    const hz0 = zN - len * 0.3;
    P.shape('solid', SHAPES.cyl, 0, yc + r * 0.62, (hz0 + zN) / 2, r * 0.74, zN - hz0, r * 0.62, body, Z);
    P.shape('solid', SHAPES.sphere, 0, yc + r * 0.55, zN + noseLen * 0.05, r * 0.74, noseLen * 0.8, r * 0.65, body, Z);
    P.shape('solid', SHAPES.sphere, 0, yc + r * 0.62, hz0, r * 0.74, 3.5, r * 0.62, body, Z);
    for (const s of [-1, 1]) P.box('glass', s * r * 0.74 - 0.04, yc + r * 0.85, hz0 + 1, s * r * 0.74 + 0.04, yc + r * 1.0, zN - 1, DARK);
    P.box('glass', -r * 0.5, yc + r * 1.05, zN + noseLen * 0.1, r * 0.5, yc + r * 1.2, zN + noseLen * 0.4, DARK);
  }
  // Belly fairing under the wing box (low-wing types).
  if (!d.highWing) P.shape('solid', SHAPES.sphere, 0, yc - r * 0.62, d.wingLE - d.rootChord * 0.45, r * 0.92, d.rootChord * 0.75, r * 0.45, belly, Z);

  // ---- Wings.
  const half = d.span / 2;
  const wingAt = (x: number) => {
    const t = Math.max(0, (Math.abs(x) - r * 0.7) / (half - r * 0.7));
    const le = d.wingLE - d.sweep * (Math.abs(x) - r * 0.7);
    const chord = d.rootChord + (d.tipChord - d.rootChord) * t;
    return { le, te: le - chord, y: d.wingY + d.dihedral * (Math.abs(x) - r * 0.7), th: 0.55 * (1 - t) + 0.18 * t, chord };
  };
  for (const s of [-1, 1]) {
    const x0 = s * r * 0.7;
    const x1 = s * half;
    const a = wingAt(x0);
    const c = wingAt(x1);
    const p = (x: number, y: number, z: number) => P.p(x, y, z);
    // Top, bottom, leading edge, trailing edge, tip.
    b.quad('solid', p(x0, a.y + a.th / 2, a.le), p(x1, c.y + c.th / 2, c.le), p(x1, c.y + c.th / 2, c.te), p(x0, a.y + a.th / 2, a.te), GREY, P.dir(0, 1, 0));
    b.quad('solid', p(x0, a.y - a.th / 2, a.le), p(x0, a.y - a.th / 2, a.te), p(x1, c.y - c.th / 2, c.te), p(x1, c.y - c.th / 2, c.le), STEEL, P.dir(0, -1, 0));
    b.quad('solid', p(x0, a.y + a.th / 2, a.le), p(x0, a.y - a.th / 2, a.le), p(x1, c.y - c.th / 2, c.le), p(x1, c.y + c.th / 2, c.le), GREY, P.dir(0, 0, 1));
    b.quad('solid', p(x0, a.y + a.th / 2, a.te), p(x1, c.y + c.th / 2, c.te), p(x1, c.y - c.th / 2, c.te), p(x0, a.y - a.th / 2, a.te), STEEL, P.dir(0, 0, -1));
    // Studs over the top of the wing, in rows across the chord.
    {
      const sr = Math.max(0.2, r * 0.11);
      const pitch = sr * 3.6;
      for (let ax = Math.abs(x0) + pitch * 0.6; ax < half - pitch * 0.4; ax += pitch) {
        const x = s * ax;
        const w = wingAt(x);
        const rows = Math.max(1, Math.floor((w.chord - 0.4) / pitch));
        for (let k = 0; k < rows; k++) {
          const z = w.le - ((k + 0.5) * w.chord) / rows;
          stud(P, x, w.y + w.th / 2 - 0.02, z, sr, GREY);
        }
      }
    }
    // Winglets.
    if (spec.type === 'narrow' || spec.type === 'wide') {
      const wh = spec.type === 'wide' ? 2.6 : 2.0;
      b.quad('solid', p(x1, c.y, c.le), p(x1, c.y, c.te), p(x1 + s * 0.6, c.y + wh, c.te - 0.9), p(x1 + s * 0.6, c.y + wh, c.le - 1.4), tail, P.dir(s, 0, 0));
    }
    // Flap-track fairings under the trailing edge.
    if (!d.highWing) for (const f of [0.3, 0.5, 0.7]) {
      const x = s * (r * 0.7 + (half - r * 0.7) * f);
      const w = wingAt(x);
      P.box('solid', x - 0.18, w.y - w.th / 2 - 0.35, w.te - 0.8, x + 0.18, w.y - w.th / 2, w.te + 0.8, STEEL);
    }
    // Navigation lights: red on the left (+x), green on the right.
    P.box('lamp', x1 - 0.15, c.y - 0.1, c.le - 0.4, x1 + 0.15, c.y + 0.15, c.le - 0.1, s > 0 ? col('#ff2a1f') : col('#2aff5a'));
    // Engines.
    for (const ex of d.engX) {
      const x = s * ex;
      const w = wingAt(x);
      if (d.highWing) {
        // Turboprop nacelle on top of the wing, propeller in front.
        const ey = w.y - 0.1;
        const ez = w.le - 0.6;
        P.shape('solid', SHAPES.cyl, x, ey, ez, d.engR, d.engLen, d.engR * 1.1, engine, Z);
        P.shape('solid', SHAPES.cone, x, ey, ez + d.engLen / 2 + 0.35, d.engR * 0.55, 0.7, d.engR * 0.55, DARK, Z);
        for (let k = 0; k < 6; k++) {
          const ang = (k / 6) * Math.PI * 2 + 0.3;
          P.beam('solid', [x, ey, ez + d.engLen / 2 + 0.25], [x + Math.cos(ang) * 1.9, ey + Math.sin(ang) * 1.9, ez + d.engLen / 2 + 0.25], 0.16, DARK);
        }
      } else {
        const ey = w.y - w.th / 2 - d.engR - 0.25;
        const ez = w.le + d.engLen * 0.42;
        P.shape('solid', SHAPES.cyl, x, ey, ez, d.engR, d.engLen, d.engR, engine, Z);
        P.shape('solid', SHAPES.tube, x, ey, ez + d.engLen / 2 + 0.15, d.engR * 1.04, 0.35, d.engR * 1.04, col('#c9ccd1'), Z);
        P.shape('solid', SHAPES.cylLow, x, ey, ez + d.engLen / 2 + 0.05, d.engR * 0.86, 0.05, d.engR * 0.86, col('#2a2c30'), Z);
        P.shape('solid', SHAPES.cone, x, ey, ez - d.engLen / 2 - d.engR * 0.55, d.engR * 0.62, d.engR * 1.1, d.engR * 0.62, STEEL, new THREE.Vector3(0, 0, -1));
        // Pylon up to the wing.
        P.box('solid', x - 0.18, ey + d.engR * 0.6, ez - d.engLen * 0.45, x + 0.18, w.y - w.th / 2 + 0.05, w.le + 0.3, GREY);
      }
    }
  }

  // ---- Tail: fin (in the airline's colour) and tailplanes.
  const finRoot0 = zT + 0.4;
  const finRoot1 = -len / 2 + 0.8;
  const finY0 = yc + r * 0.55;
  const finY1 = finY0 + d.finH;
  // Swept fin: the tip chord is 45 % of the root's, its leading edge set back by 0.9 x the height.
  const tipChord = (finRoot0 - finRoot1) * 0.45;
  const finTF = finRoot0 - d.finH * 0.9; // tip leading edge
  const finTB = finTF - tipChord; // tip trailing edge
  for (const s of [-1, 1]) {
    const t = 0.18 * s;
    b.quad('solid', P.p(t, finY0, finRoot0), P.p(t, finY0, finRoot1), P.p(t * 0.5, finY1, finTB), P.p(t * 0.5, finY1, finTF), tail, P.dir(s, 0, 0));
  }
  b.quad('solid', P.p(-0.18, finY0, finRoot0), P.p(-0.09, finY1, finTF), P.p(0.09, finY1, finTF), P.p(0.18, finY0, finRoot0), tail, P.dir(0, 0.3, 1));
  b.quad('solid', P.p(-0.09, finY1, finTF), P.p(-0.09, finY1, finTB), P.p(0.09, finY1, finTB), P.p(0.09, finY1, finTF), tail, P.dir(0, 1, 0));
  // A logo disc on each side of the fin, centred in the fin's outline and small enough to stay inside it.
  {
    const t = 0.42;
    const front = finRoot0 + (finTF - finRoot0) * t;
    const back = finRoot1 + (finTB - finRoot1) * t;
    const chord = front - back;
    const rad = Math.min(d.finH * 0.15, chord * 0.3);
    const thick = 0.18 - 0.09 * t;
    for (const s of [-1, 1]) P.shape('solid', SHAPES.cylLow, s * (thick + 0.02), finY0 + d.finH * t, (front + back) / 2, rad, 0.04, rad, stripe.clone().lerp(col('#ffffff'), lv.stripe === lv.tail ? 0.85 : 0), X);
  }
  P.box('lamp', -0.1, finY1 - 0.1, finTB - 0.3, 0.1, finY1 + 0.1, finTB, col('#ffffff'));
  const stY = d.tTail ? finY1 - 0.2 : yc + r * 0.25;
  const stZ = d.tTail ? finTF - 0.2 : zT - tailLen * 0.15;
  const stRoot = d.stabSpan * 0.27;
  for (const s of [-1, 1]) {
    const x0 = s * (d.tTail ? 0.1 : r * 0.35);
    const x1 = s * d.stabSpan / 2;
    const back = (Math.abs(x1) - Math.abs(x0)) * 0.6;
    const y1 = stY + (d.tTail ? 0 : (Math.abs(x1) - Math.abs(x0)) * 0.1);
    b.quad('solid', P.p(x0, stY + 0.12, stZ), P.p(x1, y1 + 0.06, stZ - back), P.p(x1, y1 + 0.06, stZ - back - stRoot * 0.4), P.p(x0, stY + 0.12, stZ - stRoot), GREY, P.dir(0, 1, 0));
    b.quad('solid', P.p(x0, stY - 0.12, stZ), P.p(x0, stY - 0.12, stZ - stRoot), P.p(x1, y1 - 0.06, stZ - back - stRoot * 0.4), P.p(x1, y1 - 0.06, stZ - back), STEEL, P.dir(0, -1, 0));
    b.quad('solid', P.p(x0, stY + 0.12, stZ), P.p(x0, stY - 0.12, stZ), P.p(x1, y1 - 0.06, stZ - back), P.p(x1, y1 + 0.06, stZ - back), GREY, P.dir(0, 0, 1));
  }
  // Beacons (red) on top and bottom of the fuselage.
  P.box('lamp', -0.15, yc + r - 0.05, d.wingLE - d.rootChord * 0.4, 0.15, yc + r + 0.18, d.wingLE - d.rootChord * 0.4 + 0.3, col('#ff2a1f'));

  // ---- Landing gear.
  if (parts !== 'body') {
    const PG = P0;
    const wr = spec.type === 'regional' ? 0.38 : spec.type === 'narrow' ? 0.55 : 0.65;
    // Nose gear.
    const nz = zN + noseLen * 0.1;
    PG.box('solid', -0.12, wr, nz - 0.12, 0.12, yc - r * 0.8, nz + 0.12, STEEL);
    for (const s of [-1, 1]) toyWheel(PG, s * 0.36, wr, nz, wr * 0.85, 0.3);
    // Main gear: under the wing roots (or the fuselage sponsons on the turboprop).
    const mz = d.wingLE - d.rootChord * 0.72;
    const mx = spec.type === 'regional' ? r * 1.05 : r * 1.25;
    const lines = spec.type === 'jumbo' ? [mx, r * 0.45] : [mx];
    for (const s of [-1, 1]) {
      for (const gx of lines) {
        const x = s * gx;
        const topY = d.highWing ? yc - r * 0.6 : d.wingY - 0.2;
        PG.box('solid', x - 0.15, wr, mz - 0.15, x + 0.15, topY, mz + 0.15, STEEL);
        const axles = spec.type === 'narrow' || spec.type === 'regional' ? [mz] : spec.type === 'wide' ? [mz - 1.5, mz, mz + 1.5] : [mz - 0.8, mz + 0.8];
        if (axles.length > 1) PG.box('solid', x - 0.12, wr - 0.12, axles[0] - 0.2, x + 0.12, wr + 0.12, axles[axles.length - 1] + 0.2, STEEL);
        for (const az of axles) for (const o of [-0.44, 0.44]) toyWheel(PG, x + o, wr, az, wr, 0.36);
      }
    }
    if (d.highWing) for (const s of [-1, 1]) PG.box('solid', s * r * 0.6, wr * 0.4, mz - 1.6, s * r * 1.25, yc - r * 0.5, mz + 1.6, body); // sponsons
  }
}

// ---------------------------------------------------------------- ground support equipment

export type GseKind = 'tug' | 'cart' | 'beltLoader' | 'catering' | 'fuel' | 'stairs' | 'pushback' | 'gpu' | 'cone';

/**
 * Ground equipment at (x, y, z) in frame F, front towards local -z of its own frame, turned by `rot`.
 * `h`: the stairs' or catering box's top (door sill height).
 */
export function drawGse(b: MeshBuilder, F: LocalFrame, kind: GseKind, x: number, y: number, z: number, rot: number, h = 3.2, seed = 0): void {
  const at = F.p(x, y, z);
  const base = F.dir(0, 0, 1);
  const L = new LocalFrame(b, at.x, at.y, at.z, Math.atan2(base.x, base.z) + rot);
  const wheel = (wx: number, wz: number, r = 0.32) => toyWheel(L, wx, r, wz, r, 0.26);
  const yellow = paint('#f5c21b');
  const white = col('#f4f4f2');
  switch (kind) {
    case 'tug': {
      L.box('solid', -0.7, 0.3, -1.3, 0.7, 1.0, 1.3, yellow);
      L.box('solid', -0.65, 1.0, -0.2, 0.65, 1.05, 1.1, col('#3a3d40'));
      for (const px of [-0.6, 0.6]) for (const pz of [-0.15, 1.05]) L.box('solid', px - 0.04, 1.0, pz - 0.04, px + 0.04, 2.0, pz + 0.04, col('#3a3d40'));
      L.box('solid', -0.7, 2.0, -0.25, 0.7, 2.08, 1.15, yellow);
      toyStuds(L, -0.7, 0.7, -0.25, 0.3, 2.08, yellow);
      toyStuds(L, -0.7, 0.7, -1.3, -0.25, 1.0, yellow);
      L.box('lamp', -0.12, 2.08, 0.4, 0.12, 2.25, 0.6, col('#ffb02a'));
      for (const wx of [-0.62, 0.62]) for (const wz of [-0.85, 0.85]) wheel(wx, wz);
      break;
    }
    case 'cart': {
      L.box('solid', -0.75, 0.35, -1.4, 0.75, 0.5, 1.4, col('#5a5f66'));
      for (const wx of [-0.62, 0.62]) for (const wz of [-1.0, 1.0]) wheel(wx, wz, 0.22);
      L.beam('solid', [0, 0.4, -1.4], [0, 0.35, -2.2], 0.08, col('#3a3d40'));
      // Bags and boxes, or a covered container.
      if (seed % 3 === 0) {
        L.box('solid', -0.72, 0.5, -1.35, 0.72, 2.0, 1.35, col('#d5d9de'));
        L.box('solid', -0.74, 0.6, -1.0, 0.74, 1.8, 1.0, yellow);
        toyStuds(L, -0.72, 0.72, -1.35, 1.35, 2.0, col('#d5d9de'));
      } else {
        const bags = ['#2f7de1', '#e8352c', '#2a2b2e', '#2fbf4f', '#7a4a2a', '#9b4dd6', '#ff8a1f'];
        for (let k = 0; k < 6; k++) {
          const bx = -0.4 + (k % 2) * 0.8;
          const bz = -0.95 + Math.floor(k / 2) * 0.95;
          L.box('solid', bx - 0.3, 0.5, bz - 0.4, bx + 0.3, 0.5 + 0.35 + ((k + seed) % 3) * 0.12, bz + 0.4, col(bags[(k + seed) % bags.length]));
        }
      }
      break;
    }
    case 'beltLoader': {
      L.box('solid', -0.9, 0.3, -2.2, 0.9, 0.9, 2.2, white);
      L.box('solid', -0.6, 0.9, 1.0, 0.6, 2.0, 2.0, white);
      toyStuds(L, -0.6, 0.6, 1.0, 2.0, 2.0, white);
      L.box('glass', -0.62, 1.3, 0.95, 0.62, 1.9, 1.98, DARK);
      // The belt rises towards the front (the hold door).
      L.beam('solid', [0, 1.0, 1.6], [0, Math.max(2.4, h), -3.8], 0.9, col('#2d2d2d'));
      for (const s of [-1, 1]) L.beam('solid', [s * 0.5, 1.4, 1.6], [s * 0.5, Math.max(2.4, h) + 0.4, -3.8], 0.05, STEEL);
      for (const wx of [-0.8, 0.8]) for (const wz of [-1.5, 1.5]) wheel(wx, wz);
      break;
    }
    case 'catering': {
      const c = col(seed % 2 ? '#f4f4f2' : '#2f7de1');
      L.box('solid', -1.15, 0.45, -3.6, 1.15, 0.9, 3.6, col('#3a3d40'));
      L.box('solid', -1.1, 0.9, 2.2, 1.1, 2.6, 3.6, white);
      toyStuds(L, -1.1, 1.1, 2.2, 3.6, 2.6, white, 0.6);
      L.box('glass', -1.05, 1.7, 3.55, 1.05, 2.4, 3.62, DARK);
      // Scissor lift and the box raised to the door.
      const top = Math.max(2.8, h);
      for (let k = 0; k < 3; k++) {
        const y0 = 0.9 + ((top - 3.2) * k) / 3;
        const y1 = 0.9 + ((top - 3.2) * (k + 1)) / 3;
        for (const s of [-1, 1]) {
          L.beam('solid', [s * 0.9, y0, -2.2], [s * 0.9, y1, 1.6], 0.12, STEEL);
          L.beam('solid', [s * 0.9, y0, 1.6], [s * 0.9, y1, -2.2], 0.12, STEEL);
        }
      }
      L.box('solid', -1.2, top - 3.2, -3.6, 1.2, top - 0.6, 1.9, c);
      toyStuds(L, -1.2, 1.2, -3.6, 1.9, top - 0.6, c, 0.7);
      L.box('solid', -1.0, top - 0.75, -4.4, 1.0, top - 0.6, -3.6, STEEL); // platform to the door
      for (const wx of [-1.0, 1.0]) for (const wz of [-2.6, 2.6]) wheel(wx, wz, 0.45);
      break;
    }
    case 'fuel': {
      L.box('solid', -1.2, 0.5, -4.8, 1.2, 0.9, 4.2, col('#3a3d40'));
      L.box('solid', -1.15, 0.9, 2.6, 1.15, 2.7, 4.2, white);
      toyStuds(L, -1.15, 1.15, 2.6, 4.2, 2.7, white, 0.6);
      L.box('glass', -1.1, 1.8, 4.15, 1.1, 2.5, 4.22, DARK);
      L.shape('solid', SHAPES.cyl, 0, 1.95, -1.2, 1.15, 7.0, 1.05, col('#f4f4f2'), Z);
      L.box('solid', -1.17, 1.6, -4.6, 1.17, 1.9, 2.2, col('#e8352c'));
      L.box('lamp', -0.12, 2.7, 3.2, 0.12, 2.9, 3.4, col('#ffb02a'));
      for (const wx of [-1.05, 1.05]) for (const wz of [-3.8, -2.4, 3.2]) wheel(wx, wz, 0.48);
      break;
    }
    case 'stairs': {
      // Mobile passenger stairs: a truck chassis carrying a flight up to the door sill.
      const top = Math.max(1.4, h);
      L.box('solid', -1.1, 0.45, -3.2, 1.1, 0.95, 3.8, white);
      L.box('solid', -1.05, 0.95, 2.4, 1.05, 2.4, 3.8, white);
      toyStuds(L, -1.05, 1.05, 2.4, 3.8, 2.4, white, 0.6);
      L.box('glass', -1.0, 1.6, 3.75, 1.0, 2.3, 3.82, DARK);
      // Treads rising towards the front (local -z), a landing at the top, handrails and a canopy.
      const n = Math.max(4, Math.round(top / 0.19));
      const run = (top - 1.0) / 0.19 * 0.26;
      for (let k = 0; k < n; k++) {
        const f = k / n;
        const yy = 1.0 + (top - 1.0) * f;
        const zz = 1.8 - run * f;
        L.box('solid', -0.75, yy - 0.05, zz - 0.26, 0.75, yy, zz, col('#9aa0a6'));
      }
      const zTop = 1.8 - run;
      L.box('solid', -0.8, top - 0.08, zTop - 1.6, 0.8, top, zTop, col('#9aa0a6'));
      for (const s of [-1, 1]) {
        L.box('solid', s * 0.78 - 0.08, 0.95, zTop - 0.2, s * 0.78 + 0.08, top - 0.08, 1.9, col(seed % 2 ? '#2f7de1' : '#f5c21b'));
        L.beam('solid', [s * 0.8, 2.0, 1.8], [s * 0.8, top + 1.0, zTop], 0.06, STEEL);
        L.beam('solid', [s * 0.8, top + 1.0, zTop], [s * 0.8, top + 1.0, zTop - 1.5], 0.06, STEEL);
        L.beam('solid', [s * 0.8, top, zTop - 1.5], [s * 0.8, top + 2.2, zTop - 1.5], 0.07, STEEL);
      }
      L.box('solid', -0.9, top + 2.2, zTop - 1.7, 0.9, top + 2.3, zTop + 0.3, col('#c9ccd1'));
      for (const wx of [-1.0, 1.0]) for (const wz of [-2.4, 2.8]) wheel(wx, wz, 0.42);
      break;
    }
    case 'pushback': {
      L.box('solid', -1.5, 0.3, -3.0, 1.5, 1.3, 3.0, yellow);
      L.box('solid', -1.3, 1.3, 1.2, -0.1, 2.3, 2.6, yellow);
      toyStuds(L, -1.5, 1.5, -3.0, 1.1, 1.3, yellow, 0.7);
      toyStuds(L, -1.3, -0.1, 1.2, 2.6, 2.3, yellow, 0.6);
      L.box('glass', -1.25, 1.5, 1.15, -0.15, 2.2, 2.65, DARK);
      L.box('solid', -0.5, 0.5, -3.6, 0.5, 0.7, -3.0, STEEL); // tow bar
      L.box('lamp', -1.0, 2.3, 1.7, -0.6, 2.45, 2.0, col('#ffb02a'));
      for (const wx of [-1.3, 1.3]) for (const wz of [-2.0, 2.0]) wheel(wx, wz, 0.5);
      break;
    }
    case 'gpu': {
      L.box('solid', -0.7, 0.3, -1.0, 0.7, 1.4, 1.0, yellow);
      L.box('solid', -0.72, 0.9, -0.6, 0.72, 1.2, 0.6, col('#3a3d40'));
      toyStuds(L, -0.7, 0.7, -1.0, 1.0, 1.4, yellow);
      for (const wx of [-0.6, 0.6]) for (const wz of [-0.7, 0.7]) wheel(wx, wz, 0.22);
      break;
    }
    case 'cone': {
      L.shape('solid', SHAPES.cone, 0, 0.38, 0, 0.18, 0.72, 0.18, col('#ff6a00'));
      L.box('solid', -0.25, 0, -0.25, 0.25, 0.04, 0.25, col('#ff6a00'));
      break;
    }
  }
}
