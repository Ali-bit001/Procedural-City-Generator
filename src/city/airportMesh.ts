/**
 * Airport, in its own frame (s along the runway, q across it; the terminal is on the +q side):
 *   runway with edge lines, dashed centreline, threshold piano keys, touchdown and aiming-point bars,
 *   edge / threshold / approach lights; a parallel taxiway with link taxiways and yellow centrelines;
 *   a concrete apron with airliners on their stands and jet bridges; a glass terminal; a control
 *   tower; hangars; a landside car park.
 */
import * as THREE from 'three';
import { LocalFrame, MeshBuilder, SHAPES, col } from '../buildings/mesher/MeshBuilder';
import { STYLE_ID } from '../render/windowMaterial';
import type { CityMaterials } from '../render/materials';
import type { P2 } from './graph';

export interface Airport {
  /** Runway centre. */
  c: P2;
  /** Unit vector along the runway. */
  a: P2;
  /** Ground level of the airfield. */
  y: number;
  /** Runway length. */
  len: number;
  /** Approach-light ground heights beyond each end (sampled by the layout): [s, y][]. */
  approach: [number, number][];
  seed: number;
}

/** Footprint dims (q from the runway centreline). */
export const AIRPORT = { width: 45, taxiQ: 170, taxiW: 23, apronQ0: 182, apronQ1: 335, termQ0: 342, termQ1: 388, parkQ0: 398, parkQ1: 452, apronS: 330 };

const ASPH = col('#3c3e42');
const TAXI = col('#45474b');
const APRON = col('#b3afa6');
const WHITE = col('#f1f0ea');
const YELLOW = col('#e6b930');
const LIGHT_W = col('#fff6d8');
const LIGHT_G = col('#35e06a');
const LIGHT_R = col('#ff3b30');
const LIGHT_B = col('#3b7bff');

export function buildAirport(ap: Airport, mats: CityMaterials): THREE.Group {
  const b = new MeshBuilder();
  const rot = Math.atan2(-ap.a[1], ap.a[0]); // local +x along the runway, local +z across (towards the terminal side)
  const F = new LocalFrame(b, ap.c[0], ap.y, ap.c[1], rot);
  const flat = (s0: number, s1: number, q0: number, q1: number, y: number, c: THREE.Color) => {
    b.quad('solid', F.p(s0, y, q0), F.p(s1, y, q0), F.p(s1, y, q1), F.p(s0, y, q1), c, new THREE.Vector3(0, 1, 0));
  };
  const L = ap.len / 2;
  const { width, taxiQ, taxiW, apronQ1, termQ0, termQ1, parkQ0, parkQ1, apronS } = AIRPORT;
  const hw = width / 2;
  // ---- Runway and its markings.
  flat(-L, L, -hw, hw, 0.06, ASPH);
  flat(-L + 2, L - 2, -hw + 1, -hw + 1.9, 0.08, WHITE);
  flat(-L + 2, L - 2, hw - 1.9, hw - 1, 0.08, WHITE);
  for (let s = -L + 70; s < L - 100; s += 52) flat(s, s + 30, -0.45, 0.45, 0.08, WHITE);
  for (const end of [-1, 1]) {
    const s0 = end * (L - 6);
    // Piano keys.
    for (let k = 0; k < 8; k++) for (const side of [-1, 1]) {
      const q = side * (2.5 + k * 2.4);
      flat(Math.min(s0, s0 - end * 30), Math.max(s0, s0 - end * 30), q - 0.9, q + 0.9, 0.08, WHITE);
    }
    // Touchdown zone and aiming point.
    for (const d of [150, 450]) for (const side of [-1, 1]) {
      const s = end * (L - 6 - d);
      flat(Math.min(s, s - end * 22), Math.max(s, s - end * 22), side * 6 - 1.5, side * 6 + 1.5, 0.08, WHITE);
    }
    const sa = end * (L - 6 - 300);
    for (const side of [-1, 1]) flat(Math.min(sa, sa - end * 45), Math.max(sa, sa - end * 45), side * 9.5 - 5, side * 9.5 + 5, 0.08, WHITE);
    // Threshold lights (green) and approach lights (white bars on poles) beyond the end.
    for (let q = -hw; q <= hw; q += 3) F.box('lamp', end * L - 0.3, 0.06, q - 0.3, end * L + 0.3, 0.4, q + 0.3, LIGHT_G);
    for (const [s, gy] of ap.approach.filter(([s]) => Math.sign(s) === end)) {
      const y = gy - ap.y;
      F.box('solid', s - 0.15, y, -0.15, s + 0.15, Math.max(y + 0.5, 1.2), 0.15, col('#7a7d80'));
      F.box('lamp', s - 0.4, Math.max(y + 0.5, 1.2), -7, s + 0.4, Math.max(y + 0.5, 1.2) + 0.4, 7, LIGHT_W);
    }
  }
  // Runway edge lights.
  for (let s = -L + 10; s <= L - 10; s += 60) for (const q of [-hw - 1.5, hw + 1.5]) F.box('lamp', s - 0.25, 0.06, q - 0.25, s + 0.25, 0.55, q + 0.25, Math.abs(s) > L - 600 ? (s * Math.sign(q) > 0 ? LIGHT_R : LIGHT_W) : LIGHT_W);
  // ---- Taxiway, links and centrelines.
  const tq0 = taxiQ - taxiW / 2;
  const tq1 = taxiQ + taxiW / 2;
  flat(-L + 30, L - 30, tq0, tq1, 0.05, TAXI);
  flat(-L + 30, L - 30, taxiQ - 0.15, taxiQ + 0.15, 0.07, YELLOW);
  for (const s of [-L + 45, -L * 0.45, 0, L * 0.45, L - 45]) {
    flat(s - taxiW / 2, s + taxiW / 2, hw, tq0, 0.05, TAXI);
    flat(s - 0.15, s + 0.15, hw, tq0, 0.07, YELLOW);
    for (let q = hw + 5; q < tq0; q += 25) for (const ds of [-taxiW / 2 - 1, taxiW / 2 + 1]) F.box('lamp', s + ds - 0.2, 0.05, q - 0.2, s + ds + 0.2, 0.4, q + 0.2, LIGHT_B);
  }
  for (let s = -L + 40; s < L - 40; s += 40) for (const q of [tq0 - 1, tq1 + 1]) F.box('lamp', s - 0.2, 0.05, q - 0.2, s + 0.2, 0.4, q + 0.2, LIGHT_B);
  // ---- Apron, stands and the terminal.
  flat(-apronS, apronS, tq1, apronQ1, 0.04, APRON);
  const standS = [-240, -160, -80, 0, 80, 160, 240];
  const glass = col('#5d7486');
  const termH = 17;
  // Terminal: long low glass hall, white roof with an overhang.
  F.box('solid', -220, 0, termQ0, 220, termH, termQ1, col('#d8d6d0'));
  const front = (s0: number, s1: number, y0: number, y1: number) => {
    b.winQuad('window', F.p(s0, y0, termQ0 - 0.05), F.p(s1, y0, termQ0 - 0.05), F.p(s1, y1, termQ0 - 0.05), F.p(s0, y1, termQ0 - 0.05), glass, s1 - s0, y1 - y0, STYLE_ID.curtain, 1.5, F.dir(0, 0, -1));
    b.winQuad('window', F.p(s1, y0, termQ1 + 0.05), F.p(s0, y0, termQ1 + 0.05), F.p(s0, y1, termQ1 + 0.05), F.p(s1, y1, termQ1 + 0.05), glass, s1 - s0, y1 - y0, STYLE_ID.curtain, 1.3, F.dir(0, 0, 1));
  };
  for (let f = 0; f < 3; f++) front(-218, 218, 1 + f * 5.2, 1 + (f + 1) * 5.2 - 0.3);
  F.box('solid', -228, termH, termQ0 - 8, 228, termH + 1.4, termQ1 + 6, WHITE);
  F.box('solid', -60, termH + 1.4, termQ0 + 5, 60, termH + 6, termQ1 - 5, col('#c9c6be'));
  // Jet bridges and airliners at the stands.
  standS.forEach((s, i) => {
    F.box('solid', s - 1.6, 4, apronQ1 - 2, s + 1.6, 7, termQ0, col('#c9ccd0'));
    F.box('solid', s - 0.8, 0, apronQ1 - 2, s + 0.8, 4, apronQ1 - 0.5, col('#7a7d80'));
    // Stand markings.
    flat(s - 0.12, s + 0.12, tq1 + 8, apronQ1 - 4, 0.06, YELLOW);
    if ((i * 7 + ap.seed) % 5 !== 3) airliner(b, F, s, apronQ1 - 26, 0, (ap.seed * 31 + i * 17) >>> 0);
  });
  // Control tower.
  const ts = apronS + 40;
  const tq = (apronQ1 + termQ1) / 2;
  F.shape('solid', SHAPES.cyl, ts, 22, tq, 4, 44, 4, col('#d3d0c8'));
  F.shape('solid', SHAPES.cylLow, ts, 45, tq, 8, 2, 8, col('#cfccc4'));
  F.shape('glass', SHAPES.cylLow, ts, 48.5, tq, 7.2, 5, 7.2, col('#2b3b48'));
  F.shape('solid', SHAPES.cylLow, ts, 51.6, tq, 8.4, 1.2, 8.4, WHITE);
  F.box('lamp', ts - 0.4, 54, tq - 0.4, ts + 0.4, 54.8, tq + 0.4, LIGHT_R);
  // Hangars at the far end of the apron.
  for (let k = 0; k < 2; k++) {
    const s0 = -apronS - 150 + k * 75;
    const s1 = s0 + 65;
    F.box('solid', s0, 0, tq1 + 20, s1, 14, apronQ1, col('#9fa5aa'));
    const mid = (s0 + s1) / 2;
    b.quad('solid', F.p(s0, 14, tq1 + 20), F.p(s0, 14, apronQ1), F.p(mid, 20, apronQ1), F.p(mid, 20, tq1 + 20), col('#7f868c'), F.dir(-1, 1, 0));
    b.quad('solid', F.p(mid, 20, tq1 + 20), F.p(mid, 20, apronQ1), F.p(s1, 14, apronQ1), F.p(s1, 14, tq1 + 20), col('#7f868c'), F.dir(1, 1, 0));
    b.winQuad('window', F.p(s0 + 3, 0.1, tq1 + 19.9), F.p(s1 - 3, 0.1, tq1 + 19.9), F.p(s1 - 3, 12, tq1 + 19.9), F.p(s0 + 3, 12, tq1 + 19.9), col('#8d9398'), s1 - s0 - 6, 11.9, STYLE_ID.garage, 0.5, F.dir(0, 0, -1));
  }
  flat(-apronS - 160, -apronS, tq1, apronQ1, 0.04, APRON);
  // Landside car park with stall lines.
  flat(-200, 200, parkQ0, parkQ1, 0.05, TAXI);
  for (let s = -196; s < 196; s += 2.6) for (const q of [parkQ0 + 2, parkQ0 + 30]) flat(s, s + 0.12, q, q + 5, 0.07, WHITE);
  const g = b.build(mats.materials, mats.depthMaterials);
  g.traverse((o) => {
    if (o instanceof THREE.Mesh) o.receiveShadow = true;
  });
  return g;
}

/** A twin-engine airliner, nose along local `heading` in the frame F, at (s, q). */
function airliner(b: MeshBuilder, F: LocalFrame, s: number, q: number, heading: number, seed: number): void {
  const at = F.p(s, 0, q);
  const base = F.dir(0, 0, 1);
  const yaw = Math.atan2(base.x, base.z) + heading;
  const P = new LocalFrame(b, at.x, at.y, at.z, yaw);
  const livery = col(['#c0392b', '#1f6fb5', '#0b8a4d', '#e67e22', '#2c3e50', '#8e44ad'][seed % 6]);
  const white = col('#f4f4f2');
  const grey = col('#9aa0a6');
  const len = 40;
  // Fuselage along local z (nose at +z).
  P.shape('solid', SHAPES.cyl, 0, 4.2, 0, 2.1, len - 8, 2.1, white, new THREE.Vector3(0, 0, 1));
  P.shape('solid', SHAPES.cone, 0, 4.2, len / 2 - 2, 2.1, 4, 2.1, white, new THREE.Vector3(0, 0, 1));
  P.shape('solid', SHAPES.cone, 0, 4.7, -len / 2 + 1, 1.8, 6, 1.4, white, new THREE.Vector3(0, 0.15, -1));
  P.box('solid', -2.12, 4.6, -len / 2 + 6, -2.08, 5.0, len / 2 - 6, livery);
  P.box('solid', 2.08, 4.6, -len / 2 + 6, 2.12, 5.0, len / 2 - 6, livery);
  P.box('glass', -1.2, 4.8, len / 2 - 2.6, 1.2, 5.5, len / 2 - 1.6, col('#1d2a35'));
  // Wings: swept trapezoids.
  for (const side of [-1, 1]) {
    const root0: [number, number, number] = [side * 2, 3.4, 3];
    const root1: [number, number, number] = [side * 2, 3.4, -4];
    const tip1: [number, number, number] = [side * 17, 4.4, -9];
    const tip0: [number, number, number] = [side * 17, 4.4, -6.5];
    b.quad('solid', P.p(...root0), P.p(...root1), P.p(...tip1), P.p(...tip0), grey, P.dir(0, 1, 0));
    b.quad('solid', P.p(...root0), P.p(...tip0), P.p(...tip1), P.p(...root1), grey, P.dir(0, -1, 0));
    // Engine under the wing.
    P.shape('solid', SHAPES.cyl, side * 6.5, 2.2, 0.5, 1.1, 4.2, 1.1, livery.clone().multiplyScalar(0.9), new THREE.Vector3(0, 0, 1));
    // Tailplane.
    b.quad('solid', P.p(side * 1, 5, -len / 2 + 5), P.p(side * 1, 5, -len / 2 + 1.5), P.p(side * 6.5, 5.3, -len / 2 + 0.5), P.p(side * 6.5, 5.3, -len / 2 + 2.5), grey, P.dir(0, 1, 0));
    b.quad('solid', P.p(side * 1, 5, -len / 2 + 5), P.p(side * 6.5, 5.3, -len / 2 + 2.5), P.p(side * 6.5, 5.3, -len / 2 + 0.5), P.p(side * 1, 5, -len / 2 + 1.5), grey, P.dir(0, -1, 0));
  }
  // Fin in the airline's colour.
  for (const side of [-0.05, 0.05]) b.quad('solid', P.p(side, 6, -len / 2 + 7), P.p(side, 6, -len / 2 + 1), P.p(side, 13, -len / 2 - 0.5), P.p(side, 13, -len / 2 + 2.5), livery, P.dir(Math.sign(side), 0, 0));
  // Landing gear.
  for (const [x, z] of [[0, len / 2 - 6], [-3, -1], [3, -1]]) P.box('solid', x - 0.35, 0, z - 0.6, x + 0.35, 2.2, z + 0.6, col('#2a2a2a'));
}
