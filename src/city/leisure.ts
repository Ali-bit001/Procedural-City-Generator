/**
 * Leisure: the beaches, the pleasure pier, the lighthouses and the theme parks, furnished and alive.
 *
 *   - Beaches (planned by `beach.ts`): a boardwalk with lamps and benches along the back of the sand,
 *     walkways and showers down to the water, lifeguard towers and a line of buoys, and stretches in
 *     different moods: resort rows of umbrellas and loungers in front of a beach bar, busy public sand
 *     (umbrellas, towels, windbreaks, sandcastles, beach huts), sports (volleyball, beach football,
 *     frisbee) and quiet stretches with kite flyers and a surf shack. People sunbathe, sit, stroll along
 *     the water, swim and tread water; offshore there are rafts, an inflatable water park, sailing
 *     boats, jet skis, a speedboat towing a banana boat, pedalos and kayaks.
 *   - The pleasure pier: a deck on piles out to a wide head with a big wheel, a carousel, a drop tower, a
 *     helter-skelter and an arcade; anglers at the rails.
 *   - Lighthouses with a sweeping beam at night.
 *   - Theme parks (lots from `themePark.ts`): their rides (`rides.ts`), queues, strollers on the walks
 *     and customers at the stalls.
 *
 * People are the toy figures, instanced and posed only near the camera; rides and boats animate within
 * a couple of kilometres.
 */
import * as THREE from 'three';
import { LocalFrame, MeshBuilder } from '../buildings/mesher/MeshBuilder';
import { themeParkPlan } from '../buildings/types/civic/themePark';
import type { DetailOptions } from '../buildings/spec';
import type { CityMaterials } from '../render/materials';
import { paint } from '../render/visualStyle';
import { heightAt, type TerrainMap } from '../terrain/generate';
import type { Beach } from './beach';
import {
  BEACH_COLORS, aquaPark, beachBar, beachHut, bench, buoy, footballPitch, helterSkelter, iceCreamCart, lifeguardTower,
  lighthouse, lounger, pierLamp, pierPavilion, raft, sandcastle, shower, surfShack, towel, umbrella, volleyCourt, windbreak,
} from './beachProps';
import type { CityLayout, CityLot } from './layout';
import { generateCityLot } from './lots';
import { Parts, bigWheel, bumperCars, carousel, coaster, dropTower, pirateShip, swingRide, teacups, type Ride, type RideFrame } from './rides';
import { HAIR, PANTS, SHIRT, SKIN, personGeometries, toyPlastic, type PersonPart } from './toyPeople';

export interface LeisureOptions {
  layout: CityLayout;
  map: TerrainMap;
  mats: CityMaterials;
  seed: number;
  /** The chunks' detail options (so a lot's model comes out the same here). */
  details: DetailOptions;
}

const enum Pose {
  Stand, Walk, LieBack, LieFront, Sit, Swim, Tread, Volley, Run, Throw, Kite, Guard, Fish, Queue, Cheer, Dig, Vendor, Lounge,
}

interface Path {
  pts: THREE.Vector3[];
  cum: number[];
  speed: number;
  /** Follow the terrain (the beach) rather than the points' y. */
  ground: boolean;
  u: number;
  dir: number;
}

interface Person {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pose: Pose;
  ph: number;
  g: number;
  /** Out by day only (sunbathers, swimmers, players). */
  day: boolean;
  path?: Path;
  /** Set by a game each frame: hop height, arm action. */
  hop: number;
  act: number;
  moving: boolean;
  shirt?: string;
  /** Head, hair, torso, arms, legs. */
  cols?: THREE.Color[];
}

interface Group {
  c: THREE.Vector3;
  shown: boolean;
  games: Game[];
}

interface Game {
  update(t: number, dt: number): void;
}

interface Boat {
  kind: string;
  i: number;
  c: THREE.Vector3;
  /** Loop: centre + a * cos + b * sin. */
  a: THREE.Vector3;
  b: THREE.Vector3;
  w: number;
  ph: number;
  heel: number;
  /** Towed behind another boat (its index in `boats`), at this phase lag. */
  tow?: { lead: number; lag: number };
}

const _m = new THREE.Matrix4();
const _n = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();

function mulberry(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makePath(pts: THREE.Vector3[], speed: number, ground: boolean, u0: number): Path {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + pts[i].distanceTo(pts[i - 1]));
  return { pts, cum, speed, ground, u: u0 * cum[cum.length - 1], dir: 1 };
}

export class Leisure {
  readonly root = new THREE.Group();
  /** Camera targets: [look-at, unit direction the camera stands off in]. */
  focus: Record<string, [THREE.Vector3, THREE.Vector3]> = {};
  count = 0;
  private parts = new Parts();
  private rides: Ride[] = [];
  private people: Person[] = [];
  private groups: Group[] = [];
  private groupIndex = new Map<string, number>();
  private figure: Partial<Record<PersonPart, THREE.InstancedMesh>> = {};
  /** The people drawn now (indices), packed into the first instance slots. */
  private shownList: number[] = [];
  private boats: Boat[] = [];
  private beams: THREE.Object3D[] = [];
  private beamGroup = new THREE.Group();
  private materials: THREE.Material[] = [];
  private map: TerrainMap | null = null;
  private time = 0;
  private night = false;
  private nightChanged = false;
  private rand: () => number = Math.random;

  build(o: LeisureOptions): void {
    this.dispose();
    this.map = o.map;
    this.rand = mulberry(o.seed ^ 0x1e15);
    const S = new MeshBuilder();
    this.defineBoats();
    for (const lot of o.layout.lots) if (lot.plan.civic === 'themePark') this.themePark(lot, S, o);
    const cityIdx = o.map.sites.findIndex((s) => s.kind === 'city');
    const mains = o.layout.beaches.filter((b) => b.site === cityIdx).sort((a, b) => b.stations.length - a.stations.length);
    for (const b of o.layout.beaches) {
      const B = new MeshBuilder();
      this.beach(b, B, o, b === mains[0]);
      this.addStatic(B, o.mats);
    }
    for (const l of o.layout.lighthouses) this.lighthouse(l, S, o);
    this.addStatic(S, o.mats);
    this.parts.build(this.root, o.mats);
    this.figures();
    this.beamGroup.visible = false;
    this.root.add(this.beamGroup);
    this.count = this.rides.length + this.boats.length + this.people.length;
  }

  /** The boardwalks, the pier and everything else that stands still (for driving on and into). */
  readonly statics: THREE.Group[] = [];

  private addStatic(B: MeshBuilder, mats: CityMaterials): void {
    const g = B.build(mats.materials, mats.depthMaterials);
    g.traverse((m) => {
      if (m instanceof THREE.Mesh) m.updateMatrix();
    });
    this.root.add(g);
    this.statics.push(g);
  }

  // ---------------------------------------------------------------- people

  private group(x: number, y: number, z: number): number {
    const i = Math.floor(x / 140);
    const j = Math.floor(z / 140);
    const key = `${i},${j}`;
    let g = this.groupIndex.get(key);
    if (g === undefined) {
      g = this.groups.length;
      this.groups.push({ c: new THREE.Vector3((i + 0.5) * 140, y, (j + 0.5) * 140), shown: false, games: [] });
      this.groupIndex.set(key, g);
    }
    return g;
  }

  private person(x: number, y: number, z: number, yaw: number, pose: Pose, day = true, path?: Path): Person {
    const p: Person = { x, y, z, yaw, pose, ph: this.rand() * 100, g: this.group(x, y, z), day, path, hop: 0, act: 0, moving: false };
    this.people.push(p);
    return p;
  }

  private figures(): void {
    const n = this.people.length;
    if (!n) return;
    const geo = personGeometries();
    const plastic = toyPlastic();
    this.materials.push(plastic);
    const make = (part: PersonPart, k: number) => {
      const im = new THREE.InstancedMesh(geo[part], plastic, n * k);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * k * 3).fill(1), 3);
      im.frustumCulled = false;
      im.count = 0;
      this.root.add(im);
      this.figure[part] = im;
      return im;
    };
    make('head', 1);
    make('hair', 1);
    make('torso', 1);
    make('arm', 2);
    make('leg', 2);
    const r = this.rand;
    const pick = (a: string[]) => new THREE.Color(a[Math.floor(r() * a.length)]);
    for (const p of this.people) {
      const swim = p.pose === Pose.Swim || p.pose === Pose.Tread || p.pose === Pose.LieBack || p.pose === Pose.LieFront || p.pose === Pose.Lounge;
      const skin = pick(SKIN);
      const suit = p.shirt ? new THREE.Color(p.shirt) : pick(SHIRT);
      // Swimwear: bare arms and legs, the costume on the torso.
      const torso = swim && r() < 0.4 ? skin : suit;
      const legs = swim || p.day ? skin : pick(PANTS);
      p.cols = [skin, pick(HAIR), torso, p.day || swim ? skin : r() < 0.5 ? suit : skin, legs];
    }
  }

  /** Pose everyone in the shown groups (and hide the rest). */
  private pose(force: boolean): void {
    const P = this.figure;
    if (!P.head) return;
    const t = this.time;
    const base = new THREE.Matrix4();
    const part = new THREE.Matrix4();
    const rot = new THREE.Matrix4();
    const e = new THREE.Euler();
    if (force) {
      // Who's drawn changed: pack them into the first slots (colours too).
      this.shownList = [];
      this.people.forEach((p, i) => {
        if (this.groups[p.g].shown && (!p.day || !this.night)) this.shownList.push(i);
      });
      const K = this.shownList.length;
      this.shownList.forEach((pi, k) => {
        const c = this.people[pi].cols!;
        P.head!.setColorAt(k, c[0]);
        P.hair!.setColorAt(k, c[1]);
        P.torso!.setColorAt(k, c[2]);
        for (const s of [0, 1]) {
          P.arm!.setColorAt(k * 2 + s, c[3]);
          P.leg!.setColorAt(k * 2 + s, c[4]);
        }
      });
      for (const part of ['head', 'hair', 'torso', 'arm', 'leg'] as PersonPart[]) {
        const im = P[part]!;
        im.count = part === 'arm' || part === 'leg' ? K * 2 : K;
        if (im.instanceColor) im.instanceColor.needsUpdate = true;
      }
    }
    const touched = this.shownList.length > 0 || force;
    this.shownList.forEach((pi, i) => {
      const p = this.people[pi];
      const ph = p.ph;
      let bob = p.hop;
      let headYaw = Math.sin(t * 0.3 + ph) * 0.3;
      let headPitch = 0;
      let armX = [0.06 * Math.sin(t * 1.2 + ph), 0.06 * Math.sin(t * 1.2 + ph + 1)];
      let armZ = [0.06, 0.06];
      const legX = [0, 0];
      let lie = 0; // 1 on the back, -1 on the front, 2 swimming
      let yaw = p.yaw;
      const walk = (k: number) => {
        const s = Math.sin(t * k + ph);
        legX[0] = s * 0.5;
        legX[1] = -s * 0.5;
        armX = [-s * 0.4, s * 0.4];
      };
      switch (p.pose) {
        case Pose.Walk:
        case Pose.Run:
          if (p.moving) walk(p.pose === Pose.Run ? 11 : 6);
          if (p.pose === Pose.Run && p.moving) {
            legX[0] *= 1.6;
            legX[1] *= 1.6;
            armX = [armX[0] * 2, armX[1] * 2];
          }
          break;
        case Pose.LieBack:
          lie = 1;
          armZ = [0.25, 0.25];
          if (Math.sin(t * 0.07 + ph) > 0.6) armX = [-2.8, 0.1];
          headPitch = 0;
          headYaw = Math.sin(t * 0.05 + ph) * 0.4;
          break;
        case Pose.LieFront:
          lie = -1;
          armX = [-2.6, -2.6];
          armZ = [0.3, 0.3];
          headYaw = 0.6;
          break;
        case Pose.Sit:
        case Pose.Guard:
        case Pose.Dig:
          bob += p.pose === Pose.Guard ? 0 : -0.57;
          legX[0] = legX[1] = -Math.PI / 2;
          if (p.pose === Pose.Sit) {
            armX = [0.5, 0.5];
            armZ = [0.25, 0.25];
            headPitch = Math.sin(t * 0.2 + ph) * 0.1;
          } else if (p.pose === Pose.Guard) {
            headYaw = Math.sin(t * 0.25 + ph) * 0.9;
            armX = [-0.6, -0.6];
          } else {
            const d = Math.sin(t * 3 + ph);
            armX = [-1.0 + d * 0.5, -1.0 - d * 0.5];
            headPitch = 0.5;
          }
          break;
        case Pose.Lounge:
          lie = 3;
          armZ = [0.2, 0.2];
          break;
        case Pose.Swim: {
          lie = 2;
          const s = t * 2.2 + ph;
          armX = [-((s % 6.283) + 0), -(((s + 3.14) % 6.283) + 0)];
          armZ = [0.15, 0.15];
          legX[0] = Math.sin(s * 3) * 0.25;
          legX[1] = -legX[0];
          break;
        }
        case Pose.Tread:
          bob = Math.sin(t * 1.3 + ph) * 0.08;
          armZ = [0.9 + Math.sin(t * 2 + ph) * 0.4, 0.9 + Math.sin(t * 2 + ph) * 0.4];
          legX[0] = Math.sin(t * 2.5 + ph) * 0.4;
          legX[1] = -legX[0];
          break;
        case Pose.Volley:
          armX = [-0.7, -0.7];
          armZ = [-0.25, -0.25];
          if (p.act > 0) {
            armX = [-2.9, -2.9];
            armZ = [-0.1, -0.1];
          }
          headPitch = -0.3;
          break;
        case Pose.Throw: {
          const k = p.act;
          armX = [-0.4 - 1.2 * k, 0.1];
          armZ = [0.2 + 1.2 * k, 0.06];
          break;
        }
        case Pose.Kite:
          armX = [-2.2 + Math.sin(t * 0.8 + ph) * 0.15, -0.3];
          headPitch = -0.55;
          headYaw = 0;
          break;
        case Pose.Fish:
          armX = [-0.9, -0.9];
          armZ = [-0.2, -0.2];
          headPitch = 0.2;
          if (Math.sin(t * 0.15 + ph) > 0.9) armX = [-1.8, -1.8];
          break;
        case Pose.Queue:
          if (Math.sin(t * 0.3 + ph) > 0.4) {
            armX = [-1.2, 0.05];
            headPitch = 0.35;
          }
          yaw += Math.sin(t * 0.2 + ph) * 0.15;
          break;
        case Pose.Cheer: {
          const hop = Math.max(0, Math.sin(t * 5 + ph));
          if (Math.sin(t * 0.5 + ph) > 0.2) {
            bob = hop * 0.15;
            armZ = [2.7, 2.7];
          }
          headPitch = -0.3;
          break;
        }
        case Pose.Vendor:
          armX = [-0.9 + Math.sin(t * 3 + ph) * 0.3, -0.9 + Math.sin(t * 3 + ph + 2) * 0.3];
          headYaw = Math.sin(t * 0.6 + ph) * 0.5;
          break;
      }
      base.makeRotationY(yaw).setPosition(p.x, p.y + bob, p.z);
      if (lie === 1 || lie === 3) {
        // On the back, feet at the origin, head inland (-z); on a lounger the back is raised a little.
        base.multiply(part.makeTranslation(0, 0.17, 0)).multiply(rot.makeRotationX(lie === 3 ? -1.25 : -Math.PI / 2));
        if (lie === 3) {
          legX[0] = legX[1] = 0.3;
        }
      } else if (lie === -1) base.multiply(part.makeTranslation(0, 0.17, 0)).multiply(rot.makeRotationX(Math.PI / 2));
      else if (lie === 2) base.multiply(part.makeTranslation(0, -0.15, 0)).multiply(rot.makeRotationX(Math.PI / 2));
      P.torso!.setMatrixAt(i, part.makeTranslation(0, 0.72, 0).premultiply(base));
      rot.makeRotationFromEuler(e.set(headPitch, headYaw, 0, 'YXZ'));
      part.makeTranslation(0, 1.44, 0).multiply(rot).premultiply(base);
      P.head!.setMatrixAt(i, part);
      P.hair!.setMatrixAt(i, part);
      for (const s of [0, 1]) {
        const sign = s ? -1 : 1;
        P.leg!.setMatrixAt(i * 2 + s, part.makeTranslation(sign * 0.155, 0.72, 0).multiply(rot.makeRotationX(legX[s])).premultiply(base));
        rot.makeRotationFromEuler(e.set(armX[s], 0, armZ[s] * sign, 'ZXY'));
        P.arm!.setMatrixAt(i * 2 + s, part.makeTranslation(sign * 0.45, 1.4, 0).multiply(rot).premultiply(base));
      }
    });
    if (touched) for (const k of ['head', 'hair', 'torso', 'arm', 'leg'] as PersonPart[]) P[k]!.instanceMatrix.needsUpdate = true;
  }

  /** Move the people on paths (walkers, swimmers) in the shown groups. */
  private movePeople(dt: number): void {
    const map = this.map!;
    for (const p of this.people) {
      const path = p.path;
      if (!path || !this.groups[p.g].shown) continue;
      const L = path.cum[path.cum.length - 1];
      path.u += path.dir * path.speed * dt;
      if (path.u > L) {
        path.u = L;
        path.dir = -1;
      } else if (path.u < 0) {
        path.u = 0;
        path.dir = 1;
      }
      let k = 0;
      while (k + 2 < path.cum.length && path.cum[k + 1] < path.u) k++;
      const a = path.pts[k];
      const b = path.pts[k + 1];
      const f = Math.max(0, Math.min(1, (path.u - path.cum[k]) / Math.max(1e-6, path.cum[k + 1] - path.cum[k])));
      p.x = a.x + (b.x - a.x) * f;
      p.z = a.z + (b.z - a.z) * f;
      p.y = path.ground ? Math.max(0.02, heightAt(map, p.x, p.z)) : a.y + (b.y - a.y) * f;
      p.yaw = Math.atan2((b.x - a.x) * path.dir, (b.z - a.z) * path.dir);
      p.moving = true;
    }
  }

  // ---------------------------------------------------------------- theme parks

  private themePark(lot: CityLot, S: MeshBuilder, o: LeisureOptions): void {
    const plan = themeParkPlan(lot.plan.w, lot.plan.d, lot.seed);
    const e = lot.matrix.elements;
    const yaw = Math.atan2(e[8], e[0]);
    const top = e[13];
    const W = (x: number, z: number) => new THREE.Vector3(x, 0, z).applyMatrix4(lot.matrix);
    const r = this.rand;
    for (const ride of plan.rides) {
      const c = W(ride.x, ride.z);
      const f: RideFrame = { x: c.x, y: top + 0.05, z: c.z, yaw: yaw + ride.rot };
      const ph = r();
      let R: Ride;
      switch (ride.kind) {
        case 'wheel':
          R = bigWheel(S, this.parts, f, (ride.w - 8) / 2, ride.color, ph * 6);
          break;
        case 'coaster':
          R = coaster(S, this.parts, f, ride.w, ride.d, ride.color, ph, r);
          break;
        case 'carousel':
          R = carousel(S, this.parts, f, ride.color, ph);
          break;
        case 'swing':
          R = swingRide(S, this.parts, f, ride.color, ph);
          break;
        case 'drop':
          R = dropTower(S, this.parts, f, ride.color, ph, 50 + r() * 14);
          break;
        case 'pirate':
          R = pirateShip(S, this.parts, f, ride.color, ph);
          break;
        case 'teacups':
          R = teacups(S, this.parts, f, ride.color, ph);
          break;
        default:
          R = bumperCars(S, this.parts, f, ride.color, ph, r);
      }
      this.rides.push(R);
      // A queue from the walk's end towards the ride.
      const ent = W(ride.ent[0], ride.ent[1]);
      const dir = _v.set(c.x - ent.x, 0, c.z - ent.z).normalize().clone();
      const n = 3 + Math.floor(r() * 7);
      for (let k = 0; k < n; k++) {
        const x = ent.x - dir.x * k * 0.85 + dir.z * (r() - 0.5) * 0.3;
        const z = ent.z - dir.z * k * 0.85 - dir.x * (r() - 0.5) * 0.3;
        this.person(x, top + 0.05, z, Math.atan2(dir.x, dir.z), Pose.Queue, false);
      }
      if (ride.kind === 'coaster' || ride.kind === 'drop') {
        for (let k = 0; k < 4; k++) this.person(ent.x + (r() - 0.5) * 8, top + 0.05, ent.z + (r() - 0.5) * 8, Math.atan2(dir.x, dir.z), Pose.Cheer, false);
      }
    }
    // Strollers on the walks, customers at the stalls (from the lot's own model).
    const model = generateCityLot(lot, o.details);
    for (const w of model.walks ?? []) {
      if (w.pts.length < 2) continue;
      const pts = w.pts.map(([x, z]) => W(x, z).setY(top + 0.05));
      const len = pts.reduce((s, p, i) => (i ? s + p.distanceTo(pts[i - 1]) : 0), 0);
      for (let k = 0; k < Math.min(8, Math.ceil(len / 12)); k++) {
        const side = (r() - 0.5) * (w.width - 1);
        const off = pts.map((p, i) => {
          const a = pts[Math.max(0, i - 1)];
          const b = pts[Math.min(pts.length - 1, i + 1)];
          const d = _w.set(b.x - a.x, 0, b.z - a.z).normalize();
          return new THREE.Vector3(p.x - d.z * side, p.y, p.z + d.x * side);
        });
        this.person(off[0].x, top + 0.05, off[0].z, 0, Pose.Walk, false, makePath(off, 0.9 + r() * 0.6, false, r()));
      }
    }
    for (const p of model.props) {
      if (p.kind !== 'stall') continue;
      const front = W(p.x - Math.sin(p.rot) * 1.6, p.z - Math.cos(p.rot) * 1.6);
      const face = Math.atan2(Math.sin(p.rot), Math.cos(p.rot)) + yaw;
      for (let k = 0; k < 1 + Math.floor(r() * 3); k++) this.person(front.x + (r() - 0.5) * 2, top + 0.05, front.z + (r() - 0.5) * 2, face, Pose.Queue, false);
      const back = W(p.x + Math.sin(p.rot) * 0.4, p.z + Math.cos(p.rot) * 0.4);
      this.person(back.x, top + 0.05, back.z, face + Math.PI, Pose.Vendor, false);
    }
    const ctr = W(lot.plan.w / 2, lot.plan.d * 0.6);
    ctr.y = top + 20;
    if (!this.focus.themepark) this.focus.themepark = [ctr, new THREE.Vector3(-e[8], 0.7, -e[10]).normalize()];
    const co = this.rides.find((x) => x.kind === 'coaster');
    if (co && !this.focus.coaster) this.focus.coaster = [co.at.clone(), new THREE.Vector3(-e[8], 0.45, -e[10]).normalize()];
  }

  // ---------------------------------------------------------------- beaches

  private beach(b: Beach, S: MeshBuilder, o: LeisureOptions, main: boolean): void {
    const map = o.map;
    const r = this.rand;
    const st = b.stations;
    const n = st.length;
    const step = b.step;
    const ground = (x: number, z: number) => Math.max(0.02, heightAt(map, x, z));
    const sea = (x: number, z: number) => heightAt(map, x, z) < -0.4;
    const tangent = (i: number) => {
      const a = st[Math.max(0, i - 1)];
      const c = st[Math.min(n - 1, i + 1)];
      const l = Math.hypot(c.x - a.x, c.z - a.z) || 1;
      return [(c.x - a.x) / l, (c.z - a.z) / l];
    };
    /** Point at arc length s along the beach, d metres inland of the waterline (negative: out to sea). */
    const at = (s: number, d: number) => {
      const f = Math.max(0, Math.min(n - 1.001, s / step));
      const i = Math.floor(f);
      const k = f - i;
      const A = st[i];
      const B = st[i + 1];
      const nx = A.nx + (B.nx - A.nx) * k;
      const nz = A.nz + (B.nz - A.nz) * k;
      const l = Math.hypot(nx, nz) || 1;
      const x = A.x + (B.x - A.x) * k - (nx / l) * d;
      const z = A.z + (B.z - A.z) * k - (nz / l) * d;
      return { x, z, y: d >= 0 ? ground(x, z) : 0, yaw: Math.atan2(nx / l, nz / l), depth: Math.min(A.depth, B.depth) };
    };
    const usable = (s: number) => Math.min(95, at(s, 0).depth);
    const L = (n - 1) * step;
    // What's taken (and the terrain's trees: palms on the sand).
    const occ = new Map<string, [number, number, number][]>();
    const key = (x: number, z: number) => `${Math.floor(x / 6)},${Math.floor(z / 6)}`;
    const free = (x: number, z: number, rad: number) => {
      for (let i = -1; i <= 1; i++) {
        for (let j = -1; j <= 1; j++) {
          const l = occ.get(`${Math.floor(x / 6) + i},${Math.floor(z / 6) + j}`);
          if (l && l.some(([a, c, q]) => Math.hypot(a - x, c - z) < q + rad)) return false;
        }
      }
      return true;
    };
    const take = (x: number, z: number, rad: number) => {
      const k = key(x, z);
      const l = occ.get(k);
      if (l) l.push([x, z, rad]);
      else occ.set(k, [[x, z, rad]]);
    };
    {
      const xs = st.map((s) => s.x);
      const zs = st.map((s) => s.z);
      const x0 = Math.min(...xs) - 120;
      const x1 = Math.max(...xs) + 120;
      const z0 = Math.min(...zs) - 120;
      const z1 = Math.max(...zs) + 120;
      const T = map.trees;
      for (let i = 0; i + 4 < T.length; i += 5) if (T[i] > x0 && T[i] < x1 && T[i + 2] > z0 && T[i + 2] < z1) take(T[i], T[i + 2], 1.4);
    }
    const frameAt = (p: { x: number; y: number; z: number; yaw: number }, yaw = p.yaw) => new LocalFrame(S, p.x, p.y, p.z, yaw);

    // ---- The pier (claims its strip first).
    let pierS = -1;
    if (main && b.pier >= 0) {
      pierS = b.pier * step;
      this.pier(b, S, o, pierS, at, take);
    }
    const nearPier = (s: number) => pierS >= 0 && Math.abs(s - pierS) < 34;

    // ---- Boardwalk along the back of the sand, walkways down to the water, lamps, benches, showers.
    const bwOff = (s: number) => usable(s) - 5;
    for (let s = 0; s + step <= L; s += step) {
      if (usable(s) < 40 || usable(s + step) < 40) continue;
      const a0 = at(s, bwOff(s) - 1.8);
      const a1 = at(s, bwOff(s) + 1.8);
      const b0 = at(s + step, bwOff(s + step) - 1.8);
      const b1 = at(s + step, bwOff(s + step) + 1.8);
      const lift = 0.35;
      const P3 = (p: { x: number; y: number; z: number }): [number, number, number] => [p.x, p.y + lift, p.z];
      const W0 = new LocalFrame(S, 0, 0, 0, 0);
      W0.poly('solid', [P3(a0), P3(b0), P3(b1), P3(a1)], col3('#b8875a'), [0, 1, 0]);
      W0.poly('solid', [P3(a0), P3(b0), [b0.x, b0.y - 0.2, b0.z], [a0.x, a0.y - 0.2, a0.z]], col3('#7a5536'));
      for (const q of [a0, a1]) W0.beam('solid', [q.x, q.y - 0.3, q.z], [q.x, q.y + lift, q.z], 0.14, col3('#7a5536'));
      for (let k = 0; k < 3; k++) take(at(s + k * 2, bwOff(s)).x, at(s + k * 2, bwOff(s)).z, 2.4);
      const idx = Math.round(s / step);
      if (idx % 5 === 0) {
        const lp = at(s, bwOff(s) + 2.1);
        pierLamp(new LocalFrame(S, lp.x, lp.y, lp.z, lp.yaw), 0, 0, 0);
      }
      if (idx % 4 === 2) {
        const bp = at(s, bwOff(s) - 2.5);
        bench(frameAt(bp), 0, 0, 0);
        take(bp.x, bp.z, 1.2);
        if (r() < 0.5) this.person(bp.x, bp.y + 0.35, bp.z, bp.yaw, Pose.Sit, false);
      }
      // Strollers on the boardwalk (by day and by night).
      if (idx % 6 === 3) {
        const pts: THREE.Vector3[] = [];
        const s0 = s;
        const s1 = Math.min(L, s + 60 + r() * 120);
        for (let q = s0; q <= s1; q += step) {
          if (usable(q) < 40) break;
          const p = at(q, bwOff(q) + (r() - 0.5) * 1.6);
          pts.push(new THREE.Vector3(p.x, p.y + lift, p.z));
        }
        if (pts.length > 2) this.person(pts[0].x, pts[0].y, pts[0].z, 0, Pose.Walk, false, makePath(pts, 1.1 + r() * 0.4, false, r()));
      }
      if (idx % 15 === 7 && !nearPier(s)) {
        // A walkway down to the sand, a shower beside it.
        const top = at(s, bwOff(s) - 1.8);
        const low = at(s, 9);
        const w = 0.8;
        const [tx, tz] = tangent(idx);
        W0.poly('solid', [[top.x - tx * w, top.y + lift, top.z - tz * w], [top.x + tx * w, top.y + lift, top.z + tz * w], [low.x + tx * w, low.y + 0.08, low.z + tz * w], [low.x - tx * w, low.y + 0.08, low.z - tz * w]], col3('#b8875a'), [0, 1, 0]);
        for (let d = 9; d < bwOff(s) - 1.8; d += 3) take(at(s, d).x, at(s, d).z, 1.4);
        const sh = at(s + 3, 13);
        if (free(sh.x, sh.z, 1)) {
          shower(frameAt(sh));
          take(sh.x, sh.z, 1.2);
        }
        const ic = at(s - 4, 12);
        if (free(ic.x, ic.z, 1.5)) {
          iceCreamCart(frameAt(ic, ic.yaw + Math.PI / 2));
          take(ic.x, ic.z, 1.8);
          this.person(ic.x + Math.sin(ic.yaw) * 1.1, ic.y, ic.z + Math.cos(ic.yaw) * 1.1, ic.yaw + Math.PI, Pose.Vendor);
          for (let k = 0; k < 2; k++) {
            const q = at(s - 4 + (r() - 0.5) * 2, 10 - k * 0.9);
            this.person(q.x, q.y, q.z, q.yaw + Math.PI, Pose.Queue);
          }
        }
      }
    }

    // ---- Sections of the beach, each in its own mood.
    const SEC = 24 * step;
    const kinds = ['public', 'resort', 'public', 'sports', 'quiet', 'public', 'resort', 'sports'];
    let k0 = Math.floor(r() * kinds.length);
    for (let s0 = 0; s0 < L - 30; s0 += SEC) {
      const s1 = Math.min(L, s0 + SEC);
      const mid = (s0 + s1) / 2;
      const kind = nearPier(mid) ? 'public' : kinds[k0++ % kinds.length];
      // Lifeguard tower and the swimming-zone buoys.
      const lg = at(mid, 17);
      if (usable(mid) > 30 && free(lg.x, lg.z, 3)) {
        const F = frameAt(lg);
        const seat = lifeguardTower(F);
        take(lg.x, lg.z, 3.2);
        for (let d = 13; d < 18; d += 2) take(at(mid, d).x, at(mid, d).z, 1.2);
        const sp = F.p(0.5, seat - 0.65, 0.6);
        this.person(sp.x, sp.y - 0.57 + 0.07, sp.z, lg.yaw, Pose.Guard);
      }
      for (let s = s0; s < s1; s += 2 * step) {
        const p = at(s, -36);
        if (sea(p.x, p.z) && !nearPier(s)) buoy(new LocalFrame(S, p.x, 0, p.z, 0), 0, 0);
      }
      // Swimmers and people in the shallows.
      const swimmers = kind === 'quiet' ? 3 : 8;
      for (let k = 0; k < swimmers; k++) {
        const s = s0 + r() * (s1 - s0);
        if (nearPier(s)) continue;
        const d = -3 - r() * 22;
        const p = at(s, d);
        if (!sea(p.x, p.z)) continue;
        if (r() < 0.45) {
          const q = at(Math.min(L, s + 15 + r() * 20), d + (r() - 0.5) * 3);
          if (sea(q.x, q.z)) this.person(p.x, 0, p.z, 0, Pose.Swim, true, makePath([new THREE.Vector3(p.x, 0, p.z), new THREE.Vector3(q.x, 0, q.z)], 0.6 + r() * 0.3, false, r()));
        } else this.person(p.x, d > -5 ? -0.7 : -1.25, p.z, p.yaw + Math.PI + (r() - 0.5), Pose.Tread);
      }
      // Strollers along the water's edge.
      for (let k = 0; k < (kind === 'quiet' ? 1 : 3); k++) {
        const d = 1.5 + r() * 3;
        const pts: THREE.Vector3[] = [];
        for (let s = s0 + r() * 30; s < s1; s += step) {
          if (nearPier(s)) break;
          const p = at(s, d);
          pts.push(new THREE.Vector3(p.x, p.y, p.z));
        }
        if (pts.length > 3) {
          const path = makePath(pts, 0.9 + r() * 0.4, true, r());
          const p0 = pts[0];
          this.person(p0.x, p0.y, p0.z, 0, Pose.Walk, true, path);
          if (r() < 0.5) {
            const path2 = makePath(pts.map((v) => v.clone().add(new THREE.Vector3(0.7, 0, 0.7))), path.speed, true, 0);
            path2.u = path.u;
            this.person(p0.x, p0.y, p0.z, 0, Pose.Walk, true, path2);
          }
        }
      }
      if (kind === 'resort') this.resort(s0, s1, at, usable, free, take, S);
      else if (kind === 'sports') this.sports(s0, s1, at, usable, free, take, S, b);
      else if (kind === 'quiet') this.quiet(s0, s1, at, usable, free, take, S);
      else this.public(s0, s1, at, usable, free, take, S, nearPier);
      // Something on the water now and then: a raft, the water park (once, on the main beach).
      const rp = at(mid + 20, -30);
      if (r() < 0.5 && sea(rp.x, rp.z) && !nearPier(mid + 20)) raft(new LocalFrame(S, rp.x, 0, rp.z, rp.yaw));
      if (main && !this.focus.aquapark && kind === 'public' && !nearPier(mid)) {
        const ap = at(mid, -60);
        let ok = true;
        for (let a = 0; a < 8; a++) if (!sea(ap.x + Math.cos(a) * 15, ap.z + Math.sin(a) * 15)) ok = false;
        if (ok) {
          aquaPark(new LocalFrame(S, ap.x, 0, ap.z, ap.yaw + Math.PI / 2), r);
          this.focus.aquapark = [new THREE.Vector3(ap.x, 2, ap.z), new THREE.Vector3(-Math.sin(ap.yaw), 0.6, -Math.cos(ap.yaw)).normalize()];
          for (let k = 0; k < 10; k++) {
            const a = r() * Math.PI * 2;
            this.person(ap.x + Math.cos(a) * 14, -1.2, ap.z + Math.sin(a) * 9, r() * 6, Pose.Tread);
          }
        }
      }
    }
    this.boatsFor(b, at, L, sea, pierS);
    const m = at(L / 2, 20);
    const key2 = main ? 'beach' : b.site === map.sites.findIndex((s) => s.kind === 'island') ? 'islandbeach' : `beach${Object.keys(this.focus).length}`;
    if (!this.focus[key2]) this.focus[key2] = [new THREE.Vector3(m.x, m.y, m.z), new THREE.Vector3(Math.sin(m.yaw), 0.55, Math.cos(m.yaw)).normalize()];
  }

  private resort(s0: number, s1: number, at: AtFn, usable: (s: number) => number, free: FreeFn, take: TakeFn, S: MeshBuilder): void {
    const r = this.rand;
    const color = BEACH_COLORS[Math.floor(r() * BEACH_COLORS.length)];
    const mid = (s0 + s1) / 2;
    // The bar at the back.
    if (usable(mid) >= 42) {
      const bp = at(mid, usable(mid) - 14);
      if (free(bp.x, bp.z, 6)) {
        const F = new LocalFrame(S, bp.x, bp.y, bp.z, bp.yaw);
        const [bx, bz] = beachBar(F, color);
        if (!this.focus.beachbar) this.focus.beachbar = [new THREE.Vector3(bp.x, bp.y + 2, bp.z), new THREE.Vector3(Math.sin(bp.yaw) + Math.cos(bp.yaw) * 0.6, 0.45, Math.cos(bp.yaw) - Math.sin(bp.yaw) * 0.6).normalize()];
        take(bp.x, bp.z, 6.5);
        const w = F.p(bx, 0.35, bz);
        this.person(w.x, w.y, w.z, bp.yaw, Pose.Vendor, false);
        for (let k = 0; k < 5; k++) {
          const q = F.p(-3 + r() * 6, 0.35, -0.6 + r() * 3.5);
          this.person(q.x, q.y, q.z, bp.yaw + Math.PI + (r() - 0.5) * 2, k < 2 ? Pose.Queue : Pose.Stand, false);
        }
      }
    }
    // Rows of matching umbrellas, two loungers under each.
    for (let d = 12; d < Math.min(36, usable(mid) - 22); d += 6) {
      for (let s = s0 + 4; s < s1 - 4; s += 5) {
        const p = at(s, d);
        if (!free(p.x, p.z, 1.6)) continue;
        const F = new LocalFrame(S, p.x, p.y, p.z, p.yaw);
        umbrella(F, color);
        lounger(F, -0.75, '#f4f4f2');
        lounger(F, 0.75, '#f4f4f2');
        take(p.x, p.z, 2.1);
        for (const x of [-0.75, 0.75]) {
          const roll = r();
          if (roll < 0.55) {
            const q = F.p(x, 0.42, 0.9);
            this.person(q.x, q.y - 0.17, q.z, p.yaw, Pose.Lounge);
          } else if (roll < 0.7) {
            const q = F.p(x, 0.4, 0.3);
            this.person(q.x, q.y + 0.17 - 0.57 + 0.57 - 0.17, q.z, p.yaw, Pose.Sit);
          }
        }
      }
    }
  }

  private public(s0: number, s1: number, at: AtFn, usable: (s: number) => number, free: FreeFn, take: TakeFn, S: MeshBuilder, nearPier: (s: number) => boolean): void {
    const r = this.rand;
    for (let s = s0 + 2; s < s1 - 2; s += 1.2 + r() * 2.2) {
      if (nearPier(s) || r() < 0.12) continue;
      // Busiest near the water, thinning towards the back.
      const d = 8 + Math.pow(r(), 1.6) * Math.max(4, Math.min(48, usable(s) - 18));
      const p = at(s, d);
      if (!free(p.x, p.z, 2.2)) continue;
      take(p.x, p.z, 2.6);
      const F = new LocalFrame(S, p.x, p.y, p.z, p.yaw + (r() - 0.5) * 0.4);
      if (r() < 0.65) umbrella(F, BEACH_COLORS[Math.floor(r() * 8)], 0, -0.6, 0, (r() - 0.5) * 0.4);
      const nt = 1 + Math.floor(r() * 3);
      for (let k = 0; k < nt; k++) {
        const x = (k - (nt - 1) / 2) * 1.05;
        towel(F, x, 0.3, 0, BEACH_COLORS[Math.floor(r() * 8)]);
        const roll = r();
        const q = F.p(x, 0, 0.3);
        if (roll < 0.4) {
          const f = F.p(x, 0, 1.2);
          this.person(f.x, f.y, f.z, p.yaw, Pose.LieBack);
        } else if (roll < 0.6) {
          const f = F.p(x, 0, 1.2);
          this.person(f.x, f.y, f.z, p.yaw + Math.PI, Pose.LieFront);
        } else if (roll < 0.85) this.person(q.x, q.y, q.z, p.yaw + (r() - 0.5) * 0.6, Pose.Sit);
      }
      if (r() < 0.18) windbreak(F, 0, -1.6, BEACH_COLORS[Math.floor(r() * 8)]);
    }
    // People wandering between their towels and the water, a few standing about.
    for (let k = 0; k < 6; k++) {
      const s = s0 + r() * (s1 - s0);
      if (nearPier(s)) continue;
      const a = at(s, 10 + r() * 25);
      const c = at(s + (r() - 0.5) * 20, 1 + r() * 2);
      if (r() < 0.6) this.person(a.x, a.y, a.z, 0, Pose.Walk, true, makePath([new THREE.Vector3(a.x, a.y, a.z), new THREE.Vector3(c.x, c.y, c.z)], 0.8 + r() * 0.4, true, r()));
      else this.person(c.x, c.y, c.z, c.yaw + Math.PI + (r() - 0.5), Pose.Stand);
    }
    // Sandcastles near the water, kids digging.
    for (let k = 0; k < 3; k++) {
      const s = s0 + r() * (s1 - s0);
      const p = at(s, 5 + r() * 3);
      if (nearPier(s) || !free(p.x, p.z, 1.2)) continue;
      take(p.x, p.z, 1.4);
      const F = new LocalFrame(S, p.x, p.y, p.z, p.yaw);
      sandcastle(F, 0, 0);
      const q = F.p(0, 0, -1.0);
      const kid = this.person(q.x, q.y, q.z, p.yaw, Pose.Dig);
      kid.hop = -0.15;
    }
    // Beach huts along the back.
    const mid = (s0 + s1) / 2;
    if (usable(mid) >= 46 && r() < 0.7 && !nearPier(mid)) {
      const roof = BEACH_COLORS[Math.floor(r() * 8)];
      for (let s = s0 + 10; s < s1 - 10; s += 3.2) {
        const p = at(s, usable(s) - 12);
        if (!free(p.x, p.z, 1.4)) continue;
        take(p.x, p.z, 1.6);
        beachHut(new LocalFrame(S, p.x, p.y, p.z, p.yaw), 0, BEACH_COLORS[Math.floor(r() * 8)], roof);
        if (r() < 0.25) {
          const q = at(s, usable(s) - 9.5);
          this.person(q.x, q.y, q.z, q.yaw + Math.PI, Pose.Stand, false);
        }
      }
    }
  }

  private sports(s0: number, s1: number, at: AtFn, usable: (s: number) => number, free: FreeFn, take: TakeFn, S: MeshBuilder, b: Beach): void {
    const r = this.rand;
    const mid = (s0 + s1) / 2;
    // Volleyball: one or two courts.
    for (const ds of [-25, 25]) {
      const s = mid + ds;
      const d = Math.min(30, usable(s) - 14);
      if (d < 18) continue;
      const c = at(s, d);
      let ok = true;
      for (const [a, e] of [[-10, -6], [10, -6], [-10, 6], [10, 6], [0, 0]]) if (!free(at(s + a, d + e).x, at(s + a, d + e).z, 0.5)) ok = false;
      if (!ok) continue;
      const yawC = c.yaw + Math.PI / 2; // court's long axis along the beach
      const F = new LocalFrame(S, c.x, c.y, c.z, yawC);
      volleyCourt(F);
      if (!this.focus.volley) this.focus.volley = [new THREE.Vector3(c.x, c.y + 2, c.z), new THREE.Vector3(-Math.sin(c.yaw) + Math.cos(c.yaw) * 0.5, 0.5, -Math.cos(c.yaw) - Math.sin(c.yaw) * 0.5).normalize()];
      for (let a = -10; a <= 10; a += 3) for (const e of [-6, 0, 6]) take(at(s + a, d + e).x, at(s + a, d + e).z, 3.2);
      this.volley(F, c.y, yawC);
      for (let k = 0; k < 6; k++) {
        const q = F.p(-7 + r() * 14, 0, (r() < 0.5 ? -1 : 1) * (6.2 + r()));
        this.person(q.x, c.y, q.z, Math.atan2(c.x - q.x, c.z - q.z), Pose.Sit);
      }
    }
    // Beach football on a deep enough stretch.
    const d = Math.min(usable(mid) - 18, 40);
    if (d >= 22) {
      const c = at(mid, d);
      if (free(c.x, c.z, 10)) {
        const yawC = c.yaw + Math.PI / 2;
        const F = new LocalFrame(S, c.x, c.y, c.z, yawC);
        footballPitch(F);
        for (let a = -14; a <= 14; a += 4) for (const e of [-7, 0, 7]) take(at(mid + a, d + e).x, at(mid + a, d + e).z, 3.5);
        this.football(F, c.y);
      }
    }
    // Frisbee pairs near the water.
    for (let k = 0; k < 2; k++) {
      const s = s0 + 15 + r() * (s1 - s0 - 30);
      const a = at(s, 7);
      const c = at(s + 13, 9);
      if (free(a.x, a.z, 1) && free(c.x, c.z, 1)) this.frisbee(a, c);
    }
    void b;
  }

  private quiet(s0: number, s1: number, at: AtFn, usable: (s: number) => number, free: FreeFn, take: TakeFn, S: MeshBuilder): void {
    const r = this.rand;
    const mid = (s0 + s1) / 2;
    // A surf shack at the back, a few towels, kite flyers.
    if (usable(mid) > 36) {
      const p = at(mid, usable(mid) - 12);
      if (free(p.x, p.z, 4)) {
        surfShack(new LocalFrame(S, p.x, p.y, p.z, p.yaw));
        take(p.x, p.z, 4);
        const q = at(mid, usable(mid) - 9.5);
        this.person(q.x, q.y, q.z, q.yaw, Pose.Vendor, false);
      }
    }
    for (let k = 0; k < 6; k++) {
      const s = s0 + r() * (s1 - s0);
      const p = at(s, 10 + r() * 20);
      if (!free(p.x, p.z, 2)) continue;
      take(p.x, p.z, 2.2);
      const F = new LocalFrame(S, p.x, p.y, p.z, p.yaw);
      towel(F, 0, 0, 0, BEACH_COLORS[Math.floor(r() * 8)]);
      const f = F.p(0, 0, 0.9);
      this.person(f.x, f.y, f.z, p.yaw, r() < 0.5 ? Pose.LieBack : Pose.Sit);
    }
    for (let k = 0; k < 3; k++) {
      const s = s0 + 10 + r() * (s1 - s0 - 20);
      const p = at(s, 14 + r() * 18);
      if (!free(p.x, p.z, 1)) continue;
      take(p.x, p.z, 1);
      this.kite(p);
    }
  }

  // ---------------------------------------------------------------- games

  private volley(F: LocalFrame, y: number, yaw: number): void {
    const players = [[-4, -2], [-4.5, 2], [4, -2], [4.5, 2]].map(([x, z]) => {
      const q = F.p(x, 0, z);
      return this.person(q.x, y, q.z, yaw + (x < 0 ? Math.PI / 2 : -Math.PI / 2), Pose.Volley);
    });
    const ballKind = 'ball';
    this.parts.define(ballKind, (L, T) => T.shape('solid', SHAPESphere(), 0, 0, 0, 0.12, 0.12, 0.12, colW()));
    const bi = this.parts.add(ballKind, '#f5c21b');
    const g = this.groups[players[0].g];
    let from = 0;
    let to = 2;
    let t0 = 0;
    const T = 1.7;
    g.games.push({
      update: (t) => {
        if (t - t0 > T) {
          t0 = t;
          from = to;
          to = (from < 2 ? 2 : 0) + Math.floor(Math.random() * 2);
        }
        const k = (t - t0) / T;
        const a = players[from];
        const c = players[to];
        const x = a.x + (c.x - a.x) * k;
        const z = a.z + (c.z - a.z) * k;
        const h = y + 2.2 + 4 * k * (1 - k) * 4;
        this.parts.set(ballKind, bi, _m.makeTranslation(x, h, z));
        for (const p of players) {
          p.act = (p === c && k > 0.8) || (p === a && k < 0.12) ? 1 : 0;
          p.hop = p.act ? 0.25 * Math.sin(Math.min(1, p === c ? (k - 0.8) * 5 : k * 8) * Math.PI) : 0;
        }
      },
    });
  }

  private football(F: LocalFrame, y: number): void {
    const r = this.rand;
    const shirts = ['#e8352c', '#2f7de1'];
    const players = Array.from({ length: 8 }, (_, i) => {
      const team = i % 2;
      const hx = (team ? 1 : -1) * (2 + (i >> 1) * 2.5);
      const hz = ((i >> 1) % 2 ? -1 : 1) * (1.5 + r() * 3);
      const q = F.p(hx, 0, hz);
      const p = this.person(q.x, y, q.z, 0, Pose.Run);
      p.shirt = shirts[team];
      return { p, team, hx, hz, lx: hx, lz: hz };
    });
    this.parts.define('ball', (L, T) => T.shape('solid', SHAPESphere(), 0, 0, 0, 0.12, 0.12, 0.12, colW()));
    const bi = this.parts.add('ball', '#f4f4f2');
    const ball = { x: 0, z: 0, tx: 0, tz: 0, next: 0 };
    const g = this.groups[players[0].p.g];
    let last = 0;
    g.games.push({
      update: (t) => {
        const dt = Math.min(0.1, t - last);
        last = t;
        if (t > ball.next) {
          ball.tx = (Math.random() * 2 - 1) * 10;
          ball.tz = (Math.random() * 2 - 1) * 5.5;
          ball.next = t + 1.2 + Math.random() * 2;
        }
        const dx = ball.tx - ball.x;
        const dz = ball.tz - ball.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.1) {
          const v = Math.min(d, 7 * dt);
          ball.x += (dx / d) * v;
          ball.z += (dz / d) * v;
        }
        // The two nearest of each side chase it; the rest drift with play.
        for (const team of [0, 1]) {
          const mine = players.filter((q) => q.team === team).sort((a, b) => Math.hypot(a.lx - ball.x, a.lz - ball.z) - Math.hypot(b.lx - ball.x, b.lz - ball.z));
          mine.forEach((q, k) => {
            const gx = k === 0 ? ball.x - (team ? -0.6 : 0.6) : q.hx * 0.6 + ball.x * 0.4;
            const gz = k === 0 ? ball.z : q.hz * 0.7 + ball.z * 0.3;
            const ex = gx - q.lx;
            const ez = gz - q.lz;
            const el = Math.hypot(ex, ez);
            const sp = Math.min(el, (k === 0 ? 5 : 2.5) * dt);
            q.p.moving = el > 0.3;
            if (el > 0.01) {
              q.lx += (ex / el) * sp;
              q.lz += (ez / el) * sp;
            }
            const w = F.p(q.lx, 0, q.lz);
            const bw = F.p(ball.x, 0, ball.z);
            q.p.x = w.x;
            q.p.z = w.z;
            q.p.yaw = q.p.moving ? Math.atan2(bw.x - w.x, bw.z - w.z) : q.p.yaw;
          });
        }
        const bw = F.p(ball.x, 0, ball.z);
        this.parts.set('ball', bi, _m.makeTranslation(bw.x, y + 0.12, bw.z));
      },
    });
  }

  private frisbee(a: { x: number; y: number; z: number }, c: { x: number; y: number; z: number }): void {
    const A = this.person(a.x, a.y, a.z, Math.atan2(c.x - a.x, c.z - a.z), Pose.Throw);
    const C = this.person(c.x, c.y, c.z, Math.atan2(a.x - c.x, a.z - c.z), Pose.Throw);
    this.parts.define('disc', (L, T) => T.shape('solid', SHAPESphere(), 0, 0, 0, 0.14, 0.03, 0.14, colW()));
    const di = this.parts.add('disc', BEACH_COLORS[Math.floor(this.rand() * 8)]);
    const T = 1.8;
    this.groups[A.g].games.push({
      update: (t) => {
        const u = (t % (2 * T)) / T;
        const [p, q] = u < 1 ? [A, C] : [C, A];
        const k = u % 1;
        const x = p.x + (q.x - p.x) * k;
        const z = p.z + (q.z - p.z) * k;
        const h = (p.y + q.y) / 2 + 1.2 + Math.sin(k * Math.PI) * 1.4;
        this.parts.set('disc', di, _m.makeRotationZ(Math.sin(k * 3) * 0.2).setPosition(x, h, z));
        p.act = k < 0.15 ? 1 - k / 0.15 : 0;
        q.act = k > 0.85 ? (k - 0.85) / 0.15 : 0;
      },
    });
  }

  private kite(p: { x: number; y: number; z: number; yaw: number }): void {
    // The wind blows in off the sea: the flyer faces inland, the kite flies over the sand behind.
    const P = this.person(p.x, p.y, p.z, p.yaw + Math.PI, Pose.Kite);
    this.parts.define('kite', (L, T) => {
      T.poly('solid', [[0, 0.9, 0], [0.6, 0, 0], [0, -1.1, 0], [-0.6, 0, 0]], colW());
      L.beam('solid', [0, -1.1, 0], [0.2, -2.4, 0], 0.03, colDark());
      L.beam('solid', [0.2, -2.4, 0], [-0.1, -3.6, 0], 0.03, colDark());
    });
    this.parts.define('line', (L) => L.box('solid', -0.5, -0.5, -0.5, 0.5, 0.5, 0.5, colDark()));
    const ki = this.parts.add('kite', BEACH_COLORS[Math.floor(this.rand() * 8)]);
    const li = this.parts.add('line');
    const ph = this.rand() * 10;
    const back = -18 - this.rand() * 8;
    const up = 15 + this.rand() * 8;
    this.groups[P.g].games.push({
      update: (t) => {
        const sx = Math.sin(t * 0.4 + ph) * 4;
        const kx = p.x + Math.sin(p.yaw) * back + Math.cos(p.yaw) * sx;
        const kz = p.z + Math.cos(p.yaw) * back - Math.sin(p.yaw) * sx;
        const ky = p.y + up + Math.sin(t * 0.7 + ph) * 1.5;
        _m.makeRotationY(p.yaw).multiply(_n.makeRotationZ(Math.sin(t * 0.9 + ph) * 0.4)).setPosition(kx, ky, kz);
        this.parts.set('kite', ki, _m);
        const hx = p.x - Math.sin(p.yaw) * 0.45;
        const hz = p.z - Math.cos(p.yaw) * 0.45;
        const hy = p.y + 2.0;
        _v.set(kx - hx, ky - hy, kz - hz);
        const len = _v.length();
        _q.setFromUnitVectors(new THREE.Vector3(0, 0, 1), _v.normalize());
        _m.compose(_w.set((kx + hx) / 2, (ky + hy) / 2, (kz + hz) / 2), _q, new THREE.Vector3(0.025, 0.025, len));
        this.parts.set('line', li, _m);
      },
    });
  }

  // ---------------------------------------------------------------- the pier

  private pier(b: Beach, S: MeshBuilder, o: LeisureOptions, s: number, at: AtFn, take: TakeFn): void {
    const map = o.map;
    const r = this.rand;
    const land = Math.min(Math.min(95, at(s, 0).depth) - 8, 30);
    const o0 = at(s, land);
    const Lp = land + b.pierLen;
    const F = new LocalFrame(S, o0.x, 0, o0.z, o0.yaw);
    const deck = 3.6;
    const g0 = o0.y + 0.3;
    const dy = (z: number) => (z < 24 ? g0 + (Math.max(deck, g0) - g0) * Math.min(1, z / 24) : Math.max(deck, g0));
    const plank = col3('#b8875a');
    const edge = col3('#7a5536');
    const white = col3('#f4f4f2');
    const HEAD = 40;
    const z0 = Lp - HEAD;
    for (let z = 0; z < z0; z += 3) {
      const z1 = Math.min(z0, z + 3);
      F.poly('solid', [[-4.5, dy(z), z], [4.5, dy(z), z], [4.5, dy(z1), z1], [-4.5, dy(z1), z1]], plank, [0, 1, 0]);
      for (const x of [-4.5, 4.5]) F.poly('solid', [[x, dy(z), z], [x, dy(z1), z1], [x, dy(z1) - 0.5, z1], [x, dy(z) - 0.5, z]], edge);
    }
    F.box('solid', -25, deck - 0.5, z0, 25, deck, Lp, plank);
    // Piles, railings, lamps, benches.
    const seabed = (x: number, z: number) => {
      const w = F.p(x, 0, z);
      return Math.min(0, heightAt(map, w.x, w.z)) - 0.5;
    };
    for (let z = 8; z < z0; z += 8) for (const x of [-3.6, 3.6]) F.beam('solid', [x, seabed(x, z), z], [x, dy(z) - 0.4, z], 0.6, edge);
    for (let z = z0 + 2; z < Lp; z += 8) for (let x = -23; x <= 23; x += 9.2) F.beam('solid', [x, seabed(x, z), z], [x, deck - 0.4, z], 0.6, edge);
    const rail = (ax: number, az: number, bx: number, bz: number, y0: (z: number) => number) => {
      const len = Math.hypot(bx - ax, bz - az);
      const n = Math.max(1, Math.round(len / 2.5));
      for (let k = 0; k <= n; k++) {
        const x = ax + ((bx - ax) * k) / n;
        const z = az + ((bz - az) * k) / n;
        F.beam('solid', [x, y0(z), z], [x, y0(z) + 1.1, z], 0.08, white);
        if (k < n) {
          const x2 = ax + ((bx - ax) * (k + 1)) / n;
          const z2 = az + ((bz - az) * (k + 1)) / n;
          F.beam('solid', [x, y0(z) + 1.05, z], [x2, y0(z2) + 1.05, z2], 0.07, white);
        }
      }
    };
    for (const x of [-4.5, 4.5]) rail(x, 6, x, z0, dy);
    const flat = () => deck;
    rail(-25, z0, -4.5, z0, flat);
    rail(4.5, z0, 25, z0, flat);
    rail(-25, z0, -25, Lp, flat);
    rail(25, z0, 25, Lp, flat);
    rail(-25, Lp, 25, Lp, flat);
    for (let z = 10; z < z0; z += 14) for (const x of [-4.1, 4.1]) pierLamp(F, x, dy(z), z);
    for (let z = 17; z < z0; z += 21) for (const x of [-3.7, 3.7]) {
      const w = F.p(x, dy(z), z);
      bench(new LocalFrame(S, w.x, w.y, w.z, o0.yaw + (x < 0 ? Math.PI / 2 : -Math.PI / 2)), 0, 0, 0);
    }
    for (let x = -22; x <= 22; x += 11) pierLamp(F, x, deck, Lp - 1);
    // Claim the sand under it.
    for (let z = 0; z < land + 4; z += 3) for (const x of [-5, 0, 5]) {
      const w = F.p(x, 0, z);
      take(w.x, w.z, 3);
    }
    // The rides on the head.
    const yaw = o0.yaw;
    const rideAt = (x: number, z: number): RideFrame => {
      const w = F.p(x, 0, z);
      return { x: w.x, y: deck, z: w.z, yaw };
    };
    const cs = BEACH_COLORS;
    this.rides.push(bigWheel(S, this.parts, rideAt(-11, z0 + 11), 12, cs[Math.floor(r() * 8)], r() * 6));
    this.rides.push(carousel(S, this.parts, rideAt(14, z0 + 12), cs[Math.floor(r() * 8)], r()));
    this.rides.push(dropTower(S, this.parts, rideAt(14, z0 + 31), cs[Math.floor(r() * 8)], r(), 34));
    const hs = F.p(-14, deck, z0 + 31);
    helterSkelter(new LocalFrame(S, hs.x, hs.y, hs.z, yaw), cs[Math.floor(r() * 8)]);
    const pv = F.p(0, deck, z0 + 28);
    pierPavilion(new LocalFrame(S, pv.x, pv.y, pv.z, yaw), 14, cs[Math.floor(r() * 8)]);
    // People: strollers up and down, anglers at the head's rails, queues.
    const along = (x: number) => {
      const pts: THREE.Vector3[] = [];
      for (let z = 2; z <= z0 + 4; z += 4) {
        const w = F.p(x, dy(z), z);
        pts.push(new THREE.Vector3(w.x, dy(z), w.z));
      }
      return pts;
    };
    for (let k = 0; k < 12; k++) {
      const pts = along((r() - 0.5) * 6);
      this.person(pts[0].x, pts[0].y, pts[0].z, 0, Pose.Walk, false, makePath(pts, 0.9 + r() * 0.5, false, r()));
    }
    const rodC = col3('#3b3e42');
    for (let k = 0; k < 8; k++) {
      const side = k % 3;
      const [x, z, ry] = side === 0 ? [-24.2, z0 + 4 + r() * (HEAD - 8), -Math.PI / 2] : side === 1 ? [24.2, z0 + 4 + r() * (HEAD - 8), Math.PI / 2] : [-20 + r() * 40, Lp - 0.8, 0];
      const w = F.p(x, deck, z);
      this.person(w.x, deck, w.z, yaw + ry, Pose.Fish, false);
      const tip = F.p(x + Math.sin(ry) * 3.4, deck + 3.0, z + Math.cos(ry) * 3.4);
      const hand = F.p(x + Math.sin(ry) * 0.6, deck + 1.1, z + Math.cos(ry) * 0.6);
      new LocalFrame(S, 0, 0, 0, 0).beam('solid', [hand.x, hand.y, hand.z], [tip.x, tip.y, tip.z], 0.04, rodC);
    }
    for (const [x, z] of [[-11, z0 + 3], [14, z0 + 1.5], [8, z0 + 31]] as [number, number][]) {
      for (let k = 0; k < 4; k++) {
        const w = F.p(x + (r() - 0.5) * 1.5, deck, z - k * 0.9);
        this.person(w.x, deck, w.z, yaw, Pose.Queue, false);
      }
    }
    const head = F.p(0, deck + 10, z0 + 18);
    this.focus.pier = [head, new THREE.Vector3(-Math.sin(yaw) + Math.cos(yaw) * 0.6, 0.5, -Math.cos(yaw) - Math.sin(yaw) * 0.6).normalize()];
  }

  // ---------------------------------------------------------------- lighthouses

  private lighthouse(l: CityLayout['lighthouses'][number], S: MeshBuilder, o: LeisureOptions): void {
    const F = new LocalFrame(S, l.x, l.y - 0.3, l.z, Math.PI / 2 - l.rot);
    const { lamp } = lighthouse(F, l.h);
    const beamGeo = new THREE.CylinderGeometry(16, 0.9, 700, 16, 1, true);
    beamGeo.translate(0, 350, 0);
    beamGeo.rotateZ(-Math.PI / 2);
    const mat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color('#fff2c8') } },
      vertexShader: `varying float vV; varying float vEdge;
        void main() { vV = uv.y; vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vec3 n = normalize(normalMatrix * normal); vEdge = abs(dot(n, normalize(-mv.xyz)));
          gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform vec3 uColor; varying float vV; varying float vEdge;
        void main() { float a = pow(1.0 - vV, 1.3) * pow(vEdge, 1.5) * 0.5; gl_FragColor = vec4(uColor * a, 1.0); }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.materials.push(mat);
    const g = new THREE.Group();
    g.position.set(l.x, l.y - 0.3 + lamp, l.z);
    for (const a of [0, Math.PI]) {
      const m = new THREE.Mesh(beamGeo, mat);
      m.rotation.y = a;
      m.rotation.z = 0.06;
      m.frustumCulled = false;
      g.add(m);
    }
    this.beamGroup.add(g);
    this.beams.push(g);
    if (!this.focus.lighthouse) this.focus.lighthouse = [new THREE.Vector3(l.x, l.y + l.h * 0.6, l.z), new THREE.Vector3(Math.cos(l.rot), 0.35, Math.sin(l.rot)).normalize()];
    void o;
  }

  // ---------------------------------------------------------------- boats

  private defineBoats(): void {
    const P = this.parts;
    const W = colW();
    const D = colDark();
    P.define('sailboat', (L, T) => {
      L.box('solid', -0.9, -0.3, -2.6, 0.9, 0.5, 2.2, W);
      L.poly('solid', [[-0.9, 0.5, 2.2], [0.9, 0.5, 2.2], [0, 0.5, 3.4]], W, [0, 1, 0]);
      L.poly('solid', [[-0.9, -0.3, 2.2], [0, -0.3, 3.4], [0, 0.5, 3.4], [-0.9, 0.5, 2.2]], W);
      L.poly('solid', [[0.9, -0.3, 2.2], [0, -0.3, 3.4], [0, 0.5, 3.4], [0.9, 0.5, 2.2]], W);
      L.beam('solid', [0, 0.5, 0.6], [0, 8.5, 0.6], 0.12, D);
      T.poly('solid', [[0.05, 8.3, 0.6], [0.05, 1.2, 0.6], [0.05, 1.2, -2.4]], W);
      L.poly('solid', [[0.05, 8.0, 0.75], [0.05, 0.8, 3.2], [0.05, 0.8, 0.75]], col3('#f4f4f2'));
      L.box('solid', -0.6, 0.5, -2.2, 0.6, 0.9, -0.6, col3('#c9ccd1'));
    });
    P.define('jetski', (L, T) => {
      T.box('solid', -0.45, -0.1, -1.3, 0.45, 0.45, 1.1, W);
      T.poly('solid', [[-0.45, 0.45, 1.1], [0.45, 0.45, 1.1], [0, 0.2, 1.6]], W);
      L.box('solid', -0.25, 0.45, -1.0, 0.25, 0.7, 0.1, D);
      L.beam('solid', [-0.4, 0.9, 0.5], [0.4, 0.9, 0.5], 0.05, D);
      riderBlock(L, 0, 0.65, -0.4, '#ff8a1f');
    });
    P.define('speedboat', (L, T) => {
      L.box('solid', -1.1, -0.4, -3.0, 1.1, 0.6, 2.2, W);
      L.poly('solid', [[-1.1, 0.6, 2.2], [1.1, 0.6, 2.2], [0, 0.6, 3.6]], W, [0, 1, 0]);
      T.box('solid', -1.12, 0.1, -3.0, 1.12, 0.3, 2.2, W);
      L.box('glass', -0.9, 0.6, 0.4, 0.9, 1.2, 0.55, col3('#9fd0f0'));
      L.box('solid', -0.9, 0.6, -2.6, 0.9, 0.75, 0.3, col3('#e9dcc2'));
      riderBlock(L, -0.4, 0.6, -0.3, '#2f7de1');
    });
    P.define('banana', (L) => {
      L.shape('solid', SHAPESphere(), 0, 0.2, 0, 0.45, 0.4, 3.0, col3('#f5c21b'));
      for (let k = 0; k < 4; k++) riderBlock(L, 0, 0.45, -1.8 + k * 1.1, ['#ff8a1f', '#ff6fae', '#2fbf4f', '#e8352c'][k]);
    });
    P.define('pedalo', (L, T) => {
      for (const x of [-0.7, 0.7]) L.box('solid', x - 0.3, -0.2, -1.4, x + 0.3, 0.3, 1.4, W);
      T.box('solid', -1.0, 0.3, -1.0, 1.0, 0.55, 0.8, W);
      T.box('solid', -1.0, 0.55, -1.0, 1.0, 1.1, -0.8, W);
      riderBlock(L, -0.45, 0.55, -0.4, '#2f7de1');
      riderBlock(L, 0.45, 0.55, -0.4, '#f5c21b');
    });
    P.define('kayak', (L, T) => {
      T.shape('solid', SHAPESphere(), 0, 0, 0, 0.35, 0.22, 2.0, W);
      riderBlock(L, 0, 0.05, 0, '#2fbf4f');
      L.beam('solid', [-1.1, 0.6, 0.3], [1.1, 0.4, 0.3], 0.05, D);
    });
  }

  private boatsFor(b: Beach, at: AtFn, L: number, sea: (x: number, z: number) => boolean, pierS: number): void {
    const r = this.rand;
    const add = (kind: string, color: string, dMid: number, ra: number, rb: number, speed: number, heel = 0): number => {
      for (let tries = 0; tries < 12; tries++) {
        const s = r() * L;
        if (pierS >= 0 && Math.abs(s - pierS) < ra + 40) continue;
        const c = at(s, -dMid);
        const t = at(Math.min(L, s + 1), -dMid);
        const tx = t.x - c.x;
        const tz = t.z - c.z;
        const tl = Math.hypot(tx, tz) || 1;
        const a = new THREE.Vector3((tx / tl) * ra, 0, (tz / tl) * ra);
        const bv = new THREE.Vector3(Math.sin(c.yaw) * rb, 0, Math.cos(c.yaw) * rb);
        let ok = true;
        for (let k = 0; k < 16 && ok; k++) {
          const ph = (k / 16) * Math.PI * 2;
          const x = c.x + a.x * Math.cos(ph) + bv.x * Math.sin(ph);
          const z = c.z + a.z * Math.cos(ph) + bv.z * Math.sin(ph);
          if (!sea(x, z) || heightAt(this.map!, x, z) < -1e9) ok = false;
        }
        if (!ok) continue;
        const i = this.parts.add(kind, color);
        this.boats.push({ kind, i, c: new THREE.Vector3(c.x, 0, c.z), a, b: bv, w: speed / ((ra + rb) / 2), ph: r() * Math.PI * 2, heel });
        return this.boats.length - 1;
      }
      return -1;
    };
    const big = L > 400;
    for (let k = 0; k < (big ? 3 : 1); k++) add('sailboat', BEACH_COLORS[Math.floor(r() * 8)], 180 + r() * 220, 80 + r() * 60, 40 + r() * 30, 3 + r(), 0.18);
    for (let k = 0; k < (big ? 3 : 1); k++) add('jetski', BEACH_COLORS[Math.floor(r() * 8)], 90 + r() * 60, 40 + r() * 20, 18 + r() * 10, 9 + r() * 3);
    if (big) {
      const lead = add('speedboat', '#e8352c', 150, 90, 45, 9);
      if (lead >= 0) {
        const B = this.boats[lead];
        const i = this.parts.add('banana', '#f5c21b');
        this.boats.push({ ...B, kind: 'banana', i, tow: { lead, lag: 16 / ((B.a.length() + B.b.length()) / 2) } });
      }
    }
    for (let k = 0; k < (big ? 4 : 2); k++) add(r() < 0.5 ? 'pedalo' : 'kayak', BEACH_COLORS[Math.floor(r() * 8)], 30 + r() * 25, 12 + r() * 10, 6 + r() * 4, 0.9 + r() * 0.5);
  }

  private moveBoats(t: number, camera: THREE.Vector3): void {
    for (const B of this.boats) {
      if (Math.abs(B.c.x - camera.x) > 3000 || Math.abs(B.c.z - camera.z) > 3000) continue;
      const lead = B.tow ? this.boats[B.tow.lead] : B;
      const ph = lead.ph + t * lead.w - (B.tow ? B.tow.lag : 0);
      const x = lead.c.x + lead.a.x * Math.cos(ph) + lead.b.x * Math.sin(ph);
      const z = lead.c.z + lead.a.z * Math.cos(ph) + lead.b.z * Math.sin(ph);
      const dx = -lead.a.x * Math.sin(ph) + lead.b.x * Math.cos(ph);
      const dz = -lead.a.z * Math.sin(ph) + lead.b.z * Math.cos(ph);
      const yaw = Math.atan2(dx, dz);
      const bob = Math.sin(t * 1.4 + B.ph * 3) * 0.06;
      _m.makeRotationY(yaw).multiply(_n.makeRotationZ(B.heel + Math.sin(t * 1.1 + B.ph) * 0.04)).setPosition(x, bob, z);
      this.parts.set(B.kind, B.i, _m);
    }
  }

  // ---------------------------------------------------------------- frame

  setNight(on: boolean): void {
    if (on !== this.night) this.nightChanged = true;
    this.night = on;
    this.beamGroup.visible = on && this.beams.length > 0;
  }

  update(dt: number, camera: THREE.Vector3): void {
    dt = Math.min(dt, 0.1);
    this.time += dt;
    const t = this.time;
    for (const R of this.rides) if (R.at.distanceTo(camera) < 2200) R.update(t, dt);
    this.moveBoats(t, camera);
    let changed = this.nightChanged;
    for (const g of this.groups) {
      const near = Math.abs(g.c.x - camera.x) < 520 && Math.abs(g.c.z - camera.z) < 520 && camera.distanceTo(g.c) < 520;
      if (near !== g.shown) {
        g.shown = near;
        changed = true;
      }
      if (g.shown) for (const game of g.games) game.update(t, dt);
    }
    this.movePeople(dt);
    this.pose(changed);
    this.nightChanged = false;
    for (const b of this.beams) b.rotation.y = -t * 0.7;
    this.parts.flush();
  }

  dispose(): void {
    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    for (const m of this.materials) m.dispose();
    this.materials = [];
    this.root.clear();
    this.parts.dispose();
    this.parts = new Parts();
    this.rides = [];
    this.people = [];
    this.statics.length = 0;
    this.groups = [];
    this.groupIndex.clear();
    this.figure = {};
    this.boats = [];
    this.beams = [];
    this.beamGroup = new THREE.Group();
    this.focus = {};
    this.count = 0;
    this.time = 0;
  }
}

type AtFn = (s: number, d: number) => { x: number; y: number; z: number; yaw: number; depth: number };
type FreeFn = (x: number, z: number, r: number) => boolean;
type TakeFn = (x: number, z: number, r: number) => void;

const col3 = (c: string): THREE.Color => paint(c);
const colW = () => new THREE.Color('#f4f4f2');
const colDark = () => new THREE.Color('#3b3e42');
let sphere: THREE.BufferGeometry | null = null;
function SHAPESphere(): THREE.BufferGeometry {
  sphere ??= new THREE.SphereGeometry(1, 10, 7).toNonIndexed();
  return sphere;
}

/** A small seated figure (boats). */
function riderBlock(L: LocalFrame, x: number, y: number, z: number, vest: string): void {
  L.box('solid', x - 0.24, y, z - 0.14, x + 0.24, y + 0.58, z + 0.14, new THREE.Color(vest));
  L.box('solid', x - 0.18, y + 0.58, z - 0.17, x + 0.18, y + 0.94, z + 0.17, new THREE.Color('#e0ac69'));
  L.box('solid', x - 0.2, y + 0.86, z - 0.19, x + 0.2, y + 0.98, z + 0.14, new THREE.Color('#2a1d12'));
}
