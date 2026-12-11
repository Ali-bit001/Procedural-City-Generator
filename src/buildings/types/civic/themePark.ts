/**
 * Theme park lot: a fenced park behind an entrance plaza (gate arch, ticket booths, flags, car parks),
 * a hub with a fountain, winding walks out to each ride, food stalls, benches, lamps and trees.
 *
 * Where the rides go is a pure function of the lot (`themeParkPlan`), so the leisure layer can build the
 * rides themselves (moving parts and all) in exactly the places this lot leaves for them.
 */
import { RNG, hashSeed } from '../../../core/rng';
import * as DM from '../../../core/dmath';
import type { Rect } from '../../spec';
import { Site, jitter } from './site';
import { buildNetwork, distToWalks, furnishWalks, inRect, perimeterFence, plantClumps, type GNode } from './grounds';

export type RideKind = 'wheel' | 'coaster' | 'carousel' | 'drop' | 'swing' | 'pirate' | 'teacups' | 'bumper';

export interface RideSite {
  kind: RideKind;
  /** Centre (lot-local). */
  x: number;
  z: number;
  /** Size along the ride's own x and z. */
  w: number;
  d: number;
  /** The ride's own yaw in the lot (a multiple of 90°). */
  rot: number;
  seed: number;
  /** Main colour. */
  color: string;
  /** Footprint in the lot. */
  rect: Rect;
  /** Where its walk arrives (the queue's end). */
  ent: [number, number];
}

export interface ThemeParkPlan {
  gx: number;
  /** Fence line behind the entrance plaza. */
  iz0: number;
  hub: { x: number; z: number; r: number };
  rides: RideSite[];
}

export const RIDE_COLORS = ['#e8352c', '#2f7de1', '#f5c21b', '#2fbf4f', '#ff8a1f', '#9b4dd6', '#1fc4c4', '#ff6fae'];

/** Ride footprints [w, d] (own axes). */
const SIZE: Record<Exclude<RideKind, 'coaster' | 'wheel'>, [number, number]> = {
  carousel: [22, 22],
  swing: [32, 32],
  drop: [16, 16],
  pirate: [30, 16],
  teacups: [22, 22],
  bumper: [28, 20],
};

const overlap = (a: Rect, b: Rect, pad: number) => a.x0 < b.x1 + pad && a.x1 > b.x0 - pad && a.z0 < b.z1 + pad && a.z1 > b.z0 - pad;

export function themeParkPlan(W: number, D: number, seed: number): ThemeParkPlan {
  const rng = new RNG(hashSeed(seed, 0x7e3a));
  const gx = W * rng.range(0.42, 0.58);
  const iz0 = 30;
  const hub = { x: gx, z: iz0 + 24, r: 9 };
  const inner: Rect = { x0: 5, x1: W - 5, z0: iz0 + 4, z1: D - 5 };
  const rides: RideSite[] = [];
  const occupied: Rect[] = [
    { x0: hub.x - hub.r - 4, x1: hub.x + hub.r + 4, z0: iz0, z1: hub.z + hub.r + 4 },
  ];
  const colors = RIDE_COLORS.slice();
  const color = () => colors.splice(rng.int(0, colors.length - 1), 1)[0] ?? rng.pick(RIDE_COLORS);
  const add = (kind: RideKind, rect: Rect, w: number, d: number, rot: number) => {
    const x = (rect.x0 + rect.x1) / 2;
    const z = (rect.z0 + rect.z1) / 2;
    // The walk arrives at the footprint's edge nearest the hub.
    const ex = Math.max(rect.x0, Math.min(rect.x1, hub.x));
    const ez = Math.max(rect.z0, Math.min(rect.z1, hub.z));
    const toHubX = Math.abs(hub.x - x) / (rect.x1 - rect.x0);
    const toHubZ = Math.abs(hub.z - z) / (rect.z1 - rect.z0);
    const ent: [number, number] = toHubX > toHubZ ? [hub.x < x ? rect.x0 - 3.4 : rect.x1 + 3.4, z] : [ex, hub.z < z ? rect.z0 - 3.4 : rect.z1 + 3.4];
    void ez;
    rides.push({ kind, x, z, w, d, rot, seed: rng.int(1, 1 << 30), color: color(), rect, ent });
    occupied.push(rect);
  };
  // The roller coaster along the back, on one side; the big wheel on the other.
  const left = rng.chance(0.5);
  const cw = Math.min(112, Math.max(80, W * 0.52));
  const cd = Math.min(64, Math.max(50, D * 0.36));
  const cx0 = left ? inner.x0 : inner.x1 - cw;
  add('coaster', { x0: cx0, x1: cx0 + cw, z0: inner.z1 - cd, z1: inner.z1 }, cw, cd, 0);
  const R = rng.range(20, 25);
  const ww = 2 * R + 8;
  const wx0 = left ? Math.max(cx0 + cw + 8, inner.x1 - ww - 4) : Math.min(cx0 - 8 - ww, inner.x0 + 4);
  const wz1 = inner.z1 - 4;
  if (wx0 >= inner.x0 && wx0 + ww <= inner.x1) add('wheel', { x0: wx0, x1: wx0 + ww, z0: wz1 - 18, z1: wz1 }, ww, 18, 0);
  // The flat rides wherever they fit.
  const kinds: (keyof typeof SIZE)[] = ['carousel', 'swing', 'drop', 'pirate', 'teacups', 'bumper'];
  for (const kind of kinds) {
    const [w, d] = SIZE[kind];
    for (let k = 0; k < 80; k++) {
      const rot = rng.chance(0.5) ? 0 : Math.PI / 2;
      const [fw, fd] = rot ? [d, w] : [w, d];
      if (inner.x1 - inner.x0 < fw || inner.z1 - inner.z0 < fd) break;
      const x0 = rng.range(inner.x0, inner.x1 - fw);
      const z0 = rng.range(inner.z0, inner.z1 - fd);
      const r = { x0, x1: x0 + fw, z0, z1: z0 + fd };
      if (occupied.some((o) => overlap(o, r, 7))) continue;
      add(kind, r, w, d, rot);
      break;
    }
  }
  return { gx, iz0, hub, rides };
}

/** The lot itself (the rides are built by the leisure layer on top of it). */
export function themePark(s: Site): void {
  const { rng, W, D } = s;
  const plan = themeParkPlan(W, D, s.seed);
  const { gx, iz0, hub } = plan;
  s.lawnColor = jitter('#7cb34f', rng, 0.05);
  s.pavingColor = jitter(rng.pick(['#e3d6bd', '#d9c9ae', '#e8dcc6']), rng, 0.03);
  const brand = rng.pick(['#e8352c', '#2f7de1', '#9b4dd6', '#ff8a1f']);
  const wall = jitter(rng.pick(['#f4e9d8', '#fbe3c4', '#f0f0ea']), rng, 0.03);
  s.info.name = 'theme park';

  // Entrance plaza: paving out to the street, the gate arch, ticket booths, flags; car parks either side.
  s.paths.push({ x0: gx - 12, x1: gx + 12, z0: 0, z1: iz0 + 2 });
  s.paths.push({ x0: gx - 3, x1: gx + 3, z0: iz0, z1: hub.z - hub.r + 1 });
  s.props.push({ kind: 'gateArch', x: gx, y: 0.05, z: iz0 + 0.5, rot: 0, color: brand, color2: '#f5c21b', w: 12, h: 8 });
  for (const sx of [-1, 1]) {
    const x0 = gx + sx * 8 - 2.5;
    const booth = s.mass('unit', { x0, x1: x0 + 5, z0: iz0 - 7, z1: iz0 - 2 }, 1, 3.2, wall, { type: 'hip', pitch: 0.5, color: brand, parapet: false, overhang: 0.5 });
    s.opening(booth, 'front', 0.5, 'shopfront', 2.6, 1.6, '#2b3a48', 'shop');
    s.sign(booth, 'front', 0.5, 2.5, 4, 0.5, brand);
  }
  s.flags(gx, 3, 6);
  if (gx - 16 > 14) s.parking({ x0: 3, x1: gx - 16, z0: 2, z1: iz0 - 3 });
  if (W - gx - 16 > 14) s.parking({ x0: gx + 16, x1: W - 3, z0: 2, z1: iz0 - 3 });
  perimeterFence(s, 'iron', '#2f3a33', 2.2, [[gx, iz0]], 12, { x0: 1, x1: W - 1, z0: iz0, z1: D - 1 });

  // Hub: a plaza with a fountain.
  s.plazas.push({ x: hub.x, z: hub.z, r: hub.r, color: jitter('#e9dcc2', rng, 0.03) });
  s.props.push({ kind: 'fountain', x: hub.x, y: 0.05, z: hub.z, rot: 0, color: '#d8d2c4', w: 2.6 });
  s.animated.push({ kind: 'spray', x: hub.x, y: 1.98, z: hub.z, height: 2.8, radius: 1.8 });

  // Paving under each ride (a disc for the round ones, a rect for the rest), its walk's node.
  const nodes: GNode[] = [{ x: hub.x, z: hub.z, r: hub.r }];
  const blockers: Rect[] = [];
  for (const r of plan.rides) {
    const round = r.kind === 'carousel' || r.kind === 'swing' || r.kind === 'teacups' || r.kind === 'drop';
    if (round) s.plazas.push({ x: r.x, z: r.z, r: Math.min(r.rect.x1 - r.rect.x0, r.rect.z1 - r.rect.z0) / 2 + 1, color: jitter('#d6cbb5', rng, 0.03) });
    else if (r.kind !== 'coaster') s.paths.push({ x0: r.rect.x0, x1: r.rect.x1, z0: r.rect.z0, z1: r.rect.z1 });
    blockers.push(r.rect);
    s.reserved.push(r.rect);
    nodes.push({ x: r.ent[0], z: r.ent[1], r: 2.5 });
  }
  const walks = buildNetwork(s, nodes, { width: 4, blockers, curve: 0.12, loops: 0.45 });
  const ok = (x: number, z: number) =>
    inRect({ x0: 2, x1: W - 2, z0: iz0 + 2, z1: D - 2 }, x, z) && !blockers.some((b) => inRect(b, x, z, 0.8)) &&
    nodes.every((n) => Math.hypot(n.x - x, n.z - z) > n.r + 0.5) && distToWalks(x, z, walks) > 0.25;
  furnishWalks(s, walks, 14, ok);

  // Food stalls, ice-cream carts and festoon lights along the walks.
  const things = () => [...s.props.map((p) => [p.x, p.z]), ...s.lights.map((l) => [l.x, l.z])];
  let stalls = 0;
  for (const w of walks) {
    for (let i = 1; i < w.pts.length - 1 && stalls < 14; i += 3) {
      const [ax, az] = w.pts[i - 1];
      const [bx, bz] = w.pts[i + 1];
      const l = Math.hypot(bx - ax, bz - az) || 1;
      const tx = (bx - ax) / l;
      const tz = (bz - az) / l;
      const side = rng.chance(0.5) ? 1 : -1;
      const off = w.width / 2 + 2.2;
      const [px, pz] = w.pts[i];
      const x = px - tz * side * off;
      const z = pz + tx * side * off;
      if (!ok(x, z) || !ok(x - tz * side * 1.5, z + tx * side * 1.5) || things().some(([qx, qz]) => Math.hypot(qx - x, qz - z) < 4)) continue;
      // The stall's front (-z local) faces the walk.
      const rot = DM.atan2(-tz * side, tx * side);
      s.props.push({ kind: 'stall', x, y: 0.05, z, rot, color: rng.pick(['#e8352c', '#f5c21b', '#2f7de1', '#ff6fae', '#2fbf4f']) });
      stalls++;
      if (rng.chance(0.4)) s.props.push({ kind: 'stringLights', x: px, y: 0.05, z: pz, rot: DM.atan2(-tz, tx) + Math.PI / 2, color: '#ffd28a', w: w.width + 3, h: 3.4 });
    }
  }
  plantClumps(s, Math.round((W * D) / 420), (x, z, r) => ok(x, z) && distToWalks(x, z, walks) > r + 0.5 && things().every(([qx, qz]) => Math.hypot(qx - x, qz - z) > r + 0.8), 0.15, { x0: 2, x1: W - 2, z0: iz0 + 2, z1: D - 2 });
  s.trees_({ x0: 0, x1: W, z0: 0, z1: 2 }, 3);
  s.height = 60;
}
