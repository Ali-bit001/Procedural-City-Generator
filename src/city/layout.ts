/**
 * City layout: turns the terrain's sites into an organic street network, blocks and lots.
 *
 *   1. Main roads: curving radial avenues out of downtown, ring roads round it, a waterfront drive
 *      along the coast, and the bridge avenue (towns: a main street, a cross street and a ring lane;
 *      the island: the bridge avenue and a ring road). All clipped to dry, flat land inside the site.
 *   2. The main roads cut the site into areas. Each area gets its own grid of side streets, turned to
 *      line up with its longest main road; block sizes come from the area's district, and the old
 *      town's streets are deliberately irregular. Big uses (stadium, university, hospital, landmark
 *      hotels...) reserve their ground along a main road first, and side streets go round them.
 *   3. Everything is merged into one planar road graph; its faces are the blocks (any shape).
 *   4. Each block is inset to its curb line and sidewalk; rectangular lots are packed along every edge
 *      (front on the street, depth fitted so they stay inside and don't overlap), building types drawn
 *      from the district.
 *   5. Heights: the sites are regraded (relief compressed), blocks are flat pads flush with their
 *      streets, highways are trimmed and joined to the network, trees are cleared from what's built.
 *
 * Lot-local frame (as in the Building Lab): x along the street, z into the lot, street on the -z side;
 * `matrix` maps lot-local to world.
 */
import * as THREE from 'three';
import { RNG, hashSeed } from '../core/rng';
import { Noise2D, smoothstep } from '../terrain/noise';
import { BRIDGE, heightAt, slopeAt, type Link, type LinkPoint, type Site, type TerrainMap } from '../terrain/generate';
import { CIVIC_LOTS, type CivicForm } from '../buildings/types/civic';
import { WORSHIP_STYLES, type WorshipStyle } from '../buildings/types/worship';
import { HOTEL_LOTS, type HotelStyle } from '../buildings/types/hotel';
import { POWER_LOTS, type PowerStyle } from '../buildings/types/power';
import { FARM_LOTS, type FarmStyle } from '../buildings/types/farm';
import { makeCityPlan, perimeter, pickPlan as pickPlanType, ring, wander, type CityPlan, type Major } from './plans';
import type { Crane, PortLand, Ship } from './portMesh';
import { AIRPORT, type Airport } from './airportMesh';
import { routeRailway, type Railway } from './railway';
import { MW, capGround, finishMotorway, planMotorway, type Motorway } from './motorway';
import { RoadGraph, centroid, clipToPoly, inPoly, inset, polyArea, quadsOverlap, simplify, type P2, type Rect4 } from './graph';
import * as DM from '../core/dmath';
import { planBeaches, type Beach, type Lighthouse } from './beach';

export type District = 'cbd' | 'inner' | 'oldtown' | 'midres' | 'suburb' | 'elite' | 'markaz' | 'industrial' | 'port' | 'townCenter' | 'town' | 'island' | 'rural';
export type LotKind = 'house' | 'row' | 'midrise' | 'apartment' | 'retail' | 'industrial' | 'civic' | 'worship' | 'hotel' | 'power' | 'farm' | 'tower' | 'port';

export interface LotPlan {
  kind: LotKind;
  w: number;
  d: number;
  civic?: CivicForm;
  worship?: WorshipStyle;
  hotel?: HotelStyle;
  power?: PowerStyle;
  farm?: FarmStyle;
  /** Retail / industrial / apartment form, or a stadium design. */
  form?: string;
  /** Palette style for houses / mid-rises. */
  style?: string;
  /** Lot outline (lot coordinates) when it isn't the whole w x d rectangle: the angled block corners. */
  poly?: [number, number][];
  /** Corner lots: the street corner and the far ends of the two frontages (lot coordinates). */
  corner?: [[number, number], [number, number], [number, number]];
  /** Landmark label. */
  label?: string;
}
export interface CityLot {
  plan: LotPlan;
  seed: number;
  matrix: THREE.Matrix4;
  district: District;
  /** Index into map.sites (-1 for outskirts: power station, farmsteads). */
  site: number;
}
export interface Road {
  ax: number;
  az: number;
  ay: number;
  bx: number;
  bz: number;
  by: number;
  /** Asphalt half width. */
  hw: number;
  arterial: boolean;
  /** The railway's corridor through the city (the viaduct is meshed from the railway itself). */
  rail?: boolean;
}
export interface RoadNode {
  x: number;
  z: number;
  y: number;
  /** Junction disc radius. */
  r: number;
  /** A bend in the railway corridor (no road, so no disc). */
  rail?: 'only';
}
export interface Pad {
  /** Curb-line polygon (counter-clockwise). */
  pts: P2[];
  /** Sidewalk top. */
  top: number;
  bottom: number;
  /** Colour of the ground inside the sidewalk ring. */
  inner: string;
  /** Sidewalk ring with curbs, verges and lamps (false: a plain pad, e.g. a farmstead). */
  street: boolean;
  /** District (street furniture depends on it). */
  district?: District;
  /** Half width of the road along each edge (edge i runs pts[i] -> pts[i + 1]). */
  hws?: number[];
  /** Edges that face the railway (fenced, no lamps, no lot fronts). */
  rails?: boolean[];
}
export interface CityLabel {
  text: string;
  sub: string;
  x: number;
  y: number;
  z: number;
  kind: 'site' | 'landmark' | 'district';
}
export interface CityLayout {
  /** The city's plan type and its real-world model (e.g. 'sectors', 'Islamabad'). */
  plan: { type: string; variant: string };
  /** Every block's curb outline and district, for the zoning map. */
  blocks: { pts: P2[]; district: District }[];
  lots: CityLot[];
  roads: Road[];
  nodes: RoadNode[];
  pads: Pad[];
  labels: CityLabel[];
  /** Port: ship-to-shore cranes and moored ships (meshed separately). */
  port: { cranes: Crane[]; ships: Ship[]; land: PortLand[] };
  /** The airport, if a site was found. */
  airport: Airport | null;
  /** The railway (the whole line, for the track, the stations and the trains), if any. */
  railway: Railway | null;
  /** The motorway through the region and its interchange at the city entry, if a route was found. */
  motorway: Motorway | null;
  /**
   * The road deck of the bridge to the island (its lanes' centre line, city end first), when both ends
   * reach the streets: traffic drives over it.
   */
  bridgeRoad: { pts: { x: number; y: number; z: number }[]; hw: number } | null;
  /** Extra trees (pocket parks in leftover corners), [x, y, z, scale, kind] like the terrain's. */
  trees: number[];
  /** Beaches along the city's waterfront and round the island (furnished by the leisure layer). */
  beaches: Beach[];
  lighthouses: Lighthouse[];
  ms: number;
}

/** Sidewalk band between the curb line and the lot front: curb 0.2 + verge 1.2 + sidewalk 1.6. */
export const SIDEWALK = 3;

// ---------------------------------------------------------------- lot plans by kind

const SIZE: Record<string, [number, number, number, number]> = {
  house: [12, 18, 22, 34],
  villa: [24, 34, 30, 44],
  port: [70, 120, 60, 100],
  row: [20, 36, 20, 30],
  midrise: [14, 26, 20, 30],
  apartment: [28, 50, 28, 46],
  tower: [36, 54, 38, 54],
  retail: [18, 44, 22, 40],
  retailBig: [60, 85, 60, 80],
  industrial: [50, 90, 50, 85],
  hotel: [42, 60, 46, 60],
};

const SMALL_CIVIC: [CivicForm, number][] = [['clinic', 5], ['fireStation', 2], ['policeStation', 2], ['parkingGarage', 3], ['busStand', 1], ['utility', 1], ['park', 3]];
const SMALL_WORSHIP: WorshipStyle[] = ['localMosque', 'localMosque', 'localMosque', 'colonial', 'modernChurch', 'nagara', 'pagoda'];

type KindWeights = [string, number][];
const DISTRICT_MIX: Record<District, KindWeights> = {
  cbd: [['tower', 64], ['apartment', 14], ['hotel', 8], ['midrise', 5], ['retail', 3], ['civic:parkingGarage', 5]],
  inner: [['midrise', 30], ['apartment', 24], ['retail', 12], ['tower', 14], ['row', 6], ['hotel', 4], ['civic', 6], ['worship', 4]],
  oldtown: [['midrise', 46], ['row', 20], ['retail', 18], ['worship', 8], ['civic', 4], ['apartment', 4]],
  elite: [['villa', 72], ['apartment', 8], ['civic:park', 6], ['retail', 4], ['worship', 3], ['civic:clinic', 3]],
  markaz: [['midrise', 40], ['retail', 34], ['apartment', 8], ['worship', 8], ['civic', 6], ['hotel', 4]],
  port: [['port', 55], ['industrial', 45]],
  midres: [['row', 30], ['apartment', 24], ['midrise', 20], ['house', 12], ['retail', 6], ['civic', 4], ['worship', 3], ['civic:graveyard', 1.2]],
  suburb: [['house', 58], ['row', 22], ['retail', 5], ['civic', 5], ['worship', 4], ['apartment', 6], ['civic:graveyard', 1.5]],
  industrial: [['industrial', 70], ['retailBig', 12], ['civic:utility', 5], ['civic:collectionPoint', 4]],
  townCenter: [['midrise', 34], ['retail', 30], ['row', 22], ['civic', 6], ['worship', 6]],
  town: [['house', 52], ['row', 24], ['midrise', 8], ['retail', 6], ['civic', 5], ['worship', 5], ['civic:graveyard', 2]],
  island: [['hotel', 30], ['tower', 30], ['apartment', 18], ['retail', 10], ['midrise', 8], ['civic:park', 4]],
  rural: [['house', 1]],
};

/** Lots fronting a main road in residential districts: shops and mid-rises (a high street). */
const CORRIDOR: KindWeights = [['midrise', 44], ['retail', 32], ['apartment', 12], ['hotel', 4], ['civic', 4], ['worship', 4]];
const CORRIDOR_DISTRICTS = new Set<District>(['inner', 'midres', 'suburb', 'town', 'markaz']);

/** Side-street spacing per district: [along the area's main road, across it]. */
const SPACING: Record<District, [number, number]> = {
  cbd: [95, 80],
  inner: [85, 66],
  oldtown: [52, 42],
  elite: [150, 100],
  markaz: [80, 60],
  port: [170, 140],
  midres: [105, 62],
  suburb: [115, 64],
  industrial: [160, 130],
  townCenter: [80, 56],
  town: [105, 62],
  island: [90, 72],
  rural: [200, 200],
};

/** Districts whose angled block corners get corner buildings. */
const CORNER_DISTRICTS = new Set<District>(['cbd', 'inner', 'markaz', 'oldtown', 'townCenter', 'midres', 'island']);

const STREET_HW: Record<District, number> = { elite: 4.5, markaz: 4.5, port: 5, cbd: 5, inner: 4.5, oldtown: 3, midres: 4, suburb: 3.5, industrial: 5, townCenter: 4, town: 3.5, island: 4.5, rural: 3.5 };

/** A plan of `key` that fits `maxDepth` (null if it can't). */
function planOf(rng: RNG, key: string, district: District, maxDepth: number): LotPlan | null {
  const [kind, sub] = key.split(':');
  const fitWD = (r: [number, number, number, number]) => (r[2] > maxDepth + 0.5 ? null : { w: rng.range(r[0], r[1]), d: Math.min(maxDepth, rng.range(r[2], r[3])) });
  if (kind === 'civic') {
    const pool = sub ? ([[sub as CivicForm, 1]] as [CivicForm, number][]) : SMALL_CIVIC;
    const options = pool.filter(([f]) => CIVIC_LOTS[f][2] <= maxDepth + 0.5);
    if (!options.length) return null;
    const form = rng.weighted(options);
    const s = fitWD(CIVIC_LOTS[form]);
    return s ? { kind: 'civic', civic: form, ...s } : null;
  }
  if (kind === 'worship') {
    const options = SMALL_WORSHIP.filter((w) => WORSHIP_STYLES[w].lot[2] <= maxDepth + 0.5);
    if (!options.length) return null;
    const st = rng.pick(options);
    const s = fitWD(WORSHIP_STYLES[st].lot);
    return s ? { kind: 'worship', worship: st, ...s } : null;
  }
  if (kind === 'hotel') {
    const st: HotelStyle = district === 'island' ? rng.pick<HotelStyle>(['business', 'cylinders', 'business']) : 'business';
    const s = fitWD(HOTEL_LOTS[st]);
    return s ? { kind: 'hotel', hotel: st, ...s } : null;
  }
  if (kind === 'villa') {
    const s = fitWD(SIZE.villa);
    return s ? { kind: 'house', style: rng.pick(['modern', 'traditional', 'modern']), ...s } : null;
  }
  if (kind === 'port') {
    const s = fitWD(SIZE.port);
    return s ? { kind: 'port', ...s } : null;
  }
  if (kind === 'retailBig') {
    const s = fitWD(SIZE.retailBig);
    return s ? { kind: 'retail', form: rng.pick(['bigBox', 'carDealer']), ...s } : null;
  }
  const s = fitWD(SIZE[kind]);
  if (!s) return null;
  const p: LotPlan = { kind: kind as LotKind, ...s };
  if (kind === 'retail') p.form = district === 'townCenter' || district === 'inner' || district === 'oldtown' ? rng.pick(['bazaar', 'bazaar', 'stripMall']) : rng.pick(['stripMall', 'bazaar', 'gasStation']);
  if (kind === 'midrise' && (district === 'townCenter' || district === 'town' || district === 'oldtown')) p.style = 'southAsian';
  if (kind === 'apartment' && district === 'cbd') p.form = 'tower';
  if (kind === 'industrial') p.form = rng.pick(['warehouse', 'factory']);
  return p;
}

function pickPlan(rng: RNG, district: District, primary: string, maxDepth: number, corridor = false): LotPlan | null {
  const mix = (corridor ? CORRIDOR : DISTRICT_MIX[district]).map(([k, w]) => [k, k === primary ? w * 4 : w] as [string, number]);
  for (let t = 0; t < 6; t++) {
    const p = planOf(rng, rng.weighted(mix), district, maxDepth);
    if (p) return p;
  }
  return planOf(rng, 'house', district, maxDepth);
}

/** Minimum width a plan can be squeezed to. */
function minWidth(p: LotPlan): number {
  if (p.kind === 'civic' && p.civic) return CIVIC_LOTS[p.civic][0];
  if (p.kind === 'worship' && p.worship) return WORSHIP_STYLES[p.worship].lot[0];
  if (p.kind === 'hotel' && p.hotel) return HOTEL_LOTS[p.hotel][0];
  const key = p.kind === 'retail' && (p.form === 'bigBox' || p.form === 'carDealer') ? 'retailBig' : p.kind === 'house' && p.w >= 24 ? 'villa' : p.kind;
  return SIZE[key]?.[0] ?? p.w;
}
function minDepth(p: LotPlan): number {
  if (p.kind === 'civic' && p.civic) return CIVIC_LOTS[p.civic][2];
  if (p.kind === 'worship' && p.worship) return WORSHIP_STYLES[p.worship].lot[2];
  if (p.kind === 'hotel' && p.hotel) return HOTEL_LOTS[p.hotel][2];
  const key = p.kind === 'retail' && (p.form === 'bigBox' || p.form === 'carDealer') ? 'retailBig' : p.kind;
  return SIZE[key]?.[2] ?? p.d;
}

// ---------------------------------------------------------------- site configuration

interface SiteCfg {
  site: number;
  /** Downtown / town centre. */
  c: P2;
  /** Unit vector "inland" (city) or "towards the city" (towns, island). */
  v: P2;
  R: number;
  valid: (x: number, z: number) => boolean;
  district: (x: number, z: number) => District;
  majors: Major[];
  specials: SpecialReq[];
  /** Plan hooks (main city): side-street layout per area, corner chamfers, area names. */
  side?: CityPlan['side'];
  chamfer?: number;
  areaName?: CityPlan['areaName'];
}

interface SpecialReq {
  plan: LotPlan;
  /** Higher is better; -Infinity = not here. */
  score: (x: number, z: number, d: District) => number;
}

interface Reserved {
  rect: Rect4;
  /** Front-left corner, along-street and inward unit vectors. */
  o: P2;
  t: P2;
  n: P2;
  plan: LotPlan;
  district: District;
}

// ---------------------------------------------------------------- main entry

export function generateCity(map: TerrainMap, forcedPlan?: string | null): CityLayout {
  const t0 = performance.now();
  const seed = map.params.seed;
  const rng = new RNG(hashSeed(seed, 0xc17));
  const noise = new Noise2D(hashSeed(seed, 0xd15));
  const H0 = map.heights.slice(); // original ground, for validity tests
  const h0 = (x: number, z: number) => sampleArr(H0, map, x, z);
  const sites = map.sites;
  const cityIdx = sites.findIndex((s) => s.kind === 'city');
  const islandIdx = sites.findIndex((s) => s.kind === 'island');
  const city = sites[cityIdx];
  const bridge = map.links.find((l) => l.kind === 'bridge');
  const lots: CityLot[] = [];
  const roads: Road[] = [];
  const nodes: RoadNode[] = [];
  const pads: Pad[] = [];
  const labels: CityLabel[] = [];
  const extraTrees: number[] = [];
  const blockList: { pts: P2[]; district: District }[] = [];
  let planInfo = { type: 'radial', variant: 'Paris' };
  let railCity: P2[] = [];
  /** City railway nodes: where it enters (by the waterfront) and leaves (inland) the network. */
  let railEnds: { a: { x: number; z: number; y: number }; b: { x: number; z: number; y: number } } | null = null;
  let lotSeed = 0;
  const nextSeed = () => hashSeed(seed, 0x10f, lotSeed++);

  const nearBridge = (x: number, z: number, pad: number) => {
    if (!bridge) return false;
    for (const p of bridge.pts) if (Math.hypot(p.x - x, p.z - z) < pad && p.y - h0(p.x, p.z) > 1.2) return true;
    return false;
  };
  const dryFlat = (x: number, z: number) => {
    if (Math.abs(x) > map.size / 2 - 40 || Math.abs(z) > map.size / 2 - 40) return false;
    return h0(x, z) > 1.8 && map.water[sampleIndex(map, x, z)] === 0 && slopeAt(map, x, z) < 0.2;
  };

  // ---- 1. Regrade the city and towns: compress the relief so blocks can sit flush with their streets.
  for (const s of sites) {
    if (s.kind !== 'city' && s.kind !== 'town') continue;
    const ref = s.kind === 'city' ? 3 : h0(s.x, s.z);
    forDisc(map, s.x, s.z, s.r * 1.6, (k, x, z) => {
      const dn = outlineDn(s, x, z);
      if (dn > 1.45) return;
      const h = map.heights[k];
      if (h <= 0.5) return;
      const hc = s.kind === 'city' && h < ref ? h : ref + (h - ref) * 0.22;
      map.heights[k] = h + (hc - h) * smoothstep(1.45, 1.0, dn);
    });
  }
  const hAt = (x: number, z: number) => heightAt(map, x, z);

  // ---- 2. Site configurations.
  const cfgs: SiteCfg[] = [];
  {
    const R = city.r;
    const landing: P2 = bridge ? [bridge.pts[0].x, bridge.pts[0].z] : coastPoint(map, h0, city);
    const v: P2 = bridge ? norm([bridge.pts[0].x - bridge.pts[bridge.pts.length - 1].x, bridge.pts[0].z - bridge.pts[bridge.pts.length - 1].z]) : [-map.seaDir[0], -map.seaDir[1]];
    const along: P2 = [v[1], -v[0]];
    const indSign = rng.chance(0.5) ? 1 : -1;
    const type = pickPlanType(rng, forcedPlan);
    const plan = makeCityPlan(type, { rng, noise, map, h0, city, landing, v, along, R, indSign });
    planInfo = { type: plan.type, variant: plan.variant };
    // The city runs right down to its waterfront, even where that's a little past its nominal outline.
    const nearCoast = (x: number, z: number) => {
      for (let d = 0; d <= 420; d += 30) if (h0(x - v[0] * d, z - v[1] * d) < 0.5) return true;
      return false;
    };
    const valid = (x: number, z: number) => {
      if (!dryFlat(x, z) || nearBridge(x, z, 20)) return false;
      const dn = outlineDn(city, x, z);
      return dn < 1 || (dn < 1.4 && nearCoast(x, z));
    };
    // The railway: off the bridge's rail deck (right of the deck centre) or from the waterfront, then
    // inland at an angle to the avenues on a viaduct, out the far side of the city.
    let railStart: P2 = landing;
    if (bridge) {
      const d = norm([bridge.pts[1].x - bridge.pts[0].x, bridge.pts[1].z - bridge.pts[0].z]);
      railStart = [landing[0] + d[1] * BRIDGE.railOff, landing[1] - d[0] * BRIDGE.railOff];
    }
    const railSide = -indSign;
    const ra = DM.atan2(v[1], v[0]) + railSide * rng.range(0.45, 0.7);
    railCity = wander(rng, noise, railStart, [DM.cos(ra), DM.sin(ra)], R * 2.4, 40, 0.02);
    const majors: Major[] = [...plan.majors, { pts: railCity, hw: 7.5, rail: true }];
    const specials = citySpecials(rng, plan.cbd, v, along, R, indSign, plan.landmarkBias, railCity);
    cfgs.push({ site: cityIdx, c: plan.cbd, v, R, valid, district: plan.district, majors, specials, side: plan.side, chamfer: plan.chamfer, areaName: plan.areaName });
  }
  for (let s = 0; s < sites.length; s++) {
    const t = sites[s];
    if (t.kind !== 'town') continue;
    const v = norm([city.x - t.x, city.z - t.z]);
    const c: P2 = [t.x, t.z];
    const R = t.r;
    const majors: { pts: P2[]; hw: number }[] = [];
    const back: P2 = [c[0] - v[0] * R * 1.3, c[1] - v[1] * R * 1.3];
    majors.push({ pts: wander(rng, noise, back, v, R * 2.6, 40, 0.07), hw: 6 });
    const side: P2 = [v[1], -v[0]];
    majors.push({ pts: wander(rng, noise, [c[0] - side[0] * R * 1.2, c[1] - side[1] * R * 1.2], side, R * 2.4, 40, 0.08), hw: 5 });
    majors.push(ring(noise, c, R * 0.62, 0.1, 4.5));
    majors.push(perimeter(t, 0.95, 4.5));
    for (let k = 0; k < 2; k++) {
      const a = rng.range(0, Math.PI * 2);
      majors.push({ pts: wander(rng, noise, c, [DM.cos(a), DM.sin(a)], R * 1.3, 40, 0.1), hw: 4.5 });
    }
    cfgs.push({
      site: s,
      c,
      v,
      R,
      valid: (x, z) => dryFlat(x, z) && outlineDn(t, x, z) < 1,
      district: (x, z) => (Math.hypot(x - c[0], z - c[1]) < R * 0.38 + 30 * noise.fbm(x * 0.01, z * 0.01, 2) ? 'townCenter' : 'town'),
      majors,
      specials: townSpecials(rng, c, R),
    });
  }
  if (islandIdx >= 0) {
    const isl = sites[islandIdx];
    const e: P2 = bridge ? [bridge.pts[bridge.pts.length - 1].x, bridge.pts[bridge.pts.length - 1].z] : [isl.x, isl.z];
    const v = norm([isl.x - e[0], isl.z - e[1]]);
    const R = isl.r;
    const majors: { pts: P2[]; hw: number }[] = [{ pts: wander(rng, noise, e, v, R * 3, 35, 0.04), hw: 6 }];
    majors.push(ring(noise, [isl.x, isl.z], R * 0.72, 0.06, 5));
    majors.push(perimeter(isl, 1.22, 4.5));
    cfgs.push({
      site: islandIdx,
      c: [isl.x, isl.z],
      v,
      R,
      valid: (x, z) => h0(x, z) > 2.6 && map.water[sampleIndex(map, x, z)] === 0 && outlineDn(isl, x, z) < 1.3 && !nearBridge(x, z, 18),
      district: () => 'island',
      majors,
      specials: islandSpecials(rng, [isl.x, isl.z], v, R),
    });
  }

  // ---- 3. Networks, blocks and lots per site.
  for (const cfg of cfgs) buildSite(cfg);

  // ---- 3'. The bridge's road deck joined to the streets at both landings. The island's streets only
  // start where its beach rises, so that end needs an approach road across the beach.
  let bridgeRoad: CityLayout['bridgeRoad'] = null;
  if (bridge && islandIdx >= 0) {
    const bp = bridge.pts;
    const deck = bp.map((p, i) => {
      const a = bp[Math.max(0, i - 1)];
      const b = bp[Math.min(bp.length - 1, i + 1)];
      const d = norm([b.x - a.x, b.z - a.z]);
      return { x: p.x + d[1] * BRIDGE.roadOff, y: p.y + 0.12, z: p.z - d[0] * BRIDGE.roadOff }; // the carriageway's top
    });
    const landing = (end: { x: number; y: number; z: number }, inward: P2): boolean => {
      const blocked = (n: RoadNode) => {
        const L = Math.hypot(n.x - end.x, n.z - end.z);
        for (let d = 6; d < L - 6; d += 3) {
          const x = end.x + ((n.x - end.x) * d) / L;
          const z = end.z + ((n.z - end.z) * d) / L;
          if (h0(x, z) < 0.6 || map.water[sampleIndex(map, x, z)] !== 0) return true;
          if (pads.some((pd) => pd.street && inPolyGrow(x, z, pd.pts, 1))) return true;
        }
        return roads.some((r) => !r.rail && Math.hypot(r.ax - n.x, r.az - n.z) > 1 && Math.hypot(r.bx - n.x, r.bz - n.z) > 1 && segIntersects(end.x, end.z, n.x, n.z, r.ax, r.az, r.bx, r.bz));
      };
      const cands = nodes
        .filter((n) => !n.rail)
        .map((n) => {
          const dx = n.x - end.x;
          const dz = n.z - end.z;
          const d = Math.hypot(dx, dz);
          const cosA = d > 0 ? (dx * inward[0] + dz * inward[1]) / d : 1;
          return { n, d, score: d + (1 - cosA) * 160 };
        })
        .filter((c) => c.d < 450 && (c.d < 12 || (dirCos(c) > 0.35)))
        .sort((a, b) => a.score - b.score)
        .slice(0, 24);
      function dirCos(c: { n: RoadNode; d: number }) {
        return ((c.n.x - end.x) * inward[0] + (c.n.z - end.z) * inward[1]) / c.d;
      }
      const pick = cands.find((c) => c.d < 1 || !blocked(c.n));
      if (!pick) return false;
      if (pick.d < 1) return true;
      const n = pick.n;
      roads.push({ ax: end.x, az: end.z, ay: end.y, bx: n.x, bz: n.z, by: n.y, hw: 4.5, arterial: true });
      nodes.push({ x: end.x, z: end.z, y: end.y, r: 4.6 });
      if (pick.d > 14) {
        const steps = Math.max(2, Math.round(pick.d / 6));
        const line: LinkPoint[] = [];
        for (let q = 0; q <= steps; q++) line.push({ x: end.x + ((n.x - end.x) * q) / steps, z: end.z + ((n.z - end.z) * q) / steps, y: end.y + ((n.y - end.y) * q) / steps });
        gradeAlong(map, line, 14);
      }
      return true;
    };
    const L = deck.length - 1;
    const okCity = landing(deck[0], norm([bp[0].x - bp[1].x, bp[0].z - bp[1].z]));
    const okIsland = landing(deck[L], norm([bp[L].x - bp[L - 1].x, bp[L].z - bp[L - 1].z]));
    if (okCity && okIsland) bridgeRoad = { pts: deck, hw: 4.5 };
  }

  function buildSite(cfg: SiteCfg): void {
    // Main roads, cut to valid ground.
    const majorRuns: Major[] = [];
    for (const m of cfg.majors) for (const run of runsOf(m.pts, cfg.valid)) if (run.length >= 2 && runLen(run) > 60) majorRuns.push({ pts: run, hw: m.hw, belt: m.belt ?? 0, rail: m.rail });
    if (!majorRuns.length) return;
    const mg = new RoadGraph();
    for (const m of majorRuns) mg.addPolyline(m.pts, m.hw, true, m.belt ?? 0, m.rail);
    mg.build(9, 40);
    mg.core();
    const majorFaces = mg.faces().filter((f) => f.area > 2500);

    // Areas between the main roads, each with its district and side-street orientation.
    const areas = majorFaces.map((f) => {
      const raw = f.nodes.map((n) => mg.nodes[n]);
      const rawHw = f.edges.map((e) => mg.edges[e].hw + mg.edges[e].belt);
      // Curving roads have a vertex every ~45 m: simplify to chords so frontages are long enough.
      const simp = simplify(raw, 14, 6);
      const pts = simp.pts;
      const hws = simp.keep.map((k, i) => {
        const next = simp.keep[(i + 1) % simp.keep.length];
        let hw = 0;
        for (let q = k; q !== next; q = (q + 1) % raw.length) hw = Math.max(hw, rawHw[q]);
        return hw + 1.5; // chords cut inside the curve: keep clear of the real road
      });
      const c = centroid(pts);
      // Longest edge -> grid orientation.
      let best = 0;
      let bl = 0;
      for (let i = 0; i < pts.length; i++) {
        const l = dist(pts[i], pts[(i + 1) % pts.length]);
        if (l > bl) {
          bl = l;
          best = i;
        }
      }
      const a = pts[best];
      const b = pts[(best + 1) % pts.length];
      return { pts, raw, hws, c, ang: DM.atan2(b[1] - a[1], b[0] - a[0]), district: cfg.district(c[0], c[1]), area: polyArea(raw) };
    });
    // Named areas (sectors, quarters, housing schemes).
    if (cfg.areaName) {
      // One label per name, over the largest area that carries it.
      const best = new Map<string, (typeof areas)[number]>();
      areas.forEach((ar, i) => {
        const nm = cfg.areaName!(ar, i);
        if (nm && (!best.has(nm) || best.get(nm)!.area < ar.area)) best.set(nm, ar);
      });
      for (const [nm, ar] of best) labels.push({ text: nm, sub: '', x: ar.c[0], y: Math.max(0, hAt(ar.c[0], ar.c[1])) + 55, z: ar.c[1], kind: 'district' });
    }

    // Specials reserve ground along a main road, before any side street is drawn. The areas' outlines are
    // simplified chords, so each candidate is also tested against the real main roads (a curving road
    // can bulge several metres inside a chord).
    const majorHit = segmentIndex(majorRuns.flatMap((m) => m.pts.slice(1).map((q, k) => ({ ax: m.pts[k][0], az: m.pts[k][1], bx: q[0], bz: q[1], hw: m.hw + (m.belt ?? 0) + SIDEWALK - 0.5 }))));
    const reserved: Reserved[] = [];
    for (const req of cfg.specials) {
      let best: (Reserved & { score: number }) | null = null;
      for (const ar of areas) {
        const inner = inset(ar.pts, ar.hws.map((h) => h + SIDEWALK));
        if (!inner) continue;
        for (let i = 0; i < inner.length; i++) {
          const a = inner[i];
          const b = inner[(i + 1) % inner.length];
          const L = dist(a, b);
          const p = req.plan;
          if (L < p.w + 6) continue;
          const t = norm([b[0] - a[0], b[1] - a[1]]);
          const nrm: P2 = [-t[1], t[0]];
          for (let k = 0; k < 4; k++) {
            const s = 3 + (L - p.w - 6) * (k / 3);
            const o: P2 = [a[0] + t[0] * s, a[1] + t[1] * s];
            const rect = rectAt(o, t, nrm, p.w, p.d);
            if (!rect.every(([x, z]) => inPoly(x, z, inner) && cfg.valid(x, z))) continue;
            if (reserved.some((r) => quadsOverlap(r.rect, grow(rect, 20)))) continue;
            if (rectSamples(rect, 6).some(([x, z]) => majorHit(x, z, 0))) continue;
            const cx = (rect[0][0] + rect[2][0]) / 2;
            const cz = (rect[0][1] + rect[2][1]) / 2;
            const d = cfg.district(cx, cz);
            const sc = req.score(cx, cz, d);
            if (sc > -Infinity && (!best || sc > best.score)) best = { rect, o, t, n: nrm, plan: p, district: d, score: sc };
          }
        }
      }
      if (best) reserved.push(best);
    }

    // Side streets: a grid per area, turned to its longest main road, clipped to the area and round
    // the reserved ground.
    const g = new RoadGraph();
    for (const m of majorRuns) g.addPolyline(m.pts, m.hw, true, m.belt ?? 0, m.rail);
    for (const ar of areas) {
      const spec = cfg.side?.(ar, rng) ?? null;
      const [sa, sb] = spec ? [spec.stepA, spec.stepB] : SPACING[ar.district];
      const hw = spec ? spec.hw : STREET_HW[ar.district];
      const irregular = spec ? spec.irregular : ar.district === 'oldtown';
      const rot = ar.district === 'cbd' || ar.district === 'industrial' ? 0 : rng.range(-0.08, 0.08);
      const ang = spec ? DM.atan2(spec.dir[1], spec.dir[0]) : ar.ang + rot;
      const ux: P2 = [DM.cos(ang), DM.sin(ang)];
      const vx: P2 = [-ux[1], ux[0]];
      const ext = Math.max(...ar.raw.map((p) => dist(p, ar.c))) + 10;
      // Lattice origin: the plan's (so blocks line up across avenues) or the area's centre.
      const org: P2 = spec ? spec.origin : ar.c;
      const cu = (ar.c[0] - org[0]) * ux[0] + (ar.c[1] - org[1]) * ux[1];
      const cv = (ar.c[0] - org[0]) * vx[0] + (ar.c[1] - org[1]) * vx[1];
      // Lines across the long direction (every sa) and along it (every sb).
      for (const [dir, perp, step, centre, off] of [[vx, ux, sa, cu, spec?.offA], [ux, vx, sb, cv, spec?.offB]] as [P2, P2, number, number, number | undefined][]) {
        const k0 = Math.floor((centre - ext) / step);
        const off0 = off ?? rng.range(0.3, 0.7) * step;
        for (let s = k0 * step + off0 - centre; s < ext; s += step * (irregular ? rng.range(0.75, 1.25) : spec ? 1 : rng.range(0.94, 1.06))) {
          if (s < -ext) continue;
          if (spec?.skipEvery && Math.round((s + centre - off0) / step) % spec.skipEvery === 0) continue;
          let d = dir;
          if (irregular) {
            const j = rng.range(-0.16, 0.16);
            d = [dir[0] * DM.cos(j) - dir[1] * DM.sin(j), dir[0] * DM.sin(j) + dir[1] * DM.cos(j)];
          }
          const o: P2 = [ar.c[0] + perp[0] * s, ar.c[1] + perp[1] * s];
          if (spec && !irregular) d = dir;
          const a: P2 = [o[0] - d[0] * ext, o[1] - d[1] * ext];
          const b: P2 = [o[0] + d[0] * ext, o[1] + d[1] * ext];
          // Clip to the true outline (not the chords) so side streets meet the main roads.
          for (const [p, q] of clipToPoly(a, b, ar.raw)) {
            for (const piece of subtractRects(p, q, reserved.map((r) => grow(r.rect, hw + SIDEWALK + 1)))) {
              for (const run of runsOf(piece, cfg.valid)) {
                if (runLen(run) <= 25) continue;
                // A side street hugging a main road (nearly parallel, close) would only cut a sliver.
                const m = lerp(run[0], run[run.length - 1], 0.5);
                const e = nearestEdge(m, ar.raw);
                const pa = DM.atan2(run[run.length - 1][1] - run[0][1], run[run.length - 1][0] - run[0][0]);
                let da = Math.abs(((pa - e.ang) % Math.PI + Math.PI) % Math.PI);
                da = Math.min(da, Math.PI - da);
                if (da < 0.45 && e.dist < step * 0.55) continue;
                g.addPolyline(run, hw, false);
              }
            }
          }
        }
      }
    }
    g.build(7, 24);
    // Dead ends would trace spikes into the block outlines: keep only streets that close loops.
    g.core();

    // Blocks: the faces, inset to the curb line.
    const faces = g.faces();
    const keptEdges = new Set<number>();
    let blocks: { curb: P2[]; zone: P2[] | null; district: District; nodes: number[]; edges: number[]; hws: number[]; rails: boolean[]; beltOuter: P2[] | null }[] = [];
    for (const f of faces) {
      if (f.area < 150 || f.area > 400000) continue;
      const raw = f.nodes.map((n) => g.nodes[n]);
      const c = centroid(raw);
      const okPts = raw.filter(([x, z]) => cfg.valid(x, z)).length;
      if (!cfg.valid(c[0], c[1]) || okPts < raw.length * 0.75) continue;
      const simp = simplify(raw, 8, 4);
      // Per simplified edge: the widest road it spans.
      const hws: number[] = [];
      const belts: number[] = [];
      const rails: boolean[] = [];
      simp.keep.forEach((k, i) => {
        const next = simp.keep[(i + 1) % simp.keep.length];
        let hw = 0;
        let belt = 0;
        let railLen = 0;
        let len = 0;
        for (let q = k; q !== next; q = (q + 1) % raw.length) {
          const e = g.edges[f.edges[q]];
          hw = Math.max(hw, e.hw);
          belt = Math.max(belt, e.belt);
          const l = dist(g.nodes[e.a], g.nodes[e.b]);
          len += l;
          if (e.rail) railLen += l;
        }
        hws.push(hw);
        belts.push(belt);
        rails.push(railLen > len * 0.5);
      });
      const hasBelt = belts.some((b) => b > 0);
      let curb = inset(simp.pts, hws.map((h, i) => h + belts[i])) ?? inset(simp.pts, Math.max(...hws) + Math.max(...belts));
      if (!curb || polyArea(curb) < 100) continue;
      if (cfg.chamfer) curb = chamferPoly(curb, cfg.chamfer);
      const zone = inset(curb, SIDEWALK);
      for (const e of f.edges) keptEdges.add(e);
      const beltOuter = hasBelt ? inset(simp.pts, hws) : null;
      blocks.push({ curb, zone, district: cfg.district(c[0], c[1]), nodes: f.nodes, edges: f.edges, hws, rails, beltOuter });
    }
    // One street network per site. Dropped faces (over water, too steep, too big) can leave a stretch of
    // streets cut off from the rest: join it back along the shortest way of dropped streets over valid
    // ground, or, with no way back, drop it with the blocks only it serves (a loop of road going nowhere).
    const cut = joinNetwork(g, keptEdges, (x, z) => cfg.valid(x, z));
    if (cut.size) blocks = blocks.filter((b) => b.edges.some((e) => !g.edges[e].rail && keptEdges.has(e)));

    // Roads that border a kept block, with heights; junction discs.
    const nodeY = new Map<number, number>();
    const yOf = (n: number) => {
      let y = nodeY.get(n);
      if (y === undefined) {
        const [x, z] = g.nodes[n];
        y = Math.max(1.6, hAt(x, z));
        if (bridge && Math.hypot(x - bridge.pts[0].x, z - bridge.pts[0].z) < 12) y = bridge.pts[0].y;
        const e = bridge?.pts[bridge.pts.length - 1];
        if (e && Math.hypot(x - e.x, z - e.z) < 12) y = e.y;
        nodeY.set(n, y);
      }
      return y;
    };
    const nodeR = new Map<number, number>();
    g.edges.forEach((e, i) => e.rail && keptEdges.add(i));
    // Per node: road (non-rail) disc radius and whether a railway passes.
    const roadR = new Map<number, number>();
    const railAt = new Set<number>();
    for (const ei of keptEdges) {
      const e = g.edges[ei];
      for (const n of [e.a, e.b]) {
        if (e.rail) railAt.add(n);
        else roadR.set(n, Math.max(roadR.get(n) ?? 0, e.hw));
      }
    }
    for (const ei of keptEdges) {
      const e = g.edges[ei];
      const [a, b] = [g.nodes[e.a], g.nodes[e.b]];
      const r: Road = { ax: a[0], az: a[1], ay: yOf(e.a), bx: b[0], bz: b[1], by: yOf(e.b), hw: e.hw, arterial: !e.rail && e.major && e.hw >= 6 };
      if (e.rail) r.rail = true;
      roads.push(r);
      nodeR.set(e.a, Math.max(nodeR.get(e.a) ?? 0, e.hw));
      nodeR.set(e.b, Math.max(nodeR.get(e.b) ?? 0, e.hw));
    }
    for (const [n, r] of nodeR) {
      const node: RoadNode = { x: g.nodes[n][0], z: g.nodes[n][1], y: yOf(n), r: (roadR.get(n) ?? r) + 0.6 };
      if (railAt.has(n) && !roadR.has(n)) node.rail = 'only';
      nodes.push(node);
    }
    // Where the city's railway begins and ends (for the regional line and the trains).
    if (cfg.site === cityIdx && railCity.length > 1) {
      const rn = [...railAt];
      if (rn.length) {
        const s0 = railCity[0];
        const dir = norm([railCity[railCity.length - 1][0] - s0[0], railCity[railCity.length - 1][1] - s0[1]]);
        const along = (n: number) => (g.nodes[n][0] - s0[0]) * dir[0] + (g.nodes[n][1] - s0[1]) * dir[1];
        rn.sort((p, q) => along(p) - along(q));
        const pt = (n: number) => ({ x: g.nodes[n][0], z: g.nodes[n][1], y: yOf(n) });
        railEnds = { a: pt(rn[0]), b: pt(rn[rn.length - 1]) };
      }
    }

    // Pads and lots.
    const builtSpecials = new Set<Reserved>();
    for (const blk of blocks) {
      let top = -Infinity;
      let low = Infinity;
      for (const n of blk.nodes) {
        top = Math.max(top, yOf(n));
        low = Math.min(low, yOf(n));
      }
      top += 0.15;
      const pocket = polyArea(blk.curb) < 1100;
      const paved = !pocket && ['cbd', 'inner', 'industrial', 'port', 'townCenter', 'oldtown', 'markaz'].includes(blk.district);
      // Green belt between the avenue and the block (Islamabad's sector belts, the old city's garden ring).
      if (blk.beltOuter) {
        pads.push({ pts: blk.beltOuter, top: top - 0.08, bottom: low - 1.5, inner: '#7aa653', street: false });
        beltTrees(blk.beltOuter, blk.curb, top - 0.08);
      }
      pads.push({ pts: blk.curb, top, bottom: low - 1.5, inner: paved ? '#b4afa3' : '#86a862', street: true, district: blk.district, hws: blk.curb.length === blk.hws.length ? blk.hws : undefined, rails: blk.curb.length === blk.rails.length ? blk.rails : undefined });
      blockList.push({ pts: blk.curb, district: pocket ? 'rural' : blk.district });
      if (!blk.zone) {
        // Too thin for lots (wedges where avenues meet): a green strip with trees.
        pads[pads.length - 1].inner = '#7fa55a';
        const z = inset(blk.curb, 1.5);
        if (z) groveTrees(z, [], top - 0.01, 0.8);
        continue;
      }
      const y = top - 0.01;
      if (pocket) {
        groveTrees(blk.zone, [], y);
        continue;
      }
      const placed: Rect4[] = [];
      // Reserved specials inside this block first.
      for (const r of reserved) {
        const c = centroidR(r.rect);
        if (!inPoly(c[0], c[1], blk.zone)) continue;
        builtSpecials.add(r);
        placed.push(r.rect);
        lots.push({ plan: r.plan, seed: nextSeed(), matrix: lotMatrix(r.o, r.t, y), district: r.district, site: cfg.site });
        if (r.plan.label) labels.push({ text: r.plan.label, sub: '', x: c[0], y: y + labelLift(r.plan), z: c[1], kind: 'landmark' });
      }
      packBlock(blk.zone, blk.district, y, placed, cfg.site, blk.zone.length === blk.hws.length ? blk.hws : undefined, blk.zone.length === blk.rails.length ? blk.rails : undefined);
      // Leftover corners of residential blocks become little groves.
      // Blocks that stay mostly empty (sharp wedges where avenues meet) become green squares; other
      // leftover ground gets groves (residential) or a sprinkling of plaza trees (paved districts).
      const covered = placed.reduce((sum, r) => sum + Math.abs(polyArea(r as unknown as P2[])), 0) / Math.max(1, polyArea(blk.zone));
      // ... and so does a paved block whose middle stays mostly empty (big blocks only get lots round
      // their edges), so it never shows as a bare white plaza.
      const empty = polyArea(blk.zone) * (1 - covered);
      const square = covered < 0.3 || (paved && (covered < 0.5 || empty > 12000));
      if (square) pads[pads.length - 1].inner = '#7fa55a';
      groveTrees(blk.zone, placed, y, square ? 0.7 : paved ? 0.25 : 0.65);
    }
    for (const r of reserved) if (!builtSpecials.has(r)) standaloneSpecial(r, cfg.site);
  }

  function placeAirport(): Airport | null {
    const site = map.sites.find((st) => st.kind === 'airport');
    if (!site?.runway) return null;
    const { a, len, q0: rq0, q1: rq1 } = site.runway;
    const qd0: P2 = [-a[1], a[0]];
    const mid = (rq0 + rq1) / 2;
    const c: P2 = [site.x - qd0[0] * mid, site.z - qd0[1] * mid];
    const half = len / 2 + 60;
    const q0 = rq0;
    const q1 = rq1;
    let lo = Infinity;
    let hi = -Infinity;
    for (let si = -half; si <= half; si += 50) {
      for (let qi = q0; qi <= q1; qi += 40) {
        const h = h0(c[0] + a[0] * si + qd0[0] * qi, c[1] + a[1] * si + qd0[1] * qi);
        lo = Math.min(lo, h);
        hi = Math.max(hi, h);
      }
    }
    const best = { y: Math.max(2.5, (lo + hi) / 2) };
    const y = best.y + 0.3;
    const qd: P2 = [-a[1], a[0]];
    const P = (si: number, qi: number): P2 => [c[0] + a[0] * si + qd[0] * qi, c[1] + a[1] * si + qd[1] * qi];
    // Flatten the airfield (cut and fill), easing back into the land over 90 m.
    const corners = [P(-half, q0), P(half, q0), P(half, q1), P(-half, q1)];
    const field = polyArea(corners) > 0 ? corners : corners.slice().reverse();
    const ctr = centroid(field);
    forDisc(map, ctr[0], ctr[1], Math.hypot(half, (q1 - q0) / 2) + 100, (k, x, z) => {
      if (inPoly(x, z, field)) map.heights[k] = y - 0.25;
      else {
        const d = distToPoly(x, z, field);
        if (d < 90) map.heights[k] = map.heights[k] + (y - 0.25 - map.heights[k]) * smoothstep(90, 0, d);
      }
    });
    pads.push({ pts: field, top: y, bottom: y - 3, inner: '#8fb35e', street: false });
    blockList.push({ pts: field.slice(), district: 'rural' });
    // Approach-light heights beyond each runway end.
    const approach: [number, number][] = [];
    for (const end of [-1, 1]) for (let d = 60; d <= 300; d += 60) {
      const [x, z] = P(end * (len / 2 + d), 0);
      approach.push([end * (len / 2 + d), Math.max(0, heightAt(map, x, z))]);
    }
    // Access road: out through the landside gate (the loop road round the car park), then round the end
    // of the airfield if the city lies beyond the runway, to the nearest junction.
    const toLocal = (x: number, z: number): P2 => [(x - c[0]) * a[0] + (z - c[1]) * a[1], (x - c[0]) * qd[0] + (z - c[1]) * qd[1]];
    let bestN: RoadNode | null = null;
    let bd = Infinity;
    const gate = P(0, AIRPORT.outerQ);
    for (const n of nodes) {
      if (n.rail) continue;
      const d = Math.hypot(n.x - gate[0], n.z - gate[1]);
      if (d < bd) {
        bd = d;
        bestN = n;
      }
    }
    if (bestN && bd < 3200) {
      const [sN, qN] = toLocal(bestN.x, bestN.z);
      const out = AIRPORT.outerQ + 70;
      const wps: P2[] = [[0, AIRPORT.outerQ], [0, out]];
      if (qN < out - 40) {
        // Round the nearer end of the field, clear of the approach lights.
        const side = sN >= 0 ? 1 : -1;
        const sEnd = side * (len / 2 + 340);
        wps.push([sEnd, out]);
        if (qN < AIRPORT.field0) wps.push([sEnd, Math.max(qN, AIRPORT.field0 - 60)]);
      }
      const pts: P2[] = [];
      wps.forEach((w, k) => {
        const prevW = wps[k - 1];
        const nextW = k + 1 < wps.length ? wps[k + 1] : toLocal(bestN!.x, bestN!.z);
        if (!prevW) {
          pts.push(w);
          return;
        }
        // Round the corner: cut 30 m off each side.
        const l0 = Math.hypot(w[0] - prevW[0], w[1] - prevW[1]);
        const l1 = Math.hypot(nextW[0] - w[0], nextW[1] - w[1]);
        const r = Math.min(30, l0 * 0.4, l1 * 0.4);
        pts.push([w[0] + ((prevW[0] - w[0]) * r) / l0, w[1] + ((prevW[1] - w[1]) * r) / l0], [w[0] + ((nextW[0] - w[0]) * r) / l1, w[1] + ((nextW[1] - w[1]) * r) / l1]);
      });
      const world = pts.map(([si, qi]) => P(si, qi));
      world.push([bestN.x, bestN.z]);
      let prev: { x: number; z: number; y: number } = { x: world[0][0], z: world[0][1], y };
      for (let k = 1; k < world.length; k++) {
        const A = world[k - 1];
        const B = world[k];
        const L = Math.hypot(B[0] - A[0], B[1] - A[1]);
        const steps = Math.max(1, Math.round(L / 40));
        for (let q = 1; q <= steps; q++) {
          const t = q / steps;
          const x = A[0] + (B[0] - A[0]) * t;
          const z = A[1] + (B[1] - A[1]) * t;
          const last = k === world.length - 1 && q === steps;
          const yy = last ? bestN.y : Math.max(1.8, heightAt(map, x, z));
          roads.push({ ax: prev.x, az: prev.z, ay: prev.y, bx: x, bz: z, by: yy, hw: 5.5, arterial: true });
          gradeAlong(map, segPts(roads[roads.length - 1]), 11, false);
          prev = { x, z, y: yy };
        }
      }
    }
    const lc = P(0, AIRPORT.termQ1);
    labels.push({ text: 'International Airport', sub: '', x: lc[0], y: y + 60, z: lc[1], kind: 'landmark' });
    return { c, a, y, len, approach, seed: nextSeed() };
  }

  /** A landmark whose block couldn't be built still gets built: on its own pad, sidewalk included. */
  function standaloneSpecial(r: Reserved, site: number): void {
    const hit = segmentIndex(roads.filter((rd) => !rd.rail));
    if (rectSamples(r.rect, 8).some(([x, z]) => hit(x, z, SIDEWALK))) return;
    const ring = grow(r.rect, SIDEWALK) as unknown as P2[];
    let top = -Infinity;
    let low = Infinity;
    for (const [x, z] of ring) {
      top = Math.max(top, hAt(x, z));
      low = Math.min(low, hAt(x, z));
    }
    top += 0.15;
    // It may sit inside a block that was built round it (a green square): rise above that block's
    // ground, and clear the block's grove trees and any lots from under it.
    const cx = centroidR(r.rect);
    for (const p of pads) if (p.street && inPoly(cx[0], cx[1], p.pts)) top = Math.max(top, p.top + 0.03);
    const zone = grow(r.rect, SIDEWALK + 2) as unknown as P2[];
    for (let q = extraTrees.length - 5; q >= 0; q -= 5) if (inPoly(extraTrees[q], extraTrees[q + 2], zone)) extraTrees.splice(q, 5);
    for (let q = lots.length - 1; q >= 0; q--) {
      const e = lots[q].matrix.elements;
      const w = lots[q].plan.w;
      const d = lots[q].plan.d;
      const lr = rectAt([e[12], e[14]], [e[0], e[2]], [e[8], e[10]], w, d);
      if (quadsOverlap(lr, r.rect, 0)) lots.splice(q, 1);
    }
    pads.push({ pts: ring.slice(), top, bottom: low - 1.5, inner: '#b4afa3', street: true });
    blockList.push({ pts: ring.slice(), district: r.district });
    lots.push({ plan: r.plan, seed: nextSeed(), matrix: lotMatrix(r.o, r.t, top - 0.01), district: r.district, site });
    const c = centroidR(r.rect);
    if (r.plan.label) labels.push({ text: r.plan.label, sub: '', x: c[0], y: top + labelLift(r.plan), z: c[1], kind: 'landmark' });
  }

  /** Pack lots along every edge of zone polygon A (CCW), longest edges first. */
  function packBlock(A: P2[], district: District, y: number, placed: Rect4[], site: number, hws?: number[], rails?: boolean[]): void {
    const n = A.length;
    const area = polyArea(A);
    const order = A.map((_, i) => i).sort((a, b) => dist(A[(b + 1) % n], A[b]) - dist(A[(a + 1) % n], A[a]));
    const longest = dist(A[(order[0] + 1) % n], A[order[0]]);
    // Rough thickness of the block: lots on opposite sides should share it.
    const thick = area / Math.max(1, longest);
    const primary = rng.weighted(DISTRICT_MIX[district]);
    const primaryDepth = SIZE[primary.split(':')[0]]?.[2] ?? 0;
    // Pass 1 lays lots at their natural widths; pass 2 squeezes narrow ones into the gaps that are left
    // (acute corners where avenues meet, the ends of short edges).
    for (const narrow of [false, true]) for (const i of order) {
      const a = A[i];
      const b = A[(i + 1) % n];
      const L = dist(a, b);
      if (L < 12 || rails?.[i]) continue;
      const t = norm([b[0] - a[0], b[1] - a[1]]);
      const nrm: P2 = [-t[1], t[0]];
      let s = 0.5;
      let fails = 0;
      while (s < L - 10 && fails < (narrow ? 40 : 12)) {
        // Two rows back to back share the block's thickness; deep kinds may take more of it.
        const cap = Math.min(thick, Math.max(thick * 0.5 + 4, primaryDepth));
        // Lots on a main road in residential districts are the high street: shops and mid-rises.
        const corridor = !!hws && hws[i] >= 6.4 && CORRIDOR_DISTRICTS.has(district);
        const p = pickPlan(rng, district, primary, Math.min(cap, 90), corridor);
        if (!p) {
          fails++;
          s += 4;
          continue;
        }
        let w = Math.min(narrow ? minWidth(p) * 1.05 : p.w, L - s - 0.5);
        if (w < minWidth(p) * 0.9) {
          fails++;
          s += 3;
          continue;
        }
        // Use the rest of a short remainder rather than leaving a sliver.
        if (L - s - w < minWidth(p) * 0.6) w = L - s - 0.5;
        let fitted = 0;
        // Tall buildings need their full minimum depth (towers break on shallow lots); others may squeeze.
        const dFloor = p.kind === 'tower' || p.kind === 'apartment' || p.kind === 'hotel' ? minDepth(p) : minDepth(p) * 0.85;
        for (let d = p.d; d >= dFloor; d -= 2) {
          const o: P2 = [a[0] + t[0] * s, a[1] + t[1] * s];
          const rect = rectAt(o, t, nrm, w, d);
          const probe = rectAt([o[0] + t[0] * 0.3 + nrm[0] * 0.3, o[1] + t[1] * 0.3 + nrm[1] * 0.3], t, nrm, w - 0.6, d - 0.6);
          if (!probe.every(([x, z]) => inPoly(x, z, A))) continue;
          if (placed.some((r) => quadsOverlap(r, rect, 0.4))) continue;
          fitted = d;
          placed.push(rect);
          lots.push({ plan: { ...p, w, d }, seed: nextSeed(), matrix: lotMatrix(o, t, y), district, site });
          break;
        }
        if (fitted) {
          s += w;
          fails = 0;
        } else {
          s += narrow ? 2 : 3;
          fails++;
        }
      }
    }
    if (CORNER_DISTRICTS.has(district)) cornerLots(A, district, y, placed, site, rails);
  }

  /**
   * Pass 3: the angled corners (avenues meeting at other than a right angle) that the rectangular lots
   * leave empty get a corner building. Block corners are chamfered, so a corner is found between two long
   * edges with only short ones between them; its point is where the two street lines meet. The lot is the
   * biggest kite that fits (the corner, a stretch along each street, the point where the two lot depths
   * meet) with the chamfer cut off.
   */
  function cornerLots(A: P2[], district: District, y: number, placed: Rect4[], site: number, rails?: boolean[]): void {
    const n = A.length;
    const elen = (i: number) => dist(A[i], A[(i + 1) % n]);
    const long = A.map((_, i) => i).filter((i) => elen(i) >= 24 && !rails?.[i]);
    if (long.length < 2) return;
    for (let q = 0; q < long.length; q++) {
      const ei = long[q];
      const ej = long[(q + 1) % long.length];
      // Only short (chamfer) edges between the two streets.
      let between = 0;
      let ok = true;
      for (let k = (ei + 1) % n; k !== ej; k = (k + 1) % n) {
        between += elen(k);
        if (rails?.[k]) ok = false;
      }
      if (!ok || between > 16) continue;
      const Ai0 = A[ei];
      const Ai1 = A[(ei + 1) % n];
      const Aj0 = A[ej];
      const Aj1 = A[(ej + 1) % n];
      const t = norm([Aj1[0] - Aj0[0], Aj1[1] - Aj0[1]]);
      const di = norm([Ai1[0] - Ai0[0], Ai1[1] - Ai0[1]]);
      const u: P2 = [-di[0], -di[1]];
      const cosA = t[0] * u[0] + t[1] * u[1];
      // Right-angled corners are tiled by the rectangles already; very sharp ones are too thin to build on.
      if (Math.abs(cosA) < 0.17 || cosA > 0.8) continue;
      // The corner: where the two street lines meet.
      const den0 = t[0] * di[1] - t[1] * di[0];
      if (Math.abs(den0) < 1e-3) continue;
      const k0 = ((Ai0[0] - Aj0[0]) * di[1] - (Ai0[1] - Aj0[1]) * di[0]) / den0;
      const V: P2 = [Aj0[0] + t[0] * k0, Aj0[1] + t[1] * k0];
      const legJ = dist(V, Aj1);
      const legI = dist(V, Ai0);
      if (legJ < 24 || legI < 24) continue;
      const nrm: P2 = [-t[1], t[0]];
      const nu: P2 = [u[1], -u[0]]; // into the block from the other street
      const chamfer: P2[] = [];
      for (let k = (ei + 1) % n; k !== ej; k = (k + 1) % n) chamfer.push(A[k]);
      let best: { kite: Rect4; poly: P2[]; Pa: P2; Pb: P2; area: number } | null = null;
      for (let a = Math.min(34, legJ * 0.45); a >= 12; a -= 3) {
        for (let b = Math.min(34, legI * 0.45); b >= 12; b -= 3) {
          const Pa: P2 = [V[0] + t[0] * a, V[1] + t[1] * a];
          const Pb: P2 = [V[0] + u[0] * b, V[1] + u[1] * b];
          // The back corner: straight in from both street points (right angles at Pa and Pb).
          const den = nrm[0] * nu[1] - nrm[1] * nu[0];
          if (Math.abs(den) < 1e-3) continue;
          const s = ((Pb[0] - Pa[0]) * nu[1] - (Pb[1] - Pa[1]) * nu[0]) / den;
          if (s <= 4 || s > 40) continue;
          const Q: P2 = [Pa[0] + nrm[0] * s, Pa[1] + nrm[1] * s];
          const kite: Rect4 = [V, Pa, Q, Pb];
          const poly: P2[] = [Aj0, Pa, Q, Pb, Ai1, ...chamfer].filter((p, k, arr) => k === 0 || dist(p, arr[k - 1]) > 0.05);
          if (poly.length > 3 && dist(poly[0], poly[poly.length - 1]) < 0.05) poly.pop();
          const area = polyArea(poly);
          if (best && area <= best.area) continue;
          // Points over the lot (the kite's grid, kept where it's inside the chamfer-cut outline, and its corners).
          const probe = [...rectSamples(kite, 6).filter(([x, z]) => poly.length >= 3 && inPoly(x, z, poly)), ...poly];
          if (poly.length < 3 || !probe.every(([x, z]) => inPoly(x, z, A) || distToPoly(x, z, A) < 0.3)) continue;
          if (placed.some((r) => quadsOverlap(r, kite, 0.4))) continue;
          best = { kite, poly, Pa, Pb, area };
        }
      }
      if (!best) continue;
      // Lot frame: origin on the first street, x along it, z into the block; everything in lot coordinates.
      const toLoc = (p: P2): [number, number] => [(p[0] - V[0]) * t[0] + (p[1] - V[1]) * t[1], (p[0] - V[0]) * nrm[0] + (p[1] - V[1]) * nrm[1]];
      const loc = best.poly.map(toLoc);
      const minX = Math.min(...loc.map((p) => p[0]));
      const shift = ([x, z]: [number, number]): [number, number] => [x - minX, z];
      const poly = loc.map(shift);
      const w = Math.max(...poly.map((p) => p[0]));
      const d = Math.max(...poly.map((p) => p[1]));
      const o: P2 = [V[0] + t[0] * minX, V[1] + t[1] * minX];
      placed.push(best.kite);
      lots.push({
        plan: { kind: 'midrise', form: 'corner', w, d, poly, corner: [shift(toLoc(V)), shift(toLoc(best.Pa)), shift(toLoc(best.Pb))] },
        seed: nextSeed(), matrix: lotMatrix(o, t, y), district, site,
      });
    }
  }

  /** Trees along a green belt: between the outer outline and the block's curb. */
  function beltTrees(outer: P2[], curb: P2[], y: number): void {
    for (let i = 0; i < outer.length; i++) {
      const a = outer[i];
      const b = outer[(i + 1) % outer.length];
      const L = dist(a, b);
      const t = norm([b[0] - a[0], b[1] - a[1]]);
      const n: P2 = [-t[1], t[0]];
      for (let s = 6; s < L - 6; s += 11) {
        for (const d of [5, 12]) {
          const x = a[0] + t[0] * s + n[0] * d + rng.range(-2, 2);
          const z = a[1] + t[1] * s + n[1] * d + rng.range(-2, 2);
          if (inPoly(x, z, outer) && !inPoly(x, z, curb) && rng.chance(0.8)) extraTrees.push(x, y, z, 0.8 + rng.range(0, 0.5), rng.chance(0.25) ? 1 : 0);
        }
      }
    }
  }

  function groveTrees(A: P2[], placed: Rect4[], y: number, density = 0.65): void {
    const xs = A.map((p) => p[0]);
    const zs = A.map((p) => p[1]);
    const x0 = Math.min(...xs);
    const x1 = Math.max(...xs);
    const z0 = Math.min(...zs);
    const z1 = Math.max(...zs);
    for (let x = x0 + 4; x < x1; x += 9) {
      for (let z = z0 + 4; z < z1; z += 9) {
        const px = x + rng.range(-3, 3);
        const pz = z + rng.range(-3, 3);
        if (!inPoly(px, pz, A) || !rng.chance(density)) continue;
        const probe = rectAt([px - 2, pz - 2], [1, 0], [0, 1], 4, 4);
        if (placed.some((r) => quadsOverlap(r, probe, 0))) continue;
        extraTrees.push(px, y, pz, 0.7 + rng.range(0, 0.5), rng.chance(0.2) ? 1 : 0);
      }
    }
  }

  // ---- 4. Highways: trim them to the edge of the built-up area and join them to the nearest junction.
  const built = (x: number, z: number) => pads.some((p) => inPolyGrow(x, z, p.pts, 14)) || nodes.some((n) => Math.hypot(n.x - x, n.z - z) < 14);
  for (const l of map.links) {
    if (l.kind !== 'highway') continue;
    let pts = l.pts;
    while (pts.length > 2 && built(pts[0].x, pts[0].z)) pts = pts.slice(1);
    while (pts.length > 2 && built(pts[pts.length - 1].x, pts[pts.length - 1].z)) pts = pts.slice(0, -1);
    const join = (p: LinkPoint): LinkPoint[] => {
      // The nearest junction the join can reach without cutting across a block.
      const crosses = (n: RoadNode) => {
        const L = Math.hypot(n.x - p.x, n.z - p.z);
        for (let d = 8; d < L - 8; d += 4) {
          const x = p.x + ((n.x - p.x) * d) / L;
          const z = p.z + ((n.z - p.z) * d) / L;
          if (pads.some((pd) => pd.street && inPolyGrow(x, z, pd.pts, 1))) return true;
        }
        return false;
      };
      const cands = nodes.filter((n) => !n.rail).map((n) => ({ n, d: Math.hypot(n.x - p.x, n.z - p.z) })).filter((c) => c.d <= 500).sort((a, b) => a.d - b.d).slice(0, 16);
      const pick = cands.find((c) => !crosses(c.n)) ?? cands[0];
      const best = pick?.n ?? null;
      const bd = pick?.d ?? Infinity;
      if (!best || bd > 500) return [];
      const out: LinkPoint[] = [];
      const steps = Math.max(1, Math.round(bd / 6));
      for (let q = 0; q < steps; q++) {
        const t = q / steps;
        out.push({ x: best.x + (p.x - best.x) * t, z: best.z + (p.z - best.z) * t, y: 0 });
      }
      return out;
    };
    pts = [...join(pts[0]), ...pts, ...join(pts[pts.length - 1]).reverse()];
    const gr = pts.map((p) => hAt(p.x, p.z));
    const ys = pts.map((_, q) => {
      let s = 0;
      let n = 0;
      for (let w = Math.max(0, q - 10); w <= Math.min(gr.length - 1, q + 10); w++) {
        s += gr[w];
        n++;
      }
      return Math.max(1.8, s / n);
    });
    const nearNode = (p: LinkPoint) => nodes.find((n) => Math.hypot(n.x - p.x, n.z - p.z) < 1);
    const n0 = nearNode(pts[0]);
    const n1 = nearNode(pts[pts.length - 1]);
    for (let q = 0; q < pts.length; q++) {
      let y = ys[q];
      if (n0) y += (n0.y - ys[0]) * Math.max(0, 1 - q / 12);
      if (n1) y += (n1.y - ys[pts.length - 1]) * Math.max(0, 1 - (pts.length - 1 - q) / 12);
      pts[q] = { x: pts[q].x, z: pts[q].z, y };
    }
    l.pts = pts;
    gradeAlong(map, pts, l.width);
  }

  // ---- 4'. The port: a container terminal built out into the water off the port district (berths and
  // ship-to-shore cranes on both sides where the water allows, ships alongside), joined to the city by
  // reclaimed land carrying the access road, a gate complex, a truck park and an empty-container depot.
  // Placed once the highways join the streets, so its road joins the network they make.
  const cranes: Crane[] = [];
  const ships: Ship[] = [];
  const portLand: PortLand[] = [];
  {
    const cfg = cfgs.find((c) => c.site === cityIdx);
    if (cfg) {
      const v = cfg.v;
      const along: P2 = [v[1], -v[0]];
      // The port road joins the main road network: the biggest connected set of streets, never a cut-off
      // fragment (a stretch of coast road the water split off, a stray loop) that would leave the port
      // reachable only from itself.
      const street = roads.filter((r) => !r.rail);
      const mainNodes = mainNetwork(street, nodes, map.links);
      const onRoad = segmentIndex([
        ...street,
        ...map.links.filter((l) => l.kind === 'highway').flatMap((l) => l.pts.slice(1).map((q, i) => ({ ax: l.pts[i].x, az: l.pts[i].z, bx: q.x, bz: q.z, hw: l.width / 2 }))),
      ]);
      const streetPads = pads.filter((pd) => pd.street);
      const inStreetPad = (x: number, z: number, g: number) => streetPads.some((pd) => inPolyGrow(x, z, pd.pts, g));
      const LW = 34; // half width of the reclaimed strip
      /**
       * The access route from the gate to a junction: reclaimed land (the strip) from the gate until it
       * would meet the blocks round the junction, then a short road over dry ground. Null if the way
       * crosses blocks, other roads, high ground or the bridge, or the last stretch would be over water.
       */
      const accessTo = (gate: P2, nd: RoadNode): { g: P2; landLen: number } | null => {
        const D = Math.hypot(nd.x - gate[0], nd.z - gate[1]);
        const g: P2 = [(nd.x - gate[0]) / D, (nd.z - gate[1]) / D];
        const side: P2 = [-g[1], g[0]];
        let landLen = -1;
        for (let s = 0; s <= D; s += 5) {
          const x = gate[0] + g[0] * s;
          const z = gate[1] + g[1] * s;
          const toNode = D - s;
          if (toNode > nd.r + 10 && (onRoad(x, z, 4) || inStreetPad(x, z, 3))) return null;
          if (nearBridge(x, z, 40)) return null;
          if (landLen < 0) {
            // The strip ends where it would run into blocks (its sides included) or reaches the junction.
            const blocked = toNode < 30 || [-LW, 0, LW].some((o) => inStreetPad(x + side[0] * o, z + side[1] * o, 4) || onRoad(x + side[0] * o, z + side[1] * o, 3));
            if (blocked) landLen = Math.max(0, s - 6);
            else if (heightAt(map, x, z) > 7) return null; // a cutting through high ground
          } else if (h0(x, z) < 0.4 && toNode > nd.r) return null; // the open road must not run over water
        }
        if (landLen < 0) landLen = Math.max(0, D - 30);
        return { g, landLen };
      };
      type Cand = { W: number; L: number; o: P2; n: P2; t: P2; coast: P2; gate: P2; berths: number[]; nd: RoadNode; g: P2; landLen: number; score: number };
      let pick = null as Cand | null;
      for (const [W, L] of [[150, 300], [120, 260], [90, 220]] as [number, number][]) {
        for (const strict of [true, false]) {
          for (let u = -cfg.R * 1.6; u <= cfg.R * 1.6; u += 30) {
            // March seaward from inland to the coast.
            let coast: P2 | null = null;
            for (let w = cfg.R * 0.8; w > -cfg.R * 1.2; w -= 6) {
              const x = cfg.c[0] + along[0] * u + v[0] * w;
              const z = cfg.c[1] + along[1] * u + v[1] * w;
              if (h0(x, z) < 0) {
                coast = [x + v[0] * 6, z + v[1] * 6];
                break;
              }
            }
            if (!coast) continue;
            const inland: P2 = [coast[0] + v[0] * 60, coast[1] + v[1] * 60];
            const d = cfg.district(inland[0], inland[1]);
            if (strict ? d !== 'port' && d !== 'industrial' : d === 'cbd' || d === 'oldtown' || d === 'elite') continue;
            const n: P2 = [-v[0], -v[1]]; // seaward
            const t: P2 = [n[1], -n[0]];
            const o: P2 = [coast[0] - n[0] * 25 - t[0] * W / 2, coast[1] - n[1] * 25 - t[1] * W / 2];
            let wet = 0;
            let tests = 0;
            let bad = false;
            for (let a = 0.1; a < 1; a += 0.2) {
              for (let c = 0.25; c < 1; c += 0.15) {
                const x = o[0] + t[0] * W * a + n[0] * L * c;
                const z = o[1] + t[1] * W * a + n[1] * L * c;
                tests++;
                if (h0(x, z) < -1.5) wet++;
                if (nearBridge(x, z, 70) || map.islands.some((i) => Math.hypot(i.x - x, i.z - z) < i.r * 1.4 + 60)) bad = true;
              }
            }
            if (bad || wet < tests * (strict ? 0.7 : 0.5)) continue;
            // The terminal itself must keep clear of the city's blocks and streets.
            if (rectSamples(rectAt(o, t, n, W, L), 6).some(([x, z]) => onRoad(x, z, 4) || inStreetPad(x, z, 4))) continue;
            // Berths: each side with deep water along it gets cranes and a ship.
            const berths = [-1, 1].filter((side) => {
              for (let c = 0.3; c < 1; c += 0.15) {
                const x = o[0] + t[0] * (W / 2 + side * (W / 2 + 22)) + n[0] * L * c;
                const z = o[1] + t[1] * (W / 2 + side * (W / 2 + 22)) + n[1] * L * c;
                if (h0(x, z) > -3 || nearBridge(x, z, 60)) return false;
              }
              return true;
            });
            if (!berths.length) continue;
            // The nearest main-network junction with a clear way to it.
            const gate: P2 = [coast[0] - n[0] * 25, coast[1] - n[1] * 25];
            const near = mainNodes
              .map((nd) => ({ nd, d: Math.hypot(nd.x - gate[0], nd.z - gate[1]) }))
              .filter((c) => c.d < 1100)
              .sort((a, b) => a.d - b.d)
              .slice(0, 8);
            for (const { nd, d: dd } of near) {
              const way = accessTo(gate, nd);
              if (!way) continue;
              // Short links win; a port near the middle of the waterfront beats one far along it; the
              // landside wants room for the gate, the truck park and the depot (~130 m of strip).
              const score = dd + Math.abs(u) * 0.12 + (strict ? 0 : 120) + Math.max(0, 130 - way.landLen) * 2.5;
              if (!pick || score < pick.score) pick = { W, L, o, n, t, coast, gate, berths, nd, g: way.g, landLen: way.landLen, score };
              break;
            }
          }
        }
        if (pick) break;
      }
      if (pick) {
        const { W, L, o, n, t, coast, gate, berths, nd: best, g, landLen } = pick;
        const top = 3.2;
        const P = rectAt(o, t, n, W, L) as P2[];
        pads.push({ pts: polyArea(P) > 0 ? P : P.slice().reverse(), top, bottom: -16, inner: '#a9a59c', street: false, district: 'port' });
        blockList.push({ pts: P.slice(), district: 'port' });
        // The container yard covers the terminal, its gate facing the land.
        const lo: P2 = [o[0] + t[0] * 4 + n[0] * 2, o[1] + t[1] * 4 + n[1] * 2];
        lots.push({ plan: { kind: 'port', w: W - 8, d: L - 6, label: 'Container Terminal' }, seed: nextSeed(), matrix: lotMatrix(lo, t, top - 0.01), district: 'port', site: cityIdx });
        labels.push({ text: 'Container Terminal', sub: '', x: coast[0] + n[0] * L * 0.5, y: top + 60, z: coast[1] + n[1] * L * 0.5, kind: 'landmark' });
        const craneColor = rng.pick(['#c0392b', '#1f6fb5', '#e0e0e0', '#d4a017']);
        for (const side of berths) {
          const edgeOff = side > 0 ? W - 1 : 1;
          const out: P2 = [t[0] * side, t[1] * side];
          for (let c = 50; c < L - 20; c += 48) cranes.push({ x: o[0] + t[0] * edgeOff + n[0] * c, z: o[1] + t[1] * edgeOff + n[1] * c, y: top, rot: rotFromOut(out), color: craneColor });
          const len = Math.min(L * 0.85, 230);
          const beam = len > 200 ? 34 : 28;
          const cx = o[0] + t[0] * (W / 2 + side * (W / 2 + beam / 2 + 3)) + n[0] * (L * 0.55);
          const cz = o[1] + t[1] * (W / 2 + side * (W / 2 + beam / 2 + 3)) + n[1] * (L * 0.55);
          ships.push({ x: cx, z: cz, rot: DM.atan2(n[0], n[1]), len, beam, seed: nextSeed() });
        }
        // Landside: reclaimed land from the terminal's gate towards the junction, carrying the road, with
        // the gate complex, truck park and container depot on it.
        const side: P2 = [-g[1], g[0]];
        if (landLen > 30) {
          const A: P2 = [gate[0] + side[0] * LW, gate[1] + side[1] * LW];
          const B: P2 = [gate[0] - side[0] * LW, gate[1] - side[1] * LW];
          const strip: P2[] = [A, [A[0] + g[0] * landLen, A[1] + g[1] * landLen], [B[0] + g[0] * landLen, B[1] + g[1] * landLen], B];
          const stripPts = polyArea(strip) > 0 ? strip : strip.slice().reverse();
          const sc = centroid(stripPts);
          forDisc(map, sc[0], sc[1], landLen / 2 + LW + 40, (k, x, z) => {
            if (inPoly(x, z, stripPts)) map.heights[k] = top - 0.4;
            else {
              const dd = distToPoly(x, z, stripPts);
              if (dd < 30 && !pads.some((pd) => pd.street && inPolyGrow(x, z, pd.pts, 2))) map.heights[k] = map.heights[k] + (top - 0.45 - map.heights[k]) * smoothstep(30, 0, dd);
            }
          });
          pads.push({ pts: stripPts, top: top - 0.05, bottom: -16, inner: '#8f8c86', street: false, district: 'port' });
          blockList.push({ pts: stripPts.slice(), district: 'port' });
          portLand.push({ x: gate[0], z: gate[1], y: top - 0.05, rot: DM.atan2(g[0], g[1]), len: landLen, w: LW, roadHw: 6, seed: nextSeed() });
        }
        const end: P2 = [gate[0] + g[0] * landLen, gate[1] + g[1] * landLen];
        if (landLen > 1) roads.push({ ax: gate[0], az: gate[1], ay: top, bx: end[0], bz: end[1], by: top, hw: 6, arterial: true });
        roads.push({ ax: end[0], az: end[1], ay: top, bx: best.x, bz: best.z, by: best.y, hw: 6, arterial: true });
      }
    }
  }

  // ---- 4a. The motorway: routed now, so the airport road, the power station and the farms keep clear of
  // it; its heights and bridges come once every road outside the city exists.
  const mwPlan = planMotorway(map, nodes);
  const reserved: P2[][] = [];
  let mwLink: Link | null = null;
  if (mwPlan?.newLink) {
    // A new city entry road for the interchange: on the ground, graded in.
    const L = mwPlan.link.pts;
    const gr = L.map((p) => hAt(p.x, p.z));
    L.forEach((p, q) => {
      let sum = 0;
      let n = 0;
      for (let w = Math.max(0, q - 8); w <= Math.min(gr.length - 1, q + 8); w++) {
        sum += gr[w];
        n++;
      }
      p.y = Math.max(1.8, sum / n);
    });
    const n0 = nodes.find((n) => Math.hypot(n.x - L[0].x, n.z - L[0].z) < 1);
    if (n0) for (let q = 0; q < Math.min(12, L.length); q++) L[q].y += (n0.y - L[q].y) * (1 - q / 12);
    gradeAlong(map, L, 10);
    map.links.push(mwPlan.link);
  }
  if (mwPlan) {
    const half = map.size / 2;
    mwLink = { kind: 'motorway', from: -1, to: -1, width: MW.half * 2, pts: mwPlan.path.filter(([x, z]) => Math.abs(x) < half && Math.abs(z) < half).map(([x, z]) => ({ x, z, y: 0 })) };
    map.links.push(mwLink);
    const ring: P2[] = [];
    for (let k = 0; k < 24; k++) ring.push([mwPlan.I[0] + DM.cos((k / 24) * Math.PI * 2) * 250, mwPlan.I[1] + DM.sin((k / 24) * Math.PI * 2) * 250]);
    reserved.push(ring);
  }

  // ---- 4b. The airport: flat open land outside the built-up areas, approaches clear.
  const airport = placeAirport();

  // ---- 4c. The power station beyond the city, its gate facing the road that serves it.
  const out = outskirts(map, rng, lots, pads, roads, nodes, labels, nextSeed, h0, dryFlat, reserved);
  const powerPad = out.power();

  // ---- 4c'. The motorway's profile, bridges and interchange.
  let motorway: Motorway | null = null;
  if (mwPlan && mwLink) {
    map.links.splice(map.links.indexOf(mwLink), 1);
    motorway = finishMotorway(map, mwPlan, roads);
    const ic = motorway.interchange;
    labels.push({ text: 'City Interchange', sub: 'Motorway M1', x: ic.x, y: ic.y + 45, z: ic.z, kind: 'landmark' });
  }

  // ---- 4d. The railway: over the bridge, through the city on a viaduct, past each town's new station
  // and off the map.
  const cs = lots.find((l) => l.plan.civic === 'trainStation');
  const central: P2 | null = cs ? [cs.matrix.elements[12] + cs.matrix.elements[0] * cs.plan.w / 2 + cs.matrix.elements[8] * cs.plan.d / 2, cs.matrix.elements[14] + cs.matrix.elements[2] * cs.plan.w / 2 + cs.matrix.elements[10] * cs.plan.d / 2] : null;
  const railway = railEnds ? routeRailway(map, railEnds, railCity, bridge ?? null, labels, roads, nodes, central, [...(powerPad ? [powerPad] : []), ...reserved]) : null;

  // ---- 5. Farmland: the farm sites filled with farms along farm tracks.
  out.farms(railway);

  // ---- 5b. Last check: a lot that ends up over a road (any road: streets, highways' joins, rural roads)
  // is dropped, label and all.
  {
    const hit = segmentIndex(roads.filter((r) => !r.rail).map((r) => ({ ...r, hw: r.hw - 0.3 })));
    const v = new THREE.Vector3();
    for (let i = lots.length - 1; i >= 0; i--) {
      const l = lots[i];
      let bad = false;
      const na = Math.max(10, Math.ceil(l.plan.w / 2));
      const nb = Math.max(10, Math.ceil(l.plan.d / 2));
      for (let ka = 0; ka <= na && !bad; ka++) {
        for (let kb = 0; kb <= nb && !bad; kb++) {
          v.set(l.plan.w * (0.02 + (0.96 * ka) / na), 0, l.plan.d * (0.02 + (0.96 * kb) / nb)).applyMatrix4(l.matrix);
          if (l.plan.poly && !inPoly(l.plan.w * (0.02 + (0.96 * ka) / na), l.plan.d * (0.02 + (0.96 * kb) / nb), l.plan.poly)) continue;
          if (hit(v.x, v.z, 0)) bad = true;
        }
      }
      if (!bad) continue;
      lots.splice(i, 1);
      if (l.plan.label) {
        const c = new THREE.Vector3(l.plan.w / 2, 0, l.plan.d / 2).applyMatrix4(l.matrix);
        const k = labels.findIndex((lb) => lb.text === l.plan.label && Math.hypot(lb.x - c.x, lb.z - c.z) < 5);
        if (k >= 0) labels.splice(k, 1);
      }
    }
  }

  // ---- 6. Ground under everything built (hidden just below), trees cleared.
  for (const p of pads) {
    const c = centroid(p.pts);
    const r = Math.max(...p.pts.map((q) => dist(q, c)));
    forDisc(map, c[0], c[1], r + 2, (k, x, z) => {
      if (inPoly(x, z, p.pts)) map.heights[k] = Math.min(map.heights[k], p.bottom + 1);
    });
  }
  for (const r of roads) gradeAlong(map, segPts(r), r.hw * 2, true);
  for (const n of nodes) forDisc(map, n.x, n.z, n.r + 1, (k) => (map.heights[k] = Math.min(map.heights[k], n.y - 0.3)));
  clearTrees(map, pads, roads);

  for (const s of sites) {
    if (s.kind === 'farm' || s.kind === 'airport') continue;
    labels.push({ text: s.name, sub: s.kind === 'city' ? 'City' : s.kind === 'town' ? 'Town' : 'Island district', x: s.x, y: Math.max(0, hAt(s.x, s.z)) + 160, z: s.z, kind: 'site' });
  }
  // ---- 7. Beaches and lighthouses on the sand left free.
  // The ground stays under the motorway, the highways and the railway, whatever was graded near them.
  capGround(map, motorway, railway);
  const { beaches, lighthouses } = planBeaches({ map, rng: new RNG(hashSeed(seed, 0xbeac)), roads, lots, pads, portLand, railway, motorway, labels });
  return { plan: planInfo, blocks: blockList, port: { cranes, ships, land: portLand }, airport, railway, motorway, bridgeRoad, lots, roads, nodes, pads, labels, trees: extraTrees, beaches, lighthouses, ms: performance.now() - t0 };
}

// ---------------------------------------------------------------- road shapes





/** Split a polyline into runs whose points (sampled every 8 m) are all valid. */
function runsOf(pts: P2[], valid: (x: number, z: number) => boolean): P2[][] {
  const out: P2[][] = [];
  let cur: P2[] = [];
  let lastValid: P2 | null = null;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const n = Math.max(1, Math.ceil(dist(a, b) / 8));
    for (let k = i === 0 ? 0 : 1; k <= n; k++) {
      const p: P2 = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
      if (valid(p[0], p[1])) {
        // Keep the polyline's own vertices, plus the first point of a run.
        if (!cur.length || k === n) cur.push(p);
        lastValid = p;
      } else {
        // End the run at its last valid sample.
        if (lastValid && cur.length && cur[cur.length - 1] !== lastValid) cur.push(lastValid);
        if (cur.length >= 2) out.push(cur);
        cur = [];
        lastValid = null;
      }
    }
  }
  if (cur.length >= 2) out.push(cur);
  return out;
}

/** Distance to, and direction of, the polygon edge nearest to p. */
function nearestEdge(p: P2, poly: P2[]): { dist: number; ang: number } {
  let best = { dist: Infinity, ang: 0 };
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)));
    const d = Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dz * t);
    if (d < best.dist) best = { dist: d, ang: DM.atan2(dz, dx) };
  }
  return best;
}

function runLen(p: P2[]): number {
  let s = 0;
  for (let i = 0; i + 1 < p.length; i++) s += dist(p[i], p[i + 1]);
  return s;
}

/** Pieces of segment pq outside all the given convex quads. */
function subtractRects(p: P2, q: P2, rects: Rect4[]): P2[][] {
  let pieces: [P2, P2][] = [[p, q]];
  for (const r of rects) {
    const next: [P2, P2][] = [];
    for (const [a, b] of pieces) {
      const inside = clipToPoly(a, b, r as unknown as P2[]);
      if (!inside.length) {
        next.push([a, b]);
        continue;
      }
      // Complement of the inside pieces along ab.
      const L = dist(a, b);
      const ts = inside.map(([s, e]) => [dist(a, s) / L, dist(a, e) / L].sort((x, y) => x - y)).sort((x, y) => x[0] - y[0]);
      let t = 0;
      for (const [s, e] of ts) {
        if (s - t > 1e-3) next.push([lerp(a, b, t), lerp(a, b, s)]);
        t = Math.max(t, e);
      }
      if (1 - t > 1e-3) next.push([lerp(a, b, t), b]);
    }
    pieces = next;
  }
  return pieces.filter(([a, b]) => dist(a, b) > 20).map(([a, b]) => [a, b]);
}

// ---------------------------------------------------------------- specials

/** How far above its ground a landmark's label floats (clear of the top of the tall ones). */
function labelLift(p: LotPlan): number {
  if (p.form === 'supertall') return 640;
  if (p.civic === 'observationTower') return 290;
  if (p.civic === 'minar') return 90;
  if (p.civic === 'monumentGate') return 65;
  if (p.civic === 'museum') return 50;
  return 35;
}

function citySpecials(rng: RNG, c: P2, v: P2, along: P2, R: number, indSign: number, bias: CityPlan['landmarkBias'], rail: P2[] = []): SpecialReq[] {
  const out: SpecialReq[] = [];
  const at = (u: number, w: number): P2 => [c[0] + along[0] * u + v[0] * w, c[1] + along[1] * u + v[1] * w];
  const near = (p: P2, k = 1) => (x: number, z: number) => -Math.hypot(x - p[0], z - p[1]) * k;
  const pref = (want: District[]) => (_x: number, _z: number, d: District) => (want.includes(d) ? 0 : -500);
  const notInd = (_x: number, _z: number, d: District) => (d === 'industrial' ? -Infinity : 0);
  const all = (...fs: SpecialReq['score'][]) => (x: number, z: number, d: District) => fs.reduce((s, f) => s + f(x, z, d), 0);
  const civic = (form: CivicForm, label: string | undefined, score: SpecialReq['score'], extra: Partial<LotPlan> = {}) => {
    const r = CIVIC_LOTS[form];
    out.push({ plan: { kind: 'civic', civic: form, w: (r[0] + r[1]) / 2, d: (r[2] + r[3]) / 2, label, ...extra }, score });
  };
  const worship = (st: WorshipStyle, label: string, score: SpecialReq['score']) => {
    const r = WORSHIP_STYLES[st].lot;
    out.push({ plan: { kind: 'worship', worship: st, w: (r[0] + r[1]) / 2, d: (r[2] + r[3]) / 2, label }, score });
  };
  const hotel = (st: HotelStyle, label: string, score: SpecialReq['score']) => {
    const r = HOTEL_LOTS[st];
    out.push({ plan: { kind: 'hotel', hotel: st, w: (r[0] + r[1]) / 2, d: (r[2] + r[3]) / 2, label }, score });
  };
  const landing = at(0, -R * 0.3);
  // The central station sits on the railway, a little inland of the waterfront.
  const railD = (x: number, z: number) => {
    let d = Infinity;
    for (let i = 0; i + 1 < rail.length; i++) d = Math.min(d, distSeg([x, z], rail[i], rail[i + 1]));
    return d;
  };
  const stationAt = rail.length > 3 ? rail[Math.min(rail.length - 1, 6)] : landing;
  civic('trainStation', 'Central Station', all((x, z) => -railD(x, z) * 6, near(stationAt, 0.5), notInd), { form: 'through' });
  hotel(rng.pick<HotelStyle>(['sail', 'skypark', 'archTwin']), 'Landmark Hotel', all(near(at(rng.range(-0.3, 0.3) * R, -R * 0.22), 1), notInd));
  // The skyline's landmark: a supertall in the heart of the business district.
  out.push({ plan: { kind: 'tower', form: 'supertall', w: 54, d: 54, label: rng.pick(['Sky Tower', 'Horizon Tower', 'Crown Tower', 'Pinnacle Tower']) }, score: all(pref(['cbd']), near(at(rng.range(-0.15, 0.15) * R, rng.range(-0.1, 0.1) * R), 1), notInd) });
  hotel(rng.pick<HotelStyle>(['pyramid', 'cylinders', 'terraced']), 'Grand Hotel', all(pref(['cbd', 'inner']), near(at(rng.range(-0.3, 0.3) * R, R * 0.05)), notInd));
  const B = (p: P2) => at(p[0] * R, p[1] * R);
  worship(rng.pick<WorshipStyle>(['mughal', 'ottoman', 'modernMosque']), 'Grand Mosque', all(near(B(bias.mosque), 0.6), notInd));
  civic('stadium', 'Stadium', all(pref(['midres', 'suburb', 'elite']), near(B(bias.stadium), 0.3), notInd), { form: rng.pick(['classic', 'bowl', 'round', 'horseshoe', 'oculus', 'domed', 'athletics', 'cricket']) });
  civic('university', 'University', all(pref(['suburb', 'midres', 'elite']), near(B(bias.university), 0.3), notInd));
  civic('hospital', 'General Hospital', all(pref(['inner', 'midres']), near(B(bias.hospital), 0.4), notInd));
  civic('park', 'Central Park', all(pref(['inner', 'midres']), near(at(0, R * 0.3), 0.6), notInd));
  civic('highSchool', undefined, all(pref(['midres', 'suburb']), near(at(rng.range(-0.7, 0.7) * R, R * 0.6), 0.2), notInd));
  civic('highSchool', undefined, all(pref(['midres', 'suburb']), near(at(rng.range(-0.7, 0.7) * R, R * 0.9), 0.2), notInd));
  civic('zoo', 'Zoo', all(pref(['suburb']), near(at(rng.range(-0.7, 0.7) * R, R * 0.9), 0.2), notInd));
  civic('wasteYard', undefined, (x, z, d) => (d === 'industrial' ? 0 : -Infinity));
  civic('busStand', 'Bus Terminal', all(pref(['inner', 'midres']), near(at(indSign * R * 0.3, R * 0.25), 0.3), notInd));
  for (let k = 0; k < 6; k++) civic('primarySchool', undefined, all(pref(['midres', 'suburb']), near(at(rng.range(-1, 1) * R, rng.range(0.2, 1.1) * R), 0.15), notInd));
  for (let k = 0; k < 3; k++) civic('park', undefined, all(pref(['midres', 'suburb']), near(at(rng.range(-1, 1) * R, rng.range(0.3, 1.1) * R), 0.15), notInd));
  worship(rng.pick<WorshipStyle>(['gothic', 'dravidian', 'gurdwara', 'orthodox', 'stupa']), rng.pick(['Cathedral', 'Temple', 'Gurdwara', 'Old Church', 'Monastery']), all(pref(['inner', 'midres']), near(at(rng.range(-0.6, 0.6) * R, R * 0.5), 0.2), notInd));
  // More landmarks, from their own random stream so the rest of the plan keeps its draws: an observation
  // tower out towards the water, a triumphal gate on the way to the central park, a domed museum by the
  // park and a monument tower in a garden further out.
  const lr = new RNG(hashSeed(Math.round(c[0] * 10), Math.round(c[1] * 10), 0x1a9d));
  civic('observationTower', lr.pick(['City Tower', 'Lookout Tower', 'Skyline Tower', 'TV Tower']), all(pref(['inner', 'midres', 'cbd']), near(at((lr.chance(0.5) ? 1 : -1) * R * lr.range(0.3, 0.5), -R * 0.15), 0.5), notInd));
  civic('monumentGate', lr.pick(['Victory Gate', 'Freedom Gate', 'Unity Gate', 'Gateway Arch']), all(pref(['inner', 'cbd', 'midres']), near(at(lr.range(-0.15, 0.15) * R, R * 0.15), 0.6), notInd));
  civic('museum', lr.pick(['National Museum', 'City Museum', 'Museum of Art', 'History Museum']), all(pref(['inner', 'midres']), near(at(lr.range(-0.3, 0.3) * R, R * 0.32), 0.5), notInd));
  civic('minar', lr.pick(['Freedom Minar', 'Victory Column', 'Unity Monument', 'Independence Minar']), all(pref(['midres', 'inner', 'suburb']), near(at(lr.range(-0.5, 0.5) * R, R * 0.55), 0.3), notInd));
  // The theme park: out along the waterfront, away from downtown.
  civic('themePark', rng.pick(['Funland', 'Joyland', 'Adventure Kingdom', 'Galaxy Park']), all(pref(['midres', 'suburb', 'elite']), near(at((rng.chance(0.5) ? 1 : -1) * R * rng.range(0.55, 0.85), R * 0.15), 0.5), notInd));
  return out;
}

function townSpecials(rng: RNG, c: P2, R: number): SpecialReq[] {
  const near = (r0: number, k = 0.5) => (x: number, z: number) => -Math.abs(Math.hypot(x - c[0], z - c[1]) - r0) * k;
  const plan = (form: CivicForm, label?: string): LotPlan => {
    const r = CIVIC_LOTS[form];
    return { kind: 'civic', civic: form, w: (r[0] + r[1]) / 2, d: (r[2] + r[3]) / 2, label };
  };
  const ws = rng.pick<WorshipStyle>(['localMosque', 'colonial', 'nagara', 'localMosque']);
  const wr = WORSHIP_STYLES[ws].lot;
  return [
    { plan: { kind: 'worship', worship: ws, w: wr[1], d: wr[3], label: 'Jamia Masjid' }, score: near(0, 1) },
    { plan: plan('primarySchool'), score: near(R * 0.45) },
    { plan: plan('park'), score: near(R * 0.5) },
    { plan: plan('clinic'), score: near(R * 0.25) },
    { plan: plan('highSchool'), score: near(R * 0.75, 0.3) },
    { plan: { kind: 'retail', form: 'gasStation', w: 40, d: 36 }, score: near(R * 0.85, 0.3) },
  ];
}

function islandSpecials(rng: RNG, c: P2, v: P2, R: number): SpecialReq[] {
  const st = rng.pick<HotelStyle>(['skypark', 'sail', 'archTwin', 'pyramid', 'terraced']);
  const r = HOTEL_LOTS[st];
  const rr = HOTEL_LOTS.resort;
  return [
    { plan: { kind: 'hotel', hotel: st, w: r[0], d: r[2], label: 'Island Resort' }, score: (x, z) => -Math.hypot(x - c[0], z - c[1]) },
    { plan: { kind: 'hotel', hotel: 'resort', w: rr[0], d: rr[2], label: 'Beach Resort' }, score: (x, z) => (x - c[0]) * v[0] + (z - c[1]) * v[1] },
    { plan: { kind: 'civic', civic: 'park', w: 70, d: 60 }, score: () => 0 },
  ];
}

export function specialRange(p: LotPlan): [number, number, number, number] {
  if (p.kind === 'civic' && p.civic) return CIVIC_LOTS[p.civic];
  if (p.kind === 'worship' && p.worship) return WORSHIP_STYLES[p.worship].lot;
  if (p.kind === 'hotel' && p.hotel) return HOTEL_LOTS[p.hotel];
  if (p.kind === 'power' && p.power) return POWER_LOTS[p.power];
  if (p.kind === 'farm' && p.farm) return FARM_LOTS[p.farm];
  return [p.w, p.w, p.d, p.d];
}

// ---------------------------------------------------------------- outskirts

function outskirts(
  map: TerrainMap, rng: RNG, lots: CityLot[], pads: Pad[], roads: Road[], nodes: RoadNode[], labels: CityLabel[],
  nextSeed: () => number, h0: (x: number, z: number) => number, dryFlat: (x: number, z: number) => boolean, reserved: P2[][],
): { power: () => P2[] | null; farms: (railway: Railway | null) => void } {
  const city = map.sites.find((s) => s.kind === 'city')!;
  const occupied = (x: number, z: number, r: number) =>
    map.sites.some((s) => s.kind !== 'farm' && outlineDn(s, x, z) < 1.05) ||
    pads.some((p) => inPolyGrow(x, z, p.pts, r)) ||
    reserved.some((p) => inPolyGrow(x, z, p, r)) ||
    map.lakes.some((l) => Math.hypot(l.x - x, l.z - z) < l.r * 1.6 + r) ||
    map.links.some((l) => l.pts.some((p) => Math.hypot(p.x - x, p.z - z) < r + l.width));
  /** A lot centred at (cx, cz) whose front faces -n; false if the ground won't take it. */
  const standalone = (cx: number, cz: number, nx: number, nz: number, plan: LotPlan, site: number, label: string | null, extra?: (x: number, z: number) => boolean): boolean => {
    const t: P2 = [nz, -nx];
    const n: P2 = [nx, nz];
    const o: P2 = [cx - t[0] * plan.w * 0.5 - n[0] * plan.d * 0.5, cz - t[1] * plan.w * 0.5 - n[1] * plan.d * 0.5];
    const corners = rectAt(o, t, n, plan.w, plan.d);
    const probe: P2[] = [...corners, [cx, cz]];
    for (let a = 0.25; a < 1; a += 0.25) for (let b = 0.25; b < 1; b += 0.25) probe.push([o[0] + t[0] * plan.w * a + n[0] * plan.d * b, o[1] + t[1] * plan.w * a + n[1] * plan.d * b]);
    for (const [x, z] of probe) if (!dryFlat(x, z) || occupied(x, z, 6) || extra?.(x, z)) return false;
    let top = -Infinity;
    let low = Infinity;
    for (const [x, z] of corners) {
      top = Math.max(top, h0(x, z));
      low = Math.min(low, h0(x, z));
    }
    if (top - low > 9) return false;
    top = (top + low) / 2 + 0.2;
    lots.push({ plan, seed: nextSeed(), matrix: lotMatrix(o, t, top), district: 'rural', site });
    pads.push({ pts: corners.slice() as P2[], top: top + 0.01, bottom: low - 1.5, inner: '#7d9a55', street: false });
    const r = Math.hypot(plan.w, plan.d) / 2;
    forDisc(map, cx, cz, r + 30, (k, x, z) => {
      if (inPoly(x, z, corners)) map.heights[k] = Math.min(map.heights[k], top - 0.4);
      else {
        const d = distToPoly(x, z, corners);
        if (d < 30) map.heights[k] = map.heights[k] + (top - 0.05 - map.heights[k]) * smoothstep(30, 0, d);
      }
    });
    if (label) labels.push({ text: label, sub: '', x: cx, y: top + 35, z: cz, kind: 'landmark' });
    return true;
  };
  const nearestNode = (x: number, z: number): { node: RoadNode | null; d: number } => {
    let node: RoadNode | null = null;
    let d = Infinity;
    for (const nd of nodes) {
      if (nd.rail) continue;
      const dd = Math.hypot(nd.x - x, nd.z - z);
      if (dd < d) {
        d = dd;
        node = nd;
      }
    }
    return { node, d };
  };
  const crossesMotorway = (a: { x: number; z: number }, b: { x: number; z: number }) =>
    map.links.some((l) => l.kind === 'motorway' && l.pts.some((p, k) => k > 0 && segIntersects(a.x, a.z, b.x, b.z, l.pts[k - 1].x, l.pts[k - 1].z, p.x, p.z)));
  /** A rural road in ~30 m pieces that follow the ground, graded in (never across the motorway). */
  const ruralRoad = (a: { x: number; z: number; y: number }, b: { x: number; z: number; y: number }, hw: number, bridged = false) => {
    if (!bridged && crossesMotorway(a, b)) return;
    const L = Math.hypot(b.x - a.x, b.z - a.z);
    const steps = Math.max(1, Math.round(L / 30));
    let prev = a;
    for (let k = 1; k <= steps; k++) {
      const f = k / steps;
      const x = a.x + (b.x - a.x) * f;
      const z = a.z + (b.z - a.z) * f;
      const y = k === steps ? b.y : Math.max(1.8, heightAt(map, x, z));
      roads.push({ ax: prev.x, az: prev.z, ay: prev.y, bx: x, bz: z, by: y, hw, arterial: false });
      gradeAlong(map, segPts(roads[roads.length - 1]), hw * 2, false);
      prev = { x, z, y };
    }
  };

  const power = (): P2[] | null => {
    const style = rng.weighted<PowerStyle>([['gas', 30], ['solar', 22], ['coal', 16], ['nuclear', 16], ['wind', 16]]);
    const pr = POWER_LOTS[style];
    const plan: LotPlan = { kind: 'power', power: style, w: rng.range(pr[0], pr[1]), d: rng.range(pr[2], pr[3]) };
    const names: Record<PowerStyle, string> = { gas: 'Gas Power Station', solar: 'Solar Park', coal: 'Coal Power Station', nuclear: 'Nuclear Power Station', wind: 'Wind Farm' };
    for (let attempt = 0; attempt < 600; attempt++) {
      const a = rng.range(0, Math.PI * 2);
      const d = city.r * rng.range(1.1, 1.8) + Math.max(plan.w, plan.d) / 2;
      const cx = city.x + DM.cos(a) * d;
      const cz = city.z + DM.sin(a) * d;
      // The plant faces the junction that serves it, so its road comes straight to the gate and never
      // crosses the site.
      const { node, d: nd } = nearestNode(cx, cz);
      if (!node || nd > 950 || nd < plan.d / 2 + 30) continue;
      const nx = (cx - node.x) / nd;
      const nz = (cz - node.z) / nd;
      const gate = { x: cx - nx * (plan.d / 2 + 4), z: cz - nz * (plan.d / 2 + 4) };
      // The road must stay on dry land and clear of everything else.
      let ok = true;
      for (let s = 25; s < nd - plan.d / 2 - 10 && ok; s += 15) {
        const x = node.x + nx * s;
        const z = node.z + nz * s;
        if (h0(x, z) < 1.2 || map.water[sampleIndex(map, x, z)] !== 0 || pads.some((p) => inPolyGrow(x, z, p.pts, 5)) || map.sites.some((st) => st.kind === 'airport' && outlineDn(st, x, z) < 1.05)) ok = false;
      }
      if (!ok || !standalone(cx, cz, nx, nz, plan, -1, names[style])) continue;
      const y1 = lots[lots.length - 1].matrix.elements[13];
      ruralRoad({ x: node.x, z: node.z, y: node.y }, { x: gate.x, z: gate.z, y: y1 }, 4, true); // the motorway bridges it
      return pads[pads.length - 1].pts;
    }
    return null;
  };

  const farms = (railway: Railway | null): void => {
    const styles: [FarmStyle, number][] = [['crop', 34], ['village', 24], ['dairy', 16], ['orchard', 14], ['greenhouse', 12]];
    const railNear = (x: number, z: number, r: number) => !!railway && railway.line.some((p) => Math.abs(p.x - x) < r && Math.abs(p.z - z) < r && Math.hypot(p.x - x, p.z - z) < r);
    const roadNear = (x: number, z: number, r: number) => roads.some((rd) => distSeg([x, z], [rd.ax, rd.az], [rd.bx, rd.bz]) < rd.hw + r);
    for (const farm of map.sites) {
      if (farm.kind !== 'farm') continue;
      const site = map.sites.indexOf(farm);
      const a = farm.fieldAngle ?? 0;
      const U: P2 = [DM.cos(a), DM.sin(a)];
      const Vv: P2 = [-DM.sin(a), DM.cos(a)];
      // A grid of farms: rows of lots side by side (hedge gaps between), each row fronting a farm track.
      const CW = 162;
      const LD = 140;
      const TRACK = 9;
      const RP = LD + TRACK;
      const ext = farm.r * 1.35;
      const at = (u: number, v: number): P2 => [farm.x + U[0] * u + Vv[0] * v, farm.z + U[1] * u + Vv[1] * v];
      const ku = Math.ceil(ext / CW);
      const kv = Math.ceil(ext / RP);
      const rowsUsed = new Map<number, number[]>();
      const cols = new Map<number, number[]>();
      let made = 0;
      for (let j = -kv; j <= kv; j++) {
        for (let i = -ku; i <= ku; i++) {
          const u0 = i * CW;
          const v0 = j * RP + TRACK;
          const [cx, cz] = at(u0 + CW / 2, v0 + LD / 2);
          if (outlineDn(farm, cx, cz) > 1.12) continue;
          const st = rng.weighted<FarmStyle>(styles);
          const fr = FARM_LOTS[st];
          const fp: LotPlan = { kind: 'farm', farm: st, w: Math.min(fr[1], CW - 7), d: Math.min(fr[3], LD) };
          // Front (-n) faces the row's track at the low-v side.
          const ok = standalone(cx, cz, Vv[0], Vv[1], fp, site, null, (x, z) => railNear(x, z, 26) || roadNear(x, z, 8));
          if (!ok) continue;
          made++;
          rowsUsed.set(j, [...(rowsUsed.get(j) ?? []), i]);
          cols.set(i, [...(cols.get(i) ?? []), j]);
        }
      }
      if (!made) continue;
      labels.push({ text: farm.name, sub: 'Farmland', x: farm.x, y: Math.max(0, heightAt(map, farm.x, farm.z)) + 120, z: farm.z, kind: 'site' });
      // Farm tracks in front of each row, and a spine track through the hedge gap nearest the middle.
      const gy = (p: P2) => Math.max(1.8, heightAt(map, p[0], p[1]));
      for (const [j, is] of rowsUsed) {
        // One track per run of neighbouring farms (so a track never bridges a gap across a road).
        is.sort((p, q) => p - q);
        let r0 = is[0];
        for (let k = 1; k <= is.length; k++) {
          if (k < is.length && is[k] === is[k - 1] + 1) continue;
          const v = j * RP + TRACK / 2;
          const A = at(r0 * CW - 4, v);
          const B = at(is[k - 1] * CW + CW + 4, v);
          ruralRoad({ x: A[0], z: A[1], y: gy(A) }, { x: B[0], z: B[1], y: gy(B) }, 3);
          if (k < is.length) r0 = is[k];
        }
      }
      const rowKeys = [...rowsUsed.keys()];
      let spineI = 0;
      let bestCount = -1;
      for (const [i, js] of cols) {
        const score = js.length * 10 - Math.abs(i);
        if (score > bestCount) {
          bestCount = score;
          spineI = i;
        }
      }
      const jMin = Math.min(...rowKeys);
      const jMax = Math.max(...rowKeys);
      const su = spineI * CW - 3.5;
      const S0 = at(su, jMin * RP + TRACK / 2);
      const S1 = at(su, jMax * RP + TRACK / 2);
      if (jMax > jMin) ruralRoad({ x: S0[0], z: S0[1], y: gy(S0) }, { x: S1[0], z: S1[1], y: gy(S1) }, 2.6);
      // Out to the nearest junction of the road network.
      const ends = [S0, S1];
      let best: { from: P2; node: RoadNode; d: number } | null = null;
      for (const e of ends) {
        const { node, d } = nearestNode(e[0], e[1]);
        if (node && (!best || d < best.d)) best = { from: e, node, d };
      }
      if (best && best.d < 900) ruralRoad({ x: best.from[0], z: best.from[1], y: gy(best.from) }, { x: best.node.x, z: best.node.z, y: best.node.y }, 3);
    }
  };
  return { power, farms };
}

// ---------------------------------------------------------------- geometry helpers

function distSeg(p: P2, a: P2, b: P2): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dz * t);
}

/** Rotation that makes local -z point along `out` (x, z). */
function rotFromOut(out: P2): number {
  return DM.atan2(-out[0], -out[1]);
}

/** Cut every roughly-right-angled (or sharper) corner of a CCW polygon by c metres (Barcelona's xamfrans). */
function chamferPoly(p: P2[], c: number): P2[] {
  const out: P2[] = [];
  const n = p.length;
  for (let i = 0; i < n; i++) {
    const a = p[(i - 1 + n) % n];
    const b = p[i];
    const d = p[(i + 1) % n];
    const l1 = dist(a, b);
    const l2 = dist(b, d);
    const t1 = norm([b[0] - a[0], b[1] - a[1]]);
    const t2 = norm([d[0] - b[0], d[1] - b[1]]);
    const turn = DM.acos(Math.max(-1, Math.min(1, t1[0] * t2[0] + t1[1] * t2[1])));
    // Convex corner (left turn on a CCW outline), turning 60 degrees or more, with room for the cut.
    const cross = t1[0] * t2[1] - t1[1] * t2[0];
    if (cross > 0 && turn > 1.0 && l1 > c * 2.5 && l2 > c * 2.5) {
      out.push([b[0] - t1[0] * c, b[1] - t1[1] * c], [b[0] + t2[0] * c, b[1] + t2[1] * c]);
    } else out.push(b);
  }
  return out;
}

/** The point where the sea meets the land nearest the city centre (when there is no bridge). */
function coastPoint(map: TerrainMap, h0: (x: number, z: number) => number, city: Site): P2 {
  const [sx, sz] = map.seaDir;
  for (let d = 0; d < city.r * 2; d += 10) {
    const x = city.x + sx * d;
    const z = city.z + sz * d;
    if (h0(x, z) < 1.5) return [x - sx * 40, z - sz * 40];
  }
  return [city.x + sx * city.r * 0.6, city.z + sz * city.r * 0.6];
}

const dist = (a: P2, b: P2) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const lerp = (a: P2, b: P2, t: number): P2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
function norm(v: P2): P2 {
  const l = Math.hypot(v[0], v[1]) || 1;
  return [v[0] / l, v[1] / l];
}
function rectAt(o: P2, t: P2, n: P2, w: number, d: number): Rect4 {
  return [o, [o[0] + t[0] * w, o[1] + t[1] * w], [o[0] + t[0] * w + n[0] * d, o[1] + t[1] * w + n[1] * d], [o[0] + n[0] * d, o[1] + n[1] * d]];
}
function centroidR(r: Rect4): P2 {
  return [(r[0][0] + r[2][0]) / 2, (r[0][1] + r[2][1]) / 2];
}
function grow(r: Rect4, m: number): Rect4 {
  const c = centroidR(r);
  const t = norm([r[1][0] - r[0][0], r[1][1] - r[0][1]]);
  const n = norm([r[3][0] - r[0][0], r[3][1] - r[0][1]]);
  return r.map(([x, z]) => {
    const sx = Math.sign((x - c[0]) * t[0] + (z - c[1]) * t[1]);
    const sz = Math.sign((x - c[0]) * n[0] + (z - c[1]) * n[1]);
    return [x + t[0] * sx * m + n[0] * sz * m, z + t[1] * sx * m + n[1] * sz * m] as P2;
  }) as Rect4;
}
/** Lot-local -> world: origin at the front-left corner o, local x along t, local z inward (= t turned left). */
function lotMatrix(o: P2, t: P2, y: number): THREE.Matrix4 {
  return new THREE.Matrix4().makeTranslation(o[0], y, o[1]).multiply(new THREE.Matrix4().makeRotationY(DM.atan2(-t[1], t[0])));
}

function sampleIndex(map: TerrainMap, x: number, z: number): number {
  const i = Math.max(0, Math.min(map.res - 1, Math.round((x + map.size / 2) / map.cell)));
  const j = Math.max(0, Math.min(map.res - 1, Math.round((z + map.size / 2) / map.cell)));
  return j * map.res + i;
}

function sampleArr(H: Float32Array, map: TerrainMap, x: number, z: number): number {
  const fx = Math.max(0, Math.min(map.res - 1.001, (x + map.size / 2) / map.cell));
  const fz = Math.max(0, Math.min(map.res - 1.001, (z + map.size / 2) / map.cell));
  const i = Math.floor(fx);
  const j = Math.floor(fz);
  const tx = fx - i;
  const tz = fz - j;
  const r = map.res;
  return (H[j * r + i] * (1 - tx) + H[j * r + i + 1] * tx) * (1 - tz) + (H[(j + 1) * r + i] * (1 - tx) + H[(j + 1) * r + i + 1] * tx) * tz;
}

function forDisc(map: TerrainMap, x: number, z: number, r: number, fn: (k: number, x: number, z: number) => void): void {
  const { res, size, cell } = map;
  const ir = Math.ceil(r / cell);
  const ci = Math.round((x + size / 2) / cell);
  const cj = Math.round((z + size / 2) / cell);
  for (let j = Math.max(0, cj - ir); j <= Math.min(res - 1, cj + ir); j++) {
    for (let i = Math.max(0, ci - ir); i <= Math.min(res - 1, ci + ir); i++) {
      const px = -size / 2 + i * cell;
      const pz = -size / 2 + j * cell;
      if (Math.hypot(px - x, pz - z) <= r) fn(j * res + i, px, pz);
    }
  }
}

/** Distance from the site centre over the outline radius in that direction (1 = on the outline). */
function outlineDn(s: Site, x: number, z: number): number {
  const a = DM.atan2(z - s.z, x - s.x);
  return Math.hypot(x - s.x, z - s.z) / (s.r * outlineScale(s, a));
}

function outlineScale(s: Site, a: number): number {
  const n = s.outline.length;
  const f = ((((a / (Math.PI * 2)) % 1) + 1) % 1) * n;
  const i = Math.floor(f) % n;
  const t = f - Math.floor(f);
  const r = (q: number) => Math.hypot(s.outline[q][0] - s.x, s.outline[q][1] - s.z);
  return (r(i) * (1 - t) + r((i + 1) % n) * t) / s.r;
}

const BBOX = new WeakMap<P2[], [number, number, number, number]>();
function inPolyGrow(x: number, z: number, p: P2[], grow: number): boolean {
  let b = BBOX.get(p);
  if (!b) {
    b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [px, pz] of p) {
      b[0] = Math.min(b[0], px);
      b[1] = Math.min(b[1], pz);
      b[2] = Math.max(b[2], px);
      b[3] = Math.max(b[3], pz);
    }
    BBOX.set(p, b);
  }
  if (x < b[0] - grow || z < b[1] - grow || x > b[2] + grow || z > b[3] + grow) return false;
  return inPoly(x, z, p) || distToPoly(x, z, p) <= grow;
}

function distToPoly(x: number, z: number, q: P2[]): number {
  let best = Infinity;
  for (let i = 0; i < q.length; i++) {
    const [ax, az] = q[i];
    const [bx, bz] = q[(i + 1) % q.length];
    const dx = bx - ax;
    const dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return best;
}

function segPts(r: Road): LinkPoint[] {
  const L = Math.hypot(r.bx - r.ax, r.bz - r.az);
  const n = Math.max(1, Math.round(L / 4));
  return Array.from({ length: n + 1 }, (_, q) => ({ x: r.ax + ((r.bx - r.ax) * q) / n, z: r.az + ((r.bz - r.az) * q) / n, y: r.ay + ((r.by - r.ay) * q) / n }));
}

/**
 * Grade the ground to a road: just under the asphalt across its width, then banks easing back to the
 * ground. With `hiddenOnly` the ground under the asphalt is only ever lowered (city streets, which have
 * their own curbs and skirts) and the verges ease down to the road edge.
 */
function gradeAlong(map: TerrainMap, pts: LinkPoint[], width: number, hiddenOnly = false): void {
  const hw = width / 2;
  const reach = hw + 10;
  const bestD = new Map<number, [number, number]>();
  for (const p of pts) {
    forDisc(map, p.x, p.z, reach, (k, x, z) => {
      const d = Math.hypot(x - p.x, z - p.z);
      const b = bestD.get(k);
      if (!b || d < b[0]) bestD.set(k, [d, p.y]);
    });
  }
  for (const [k, [d, y]] of bestD) {
    const H = map.heights;
    if (d <= hw + 0.5) H[k] = hiddenOnly ? Math.min(H[k], y - 0.3) : y - 0.1;
    else if (!hiddenOnly) H[k] = y - 0.1 + (H[k] - (y - 0.1)) * smoothstep(hw + 0.5, reach, d);
    else {
      const target = y - 0.3 + (d - hw - 0.5) * 0.35;
      if (H[k] > target) H[k] = target + (H[k] - target) * smoothstep(hw + 0.5, reach, d);
    }
  }
}

function clearTrees(map: TerrainMap, pads: Pad[], roads: Road[]): void {
  const S = 4;
  const n = Math.ceil(map.size / S);
  const occ = new Uint8Array(n * n);
  const mark = (x: number, z: number) => {
    const i = Math.floor((x + map.size / 2) / S);
    const j = Math.floor((z + map.size / 2) / S);
    if (i >= 0 && j >= 0 && i < n && j < n) occ[j * n + i] = 1;
  };
  for (const p of pads) {
    const xs = p.pts.map((q) => q[0]);
    const zs = p.pts.map((q) => q[1]);
    for (let x = Math.min(...xs) - 4; x <= Math.max(...xs) + 4; x += S / 2) {
      for (let z = Math.min(...zs) - 4; z <= Math.max(...zs) + 4; z += S / 2) if (inPolyGrow(x, z, p.pts, 4)) mark(x, z);
    }
  }
  for (const r of roads) {
    for (const p of segPts(r)) for (let dx = -r.hw - 5; dx <= r.hw + 5; dx += S / 2) for (let dz = -r.hw - 5; dz <= r.hw + 5; dz += S / 2) mark(p.x + dx, p.z + dz);
  }
  const T = map.trees;
  const keep: number[] = [];
  for (let q = 0; q < T.length; q += 5) {
    const i = Math.floor((T[q] + map.size / 2) / S);
    const j = Math.floor((T[q + 2] + map.size / 2) / S);
    if (i >= 0 && j >= 0 && i < n && j < n && occ[j * n + i]) continue;
    keep.push(T[q], heightAt(map, T[q], T[q + 2]), T[q + 2], T[q + 3], T[q + 4]);
  }
  map.trees = new Float32Array(keep);
}

function segIntersects(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number): boolean {
  const d1 = (dx - cx) * (az - cz) - (dz - cz) * (ax - cx);
  const d2 = (dx - cx) * (bz - cz) - (dz - cz) * (bx - cx);
  const d3 = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
  const d4 = (bx - ax) * (dz - az) - (bz - az) * (dx - ax);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** Points on a grid over a rectangle (its 4 corners in order), `n` x `n` including the edges. */
function rectSamples(r: P2[] | Rect4, n: number): P2[] {
  const q = r as P2[];
  const out: P2[] = [];
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= n; j++) {
      const a = i / n;
      const b = j / n;
      const x0 = q[0][0] + (q[1][0] - q[0][0]) * a;
      const z0 = q[0][1] + (q[1][1] - q[0][1]) * a;
      const x1 = q[3][0] + (q[2][0] - q[3][0]) * a;
      const z1 = q[3][1] + (q[2][1] - q[3][1]) * a;
      out.push([x0 + (x1 - x0) * b, z0 + (z1 - z0) * b]);
    }
  }
  return out;
}

/**
 * Make a site's streets (the kept, non-rail edges of its graph) one connected network: each cut-off
 * piece is joined to the biggest by the shortest path (at most 600 m) over the graph's other street
 * edges on valid ground; a piece with no such path loses its edges. Returns the dropped edges.
 */
function joinNetwork(g: RoadGraph, kept: Set<number>, valid: (x: number, z: number) => boolean): Set<number> {
  const dropped = new Set<number>();
  const E = g.edges;
  const len = E.map((e) => dist(g.nodes[e.a], g.nodes[e.b]));
  const usable = E.map((e) => {
    if (e.rail) return false;
    const a = g.nodes[e.a];
    const b = g.nodes[e.b];
    for (let t = 0; t <= 1.001; t += 0.25) if (!valid(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)) return false;
    return true;
  });
  const adj: number[][] = g.nodes.map(() => []);
  E.forEach((e, i) => {
    if (!usable[i] && !kept.has(i)) return;
    if (e.rail) return;
    adj[e.a].push(i);
    adj[e.b].push(i);
  });
  for (let round = 0; round < 60; round++) {
    // Components of the kept streets.
    const comp = new Int32Array(g.nodes.length).fill(-1);
    const size: number[] = [];
    for (const i of kept) {
      if (E[i].rail || comp[E[i].a] >= 0) continue;
      const c = size.length;
      let total = 0;
      const stack = [E[i].a];
      comp[E[i].a] = c;
      while (stack.length) {
        const n = stack.pop()!;
        for (const ei of adj[n]) {
          if (!kept.has(ei)) continue;
          const o = E[ei].a === n ? E[ei].b : E[ei].a;
          if (o === n) continue;
          total += len[ei] / 2;
          if (comp[o] < 0) {
            comp[o] = c;
            stack.push(o);
          }
        }
      }
      size.push(total);
    }
    if (size.length < 2) break;
    const main = size.indexOf(Math.max(...size));
    // The smallest stray piece first.
    let piece = -1;
    for (let c = 0; c < size.length; c++) if (c !== main && (piece < 0 || size[c] < size[piece])) piece = c;
    // Dijkstra from the piece over usable edges until it reaches the main network.
    const D = new Float64Array(g.nodes.length).fill(Infinity);
    const via = new Int32Array(g.nodes.length).fill(-1);
    const heap: [number, number][] = [];
    const push = (d: number, n: number) => {
      heap.push([d, n]);
      let k = heap.length - 1;
      while (k > 0) {
        const p = (k - 1) >> 1;
        if (heap[p][0] <= heap[k][0]) break;
        [heap[p], heap[k]] = [heap[k], heap[p]];
        k = p;
      }
    };
    const pop = (): [number, number] => {
      const top = heap[0];
      const last = heap.pop()!;
      if (heap.length) {
        heap[0] = last;
        let k = 0;
        for (;;) {
          const l = 2 * k + 1;
          const r = l + 1;
          let m = k;
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
          if (m === k) break;
          [heap[m], heap[k]] = [heap[k], heap[m]];
          k = m;
        }
      }
      return top;
    };
    for (let n = 0; n < g.nodes.length; n++) {
      if (comp[n] === piece) {
        D[n] = 0;
        push(0, n);
      }
    }
    let hit = -1;
    while (heap.length) {
      const [d, n] = pop();
      if (d > D[n]) continue;
      if (comp[n] === main) {
        hit = n;
        break;
      }
      if (d > 600) break;
      for (const ei of adj[n]) {
        if (!usable[ei]) continue;
        const o = E[ei].a === n ? E[ei].b : E[ei].a;
        const nd = d + (kept.has(ei) ? 0 : len[ei]);
        if (nd < D[o]) {
          D[o] = nd;
          via[o] = ei;
          push(nd, o);
        }
      }
    }
    if (hit >= 0) {
      for (let n = hit; via[n] >= 0 && comp[n] !== piece; ) {
        const ei = via[n];
        kept.add(ei);
        n = E[ei].a === n ? E[ei].b : E[ei].a;
      }
    } else {
      for (const i of [...kept]) {
        if (!E[i].rail && comp[E[i].a] === piece) {
          kept.delete(i);
          dropped.add(i);
        }
      }
    }
  }
  return dropped;
}

/** Road-network key of a point (road ends meet exactly, so a half-metre grid joins them). */
const netKey = (x: number, z: number) => `${Math.round(x * 2)},${Math.round(z * 2)}`;

/** Connected sets of roads (by shared ends): a find function from a point's key to its set's root. */
function roadComponents(roads: Road[]): { find: (k: string) => string | undefined; size: Map<string, number> } {
  const parent = new Map<string, string>();
  const find = (k: string): string | undefined => {
    if (!parent.has(k)) return undefined;
    let r = k;
    while (parent.get(r) !== r) r = parent.get(r)!;
    parent.set(k, r);
    return r;
  };
  const add = (k: string) => {
    if (!parent.has(k)) parent.set(k, k);
  };
  for (const r of roads) {
    const a = netKey(r.ax, r.az);
    const b = netKey(r.bx, r.bz);
    add(a);
    add(b);
    const ra = find(a)!;
    const rb = find(b)!;
    if (ra !== rb) parent.set(ra, rb);
  }
  const size = new Map<string, number>();
  for (const r of roads) {
    const k = find(netKey(r.ax, r.az))!;
    size.set(k, (size.get(k) ?? 0) + Math.hypot(r.bx - r.ax, r.bz - r.az));
  }
  return { find, size };
}

/**
 * The junctions of the main road network: the connected set with the most road length, counting the
 * highways between the city and the towns as part of it.
 */
function mainNetwork(roads: Road[], nodes: RoadNode[], links: Link[]): RoadNode[] {
  const joins: Road[] = links
    .filter((l) => l.kind === 'highway')
    .map((l) => ({ ax: l.pts[0].x, az: l.pts[0].z, ay: 0, bx: l.pts[l.pts.length - 1].x, bz: l.pts[l.pts.length - 1].z, by: 0, hw: 0, arterial: true }));
  const { find, size } = roadComponents([...roads, ...joins]);
  let main = '';
  let best = -1;
  for (const [k, s] of size) {
    if (s > best) {
      best = s;
      main = k;
    }
  }
  return nodes.filter((nd) => !nd.rail && find(netKey(nd.x, nd.z)) === main);
}

/** A spatial index over road segments: (x, z, margin) -> is the point within a segment's half width + margin? */
function segmentIndex(segs: { ax: number; az: number; bx: number; bz: number; hw: number }[]): (x: number, z: number, margin: number) => boolean {
  const C = 50;
  const hash = new Map<string, number[]>();
  segs.forEach((sg, k) => {
    const r = sg.hw + 6;
    for (let x = Math.floor((Math.min(sg.ax, sg.bx) - r) / C); x <= Math.floor((Math.max(sg.ax, sg.bx) + r) / C); x++) {
      for (let z = Math.floor((Math.min(sg.az, sg.bz) - r) / C); z <= Math.floor((Math.max(sg.az, sg.bz) + r) / C); z++) {
        const key = `${x},${z}`;
        const list = hash.get(key);
        if (list) list.push(k);
        else hash.set(key, [k]);
      }
    }
  });
  return (x, z, margin) => {
    const list = hash.get(`${Math.floor(x / C)},${Math.floor(z / C)}`);
    if (!list) return false;
    for (const k of list) {
      const sg = segs[k];
      if (distSeg([x, z], [sg.ax, sg.az], [sg.bx, sg.bz]) < sg.hw + margin) return true;
    }
    return false;
  };
}
