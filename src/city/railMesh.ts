/**
 * Railway geometry: a single electrified track (ballast bed with sloped shoulders, sleepers, two rails,
 * catenary masts and the contact wire), flush through level crossings; town stations (platform,
 * station building with a canopy and a clock) and level-crossing gear (raised striped barrier arms,
 * twin red warning lamps).
 *
 * Track points are bed level (rails sit 0.5 m above). All flat quads, so a kilometre of track costs
 * about 3k triangles.
 */
import * as THREE from 'three';
import { LocalFrame, MeshBuilder, SHAPES, col } from '../buildings/mesher/MeshBuilder';
import { STYLE_ID } from '../render/windowMaterial';
import type { CityMaterials } from '../render/materials';
import type { P2 } from './graph';
import type { Railway, Station } from './railway';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const BALLAST = col('#8c8379');
const BALLAST_SIDE = col('#7a7268');
const SLEEPER = col('#5b4a3a');
const RAIL = col('#a4a8ad');
const MAST = col('#6f757b');
const WIRE = col('#2c2c2c');
const PANEL = col('#9d9a92');
const RED = col('#ff2a1f');
const STRIPE_R = col('#d23a2e');
const STRIPE_W = col('#f2f0ea');

export interface TrackPt {
  x: number;
  y: number;
  z: number;
  /** Through a level crossing: rails flush, no ballast or sleepers. */
  flush?: boolean;
}

/**
 * Track along pts (bed level). `mastPhase` offsets the catenary masts so consecutive pieces line up;
 * returns the distance run since the last mast.
 */
export function trackMesh(b: MeshBuilder, pts: TrackPt[], mastPhase = 0, masts = true): number {
  let run = mastPhase;
  let sleeperRun = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const A = pts[i];
    const B = pts[i + 1];
    const dx = B.x - A.x;
    const dz = B.z - A.z;
    const L = Math.hypot(dx, dz);
    if (L < 0.05) continue;
    const tx = dx / L;
    const tz = dz / L;
    const nx = -tz;
    const nz = tx;
    const P = (p: TrackPt, off: number, dy: number) => V(p.x + nx * off, p.y + dy, p.z + nz * off);
    const flush = A.flush && B.flush;
    if (!flush) {
      // Ballast: flat top, sloped shoulders, a skirt down into the ground.
      b.quad('solid', P(A, -1.8, 0.3), P(B, -1.8, 0.3), P(B, 1.8, 0.3), P(A, 1.8, 0.3), BALLAST, V(0, 1, 0));
      for (const s of [-1, 1]) {
        b.quad('solid', P(A, s * 1.8, 0.3), P(B, s * 1.8, 0.3), P(B, s * 2.9, -0.45), P(A, s * 2.9, -0.45), BALLAST_SIDE, V(nx * s, 1, nz * s));
        b.quad('solid', P(A, s * 2.9, -0.45), P(B, s * 2.9, -0.45), P(B, s * 2.9, -1.8), P(A, s * 2.9, -1.8), BALLAST_SIDE, V(nx * s, 0, nz * s));
      }
      // Sleepers.
      for (let s = (1.8 - sleeperRun) % 1.8; s < L; s += 1.8) {
        const f = s / L;
        const c = { x: A.x + dx * f, y: A.y + (B.y - A.y) * f, z: A.z + dz * f };
        const a0 = V(c.x - tx * 0.13 + nx * 1.25, c.y + 0.34, c.z - tz * 0.13 + nz * 1.25);
        const a1 = V(c.x + tx * 0.13 + nx * 1.25, c.y + 0.34, c.z + tz * 0.13 + nz * 1.25);
        const a2 = V(c.x + tx * 0.13 - nx * 1.25, c.y + 0.34, c.z + tz * 0.13 - nz * 1.25);
        const a3 = V(c.x - tx * 0.13 - nx * 1.25, c.y + 0.34, c.z - tz * 0.13 - nz * 1.25);
        b.quad('solid', a0, a1, a2, a3, SLEEPER, V(0, 1, 0));
      }
    } else {
      // Crossing panel between and beside the rails.
      b.quad('solid', P(A, -1.6, 0.08), P(B, -1.6, 0.08), P(B, 1.6, 0.08), P(A, 1.6, 0.08), PANEL, V(0, 1, 0));
    }
    sleeperRun = (sleeperRun + L) % 1.8;
    // Rails: top and both sides.
    const top = flush ? 0.12 : 0.5;
    const bot = flush ? 0.05 : 0.34;
    for (const g of [-0.72, 0.72]) {
      b.quad('solid', P(A, g - 0.04, top), P(B, g - 0.04, top), P(B, g + 0.04, top), P(A, g + 0.04, top), RAIL, V(0, 1, 0));
      for (const s of [-1, 1]) b.quad('solid', P(A, g + s * 0.04, bot), P(B, g + s * 0.04, bot), P(B, g + s * 0.04, top), P(A, g + s * 0.04, top), RAIL, V(nx * s, 0, nz * s));
    }
    // Catenary: contact wire over the track, masts every 60 m.
    if (masts) {
      b.quad('solid', P(A, -0.02, 6.0), P(B, -0.02, 6.0), P(B, 0.02, 6.06), P(A, 0.02, 6.06), WIRE, V(0, -1, 0));
      b.quad('solid', P(A, -0.02, 6.06), P(B, -0.02, 6.06), P(B, 0.02, 6.0), P(A, 0.02, 6.0), WIRE, V(0, 1, 0));
      for (let s = 60 - run; s < L; s += 60) {
        if (s < 0) continue;
        const f = s / L;
        const c = { x: A.x + dx * f, y: A.y + (B.y - A.y) * f, z: A.z + dz * f };
        const F = new LocalFrame(b, c.x + nx * 3.2, c.y - 0.4, c.z + nz * 3.2, Math.atan2(-tz, tx));
        F.box('solid', -0.13, 0, -0.13, 0.13, 7.6, 0.13, MAST);
        // Cantilever arm across to above the track (local -z points back over the track).
        const arm = new LocalFrame(b, c.x + nx * 3.2, c.y - 0.4, c.z + nz * 3.2, Math.atan2(nx, nz));
        arm.box('solid', -0.05, 6.9, -3.4, 0.05, 7.05, 0, MAST);
        arm.box('solid', -0.03, 6.4, -3.25, 0.03, 6.95, -3.15, MAST);
      }
      run = (run + L) % 60;
    }
  }
  return run;
}

/** Level-crossing gear: on each side of the track, a raised striped barrier arm and twin red lamps. */
export function crossingGear(b: MeshBuilder, x: number, y: number, z: number, track: P2, roadHw: number): void {
  // Road direction is across the track.
  const r: P2 = [-track[1], track[0]];
  for (const side of [-1, 1]) {
    for (const lane of [-1, 1]) {
      // Posts stand beside the road edge, ~3.5 m back from the rails, on each approach.
      const px = x + track[0] * lane * (roadHw + 1.2) + r[0] * side * 4;
      const pz = z + track[1] * lane * (roadHw + 1.2) + r[1] * side * 4;
      const F = new LocalFrame(b, px, y, pz, Math.atan2(-r[0] * side, -r[1] * side));
      F.box('solid', -0.12, 0, -0.12, 0.12, 1.3, 0.12, MAST);
      // Raised arm, red and white stripes.
      for (let k = 0; k < 6; k++) F.box('solid', -0.06, 1.3 + k * 0.9, -0.06, 0.06, 1.3 + (k + 1) * 0.9, 0.06, k % 2 ? STRIPE_W : STRIPE_R);
      // Warning lamp post.
      F.box('solid', 0.5, 0, -0.06, 0.62, 3.2, 0.06, MAST);
      F.box('solid', 0.05, 2.75, -0.08, 1.07, 2.95, 0.06, col('#1d1d1d'));
      F.shape('lamp', SHAPES.cylLow, 0.25, 2.85, -0.12, 0.13, 0.06, 0.13, RED, V(0, 0, 1));
      F.shape('lamp', SHAPES.cylLow, 0.87, 2.85, -0.12, 0.13, 0.06, 0.13, RED, V(0, 0, 1));
      // A white X sign.
      F.box('solid', 0.1, 3.3, -0.05, 1.02, 3.42, 0.0, STRIPE_W);
    }
  }
}

function stationMesh(b: MeshBuilder, s: Station, name: string): void {
  void name;
  const n = s.n;
  // Local +z points away from the track towards the town (local -z faces back over the rails).
  const F = new LocalFrame(b, s.x, s.y, s.z, Math.atan2(n[0], n[1]));
  const platformC = col('#c9c4b8');
  const edge = col('#e8d24a');
  F.box('solid', -60, -2.5, 2.3, 60, 0.95, 6.5, platformC);
  F.box('solid', -60, 0.95, 2.3, 60, 0.97, 2.7, edge);
  // Canopy on posts.
  for (let x = -36; x <= 36; x += 12) F.box('solid', x - 0.1, 0.95, 5.3, x + 0.1, 4.6, 5.5, MAST);
  F.box('solid', -40, 4.6, 3.2, 40, 4.85, 6.6, col('#7d8b96'));
  // Station building: plastered, with a hipped-ish roof and windows.
  const wall = col('#e3d7bf');
  F.box('solid', -16, -2.5, 6.5, 16, 5.5, 16, wall);
  F.box('solid', -17, 5.5, 5.8, 17, 6.2, 16.7, col('#9b5a3f'));
  F.box('solid', -15, 6.2, 7, 15, 7.4, 15.5, col('#9b5a3f'));
  for (const zf of [6.48, 16.02]) {
    const nz = zf < 10 ? -1 : 1;
    for (let x = -13; x <= 13; x += 4.3) {
      const q = (xx: number, yy: number) => F.p(xx, yy, zf);
      b.winQuad('window', q(x - 1, 1.6), q(x + 1, 1.6), q(x + 1, 3.9), q(x - 1, 3.9), wall, 2, 2.3, STYLE_ID.arch, 1.4, F.dir(0, 0, nz));
    }
  }
  // Clock on the gable.
  F.shape('solid', SHAPES.cylLow, 0, 6.6, 16.75, 0.6, 0.08, 0.6, col('#fbfbf4'), V(0, 0, 1));
}

export function buildRailway(rw: Railway, mats: CityMaterials): THREE.Group {
  const root = new THREE.Group();
  // Regional track in pieces (for culling), flush through the highway crossings.
  const pts: TrackPt[] = rw.regional.map((p) => ({ x: p.x, y: p.y - 0.5, z: p.z }));
  for (const c of rw.crossings) for (const p of pts) if (Math.hypot(p.x - c.x, p.z - c.z) < 9) p.flush = true;
  let phase = 0;
  for (let i = 0; i < pts.length - 1; i += 40) {
    const b = new MeshBuilder();
    phase = trackMesh(b, pts.slice(i, Math.min(pts.length, i + 41)), phase);
    root.add(b.build(mats.materials, mats.depthMaterials));
  }
  const b = new MeshBuilder();
  for (const s of rw.stations) stationMesh(b, s, s.name);
  for (const c of rw.crossings) crossingGear(b, c.x, c.y, c.z, c.t, 6);
  root.add(b.build(mats.materials, mats.depthMaterials));
  root.traverse((o) => {
    if (o instanceof THREE.Mesh) o.castShadow = false;
  });
  return root;
}
