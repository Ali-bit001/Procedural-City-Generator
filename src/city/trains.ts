/**
 * Trains running the railway: push-pull sets of four carriages shuttling end to end along the whole
 * line (island -> bridge -> city -> towns -> beyond the horizon), braking into each station, dwelling,
 * and pulling away. Each carriage is placed on the track by arc length, so the set bends round curves.
 * CPU-updated: a few dozen meshes in total.
 */
import * as THREE from 'three';
import { MeshBuilder } from '../buildings/mesher/MeshBuilder';
import { drawProp } from '../buildings/mesher/propMesher';
import type { CityMaterials } from '../render/materials';
import type { RailPt } from './railway';

const CAR = 20;
const GAP = 0.7;
const CARS = 4;
const VMAX = 24;
const ACCEL = 0.7;
const DWELL = 14;

interface Train {
  cars: THREE.Group[];
  s: number;
  v: number;
  dir: 1 | -1;
  wait: number;
}

export class TrainFleet {
  readonly root = new THREE.Group();
  private trains: Train[] = [];
  private line: RailPt[] = [];
  private cum: number[] = [];
  private stops: number[] = [];
  private len = 0;

  get count(): number {
    return this.trains.length;
  }

  dispose(): void {
    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    this.root.clear();
    this.trains = [];
  }

  /** Build the fleet on `line` with station stops at the given points (snapped to the line). */
  build(line: RailPt[], stopPts: { x: number; z: number }[], mats: CityMaterials, seed: number): void {
    this.dispose();
    if (line.length < 2) return;
    this.line = line;
    this.cum = [0];
    for (let i = 1; i < line.length; i++) this.cum.push(this.cum[i - 1] + Math.hypot(line[i].x - line[i - 1].x, line[i].z - line[i - 1].z));
    this.len = this.cum[this.cum.length - 1];
    const span = CARS * (CAR + GAP);
    this.stops = stopPts
      .map((p) => {
        let bi = 0;
        let bd = Infinity;
        line.forEach((q, i) => {
          const d = Math.hypot(q.x - p.x, q.z - p.z);
          if (d < bd) {
            bd = d;
            bi = i;
          }
        });
        return bd < 120 ? this.cum[bi] : -1;
      })
      .filter((s) => s > span && s < this.len - span)
      .sort((a, b) => a - b);
    const liveries: [string, string][] = [['#2f6b3a', '#e9e2c8'], ['#1f4f8a', '#e8ecef'], ['#9b2a25', '#efe7d6'], ['#3d3f45', '#e0b23a']];
    const n = Math.max(1, Math.min(4, Math.floor(this.len / 3000)));
    for (let k = 0; k < n; k++) {
      const [c1, c2] = liveries[(seed + k) % liveries.length];
      const cars: THREE.Group[] = [];
      for (let c = 0; c < CARS; c++) {
        const b = new MeshBuilder();
        // The carriage prop has its nose at local -z; the leading and trailing cars keep their lamps.
        drawProp(b, { kind: 'train', x: 0, y: 0, z: 0, rot: 0, color: c === 0 || c === CARS - 1 ? c1 : c2, color2: c1, d: CAR });
        const g = b.build(mats.materials, mats.depthMaterials);
        if (c !== 0 && c !== CARS - 1) for (const m of [...g.children]) if (m.name === 'lamp') g.remove(m);
        g.traverse((o) => {
          if (o instanceof THREE.Mesh) {
            o.matrixAutoUpdate = true;
            o.castShadow = false;
          }
        });
        this.root.add(g);
        cars.push(g);
      }
      const s = span + ((this.len - 2 * span) * (k + 0.5)) / n;
      this.trains.push({ cars, s, v: VMAX * 0.6, dir: k % 2 ? -1 : 1, wait: 0 });
    }
    this.update(0);
  }

  private at(s: number): { x: number; y: number; z: number; tx: number; tz: number } {
    const c = this.cum;
    let lo = 0;
    let hi = c.length - 1;
    s = Math.max(0, Math.min(this.len, s));
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (c[m] <= s) lo = m;
      else hi = m;
    }
    const a = this.line[lo];
    const b = this.line[hi];
    const f = (s - c[lo]) / Math.max(1e-6, c[hi] - c[lo]);
    const L = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f, tx: (b.x - a.x) / L, tz: (b.z - a.z) / L };
  }

  update(dt: number): void {
    if (!this.trains.length) return;
    const span = CARS * (CAR + GAP);
    for (const t of this.trains) {
      if (t.wait > 0) {
        t.wait -= dt;
      } else {
        // Next stop ahead (a station, or the end of the line).
        const ahead = t.dir > 0 ? [...this.stops.filter((s) => s > t.s + 0.5), this.len - 2] : [...this.stops.filter((s) => s < t.s - span - 0.5).map((s) => s + span), span + 2].sort((a, b) => b - a);
        const target = t.dir > 0 ? Math.min(...ahead) : Math.max(...ahead);
        const d = Math.abs(target - t.s);
        const vBrake = Math.sqrt(2 * ACCEL * Math.max(0, d - 1));
        t.v = Math.min(VMAX, t.v + ACCEL * dt, vBrake + 0.5);
        t.s += t.dir * t.v * dt;
        if (d < 1.2) {
          t.v = 0;
          t.wait = DWELL;
          t.s = target + t.dir * 1.3;
          if (target >= this.len - 3 || target <= span + 3) t.dir = t.dir > 0 ? -1 : 1;
        }
      }
      // Place the carriages: the head at s, the rest trailing behind along the track.
      t.cars.forEach((g, k) => {
        const sc = t.s - t.dir * (CAR / 2 + k * (CAR + GAP));
        const p = this.at(sc);
        g.position.set(p.x, p.y, p.z);
        // Nose (local -z) towards the direction of travel.
        g.rotation.y = Math.atan2(-p.tx * t.dir, -p.tz * t.dir);
      });
    }
  }
}
