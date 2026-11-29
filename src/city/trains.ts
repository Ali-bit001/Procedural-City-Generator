/**
 * Trains on the double-track line: push-pull sets of four carriages running end to end along the
 * whole line (island -> bridge -> city viaduct -> towns -> beyond the horizon).
 *
 *   - each direction keeps to its own track (right-hand running), so trains pass each other safely
 *   - they brake into every station and stop centred on the island platform, dwell, and pull away
 *   - at the ends of the line the tracks merge: a train may only enter the last stretch when no other
 *     train is in it (it waits at the signal otherwise), and it reverses there
 *   - a train keeps a safe distance behind the one ahead on the same track
 *
 * Each carriage is placed on its track by arc length, so the set bends round curves. CPU-updated: a
 * few dozen meshes in total.
 */
import * as THREE from 'three';
import { LocalFrame, MeshBuilder, SHAPES, col } from '../buildings/mesher/MeshBuilder';
import { toyStuds } from '../buildings/mesher/toyMesher';
import type { CityMaterials } from '../render/materials';
import type { Railway } from './railway';

const CAR = 20;
const GAP = 0.7;
const CARS = 4;
const SPAN = CARS * (CAR + GAP);
const VMAX = 26;
const ACCEL = 0.75;
const DWELL = 16;
/** Length of the merged stretch at each end of the line that only one train may use at a time. */
const END_ZONE = 150;
const HEADWAY = 140;

interface Train {
  cars: THREE.Group[];
  /** Arc length of the leading end (in the direction of travel). */
  s: number;
  v: number;
  dir: 1 | -1;
  wait: number;
  /** Which end zone this train holds (-1 start, 1 end, 0 none). */
  lock: -1 | 0 | 1;
  /** Station index it last stopped at (so it doesn't stop twice). */
  lastStop: number;
}

/** One carriage, nose (cab end) at local -z when `cab` is 'front', at +z when 'back'. Rail top at y = 0. */
function carriage(c1: string, c2: string, cab: 'front' | 'back' | 'none', pantograph: boolean): MeshBuilder {
  const b = new MeshBuilder();
  const L = new LocalFrame(b, 0, 0, 0, 0);
  const body = col(c2);
  const band = col(c1);
  const dark = col('#2a2c30');
  const glass = col('#1c2733');
  const roof = col('#9aa0a6');
  const z0 = -CAR / 2;
  const z1 = CAR / 2;
  // Underframe, bogies with wheels.
  L.box('solid', -1.3, 0.75, z0 + 0.4, 1.3, 1.1, z1 - 0.4, dark);
  for (const zb of [z0 + 3, z1 - 3]) {
    L.box('solid', -1.05, 0.25, zb - 1.4, 1.05, 0.8, zb + 1.4, dark);
    for (const zw of [zb - 0.9, zb + 0.9]) for (const x of [-0.78, 0.78]) L.shape('solid', SHAPES.cylLow, x, 0.45, zw, 0.45, 0.14, 0.45, col('#3a3a3a'), new THREE.Vector3(1, 0, 0));
  }
  // Body, window band, livery stripe, doors.
  L.box('solid', -1.5, 1.1, z0 + 0.15, 1.5, 4.0, z1 - 0.15, body);
  L.box('glass', -1.52, 2.35, z0 + 1.2, 1.52, 3.35, z1 - 1.2, glass);
  L.box('solid', -1.53, 1.45, z0 + 0.2, 1.53, 1.85, z1 - 0.2, band);
  for (const zd of [z0 + 4.2, z1 - 4.2]) for (const x of [-1.54, 1.54]) L.box('solid', x - 0.01, 1.2, zd - 0.7, x + 0.01, 3.7, zd + 0.7, col('#c9ccd0'));
  // Rounded roof: a low box and a crown.
  L.box('solid', -1.35, 4.0, z0 + 0.3, 1.35, 4.25, z1 - 0.3, roof);
  L.box('solid', -0.9, 4.25, z0 + 0.6, 0.9, 4.4, z1 - 0.6, roof);
  toyStuds(L, -0.8, 0.8, z0 + 0.8, z1 - 0.8, 4.4, band, 0.9);
  if (pantograph) {
    L.box('solid', -0.5, 4.4, -2.2, 0.5, 4.6, -1.0, dark);
    L.beam('solid', [0, 4.6, -1.6], [0, 5.5, -2.6], 0.08, dark);
    L.beam('solid', [0, 5.5, -2.6], [0, 6.0, -1.6], 0.08, dark);
    L.box('solid', -0.8, 5.96, -1.7, 0.8, 6.04, -1.5, dark);
  }
  // Gangway bellows between cars.
  for (const z of [z0, z1]) if (!(cab === 'front' && z === z0) && !(cab === 'back' && z === z1)) L.box('solid', -1.0, 1.3, z - 0.2, 1.0, 3.8, z + 0.2, dark);
  if (cab !== 'none') {
    const e = cab === 'front' ? z0 : z1;
    const s = cab === 'front' ? -1 : 1;
    // A raked nose with a wrap-round windscreen, headlights and tail lights.
    L.box('solid', -1.45, 1.1, Math.min(e, e + s * 1.6), 1.45, 2.4, Math.max(e, e + s * 1.6), band);
    L.box('glass', -1.3, 2.4, Math.min(e + s * 0.1, e + s * 0.9), 1.3, 3.5, Math.max(e + s * 0.1, e + s * 0.9), glass);
    L.box('solid', -1.35, 3.5, Math.min(e, e + s * 0.6), 1.35, 4.0, Math.max(e, e + s * 0.6), body);
    for (const x of [-1.0, 1.0]) {
      L.box('lamp', x - 0.2, 1.7, e + s * 1.62 - 0.03, x + 0.2, 1.9, e + s * 1.62 + 0.03, col('#fff6e6'));
      L.box('lamp', x * 0.6 - 0.12, 1.4, e + s * 1.62 - 0.03, x * 0.6 + 0.12, 1.55, e + s * 1.62 + 0.03, col('#ff3a2a'));
    }
  }
  return b;
}

export class TrainFleet {
  readonly root = new THREE.Group();
  private trains: Train[] = [];
  private rw: Railway | null = null;
  private len = 0;
  /** Stop positions: station centres along the line. */
  private stops: number[] = [];

  get count(): number {
    return this.trains.length;
  }

  dispose(): void {
    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    this.root.clear();
    this.trains = [];
    this.rw = null;
  }

  build(rw: Railway, mats: CityMaterials, seed: number): void {
    this.dispose();
    if (rw.line.length < 2) return;
    this.rw = rw;
    this.len = rw.cum[rw.cum.length - 1];
    if (this.len < 2 * END_ZONE + 2 * SPAN) return;
    this.stops = rw.stations.map((st) => st.s).filter((s) => s > END_ZONE + SPAN && s < this.len - END_ZONE - SPAN);
    const liveries: [string, string][] = [['#2fbf4f', '#f4f4f2'], ['#2f7de1', '#f4f4f2'], ['#e8352c', '#f5c21b'], ['#9b4dd6', '#f4f4f2']];
    const n = Math.max(2, Math.min(6, Math.floor(this.len / 2600)));
    for (let k = 0; k < n; k++) {
      const [c1, c2] = liveries[(seed + k) % liveries.length];
      const cars: THREE.Group[] = [];
      for (let c = 0; c < CARS; c++) {
        const b = carriage(c1, c2, c === 0 ? 'front' : c === CARS - 1 ? 'back' : 'none', c === 1 || c === CARS - 2);
        const g = b.build(mats.materials, mats.depthMaterials);
        g.traverse((o) => {
          if (o instanceof THREE.Mesh) {
            o.matrixAutoUpdate = true;
            o.castShadow = false;
          }
        });
        this.root.add(g);
        cars.push(g);
      }
      // Spread out along the line, alternating directions, clear of the end zones.
      const dir: 1 | -1 = k % 2 ? -1 : 1;
      const usable = this.len - 2 * (END_ZONE + SPAN + 40);
      const s = END_ZONE + SPAN + 40 + (usable * (k + 0.5)) / n;
      this.trains.push({ cars, s, v: VMAX * 0.5, dir, wait: 0, lock: 0, lastStop: -1 });
    }
    this.update(0);
  }

  /** Position on a track: arc length s, lateral offset `side` * gap (right-hand running for each direction). */
  private at(s: number, side: number): { x: number; y: number; z: number; tx: number; tz: number } {
    const rw = this.rw!;
    const c = rw.cum;
    let lo = 0;
    let hi = c.length - 1;
    s = Math.max(0, Math.min(this.len, s));
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (c[m] <= s) lo = m;
      else hi = m;
    }
    const a = rw.line[lo];
    const b = rw.line[hi];
    const f = (s - c[lo]) / Math.max(1e-6, c[hi] - c[lo]);
    const L = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const tx = (b.x - a.x) / L;
    const tz = (b.z - a.z) / L;
    const g = (rw.gap[lo] + (rw.gap[hi] - rw.gap[lo]) * f) * side;
    return { x: a.x + (b.x - a.x) * f - tz * g, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f + tx * g, tx, tz };
  }

  update(dt: number): void {
    if (!this.trains.length || !this.rw) return;
    const len = this.len;
    for (const t of this.trains) {
      if (t.wait > 0) {
        t.wait -= dt;
      } else {
        const ahead = (x: number) => (x - t.s) * t.dir;
        // Candidate stopping points (head positions), nearest first.
        const targets: { s: number; kind: 'station' | 'end' | 'signal' | 'follow'; idx?: number }[] = [];
        this.stops.forEach((st, idx) => {
          if (idx === t.lastStop) return;
          const head = st + (t.dir * SPAN) / 2;
          if (ahead(head) > 0.5) targets.push({ s: head, kind: 'station', idx });
        });
        const endZone = t.dir > 0 ? len - END_ZONE : END_ZONE;
        const endHead = t.dir > 0 ? len - 6 : 6;
        const lockSide: -1 | 1 = t.dir > 0 ? 1 : -1;
        if (t.lock !== lockSide) {
          const held = this.trains.some((o) => o !== t && o.lock === lockSide);
          if (held && ahead(endZone) > -1) targets.push({ s: endZone - t.dir * 10, kind: 'signal' });
          else if (!held && ahead(endZone) < 30) t.lock = lockSide; // claim the end zone on the way in
        }
        targets.push({ s: endHead, kind: 'end' });
        // Keep a safe distance behind the train ahead on the same track.
        for (const o of this.trains) {
          if (o === t || o.dir !== t.dir) continue;
          const tail = o.s - o.dir * SPAN;
          if (ahead(tail) > 0) targets.push({ s: tail - t.dir * HEADWAY, kind: 'follow' });
        }
        let tg = targets[0];
        for (const c of targets) if (ahead(c.s) < ahead(tg.s)) tg = c;
        const d = ahead(tg.s);
        const vBrake = Math.sqrt(2 * ACCEL * Math.max(0, d - 0.8));
        t.v = Math.max(0, Math.min(VMAX, t.v + ACCEL * dt, vBrake + 0.3));
        if (tg.kind === 'follow' || tg.kind === 'signal') t.v = Math.min(t.v, vBrake);
        t.s += t.dir * Math.min(t.v * dt, Math.max(0, d));
        if (d < 1.0 && (tg.kind === 'station' || tg.kind === 'end')) {
          t.v = 0;
          t.wait = DWELL;
          if (tg.kind === 'station') t.lastStop = tg.idx!;
          else {
            // Reverse: the far end of the set becomes the head.
            t.s -= t.dir * SPAN;
            t.dir = t.dir > 0 ? -1 : 1;
            t.lastStop = -1;
          }
        }
        // Release the end zone once the whole set has left it after reversing.
        if (t.lock !== 0 && t.lock !== (t.dir > 0 ? 1 : -1)) {
          const tail = t.s - t.dir * SPAN;
          if (t.lock < 0 ? tail > END_ZONE + 5 : tail < len - END_ZONE - 5) t.lock = 0;
        }
      }
      // Place the carriages: the head at s, the rest trailing behind along the track.
      t.cars.forEach((g, k) => {
        const sc = t.s - t.dir * (CAR / 2 + k * (CAR + GAP));
        const p = this.at(sc, t.dir);
        g.position.set(p.x, p.y, p.z);
        // Car 0's nose (local -z) towards the direction of travel.
        g.rotation.y = Math.atan2(-p.tx * t.dir, -p.tz * t.dir);
      });
    }
  }
}
