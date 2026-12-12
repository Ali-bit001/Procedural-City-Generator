/**
 * Street life: cars that drive between real places and pedestrians on the sidewalks, both in a blocky
 * toy style, with a traffic system that keeps everything collision-free.
 *
 * Cars
 *   - every moving car is one of the city's parked driveway cars (taken out of its lot's model, so it is
 *     never drawn twice): it waits at home, drives to a free stall in a shop's / office's / public
 *     building's car park, parks there for a while, drives home to the same driveway, and repeats
 *   - routes: Dijkstra (by travel time) over the road network (streets, rural roads and the highways
 *     between the towns), right-hand driving on lane lines offset from the centrelines, smooth curves
 *     through junctions; reversing out of / into driveways and stalls
 *   - no collisions: each car looks along its own path for cars and pedestrians and keeps a safe gap
 *     (braking to a stop if need be); junctions are reserved - a car only enters when its path through
 *     the junction doesn't come near any other car's that is in it, and there's room on the far side;
 *     signalised junctions run a two-phase cycle (green / amber / all-red) and their lamps light up to
 *     match; a car only pulls out of a lot when the lane is clear
 * Pedestrians
 *   - walk round the blocks on the sidewalks (keeping right, so people pass each other), and now and then
 *     cross a street to the next block, waiting at the kerb until no car is near; cars stop for anyone in
 *     their way, and people stop for cars and for each other
 * Rendering: instanced meshes (a handful of draw calls for everything), toy figures with swinging arms
 * and legs, spinning wheels.
 */
import * as THREE from 'three';
import { LocalFrame, MeshBuilder, col, type BucketName } from '../buildings/mesher/MeshBuilder';
import { drawToyCar, toyTypeOf, toyWheel, TOY_BUS, TOY_CARS, TOY_COLORS, TOY_TRUCK } from '../buildings/mesher/toyMesher';
import { carType } from '../buildings/mesher/vehicleMesher';
import type { HouseModel } from '../buildings/spec';
import type { CityMaterials } from '../render/materials';
import type { TerrainMap } from '../terrain/generate';
import type { CityChunks } from './cityChunks';
import { incidence, nodeKey, signalGroup, type SignalHead } from './furniture';
import { inset, type P2 } from './graph';
import type { CityLayout, CityLot } from './layout';
import { MW, type Motorway } from './motorway';
import { stationDoors } from './railMesh';
import { paint } from '../render/visualStyle';
import { colorBox, personGeometries, toyPlastic, HAIR, PANTS, SHIRT, SKIN } from './toyPeople';

// ---------------------------------------------------------------- road graph

interface GNode {
  x: number;
  y: number;
  z: number;
  r: number;
  edges: number[];
  /** Signal controller (index into signals) or -1. */
  sig: number;
  /** Cars currently holding the junction, and the event (their way through it) they hold it for. */
  holders: { c: Car; e: JEvent }[];
}
interface GEdge {
  a: number;
  b: number;
  pts: { x: number; y: number; z: number }[];
  cum: number[];
  len: number;
  hw: number;
  /** Speed limit, m/s. */
  speed: number;
  /** Lots may join it (streets and rural roads, not highways). */
  access: boolean;
  /** Driven a -> b only, its polyline the lane itself (the motorway's carriageways, its ramps). */
  oneway: boolean;
}
interface Signal {
  x: number;
  z: number;
  offset: number;
  heads: SignalHead[];
  /** The junction's incident directions (as the furniture saw them), for the phase groups. */
  incident: { dir: P2; hw: number }[];
}
const CYCLE = 37;
function signalState(sig: Signal, t: number, group: 0 | 1): 'g' | 'a' | 'r' {
  const u = (((t + sig.offset) % CYCLE) + CYCLE) % CYCLE;
  if (group === 0) return u < 14 ? 'g' : u < 17 ? 'a' : 'r';
  return u >= 18.5 && u < 32.5 ? 'g' : u >= 18.5 && u < 35.5 ? 'a' : 'r';
}

// ---------------------------------------------------------------- cars

interface PPt {
  x: number;
  y: number;
  z: number;
  /** Speed limit on the step to the next point; reversing on it. */
  v: number;
  rev: boolean;
}
interface JEvent {
  node: number;
  s0: number;
  s1: number;
  curve: P2[];
  group: 0 | 1 | -1;
}
interface Path {
  pts: PPt[];
  cum: number[];
  events: JEvent[];
  /** Starts in the lane (no pulling out of a lot). */
  kerbStart: boolean;
}
interface Spot {
  /** Parked centre and the direction the car faces when parked there. */
  x: number;
  y: number;
  z: number;
  f: P2;
  /** Where the driveway / stall meets the street, and the way out to the road. */
  mx: number;
  mz: number;
  out: P2;
  /** Road access: edge and arc position. */
  e: number;
  s: number;
  /** A stop in the lane itself (bus stops, deliveries, the motorway's ends), driven through in `dir`. */
  kerb?: boolean;
  dir?: 1 | -1;
}
interface Car {
  /** car: a resident's; bus: on a route of stops; truck: deliveries from a depot; visitor: in off the motorway. */
  role: 'car' | 'bus' | 'truck' | 'visitor';
  /** Bus: its stops (in order, looping) and the one it's at. */
  stops: Spot[];
  stopIdx: number;
  type: number;
  slot: number;
  color: THREE.Color;
  home: Spot;
  dest: Spot | null;
  stall: number;
  state: 'home' | 'drive' | 'away';
  goingHome: boolean;
  timer: number;
  path: Path | null;
  s: number;
  v: number;
  /** Index into path.pts at or before s. */
  i: number;
  ev: number;
  /** Index of the last junction event this car has been let into (-1: none). */
  grantUntil: number;
  /** Seconds stopped while driving (for the last-resort unjam). */
  stuckT: number;
  /** Instances written since it last moved (parked cars are only written once). */
  drawn: boolean;
  x: number;
  y: number;
  z: number;
  hx: number;
  hz: number;
  wheel: number;
  halfLen: number;
  /** The junction this car is stopped at, waiting to be let in (-1 if none). */
  waitNode: number;
}

// ---------------------------------------------------------------- pedestrians

interface Loop {
  pts: P2[];
  cum: number[];
  len: number;
  y: number;
  /** Per vertex: a crossing to another loop's vertex, if there is one. */
  cross: ({ to: number; k: number } | null)[];
  /** Front doors (and station entrances) off this walk: where on the walk, and the door itself. */
  doors: { s: number; x: number; y: number; z: number; station: boolean }[];
}
interface Ped {
  loop: number;
  s: number;
  dir: 1 | -1;
  speed: number;
  slot: number;
  /** enter / leave: walking between the sidewalk and a door; inside: out of sight for a while. */
  state: 'walk' | 'wait' | 'cross' | 'enter' | 'inside' | 'leave';
  /** The door last passed (so one person doesn't keep popping into the same shop). */
  lastDoor: number;
  timer: number;
  /** Crossing: from (ax, az) to (bx, bz), and where to carry on. */
  ax: number;
  az: number;
  ay: number;
  bx: number;
  bz: number;
  by: number;
  t: number;
  toLoop: number;
  toK: number;
  lastK: number;
  x: number;
  y: number;
  z: number;
  hx: number;
  hz: number;
  phase: number;
  moving: boolean;
  /** Seconds held up by a car: after a moment, the person lets the car go first. */
  yieldT: number;
  /** Loop segment last found (a search hint). */
  seg: number;
  /** Currently drawn (people far from the camera are hidden, and only re-hidden once). */
  shown: boolean;
  /** Jumping out of the player's way: how far to the side of where they'd be, and the hop's height. */
  ox: number;
  oz: number;
  hop: number;
}

/** The car the player drives, as the traffic sees it (v: forward speed, negative in reverse). */
export interface PlayerCar {
  x: number;
  y: number;
  z: number;
  hx: number;
  hz: number;
  v: number;
  type: number;
}

/** Spatial grid cell (m) for finding who is near. */
const GRID = 32;
/** A vehicle's half width (tyres included). */
const halfW = (c: { type: number }) => TOY_CARS[c.type].hw + 0.04;
/** Visitors waiting off the map to come in are neither drawn nor in anybody's way. */
const offMap = (c: Car) => c.role === 'visitor' && c.state === 'home';

export class TrafficSystem {
  readonly root = new THREE.Group();
  private nodes: GNode[] = [];
  private edges: GEdge[] = [];
  private signals: Signal[] = [];
  private cars: Car[] = [];
  private peds: Ped[] = [];
  private player: Car | null = null;
  private loops: Loop[] = [];
  private stalls: { spot: Spot; used: boolean }[] = [];
  private time = 0;
  private rand: () => number = Math.random;
  private carMeshes: { type: number; parts: THREE.InstancedMesh[]; tinted: THREE.InstancedMesh[] }[] = [];
  private wheelMesh: THREE.InstancedMesh | null = null;
  private pedMeshes: Record<string, THREE.InstancedMesh> = {};
  private lampMeshes: THREE.InstancedMesh[] = [];
  private grid = new Map<number, (Car | Ped)[]>();
  private plastic = toyPlastic();
  private edgeHash = new Map<string, number[]>();
  /** Delivery stops in front of shops, the motorway's ends (where visitors come in and leave). */
  private shops: Spot[] = [];
  private sources: Spot[] = [];
  private sinks: Spot[] = [];
  private mwMarks: { x: number; z: number; sink: boolean }[] = [];
  private shelters = new MeshBuilder();
  /** Bus stops (for the camera). */
  busStops: THREE.Vector3[] = [];

  get count(): { cars: number; peds: number } {
    return { cars: this.cars.length, peds: this.peds.length };
  }

  debugCounts(): Record<string, number> {
    const out: Record<string, number> = { time: Math.round(this.time) };
    for (const c of this.cars) out[c.state] = (out[c.state] ?? 0) + 1;
    out.moving = this.cars.filter((c) => c.state === 'drive' && c.v > 1).length;
    return out;
  }

  /** The nearest car on the move (or person walking) to (x, z), for a follow camera; null if none. */
  pick(kind: 'car' | 'person' | 'bus' | 'truck' | 'visitor', x: number, z: number): { x: number; y: number; z: number; hx: number; hz: number; active: () => boolean } | null {
    let best: Car | Ped | null = null;
    let bd = Infinity;
    const pool =
      kind === 'person' ? this.peds.filter((p) => p.state === 'walk')
      : kind === 'car' ? this.cars.filter((c) => c.state === 'drive' && c.v > 1)
      : this.cars.filter((c) => c.role === kind && c.state === 'drive');
    for (const a of pool) {
      const d = Math.hypot(a.x - x, a.z - z);
      if (d < bd) {
        bd = d;
        best = a;
      }
    }
    if (!best) return null;
    const b = best;
    // A bus stays the followee at its stops.
    return Object.assign(b, { active: () => ('home' in b ? (b as Car).state === 'drive' || (b as Car).role === 'bus' : true) });
  }

  /** The player's car joins the traffic (null: leaves it): others brake for it, people get out of its way. */
  setPlayer(p: PlayerCar | null): void {
    if (!p) {
      this.player = null;
      return;
    }
    if (!this.player) {
      const here: Spot = { x: p.x, y: p.y, z: p.z, f: [p.hx, p.hz], mx: p.x, mz: p.z, out: [p.hx, p.hz], e: -1, s: 0 };
      this.player = {
        role: 'car', stops: [], stopIdx: 0, type: p.type, slot: -1, color: new THREE.Color(), home: here, dest: null, stall: -1, state: 'drive', goingHome: false,
        timer: 0, path: null, s: 1e3, v: 0, i: 0, ev: 0, grantUntil: -1, stuckT: 0, drawn: false, x: 0, y: 0, z: 0, hx: 0, hz: 1, wheel: 0, halfLen: 0, waitNode: -1,
      };
    }
    const c = this.player;
    const d = TOY_CARS[p.type];
    // (The others see where it's heading, which is backwards in reverse.)
    const way = p.v < -0.3 ? -1 : 1;
    Object.assign(c, { x: p.x, y: p.y, z: p.z, hx: p.hx * way, hz: p.hz * way, v: Math.abs(p.v), type: p.type, halfLen: (d.zr - d.zf) / 2 });
  }

  /** Every vehicle within about r of (x, z) but the player's; `hit` stops one the player ran into. */
  vehiclesNear(x: number, z: number, r: number, fn: (c: PlayerCar, hit: () => void) => void): void {
    this.near(x, z, r, (o) => {
      if (!('home' in o) || o === this.player) return;
      const c = o as Car;
      fn(c, () => (c.v = 0));
    });
  }

  /**
   * The lane nearest (x, z) to put a car down in, on the side of the road that goes roughly (dx, dz), with no
   * other car standing there. `streets`: town streets only (no highways, bridge or motorway).
   */
  laneNear(x: number, z: number, dx: number, dz: number, streets: boolean): { x: number; y: number; z: number; dx: number; dz: number } | null {
    const found: { e: GEdge; s: number; d: number }[] = [];
    for (const e of this.edges) {
      if (streets && !e.access) continue;
      let best = Infinity;
      let s = 0;
      for (let k = 0; k + 1 < e.pts.length; k++) {
        const p = e.pts[k];
        const ux = e.pts[k + 1].x - p.x;
        const uz = e.pts[k + 1].z - p.z;
        const t = Math.max(0, Math.min(1, ((x - p.x) * ux + (z - p.z) * uz) / (ux * ux + uz * uz || 1)));
        const d = Math.hypot(x - p.x - ux * t, z - p.z - uz * t);
        if (d < best) {
          best = d;
          s = e.cum[k] + Math.hypot(ux, uz) * t;
        }
      }
      if (e.len > 24) found.push({ e, s, d: best });
    }
    found.sort((a, b) => a.d - b.d);
    for (const { e, s } of found.slice(0, 12)) {
      const m = this.edgeAt(e, s);
      const dir = e.oneway || m.tx * dx + m.tz * dz >= 0 ? 1 : -1;
      const end = Math.min(e.len / 2 - 1, 12);
      for (const off of [0, 9, -9, 18, -18, 30, -30]) {
        const l = this.laneAt(e, Math.max(end, Math.min(e.len - end, s + off)), dir);
        if (!this.cars.some((c) => !offMap(c) && Math.hypot(c.x - l.x, c.z - l.z) < 8)) return l;
      }
    }
    return null;
  }

  /** A signalised junction near (x, z) with the most sidewalk walks round it (for a look at the traffic). */
  busyJunction(x: number, z: number): THREE.Vector3 | null {
    let best: Signal | null = null;
    let bs = -Infinity;
    for (const s of this.signals) {
      const d = Math.hypot(s.x - x, s.z - z);
      if (d > 900) continue;
      const near = this.loops.filter((L) => L.pts.some((p) => Math.abs(p[0] - s.x) + Math.abs(p[1] - s.z) < 60)).length;
      const sc = near * 40 - d;
      if (sc > bs) {
        bs = sc;
        best = s;
      }
    }
    if (!best) return null;
    const n = this.nodes.find((nd) => Math.abs(nd.x - best!.x) < 0.5 && Math.abs(nd.z - best!.z) < 0.5);
    return new THREE.Vector3(best.x, n ? n.y : 0, best.z);
  }

  dispose(): void {
    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    this.root.clear();
    this.nodes = [];
    this.edges = [];
    this.signals = [];
    this.cars = [];
    this.player = null;
    this.peds = [];
    this.loops = [];
    this.stalls = [];
    this.carMeshes = [];
    this.wheelMesh = null;
    this.pedMeshes = {};
    this.lampMeshes = [];
    this.edgeHash.clear();
    this.shops = [];
    this.sources = [];
    this.sinks = [];
    this.mwMarks = [];
    this.shelters = new MeshBuilder();
    this.busStops = [];
  }

  build(o: { layout: CityLayout; map: TerrainMap; chunks: CityChunks; mats: CityMaterials; signals: { x: number; z: number; heads: SignalHead[] }[]; metros?: { x: number; y: number; z: number }[]; seed: number }): void {
    this.dispose();
    let sd = (o.seed % 2147483646) + 11;
    this.rand = () => {
      sd = (sd * 16807) % 2147483647;
      return sd / 2147483647;
    };
    this.buildGraph(o.layout, o.map, o.signals);
    this.buildSpots(o.layout, o.chunks);
    this.buildFleet(o.layout, o.chunks, o.map);
    this.buildLoops(o.layout);
    this.buildDoors(o.layout, o.chunks, o.map, o.metros ?? []);
    this.buildMeshes(o.mats);
    this.update(0);
  }

  // ================================================================ graph

  private buildGraph(layout: CityLayout, map: TerrainMap, sigs: { x: number; z: number; heads: SignalHead[] }[]): void {
    const index = new Map<string, number>();
    const nodeAt = (x: number, y: number, z: number) => {
      const k = nodeKey(x, z);
      let n = index.get(k);
      if (n === undefined) {
        n = this.nodes.length;
        index.set(k, n);
        this.nodes.push({ x, y, z, r: 1.5, edges: [], sig: -1, holders: [] });
      }
      return n;
    };
    const addEdge = (pts: { x: number; y: number; z: number }[], hw: number, speed: number, access: boolean, oneway = false) => {
      if (pts.length < 2) return;
      const cum = [0];
      for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
      const len = cum[cum.length - 1];
      if (len < 0.8) return;
      const a = nodeAt(pts[0].x, pts[0].y, pts[0].z);
      const b = nodeAt(pts[pts.length - 1].x, pts[pts.length - 1].y, pts[pts.length - 1].z);
      if (a === b) return;
      const e = this.edges.length;
      this.edges.push({ a, b, pts, cum, len, hw, speed, access, oneway });
      this.nodes[a].edges.push(e);
      this.nodes[b].edges.push(e);
    };
    const roads = layout.roads.filter((r) => !r.rail);
    for (const r of roads) addEdge([{ x: r.ax, y: r.ay, z: r.az }, { x: r.bx, y: r.by, z: r.bz }], r.hw, r.hw >= 6 ? 13 : r.hw >= 4.5 ? 10.5 : 8.5, true);
    for (const l of map.links) if (l.kind === 'highway') addEdge(l.pts.map((p) => ({ x: p.x, y: p.y, z: p.z })), l.width / 2, 17, false);
    if (layout.motorway) this.motorwayGraph(layout.motorway, map, addEdge);
    // Over the bridge to the island.
    if (layout.bridgeRoad) addEdge(layout.bridgeRoad.pts.map((p) => ({ ...p })), layout.bridgeRoad.hw, 15, false);
    // Junction radii from the layout's junction discs.
    for (const n of layout.nodes) {
      const k = index.get(nodeKey(n.x, n.z));
      if (k !== undefined) this.nodes[k].r = n.r;
    }
    // Where ramps leave and join the motorway (and meet the crossroad) the roads run side by side for a
    // long way: a big junction box, so a merge is claimed as a whole.
    for (const N of this.nodes) if (N.edges.length >= 3 && N.edges.some((e) => this.edges[e].oneway)) N.r = 15;
    // Signals (the same junctions and phase groups the street furniture drew).
    const inc = incidence(roads);
    for (const s of sigs) {
      const k = index.get(nodeKey(s.x, s.z));
      if (k === undefined) continue;
      this.nodes[k].sig = this.signals.length;
      this.signals.push({ x: s.x, z: s.z, offset: this.rand() * CYCLE, heads: s.heads, incident: inc.get(nodeKey(s.x, s.z)) ?? [] });
    }
    // Signals close together run in step (one cycle), so a short street between them clears on one green.
    for (let i = 0; i < this.signals.length; i++) {
      for (let j = 0; j < i; j++) {
        if (Math.hypot(this.signals[i].x - this.signals[j].x, this.signals[i].z - this.signals[j].z) < 70) {
          this.signals[i].offset = this.signals[j].offset;
          break;
        }
      }
    }
    // Spatial index of access edges (for joining lots to the network).
    this.edges.forEach((e, i) => {
      if (!e.access) return;
      for (let k = 0; k + 1 < e.pts.length; k++) {
        const p = e.pts[k];
        const q = e.pts[k + 1];
        for (let x = Math.floor((Math.min(p.x, q.x) - 20) / 40); x <= Math.floor((Math.max(p.x, q.x) + 20) / 40); x++) {
          for (let z = Math.floor((Math.min(p.z, q.z) - 20) / 40); z <= Math.floor((Math.max(p.z, q.z) + 20) / 40); z++) {
            const key = `${x},${z}`;
            const list = this.edgeHash.get(key);
            if (list) list.push(i);
            else this.edgeHash.set(key, [i]);
          }
        }
      }
    });
  }

  /** Nearest access edge to (x, z) within maxD: edge, arc position, distance. */
  private nearestEdge(x: number, z: number, maxD: number): { e: number; s: number; d: number } | null {
    const list = this.edgeHash.get(`${Math.floor(x / 40)},${Math.floor(z / 40)}`);
    if (!list) return null;
    let best: { e: number; s: number; d: number } | null = null;
    for (const i of list) {
      const e = this.edges[i];
      for (let k = 0; k + 1 < e.pts.length; k++) {
        const p = e.pts[k];
        const q = e.pts[k + 1];
        const dx = q.x - p.x;
        const dz = q.z - p.z;
        const L2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((x - p.x) * dx + (z - p.z) * dz) / L2));
        const d = Math.hypot(x - p.x - dx * t, z - p.z - dz * t);
        if (d < maxD && (!best || d < best.d)) best = { e: i, s: e.cum[k] + Math.sqrt(L2) * t, d };
      }
    }
    return best;
  }

  /** Point and unit tangent on an edge's centreline at arc position s. */
  private edgeAt(e: GEdge, s: number): { x: number; y: number; z: number; tx: number; tz: number } {
    s = Math.max(0, Math.min(e.len, s));
    let k = 1;
    while (k < e.cum.length - 1 && e.cum[k] < s) k++;
    const p = e.pts[k - 1];
    const q = e.pts[k];
    const L = e.cum[k] - e.cum[k - 1] || 1;
    const f = (s - e.cum[k - 1]) / L;
    return { x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f, z: p.z + (q.z - p.z) * f, tx: (q.x - p.x) / L, tz: (q.z - p.z) / L };
  }

  private laneOff(e: GEdge): number {
    if (e.oneway) return 0;
    return e.hw >= 6 ? e.hw * 0.72 : Math.max(1.35, e.hw * 0.5);
  }

  /** Lane point at arc s travelling with sign dir (+1 a->b, -1 b->a): offset to the right of travel. */
  private laneAt(e: GEdge, s: number, dir: number): { x: number; y: number; z: number; dx: number; dz: number } {
    const p = this.edgeAt(e, s);
    const dx = p.tx * dir;
    const dz = p.tz * dir;
    const o = this.laneOff(e);
    return { x: p.x - dz * o, y: p.y, z: p.z + dx * o, dx, dz };
  }

  private trim(n: number): number {
    const N = this.nodes[n];
    return N.edges.length >= 3 ? N.r + 0.6 : N.edges.length === 2 ? 2.5 : 0;
  }

  // ================================================================ spots: homes and car-park stalls

  private buildSpots(layout: CityLayout, chunks: CityChunks): void {
    const reach = this.mainComponent();
    const v = new THREE.Vector3();
    const world = (lot: CityLot, x: number, z: number) => v.set(x, 0, z).applyMatrix4(lot.matrix).clone();
    const dirW = (lot: CityLot, dx: number, dz: number): P2 => {
      const a = world(lot, 0, 0);
      const b = world(lot, dx, dz);
      const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      return [(b.x - a.x) / l, (b.z - a.z) / l];
    };
    const spotOf = (lot: CityLot, x: number, z: number, f: P2, y: number): Spot | null => {
      const m = world(lot, x, -1.6);
      const ne = this.nearestEdge(m.x, m.z, 16);
      if (!ne || !reach.has(this.edges[ne.e].a)) return null;
      const e = this.edges[ne.e];
      if (ne.s < 9 || ne.s > e.len - 9) return null; // too close to a junction to pull in and out
      const p = world(lot, x, z);
      return { x: p.x, y, z: p.z, f, mx: m.x, mz: m.z, out: dirW(lot, 0, -1), e: ne.e, s: ne.s };
    };
    const cars: { spot: Spot; color: string; type: number }[] = [];
    layout.lots.forEach((lot, li) => {
      const k = lot.plan.kind;
      const home = k === 'house' || k === 'row';
      const dest = k === 'retail' || k === 'civic' || k === 'hotel' || k === 'worship';
      if (!home && !dest) return;
      if (lot.site < 0) return;
      const model: HouseModel = chunks.ensureModel(li);
      const ly = lot.matrix.elements[13];
      if (home) {
        // Driveway cars: they become the moving cars (taken out of the lot's model).
        for (let i = model.props.length - 1; i >= 0; i--) {
          const p = model.props[i];
          if (p.kind !== 'car' || p.y > 0.5) continue;
          const f = dirW(lot, -Math.sin(p.rot), -Math.cos(p.rot));
          const spot = spotOf(lot, p.x, p.z, f, ly + p.y);
          if (!spot) continue;
          cars.push({ spot, color: p.color, type: toyTypeOf(carType(p), p.color) });
          model.props.splice(i, 1);
        }
      } else {
        // Car parks reachable straight from the street: free stalls in the front row.
        const masses = model.masses.map((m) => m.rect);
        const trees = model.streetTreeXs ?? [];
        for (const pl of model.parkingLots ?? []) {
          const row = pl.rows[0];
          if (!row || row.z0 > 14) continue;
          const zc = (row.z0 + row.z1) / 2;
          for (let x = pl.rect.x0 + pl.stallWidth / 2 + 0.3; x < pl.rect.x1 - pl.stallWidth / 2; x += pl.stallWidth) {
            // Keep about half the front row free for visitors (a parked prop there is cleared away).
            const taken = model.props.findIndex((p) => p.kind === 'car' && Math.abs(p.x - x) < 1.2 && Math.abs(p.z - zc) < 2);
            if (taken >= 0 && this.rand() < 0.45) continue;
            if (masses.some((r) => r.x0 < x + 1.3 && r.x1 > x - 1.3 && r.z0 < row.z0 && r.z1 > -0.5)) continue;
            if (trees.some((tx) => Math.abs(tx - x) < 2.2)) continue;
            if (model.props.some((p) => p.kind !== 'car' && Math.abs(p.x - x) < 1.4 && p.z > -3.5 && p.z < row.z1)) continue;
            const spot = spotOf(lot, x, zc, dirW(lot, 0, 1), ly + 0.05);
            if (!spot) continue;
            if (taken >= 0) model.props.splice(taken, 1);
            this.stalls.push({ spot, used: false });
          }
        }
      }
    });
    // Each car starts at home, waiting a little before its first trip (staggered).
    const perType = new Map<number, number>();
    for (const c of cars) {
      const slot = perType.get(c.type) ?? 0;
      perType.set(c.type, slot + 1);
      const d = TOY_CARS[c.type];
      this.cars.push({
        role: 'car', stops: [], stopIdx: 0, type: c.type, slot, color: paint(c.color), home: c.spot, dest: null, stall: -1, state: 'home', goingHome: false,
        timer: this.rand() < 0.4 ? this.rand() * 2 : 4 + this.rand() * 40, path: null, s: 0, v: 0, i: 0, ev: 0, grantUntil: -1, stuckT: 0, drawn: false,
        x: c.spot.x, y: c.spot.y, z: c.spot.z, hx: c.spot.f[0], hz: c.spot.f[1], wheel: 0, halfLen: (d.zr - d.zf) / 2, waitNode: -1,
      });
    }
  }

  /**
   * The motorway in the road graph: one lane each way (one-way edges on the right-hand lanes), the
   * cloverleaf's eight ramps (one-way, exits leaving the lane 50 m before the ramp, entries joining it
   * 50 m after), and the crossroad over it (split where the ramps meet it). Marks where the carriageways
   * come onto and leave the map (visitors arrive and go there).
   */
  private motorwayGraph(mw: Motorway, map: TerrainMap, addEdge: (pts: { x: number; y: number; z: number }[], hw: number, speed: number, access: boolean, oneway?: boolean) => void): void {
    type XYZ = { x: number; y: number; z: number };
    const LANE = 11; // the right-hand lane's centre (lane lines at 2, 5.6, 9.2, 12.8 m from the median)
    const P = mw.pts;
    const ic = mw.interchange;
    const tangent = (i: number): P2 => {
      const a = P[Math.max(0, i - 1)];
      const b = P[Math.min(P.length - 1, i + 1)];
      const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      return [(b.x - a.x) / l, (b.z - a.z) / l];
    };
    // Right of travel along the points is (-tz, tx).
    const fwd: XYZ[] = P.map((p, i) => {
      const t = tangent(i);
      return { x: p.x - t[1] * LANE, y: p.y, z: p.z + t[0] * LANE };
    });
    const bwd: XYZ[] = P.map((p, i) => {
      const t = tangent(i);
      return { x: p.x + t[1] * LANE, y: p.y, z: p.z - t[0] * LANE };
    }).reverse();
    const arc = (pts: XYZ[]) => {
      const c = [0];
      for (let i = 1; i < pts.length; i++) c.push(c[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
      return c;
    };
    const at = (pts: XYZ[], cum: number[], s: number): XYZ => {
      let k = 1;
      while (k < cum.length - 1 && cum[k] < s) k++;
      const f = Math.max(0, Math.min(1, (s - cum[k - 1]) / (cum[k] - cum[k - 1] || 1)));
      const a = pts[k - 1];
      const b = pts[k];
      return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f };
    };
    const project = (pts: XYZ[], cum: number[], x: number, z: number): number => {
      let best = 0;
      let bd = Infinity;
      for (let k = 0; k + 1 < pts.length; k++) {
        const a = pts[k];
        const b = pts[k + 1];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const L2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / L2));
        const d = Math.hypot(x - a.x - dx * t, z - a.z - dz * t);
        if (d < bd) {
          bd = d;
          best = cum[k] + Math.sqrt(L2) * t;
        }
      }
      return best;
    };
    /** Cut a polyline at arc positions; neighbouring pieces share the cut point. */
    const cut = (pts: XYZ[], cum: number[], cuts: number[]): XYZ[][] => {
      const cs = [...new Set(cuts.map((c) => Math.round(c * 100) / 100))].filter((c) => c > 1 && c < cum[cum.length - 1] - 1).sort((a, b) => a - b);
      const out: XYZ[][] = [];
      let cur: XYZ[] = [pts[0]];
      let k = 1;
      for (const c of cs) {
        while (k < pts.length && cum[k] < c) cur.push(pts[k++]);
        const q = at(pts, cum, c);
        cur.push(q);
        out.push(cur);
        cur = [q];
      }
      while (k < pts.length) cur.push(pts[k++]);
      out.push(cur);
      return out.filter((o) => o.length >= 2);
    };
    const lanes = { f: { pts: fwd, cum: arc(fwd), cuts: [] as number[] }, b: { pts: bwd, cum: arc(bwd), cuts: [] as number[] } };
    const cross: XYZ[] = ic.cross.map((p) => ({ x: p.x, y: p.y, z: p.z }));
    const crossCum = arc(cross);
    const crossCuts: number[] = [];
    const ramps: XYZ[][] = [];
    for (const r of ic.ramps) {
      if (r.length < 3) continue;
      const M = r[0];
      const C = r[r.length - 1];
      let i0 = 0;
      let bd = Infinity;
      P.forEach((p, i) => {
        const d = Math.hypot(p.x - M.x, p.z - M.z);
        if (d < bd) {
          bd = d;
          i0 = i;
        }
      });
      const t = tangent(i0);
      const side = -(M.x - P[i0].x) * t[1] + (M.z - P[i0].z) * t[0];
      const L = side > 0 ? lanes.f : lanes.b;
      const travel: P2 = side > 0 ? t : [-t[0], -t[1]];
      const tr = [r[1].x - r[0].x, r[1].z - r[0].z];
      const exit = travel[0] * tr[0] + travel[1] * tr[1] > 0;
      const sM = project(L.pts, L.cum, M.x, M.z);
      const sA = exit ? sM - 50 : sM + 50;
      L.cuts.push(sA);
      const A = at(L.pts, L.cum, Math.round(sA * 100) / 100);
      const sC = Math.round(project(cross, crossCum, C.x, C.z) * 100) / 100;
      crossCuts.push(sC);
      const B = at(cross, crossCum, sC);
      const body = r.map((p) => ({ x: p.x, y: p.y, z: p.z }));
      ramps.push(exit ? [A, ...body, B] : [B, ...body.reverse(), A]);
    }
    for (const L of [lanes.f, lanes.b]) for (const piece of cut(L.pts, L.cum, L.cuts)) addEdge(piece, 1.9, 26, false, true);
    for (const piece of cut(cross, crossCum, crossCuts)) addEdge(piece, MW.crossHw, 13, false);
    for (const r of ramps) addEdge(r, MW.rampHw, 12, false, true);
    // Where each carriageway comes onto the map and leaves it.
    const inside = (p: XYZ) => Math.abs(p.x) < map.size / 2 - 60 && Math.abs(p.z) < map.size / 2 - 60;
    for (const L of [lanes.f, lanes.b]) {
      const first = L.pts.findIndex(inside);
      let last = -1;
      L.pts.forEach((p, i) => inside(p) && (last = i));
      if (first < 0 || last - first < 20) continue;
      const a = L.pts[first + 2];
      const b = L.pts[last - 2];
      this.mwMarks.push({ x: a.x, z: a.z, sink: false }, { x: b.x, z: b.z, sink: true });
    }
  }

  /**
   * The working vehicles and the visitors: buses round rings of stops in the city and out to each town;
   * delivery trucks from depots in the industrial and port districts to shop fronts; visitors who come in
   * off the motorway (through traffic, or a stop in town and back out).
   */
  private buildFleet(layout: CityLayout, chunks: CityChunks, map: TerrainMap): void {
    const reach = this.mainComponent();
    const types = new Map<number, number>();
    for (const c of this.cars) types.set(c.type, Math.max(types.get(c.type) ?? 0, c.slot + 1));
    const kerb = (ei: number, s: number, dir: 1 | -1): Spot => {
      const L = this.laneAt(this.edges[ei], s, dir);
      return { x: L.x, y: L.y, z: L.z, f: [L.dx, L.dz], mx: L.x, mz: L.z, out: [L.dx, L.dz], e: ei, s, kerb: true, dir };
    };
    const add = (role: Car['role'], type: number, color: string, home: Spot, state: Car['state'], timer: number, stops: Spot[] = [], stopIdx = 0) => {
      const slot = types.get(type) ?? 0;
      types.set(type, slot + 1);
      const d = TOY_CARS[type];
      const at = stops.length ? stops[stopIdx % stops.length] : home;
      this.cars.push({
        role, stops, stopIdx, type, slot, color: paint(color), home, dest: stops.length ? at : null, stall: -1, state, goingHome: false, timer, path: null, s: 0, v: 0, i: 0, ev: 0,
        grantUntil: -1, stuckT: 0, drawn: false, x: at.x, y: at.y, z: at.z, hx: at.f[0], hz: at.f[1], wheel: 0, halfLen: (d.zr - d.zf) / 2, waitNode: -1,
      });
    };
    // ---- Buses.
    const arterials = this.edges.map((e, i) => ({ e, i })).filter(({ e }) => !e.oneway && e.access && e.hw >= 4.5 && e.len >= 60 && reach.has(e.a));
    const used = new Set<number>();
    const stopNear = (x: number, z: number, maxD: number, along?: P2): Spot | null => {
      let best: { i: number; d: number } | null = null;
      for (const { e, i } of arterials) {
        if (used.has(i)) continue;
        const m = this.edgeAt(e, e.len / 2);
        const d = Math.hypot(m.x - x, m.z - z);
        if (d < maxD && (!best || d < best.d)) best = { i, d };
      }
      if (!best) return null;
      used.add(best.i);
      const e = this.edges[best.i];
      const m = this.edgeAt(e, e.len / 2);
      const dir: 1 | -1 = along ? (m.tx * along[0] + m.tz * along[1] >= 0 ? 1 : -1) : this.rand() < 0.5 ? 1 : -1;
      return kerb(best.i, e.len / 2, dir);
    };
    const city = map.sites.find((st) => st.kind === 'city');
    const routes: { stops: Spot[]; color: string; buses: number }[] = [];
    if (city) {
      for (const [rho, color, buses] of [[0.33, '#e8352c', 3], [0.66, '#2f7de1', 3]] as const) {
        const stops: Spot[] = [];
        const a0 = this.rand() * Math.PI * 2;
        for (let k = 0; k < 9; k++) {
          const a = a0 + (k / 9) * Math.PI * 2;
          const stop = stopNear(city.x + Math.cos(a) * rho * city.r, city.z + Math.sin(a) * rho * city.r, rho * city.r * 0.4, [-Math.sin(a), Math.cos(a)]);
          if (stop) stops.push(stop);
        }
        if (stops.length >= 4) routes.push({ stops, color, buses });
      }
      for (const t of map.sites.filter((st) => st.kind === 'town')) {
        const a = stopNear(city.x, city.z, city.r * 0.3);
        const b = stopNear(t.x, t.z, t.r * 0.6);
        if (a && b) routes.push({ stops: [a, b], color: '#2fbf4f', buses: 1 });
      }
    }
    for (const r of routes) {
      for (let k = 0; k < r.buses; k++) add('bus', TOY_BUS, r.color, r.stops[0], 'away', 2 + this.rand() * 10, r.stops, Math.floor((k * r.stops.length) / r.buses));
      for (const st of r.stops) this.shelter(st);
    }
    // ---- Delivery trucks: a depot yard each (clear ground behind the gate), shop fronts to call at.
    const v = new THREE.Vector3();
    const world = (lot: CityLot, x: number, z: number) => v.set(x, 0, z).applyMatrix4(lot.matrix).clone();
    const dirW = (lot: CityLot, dx: number, dz: number): P2 => {
      const a = world(lot, 0, 0);
      const b = world(lot, dx, dz);
      const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      return [(b.x - a.x) / l, (b.z - a.z) / l];
    };
    const FIRMS = ['#e8352c', '#2f7de1', '#2fbf4f', '#f5c21b', '#ff8a1f', '#9b4dd6'];
    let depots = 0;
    layout.lots.forEach((lot, li) => {
      if (lot.site < 0) return;
      const w = lot.plan.w;
      const k = lot.plan.kind;
      if (k === 'retail') {
        // A delivery stop in the lane in front of the shop.
        const f = world(lot, w / 2, -1.6);
        const ne = this.nearestEdge(f.x, f.z, 16);
        if (!ne) return;
        const e = this.edges[ne.e];
        if (!reach.has(e.a) || ne.s < this.trimOn(e, e.a) + 10 || ne.s > e.len - this.trimOn(e, e.b) - 10) return;
        const m = this.edgeAt(e, ne.s);
        const side = -(f.x - m.x) * m.tz + (f.z - m.z) * m.tx;
        this.shops.push(kerb(ne.e, ne.s, side > 0 ? 1 : -1));
        return;
      }
      if (depots >= 14 || (k !== 'industrial' && lot.district !== 'port') || this.rand() > 0.35) return;
      const model: HouseModel = chunks.ensureModel(li);
      const ly = lot.matrix.elements[13];
      for (const x of [w * 0.5, w * 0.3, w * 0.7]) {
        if (x < 3 || x > w - 3) continue;
        if (model.masses.some((m) => m.rect.x0 < x + 2.4 && m.rect.x1 > x - 2.4 && m.rect.z0 < 15 && m.rect.z1 > -0.5)) continue;
        if (model.props.some((p) => Math.abs(p.x - x) < 2.6 && p.z > -3 && p.z < 15)) continue;
        const mth = world(lot, x, -1.6);
        const ne = this.nearestEdge(mth.x, mth.z, 16);
        if (!ne || !reach.has(this.edges[ne.e].a)) continue;
        const e = this.edges[ne.e];
        if (ne.s < 10 || ne.s > e.len - 10) continue;
        const p = world(lot, x, 9.5);
        const spot: Spot = { x: p.x, y: ly + 0.05, z: p.z, f: dirW(lot, 0, -1), mx: mth.x, mz: mth.z, out: dirW(lot, 0, -1), e: ne.e, s: ne.s };
        add('truck', TOY_TRUCK, FIRMS[depots % FIRMS.length], spot, 'home', 3 + this.rand() * 60);
        depots++;
        break;
      }
    });
    // ---- Visitors off the motorway.
    for (const mk of this.mwMarks) {
      let best: { e: number; s: number; d: number } | null = null;
      this.edges.forEach((e, ei) => {
        if (!e.oneway || e.access) return;
        for (let k = 0; k + 1 < e.pts.length; k++) {
          const a = e.pts[k];
          const d = Math.hypot(a.x - mk.x, a.z - mk.z);
          if (!best || d < best.d) best = { e: ei, s: e.cum[k], d };
        }
      });
      if (!best) continue;
      const b = best as { e: number; s: number; d: number };
      const e = this.edges[b.e];
      const sp = kerb(b.e, Math.max(5, Math.min(e.len - 5, b.s)), 1);
      (mk.sink ? this.sinks : this.sources).push(sp);
    }
    if (this.sources.length && this.sinks.length) {
      for (let k = 0; k < 40; k++) {
        const r = this.rand();
        const type = r < 0.14 ? TOY_TRUCK : r < 0.19 ? TOY_BUS : Math.floor(this.rand() * 6);
        const color = type === TOY_BUS ? '#f4f4f2' : TOY_COLORS[Math.floor(this.rand() * TOY_COLORS.length)];
        add('visitor', type, color, this.sources[k % this.sources.length], 'home', this.rand() * 50);
      }
    }
  }

  /** A bus shelter on the sidewalk beside a stop: back wall, roof, bench and the stop's sign. */
  private shelter(st: Spot): void {
    const e = this.edges[st.e];
    const L = this.laneAt(e, st.s, st.dir ?? 1);
    const out = e.hw + 2.1; // from the centreline to the sidewalk's middle
    const rx = -L.dz;
    const rz = L.dx;
    const p = this.edgeAt(e, st.s);
    const x = p.x + rx * out;
    const z = p.z + rz * out;
    // Local frame: +z towards the road.
    const F = new LocalFrame(this.shelters, x, p.y + 0.15, z, Math.atan2(-rx, -rz));
    const GLASS = col('#9fc3d6');
    const FRAME = col('#3f5f7a');
    F.box('solid', -2.2, 0, -0.75, 2.2, 0.08, 0.75, col('#b9b5ab'));
    for (const sx of [-2.1, 2.1]) F.box('solid', sx - 0.06, 0, -0.7, sx + 0.06, 2.5, -0.58, FRAME);
    F.box('glass', -2.1, 0.15, -0.7, 2.1, 2.35, -0.64, GLASS);
    F.box('solid', -2.3, 2.5, -0.85, 2.3, 2.62, 0.8, FRAME);
    F.box('solid', -1.4, 0.45, -0.55, 1.4, 0.55, -0.2, col('#8a6a48'));
    // The stop's flag on a pole at the kerb end.
    F.box('solid', 2.5, 0, 0.45, 2.58, 2.9, 0.53, col('#5d6166'));
    F.box('lamp', 2.3, 2.35, 0.43, 2.78, 2.85, 0.55, col('#e8352c'));
    this.busStops.push(new THREE.Vector3(x, p.y, z));
  }

  /** Nodes in the largest connected part of the network. */
  private mainComponent(): Set<number> {
    const comp = new Int32Array(this.nodes.length).fill(-1);
    let best = -1;
    let bestN = 0;
    let c = 0;
    for (let i = 0; i < this.nodes.length; i++) {
      if (comp[i] >= 0) continue;
      const stack = [i];
      comp[i] = c;
      let n = 0;
      while (stack.length) {
        const k = stack.pop()!;
        n++;
        for (const e of this.nodes[k].edges) {
          const E = this.edges[e];
          const o = E.a === k ? E.b : E.a;
          if (comp[o] < 0) {
            comp[o] = c;
            stack.push(o);
          }
        }
      }
      if (n > bestN) {
        bestN = n;
        best = c;
      }
      c++;
    }
    const out = new Set<number>();
    comp.forEach((v, i) => v === best && out.add(i));
    return out;
  }

  // ================================================================ routing

  /** Fastest node route from an edge position to another (Dijkstra by travel time). */
  private route(from: Spot, to: Spot): { first: number; nodes: number[]; edges: number[]; last: number } | 'direct' | null {
    const E0 = this.edges[from.e];
    const E1 = this.edges[to.e];
    if (from.e === to.e) {
      // Along the same street, unless that's the wrong way for a one-way road or a stop's direction.
      const need = to.s >= from.s ? 1 : -1;
      if (!((E0.oneway && need < 0) || (from.dir && from.dir !== need) || (to.dir && to.dir !== need))) return 'direct';
    }
    const N = this.nodes.length;
    const dist = new Float64Array(N).fill(Infinity);
    const prev = new Int32Array(N).fill(-1);
    const prevE = new Int32Array(N).fill(-1);
    const heap: [number, number][] = [];
    const push = (n: number, d: number) => {
      heap.push([d, n]);
      let i = heap.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heap[p][0] <= heap[i][0]) break;
        [heap[p], heap[i]] = [heap[i], heap[p]];
        i = p;
      }
    };
    const pop = () => {
      const top = heap[0];
      const last = heap.pop()!;
      if (heap.length) {
        heap[0] = last;
        let i = 0;
        for (;;) {
          const l = 2 * i + 1;
          const r = l + 1;
          let m = i;
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
          if (m === i) break;
          [heap[m], heap[i]] = [heap[i], heap[m]];
          i = m;
        }
      }
      return top;
    };
    // Off the start edge towards either end (only forwards on a one-way road or from a stop).
    const fd = E0.oneway ? 1 : (from.dir ?? 0);
    if (fd <= 0) {
      dist[E0.a] = from.s / E0.speed;
      push(E0.a, dist[E0.a]);
    }
    if (fd >= 0) {
      dist[E0.b] = (E0.len - from.s) / E0.speed;
      push(E0.b, dist[E0.b]);
    }
    while (heap.length) {
      const [d, n] = pop();
      if (d > dist[n]) continue;
      // The way the car arrives at n (along the edge it came by, or the start edge).
      const inE = prevE[n] >= 0 ? prevE[n] : from.e;
      const inD = this.dirFrom(inE, n);
      for (const ei of this.nodes[n].edges) {
        if (ei === from.e) continue;
        // No U-turns (back the way it came, or down a parallel road).
        const outD = this.dirFrom(ei, n);
        if (-inD[0] * outD[0] - inD[1] * outD[1] < -0.6) continue;
        const e = this.edges[ei];
        if (e.oneway && e.a !== n) continue;
        const o = e.a === n ? e.b : e.a;
        // Junction turns cost a little (so routes prefer going straight on).
        const nd = d + e.len / e.speed + (this.nodes[n].edges.length >= 3 ? 3 : 0);
        if (nd < dist[o]) {
          dist[o] = nd;
          prev[o] = n;
          prevE[o] = ei;
          push(o, nd);
        }
      }
    }
    const td = E1.oneway ? 1 : (to.dir ?? 0);
    const ca = td >= 0 ? dist[E1.a] + to.s / E1.speed : Infinity;
    const cb = td <= 0 ? dist[E1.b] + (E1.len - to.s) / E1.speed : Infinity;
    if (!Number.isFinite(ca) && !Number.isFinite(cb)) return null;
    const last = ca <= cb ? E1.a : E1.b;
    const nodes: number[] = [];
    const edges: number[] = [];
    for (let n = last; n >= 0; n = prev[n]) {
      nodes.push(n);
      if (prevE[n] >= 0) edges.push(prevE[n]);
      if (prev[n] < 0) break;
    }
    nodes.reverse();
    edges.reverse();
    return { first: nodes[0], nodes, edges, last };
  }

  /** Unit direction from node n into edge e. */
  private dirFrom(ei: number, n: number): P2 {
    const e = this.edges[ei];
    const atA = e.a === n;
    const p = atA ? e.pts[0] : e.pts[e.pts.length - 1];
    const q = atA ? e.pts[Math.min(1, e.pts.length - 1)] : e.pts[Math.max(0, e.pts.length - 2)];
    const l = Math.hypot(q.x - p.x, q.z - p.z) || 1;
    return [(q.x - p.x) / l, (q.z - p.z) / l];
  }

  // ================================================================ paths

  /** Build the full path for a trip from one spot to another (null if unreachable). */
  private tripPath(from: Spot, to: Spot): Path | null {
    const r = this.route(from, to);
    if (!r) return null;
    const pts: PPt[] = [];
    const events: JEvent[] = [];
    let run = 0;
    const add = (x: number, y: number, z: number, v: number, rev = false) => {
      const l = pts[pts.length - 1];
      if (l && Math.hypot(l.x - x, l.z - z) < 0.05) {
        l.v = Math.min(l.v, v);
        return;
      }
      if (l) run += Math.hypot(l.x - x, l.z - z);
      pts.push({ x, y, z, v, rev });
    };
    const E0 = this.edges[from.e];
    const E1 = this.edges[to.e];
    // Travel directions on the first and last edges.
    let d0: number;
    let d1: number;
    if (r === 'direct') {
      d0 = d1 = to.s >= from.s ? 1 : -1;
    } else {
      d0 = r.first === E0.b ? 1 : -1;
      d1 = r.last === E1.a ? 1 : -1;
    }
    // ---- out of the lot onto the lane (or straight off from a stop in the lane)
    let sCur: number;
    if (from.kerb) {
      const S = this.laneAt(E0, from.s, d0);
      add(S.x, S.y, S.z, 4);
      sCur = from.s;
    } else {
      const sJoin = this.clampS(E0, from.s + d0 * 4, d0);
      const faceRoad = from.f[0] * from.out[0] + from.f[1] * from.out[1] > 0;
      add(from.x, from.y, from.z, 3, !faceRoad);
      add(from.mx, from.y, from.mz, 3, !faceRoad);
      if (faceRoad) {
        const J = this.laneAt(E0, sJoin, d0);
        this.bez(add, from.mx, from.y, from.mz, from.out, J.x, J.y, J.z, [J.dx, J.dz], 4, false);
      } else {
        // Reverse out, swinging the tail the opposite way to travel, then drive off.
        const sR = this.clampS(E0, from.s - d0 * 3, d0);
        const R = this.laneAt(E0, sR, d0);
        this.bez(add, from.mx, from.y, from.mz, from.out, R.x, R.y, R.z, [-R.dx, -R.dz], 2.5, true);
      }
      sCur = faceRoad ? sJoin : this.clampS(E0, from.s - d0 * 3, d0);
    }
    // ---- along the lanes
    const laneRun = (e: GEdge, s0: number, s1: number, dir: number) => {
      const steps = Math.max(1, Math.ceil(Math.abs(s1 - s0) / 4));
      for (let k = 0; k <= steps; k++) {
        const s = s0 + ((s1 - s0) * k) / steps;
        const p = this.laneAt(e, s, dir);
        add(p.x, p.y, p.z, e.speed);
      }
    };
    const endOf = (e: GEdge, n: number) => (n === e.b ? e.len - this.trimOn(e, n) : this.trimOn(e, n));
    if (r === 'direct') {
      // Same street: straight along to the destination.
    } else {
      let e = E0;
      let dir = d0;
      for (let k = 0; k < r.nodes.length; k++) {
        const n = r.nodes[k];
        const sEnd = endOf(e, n);
        if ((sEnd - sCur) * dir > 0) laneRun(e, sCur, sEnd, dir);
        const A = this.laneAt(e, sEnd, dir);
        const ne = k < r.edges.length ? this.edges[r.edges[k]] : E1;
        const ndir = n === ne.a ? 1 : -1;
        const sStart = n === ne.a ? this.trimOn(ne, n) : ne.len - this.trimOn(ne, n);
        const B = this.laneAt(ne, sStart, ndir);
        const N = this.nodes[n];
        const turn = A.dx * B.dx + A.dz * B.dz;
        const vTurn = turn > 0.8 ? Math.min(e.speed, ne.speed) : turn > -0.2 ? 5.5 : 4;
        const s0 = run;
        const curve: P2[] = [];
        this.bez((x, y, z, v) => {
          add(x, y, z, v);
          curve.push([x, z]);
        }, A.x, A.y, A.z, [A.dx, A.dz], B.x, B.y, B.z, [B.dx, B.dz], vTurn, false);
        if (N.edges.length >= 3) {
          let group: 0 | 1 | -1 = -1;
          if (N.sig >= 0) {
            const sg = this.signals[N.sig];
            if (sg.incident.length) group = signalGroup(sg.incident, [-A.dx, -A.dz]);
          }
          events.push({ node: n, s0: s0 - 1.5, s1: run, curve, group });
        }
        e = ne;
        dir = ndir;
        sCur = sStart;
      }
    }
    // ---- into the destination (or along to a stop in the lane)
    const faceIn = to.f[0] * to.out[0] + to.f[1] * to.out[1] < 0;
    if (to.kerb) {
      if ((to.s - sCur) * d1 > 0) laneRun(E1, sCur, to.s, d1);
      else {
        const K = this.laneAt(E1, to.s, d1);
        add(K.x, K.y, K.z, 3);
      }
    } else if (faceIn) {
      const sL = this.clampS(E1, to.s - d1 * 6, d1);
      if ((sL - sCur) * d1 > 0) laneRun(E1, sCur, sL, d1);
      const L1 = this.laneAt(E1, sL, d1);
      this.bez(add, L1.x, L1.y, L1.z, [L1.dx, L1.dz], to.mx, to.y, to.mz, [-to.out[0], -to.out[1]], 3.5, false);
      add(to.x, to.y, to.z, 2.5);
    } else {
      // Drive past, then reverse in so the car ends facing the street as it was.
      const sK = this.clampS(E1, to.s + d1 * 4, d1);
      if ((sK - sCur) * d1 > 0) laneRun(E1, sCur, sK, d1);
      const K = this.laneAt(E1, sK, d1);
      this.bez(add, K.x, K.y, K.z, [-K.dx, -K.dz], to.mx, to.y, to.mz, [-to.out[0], -to.out[1]], 2.5, true);
      add(to.x, to.y, to.z, 2, true);
    }
    // Reversing flags: a point's flag is for the step after it; reversing steps run slowly.
    for (let i = 0; i + 1 < pts.length; i++) if (pts[i + 1].rev) pts[i].rev = true;
    if (pts.length > 1) pts[pts.length - 1].rev = pts[pts.length - 2].rev;
    const dense = this.densify(pts, 1.5);
    const cum = [0];
    for (let i = 1; i < dense.length; i++) cum.push(cum[i - 1] + Math.hypot(dense[i].x - dense[i - 1].x, dense[i].z - dense[i - 1].z));
    return { pts: dense, cum, events, kerbStart: !!from.kerb };
  }

  private trimOn(e: GEdge, n: number): number {
    return Math.min(this.trim(n), e.len * 0.45);
  }

  /** Keep an access position on its edge and away from the junction discs at its ends. */
  private clampS(e: GEdge, s: number, _dir: number): number {
    const lo = Math.min(this.trimOn(e, e.a) + 0.5, e.len / 2);
    const hi = Math.max(e.len - this.trimOn(e, e.b) - 0.5, e.len / 2);
    return Math.max(lo, Math.min(hi, s));
  }

  /** Cubic curve from A (heading dA) to B (heading dB): `dA`/`dB` are the way the car points along the curve's direction of motion. */
  private bez(add: (x: number, y: number, z: number, v: number, rev?: boolean) => void, ax: number, ay: number, az: number, dA: P2, bx: number, by: number, bz: number, dB: P2, v: number, rev: boolean): void {
    const L = Math.hypot(bx - ax, bz - az);
    const k = L * 0.42;
    const p1: P2 = [ax + dA[0] * k, az + dA[1] * k];
    const p2: P2 = [bx - dB[0] * k, bz - dB[1] * k];
    const n = Math.max(3, Math.ceil(L / 1.5));
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const u = 1 - t;
      const x = u * u * u * ax + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * bx;
      const z = u * u * u * az + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * bz;
      add(x, ay + (by - ay) * t, z, v, rev);
    }
  }

  private densify(p: PPt[], step: number): PPt[] {
    const out: PPt[] = [p[0]];
    for (let i = 0; i + 1 < p.length; i++) {
      const a = p[i];
      const b = p[i + 1];
      const L = Math.hypot(b.x - a.x, b.z - a.z);
      const n = Math.max(1, Math.ceil(L / step));
      for (let k = 1; k <= n; k++) {
        const t = k / n;
        out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t, v: k < n ? a.v : b.v, rev: a.rev });
      }
    }
    return out;
  }

  // ================================================================ pedestrians: sidewalk loops

  private buildLoops(layout: CityLayout): void {
    const density: Record<string, number> = { cbd: 2.2, inner: 1.7, oldtown: 2.0, markaz: 1.8, townCenter: 1.6, midres: 1.0, port: 0.3, industrial: 0.3, elite: 0.5, suburb: 0.6, town: 0.8, island: 1.0, rural: 0.2 };
    for (const p of layout.pads) {
      if (!p.street) continue;
      const pts = inset(p.pts, 2.2);
      if (!pts || pts.length < 3) continue;
      const cum = [0];
      for (let i = 1; i <= pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i % pts.length][0] - pts[i - 1][0], pts[i % pts.length][1] - pts[i - 1][1]));
      const len = cum[cum.length - 1];
      if (len < 40) continue;
      // A walk that strays onto a road (a block outline overlapping a street) is no walk at all.
      let onRoad = false;
      for (let i = 0; i < pts.length && !onRoad; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % pts.length];
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        for (let d = 0; d < L && !onRoad; d += 3) {
          const x = a[0] + ((b[0] - a[0]) * d) / L;
          const z = a[1] + ((b[1] - a[1]) * d) / L;
          const ne = this.nearestEdge(x, z, 14);
          if (ne && ne.d < this.edges[ne.e].hw + 0.6) onRoad = true;
        }
      }
      if (onRoad) continue;
      this.loops.push({ pts, cum, len, y: p.top + 0.01, cross: pts.map(() => null), doors: [] });
      // People per loop by district.
      const n = Math.round((len / 140) * (density[p.district ?? 'midres'] ?? 0.8) + this.rand() * 0.6);
      for (let k = 0; k < n && this.peds.length < 1400; k++) this.peds.push(this.newPed(this.loops.length - 1));
    }
    // Crossings: from a block corner to the facing corner of the next block, straight over one street.
    const verts: { l: number; k: number; x: number; z: number }[] = [];
    this.loops.forEach((L, l) => L.pts.forEach(([x, z], k) => verts.push({ l, k, x, z })));
    const hash = new Map<string, number[]>();
    verts.forEach((v, i) => {
      const key = `${Math.floor(v.x / 30)},${Math.floor(v.z / 30)}`;
      const list = hash.get(key);
      if (list) list.push(i);
      else hash.set(key, [i]);
    });
    for (const a of verts) {
      let best: { d: number; b: (typeof verts)[number] } | null = null;
      const cx = Math.floor(a.x / 30);
      const cz = Math.floor(a.z / 30);
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
        for (const bi of hash.get(`${cx + dx},${cz + dz}`) ?? []) {
          const b = verts[bi];
          if (b.l === a.l) continue;
          const d = Math.hypot(b.x - a.x, b.z - a.z);
          if (d < 6 || d > 24 || (best && d >= best.d)) continue;
          // The midpoint must be on a street, and the crossing square to it.
          const ne = this.nearestEdge((a.x + b.x) / 2, (a.z + b.z) / 2, 30);
          if (!ne) continue;
          const e = this.edges[ne.e];
          if (ne.d > e.hw * 0.6) continue;
          const t = this.edgeAt(e, ne.s);
          if (Math.abs(((b.x - a.x) * t.tx + (b.z - a.z) * t.tz) / d) > 0.4) continue;
          best = { d, b };
        }
      }
      if (best) this.loops[a.l].cross[a.k] = { to: best.b.l, k: best.b.k };
    }
  }

  /**
   * Doors people go in and out of: the front doors of shops, offices, flats and houses facing a walk (the
   * ground-floor wall nearest the street), and the station entrances. Each is tied to the walk in front.
   */
  private buildDoors(layout: CityLayout, chunks: CityChunks, map: TerrainMap, metros: { x: number; y: number; z: number }[]): void {
    // Walk segments by grid cell, for the nearest walk to a point.
    const cell = new Map<number, { l: number; k: number }[]>();
    this.loops.forEach((L, l) => {
      for (let k = 0; k < L.pts.length; k++) {
        const a = L.pts[k];
        const b = L.pts[(k + 1) % L.pts.length];
        const x0 = Math.floor(Math.min(a[0], b[0]) / GRID);
        const x1 = Math.floor(Math.max(a[0], b[0]) / GRID);
        const z0 = Math.floor(Math.min(a[1], b[1]) / GRID);
        const z1 = Math.floor(Math.max(a[1], b[1]) / GRID);
        for (let cx = x0; cx <= x1; cx++) for (let cz = z0; cz <= z1; cz++) {
          const key = cx * 100003 + cz;
          const list = cell.get(key);
          if (list) list.push({ l, k });
          else cell.set(key, [{ l, k }]);
        }
      }
    });
    const nearestWalk = (x: number, z: number, maxD: number): { l: number; s: number; d: number; x: number; z: number } | null => {
      let best: { l: number; s: number; d: number; x: number; z: number } | null = null;
      const r = Math.ceil(maxD / GRID);
      const cx0 = Math.floor(x / GRID);
      const cz0 = Math.floor(z / GRID);
      for (let cx = cx0 - r; cx <= cx0 + r; cx++) for (let cz = cz0 - r; cz <= cz0 + r; cz++) {
        for (const { l, k } of cell.get(cx * 100003 + cz) ?? []) {
          const L = this.loops[l];
          const a = L.pts[k];
          const b = L.pts[(k + 1) % L.pts.length];
          const dx = b[0] - a[0];
          const dz = b[1] - a[1];
          const len = Math.hypot(dx, dz) || 1;
          const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (len * len)));
          const px = a[0] + dx * t;
          const pz = a[1] + dz * t;
          const d = Math.hypot(x - px, z - pz);
          if (d < maxD && (!best || d < best.d)) best = { l, s: L.cum[k] + len * t, d, x: px, z: pz };
        }
      }
      return best;
    };
    /** The way from the walk to the door crosses no street. */
    const offRoad = (ax: number, az: number, bx: number, bz: number) => {
      for (let f = 0.2; f < 0.95; f += 0.25) {
        const ne = this.nearestEdge(ax + (bx - ax) * f, az + (bz - az) * f, 20);
        if (ne && ne.d < this.edges[ne.e].hw + 0.6) return false;
      }
      return true;
    };
    const v = new THREE.Vector3();
    const KINDS = new Set(['house', 'row', 'retail', 'civic', 'hotel', 'worship', 'midrise', 'apartment', 'tower']);
    const ENSURED = new Set(['house', 'row', 'retail', 'civic', 'hotel', 'worship']);
    const perLoop = new Map<number, number>();
    layout.lots.forEach((lot, li) => {
      if (lot.site < 0 || !KINDS.has(lot.plan.kind)) return;
      const w = lot.plan.w;
      const f = v.set(w / 2, 0, -0.5).applyMatrix4(lot.matrix);
      const walk = nearestWalk(f.x, f.z, 7);
      if (!walk) return;
      const L = this.loops[walk.l];
      const cap = Math.max(1, Math.floor(L.len / 35));
      if ((perLoop.get(walk.l) ?? 0) >= cap) return;
      // Busy streets: most shops and flats; quiet ones: the odd house.
      const want = ENSURED.has(lot.plan.kind) ? (lot.plan.kind === 'house' ? 0.35 : 0.8) : 0.5;
      if (this.rand() > want) return;
      const model: HouseModel = chunks.ensureModel(li);
      // The ground-floor block nearest the street, round the middle of the frontage.
      let door: { x: number; z: number } | null = null;
      for (const ms of model.masses) {
        if (ms.baseY > 1 || ms.rect.x1 - ms.rect.x0 < 2.4) continue;
        if (door && ms.rect.z0 >= door.z) continue;
        const x = Math.max(ms.rect.x0 + 1, Math.min(ms.rect.x1 - 1, w / 2));
        door = { x, z: ms.rect.z0 };
      }
      if (!door || door.z > 14) return;
      const d = v.set(door.x, 0, door.z - 0.25).applyMatrix4(lot.matrix).clone();
      const at = nearestWalk(d.x, d.z, door.z + 8);
      if (!at || at.l !== walk.l || !offRoad(at.x, at.z, d.x, d.z)) return;
      L.doors.push({ s: at.s, x: d.x, y: lot.matrix.elements[13] + 0.05, z: d.z, station: false });
      perLoop.set(walk.l, (perLoop.get(walk.l) ?? 0) + 1);
    });
    // Stations: from the nearest walk within 40 m.
    const rw = layout.railway;
    if (rw) {
      for (const st of rw.stations) {
        for (const d of stationDoors(rw, st, map)) {
          const at = nearestWalk(d.x + d.out[0] * 2, d.z + d.out[1] * 2, 40);
          if (!at || !offRoad(at.x, at.z, d.x, d.z)) continue;
          this.loops[at.l].doors.push({ s: at.s, x: d.x, y: d.y + 0.05, z: d.z, station: true });
        }
      }
    }
    // Metro entrances on the sidewalk itself.
    for (const m of metros) {
      const at = nearestWalk(m.x, m.z, 6);
      if (at) this.loops[at.l].doors.push({ s: at.s, x: m.x, y: m.y + 0.05, z: m.z, station: true });
    }
    for (const L of this.loops) L.doors.sort((a, b) => a.s - b.s);
  }

  private newPed(loop: number): Ped {
    const L = this.loops[loop];
    const s = this.rand() * L.len;
    return {
      loop, s, dir: this.rand() < 0.5 ? 1 : -1, speed: 1.1 + this.rand() * 0.5, slot: this.peds.length, state: 'walk', lastDoor: -1, timer: 0,
      ax: 0, az: 0, ay: 0, bx: 0, bz: 0, by: 0, t: 0, toLoop: -1, toK: -1, lastK: -1, x: 0, y: L.y, z: 0, hx: 1, hz: 0, phase: this.rand() * 6, moving: true, yieldT: 0, seg: 1, shown: true, ox: 0, oz: 0, hop: 0,
    };
  }

  private loopAt(L: Loop, s: number, hint = 1): { x: number; z: number; tx: number; tz: number; k: number } {
    s = ((s % L.len) + L.len) % L.len;
    // Walk from the hint (people move a little each frame, so this is usually a step or two).
    let k = Math.max(1, Math.min(L.cum.length - 1, hint));
    while (k > 1 && L.cum[k - 1] > s) k--;
    while (k < L.cum.length - 1 && L.cum[k] < s) k++;
    const a = L.pts[k - 1];
    const b = L.pts[k % L.pts.length];
    const seg = L.cum[k] - L.cum[k - 1] || 1;
    const f = (s - L.cum[k - 1]) / seg;
    return { x: a[0] + (b[0] - a[0]) * f, z: a[1] + (b[1] - a[1]) * f, tx: (b[0] - a[0]) / seg, tz: (b[1] - a[1]) / seg, k: k - 1 };
  }

  // ================================================================ meshes

  private buildMeshes(mats: CityMaterials): void {
    const WHITE = col('#ffffff');
    const geoms = (draw: (b: MeshBuilder, L: LocalFrame) => void): Map<BucketName, THREE.BufferGeometry> => {
      const b = new MeshBuilder();
      draw(b, new LocalFrame(b, 0, 0, 0, 0));
      const g = b.build(mats.materials);
      const out = new Map<BucketName, THREE.BufferGeometry>();
      for (const m of g.children as THREE.Mesh[]) out.set(m.name as BucketName, m.geometry);
      return out;
    };
    const inst = (g: THREE.BufferGeometry, m: THREE.Material, n: number, tint: boolean) => {
      const im = new THREE.InstancedMesh(g, m, Math.max(1, n));
      im.count = n;
      im.frustumCulled = false;
      im.castShadow = false;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      if (tint) im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, n) * 3).fill(1), 3);
      this.root.add(im);
      return im;
    };
    // Cars: per type, the body (tinted per car), the trim (glass, bumpers, lamps); wheels shared.
    const counts = new Map<number, number>();
    for (const c of this.cars) counts.set(c.type, (counts.get(c.type) ?? 0) + 1);
    for (const [type, n] of counts) {
      const parts: THREE.InstancedMesh[] = [];
      const tinted: THREE.InstancedMesh[] = [];
      for (const [bucket, g] of geoms((_b, L) => drawToyCar(L, type, WHITE, { body: true }))) tinted.push(inst(g, bucket === 'solid' ? this.plastic : mats.materials[bucket], n, true));
      for (const [bucket, g] of geoms((_b, L) => drawToyCar(L, type, WHITE, { trim: true }))) parts.push(inst(g, bucket === 'solid' ? this.plastic : mats.materials[bucket], n, false));
      for (const c of this.cars) if (c.type === type) for (const t of tinted) t.setColorAt(c.slot, c.color);
      this.carMeshes[type] = { type, parts, tinted };
    }
    this.root.add(this.shelters.build(mats.materials));
    const wg = geoms((_b, L) => toyWheel(L, 0.001, 0, 0, 1, 0.75)).get('solid')!;
    this.wheelMesh = inst(wg, this.plastic, this.cars.length * 4, false);

    // People: blocky figures, one instanced mesh per body part (tinted per person).
    const n = this.peds.length;
    const pg = personGeometries();
    this.pedMeshes = {
      head: inst(pg.head, this.plastic, n, true),
      hair: inst(pg.hair, this.plastic, n, true),
      torso: inst(pg.torso, this.plastic, n, true),
      arm: inst(pg.arm, this.plastic, n * 2, true),
      leg: inst(pg.leg, this.plastic, n * 2, true),
    };
    const pick = (a: string[]) => new THREE.Color(a[Math.floor(this.rand() * a.length)]);
    this.peds.forEach((p, i) => {
      const skin = pick(SKIN);
      const shirt = pick(SHIRT);
      this.pedMeshes.head.setColorAt(i, skin);
      this.pedMeshes.hair.setColorAt(i, pick(HAIR));
      this.pedMeshes.torso.setColorAt(i, shirt);
      const armC = this.rand() < 0.5 ? skin : shirt;
      this.pedMeshes.arm.setColorAt(i * 2, armC);
      this.pedMeshes.arm.setColorAt(i * 2 + 1, armC);
      const pants = pick(PANTS);
      this.pedMeshes.leg.setColorAt(i * 2, pants);
      this.pedMeshes.leg.setColorAt(i * 2 + 1, pants);
      void p;
    });

    // Signal lamps (red / amber / green), lit by the cycle.
    const heads = this.signals.flatMap((s) => s.heads);
    for (const c of ['#ff2a1f', '#ffb21f', '#2aff5a']) {
      const g = colorBox(-0.15, -0.14, -0.03, 0.15, 0.14, 0.03, c);
      this.lampMeshes.push(inst(g, mats.materials.lamp, heads.length, false));
    }
  }

  // ================================================================ simulation

  update(dt: number, camera?: THREE.Vector3): void {
    dt = Math.min(dt, 0.1);
    this.time += dt;
    for (const c of this.cars) if (c.state === 'drive' && c.stuckT > 120 && (!camera || Math.hypot(camera.x - c.x, camera.z - c.z) > 350)) this.unjam(c);
    // Spatial grid of everyone.
    this.grid.clear();
    const put = (a: Car | Ped) => {
      const k = Math.floor(a.x / GRID) * 100003 + Math.floor(a.z / GRID);
      const l = this.grid.get(k);
      if (l) l.push(a);
      else this.grid.set(k, [a]);
    };
    for (const c of this.cars) if (!offMap(c)) put(c);
    if (this.player) put(this.player);
    for (const p of this.peds) if (p.state !== 'inside') put(p);
    for (const c of this.cars) this.stepCar(c, dt);
    for (const p of this.peds) this.stepPed(p, dt);
    for (const p of this.peds) if (this.player || p.ox || p.oz || p.hop) this.dodge(p, dt);
    this.writeInstances(camera);
  }

  /** Anyone in the player's way jumps aside, and strolls back once it has gone by. */
  private dodge(p: Ped, dt: number): void {
    const c = this.player;
    let pushed = false;
    if (c && Math.abs(p.x - c.x) < 45 && Math.abs(p.z - c.z) < 45 && Math.abs(p.y - c.y) < 3) {
      const dx = p.x + p.ox - c.x;
      const dz = p.z + p.oz - c.z;
      const along = dx * c.hx + dz * c.hz;
      const side = -dx * c.hz + dz * c.hx;
      const room = halfW(c) + 0.75;
      if (along > -c.halfLen - 0.4 && along < c.halfLen + 0.6 + c.v * 0.7 && Math.abs(side) < room) {
        // Off to whichever side is nearer; right beside the bodywork, at once.
        const touching = Math.abs(along) < c.halfLen + 0.4;
        const step = (side < 0 ? -1 : 1) * Math.min(room - Math.abs(side), touching ? Infinity : 7 * dt);
        p.ox -= c.hz * step;
        p.oz += c.hx * step;
        pushed = c.v > 0.3;
      }
    }
    const away = Math.hypot(p.ox, p.oz);
    if (pushed) p.hop = Math.min(0.5, p.hop + dt * 3);
    else p.hop = Math.max(0, p.hop - dt * 2.5);
    // Back to the walk, unless the car is still there.
    if (!pushed && away && !(c && Math.hypot(p.x - c.x, p.z - c.z) < c.halfLen + 2.5)) {
      const k = Math.max(0, 1 - (1.4 * dt) / away);
      p.ox = k > 0 ? p.ox * k : 0;
      p.oz = k > 0 ? p.oz * k : 0;
    }
  }

  private near(x: number, z: number, r: number, fn: (a: Car | Ped) => void): void {
    for (let cx = Math.floor((x - r) / GRID); cx <= Math.floor((x + r) / GRID); cx++) {
      for (let cz = Math.floor((z - r) / GRID); cz <= Math.floor((z + r) / GRID); cz++) {
        const l = this.grid.get(cx * 100003 + cz);
        if (l) for (const a of l) fn(a);
      }
    }
  }

  /**
   * Distance along c's path (from its current position) at which its footprint would first touch a car or a
   * person, looking from arc length `from` for `look` metres (Infinity if clear). Car against car is a
   * proper rectangle overlap test, so cars at any angle are caught.
   */
  private clearAhead(c: Car, from: number, look: number): number {
    const P = c.path!;
    let hit = Infinity;
    const others: (Car | Ped)[] = [];
    // Everything along the next `look` metres of path is within look / 2 of its middle point.
    let mi = c.i;
    const midS = Math.min(from + look / 2, P.cum[P.cum.length - 1]);
    while (mi + 1 < P.pts.length && P.cum[mi] < midS) mi++;
    const M = P.pts[mi];
    const reachR = Math.max(look / 2, Math.hypot(M.x - c.x, M.z - c.z)) + 8;
    this.near(M.x, M.z, reachR, (o) => {
      if (o === c) return;
      // People on the sidewalk who are letting this car past don't count.
      if (!('home' in o) && (o as Ped).state === 'walk' && (o as Ped).yieldT > 1.5) return;
      if (Math.abs(o.x - M.x) + Math.abs(o.z - M.z) < reachR * 1.42) others.push(o);
    });
    if (!others.length) return hit;
    let i = c.i;
    while (i + 1 < P.pts.length && P.cum[i] < from) i++;
    const i0 = i;
    const hl = c.halfLen + 0.25;
    const hw = halfW(c) + 0.2;
    for (; i < P.pts.length && P.cum[i] - from < look && others.length; i++) {
      const p = P.pts[i];
      const q = P.pts[Math.min(P.pts.length - 1, i + 1)];
      const r0 = P.pts[Math.max(0, i - 1)];
      let tx = q.x - r0.x;
      let tz = q.z - r0.z;
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl;
      tz /= tl;
      for (let k = others.length - 1; k >= 0; k--) {
        const o = others[k];
        const dx = o.x - p.x;
        const dz = o.z - p.z;
        // (Close enough to touch: this car's half length plus the longest other's, a bus's 5.6 m.)
        if (Math.abs(dx) > hl + 6.5 || Math.abs(dz) > hl + 6.5) continue;
        let touch: boolean;
        if ('home' in o) {
          const oc = o as Car;
          touch = obbOverlap(dx, dz, tx, tz, hl, hw, oc.hx, oc.hz, oc.halfLen + 0.1, halfW(oc) + 0.05);
        } else {
          const r = (o as Ped).state === 'walk' ? 0.25 : 0.75;
          touch = Math.abs(dx * tx + dz * tz) < c.halfLen + r && Math.abs(-dx * tz + dz * tx) < halfW(c) + r;
        }
        if (touch) {
          // How far the car can go: to the last sample that was still clear (none: it's touching now).
          hit = Math.min(hit, i > i0 ? P.cum[i - 1] - c.s : Math.max(0, from - c.s - 1));
          others.splice(k, 1);
        }
      }
      if (hit < Infinity) break;
    }
    return hit;
  }

  private stepCar(c: Car, dt: number): void {
    if (c.state !== 'drive') {
      c.timer -= dt;
      if (c.timer > 0) return;
      // Visitors come onto the map only into a clear lane.
      if (offMap(c) && !this.entryClear(c)) {
        c.timer = 1 + this.rand() * 2;
        return;
      }
      this.startTrip(c);
      return;
    }
    const P = c.path!;
    const end = P.cum[P.cum.length - 1];
    // Speed limit ahead (curves, reversing), the stop at the end of the trip.
    const look = Math.min(110, 8 + (c.v * c.v) / 6 + 6);
    let vmax = 28;
    for (let i = c.i; i < P.pts.length && P.cum[i] - c.s < look; i++) {
      const lim = P.pts[i].rev ? 2.2 : P.pts[i].v;
      const d = Math.max(0, P.cum[i] - c.s);
      vmax = Math.min(vmax, Math.sqrt(lim * lim + 2 * 3 * d));
    }
    let stopAt = end - c.s;
    // Obstacles in the way.
    const obst = this.clearAhead(c, c.s + 0.3, look);
    // Reversing swings the car's corners wide: keep a bigger gap then.
    if (obst < Infinity) stopAt = Math.min(stopAt, obst - (P.pts[c.i].rev ? 0.8 : 0.2));
    // Junction: wait for a green and a clear box.
    const ev = P.events[c.ev];
    if (ev) {
      // Only the first car in the queue may claim the junction (a follower never gets in ahead of it).
      let granted = c.ev <= c.grantUntil;
      if (!granted && ev.s0 - c.s < Math.max(22, (c.v * c.v) / 5 + 4) && this.clearAhead(c, c.s + 0.8, Math.max(1, ev.s0 - c.s + 1)) === Infinity) granted = this.request(c);
      if (!granted) stopAt = Math.min(stopAt, ev.s0 - c.s - c.halfLen - 1);
      c.waitNode = !granted && ev.s0 - c.s < 30 ? ev.node : -1;
    } else c.waitNode = -1;
    // Pulling out of a lot: wait for a gap in the traffic.
    if (!P.kerbStart && c.s < 1 && c.v < 0.1 && !this.gapToJoin(c)) stopAt = 0;
    const vStop = Math.sqrt(2 * 4.5 * Math.max(0, stopAt));
    const want = Math.min(vmax, vStop);
    c.v = want < c.v ? Math.max(want, c.v - 7 * dt) : Math.min(want, c.v + 2.2 * dt);
    if (stopAt <= 0.05) c.v = Math.min(c.v, 0);
    c.s = Math.min(end, c.s + c.v * dt);
    while (c.i + 1 < P.pts.length && P.cum[c.i + 1] <= c.s) c.i++;
    // Release each junction once clear of it.
    for (let e2 = P.events[c.ev]; e2 && c.ev <= c.grantUntil && c.s > e2.s1 + c.halfLen + 0.5; e2 = P.events[c.ev]) {
      this.release(c, e2);
      c.ev++;
    }
    c.stuckT = c.v < 0.05 ? c.stuckT + dt : 0;
    // Pose.
    const a = P.pts[c.i];
    const b = P.pts[Math.min(P.pts.length - 1, c.i + 1)];
    const seg = Math.max(1e-6, P.cum[Math.min(P.pts.length - 1, c.i + 1)] - P.cum[c.i]);
    const f = Math.min(1, (c.s - P.cum[c.i]) / seg);
    c.x = a.x + (b.x - a.x) * f;
    c.y = a.y + (b.y - a.y) * f;
    c.z = a.z + (b.z - a.z) * f;
    const tx = (b.x - a.x) / seg;
    const tz = (b.z - a.z) / seg;
    if (Math.hypot(tx, tz) > 0.5) {
      const sgn = a.rev ? -1 : 1;
      // Ease the heading round (the path is a polyline).
      c.hx += (tx * sgn - c.hx) * Math.min(1, dt * 8);
      c.hz += (tz * sgn - c.hz) * Math.min(1, dt * 8);
      const l = Math.hypot(c.hx, c.hz) || 1;
      c.hx /= l;
      c.hz /= l;
    }
    c.wheel += ((a.rev ? -1 : 1) * c.v * dt) / TOY_CARS[c.type].wr;
    if (c.s >= end - 0.05) this.arrive(c);
  }

  /**
   * May the car enter its next junction now? Junctions too close together to wait between (the street
   * between them shorter than two car lengths) are claimed together, so nobody stops inside a junction.
   */
  private request(c: Car): boolean {
    const P = c.path!;
    let k = c.ev;
    const chain: JEvent[] = [P.events[k]];
    while (P.events[k + 1] && P.events[k + 1].s0 - P.events[k].s1 < c.halfLen * 2 + 4) chain.push(P.events[++k]);
    for (let j = 0; j < chain.length; j++) if (!this.canEnter(c, chain[j], j === 0)) return false;
    // Junctions claimed together: nobody may be standing on the street between them (a car that came in
    // from a side road and is waiting at the next one would be stuck behind this one, and it behind that).
    if (chain.length > 1 && this.clearAhead(c, Math.max(c.s + 0.3, chain[0].s0), chain[chain.length - 1].s1 - Math.max(c.s + 0.3, chain[0].s0)) < Infinity) return false;
    // Room on the far side of the last one.
    if (this.clearAhead(c, chain[chain.length - 1].s1, c.halfLen * 2 + 3) < Infinity) return false;
    for (const ev of chain) this.nodes[ev.node].holders.push({ c, e: ev });
    c.grantUntil = k;
    return true;
  }

  private canEnter(c: Car, ev: JEvent, first: boolean): boolean {
    const N = this.nodes[ev.node];
    // The signal counts at the first junction; one straight after it is crossed on the same go (it still
    // waits for traffic already in that junction).
    if (first && N.sig >= 0 && ev.group >= 0) {
      const st = signalState(this.signals[N.sig], this.time, ev.group as 0 | 1);
      const canStop = ev.s0 - c.s > (c.v * c.v) / 8 + 0.5;
      if (st === 'r' || (st === 'a' && canStop)) return false;
    }
    for (const h of N.holders) {
      if (h.c === c) continue;
      const oe = h.e;
      // Same lane in, same way out: just follow.
      const sameIn = Math.hypot(oe.curve[0][0] - ev.curve[0][0], oe.curve[0][1] - ev.curve[0][1]) < 1.5;
      const sameOut = Math.hypot(oe.curve[oe.curve.length - 1][0] - ev.curve[ev.curve.length - 1][0], oe.curve[oe.curve.length - 1][1] - ev.curve[ev.curve.length - 1][1]) < 1.5;
      // The motorway's long merge and exit boxes: cars in the same lane follow each other through.
      if (sameIn && sameOut && N.r >= 15) continue;
      // One car at a time in the box per exit lane (so the queue on the far side can't back up into it).
      if (sameOut && h.c.s < oe.s1 + h.c.halfLen + 1) return false;
      if (sameIn && sameOut) continue;
      for (const p of ev.curve) for (const q of oe.curve) if (Math.abs(p[0] - q[0]) < 3.4 && Math.abs(p[1] - q[1]) < 3.4 && Math.hypot(p[0] - q[0], p[1] - q[1]) < 3.4) return false;
    }
    // Nobody standing on the way through (a queue backed up from the next junction, say).
    let blocked = false;
    const mid = ev.curve[Math.floor(ev.curve.length / 2)];
    this.near(mid[0], mid[1], 22, (o) => {
      if (blocked || o === c || !('home' in o)) return;
      const oc = o as Car;
      if (oc.state !== 'drive' || oc.v > 0.5) return;
      for (const p of ev.curve) {
        const dx = p[0] - oc.x;
        const dz = p[1] - oc.z;
        if (Math.abs(dx * oc.hx + dz * oc.hz) < oc.halfLen + 0.6 && Math.abs(-dx * oc.hz + dz * oc.hx) < halfW(oc) * 2 + 0.3) {
          blocked = true;
          return;
        }
      }
    });
    return !blocked;
  }

  private release(c: Car, ev: JEvent): void {
    const H = this.nodes[ev.node].holders;
    const k = H.findIndex((h) => h.c === c && h.e === ev);
    if (k >= 0) H.splice(k, 1);
  }

  /** Last resort for a car jammed for minutes out of sight: it gives up the trip and is back home. */
  private unjam(c: Car): void {
    const P = c.path;
    if (P) for (let k = c.ev; k <= c.grantUntil; k++) if (P.events[k]) this.release(c, P.events[k]);
    c.grantUntil = -1;
    c.goingHome = true;
    c.waitNode = -1;
    this.arrive(c);
  }

  /** Coming onto the map: nobody within 40 m of the way in (traffic there is fast). */
  private entryClear(c: Car): boolean {
    // (The whole list, not the grid: another visitor may have set off this very update.)
    for (const o of this.cars) if (o !== c && !offMap(o) && Math.abs(o.x - c.x) + Math.abs(o.z - c.z) < 56 && Math.hypot(o.x - c.x, o.z - c.z) < 40) return false;
    if (this.player && Math.hypot(this.player.x - c.x, this.player.z - c.z) < 40) return false;
    return true;
  }

  /** Is the lane clear enough to pull out of a lot? */
  private gapToJoin(c: Car): boolean {
    const P = c.path!;
    // Where the car meets the lane: ~12 m along the path.
    let i = 0;
    while (i + 1 < P.pts.length && P.cum[i] < 12) i++;
    const j = P.pts[i];
    let ok = true;
    this.near(j.x, j.z, 26, (o) => {
      if (!ok || o === c) return;
      if ('home' in o) {
        const car = o as Car;
        if (car.state !== 'drive') return;
        // Another car also waiting to pull out: the one listed first goes first.
        if (car.s < 1 && car.v < 0.1 && this.cars.indexOf(car) > this.cars.indexOf(c)) return;
        const dj = Math.hypot(car.x - j.x, car.z - j.z);
        if (dj < 26 && (car.v > 0.3 || dj < 12)) ok = false;
        if (Math.hypot(car.x - c.x, car.z - c.z) < 12) ok = false;
      }
    });
    return ok;
  }

  /** A free stall 250 m - 3 km from (x, z), or -1. */
  private pickStall(x: number, z: number): number {
    const cands = this.stalls.map((s, i) => ({ s, i })).filter(({ s }) => !s.used);
    for (let tries = 0; tries < 12 && cands.length; tries++) {
      const { s, i } = cands[Math.floor(this.rand() * cands.length)];
      const d = Math.hypot(s.spot.x - x, s.spot.z - z);
      if (d > 250 && d < 3000) return i;
    }
    return -1;
  }

  private startTrip(c: Car): void {
    let from: Spot;
    let to: Spot;
    let goingHome = false;
    let stall = -1;
    if (c.role === 'bus') {
      const n = c.stops.length;
      from = c.state === 'home' ? c.home : c.stops[c.stopIdx % n];
      if (c.state === 'home') c.stopIdx = 0;
      to = c.stops[(c.stopIdx + 1) % n];
    } else if (c.state === 'home') {
      from = c.home;
      if (c.role === 'truck') {
        // A shop 300 m - 3 km away.
        let pick: Spot | null = null;
        for (let tries = 0; tries < 10 && this.shops.length && !pick; tries++) {
          const s = this.shops[Math.floor(this.rand() * this.shops.length)];
          const d = Math.hypot(s.x - c.home.x, s.z - c.home.z);
          if (d > 300 && d < 3000) pick = s;
        }
        if (!pick) {
          c.timer = 30;
          return;
        }
        to = pick;
      } else if (c.role === 'visitor' && this.rand() < 0.55) {
        // Through traffic: straight on to the other end of the motorway (or round the cloverleaf).
        to = this.sinks[Math.floor(this.rand() * this.sinks.length)];
        goingHome = true;
      } else {
        stall = this.pickStall(c.home.x, c.home.z);
        if (stall < 0) {
          c.timer = 20 + this.rand() * 40;
          return;
        }
        to = this.stalls[stall].spot;
      }
    } else {
      from = c.dest!;
      to = c.role === 'visitor' ? this.sinks[Math.floor(this.rand() * this.sinks.length)] : c.home;
      goingHome = true;
    }
    let path = this.tripPath(from, to);
    // Visitors leave by whichever end they can reach.
    if (!path && c.role === 'visitor' && goingHome) {
      for (const sk of this.sinks) {
        if (sk === to) continue;
        path = this.tripPath(from, sk);
        if (path) {
          to = sk;
          break;
        }
      }
    }
    if (!path) {
      c.timer = c.role === 'bus' ? 4 : 30;
      if (c.role === 'bus') c.stopIdx++; // try the next stop on
      return;
    }
    if (stall >= 0) {
      this.stalls[stall].used = true;
      c.stall = stall;
    }
    if (c.role === 'bus') {
      c.stopIdx++;
      c.dest = to;
    } else if (!goingHome) c.dest = to;
    c.goingHome = goingHome;
    c.path = path;
    c.state = 'drive';
    c.s = 0;
    c.i = 0;
    c.v = 0;
    c.ev = 0;
    c.grantUntil = -1;
    c.stuckT = 0;
  }

  private arrive(c: Car): void {
    c.v = 0;
    c.path = null;
    if (c.goingHome) {
      c.state = 'home';
      c.timer = 20 + this.rand() * 70;
      if (c.role === 'visitor') {
        // Off the map: back in later at either end.
        c.home = this.sources[Math.floor(this.rand() * this.sources.length)];
        c.timer = 4 + this.rand() * 40;
      } else if (c.role === 'truck') c.timer = 10 + this.rand() * 40;
      else if (c.role === 'bus') c.timer = 3;
      if (c.stall >= 0) this.stalls[c.stall].used = false;
      c.stall = -1;
      c.dest = null;
      c.x = c.home.x;
      c.z = c.home.z;
      c.y = c.home.y;
      c.hx = c.home.f[0];
      c.hz = c.home.f[1];
    } else {
      c.state = 'away';
      c.timer = c.role === 'bus' ? 7 + this.rand() * 7 : c.role === 'truck' ? 14 + this.rand() * 12 : 20 + this.rand() * 60;
      const d = c.dest!;
      c.x = d.x;
      c.z = d.z;
      c.y = d.y;
      c.hx = d.f[0];
      c.hz = d.f[1];
    }
  }

  private stepPed(p: Ped, dt: number): void {
    const L = this.loops[p.loop];
    let hx = p.hx;
    let hz = p.hz;
    let v = 0;
    if (p.state === 'walk') {
      const at = this.loopAt(L, p.s, p.seg);
      p.seg = at.k + 1;
      hx = at.tx * p.dir;
      hz = at.tz * p.dir;
      v = p.speed;
      // Passing a door: sometimes go in (always into a station).
      for (let di = 0; di < L.doors.length; di++) {
        const D = L.doors[di];
        if (di === p.lastDoor || Math.abs(D.s - p.s) > 0.6) continue;
        p.lastDoor = di;
        if (this.rand() < (D.station ? 0.6 : 0.12)) {
          p.state = 'enter';
          p.ax = p.x;
          p.az = p.z;
          p.ay = L.y;
          p.bx = D.x;
          p.bz = D.z;
          p.by = D.y;
          p.t = 0;
        }
        break;
      }
      // At a corner with a crossing: sometimes cross to the next block.
      const k = p.dir > 0 ? at.k : (at.k + 1) % L.pts.length;
      if (k !== p.lastK) {
        const corner = L.pts[k];
        if (Math.hypot(corner[0] - at.x, corner[1] - at.z) < 1.2) {
          p.lastK = k;
          const cr = L.cross[k];
          if (cr && this.rand() < 0.3) {
            const B = this.loops[cr.to].pts[cr.k];
            p.state = 'wait';
            p.ax = corner[0];
            p.az = corner[1];
            p.ay = L.y;
            p.bx = B[0];
            p.bz = B[1];
            p.by = this.loops[cr.to].y;
            p.toLoop = cr.to;
            p.toK = cr.k;
            p.timer = 0;
          }
        }
      }
    } else if (p.state === 'inside') {
      p.timer -= dt;
      if (p.timer <= 0) {
        // Back out to the walk, and off either way.
        [p.ax, p.bx] = [p.bx, p.ax];
        [p.az, p.bz] = [p.bz, p.az];
        [p.ay, p.by] = [p.by, p.ay];
        p.t = 0;
        p.state = 'leave';
        p.dir = this.rand() < 0.5 ? 1 : -1;
      }
    } else if (p.state === 'wait') {
      // Wait at the kerb for a gap.
      hx = p.bx - p.ax;
      hz = p.bz - p.az;
      const l = Math.hypot(hx, hz) || 1;
      hx /= l;
      hz /= l;
      p.timer += dt;
      if (this.roadClear(p)) {
        p.state = 'cross';
        p.t = 0;
      } else if (p.timer > 25) p.state = 'walk';
    } else {
      hx = p.bx - p.ax;
      hz = p.bz - p.az;
      const l = Math.hypot(hx, hz) || 1;
      hx /= l;
      hz /= l;
      v = p.state === 'cross' ? p.speed * 1.15 : p.speed * 0.9;
    }
    // Stop for cars and people just ahead.
    if (v > 0) {
      let blocked = false;
      let byCar = false;
      this.near(p.x, p.z, 4, (o) => {
        if (blocked || o === p) return;
        const dx = o.x - p.x;
        const dz = o.z - p.z;
        const ahead = dx * hx + dz * hz;
        const lat = Math.abs(dx * hz - dz * hx);
        if ('home' in o) {
          // A moving car about to cross in front, or any car right alongside (never one that is waiting
          // for this person, so the two can't wait for each other).
          const car = o as Car;
          if (car.state !== 'drive') return;
          // The next step would take this person into the car's footprint, or a moving car is about to cross.
          const nx = p.x + hx * 0.7 - car.x;
          const nz = p.z + hz * 0.7 - car.z;
          const along = Math.abs(nx * car.hx + nz * car.hz);
          const side = Math.abs(nx * car.hz - nz * car.hx);
          if ((along < car.halfLen + 0.35 && side < halfW(car) + 0.3) || (car.v > 0.3 && ahead > -0.5 && ahead < 3.5 && lat < 2.0)) blocked = byCar = true;
        } else if (ahead > 0 && ahead < 1.0 && lat < 0.55) blocked = true;
      });
      p.yieldT = blocked && byCar ? p.yieldT + dt : 0;
      if (blocked) v = 0;
      if (p.state === 'cross' && p.yieldT > 2) {
        // A car is in the way mid-crossing: go back to the kerb this person came from.
        [p.ax, p.bx] = [p.bx, p.ax];
        [p.az, p.bz] = [p.bz, p.az];
        [p.ay, p.by] = [p.by, p.ay];
        p.t = 1 - p.t;
        p.toLoop = p.loop;
        p.toK = p.lastK;
        p.yieldT = 0;
      }
    }
    p.moving = v > 0.05;
    if (p.state === 'walk') {
      p.s = (((p.s + p.dir * v * dt) % L.len) + L.len) % L.len;
      const at = this.loopAt(L, p.s, p.seg);
      p.seg = at.k + 1;
      // Keep to the right of the walk.
      p.x = at.x - hz * 0.4;
      p.z = at.z + hx * 0.4;
      p.y = L.y;
    } else if (p.state === 'enter' || p.state === 'leave') {
      const len = Math.hypot(p.bx - p.ax, p.bz - p.az) || 1;
      p.t = Math.min(1, p.t + (v * dt) / len);
      p.x = p.ax + (p.bx - p.ax) * p.t;
      p.z = p.az + (p.bz - p.az) * p.t;
      p.y = p.ay + (p.by - p.ay) * p.t;
      if (p.t >= 1) {
        if (p.state === 'enter') {
          p.state = 'inside';
          p.timer = 6 + this.rand() * 50;
        } else p.state = 'walk';
      }
    } else if (p.state === 'inside') {
      // (out of sight, at the door)
    } else if (p.state === 'cross') {
      const len = Math.hypot(p.bx - p.ax, p.bz - p.az) || 1;
      p.t = Math.min(1, p.t + (v * dt) / len);
      // Keep right, so people crossing both ways pass each other.
      p.x = p.ax + (p.bx - p.ax) * p.t - hz * 0.4;
      p.z = p.az + (p.bz - p.az) * p.t + hx * 0.4;
      // Down off the kerb, over the street, up the other kerb.
      const dip = Math.min(1, Math.min(p.t, 1 - p.t) * 8);
      p.y = p.ay + (p.by - p.ay) * p.t - 0.15 * dip;
      if (p.t >= 1) {
        p.loop = p.toLoop;
        p.s = this.loops[p.loop].cum[p.toK];
        p.seg = p.toK + 1;
        p.dir = this.rand() < 0.5 ? 1 : -1;
        p.state = 'walk';
        p.lastK = p.toK;
      }
    } else {
      p.x = p.ax;
      p.z = p.az;
      p.y = p.ay;
    }
    p.hx += (hx - p.hx) * Math.min(1, dt * 10);
    p.hz += (hz - p.hz) * Math.min(1, dt * 10);
    const l = Math.hypot(p.hx, p.hz) || 1;
    p.hx /= l;
    p.hz /= l;
    if (p.moving) p.phase += v * dt * 3.6;
  }

  /** No car near the crossing (a moving one within 30 m, or anything on it). */
  private roadClear(p: Ped): boolean {
    let ok = true;
    const mx = (p.ax + p.bx) / 2;
    const mz = (p.az + p.bz) / 2;
    this.near(mx, mz, 34, (o) => {
      if (!ok || !('home' in o)) return;
      const c = o as Car;
      if (c.state !== 'drive') return;
      const d = distSeg(c.x, c.z, p.ax, p.az, p.bx, p.bz);
      if (d < 4 || (d < 32 && c.v > 0.5)) ok = false;
    });
    return ok;
  }

  // ================================================================ instances

  private readonly tm = { m: new THREE.Matrix4(), part: new THREE.Matrix4(), flip: new THREE.Matrix4().makeRotationY(Math.PI), q: new THREE.Quaternion(), e: new THREE.Euler(), pos: new THREE.Vector3(), one: new THREE.Vector3(1, 1, 1), sc: new THREE.Vector3(), zero: new THREE.Matrix4().makeScale(0, 0, 0) };

  private writeInstances(camera?: THREE.Vector3): void {
    const { m, part, flip, q, e, pos, one, sc } = this.tm;
    // Cars (a parked one only when it has just stopped).
    let carsDirty = false;
    for (let ci = 0; ci < this.cars.length; ci++) {
      const c = this.cars[ci];
      if (c.state !== 'drive' && c.drawn) continue;
      c.drawn = c.state !== 'drive';
      carsDirty = true;
      let w = ci * 4;
      const mesh = this.carMeshes[c.type];
      if (offMap(c)) {
        const zero = this.tm.zero;
        for (const im of mesh.parts) im.setMatrixAt(c.slot, zero);
        for (const im of mesh.tinted) im.setMatrixAt(c.slot, zero);
        for (let k = 0; k < TOY_CARS[c.type].axles.length * 2; k++) this.wheelMesh!.setMatrixAt(w++, zero);
        continue;
      }
      const bob = c.state === 'drive' && c.v > 0.5 ? Math.sin(this.time * 9 + c.slot) * 0.025 : 0;
      e.set(0, Math.atan2(-c.hx, -c.hz), 0);
      q.setFromEuler(e);
      m.compose(pos.set(c.x, c.y + bob, c.z), q, one);
      for (const im of mesh.parts) im.setMatrixAt(c.slot, m);
      for (const im of mesh.tinted) im.setMatrixAt(c.slot, m);
      const d = TOY_CARS[c.type];
      for (const z of d.axles) {
        for (const s of [-1, 1]) {
          // Wheel: at its axle, the hub facing out, spinning about the axle.
          part.makeRotationX(c.wheel);
          if (s < 0) part.premultiply(flip);
          part.setPosition(s * (d.hw - 0.05), d.wr, z);
          part.scale(sc.set(d.wr, d.wr, d.wr));
          this.wheelMesh!.setMatrixAt(w++, part.premultiply(m));
        }
      }
    }
    if (carsDirty) {
      for (const mesh of this.carMeshes) {
        if (!mesh) continue;
        for (const im of mesh.parts) im.instanceMatrix.needsUpdate = true;
        for (const im of mesh.tinted) im.instanceMatrix.needsUpdate = true;
      }
      if (this.wheelMesh) this.wheelMesh.instanceMatrix.needsUpdate = true;
    }
    // People: hips and shoulders swing as they walk.
    const P = this.pedMeshes;
    if (P.head) {
      const zero = this.tm.zero;
      this.peds.forEach((p, i) => {
        // Only people near the camera are posed (far away they'd be specks); the rest are hidden.
        if (p.state === 'inside' || (camera && Math.abs(camera.x - p.x) + Math.abs(camera.z - p.z) > 700)) {
          if (!p.shown) return;
          p.shown = false;
          for (const k of ['torso', 'head', 'hair']) P[k].setMatrixAt(i, zero);
          for (const s of [0, 1]) {
            P.leg.setMatrixAt(i * 2 + s, zero);
            P.arm.setMatrixAt(i * 2 + s, zero);
          }
          return;
        }
        p.shown = true;
        e.set(0, Math.atan2(p.hx, p.hz), 0);
        q.setFromEuler(e);
        const swing = p.moving ? Math.sin(p.phase) * 0.6 : 0;
        const bob = p.moving ? Math.abs(Math.cos(p.phase)) * 0.05 : 0;
        m.compose(pos.set(p.x + p.ox, p.y + bob + p.hop, p.z + p.oz), q, one);
        P.torso.setMatrixAt(i, part.makeTranslation(0, 0.72, 0).premultiply(m));
        P.head.setMatrixAt(i, part.makeTranslation(0, 1.44, 0).premultiply(m));
        P.hair.setMatrixAt(i, part.makeTranslation(0, 1.44, 0).premultiply(m));
        for (const s of [0, 1]) {
          const sign = s ? 1 : -1;
          P.leg.setMatrixAt(i * 2 + s, part.makeRotationX(swing * sign).setPosition(sign * 0.155, 0.72, 0).premultiply(m));
          P.arm.setMatrixAt(i * 2 + s, part.makeRotationX(-swing * sign * 0.9).setPosition(sign * 0.45, 1.4, 0).premultiply(m));
        }
      });
      for (const k of Object.keys(P)) P[k].instanceMatrix.needsUpdate = true;
    }
    // Signal lamps.
    if (this.lampMeshes.length === 3) {
      let h = 0;
      const zero = new THREE.Matrix4().makeScale(0, 0, 0);
      for (const s of this.signals) {
        for (const head of s.heads) {
          const st = signalState(s, this.time, head.group);
          q.setFromEuler(e.set(0, head.rot, 0));
          const lamps = [head.red, head.amber, head.green];
          const lit = [st === 'r', st === 'a', st === 'g'];
          for (let k = 0; k < 3; k++) this.lampMeshes[k].setMatrixAt(h, lit[k] ? m.compose(lamps[k], q, one) : zero);
          h++;
        }
      }
      for (const lm of this.lampMeshes) lm.instanceMatrix.needsUpdate = true;
    }
  }
}

function distSeg(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(px - ax - dx * t, pz - az - dz * t);
}

export { TOY_COLORS };

/** Do two rectangles overlap? The second is centred (dx, dz) from the first; each given by its unit heading and half extents. */
function obbOverlap(dx: number, dz: number, ax: number, az: number, al: number, aw: number, bx: number, bz: number, bl: number, bw: number): boolean {
  const axes: [number, number][] = [[ax, az], [-az, ax], [bx, bz], [-bz, bx]];
  for (const [ux, uz] of axes) {
    const ra = al * Math.abs(ax * ux + az * uz) + aw * Math.abs(-az * ux + ax * uz);
    const rb = bl * Math.abs(bx * ux + bz * uz) + bw * Math.abs(-bz * ux + bx * uz);
    if (Math.abs(dx * ux + dz * uz) > ra + rb) return false;
  }
  return true;
}
