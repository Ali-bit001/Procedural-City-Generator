/**
 * Blocky toy-style vehicles (and the pieces other vehicles share): chunky bodies in bright plastic
 * colours, round studs on the roofs, big black tyres with white hubs, bumpers, and lamps that glow at
 * night. Local frame like every prop: origin on the ground, nose towards -z.
 *
 * Car types: 0 sedan, 1 hatchback, 2 SUV, 3 van, 4 pickup, 5 taxi. Parked cars (props) and the cars that
 * drive round the city use exactly the same model, so a car looks the same parked and on the move.
 */
import * as THREE from 'three';
import { LocalFrame, SHAPES, col } from './MeshBuilder';

const X = new THREE.Vector3(1, 0, 0);
const TYRE = col('#1d1d1f');
const HUB = col('#f2f2f2');
const GLASS = col('#24313d');
const BUMPER = col('#3a3d42');
const HEAD = col('#fff6d6');
const TAIL = col('#ff2a1f');

/** Bright plastic colours for toy vehicles. */
export const TOY_COLORS = ['#e8352c', '#2f7de1', '#f5c21b', '#2fbf4f', '#ff8a1f', '#9b4dd6', '#f4f4f2', '#2a2b2e', '#1fc4c4', '#ff6fae', '#7a4a2a', '#9aa3ad'];
export const TAXI_COLOR = '#f2c94c';

export interface ToyCarDims {
  hw: number;
  zf: number;
  zr: number;
  /** Wheels: z of each axle, radius. */
  axles: number[];
  wr: number;
}

export const TOY_CARS: ToyCarDims[] = [
  { hw: 0.98, zf: -2.15, zr: 2.15, axles: [-1.35, 1.35], wr: 0.44 }, // sedan
  { hw: 0.95, zf: -1.85, zr: 1.85, axles: [-1.15, 1.15], wr: 0.44 }, // hatchback
  { hw: 1.02, zf: -2.25, zr: 2.25, axles: [-1.4, 1.4], wr: 0.5 }, // SUV
  { hw: 1.0, zf: -2.3, zr: 2.3, axles: [-1.45, 1.45], wr: 0.46 }, // van
  { hw: 1.02, zf: -2.35, zr: 2.35, axles: [-1.45, 1.5], wr: 0.5 }, // pickup
  { hw: 0.98, zf: -2.15, zr: 2.15, axles: [-1.35, 1.35], wr: 0.44 }, // taxi
];

/** Map the older ten car types (and the prop's colour) onto the toy types. */
export function toyTypeOf(oldType: number, color: string): number {
  if (color === TAXI_COLOR) return 5;
  return [0, 1, 2, 2, 4, 0, 1, 3, 1, 0][oldType] ?? 0;
}

/** A chunky tyre with a white hub, axle along x, centred at (x, y, z). */
export function toyWheel(L: LocalFrame, x: number, y: number, z: number, r: number, w = 0.34): void {
  L.shape('solid', SHAPES.cyl, x, y, z, r, w, r, TYRE, X);
  const s = Math.sign(x) || 1;
  L.shape('solid', SHAPES.cylLow, x + s * (w / 2 + 0.01), y, z, r * 0.45, 0.04, r * 0.45, HUB, X);
}

/** Round studs in a grid on a flat top (x0..x1, z0..z1 at height y). */
export function toyStuds(L: LocalFrame, x0: number, x1: number, z0: number, z1: number, y: number, c: THREE.Color, pitch = 0.5): void {
  const nx = Math.max(1, Math.floor((x1 - x0) / pitch));
  const nz = Math.max(1, Math.floor((z1 - z0) / pitch));
  const r = Math.min(pitch * 0.3, 0.16);
  for (let i = 0; i < nx; i++) {
    for (let k = 0; k < nz; k++) {
      const x = x0 + ((i + 0.5) * (x1 - x0)) / nx;
      const z = z0 + ((k + 0.5) * (z1 - z0)) / nz;
      L.shape('solid', SHAPES.cylLow, x, y + 0.06, z, r, 0.12, r, c);
    }
  }
}

/**
 * A toy car. `parts`: 'body' (everything in the body colour: shell, cabin roof, studs), 'trim' (glass,
 * bumpers, lamps, fixed colours), 'wheels'; omit for all of them.
 */
export function drawToyCar(L: LocalFrame, type: number, color: THREE.Color, parts: { body?: boolean; trim?: boolean; wheels?: boolean } = { body: true, trim: true, wheels: true }): void {
  const d = TOY_CARS[type] ?? TOY_CARS[0];
  const { hw, zf, zr } = d;
  const c = color;
  const body = parts.body;
  const trim = parts.trim;
  const cabin = (y0: number, y1: number, z0: number, z1: number, inset = 0.12) => {
    if (body) {
      // Pillars and roof in the body colour, studs on top.
      L.box('solid', -hw + inset, y1 - 0.12, z0, hw - inset, y1, z1, c);
      for (const x of [-hw + inset, hw - inset - 0.14]) for (const z of [z0, z1 - 0.14]) L.box('solid', x, y0, z, x + 0.14, y1, z + 0.14, c);
      toyStuds(L, -hw + inset + 0.1, hw - inset - 0.1, z0 + 0.1, z1 - 0.1, y1, c, 0.62);
    }
    if (trim) L.box('glass', -hw + inset + 0.04, y0, z0 + 0.04, hw - inset - 0.04, y1 - 0.12, z1 - 0.04, GLASS);
  };
  switch (type) {
    case 1: // hatchback: short, tall cabin to the tail
      if (body) L.box('solid', -hw, 0.38, zf, hw, 1.05, zr, c);
      cabin(1.05, 1.75, -0.55, zr - 0.15);
      break;
    case 2: // SUV: tall body and cabin
      if (body) L.box('solid', -hw, 0.45, zf, hw, 1.2, zr, c);
      cabin(1.2, 1.98, -0.85, zr - 0.2);
      if (trim) for (const x of [-0.75, 0.75]) L.box('solid', x - 0.05, 1.98, -0.6, x + 0.05, 2.06, zr - 0.4, BUMPER); // roof rails
      break;
    case 3: // van: one tall box
      if (body) L.box('solid', -hw, 0.4, zf + 0.5, hw, 1.15, zr, c);
      if (body) L.box('solid', -hw, 0.4, zf, hw, 0.95, zf + 0.5, c);
      cabin(1.15, 2.15, zf + 0.6, zr - 0.05, 0.04);
      break;
    case 4: // pickup: cab in front, open bed behind
      if (body) {
        L.box('solid', -hw, 0.45, zf, hw, 1.12, 0.3, c);
        L.box('solid', -hw, 0.45, 0.3, hw, 0.62, zr, c);
        for (const x of [-hw, hw - 0.14]) L.box('solid', x, 0.62, 0.3, x + 0.14, 1.15, zr, c);
        L.box('solid', -hw, 0.62, zr - 0.14, hw, 1.15, zr, c);
      }
      cabin(1.12, 1.92, -1.1, 0.3);
      break;
    default: // sedan / taxi
      if (body) L.box('solid', -hw, 0.38, zf, hw, 1.0, zr, c);
      cabin(1.0, 1.68, -0.75, 1.25);
      if (type === 5 && trim) {
        L.box('solid', -0.45, 1.68, 0.05, 0.45, 1.95, 0.45, col('#2a2b2e'));
        L.box('lamp', -0.4, 1.7, 0.04, 0.4, 1.9, 0.46, col('#fff3a0'));
      }
  }
  if (trim) {
    // Bumpers, headlights, tail lights.
    L.box('solid', -hw - 0.04, 0.32, zf - 0.08, hw + 0.04, 0.58, zf + 0.25, BUMPER);
    L.box('solid', -hw - 0.04, 0.32, zr - 0.25, hw + 0.04, 0.58, zr + 0.08, BUMPER);
    for (const s of [-1, 1]) {
      L.box('lamp', s * (hw - 0.3) - 0.2, 0.68, zf - 0.03, s * (hw - 0.3) + 0.2, 0.86, zf + 0.02, HEAD);
      L.box('lamp', s * (hw - 0.3) - 0.2, 0.68, zr - 0.02, s * (hw - 0.3) + 0.2, 0.86, zr + 0.03, TAIL);
    }
  }
  if (parts.wheels) for (const z of d.axles) for (const s of [-1, 1]) toyWheel(L, s * (hw - 0.05), d.wr, z, d.wr);
}
