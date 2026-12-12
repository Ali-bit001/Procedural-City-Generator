/**
 * Airport, in its own frame (s along the runway, q across it; the terminal is on the +q side):
 *   airside  - runway with edge lines, dashed centreline, threshold piano keys, touchdown and aiming-point
 *              bars, edge / threshold / approach lights; a parallel taxiway with link taxiways, hold
 *              bars and yellow centrelines; ILS localizer and glide-slope antennas; windsocks
 *   apron    - contact stands with lead-in lines and stop bars, each with a jet bridge (rotunda,
 *              telescopic tunnel, cab and drive wheels) docked at the aircraft's forward door; ground
 *              equipment round every parked aircraft (pushback tug, GPU, baggage tug and carts, belt
 *              loader, catering truck, fuel tanker, cones); remote stands with mobile passenger stairs
 *              at both doors and apron buses; floodlight masts; a service road along the terminal
 *   buildings- a glass terminal under a vaulted roof; a raised departures road with its ramps over the
 *              arrivals road; car park; control tower; hangars; cargo terminal with a freighter; fire
 *              station with crash tenders across the runway; fuel farm; radar; perimeter fence
 * The stands in LIVE_STANDS are left empty for the animated traffic (airTraffic.ts).
 */
import * as THREE from 'three';
import { LocalFrame, MeshBuilder, SHAPES, col } from '../buildings/mesher/MeshBuilder';
import { drawProp, drawPropFar } from '../buildings/mesher/propMesher';
import { STYLE_ID } from '../render/windowMaterial';
import type { CityMaterials } from '../render/materials';
import type { P2 } from './graph';
import { LIVERIES, drawGse, drawPlane, planeDims, type PlaneSpec, type PlaneType } from './aircraft';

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
export const AIRPORT = { width: 45, taxiQ: 170, taxiW: 23, apronQ0: 182, apronQ1: 342, termQ0: 342, termQ1: 388, roadQ0: 391, roadQ1: 403, parkQ0: 414, parkQ1: 458, outerQ: 465, apronS: 330, field0: -82 };
/** Contact stands along the terminal (s of each stand centreline). */
export const STAND_S = [-240, -160, -80, 0, 80, 160, 240];
/** Half length of the terminal: past the jet bridges of the outermost stands (each 9 m to the +s side of its stand). */
const TERM_S = 258;
/** Stands kept free for the animated traffic. */
export const LIVE_STANDS = [1, 3, 5];
/** Where an aircraft's nose stops at a contact stand. */
export const NOSE_Q = 330;
/** The taxiway link positions (s) for a runway of half length L. */
export const linkS = (L: number) => [-L + 45, -L * 0.45, 0, L * 0.45, L - 45];

const ASPH = col('#3c3e42');
const TAXI = col('#45474b');
const APRON = col('#b3afa6');
const WHITE = col('#f1f0ea');
const YELLOW = col('#e6b930');
const RED_PAINT = col('#b8322a');
const LIGHT_W = col('#fff6d8');
const LIGHT_G = col('#35e06a');
const LIGHT_R = col('#ff3b30');
const LIGHT_B = col('#3b7bff');
const CONC = col('#c9c4b8');
const STEEL = col('#8f959b');
const GLASS = col('#5d7486');

/** A seeded pseudo-random stream. */
function stream(seed: number): () => number {
  let s = (seed % 2147483646) + 1;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

export function pickPlaneSpec(rand: () => number, allow: PlaneType[] = ['narrow', 'narrow', 'narrow', 'wide', 'wide', 'jumbo', 'regional']): PlaneSpec {
  return { type: allow[Math.floor(rand() * allow.length)], livery: LIVERIES[Math.floor(rand() * LIVERIES.length)] };
}

/** Something drawn in full within `dist` of its centre, and as `far` beyond (see main.ts). */
export interface Detail {
  near: THREE.Object3D;
  far: THREE.Object3D;
  centre: THREE.Vector3;
  dist: number;
}

/** The airport; its group's userData.details lists the parts that change with distance. */
export function buildAirport(ap: Airport, mats: CityMaterials): THREE.Group {
  const b = new MeshBuilder();
  const rand = stream(ap.seed);
  const rot = Math.atan2(-ap.a[1], ap.a[0]); // local +x along the runway, local +z across (towards the terminal side)
  const F = new LocalFrame(b, ap.c[0], ap.y, ap.c[1], rot);
  const flat = (s0: number, s1: number, q0: number, q1: number, y: number, c: THREE.Color) => {
    b.quad('solid', F.p(s0, y, q0), F.p(s1, y, q0), F.p(s1, y, q1), F.p(s0, y, q1), c, new THREE.Vector3(0, 1, 0));
  };
  const L = ap.len / 2;
  const { width, taxiQ, taxiW, apronQ1, termQ0, termQ1, roadQ0, roadQ1, parkQ0, parkQ1, outerQ, apronS, field0 } = AIRPORT;
  const hw = width / 2;
  const fieldS = L + 60;

  // ---- Runway and its markings.
  flat(-L, L, -hw, hw, 0.06, ASPH);
  flat(-L + 2, L - 2, -hw + 1, -hw + 1.9, 0.08, WHITE);
  flat(-L + 2, L - 2, hw - 1.9, hw - 1, 0.08, WHITE);
  for (let s = -L + 70; s < L - 100; s += 52) flat(s, s + 30, -0.45, 0.45, 0.08, WHITE);
  for (const end of [-1, 1]) {
    const s0 = end * (L - 6);
    for (let k = 0; k < 8; k++) for (const side of [-1, 1]) {
      const q = side * (2.5 + k * 2.4);
      flat(Math.min(s0, s0 - end * 30), Math.max(s0, s0 - end * 30), q - 0.9, q + 0.9, 0.08, WHITE);
    }
    // Threshold bar, touchdown zone and aiming point.
    flat(Math.min(s0 - end * 32, s0 - end * 34), Math.max(s0 - end * 32, s0 - end * 34), -hw + 2, hw - 2, 0.08, WHITE);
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
    // ILS localizer array beyond the end, windsock beside the touchdown zone.
    for (let q = -14; q <= 14; q += 2.8) F.box('solid', end * (L + 42) - 0.1, 0, q - 0.1, end * (L + 42) + 0.1, 2.6, q + 0.1, col('#e8e6df'));
    F.box('solid', end * (L + 42) - 0.2, 2.4, -14.2, end * (L + 42) + 0.2, 2.7, 14.2, RED_PAINT);
    const ws = end * (L - 220);
    F.box('solid', ws - 0.12, 0, -hw - 26, ws + 0.12, 6.2, -hw - 25.8, STEEL);
    for (let k = 0; k < 5; k++) F.shape('solid', SHAPES.cylLow, ws + 0.6 + k * 0.75, 5.9, -hw - 25.9, 0.42 - k * 0.05, 0.75, 0.42 - k * 0.05, k % 2 ? WHITE : col('#ff6a00'), new THREE.Vector3(1, 0, 0));
  }
  // Glide-slope antenna mast by the landing end.
  F.box('solid', -L + 300 - 0.4, 0, -hw - 40, -L + 300 + 0.4, 14, -hw - 39.2, col('#e8e6df'));
  F.box('solid', -L + 300 - 0.4, 12, -hw - 40.4, -L + 300 + 0.4, 14, -hw - 38.8, RED_PAINT);
  // Runway edge lights.
  for (let s = -L + 10; s <= L - 10; s += 60) for (const q of [-hw - 1.5, hw + 1.5]) F.box('lamp', s - 0.25, 0.06, q - 0.25, s + 0.25, 0.55, q + 0.25, Math.abs(s) > L - 600 ? (s * Math.sign(q) > 0 ? LIGHT_R : LIGHT_W) : LIGHT_W);

  // ---- Taxiway, links, hold bars and centrelines.
  const tq0 = taxiQ - taxiW / 2;
  const tq1 = taxiQ + taxiW / 2;
  flat(-L + 30, L - 30, tq0, tq1, 0.05, TAXI);
  flat(-L + 30, L - 30, taxiQ - 0.15, taxiQ + 0.15, 0.07, YELLOW);
  for (const s of linkS(L)) {
    flat(s - taxiW / 2, s + taxiW / 2, hw, tq0, 0.05, TAXI);
    flat(s - 0.15, s + 0.15, hw, tq0, 0.07, YELLOW);
    // Runway-holding position: two solid and two dashed yellow bars.
    for (let k = 0; k < 4; k++) {
      const q = hw + 38 + k * 0.9;
      if (k < 2) flat(s - taxiW / 2 + 0.5, s + taxiW / 2 - 0.5, q, q + 0.3, 0.07, YELLOW);
      else for (let x = s - taxiW / 2 + 0.5; x < s + taxiW / 2 - 1.5; x += 2.4) flat(x, x + 1.2, q, q + 0.3, 0.07, YELLOW);
    }
    F.box('lamp', s - taxiW / 2 - 2, 0.05, hw + 38, s - taxiW / 2 - 1.2, 0.9, hw + 38.6, col('#ffcf3a'));
    for (let q = hw + 5; q < tq0; q += 25) for (const ds of [-taxiW / 2 - 1, taxiW / 2 + 1]) F.box('lamp', s + ds - 0.2, 0.05, q - 0.2, s + ds + 0.2, 0.4, q + 0.2, LIGHT_B);
  }
  for (let s = -L + 40; s < L - 40; s += 40) for (const q of [tq0 - 1, tq1 + 1]) F.box('lamp', s - 0.2, 0.05, q - 0.2, s + 0.2, 0.4, q + 0.2, LIGHT_B);

  // ---- Apron: contact stands in front of the terminal, remote stands to the east, the hangar apron to the west.
  const remoteS1 = Math.min(fieldS - 30, apronS + 190);
  flat(-apronS, remoteS1, tq1, apronQ1, 0.04, APRON);
  flat(-apronS - 160, -apronS, tq1, apronQ1 - 7, 0.04, APRON);
  // Service road along the terminal face, and the apron edge line.
  flat(-apronS, apronS, apronQ1 - 6.5, apronQ1 - 6.3, 0.06, WHITE);
  for (let s = -apronS; s < apronS; s += 6) flat(s, s + 3, apronQ1 - 3.3, apronQ1 - 3.15, 0.06, WHITE);
  flat(-apronS, remoteS1, tq1 + 10, tq1 + 10.2, 0.06, WHITE);
  // Floodlight masts between the stands.
  for (const s of [...STAND_S.slice(0, -1).map((x) => x + 40), -apronS + 10, remoteS1 - 40]) {
    F.box('solid', s - 0.35, 0, apronQ1 - 5.4, s + 0.35, 24, apronQ1 - 4.7, STEEL);
    F.box('solid', s - 2.2, 23.6, apronQ1 - 5.6, s + 2.2, 25.2, apronQ1 - 4.4, col('#5a5f66'));
    F.box('lamp', s - 2.0, 23.5, apronQ1 - 5.7, s + 2.0, 23.6, apronQ1 - 4.3, col('#fffbe8'));
  }

  // Stands: lead-in line, stop bar, the aircraft, its jet bridge and ground equipment.
  STAND_S.forEach((s, i) => {
    flat(s - 0.12, s + 0.12, tq1 + 4, NOSE_Q + 2, 0.06, YELLOW);
    for (const nq of [NOSE_Q - 22, NOSE_Q - 4, NOSE_Q]) flat(s - 1.6, s + 1.6, nq - 0.15, nq + 0.15, 0.06, YELLOW);
    // Stand safety box (red) near the terminal.
    flat(s + 6, s + 20, apronQ1 - 14, apronQ1 - 13.8, 0.06, RED_PAINT);
    const live = LIVE_STANDS.includes(i);
    const occupied = !live && rand() > 0.12;
    const spec = occupied ? pickPlaneSpec(rand, ['narrow', 'narrow', 'narrow', 'wide', 'wide', 'jumbo']) : null;
    let door: THREE.Vector3 | null = null;
    let doorY = 4.6;
    if (spec) {
      const d = planeDims(spec.type);
      const P = planeFrame(b, F, s, NOSE_Q - d.len / 2, 0);
      drawPlane(b, P, spec);
      door = P.p(d.r + 0.1, d.doorY, d.doorZ - 1);
      doorY = d.doorY;
      groundCrew(b, P, d, rand);
    }
    jetBridge(b, F, s, door, doorY);
    if (!spec) {
      // Equipment waiting at an empty stand.
      drawGse(b, F, 'tug', s + 14, 0, apronQ1 - 10, -Math.PI / 2);
      for (let k = 0; k < 3; k++) drawGse(b, F, 'cart', s + 18.5 + k * 3.4, 0, apronQ1 - 10, -Math.PI / 2, 0, i + k);
      drawGse(b, F, 'gpu', s - 14, 0, apronQ1 - 11, 0);
    }
  });
  // Remote stands: aircraft served by mobile passenger stairs and apron buses.
  for (let k = 0; k < 2; k++) {
    const s = apronS + 55 + k * 78;
    if (s + 22 > remoteS1) break;
    flat(s - 0.12, s + 0.12, tq1 + 4, apronQ1 - 12, 0.06, YELLOW);
    const spec = pickPlaneSpec(rand, ['narrow', 'regional', 'regional']);
    const d = planeDims(spec.type);
    const P = planeFrame(b, F, s, apronQ1 - 16 - d.len / 2, 0);
    drawPlane(b, P, spec);
    // Stairs at the forward and rear left doors (their front, local -z, faces the fuselage).
    for (const dz of [d.doorZ - 1, d.aftDoorZ]) drawGse(b, P, 'stairs', d.r + 2.8, 0, dz, Math.PI / 2, d.doorY, k);
    const bus = P.p(d.r + 16, 0, d.doorZ - 6);
    const dirb = P.dir(0, 0, 1);
    drawProp(b, { kind: 'bus', x: bus.x, y: bus.y, z: bus.z, rot: Math.atan2(dirb.x, dirb.z) + Math.PI, color: k ? '#1f6fb5' : '#e9e6df', d: 13 });
    drawGse(b, P, 'fuel', -d.r - 7, 0, d.wingLE - d.rootChord * 0.5, 0);
    for (const z of [d.len / 2 + 2]) drawGse(b, P, 'cone', 0, 0, z, 0);
  }

  // ---- Terminal: long glass hall under a vaulted roof, a taller central hall.
  const termH = 17;
  F.box('solid', -TERM_S, 0, termQ0, TERM_S, termH, termQ1, col('#d8d6d0'));
  const facade = (s0: number, s1: number, y0: number, y1: number) => {
    b.winQuad('window', F.p(s0, y0, termQ0 - 0.05), F.p(s1, y0, termQ0 - 0.05), F.p(s1, y1, termQ0 - 0.05), F.p(s0, y1, termQ0 - 0.05), GLASS, s1 - s0, y1 - y0, STYLE_ID.curtain, 1.5, F.dir(0, 0, -1));
    b.winQuad('window', F.p(s1, y0, termQ1 + 0.05), F.p(s0, y0, termQ1 + 0.05), F.p(s0, y1, termQ1 + 0.05), F.p(s1, y1, termQ1 + 0.05), GLASS, s1 - s0, y1 - y0, STYLE_ID.curtain, 1.3, F.dir(0, 0, 1));
  };
  for (let f = 0; f < 3; f++) facade(-TERM_S + 2, TERM_S - 2, 1 + f * 5.2, 1 + (f + 1) * 5.2 - 0.3);
  for (const e of [-1, 1]) b.winQuad('window', F.p(e * (TERM_S + 0.05), 1, e > 0 ? termQ0 : termQ1), F.p(e * (TERM_S + 0.05), 1, e > 0 ? termQ1 : termQ0), F.p(e * (TERM_S + 0.05), 16, e > 0 ? termQ1 : termQ0), F.p(e * (TERM_S + 0.05), 16, e > 0 ? termQ0 : termQ1), GLASS, termQ1 - termQ0, 15, STYLE_ID.curtain, 1.2, F.dir(e, 0, 0));
  // Vaulted roof: arcs across the building, running the whole length, with a deep overhang landside.
  const v0 = termQ0 - 6;
  const v1 = termQ1 + 3;
  const arcs = 10;
  const roofS = TERM_S + 12;
  const roofY = (t: number) => termH + 0.6 + 7 * Math.sin(Math.PI * t);
  for (let k = 0; k < arcs; k++) {
    const t0 = k / arcs;
    const t1 = (k + 1) / arcs;
    const qa = v0 + (v1 - v0) * t0;
    const qb = v0 + (v1 - v0) * t1;
    b.quad('solid', F.p(-roofS, roofY(t0), qa), F.p(roofS, roofY(t0), qa), F.p(roofS, roofY(t1), qb), F.p(-roofS, roofY(t1), qb), WHITE, F.dir(0, 1, 0));
    b.quad('solid', F.p(-roofS, roofY(t0) - 0.5, qa), F.p(-roofS, roofY(t1) - 0.5, qb), F.p(roofS, roofY(t1) - 0.5, qb), F.p(roofS, roofY(t0) - 0.5, qa), col('#e2e0da'), F.dir(0, -1, 0));
  }
  for (const e of [-1, 1]) for (let k = 0; k < arcs; k++) {
    const t0 = k / arcs;
    const t1 = (k + 1) / arcs;
    b.quad('solid', F.p(e * roofS, termH + 0.1, v0 + (v1 - v0) * t0), F.p(e * roofS, termH + 0.1, v0 + (v1 - v0) * t1), F.p(e * roofS, roofY(t1), v0 + (v1 - v0) * t1), F.p(e * roofS, roofY(t0), v0 + (v1 - v0) * t0), WHITE, F.dir(e, 0, 0));
  }
  // Skylight bands along the vault.
  for (const t of [0.3, 0.5, 0.7]) {
    const qa = v0 + (v1 - v0) * (t - 0.025);
    const qb = v0 + (v1 - v0) * (t + 0.025);
    for (let s = -TERM_S + 5; s < TERM_S - 5; s += 43) b.quad('glass', F.p(s, roofY(t - 0.025) + 0.08, qa), F.p(s + 38, roofY(t - 0.025) + 0.08, qa), F.p(s + 38, roofY(t + 0.025) + 0.08, qb), F.p(s, roofY(t + 0.025) + 0.08, qb), col('#6f8fa6'), F.dir(0, 1, 0));
  }
  // Airside: gate lounges are lit through the glass; a sign on the landside face.
  F.box('solid', -40, termH - 4.5, termQ1 + 0.1, 40, termH - 1.5, termQ1 + 0.5, col('#1f3f73'));
  F.box('lamp', -36, termH - 4, termQ1 + 0.5, 36, termH - 2, termQ1 + 0.6, col('#f4f4f2'));

  // ---- Landside: arrivals road at ground, the departures road raised over it, ramps, car park, loop road.
  const deckY = 6.4;
  const deckS = TERM_S + 2;
  flat(-345, 345, roadQ0, roadQ1, 0.05, TAXI);
  for (let s = -340; s < 340; s += 9) flat(s, s + 3, (roadQ0 + roadQ1) / 2 - 0.1, (roadQ0 + roadQ1) / 2 + 0.1, 0.07, WHITE);
  // Departures deck on columns, kerbside canopy, parapet.
  F.box('solid', -deckS, deckY - 1.1, roadQ0 - 3, deckS, deckY, roadQ1, CONC);
  flat(-deckS, deckS, roadQ0 - 3, roadQ0 - 0.5, deckY + 0.15, col('#cfcac0'));
  flat(-deckS, deckS, roadQ0 - 0.5, roadQ1, deckY + 0.02, TAXI);
  for (let s = -deckS + 5; s < deckS - 5; s += 9) flat(s, s + 3, (roadQ0 + roadQ1) / 2 - 0.1, (roadQ0 + roadQ1) / 2 + 0.1, deckY + 0.04, WHITE);
  F.box('solid', -deckS, deckY, roadQ1 - 0.4, deckS, deckY + 1.1, roadQ1, CONC);
  for (let s = -240; s <= 240; s += 24) F.box('solid', s - 0.6, 0, roadQ1 - 1.6, s + 0.6, deckY - 1.1, roadQ1 - 0.4, CONC);
  for (let s = -240; s <= 240; s += 30) F.box('solid', s - 0.15, deckY, roadQ0 - 2.2, s + 0.15, deckY + 4, roadQ0 - 1.9, STEEL);
  F.box('solid', -TERM_S, deckY + 4, roadQ0 - 3.5, TERM_S, deckY + 4.3, roadQ0 + 2.5, GLASS);
  // Ramps: from each end of the deck down to the loop road, alongside the arrivals road.
  for (const e of [-1, 1]) {
    const sA = e * deckS;
    const sB = e * 336;
    const qa = roadQ1;
    const qb = roadQ1 + 8;
    b.quad('solid', F.p(sA, deckY + 0.02, qa), F.p(sB, 0.06, qa), F.p(sB, 0.06, qb), F.p(sA, deckY + 0.02, qb), TAXI, F.dir(0, 1, 0));
    b.quad('solid', F.p(sA, deckY - 1.1, qb), F.p(sB, 0, qb), F.p(sB, 0.06, qb), F.p(sA, deckY + 0.02, qb), CONC, F.dir(0, 0, 1));
    b.quad('solid', F.p(sA, deckY - 1.1, qa), F.p(sA, deckY + 0.02, qa), F.p(sB, 0.06, qa), F.p(sB, 0, qa), CONC, F.dir(0, 0, -1));
    b.quad('solid', F.p(sA, deckY + 0.02, qb), F.p(sB, 0.06, qb), F.p(sB, 1.0, qb), F.p(sA, deckY + 1.1, qb), CONC, F.dir(0, 0, 1));
  }
  // Loop road round the car park, joining the access road at the landside edge.
  flat(-345, 345, outerQ - 4, outerQ + 4, 0.05, TAXI);
  for (const e of [-1, 1]) flat(e * 345 - 4, e * 345 + 4, roadQ0, outerQ + 4, 0.05, TAXI);
  // Car park with stall lines and parked cars.
  flat(-330, 330, parkQ0, parkQ1, 0.05, col('#55585d'));
  flat(-4, 4, parkQ0, outerQ, 0.06, TAXI);
  // (Hundreds of cars: in blocks along the car park, boxes from further off.)
  const BLOCKS = 4;
  const parked = Array.from({ length: BLOCKS }, () => ({ near: new MeshBuilder(), far: new MeshBuilder() }));
  const carCols = ['#c0392b', '#1f6fb5', '#e9e6df', '#2d2d2d', '#9aa0a6', '#2e8b57', '#d4a017', '#f4f4f2'];
  for (let s = -326; s < 326; s += 2.6) {
    if (Math.abs(s) < 6) continue;
    for (const [q, face] of [[parkQ0 + 2, 1], [parkQ0 + 16, -1], [parkQ0 + 26, 1], [parkQ0 + 40, -1]] as [number, number][]) {
      flat(s, s + 0.12, q, q + 5 * face, 0.07, WHITE);
      if (rand() < 0.62) {
        const p = F.p(s + 1.3, 0.05, q + 2.5 * face);
        const dir = F.dir(0, 0, face);
        const car = { kind: 'car' as const, x: p.x, y: p.y, z: p.z, rot: Math.atan2(dir.x, dir.z), color: carCols[Math.floor(rand() * carCols.length)] };
        const block = parked[Math.min(BLOCKS - 1, Math.floor(((s + 326) / 652) * BLOCKS))];
        drawProp(block.near, car);
        drawPropFar(block.far, car);
      }
    }
  }
  // Taxis and buses at the kerbs.
  for (let k = 0; k < 9; k++) {
    const p = F.p(-150 + k * 34, 0.05, roadQ0 + 3);
    const dir = F.dir(1, 0, 0);
    drawProp(b, { kind: 'car', x: p.x, y: p.y, z: p.z, rot: Math.atan2(dir.x, dir.z), color: '#f2c94c' });
    const pd = F.p(-170 + k * 38, deckY + 0.05, roadQ0 + 2.5);
    if (rand() < 0.7) drawProp(b, { kind: 'car', x: pd.x, y: pd.y, z: pd.z, rot: Math.atan2(dir.x, dir.z), color: carCols[Math.floor(rand() * carCols.length)] });
  }
  for (const s of [-60, 90]) {
    const p = F.p(s, 0.05, roadQ1 - 3);
    const dir = F.dir(1, 0, 0);
    drawProp(b, { kind: 'bus', x: p.x, y: p.y, z: p.z, rot: Math.atan2(dir.x, dir.z), color: '#1f6fb5', d: 12 });
  }

  // ---- Control tower (with a base building) beside the remote apron.
  const ts = apronS + 40;
  const tq = (apronQ1 + termQ1) / 2 + 8;
  F.box('solid', ts - 14, 0, tq - 9, ts + 14, 8, tq + 9, col('#d8d6d0'));
  b.winQuad('window', F.p(ts - 14, 1, tq - 9.05), F.p(ts + 14, 1, tq - 9.05), F.p(ts + 14, 7, tq - 9.05), F.p(ts - 14, 7, tq - 9.05), GLASS, 28, 6, STYLE_ID.ribbon, 1.3, F.dir(0, 0, -1));
  F.shape('solid', SHAPES.cyl, ts, 27, tq, 3.6, 54, 3.6, col('#d3d0c8'));
  F.shape('solid', SHAPES.cylLow, ts, 54.5, tq, 8.5, 2, 8.5, col('#cfccc4'));
  F.shape('glass', SHAPES.cylLow, ts, 58.2, tq, 7.6, 5.4, 7.6, col('#2b3b48'));
  F.shape('solid', SHAPES.cylLow, ts, 61.5, tq, 9, 1.2, 9, WHITE);
  F.box('solid', ts - 0.1, 62, tq - 0.1, ts + 0.1, 67, tq + 0.1, STEEL);
  F.box('lamp', ts - 0.4, 67, tq - 0.4, ts + 0.4, 67.8, tq + 0.4, LIGHT_R);

  // ---- Hangars at the west end of the apron (one with its doors open on an aircraft).
  for (let k = 0; k < 2; k++) {
    const s0 = -apronS - 150 + k * 75;
    const s1 = s0 + 65;
    const qa = tq1 + 22;
    const qb = apronQ1 - 7;
    F.box('solid', s0, 0, qa, s1, 16, qb, col('#9fa5aa'));
    const mid = (s0 + s1) / 2;
    b.quad('solid', F.p(s0, 16, qa), F.p(s0, 16, qb), F.p(mid, 22, qb), F.p(mid, 22, qa), col('#7f868c'), F.dir(-1, 1, 0));
    b.quad('solid', F.p(mid, 22, qa), F.p(mid, 22, qb), F.p(s1, 16, qb), F.p(s1, 16, qa), col('#7f868c'), F.dir(1, 1, 0));
    if (k === 0) b.winQuad('window', F.p(s0 + 3, 0.1, qa - 0.1), F.p(s1 - 3, 0.1, qa - 0.1), F.p(s1 - 3, 14, qa - 0.1), F.p(s0 + 3, 14, qa - 0.1), col('#8d9398'), s1 - s0 - 6, 13.9, STYLE_ID.garage, 0.5, F.dir(0, 0, -1));
    else {
      // Open doors: a dark interior and the nose of an aircraft in maintenance.
      flat(s0 + 3, s1 - 3, qa - 0.12, qa + 2, 0.06, col('#2a2c30'));
      b.quad('solid', F.p(s0 + 3, 0.1, qa + 1), F.p(s1 - 3, 0.1, qa + 1), F.p(s1 - 3, 14, qa + 1), F.p(s0 + 3, 14, qa + 1), col('#26282c'), F.dir(0, 0, -1));
      const spec = pickPlaneSpec(rand, ['narrow']);
      const P = planeFrame(b, F, mid, qa + 2 - 6, Math.PI);
      drawPlane(b, P, spec);
    }
  }
  // ---- Cargo terminal with a freighter (long runways only, where there's room past the hangars).
  if (fieldS - (apronS + 160) > 150) {
    const c0 = -apronS - 170 - 150;
    const c1 = -apronS - 170;
    flat(c0, c1, tq1, apronQ1, 0.04, APRON);
    F.box('solid', c0 + 10, 0, apronQ1 - 60, c1 - 10, 14, apronQ1 - 10, col('#b8bcc0'));
    for (let s = c0 + 16; s < c1 - 16; s += 12) b.winQuad('window', F.p(s, 0.1, apronQ1 - 60.1), F.p(s + 9, 0.1, apronQ1 - 60.1), F.p(s + 9, 6, apronQ1 - 60.1), F.p(s, 6, apronQ1 - 60.1), col('#8d9398'), 9, 5.9, STYLE_ID.garage, 0.4, F.dir(0, 0, -1));
    F.box('solid', c0 + 10, 14, apronQ1 - 60, c0 + 40, 15.2, apronQ1 - 10, col('#e67e22'));
    const spec: PlaneSpec = { type: 'wide', livery: { body: '#f4f4f2', tail: '#e67e22', stripe: '#4b2a7a', engine: '#9aa0a6', belly: '#f4f4f2' } };
    const d = planeDims(spec.type);
    const P = planeFrame(b, F, (c0 + c1) / 2, apronQ1 - 66 - d.len / 2, 0);
    drawPlane(b, P, spec);
    for (let k = 0; k < 6; k++) {
      const p = F.p(c0 + 20 + k * 4, 0, apronQ1 - 64);
      const L2 = new LocalFrame(b, p.x, p.y, p.z, 0);
      L2.box('solid', -1.5, 0, -1.2, 1.5, 1.6, 1.2, col(['#c9ccd1', '#9aa0a6', '#d4a017'][k % 3]));
    }
    drawGse(b, P, 'beltLoader', -d.r - 3.4, 0, -6, -Math.PI / 2, 3.2);
    drawGse(b, P, 'fuel', d.r + 8, 0, d.wingLE - d.rootChord * 0.5, 0);
  }

  // ---- Fire station (crash tenders facing the runway) across the runway at mid-field.
  {
    const qa = field0 + 8;
    const qb = -hw - 22;
    flat(-40, 40, qb, -hw - 4, 0.04, TAXI);
    F.box('solid', -36, 0, qa, 36, 9, qb, col('#e9e6df'));
    F.box('solid', -36, 9, qa, 36, 9.6, qb, col('#8f959b'));
    F.box('solid', -36.1, 7.6, qb - 0.1, 36.1, 8.6, qb + 0.1, RED_PAINT);
    for (let k = 0; k < 4; k++) {
      const s0 = -32 + k * 16.5;
      b.winQuad('window', F.p(s0, 0.1, qb + 0.05), F.p(s0 + 13, 0.1, qb + 0.05), F.p(s0 + 13, 7, qb + 0.05), F.p(s0, 7, qb + 0.05), col('#c9ccd1'), 13, 6.9, STYLE_ID.garage, 0.6, F.dir(0, 0, 1));
      if (k < 3) crashTender(b, F, s0 + 6.5, qb + 8);
    }
    F.box('solid', 30, 10, qa + 4, 36, 22, qa + 10, col('#e9e6df'));
    F.box('glass', 29.8, 18, qa + 3.8, 36.2, 21, qa + 10.2, GLASS);
  }

  // ---- Fuel farm east of the landside loop.
  {
    const s0 = 360;
    if (s0 + 110 < fieldS) {
      flat(s0, s0 + 110, roadQ0, outerQ - 6, 0.04, col('#a7a297'));
      for (let k = 0; k < 4; k++) {
        const p = F.p(s0 + 20 + (k % 2) * 45, 0, roadQ0 + 18 + Math.floor(k / 2) * 34);
        drawProp(b, { kind: 'storageTank', x: p.x, y: p.y, z: p.z, rot: 0, color: '#e9e6df', color2: '#9aa0a6', w: 10, h: 11 });
      }
      F.box('solid', s0 + 85, 0, roadQ0 + 4, s0 + 104, 5, roadQ0 + 18, col('#d8d6d0'));
    }
  }
  // ---- Radar on a lattice tower west of the landside loop (the antenna turns: airTraffic.ts).
  {
    const s0 = -420;
    F.box('solid', s0 - 12, 0, roadQ0 + 20, s0 + 12, 4, roadQ0 + 38, col('#d8d6d0'));
    for (const [dx, dz] of [[-2, -2], [2, -2], [-2, 2], [2, 2]]) F.beam('solid', [s0 + dx, 0, roadQ0 + 50 + dz], [s0 + dx * 0.4, 22, roadQ0 + 50 + dz * 0.4], 0.3, STEEL);
    F.box('solid', s0 - 1.5, 22, roadQ0 + 48.5, s0 + 1.5, 24, roadQ0 + 51.5, col('#e9e6df'));
  }

  // ---- Perimeter fence round the airfield, with a gate for the access road.
  {
    const fenceC = col('#6d7277');
    const run = (s0: number, q0: number, s1: number, q1: number) => {
      const len = Math.hypot(s1 - s0, q1 - q0);
      const n = Math.max(1, Math.round(len / 8));
      for (let k = 0; k <= n; k++) {
        const s = s0 + ((s1 - s0) * k) / n;
        const q = q0 + ((q1 - q0) * k) / n;
        F.box('solid', s - 0.06, 0, q - 0.06, s + 0.06, 2.6, q + 0.06, fenceC);
      }
      const nn = F.dir(-(q1 - q0), 0, s1 - s0).normalize();
      for (const y of [0.9, 1.8, 2.55]) b.quad('solid', F.p(s0, y, q0), F.p(s1, y, q1), F.p(s1, y + 0.05, q1), F.p(s0, y + 0.05, q0), fenceC, nn);
    };
    const S = fieldS - 2;
    run(-S, field0 + 2, S, field0 + 2);
    run(S, field0 + 2, S, outerQ + 6);
    run(S, outerQ + 6, 12, outerQ + 6);
    run(-12, outerQ + 6, -S, outerQ + 6);
    run(-S, outerQ + 6, -S, field0 + 2);
  }

  const g = b.build(mats.materials, mats.depthMaterials);
  g.traverse((o) => {
    if (o instanceof THREE.Mesh) o.receiveShadow = true;
  });
  g.userData.details = parked.map((block, k): Detail => {
    const near = block.near.build(mats.materials, mats.depthMaterials);
    const far = block.far.build(mats.materials, mats.depthMaterials);
    far.name = 'far';
    near.visible = false;
    g.add(near, far);
    return { near, far, centre: F.p(-326 + (652 * (k + 0.5)) / BLOCKS, 0, (parkQ0 + parkQ1) / 2), dist: 420 };
  });
  return g;
}

/** Frame for an aircraft at (s, q) in the airport frame, nose towards +q turned by `heading`. */
export function planeFrame(b: MeshBuilder, F: LocalFrame, s: number, q: number, heading: number): LocalFrame {
  const at = F.p(s, 0, q);
  const base = F.dir(0, 0, 1);
  return new LocalFrame(b, at.x, at.y, at.z, Math.atan2(base.x, base.z) + heading);
}

/** Ground equipment round a parked aircraft (plane frame P). */
function groundCrew(b: MeshBuilder, P: LocalFrame, d: ReturnType<typeof planeDims>, rand: () => number): void {
  const nose = d.len / 2;
  const r = d.r;
  // Pushback tug and GPU at the nose, cones at the nose and the wingtips.
  if (rand() < 0.7) drawGse(b, P, 'pushback', 0, 0, nose + 4.5, Math.PI);
  drawGse(b, P, 'gpu', -2.5, 0, nose - 3, Math.PI / 2);
  drawGse(b, P, 'cone', 0, 0, nose + 1.2, 0);
  for (const s of [-1, 1]) drawGse(b, P, 'cone', s * (d.span / 2 + 1.5), 0, d.wingLE - d.sweep * (d.span / 2) - 1, 0);
  // Right side: belt loaders at the holds, a baggage train, catering at the rear door, fuel under the wing.
  const holdF = d.wingLE + (nose - d.wingLE) * 0.45;
  const holdA = d.wingLE - d.rootChord - 4;
  const sill = Math.max(1.6, d.yc - r * 0.55);
  drawGse(b, P, 'beltLoader', -r - 3.2, 0, holdF, -Math.PI / 2, sill);
  if (rand() < 0.75) drawGse(b, P, 'beltLoader', -r - 3.2, 0, holdA, -Math.PI / 2, sill);
  drawGse(b, P, 'tug', -r - 10, 0, holdF + 8, 0);
  const n = 2 + Math.floor(rand() * 3);
  for (let k = 0; k < n; k++) drawGse(b, P, 'cart', -r - 10, 0, holdF + 4.5 - k * 3.6, 0, 0, Math.floor(rand() * 10));
  if (rand() < 0.8) drawGse(b, P, 'catering', -r - 4.2, 0, d.aftDoorZ, -Math.PI / 2, d.doorY);
  if (rand() < 0.7) drawGse(b, P, 'fuel', -r - 8.5, 0, d.wingLE - d.rootChord * 0.4, Math.PI);
}

/**
 * Jet bridge from the terminal face to an aircraft door (or parked, retracted, when the stand is empty):
 * a fixed link, the rotunda on its column, the telescopic tunnel, the cab and the drive wheels.
 */
function jetBridge(b: MeshBuilder, F: LocalFrame, s: number, door: THREE.Vector3 | null, doorY: number): void {
  const grey = col('#c9ccd1');
  const dark = col('#5a5f66');
  const floor = 4.2;
  const rs = s + 9;
  const rq = AIRPORT.termQ0 - 9;
  // Fixed link and rotunda.
  F.box('solid', rs - 1.7, floor, rq, rs + 1.7, floor + 3, AIRPORT.termQ0, grey);
  F.box('glass', rs - 1.72, floor + 1, rq + 0.5, rs + 1.72, floor + 2.2, AIRPORT.termQ0 - 0.5, GLASS);
  F.shape('solid', SHAPES.cyl, rs, floor + 1.6, rq, 2.3, 3.6, 2.3, grey);
  F.shape('solid', SHAPES.cylLow, rs, floor / 2, rq, 0.6, floor, 0.6, dark);
  // The tunnel: to the door, or folded back along the terminal.
  const A = F.p(rs, floor, rq);
  let B: THREE.Vector3;
  let y1: number;
  if (door) {
    // The cab meets the fuselage beside the door (doors are on the +s side of the stand).
    B = door.clone().addScaledVector(F.dir(1, 0, 0), 2.3);
    y1 = door.y - 0.1;
  } else {
    B = F.p(rs - 4, floor, rq - 16);
    y1 = F.p(0, Math.min(doorY, 3.6) - 0.1, 0).y;
  }
  B.y = y1;
  const dx = B.x - A.x;
  const dz = B.z - A.z;
  const len = Math.hypot(dx, dz) || 1;
  const t = new THREE.Vector3(dx / len, 0, dz / len);
  const n = new THREE.Vector3(-t.z, 0, t.x);
  const W = 1.6;
  const H = 2.9;
  const at = (f: number, o: number, y: number) => new THREE.Vector3(A.x + dx * f + n.x * o, A.y + (B.y - A.y) * f + y, A.z + dz * f + n.z * o);
  const sections = [[0, 0.5, 1.0], [0.48, 1, 0.92]];
  for (const [f0, f1, k] of sections) {
    const w = W * k;
    const h = H * k;
    b.quad('solid', at(f0, -w, h), at(f1, -w, h), at(f1, w, h), at(f0, w, h), grey, new THREE.Vector3(0, 1, 0));
    b.quad('solid', at(f0, -w, 0), at(f0, w, 0), at(f1, w, 0), at(f1, -w, 0), dark, new THREE.Vector3(0, -1, 0));
    for (const side of [-1, 1]) {
      b.quad('solid', at(f0, side * w, 0), at(f1, side * w, 0), at(f1, side * w, h), at(f0, side * w, h), grey, n.clone().multiplyScalar(side));
      b.quad('glass', at(f0 + 0.02, side * (w + 0.02), h * 0.45), at(f1 - 0.02, side * (w + 0.02), h * 0.45), at(f1 - 0.02, side * (w + 0.02), h * 0.75), at(f0 + 0.02, side * (w + 0.02), h * 0.75), GLASS, n.clone().multiplyScalar(side));
    }
  }
  // Cab at the end, the drive column and its wheel bogie.
  const cab = new LocalFrame(b, B.x, B.y, B.z, Math.atan2(t.x, t.z));
  cab.box('solid', -2.1, 0, -1.2, 2.1, 3.0, 1.6, grey);
  cab.box('solid', -1.8, 2.9, 1.2, 1.8, 3.1, 2.4, dark); // canopy
  const wf = 0.78;
  const w0 = at(wf, 0, 0);
  const gY = F.p(0, 0, 0).y;
  const col2 = new LocalFrame(b, w0.x, gY, w0.z, Math.atan2(t.x, t.z));
  for (const o of [-1.1, 1.1]) col2.box('solid', o - 0.18, 0.5, -0.18, o + 0.18, w0.y - gY, 0.18, dark);
  col2.box('solid', -1.6, 0.4, -0.6, 1.6, 0.9, 0.6, dark);
  for (const o of [-1.4, 1.4]) col2.shape('solid', SHAPES.cylLow, o, 0.45, 0, 0.45, 0.4, 0.45, col('#232323'), new THREE.Vector3(1, 0, 0));
}

/** An airport crash tender (big 6-wheel fire truck with a roof monitor), front towards -q. */
function crashTender(b: MeshBuilder, F: LocalFrame, s: number, q: number): void {
  const at = F.p(s, 0, q);
  const base = F.dir(0, 0, 1);
  const L = new LocalFrame(b, at.x, at.y, at.z, Math.atan2(base.x, base.z) + Math.PI);
  const red = col('#c8281e');
  L.box('solid', -1.5, 0.7, -5.6, 1.5, 3.4, 5.4, red);
  L.box('glass', -1.4, 2.3, -5.65, 1.4, 3.2, -5.4, col('#1c2733'));
  L.box('solid', -1.52, 1.4, -5.6, 1.52, 1.7, 5.4, col('#f4f1ea'));
  L.beam('solid', [0, 3.5, -3.6], [0, 4.1, -5.2], 0.25, STEEL);
  L.box('lamp', -1.1, 3.4, -4.6, 1.1, 3.6, -4.2, col('#ff2a1a'));
  for (const z of [-3.6, 1.2, 3.8]) for (const x of [-1.25, 1.25]) L.shape('solid', SHAPES.cylLow, x, 0.62, z, 0.62, 0.45, 0.62, col('#232323'), new THREE.Vector3(1, 0, 0));
}
