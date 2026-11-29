/**
 * Airport life: aircraft that land, taxi to a free stand, park, push back, taxi out and take off, plus
 * baggage trains and an apron bus driving round the apron, and the radar antenna turning.
 *
 * Each aircraft runs a small state machine (CPU-updated; only a handful exist):
 *   away -> approach (3 degree glide slope, flare) -> rollout (braking) -> taxiIn (runway exit, taxiway,
 *   into the stand) -> parked -> pushback (tail first onto the taxiway) -> start (engines) -> taxiOut (to
 *   the holding point at the runway's start) -> hold -> lineup -> takeoff (roll, rotate, climb out, gear
 *   up) -> away
 * The runway is a single token (an aircraft on approach or rollout, or lining up and taking off, holds
 * it). Aircraft on the ground keep their distance from whatever is ahead of them; a push-back waits until
 * nothing else is moving on the ground.
 */
import * as THREE from 'three';
import { LocalFrame, MeshBuilder, col } from '../buildings/mesher/MeshBuilder';
import type { CityMaterials } from '../render/materials';
import { drawGse, drawPlane, planeDims, type PlaneDims, type PlaneSpec } from './aircraft';
import { AIRPORT, LIVE_STANDS, NOSE_Q, STAND_S, linkS, pickPlaneSpec, type Airport } from './airportMesh';

type P2 = [number, number];
type Phase = 'away' | 'approach' | 'rollout' | 'taxiIn' | 'parked' | 'pushback' | 'start' | 'taxiOut' | 'hold' | 'lineup' | 'takeoff';

interface Path {
  pts: P2[];
  cum: number[];
  len: number;
}

interface Plane {
  spec: PlaneSpec;
  d: PlaneDims;
  group: THREE.Group;
  gear: THREE.Group;
  beacon: THREE.Mesh;
  strobes: THREE.Mesh[];
  phase: Phase;
  timer: number;
  stand: number;
  path: Path | null;
  u: number;
  v: number;
  /** Pushback: the aircraft faces away from the way it moves. */
  reverse: boolean;
  /** Runway position while on it or in the air (s along, h above the field). */
  s: number;
  h: number;
  pitch: number;
  /** Current local position and heading (for separation). */
  pos: P2;
  dir: P2;
  token: boolean;
}

interface Vehicle {
  parts: THREE.Group[];
  spacing: number;
  u: number;
  v: number;
}

const GLIDE = Math.tan((3 * Math.PI) / 180);
const TAXI_V = 9;

export class AirTraffic {
  readonly root = new THREE.Group();
  private planes: Plane[] = [];
  private vehicles: Vehicle[] = [];
  private loop: Path | null = null;
  private radar: THREE.Object3D | null = null;
  private ap: Airport | null = null;
  private M = new THREE.Matrix4();
  private Q = new THREE.Quaternion();
  private time = 0;
  private rand: () => number = Math.random;
  private runwayBusy: Plane | null = null;

  get count(): number {
    return this.planes.length + this.vehicles.length;
  }

  dispose(): void {
    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        if (o.material instanceof THREE.MeshBasicMaterial) o.material.dispose();
      }
    });
    this.root.clear();
    this.planes = [];
    this.vehicles = [];
    this.radar = null;
    this.ap = null;
    this.runwayBusy = null;
  }

  build(ap: Airport, mats: CityMaterials): void {
    this.dispose();
    this.ap = ap;
    let sd = (ap.seed % 2147483646) + 7;
    this.rand = () => {
      sd = (sd * 16807) % 2147483647;
      return sd / 2147483647;
    };
    const rot = Math.atan2(-ap.a[1], ap.a[0]);
    this.Q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rot);
    this.M.compose(new THREE.Vector3(ap.c[0], ap.y, ap.c[1]), this.Q, new THREE.Vector3(1, 1, 1));
    const flash = new THREE.MeshBasicMaterial({ color: '#ff2a1a' });
    const strobe = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    const dot = new THREE.SphereGeometry(0.28, 6, 4);
    for (let k = 0; k < 3; k++) {
      const spec = pickPlaneSpec(this.rand, ['narrow', 'narrow', 'wide', 'wide', 'jumbo', 'regional']);
      const d = planeDims(spec.type);
      const group = new THREE.Group();
      const body = new MeshBuilder();
      drawPlane(body, new LocalFrame(body, 0, 0, 0, 0), spec, 'body');
      group.add(body.build(mats.materials, mats.depthMaterials));
      const gb = new MeshBuilder();
      drawPlane(gb, new LocalFrame(gb, 0, 0, 0, 0), spec, 'gear');
      const gear = gb.build(mats.materials, mats.depthMaterials);
      group.add(gear);
      const beacon = new THREE.Mesh(dot, flash);
      beacon.position.set(0, d.yc + d.r + 0.3, d.wingLE - d.rootChord * 0.4);
      const strobes = [-1, 1].map((s) => {
        const m = new THREE.Mesh(dot, strobe);
        m.position.set(s * d.span / 2, d.wingY + d.dihedral * (d.span / 2 - d.r * 0.7), d.wingLE - d.sweep * (d.span / 2 - d.r * 0.7) - 0.5);
        return m;
      });
      group.add(beacon, ...strobes);
      group.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.castShadow = false;
          o.matrixAutoUpdate = true;
        }
      });
      group.rotation.order = 'YXZ';
      this.root.add(group);
      const p: Plane = { spec, d, group, gear, beacon, strobes, phase: 'away', timer: 0, stand: -1, path: null, u: 0, v: 0, reverse: false, s: 0, h: 0, pitch: 0, pos: [0, 0], dir: [1, 0], token: false };
      this.planes.push(p);
      // Start: two parked (leaving soon and later), one arriving.
      if (k < 2) {
        p.stand = LIVE_STANDS[k];
        p.phase = 'parked';
        p.timer = k === 0 ? 20 : 95;
        this.place(p, STAND_S[p.stand], NOSE_Q - d.len / 2, 0, 1, 0);
      } else {
        p.phase = 'away';
        p.timer = 6;
        group.visible = false;
      }
    }

    // Apron vehicles: three baggage trains and a bus, on a loop round the stands.
    const { taxiQ, taxiW, apronQ1, apronS } = AIRPORT;
    const qIn = apronQ1 - 4.6;
    const qOut = taxiQ + taxiW / 2 + 6;
    this.loop = makePath([[-apronS + 6, qIn], [apronS - 6, qIn], [apronS - 6, qOut], [-apronS + 6, qOut], [-apronS + 6, qIn]], 14);
    const kinds: ('train' | 'bus')[] = ['train', 'train', 'bus', 'train'];
    kinds.forEach((kind, i) => {
      const parts: THREE.Group[] = [];
      const make = (draw: (b: MeshBuilder, F: LocalFrame) => void) => {
        const b = new MeshBuilder();
        draw(b, new LocalFrame(b, 0, 0, 0, 0));
        const g = b.build(mats.materials, mats.depthMaterials);
        g.traverse((o) => {
          if (o instanceof THREE.Mesh) {
            o.castShadow = false;
            o.matrixAutoUpdate = true;
          }
        });
        this.root.add(g);
        parts.push(g);
      };
      if (kind === 'bus') {
        make((b, F) => {
          // Apron bus, front at local +z (the vehicles face their direction of travel along +z).
          const white = col('#e9e6df');
          F.box('solid', -1.4, 0.35, -6.5, 1.4, 3.0, 6.5, white);
          F.box('glass', -1.42, 1.2, -6.2, 1.42, 2.6, 6.2, col('#1c2733'));
          F.box('solid', -1.43, 0.5, -6.4, 1.43, 0.9, 6.4, col('#1f6fb5'));
          F.box('lamp', -1.0, 1.0, 6.5, 1.0, 1.2, 6.55, col('#fff6e6'));
        });
      } else {
        make((b, F) => drawGse(b, F, 'tug', 0, 0, 0, Math.PI));
        for (let c = 0; c < 3; c++) make((b, F) => drawGse(b, F, 'cart', 0, 0, 0, Math.PI, 0, i * 3 + c));
      }
      this.vehicles.push({ parts, spacing: kind === 'bus' ? 0 : 3.6, u: (this.loop!.len * i) / kinds.length, v: kind === 'bus' ? 7 : 5.5 });
    });

    // Radar antenna (on the lattice tower drawn by airportMesh).
    const rb = new MeshBuilder();
    const R = new LocalFrame(rb, 0, 0, 0, 0);
    R.box('solid', -4.5, 1.2, -0.5, 4.5, 3.2, 0.1, col('#e9e6df'));
    R.box('solid', -0.3, 0, -0.3, 0.3, 1.4, 0.3, col('#8f959b'));
    const radar = rb.build(mats.materials, mats.depthMaterials);
    radar.traverse((o) => {
      if (o instanceof THREE.Mesh) o.matrixAutoUpdate = true;
    });
    radar.position.copy(this.world(-420, 24, AIRPORT.roadQ0 + 50));
    radar.quaternion.copy(this.Q);
    const pivot = new THREE.Group();
    pivot.position.copy(radar.position);
    radar.position.set(0, 0, 0);
    pivot.add(radar);
    this.root.add(pivot);
    this.radar = radar;
    this.update(0);
  }

  private world(s: number, y: number, q: number): THREE.Vector3 {
    return new THREE.Vector3(s, y, q).applyMatrix4(this.M);
  }

  /** Put an aircraft at local (s, q) at height h, facing local direction (ds, dq), pitched / banked. */
  private place(p: Plane, s: number, q: number, h: number, ds: number, dq: number, bank = 0): void {
    p.pos = [s, q];
    const w = this.world(s, h, q);
    p.group.position.copy(w);
    const dirW = new THREE.Vector3(ds, 0, dq).applyQuaternion(this.Q);
    p.group.rotation.set(-p.pitch, Math.atan2(dirW.x, dirW.z), bank, 'YXZ');
  }

  update(dt: number): void {
    const ap = this.ap;
    if (!ap) return;
    this.time += dt;
    for (const p of this.planes) this.step(p, Math.min(dt, 0.1));
    // Apron vehicles: stop for any aircraft just ahead.
    const loop = this.loop!;
    for (const v of this.vehicles) {
      const head = pathAt(loop, v.u);
      let blocked = false;
      for (const p of this.planes) {
        if (!p.group.visible || p.phase === 'approach' || p.phase === 'takeoff') continue;
        const rx = p.pos[0] - head.s;
        const rq = p.pos[1] - head.q;
        const ahead = rx * head.ts + rq * head.tq;
        if (ahead > 0 && ahead < p.d.len * 0.6 + 12 && Math.abs(rx * head.tq - rq * head.ts) < p.d.span / 2 + 4) blocked = true;
      }
      if (!blocked) v.u = (v.u + v.v * dt) % loop.len;
      v.parts.forEach((g, k) => {
        const at = pathAt(loop, (v.u - k * v.spacing - (k ? 1.2 : 0) + loop.len * 4) % loop.len);
        g.position.copy(this.world(at.s, 0.02, at.q));
        const dirW = new THREE.Vector3(at.ts, 0, at.tq).applyQuaternion(this.Q);
        g.rotation.set(0, Math.atan2(dirW.x, dirW.z), 0);
      });
    }
    if (this.radar) this.radar.rotation.y += dt * 1.6;
  }

  /** Something on the ground within `reach` metres ahead of p (along its way of moving)? */
  private blocked(p: Plane, mdir: P2, reach: number): boolean {
    for (const o of this.planes) {
      if (o === p || !o.group.visible || o.phase === 'approach' || o.phase === 'takeoff' || o.phase === 'away') continue;
      const rx = o.pos[0] - p.pos[0];
      const rq = o.pos[1] - p.pos[1];
      const ahead = rx * mdir[0] + rq * mdir[1];
      const lat = Math.abs(rx * mdir[1] - rq * mdir[0]);
      if (ahead > 0 && ahead < reach + (o.d.len + p.d.len) / 2 && lat < (o.d.span + p.d.span) / 4 + 6) return true;
    }
    return false;
  }

  private groundBusy(p: Plane): boolean {
    return this.planes.some((o) => o !== p && ['approach', 'rollout', 'taxiIn', 'pushback', 'start', 'taxiOut', 'lineup'].includes(o.phase));
  }

  private takeRunway(p: Plane): boolean {
    if (this.runwayBusy && this.runwayBusy !== p) return false;
    this.runwayBusy = p;
    p.token = true;
    return true;
  }

  private freeRunway(p: Plane): void {
    if (this.runwayBusy === p) this.runwayBusy = null;
    p.token = false;
  }

  /** Follow p.path at speed toward `vmax`, braking to stop at its end; returns true at the end. */
  private follow(p: Plane, dt: number, vmax: number, accel = 1.2): boolean {
    const path = p.path!;
    const left = path.len - p.u;
    const here = pathAt(path, p.u);
    const mdir: P2 = [here.ts, here.tq];
    const stopFor = this.blocked(p, mdir, 45);
    const want = stopFor ? 0 : Math.min(vmax, Math.sqrt(2 * 0.9 * Math.max(0, left - 0.5)) + 0.4);
    p.v = want < p.v ? Math.max(want, p.v - 2.5 * dt) : Math.min(want, p.v + accel * dt);
    p.u = Math.min(path.len, p.u + p.v * dt);
    const at = pathAt(path, p.u);
    const face: P2 = p.reverse ? [-at.ts, -at.tq] : [at.ts, at.tq];
    p.dir = [at.ts, at.tq];
    p.pitch += (0 - p.pitch) * Math.min(1, dt * 1.5);
    this.place(p, at.s, at.q, 0, face[0], face[1]);
    return path.len - p.u < 0.3;
  }

  private step(p: Plane, dt: number): void {
    const ap = this.ap!;
    const L = ap.len / 2;
    const links = linkS(L);
    const sTD = -L + 280;
    const { taxiQ, width } = AIRPORT;
    const hw = width / 2;
    const holdQ = hw + 40;
    // Lights: the red beacon flashes whenever engines run; strobes flash on the runway and in the air.
    const running = p.phase !== 'parked' && p.phase !== 'away';
    p.beacon.visible = running && Math.sin(this.time * 7 + p.d.len) > 0.55;
    const strobing = p.phase === 'approach' || p.phase === 'rollout' || p.phase === 'lineup' || p.phase === 'takeoff';
    for (const m of p.strobes) m.visible = strobing && (this.time * 1.1 + p.d.span) % 1 < 0.08;
    switch (p.phase) {
      case 'away': {
        p.group.visible = false;
        p.timer -= dt;
        if (p.timer > 0) break;
        const used = new Set(this.planes.filter((o) => o !== p && o.stand >= 0).map((o) => o.stand));
        const free = LIVE_STANDS.filter((i) => !used.has(i));
        if (!free.length || !this.takeRunway(p)) break;
        p.stand = free[Math.floor(this.rand() * free.length)];
        p.phase = 'approach';
        p.s = -L - 5200;
        p.v = 74;
        p.pitch = 0.05;
        p.gear.visible = true;
        p.group.visible = true;
        break;
      }
      case 'approach': {
        p.v += (66 - p.v) * Math.min(1, dt * 0.08);
        p.s += p.v * dt;
        const dist = sTD - p.s;
        p.h = dist > 260 ? dist * GLIDE : 13.6 * Math.pow(Math.max(0, dist) / 260, 1.5);
        p.pitch = dist > 260 ? 0.05 : 0.05 + 0.05 * (1 - dist / 260);
        this.place(p, p.s, 0, p.h, 1, 0);
        p.dir = [1, 0];
        if (dist <= 0) {
          p.phase = 'rollout';
          p.h = 0;
        }
        break;
      }
      case 'rollout': {
        const exit = links[links.length - 1];
        const stopAt = exit - 40;
        const a = (66 * 66 - 12 * 12) / (2 * Math.max(200, stopAt - sTD));
        p.v = Math.max(12, p.v - a * dt);
        p.s += p.v * dt;
        p.pitch += (0 - p.pitch) * Math.min(1, dt * 0.8);
        this.place(p, p.s, 0, 0, 1, 0);
        if (p.s >= stopAt) {
          const sx = STAND_S[p.stand];
          p.path = makePath([[p.s, 0], [exit, 0], [exit, taxiQ], [sx, taxiQ], [sx, NOSE_Q - p.d.len / 2]], 32);
          p.u = 0;
          p.reverse = false;
          p.phase = 'taxiIn';
        }
        break;
      }
      case 'taxiIn': {
        if (p.token && p.pos[1] > holdQ) this.freeRunway(p);
        if (this.follow(p, dt, p.u < 60 ? 13 : TAXI_V)) {
          p.phase = 'parked';
          p.timer = 70 + this.rand() * 90;
          p.v = 0;
        }
        break;
      }
      case 'parked': {
        p.timer -= dt;
        if (p.timer > 0 || this.groundBusy(p)) break;
        const sx = STAND_S[p.stand];
        p.path = makePath([[sx, NOSE_Q - p.d.len / 2], [sx, taxiQ], [sx + 55, taxiQ]], 26);
        p.u = 0;
        p.reverse = true;
        p.phase = 'pushback';
        break;
      }
      case 'pushback': {
        if (this.follow(p, dt, 3.4, 0.5)) {
          p.phase = 'start';
          p.timer = 9;
          p.stand = -1;
        }
        break;
      }
      case 'start': {
        p.timer -= dt;
        if (p.timer > 0) break;
        p.path = makePath([[p.pos[0], taxiQ], [links[0], taxiQ], [links[0], holdQ]], 30);
        p.u = 0;
        p.reverse = false;
        p.phase = 'taxiOut';
        break;
      }
      case 'taxiOut': {
        if (this.follow(p, dt, TAXI_V)) p.phase = 'hold';
        break;
      }
      case 'hold': {
        if (!this.takeRunway(p)) break;
        p.path = makePath([[links[0], holdQ], [links[0], 0], [links[0] + 70, 0]], 22);
        p.u = 0;
        p.phase = 'lineup';
        break;
      }
      case 'lineup': {
        if (this.follow(p, dt, 6)) {
          p.phase = 'takeoff';
          p.s = links[0] + 70;
          p.h = 0;
          p.v = 0;
          p.timer = 0;
        }
        break;
      }
      case 'takeoff': {
        const vRot = p.spec.type === 'regional' ? 55 : 74;
        const avail = (L - 120) - (links[0] + 70);
        const a = (vRot * vRot) / (2 * avail * 0.85);
        p.v = p.h > 0 ? Math.min(95, p.v + 1.6 * dt) : p.v + a * dt;
        p.s += p.v * dt;
        if (p.v >= vRot || p.h > 0) {
          p.timer += dt;
          p.pitch = Math.min(0.16, p.pitch + dt * 0.06);
          const climb = Math.min(0.13, p.timer * 0.04);
          p.h += p.v * climb * dt;
          if (p.h > 25) p.gear.visible = false;
        }
        this.place(p, p.s, 0, p.h, 1, 0);
        p.dir = [1, 0];
        if (p.token && p.s > L + 200) this.freeRunway(p);
        if (p.s > L + 6500) {
          p.phase = 'away';
          p.timer = 25 + this.rand() * 50;
          p.group.visible = false;
          p.pitch = 0;
          p.h = 0;
        }
        break;
      }
    }
  }
}

/** A polyline with its corners rounded (quadratic curves of up to `radius` metres each side). */
function makePath(raw: P2[], radius: number): Path {
  const pts: P2[] = [raw[0]];
  for (let i = 1; i + 1 < raw.length; i++) {
    const a = raw[i - 1];
    const c = raw[i];
    const n = raw[i + 1];
    const l0 = Math.hypot(c[0] - a[0], c[1] - a[1]);
    const l1 = Math.hypot(n[0] - c[0], n[1] - c[1]);
    const r = Math.min(radius, l0 * 0.45, l1 * 0.45);
    if (r < 0.5) {
      pts.push(c);
      continue;
    }
    const p0: P2 = [c[0] + ((a[0] - c[0]) * r) / l0, c[1] + ((a[1] - c[1]) * r) / l0];
    const p1: P2 = [c[0] + ((n[0] - c[0]) * r) / l1, c[1] + ((n[1] - c[1]) * r) / l1];
    for (let k = 0; k <= 8; k++) {
      const t = k / 8;
      const u = 1 - t;
      pts.push([u * u * p0[0] + 2 * u * t * c[0] + t * t * p1[0], u * u * p0[1] + 2 * u * t * c[1] + t * t * p1[1]]);
    }
  }
  pts.push(raw[raw.length - 1]);
  const clean: P2[] = [pts[0]];
  for (const q of pts.slice(1)) if (Math.hypot(q[0] - clean[clean.length - 1][0], q[1] - clean[clean.length - 1][1]) > 0.05) clean.push(q);
  const cum = [0];
  for (let i = 1; i < clean.length; i++) cum.push(cum[i - 1] + Math.hypot(clean[i][0] - clean[i - 1][0], clean[i][1] - clean[i - 1][1]));
  return { pts: clean, cum, len: cum[cum.length - 1] };
}

function pathAt(p: Path, u: number): { s: number; q: number; ts: number; tq: number } {
  const c = p.cum;
  u = Math.max(0, Math.min(p.len, u));
  let lo = 0;
  let hi = c.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (c[m] <= u) lo = m;
    else hi = m;
  }
  const a = p.pts[lo];
  const b = p.pts[hi];
  const seg = Math.max(1e-6, c[hi] - c[lo]);
  const f = (u - c[lo]) / seg;
  return { s: a[0] + (b[0] - a[0]) * f, q: a[1] + (b[1] - a[1]) * f, ts: (b[0] - a[0]) / seg, tq: (b[1] - a[1]) / seg };
}
