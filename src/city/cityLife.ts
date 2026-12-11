/**
 * City life above street level: the things that make the city feel busy and lit up.
 *
 *   - "Starlight Square": the busiest downtown crossroads becomes a Times-Square-like canyon of light.
 *     The street fronts of the buildings round it get giant LED screens, tall portrait screens, blade
 *     signs sticking out over the sidewalk and scrolling news tickers, all cycling through (invented)
 *     ads; crowds stand about on the sidewalks looking up, taking photos, waving and chatting; food
 *     carts at the kerb; searchlights sweep the sky at night
 *   - billboards on the flat roofs round the city centre (some printed, some LED), and big V-shaped
 *     billboards on poles along the highways and the motorway into town
 *   - an advertising blimp circling downtown with screens on its flanks, flocks of birds wheeling over
 *     the city, hot-air balloons drifting over the outskirts
 *
 * Screens are instanced quads with one shader: the ad is picked from an atlas by time (each screen with
 * its own playlist, period and phase), slides to the next, and shows an LED pixel grid up close; tickers
 * scroll a headline strip. Everything animates from a time uniform, so the CPU only moves the crowd, the
 * blimp, the birds and the balloons.
 */
import * as THREE from 'three';
import { LocalFrame, MeshBuilder, SHAPES, col } from '../buildings/mesher/MeshBuilder';
import { massTop, type HouseModel } from '../buildings/spec';
import { RNG, hashSeed } from '../core/rng';
import { AD_COUNTS, adAtlas } from '../render/adAtlas';
import type { CityMaterials } from '../render/materials';
import { heightAt, slopeAt, type TerrainMap } from '../terrain/generate';
import type { CityChunks } from './cityChunks';
import type { P2 } from './graph';
import type { CityLayout, CityLot, Road } from './layout';
import { MW } from './motorway';
import { HAIR, PANTS, SHIRT, SKIN, personGeometries, toyPlastic, type PersonPart } from './toyPeople';

// ---------------------------------------------------------------- screens

interface Screen {
  m: THREE.Matrix4;
  w: number;
  h: number;
  /** First ad, number of ads in the playlist, seconds per ad, phase (s). Tickers: speed, -, -, phase. */
  ad: [number, number, number, number];
}

const VERT = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
attribute vec4 aAd;
attribute vec2 aSize;
varying vec2 vUv;
flat varying vec4 vAd;
flat varying vec2 vSize;
void main() {
  vUv = uv;
  vAd = aAd;
  vSize = aSize;
  vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const LED = /* glsl */ `
float ledGrid(vec2 uv, vec2 size) {
  vec2 p = uv * size * 7.0;
  vec2 fw = fwidth(p);
  vec2 g = abs(fract(p) - 0.5);
  float line = smoothstep(0.36, 0.48, max(g.x, g.y));
  return line * (1.0 - smoothstep(0.07, 0.18, max(fw.x, fw.y)));
}`;

const FRAG_AD = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform sampler2D uAtlas;
uniform vec2 uGrid;
uniform vec2 uMargin;
uniform float uTime;
uniform float uNight;
uniform vec2 uGain;
uniform float uLed;
varying vec2 vUv;
flat varying vec4 vAd;
flat varying vec2 vSize;
${LED}
vec3 cell(float idx, vec2 uv) {
  idx = mod(floor(idx + 0.5), uGrid.x * uGrid.y);
  float cx = mod(idx, uGrid.x);
  float cy = floor(idx / uGrid.x);
  vec2 u = mix(uMargin, 1.0 - uMargin, clamp(uv, 0.0, 1.0));
  vec3 c = texture2D(uAtlas, vec2((cx + u.x) / uGrid.x, 1.0 - (cy + 1.0 - u.y) / uGrid.y)).rgb;
  return c * (c * (c * 0.305306011 + 0.682171111) + 0.012522878); // sRGB -> linear
}
void main() {
  float period = vAd.z;
  float t = (uTime + vAd.w) / period;
  float k = floor(t);
  float f = fract(t) * period;
  float first = floor(vAd.x + 0.5);
  float count = max(1.0, floor(vAd.y + 0.5));
  float a0 = first + mod(k, count);
  float a1 = first + mod(k + 1.0, count);
  vec3 c;
  float tr = count > 1.0 ? clamp((f - (period - 0.7)) / 0.7, 0.0, 1.0) : 0.0;
  tr = tr * tr * (3.0 - 2.0 * tr);
  float edge = 1.0 - tr;
  // Both samples outside any branch (texture lookups in divergent branches break mip selection).
  vec3 c0 = cell(a0, vec2(vUv.x + tr, vUv.y));
  vec3 c1 = cell(a1, vec2(vUv.x - edge, vUv.y));
  c = mix(c0, c1, step(edge, vUv.x) * step(0.0001, tr));
  c *= 1.0 - uLed * 0.35 * ledGrid(vUv, vSize);
  gl_FragColor = vec4(c * mix(uGain.x, uGain.y, uNight), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

const FRAG_TICKER = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform sampler2D uTick;
uniform float uAspect;
uniform float uTime;
uniform float uNight;
varying vec2 vUv;
flat varying vec4 vAd;
flat varying vec2 vSize;
${LED}
void main() {
  float u = (vUv.x * vSize.x + uTime * vAd.x + vAd.w) / (uAspect * vSize.y);
  vec3 c = texture2D(uTick, vec2(u, mix(0.04, 0.96, vUv.y))).rgb;
  c = c * (c * (c * 0.305306011 + 0.682171111) + 0.012522878);
  c *= 1.0 - 0.5 * ledGrid(vUv, vSize);
  gl_FragColor = vec4(c * mix(1.3, 1.3, uNight), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

function shaderMat(frag: string, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...uniforms },
    vertexShader: VERT,
    fragmentShader: frag,
    fog: true,
  });
}

function screenMesh(list: Screen[], mat: THREE.Material): THREE.InstancedMesh {
  const g = new THREE.PlaneGeometry(1, 1);
  const ad = new Float32Array(Math.max(1, list.length) * 4);
  const size = new Float32Array(Math.max(1, list.length) * 2);
  list.forEach((s, i) => {
    ad.set(s.ad, i * 4);
    size[i * 2] = s.w;
    size[i * 2 + 1] = s.h;
  });
  g.setAttribute('aAd', new THREE.InstancedBufferAttribute(ad, 4));
  g.setAttribute('aSize', new THREE.InstancedBufferAttribute(size, 2));
  const im = new THREE.InstancedMesh(g, mat, Math.max(1, list.length));
  im.count = list.length;
  list.forEach((s, i) => im.setMatrixAt(i, s.m));
  im.computeBoundingSphere();
  return im;
}

// ---------------------------------------------------------------- helpers

const lotRot = (lot: CityLot) => Math.atan2(lot.matrix.elements[8], lot.matrix.elements[0]);
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3();
const Y = new THREE.Vector3(0, 1, 0);

/** A quad's matrix: centre (x, y, z) in the lot's frame, facing local direction yaw (0 = +z), w x h. */
function lotQuad(lot: CityLot, x: number, y: number, z: number, yaw: number, w: number, h: number): THREE.Matrix4 {
  return new THREE.Matrix4().multiplyMatrices(lot.matrix, _m.compose(_v.set(x, y, z), _q.setFromAxisAngle(Y, yaw), _s.set(w, h, 1)));
}

/** A quad's matrix in world space: centre, facing yaw (0 = +z), w x h. */
function worldQuad(x: number, y: number, z: number, yaw: number, w: number, h: number): THREE.Matrix4 {
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(Y, yaw), new THREE.Vector3(w, h, 1));
}

type Side = 'front' | 'left' | 'right';

/**
 * An outer wall of a lot's buildings, in the lot's frame: points P(s, d) = o + t*s + n*d for s in
 * 0..len along it and d out from it (n points out of the building).
 */
interface Wall {
  o: P2;
  t: P2;
  n: P2;
  len: number;
  y0: number;
  y1: number;
  /** How far balconies / fire escapes stand out from it (screens mount in front of them). */
  out: number;
}
const wallP = (w: Wall, s: number, d: number): P2 => [w.o[0] + w.t[0] * s + w.n[0] * d, w.o[1] + w.t[1] * s + w.n[1] * d];

/** The walls of a lot's buildings on the given sides (front: low z; left: low x; right: high x). */
function lotWalls(m: HouseModel, sides: Side[]): Wall[] {
  const out: Wall[] = [];
  const masses = m.masses.filter((ms) => ms.kind !== 'roofRoom' && ms.kind !== 'shaft' && ms.kind !== 'stairTower');
  const polys = m.polyMasses ?? [];
  const all = [...masses.map((ms) => [[ms.rect.x0, ms.rect.z0], [ms.rect.x1, ms.rect.z1]]), ...polys.map((pm) => pm.poly)].flat() as P2[];
  if (!all.length) return out;
  const zMinAll = Math.min(...all.map((p) => p[1]));
  const xMinAll = Math.min(...all.map((p) => p[0]));
  const xMaxAll = Math.max(...all.map((p) => p[0]));
  for (const side of sides) {
    for (const ms of masses) {
      const r = ms.rect;
      const y0 = ms.baseY;
      const y1 = massTop(ms);
      if (side === 'front' && r.z0 <= zMinAll + 1.5) out.push({ o: [r.x1, r.z0], t: [-1, 0], n: [0, -1], len: r.x1 - r.x0, y0, y1, out: 0 });
      if (side === 'left' && r.x0 <= xMinAll + 1.5) out.push({ o: [r.x0, r.z0], t: [0, 1], n: [-1, 0], len: r.z1 - r.z0, y0, y1, out: 0 });
      if (side === 'right' && r.x1 >= xMaxAll - 1.5) out.push({ o: [r.x1, r.z1], t: [0, -1], n: [1, 0], len: r.z1 - r.z0, y0, y1, out: 0 });
    }
    for (const pm of polys) {
      // Towers (curved ones too): the chord across the outermost part of the footprint on that side.
      const P = pm.poly;
      const y0 = pm.baseY;
      const y1 = pm.baseY + pm.floors * pm.floorHeight;
      if (side === 'front') {
        const z = Math.min(...P.map((p) => p[1]));
        if (z > zMinAll + 1.5) continue;
        const xs = P.filter((p) => p[1] < z + 4).map((p) => p[0]);
        const x0 = Math.min(...xs);
        const x1 = Math.max(...xs);
        if (x1 - x0 > 8) out.push({ o: [x1, z], t: [-1, 0], n: [0, -1], len: x1 - x0, y0, y1, out: 0 });
      } else {
        const sg = side === 'left' ? 1 : -1;
        const x = sg > 0 ? Math.min(...P.map((p) => p[0])) : Math.max(...P.map((p) => p[0]));
        if (sg > 0 ? x > xMinAll + 1.5 : x < xMaxAll - 1.5) continue;
        const zs = P.filter((p) => Math.abs(p[0] - x) < 4).map((p) => p[1]);
        const z0 = Math.min(...zs);
        const z1 = Math.max(...zs);
        if (z1 - z0 > 8) out.push(sg > 0 ? { o: [x, z0], t: [0, 1], n: [-1, 0], len: z1 - z0, y0, y1, out: 0 } : { o: [x, z1], t: [0, -1], n: [1, 0], len: z1 - z0, y0, y1, out: 0 });
      }
    }
  }
  // Stacked volumes (podium and tower, a tower built slab by slab): one tall wall over the width they
  // share, on the outermost of their planes.
  out.sort((a, b) => a.y0 - b.y0);
  for (let i = 0; i < out.length; i++) {
    const k = out[i];
    for (let j = i + 1; j < out.length; j++) {
      const w = out[j];
      if (Math.abs(w.y0 - k.y1) > 0.6 || k.n[0] * w.n[0] + k.n[1] * w.n[1] < 0.95) continue;
      const plane = (w.o[0] - k.o[0]) * k.n[0] + (w.o[1] - k.o[1]) * k.n[1];
      if (Math.abs(plane) > 2.5) continue;
      const a0 = (w.o[0] - k.o[0]) * k.t[0] + (w.o[1] - k.o[1]) * k.t[1];
      const a1 = a0 + w.len * (w.t[0] * k.t[0] + w.t[1] * k.t[1]);
      const s0 = Math.max(0, Math.min(a0, a1));
      const s1 = Math.min(k.len, Math.max(a0, a1));
      if (s1 - s0 < Math.min(k.len, w.len) * 0.6 || s1 - s0 < 7) continue;
      const lift = Math.max(0, plane);
      k.o = [k.o[0] + k.t[0] * s0 + k.n[0] * lift, k.o[1] + k.t[1] * s0 + k.n[1] * lift];
      k.len = s1 - s0;
      k.y1 = w.y1;
      out.splice(j, 1);
      j = i; // look again from the new top
    }
  }
  // Overlapping volumes give several walls in one plane: keep the biggest of any that overlap (two
  // screens in one plane would fight).
  out.sort((a, b) => b.len * (b.y1 - b.y0) - a.len * (a.y1 - a.y0));
  const kept: Wall[] = [];
  for (const w of out) {
    const clash = kept.some((k) => {
      if (k.n[0] * w.n[0] + k.n[1] * w.n[1] < 0.9) return false;
      const plane = (w.o[0] - k.o[0]) * k.n[0] + (w.o[1] - k.o[1]) * k.n[1];
      if (Math.abs(plane) > 2.5) return false;
      const a0 = (w.o[0] - k.o[0]) * k.t[0] + (w.o[1] - k.o[1]) * k.t[1];
      const a1 = a0 + w.len * (w.t[0] * k.t[0] + w.t[1] * k.t[1]);
      const s0 = Math.max(0, Math.min(a0, a1));
      const s1 = Math.min(k.len, Math.max(a0, a1));
      return s1 - s0 > 1 && Math.min(w.y1, k.y1) - Math.max(w.y0, k.y0) > 1;
    });
    if (!clash) kept.push(w);
  }
  out.length = 0;
  out.push(...kept);
  // Anything standing out from the wall.
  const jut = [...m.balconies, ...(m.fireEscapes ?? [])];
  for (const w of out) {
    for (const j of jut) {
      if (j.nx * w.n[0] + j.nz * w.n[1] < 0.5) continue;
      const dx = j.cx - w.o[0];
      const dz = j.cz - w.o[1];
      const along = dx * w.t[0] + dz * w.t[1];
      const off = dx * w.n[0] + dz * w.n[1];
      if (Math.abs(off) > 1.2 || along + j.width / 2 < 0 || along - j.width / 2 > w.len) continue;
      w.out = Math.max(w.out, j.depth + 0.3);
    }
  }
  return out;
}

const STEEL = col('#3a3d42');
const BEZEL = col('#141619');
const FRAME = col('#2e4a3c');
const LAMP = col('#fff4d6');

// ---------------------------------------------------------------- crowd

interface Person {
  x: number;
  y: number;
  z: number;
  yaw: number;
  /**
   * 0 look up, 1 photo, 2 wave, 3 chat, 4 cheer, 5 vendor, 6 wait at the kerb, 7 queue, 8 bouncer,
   * 9 breakdancer, 10 busker (guitar), 11 living statue, 12 juggler, 13 watching a show, 14 bucket drummer.
   */
  kind: number;
  phase: number;
  /** The group it's drawn with (shown near the camera only). */
  g: number;
  /** Out at night only. */
  night?: boolean;
  /** One colour all over (the living statue). */
  tint?: string;
}

/** A cluster of people (a square, a club's queue): drawn and animated only near the camera. */
interface Group {
  c: THREE.Vector3;
  shown: boolean;
}

/** Where a square is, for the camera and the labels. */
export interface Square {
  at: THREE.Vector3;
  main: boolean;
  site: number;
}

// ---------------------------------------------------------------- the layer

export interface CityLifeOptions {
  layout: CityLayout;
  map: TerrainMap;
  chunks: CityChunks;
  mats: CityMaterials;
  seed: number;
}

export class CityLife {
  readonly root = new THREE.Group();
  /** Centre of Starlight Square (for the camera and its label), if the city has one. */
  plaza: THREE.Vector3 | null = null;
  /** Every square: Starlight Square and the towns' smaller ones. */
  squares: Square[] = [];
  /** A nightclub's door and the way its front faces (for the camera), if any. */
  club: { at: THREE.Vector3; out: THREE.Vector3 } | null = null;
  /** The street performers (for the camera). */
  acts: { at: THREE.Vector3; out: THREE.Vector3; kind: number }[] = [];
  /** A roadside billboard (for the camera), if any. */
  billboard: THREE.Vector3 | null = null;
  count = 0;
  private uTime = { value: 0 };
  private uNight = { value: 0 };
  private time = 0;
  private mats: CityMaterials | null = null;
  private seed = 1;
  private plazaLots = new Set<number>();
  // Screens collected while building, then instanced.
  private led: Screen[] = [];
  private ledTall: Screen[] = [];
  private print: Screen[] = [];
  private tickers: Screen[] = [];
  private hardware = new MeshBuilder();
  private screenMeshes: THREE.InstancedMesh[] = [];
  private staticGroup: THREE.Group | null = null;
  // Crowd.
  private people: Person[] = [];
  private groups: Group[] = [];
  private parts: Partial<Record<PersonPart, THREE.InstancedMesh>> = {};
  private balls: THREE.InstancedMesh | null = null;
  private jugglers: number[] = [];
  private plastic = toyPlastic();
  private night = false;
  private nightChanged = false;
  // Sky.
  private beams: { mesh: THREE.Mesh; az: number; tilt: number; speed: number; phase: number }[] = [];
  private beamGroup = new THREE.Group();
  private blimp: { group: THREE.Group; props: THREE.Object3D[]; light: THREE.Object3D; c: P2; r: number; y: number; a: number } | null = null;
  private birds: { mesh: THREE.InstancedMesh; flocks: { c: P2; r: number; y: number; a: number; speed: number; n: number; offs: THREE.Vector3[] }[] } | null = null;
  private balloons: { group: THREE.Group; c: P2; r: number; y: number; a: number; speed: number; bob: number; flame: THREE.Object3D }[] = [];
  private materials: THREE.Material[] = [];
  private rooftopsDone = false;

  build(o: CityLifeOptions): void {
    this.dispose();
    this.mats = o.mats;
    this.seed = o.seed;
    const rng = new RNG(hashSeed(o.seed, 0x11fe));
    const city = o.map.sites.find((s) => s.kind === 'city');
    if (city) this.square(o, rng.fork(1), city, o.map.sites.indexOf(city), true);
    // The towns' own (smaller) squares.
    o.map.sites.forEach((site, si) => {
      if (site.kind === 'town') this.square(o, rng.fork(10 + si), site, si, false);
    });
    this.nightlife(o, rng.fork(6));
    this.figures(rng.fork(7));
    this.roadside(o, rng.fork(2));
    if (city) {
      this.makeBlimp(o, rng.fork(3), city);
      this.makeBirds(o, rng.fork(4), city);
      this.makeBalloons(o, rng.fork(5), city);
    }
    this.finish();
  }

  /** Rooftop billboards round the centre (once every lot has its model, so their roofs are known). */
  addRooftops(o: CityLifeOptions): void {
    if (this.rooftopsDone) return;
    this.rooftopsDone = true;
    const rng = new RNG(hashSeed(o.seed, 0x7007));
    const city = o.map.sites.find((s) => s.kind === 'city');
    if (!city) return;
    const R = city.r;
    let n = 0;
    o.layout.lots.forEach((lot, li) => {
      if (n >= 160 || this.plazaLots.has(li)) return;
      const k = lot.plan.kind;
      if (k !== 'midrise' && k !== 'apartment' && k !== 'retail' && k !== 'hotel' && k !== 'row' && k !== 'industrial') return;
      const d = lot.district;
      const chance = d === 'cbd' ? 0.14 : d === 'inner' || d === 'markaz' || d === 'townCenter' ? 0.08 : d === 'midres' || d === 'oldtown' || d === 'industrial' ? 0.035 : 0;
      if (!chance) return;
      const e = lot.matrix.elements;
      if (Math.hypot(e[12] - city.x, e[14] - city.z) > R * 1.1 && d !== 'townCenter') return;
      if (rng.next() > chance) return;
      const inst = o.chunks.lots[li];
      const m = inst?.model;
      if (!m) return;
      // The biggest flat roof at a sensible height.
      let best = null as (typeof m.masses)[number] | null;
      for (const ms of m.masses) {
        if (ms.roof.type !== 'flat') continue;
        const top = massTop(ms);
        if (top < 7 || top > 55) continue;
        const w = ms.rect.x1 - ms.rect.x0;
        const dd = ms.rect.z1 - ms.rect.z0;
        if (w < 11 || dd < 8) continue;
        if (!best || w * dd > (best.rect.x1 - best.rect.x0) * (best.rect.z1 - best.rect.z0)) best = ms;
      }
      if (!best) return;
      // Anything else up there (roof rooms, tanks) would poke through: keep to the front strip.
      const top = massTop(best) + (best.roof.parapet ? 0.9 : 0.1);
      const W = best.rect.x1 - best.rect.x0;
      const pw = Math.min(W - 2, rng.range(10, 15));
      const ph = pw / 2;
      const cx = (best.rect.x0 + best.rect.x1) / 2 + rng.range(-1, 1) * Math.max(0, (W - pw) / 2 - 1);
      const z = best.rect.z0 + 2.2;
      const legs = 2.4;
      const L = new LocalFrame(this.hardware, e[12], e[13], e[14], lotRot(lot));
      // Legs, back bracing, frame, catwalk and the lamps on arms.
      const nLegs = pw > 12 ? 3 : 2;
      for (let i = 0; i < nLegs; i++) {
        const x = cx - pw / 2 + 0.8 + ((pw - 1.6) * i) / (nLegs - 1);
        L.box('solid', x - 0.14, top, z - 0.14, x + 0.14, top + legs + ph, z + 0.14, STEEL);
        L.beam('solid', [x, top, z + 2.2], [x, top + legs + ph * 0.8, z + 0.15], 0.16, STEEL);
      }
      L.box('solid', cx - pw / 2 - 0.25, top + legs - 0.25, z - 0.08, cx + pw / 2 + 0.25, top + legs + ph + 0.25, z + 0.12, FRAME);
      L.box('solid', cx - pw / 2, top + legs - 0.45, z - 1.1, cx + pw / 2, top + legs - 0.35, z - 0.1, STEEL);
      for (let x = cx - pw / 2 + 1.5; x < cx + pw / 2; x += 3.5) {
        L.beam('solid', [x, top + legs - 0.3, z - 0.1], [x, top + legs - 0.6, z - 1.6], 0.08, STEEL);
        L.box('lamp', x - 0.3, top + legs - 0.75, z - 1.8, x + 0.3, top + legs - 0.55, z - 1.4, LAMP);
      }
      const ledBoard = d === 'cbd' && rng.chance(0.4);
      const nAds = AD_COUNTS.landscape;
      const s: Screen = {
        m: lotQuad(lot, cx, top + legs + ph / 2, z - 0.1, Math.PI, pw, ph),
        w: pw,
        h: ph,
        ad: ledBoard ? [rng.int(0, nAds - 1), rng.int(3, 6), rng.range(6, 10), rng.range(0, 60)] : [rng.int(0, nAds - 1), rng.chance(0.35) ? 3 : 1, rng.range(7, 10), rng.range(0, 60)],
      };
      (ledBoard ? this.led : this.print).push(s);
      n++;
    });
    this.finish();
  }

  // ---------------------------------------------------------------- Starlight Square

  /**
   * A square of screens round the busiest crossroads of a site: Starlight Square in the city (main), a
   * smaller market square with a few screens in each town.
   */
  private square(o: CityLifeOptions, rng: RNG, city: { x: number; z: number; r: number }, site: number, main: boolean): void {
    const { layout, chunks } = o;
    // The busiest downtown crossroads: most tall commercial frontage round a junction of 3+ streets.
    const streets = layout.roads.filter((r) => !r.rail);
    const deg = new Map<string, number>();
    const key = (x: number, z: number) => `${Math.round(x * 2)},${Math.round(z * 2)}`;
    for (const r of streets) for (const k of [key(r.ax, r.az), key(r.bx, r.bz)]) deg.set(k, (deg.get(k) ?? 0) + 1);
    const W: Record<string, number> = { tower: 3, hotel: 2.6, midrise: 2.2, retail: 1.6, civic: 1.2, apartment: 1 };
    const fronts = layout.lots
      .map((lot, i) => {
        const w = W[lot.plan.kind] ?? 0;
        if (!w || lot.site !== site) return null;
        const p = new THREE.Vector3(lot.plan.w / 2, 0, 0).applyMatrix4(lot.matrix);
        if (Math.hypot(p.x - city.x, p.z - city.z) > city.r * 0.6) return null;
        return { i, x: p.x, z: p.z, w: w * (lot.district === 'cbd' ? 1.6 : lot.district === 'inner' ? 1 : 0.6) };
      })
      .filter((f): f is { i: number; x: number; z: number; w: number } => !!f);
    let best: { x: number; y: number; z: number } | null = null;
    let bestScore = 0;
    for (const nd of layout.nodes) {
      if (nd.rail || (deg.get(key(nd.x, nd.z)) ?? 0) < 3) continue;
      if (Math.hypot(nd.x - city.x, nd.z - city.z) > city.r * 0.55) continue;
      let s = 0;
      for (const f of fronts) {
        const d = Math.hypot(f.x - nd.x, f.z - nd.z);
        if (d < 90) s += f.w * (1.2 - d / 90);
      }
      // A little pull towards the very centre.
      s *= 1.15 - Math.hypot(nd.x - city.x, nd.z - city.z) / (city.r * 0.55) * 0.3;
      if (s > bestScore) {
        bestScore = s;
        best = nd;
      }
    }
    if (!best || bestScore < (main ? 4 : 2.5)) return;
    const at = new THREE.Vector3(best.x, best.y, best.z);
    if (main) this.plaza = at;
    this.squares.push({ at, main, site });
    const P = best;
    // Is a point on a street or its sidewalk?
    const onStreet = (x: number, z: number) =>
      streets.some((r) => {
        const dx = r.bx - r.ax;
        const dz = r.bz - r.az;
        const L2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((x - r.ax) * dx + (z - r.az) * dz) / L2));
        return Math.hypot(x - r.ax - dx * t, z - r.az - dz * t) < r.hw + 4.5;
      });
    const nAds = AD_COUNTS.landscape;
    const nTall = AD_COUNTS.portrait;
    const reach = main ? 120 : 70;
    const near = fronts.filter((f) => Math.hypot(f.x - P.x, f.z - P.z) < reach).sort((a, b) => Math.hypot(a.x - P.x, a.z - P.z) - Math.hypot(b.x - P.x, b.z - P.z));
    const crowdLots: { lot: CityLot; close: boolean }[] = [];
    for (const f of near) {
      const lot = layout.lots[f.i];
      const m = chunks.ensureModel(f.i);
      this.plazaLots.add(f.i);
      const dist = Math.hypot(f.x - P.x, f.z - P.z);
      const close = dist < (main ? 70 : 45);
      crowdLots.push({ lot, close });
      const L = new LocalFrame(this.hardware, lot.matrix.elements[12], lot.matrix.elements[13], lot.matrix.elements[14], lotRot(lot));
      // Fewer screens further out, so the square is the brightest spot.
      const maxScreens = main ? (close ? 5 : dist < 110 ? 3 : 1) : close ? 2 : 1;
      const blades = new Set<string>(); // one blade sign per building corner
      // Screens on the front and on any side that faces a street (corner buildings).
      const sides: Side[] = ['front'];
      for (const [side, x] of [['left', -5], ['right', lot.plan.w + 5]] as [Side, number][]) {
        const q = new THREE.Vector3(x, 0, lot.plan.d * 0.45).applyMatrix4(lot.matrix);
        if (onStreet(q.x, q.z)) sides.push(side);
      }
      for (const wl of lotWalls(m, sides)) {
        const Wd = wl.len;
        if (Wd < 7) continue;
        const top = Math.min(wl.y1 - 0.8, 80);
        let y = Math.max(wl.y0 + 1.5, 8.2);
        if (top - y < 5) continue;
        const yaw = Math.atan2(wl.n[0], wl.n[1]);
        const dw = wl.out; // the plane the hardware mounts on
        // A box on the wall from s0 to s1, y0 to y1, standing out to d (the bezels).
        const bezel = (s0: number, s1: number, y0: number, y1: number, d: number) => {
          const a = wallP(wl, s0, 0);
          const b = wallP(wl, s1, d);
          L.box('solid', Math.min(a[0], b[0]), y0, Math.min(a[1], b[1]), Math.max(a[0], b[0]), y1, Math.max(a[1], b[1]), BEZEL);
        };
        const quad = (sc: number, yc: number, w: number, h: number) => {
          const c = wallP(wl, sc, dw + 0.5);
          return lotQuad(lot, c[0], yc, c[1], yaw, w, h);
        };
        // A news ticker band along the wall above the shop signs.
        if (close && Wd > 12 && rng.chance(main ? 0.55 : 0.3)) {
          const ty = Math.max(wl.y0 + 1.2, 7.4);
          const tw = Wd - 0.6;
          bezel(0.2, Wd - 0.2, ty - 0.2, ty + 1.5, dw + 0.4);
          this.tickers.push({ m: quad(Wd / 2, ty + 0.65, tw, 1.3), w: tw, h: 1.3, ad: [rng.range(7, 10), 0, 0, rng.range(0, 500)] });
          y = Math.max(y, ty + 2.4);
        }
        let n = 0;
        while (n < maxScreens && y + 4 < top) {
          const room = top - y;
          if (Wd >= 15 && rng.chance(0.62)) {
            // A wide screen, centred (or the whole wall on a narrow building).
            let sw = Math.min(Wd - 1.4, rng.range(14, 32));
            let sh = sw / 2;
            if (sh > room) {
              sh = room;
              sw = sh * 2;
            }
            if (sw < 8) break;
            const sc = Wd / 2 + rng.range(-1, 1) * Math.max(0, (Wd - sw) / 2 - 0.8);
            bezel(sc - sw / 2 - 0.35, sc + sw / 2 + 0.35, y - 0.35, y + sh + 0.35, dw + 0.4);
            this.led.push({ m: quad(sc, y + sh / 2, sw, sh), w: sw, h: sh, ad: [rng.int(0, nAds - 1), rng.int(4, 9), rng.range(5, 9), rng.range(0, 60)] });
            y += sh + rng.range(1.2, 4);
          } else {
            // Tall screens, one or a pair.
            let sh = Math.min(room, rng.range(10, 20));
            let sw = sh / 2;
            if (sw > Wd - 1.4) {
              sw = Wd - 1.4;
              sh = sw * 2;
            }
            if (sh < 6) break;
            const pair = Wd > sw * 2 + 4 && rng.chance(0.6);
            const ss = pair ? [0.9 + sw / 2, Wd - 0.9 - sw / 2] : [Wd / 2 + rng.range(-1, 1) * Math.max(0, (Wd - sw) / 2 - 0.8)];
            for (const sc of ss) {
              bezel(sc - sw / 2 - 0.3, sc + sw / 2 + 0.3, y - 0.3, y + sh + 0.3, dw + 0.4);
              this.ledTall.push({ m: quad(sc, y + sh / 2, sw, sh), w: sw, h: sh, ad: [rng.int(0, nTall - 1), rng.int(3, 7), rng.range(4, 8), rng.range(0, 60)] });
            }
            y += sh + rng.range(1.2, 4);
          }
          n++;
        }
        // A blade sign sticking out over the sidewalk at one end of the wall, lit on both faces.
        const sb = rng.chance(0.5) ? 0.6 : Wd - 0.6;
        const bp = wallP(wl, sb, 0);
        const bk = `${Math.round(bp[0])},${Math.round(bp[1])}`;
        if (close && wl.y1 > 22 && !blades.has(bk) && rng.chance(main ? 0.45 : 0.3)) {
          blades.add(bk);
          const bh = Math.min(16, wl.y1 - 12);
          const bw = bh / 2;
          bezel(sb - 0.12, sb + 0.12, 10 - 0.3, 10 + bh + 0.3, dw + 0.5 + bw);
          for (const sg of [-1, 1]) {
            const c = wallP(wl, sb + sg * 0.14, dw + 0.4 + bw / 2);
            this.ledTall.push({ m: lotQuad(lot, c[0], 10 + bh / 2, c[1], Math.atan2(wl.t[0] * sg, wl.t[1] * sg), bw, bh), w: bw, h: bh, ad: [rng.int(0, nTall - 1), rng.int(2, 5), rng.range(5, 9), rng.range(0, 60)] });
          }
        }
      }
    }
    const g = this.groups.push({ c: at, shown: false }) - 1;
    this.crowd(crowdLots, rng, g, main);
    if (!main) return;
    // Searchlights on the roofs of the tallest buildings round the square.
    const tall = crowdLots
      .filter((c) => c.close)
      .map((c) => ({ c, b: chunks.lots[layout.lots.indexOf(c.lot)]?.bounds }))
      .filter((t) => t.b)
      .sort((a, b) => b.b!.max.y - a.b!.max.y)
      .slice(0, 4);
    const beamGeo = new THREE.CylinderGeometry(22, 0.6, 700, 20, 1, true);
    beamGeo.translate(0, 350, 0);
    const beamMat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color('#fff2c8') } },
      vertexShader: `varying float vV; varying float vEdge;
        void main() { vV = uv.y; vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vec3 n = normalize(normalMatrix * normal); vEdge = abs(dot(n, normalize(-mv.xyz)));
          gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform vec3 uColor; varying float vV; varying float vEdge;
        void main() { float a = pow(1.0 - vV, 1.6) * pow(vEdge, 2.2) * 0.22; gl_FragColor = vec4(uColor * a, a); }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.materials.push(beamMat);
    for (const t of tall) {
      const b = t.b!;
      const mesh = new THREE.Mesh(beamGeo, beamMat);
      mesh.position.set((b.min.x + b.max.x) / 2, b.max.y - 1, (b.min.z + b.max.z) / 2);
      mesh.frustumCulled = false;
      this.beamGroup.add(mesh);
      this.beams.push({ mesh, az: rng.range(0, Math.PI * 2), tilt: rng.range(0.22, 0.42), speed: rng.range(0.15, 0.3) * (rng.chance(0.5) ? 1 : -1), phase: rng.range(0, 10) });
    }
    this.beamGroup.visible = false;
    this.root.add(this.beamGroup);
  }

  /**
   * People standing about on the sidewalks round a square, food carts at the kerb, street performers
   * with a ring of watchers, and more people out at night.
   */
  private crowd(lots: { lot: CityLot; close: boolean }[], rng: RNG, g: number, main: boolean): void {
    const carts: { lot: CityLot; x: number }[] = [];
    // Street performers first (on the wider close fronts), so the rest of the crowd leaves them room.
    const acts = main ? [9, 10, 12, 11, 14] : rng.chance(0.5) ? [10, 11] : [12, 9];
    const stages = new Map<CityLot, number>();
    const wide = lots.filter((l) => l.close && l.lot.plan.w > 13);
    for (let k = 0; k < Math.min(main ? 4 : 1 + rng.int(0, 1), wide.length); k++) {
      const { lot } = wide[Math.floor((k * wide.length) / Math.min(main ? 4 : 2, wide.length))];
      if (stages.has(lot)) continue;
      const px = lot.plan.w / 2 + rng.range(-2, 2);
      stages.set(lot, px);
      this.performer(lot, px, acts[k % acts.length], rng, g);
    }
    for (const { lot, close } of lots) {
      const w = lot.plan.w;
      const y = lot.matrix.elements[13];
      const at = (x: number, z: number) => new THREE.Vector3(x, 0, z).applyMatrix4(lot.matrix);
      const rot = lotRot(lot);
      const stage = stages.get(lot);
      const free = (x: number) => stage === undefined || Math.abs(x - stage) > 3.2;
      const density = (close ? 0.5 : 0.22) * (main ? 1 : 0.7);
      // Along the building line, facing out to the street and the screens across it (more at night).
      for (let x = 1.2; x < w - 1.2; x += 1.3) {
        if (!free(x)) continue;
        const r = rng.next();
        if (r > density + 0.25) continue;
        const p = at(x + rng.range(-0.3, 0.3), rng.range(-0.55, -0.15));
        const kind = rng.weighted([[0, 4], [1, 3], [2, 1.2], [4, 0.8]] as const);
        this.people.push({ x: p.x, y, z: p.z, yaw: rot + Math.PI + rng.range(-0.6, 0.6), kind, phase: rng.range(0, 100), g, night: r > density });
      }
      // Little groups chatting, a step out from the wall.
      for (let k = 0; k < (close ? 3 : 1); k++) {
        if (!rng.chance(0.7)) continue;
        const gx = rng.range(2, w - 2);
        if (!free(gx)) continue;
        const n = rng.int(2, 3);
        const night = k === 2;
        for (let q = 0; q < n; q++) {
          const a = (q / n) * Math.PI * 2;
          const p = at(gx + Math.cos(a) * 0.55, -0.6 + Math.sin(a) * 0.3);
          const c = at(gx, -0.6);
          this.people.push({ x: p.x, y, z: p.z, yaw: Math.atan2(c.x - p.x, c.z - p.z), kind: 3, phase: rng.range(0, 100), g, night });
        }
      }
      if (!close) continue;
      // Waiting at the kerb near the corners (to cross), facing the road.
      for (const end of [0, 1]) {
        const n = rng.int(1, main ? 4 : 2);
        for (let k = 0; k < n; k++) {
          const x = end ? w - 1.5 - k * 0.8 : 1.5 + k * 0.8;
          const p = at(x, -2.35 + rng.range(-0.15, 0.15));
          this.people.push({ x: p.x, y, z: p.z, yaw: rot + Math.PI + rng.range(-0.3, 0.3), kind: 6, phase: rng.range(0, 100), g });
        }
      }
      if (w > 14 && stage === undefined && rng.chance(0.45) && carts.length < (main ? 5 : 2)) carts.push({ lot, x: w / 2 + rng.range(-w / 5, w / 5) });
    }
    // Food carts: a steel cart with a striped umbrella, the vendor behind it.
    const stripes = [['#e8352c', '#f5c21b'], ['#2f7de1', '#f4f4f2'], ['#2fbf4f', '#f4f4f2'], ['#ff8a1f', '#f4f4f2']];
    for (const c of carts) {
      const e = c.lot.matrix.elements;
      const L = new LocalFrame(this.hardware, e[12], e[13], e[14], lotRot(c.lot));
      const z = -2.2;
      const [a, b] = rng.pick(stripes);
      L.box('solid', c.x - 0.9, 0.35, z - 0.45, c.x + 0.9, 1.15, z + 0.45, col('#c9ccd1'));
      L.box('solid', c.x - 0.95, 1.15, z - 0.5, c.x + 0.95, 1.22, z + 0.5, col('#8f959b'));
      L.box('solid', c.x - 0.92, 0.5, z - 0.47, c.x + 0.92, 0.85, z - 0.45, col(a));
      for (const s of [-1, 1]) L.shape('solid', SHAPES.cyl, c.x + s * 0.55, 0.3, z, 0.3, 0.12, 0.3, col('#1d1d1f'), new THREE.Vector3(0, 0, 1));
      L.box('solid', c.x - 0.03, 1.2, z - 0.03, c.x + 0.03, 2.6, z + 0.03, col('#d6d6d2'));
      for (let k = 0; k < 8; k++) {
        const a0 = (k / 8) * Math.PI * 2;
        const a1 = ((k + 1) / 8) * Math.PI * 2;
        L.poly('solid', [[c.x, 2.85, z], [c.x + Math.cos(a0) * 1.35, 2.4, z + Math.sin(a0) * 1.35], [c.x + Math.cos(a1) * 1.35, 2.4, z + Math.sin(a1) * 1.35]], col(k % 2 ? a : b), [0, 1, 0]);
      }
      // Boxes of goods, a little sign (lit at night).
      L.box('solid', c.x - 0.7, 1.22, z - 0.3, c.x - 0.2, 1.45, z + 0.3, col('#f4f4f2'));
      L.box('lamp', c.x + 0.1, 1.22, z - 0.35, c.x + 0.8, 1.6, z - 0.31, col(a));
      const v = new THREE.Vector3(c.x, 0, z + 0.95).applyMatrix4(c.lot.matrix);
      this.people.push({ x: v.x, y: e[13], z: v.z, yaw: lotRot(c.lot) + Math.PI, kind: 5, phase: rng.range(0, 100), g });
    }
  }

  /**
   * A street performer on the sidewalk in front of a lot (at x along its front), their props, and a
   * ring of people watching.
   */
  private performer(lot: CityLot, x: number, kind: number, rng: RNG, g: number): void {
    const e = lot.matrix.elements;
    const rot = lotRot(lot);
    const y = e[13];
    const at = (lx: number, lz: number) => new THREE.Vector3(lx, 0, lz).applyMatrix4(lot.matrix);
    const pz = kind === 9 ? -1.5 : -0.8;
    const P = at(x, pz);
    const yaw = rot + Math.PI; // facing the street
    // The performer's own frame: +z is the way they face.
    const F = new LocalFrame(this.hardware, P.x, y, P.z, yaw);
    const me: Person = { x: P.x, y, z: P.z, yaw, kind, phase: rng.range(0, 100), g };
    this.acts.push({ at: new THREE.Vector3(P.x, y, P.z), out: new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw)), kind });
    switch (kind) {
      case 9: // breakdancer: a square of cardboard, a boombox beside it
        F.box('solid', -0.95, 0.01, -0.95, 0.95, 0.03, 0.95, col('#b08a5a'));
        F.box('solid', 1.15, 0, -0.2, 1.65, 0.3, 0.05, col('#2a2b2e'));
        for (const sx of [1.27, 1.53]) F.shape('solid', SHAPES.cyl, sx, 0.15, 0.055, 0.09, 0.02, 0.09, col('#8f959b'), new THREE.Vector3(0, 0, 1));
        break;
      case 10: // busker: a guitar across the body, an open case for coins
        F.box('solid', -0.32, 0.78, 0.16, 0.12, 1.22, 0.28, col('#b5651d'));
        F.shape('solid', SHAPES.cyl, -0.1, 1.0, 0.285, 0.07, 0.01, 0.07, col('#2a1d12'), new THREE.Vector3(0, 0, 1));
        F.beam('solid', [0.1, 1.08, 0.22], [0.75, 1.35, 0.22], 0.045, col('#5a3a1a'));
        F.box('solid', -0.45, 0, 0.8, 0.45, 0.1, 1.15, col('#2a2b2e'));
        F.box('solid', -0.4, 0.1, 0.84, 0.4, 0.11, 1.11, col('#a3232a'));
        F.box('solid', -0.45, 0.1, 1.15, 0.45, 0.45, 1.2, col('#2a2b2e'));
        break;
      case 11: {
        // living statue: painted all over, on a plinth, a hat for coins
        me.y += 0.55;
        me.tint = rng.chance(0.5) ? '#d4af37' : '#c0c4c8';
        F.box('solid', -0.45, 0, -0.45, 0.45, 0.55, 0.45, col('#e8e2cf'));
        F.shape('solid', SHAPES.cyl, 0, 0.06, 0.85, 0.2, 0.12, 0.2, col('#1d1d1f'));
        break;
      }
      case 12: // juggler (the balls are animated), a hat on the ground
        F.shape('solid', SHAPES.cyl, 0.5, 0.06, 0.7, 0.2, 0.12, 0.2, col('#1d1d1f'));
        this.jugglers.push(this.people.length);
        break;
      case 14: // drummer: three upturned buckets
        for (const [bx, r] of [[-0.42, 0.18], [0, 0.2], [0.42, 0.17]] as const) {
          F.shape('solid', SHAPES.cyl, bx, 0.24, 0.55, r, 0.48, r, col(bx === 0 ? '#ff8a1f' : '#f4f4f2'));
          F.shape('solid', SHAPES.cyl, bx, 0.485, 0.55, r * 0.95, 0.01, r * 0.95, col('#2a2b2e'));
        }
        break;
    }
    this.people.push(me);
    // Watchers: a flattened arc round the act on the sidewalk (wide along the building line, as deep as
    // the sidewalk allows), the front left open towards the street.
    const n = rng.int(main(kind) ? 6 : 4, main(kind) ? 10 : 7);
    const rad = kind === 9 ? 2.4 : 1.8;
    const room = Math.max(0.6, pz + 2.8); // to the kerb
    for (let k = 0; k < n; k++) {
      const side = k % 2 ? 1 : -1;
      const row = Math.floor(k / 2);
      const a = side * (0.75 + (row % 3) * 0.42 + rng.range(-0.06, 0.06));
      const ring = Math.floor(row / 3) * 0.85;
      const lx = x + Math.sin(a) * (rad + 0.4 + ring);
      const lz = Math.min(-0.35, Math.max(-2.75, pz - Math.cos(a) * Math.min(rad + ring, room)));
      const q = at(lx, lz);
      const face = Math.atan2(P.x - q.x, P.z - q.z);
      const night = k >= n - 2;
      this.people.push({ x: q.x, y, z: q.z, yaw: face + rng.range(-0.15, 0.15), kind: rng.chance(0.25) ? 1 : 13, phase: rng.range(0, 100), g, night });
    }
    function main(k: number) {
      return k === 9 || k === 12;
    }
  }

  /**
   * Night spots: clubs and bars on the busy streets get a neon sign over the door and, at night, a queue
   * behind a rope with a bouncer at the door and people chatting outside.
   */
  private nightlife(o: CityLifeOptions, rng: RNG): void {
    const { layout, chunks } = o;
    const NEON = ['#ff2fb4', '#2fe6ff', '#b45cff', '#ffe14a', '#ff5a3a', '#4aff8a'];
    const spots: number[] = [];
    layout.lots.forEach((lot, i) => {
      const k = lot.plan.kind;
      if (k !== 'retail' && k !== 'midrise' && k !== 'hotel' && k !== 'tower') return;
      const d = lot.district;
      const p = d === 'cbd' ? 0.22 : d === 'inner' || d === 'oldtown' || d === 'markaz' ? 0.14 : d === 'townCenter' ? 0.18 : 0;
      if (p && lot.plan.w > 11 && rng.next() < p) spots.push(i);
    });
    // Closest to the squares first; at most 36.
    const sq = this.squares.map((s) => s.at);
    const dSq = (i: number) => Math.min(Infinity, ...sq.map((c) => Math.hypot(layout.lots[i].matrix.elements[12] - c.x, layout.lots[i].matrix.elements[14] - c.z)));
    spots.sort((a, b) => dSq(a) - dSq(b));
    let made = 0;
    for (const i of spots) {
      if (made >= 36 || this.plazaLots.has(i)) continue;
      const lot = layout.lots[i];
      const m = chunks.ensureModel(i);
      const w = lot.plan.w;
      // A door on the front wall (the nearest ground-floor mass to the street that spans it).
      let x = 0;
      let wz = Infinity;
      let top = 0;
      for (let tries = 0; tries < 4 && !Number.isFinite(wz); tries++) {
        x = rng.range(3.5, w - 3.5);
        for (const ms of m.masses) {
          if (ms.rect.x0 > x - 1.2 || ms.rect.x1 < x + 1.2 || ms.baseY > 1) continue;
          if (ms.rect.z0 < wz) {
            wz = ms.rect.z0;
            top = massTop(ms);
          }
        }
      }
      if (!Number.isFinite(wz) || wz > 8 || top < 3.6) continue;
      const sy = Math.min(3.2, top - 0.9); // the sign's foot
      const out = Math.max(0, ...[...m.balconies, ...(m.fireEscapes ?? [])].map((b) => (Math.abs(b.cz - wz) < 3 ? b.depth : 0)));
      if (out > 0.6) continue;
      const e = lot.matrix.elements;
      const rot = lotRot(lot);
      const y = e[13];
      const L = new LocalFrame(this.hardware, e[12], y, e[14], rot);
      const neon = col(rng.pick(NEON));
      const sw = rng.range(2.6, 4.2);
      // Neon sign and the strip round the door.
      L.box('solid', x - sw / 2 - 0.1, sy - 0.15, wz - 0.22, x + sw / 2 + 0.1, sy + 0.85, wz, col('#141619'));
      L.box('lamp', x - sw / 2, sy, wz - 0.26, x + sw / 2, sy + 0.7, wz - 0.2, neon);
      const dh = Math.min(2.7, sy - 0.3);
      for (const sx of [-0.9, 0.9]) L.box('lamp', x + sx - 0.05, 0, wz - 0.12, x + sx + 0.05, dh, wz - 0.04, neon);
      L.box('lamp', x - 0.95, dh - 0.1, wz - 0.12, x + 0.95, dh, wz - 0.04, neon);
      // Rope line: stanchions along the sidewalk with a red rope.
      const dir = rng.chance(0.5) ? 1 : -1;
      const len = Math.min(rng.range(5, 8), dir > 0 ? w - x - 1 : x - 1);
      if (len < 3) continue;
      const rz = Math.min(wz, 0) - 1.5;
      const posts: number[] = [];
      for (let d = 1.2; d <= len; d += 1.4) posts.push(x + dir * d);
      for (const px of posts) {
        L.shape('solid', SHAPES.cyl, px, 0.03, rz, 0.16, 0.06, 0.16, col('#c9a227'));
        L.shape('solid', SHAPES.cyl, px, 0.5, rz, 0.035, 0.95, 0.035, col('#c9a227'));
      }
      for (let k = 0; k + 1 < posts.length; k++) L.beam('solid', [posts[k], 0.9, rz], [posts[k + 1], 0.9, rz], 0.035, col('#a3232a'));
      const gi = this.groups.push({ c: new THREE.Vector3(e[12], y, e[14]), shown: false }) - 1;
      if (!this.club) {
        const c = new THREE.Vector3(x, 0, rz).applyMatrix4(lot.matrix);
        this.club = { at: new THREE.Vector3(c.x, y, c.z), out: new THREE.Vector3(-Math.sin(rot), 0, -Math.cos(rot)) };
      }
      const at = (lx: number, lz: number) => new THREE.Vector3(lx, 0, lz).applyMatrix4(lot.matrix);
      // The bouncer by the door, arms folded.
      const bp = at(x - dir * 1.3, Math.min(wz, 0) - 0.5);
      this.people.push({ x: bp.x, y, z: bp.z, yaw: rot + Math.PI - dir * 0.5, kind: 8, phase: rng.range(0, 100), g: gi, night: true });
      // The queue between the wall and the rope, facing the door.
      const qn = Math.min(posts.length * 2, rng.int(4, 10));
      for (let k = 0; k < qn; k++) {
        const q = at(x + dir * (1.4 + k * 0.75) + rng.range(-0.1, 0.1), rz + 0.6 + rng.range(-0.15, 0.15));
        this.people.push({ x: q.x, y, z: q.z, yaw: rot + (dir > 0 ? -Math.PI / 2 : Math.PI / 2) + rng.range(-0.3, 0.3), kind: rng.chance(0.3) ? 3 : 7, phase: rng.range(0, 100), g: gi, night: true });
      }
      // A few chatting outside, on the far side of the door.
      const n = rng.int(2, 4);
      const cx = x - dir * 3.2;
      if (cx > 1.5 && cx < w - 1.5) {
        for (let k = 0; k < n; k++) {
          const a = (k / n) * Math.PI * 2;
          const q = at(cx + Math.cos(a) * 0.55, rz + 0.3 + Math.sin(a) * 0.35);
          const c = at(cx, rz + 0.3);
          this.people.push({ x: q.x, y, z: q.z, yaw: Math.atan2(c.x - q.x, c.z - q.z), kind: 3, phase: rng.range(0, 100), g: gi, night: true });
        }
      }
      made++;
    }
  }

  /** The instanced figures for every person collected (squares, performers, night spots). */
  private figures(rng: RNG): void {
    const n = this.people.length;
    if (!n) return;
    const geo = personGeometries();
    const make = (part: PersonPart, k: number) => {
      const im = new THREE.InstancedMesh(geo[part], this.plastic, n * k);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * k * 3).fill(1), 3);
      im.frustumCulled = false;
      this.root.add(im);
      this.parts[part] = im;
      return im;
    };
    const head = make('head', 1);
    const hair = make('hair', 1);
    const torso = make('torso', 1);
    const arm = make('arm', 2);
    const leg = make('leg', 2);
    const pick = (a: string[]) => new THREE.Color(rng.pick(a));
    this.people.forEach((p, i) => {
      const t = p.tint ? new THREE.Color(p.tint) : null;
      const skin = t ?? pick(SKIN);
      const shirt = t ?? (p.kind === 5 ? new THREE.Color('#f4f4f2') : p.kind === 8 ? new THREE.Color('#1d1d1f') : pick(SHIRT));
      head.setColorAt(i, skin);
      hair.setColorAt(i, t ?? (p.kind === 8 ? new THREE.Color('#1d1d1f') : pick(HAIR)));
      torso.setColorAt(i, shirt);
      const armC = t ?? (p.kind === 8 || rng.chance(0.5) ? shirt : skin);
      const pants = t ?? (p.kind === 8 ? new THREE.Color('#2a2b2e') : pick(PANTS));
      for (const s of [0, 1]) {
        arm.setColorAt(i * 2 + s, armC);
        leg.setColorAt(i * 2 + s, pants);
      }
    });
    // Juggling balls: three each.
    if (this.jugglers.length) {
      const bg = new THREE.SphereGeometry(0.075, 8, 6);
      const mat = new THREE.MeshStandardMaterial({ roughness: 0.4 });
      this.materials.push(mat);
      this.balls = new THREE.InstancedMesh(bg, mat, this.jugglers.length * 3);
      this.balls.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.balls.frustumCulled = false;
      const BC = ['#e8352c', '#f5c21b', '#2f7de1', '#2fbf4f', '#ff6fae'];
      for (let i = 0; i < this.jugglers.length * 3; i++) this.balls.setColorAt(i, new THREE.Color(BC[i % BC.length]));
      this.root.add(this.balls);
    }
    // Everyone starts hidden; update() shows the groups near the camera.
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (const k of ['head', 'hair', 'torso', 'arm', 'leg'] as PersonPart[]) {
      const im = this.parts[k]!;
      for (let i = 0; i < im.count; i++) im.setMatrixAt(i, zero);
    }
    if (this.balls) for (let i = 0; i < this.balls.count; i++) this.balls.setMatrixAt(i, zero);
  }

  /** Pose everyone in a shown group (and hide the rest: far groups, night people by day). */
  private poseCrowd(force = false): void {
    const P = this.parts;
    if (!P.head) return;
    const t = this.time;
    const base = new THREE.Matrix4();
    const part = new THREE.Matrix4();
    const rot = new THREE.Matrix4();
    const flip = new THREE.Matrix4();
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    const e = new THREE.Euler();
    const hide = (i: number) => {
      P.torso!.setMatrixAt(i, zero);
      P.head!.setMatrixAt(i, zero);
      P.hair!.setMatrixAt(i, zero);
      for (const s of [0, 1]) {
        P.leg!.setMatrixAt(i * 2 + s, zero);
        P.arm!.setMatrixAt(i * 2 + s, zero);
      }
    };
    let touched = false;
    this.people.forEach((p, i) => {
      const grp = this.groups[p.g];
      const show = grp.shown && (!p.night || this.night);
      if (!show) {
        if (force) hide(i);
        return;
      }
      touched = true;
      const ph = p.phase;
      let bob = 0;
      let headYaw = Math.sin(t * 0.35 + ph) * 0.35;
      let headPitch = 0;
      let armX = [0.08 * Math.sin(t * 1.3 + ph), 0.08 * Math.sin(t * 1.3 + ph + 1)];
      let armZ = [0.06, 0.06];
      const legX = [0, 0];
      let yaw = p.yaw;
      let upside = false;
      switch (p.kind) {
        case 0: // looking up at the screens
          headPitch = -0.38 + Math.sin(t * 0.2 + ph) * 0.08;
          break;
        case 1: {
          // taking photos: phone held up for a while, then down
          const up = Math.sin(t * 0.4 + ph) > -0.2;
          headPitch = up ? -0.3 : -0.1;
          if (up) {
            armX = [-1.75, -1.75];
            armZ = [-0.35, -0.35];
          }
          headYaw *= 0.3;
          break;
        }
        case 2: // waving
          armZ = [2.55 + Math.sin(t * 7 + ph) * 0.35, 0.06];
          headPitch = -0.1;
          break;
        case 3: // chatting: hands going
          armX = [-0.5 + Math.sin(t * 2.3 + ph) * 0.45, 0.05];
          headYaw = Math.sin(t * 0.9 + ph) * 0.25;
          headPitch = Math.sin(t * 1.7 + ph) * 0.06;
          break;
        case 4: {
          // cheering: hops with both arms up now and then
          const hop = Math.max(0, Math.sin(t * 5 + ph));
          const on = Math.sin(t * 0.5 + ph) > 0.3;
          if (on) {
            bob = hop * 0.18;
            armZ = [2.7 + hop * 0.2, 2.7 + hop * 0.2];
          }
          headPitch = -0.25;
          break;
        }
        case 5: // vendor: serving
          armX = [-0.9 + Math.sin(t * 3 + ph) * 0.3, -0.9 + Math.sin(t * 3 + ph + 2) * 0.3];
          headYaw = Math.sin(t * 0.6 + ph) * 0.5;
          break;
        case 6: // waiting at the kerb, glancing along the road
          headYaw = Math.sin(t * 0.5 + ph) * 0.8;
          yaw += Math.sin(t * 0.13 + ph) * 0.1;
          break;
        case 7: {
          // queueing: shifting weight, checking the phone now and then
          const phone = Math.sin(t * 0.3 + ph) > 0.4;
          if (phone) {
            armX = [-1.2, 0.05];
            headPitch = 0.35;
          }
          yaw += Math.sin(t * 0.21 + ph) * 0.15;
          break;
        }
        case 8: // bouncer: arms folded, scanning the street
          armX = [-1.25, -1.25];
          armZ = [-0.75, -0.75];
          headYaw = Math.sin(t * 0.25 + ph) * 0.7;
          break;
        case 9: {
          // breakdancer: toprock, then a spin, then a handstand freeze
          const c = (t + ph) % 7;
          if (c < 3.5) {
            const st = t * 6 + ph;
            bob = Math.abs(Math.sin(st)) * 0.12;
            legX[0] = Math.max(0, Math.sin(st)) * -0.9;
            legX[1] = Math.max(0, -Math.sin(st)) * -0.9;
            armX = [-0.6 + Math.sin(st) * 0.6, -0.6 - Math.sin(st) * 0.6];
            armZ = [0.5, 0.5];
            yaw += Math.sin(t * 1.3 + ph) * 0.5;
          } else if (c < 5.2) {
            yaw += c * 11;
            bob = -0.3;
            legX[0] = -1.3;
            legX[1] = -0.4;
            armZ = [1.4, 1.4];
          } else {
            upside = true;
            armZ = [Math.PI, Math.PI];
            legX[0] = 0.5 * Math.sin(t * 2 + ph);
            legX[1] = -0.6;
          }
          break;
        }
        case 10: // busker: strumming, nodding along
          armX = [-0.75, -1.0 + Math.sin(t * 9 + ph) * 0.18];
          armZ = [-0.35, 0.4];
          headPitch = 0.12 + Math.sin(t * 4 + ph) * 0.1;
          headYaw = Math.sin(t * 0.4 + ph) * 0.25;
          break;
        case 11: {
          // living statue: frozen in a pose; now and then a slow change of pose
          const k = Math.floor((t + ph) / 9) % 3;
          headYaw = [0.4, -0.3, 0][k];
          headPitch = [-0.2, 0, -0.35][k];
          armX = [[-1.5, 0], [-0.4, -1.6], [0, 0]][k];
          armZ = [[0.2, 0.06], [0.06, 0.06], [2.6, 2.6]][k];
          break;
        }
        case 12: {
          // juggler: hands taking turns
          const ju = t * 7 + ph;
          armX = [-1.15 + Math.sin(ju) * 0.35, -1.15 - Math.sin(ju) * 0.35];
          armZ = [-0.15, -0.15];
          headPitch = -0.35;
          headYaw = 0;
          break;
        }
        case 13: {
          // watching a show: clapping now and then
          const clap = Math.sin(t * 0.45 + ph) > 0.5;
          if (clap) {
            const c = Math.abs(Math.sin(t * 9 + ph));
            armX = [-1.2, -1.2];
            armZ = [-0.35 - c * 0.25, -0.35 - c * 0.25];
          }
          headPitch = 0.05;
          headYaw = Math.sin(t * 0.3 + ph) * 0.15;
          break;
        }
        case 14: {
          // bucket drummer: sticks flying
          const dr = t * 11 + ph;
          armX = [-0.9 + Math.sin(dr) * 0.45, -0.9 + Math.sin(dr + 2.2) * 0.45];
          armZ = [0.25, 0.25];
          headPitch = 0.3 + Math.sin(t * 5.5 + ph) * 0.08;
          bob = Math.abs(Math.sin(t * 5.5 + ph)) * 0.04;
          break;
        }
      }
      base.makeRotationY(yaw).setPosition(p.x, p.y + bob, p.z);
      if (upside) {
        // On the hands: flipped over, hands on the ground (shoulders 1.4 + arms 0.66 above the feet).
        base.multiply(flip.makeTranslation(0, 2.06, 0)).multiply(flip.makeRotationX(Math.PI));
      }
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
    if (touched || force) for (const k of ['head', 'hair', 'torso', 'arm', 'leg'] as PersonPart[]) P[k]!.instanceMatrix.needsUpdate = true;
    // The jugglers' balls: a cascade from hand to hand.
    if (this.balls) {
      this.jugglers.forEach((pi, j) => {
        const p = this.people[pi];
        const show = this.groups[p.g].shown;
        for (let k = 0; k < 3; k++) {
          if (!show) {
            if (force) this.balls!.setMatrixAt(j * 3 + k, zero);
            continue;
          }
          const u = ((t * 1.15 + p.phase + k / 3) % 1) * 2; // 0..2: one throw each way
          const side = u < 1 ? 1 : -1;
          const f = u % 1;
          const lx = side * (0.32 - 0.64 * f);
          const ly = 1.35 + 4 * f * (1 - f) * 0.9;
          part.makeTranslation(lx, ly, 0.45).premultiply(base.makeRotationY(p.yaw).setPosition(p.x, p.y, p.z));
          this.balls!.setMatrixAt(j * 3 + k, part);
        }
      });
      this.balls.instanceMatrix.needsUpdate = true;
    }
  }

  // ---------------------------------------------------------------- roadside billboards

  private roadside(o: CityLifeOptions, rng: RNG): void {
    const { map, layout } = o;
    const city = map.sites.find((s) => s.kind === 'city');
    if (!city) return;
    const lines: { pts: { x: number; z: number }[]; off: number }[] = [];
    for (const l of map.links) if (l.kind === 'highway') lines.push({ pts: l.pts, off: l.width / 2 + 17 });
    if (layout.motorway) lines.push({ pts: layout.motorway.pts, off: MW.half + 19 });
    // Everything a pole must keep clear of.
    const segs: { ax: number; az: number; bx: number; bz: number; hw: number }[] = layout.roads.map((r: Road) => ({ ax: r.ax, az: r.az, bx: r.bx, bz: r.bz, hw: r.hw }));
    for (const ln of lines) for (let i = 1; i < ln.pts.length; i++) segs.push({ ax: ln.pts[i - 1].x, az: ln.pts[i - 1].z, bx: ln.pts[i].x, bz: ln.pts[i].z, hw: ln.off - 12 });
    const C = 60;
    const hash = new Map<string, number[]>();
    segs.forEach((s, k) => {
      for (let x = Math.floor((Math.min(s.ax, s.bx) - 30) / C); x <= Math.floor((Math.max(s.ax, s.bx) + 30) / C); x++) {
        for (let z = Math.floor((Math.min(s.az, s.bz) - 30) / C); z <= Math.floor((Math.max(s.az, s.bz) + 30) / C); z++) {
          const kk = `${x},${z}`;
          const l = hash.get(kk);
          if (l) l.push(k);
          else hash.set(kk, [k]);
        }
      }
    });
    const clear = (x: number, z: number, m: number) => {
      for (const k of hash.get(`${Math.floor(x / C)},${Math.floor(z / C)}`) ?? []) {
        const s = segs[k];
        const dx = s.bx - s.ax;
        const dz = s.bz - s.az;
        const L2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / L2));
        if (Math.hypot(x - s.ax - dx * t, z - s.az - dz * t) < s.hw + m) return false;
      }
      return true;
    };
    const padHit = (x: number, z: number) =>
      layout.pads.some((p) => {
        let inside = false;
        const q = p.pts;
        for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
          if (q[i][1] > z !== q[j][1] > z && x < ((q[j][0] - q[i][0]) * (z - q[i][1])) / (q[j][1] - q[i][1]) + q[i][0]) inside = !inside;
        }
        return inside;
      });
    const placed: P2[] = [];
    const nAds = AD_COUNTS.landscape;
    for (const ln of lines) {
      let side = rng.chance(0.5) ? 1 : -1;
      let next = rng.range(120, 300);
      let acc = 0;
      for (let i = 1; i < ln.pts.length; i++) {
        const a = ln.pts[i - 1];
        const b = ln.pts[i];
        const sl = Math.hypot(b.x - a.x, b.z - a.z);
        acc += sl;
        if (acc < next || sl < 1) continue;
        acc = 0;
        next = rng.range(260, 420);
        const t: P2 = [(b.x - a.x) / sl, (b.z - a.z) / sl];
        const nrm: P2 = [-t[1], t[0]];
        side = -side;
        const x = b.x + nrm[0] * ln.off * side;
        const z = b.z + nrm[1] * ln.off * side;
        const dc = Math.hypot(x - city.x, z - city.z);
        if (dc < city.r * 0.45 || dc > city.r * 2.6) continue;
        if (Math.abs(x) > map.size / 2 - 60 || Math.abs(z) > map.size / 2 - 60) continue;
        const g = heightAt(map, x, z);
        if (g < 0.8 || slopeAt(map, x, z) > 0.3) continue;
        if (!clear(x, z, 9) || padHit(x, z) || placed.some((p) => Math.hypot(p[0] - x, p[1] - z) < 150)) continue;
        // Local frame: +z towards the road.
        const psi = Math.atan2(-nrm[0] * side, -nrm[1] * side);
        const L = new LocalFrame(this.hardware, x, g, z, psi);
        const H = rng.range(10, 13);
        const pw = 12;
        const ph = 6;
        const sp = 0.42; // splay of the V
        L.shape('solid', SHAPES.cyl, 0, H / 2, 0, 0.45, H, 0.45, col('#8f959b'));
        L.box('solid', -1.2, 0, -1.2, 1.2, 0.5, 1.2, col('#a8a49b'));
        const tri = rng.chance(0.5);
        for (const s of [-1, 1]) {
          const e: [number, number] = [s * Math.sin(sp), Math.cos(sp)]; // along the panel (x, z)
          const nn: [number, number] = [s * Math.cos(sp), -Math.sin(sp)]; // outward normal
          const cx = e[0] * (pw / 2 + 0.4);
          const cz = e[1] * (pw / 2 + 0.4) - 1.2;
          // Frame behind the panel, arms back to the pole, catwalk and lamps below.
          L.beam('solid', [0, H, -1.2], [cx + e[0] * pw * 0.4, H, cz + e[1] * pw * 0.4], 0.3, STEEL);
          L.beam('solid', [0, H + ph * 0.9, -1.2], [cx + e[0] * pw * 0.4, H + ph * 0.9, cz + e[1] * pw * 0.4], 0.22, STEEL);
          const back = (d: number): [number, number, number] => [cx - nn[0] * 0.15 + e[0] * d, 0, cz - nn[1] * 0.15 + e[1] * d];
          for (const d of [-pw / 2 - 0.2, pw / 2 + 0.2]) {
            const p = back(d);
            L.beam('solid', [p[0], H - 0.2, p[2]], [p[0], H + ph + 0.2, p[2]], 0.25, FRAME);
          }
          L.beam('solid', [back(-pw / 2 - 0.2)[0], H + ph + 0.2, back(-pw / 2 - 0.2)[2]], [back(pw / 2 + 0.2)[0], H + ph + 0.2, back(pw / 2 + 0.2)[2]], 0.25, FRAME);
          L.beam('solid', [back(-pw / 2 - 0.2)[0], H - 0.2, back(-pw / 2 - 0.2)[2]], [back(pw / 2 + 0.2)[0], H - 0.2, back(pw / 2 + 0.2)[2]], 0.25, FRAME);
          for (const d of [-pw / 3, 0, pw / 3]) {
            const p = back(d);
            const lx = p[0] + nn[0] * 1.6;
            const lz = p[2] + nn[1] * 1.6;
            L.beam('solid', [p[0], H - 0.3, p[2]], [lx, H - 0.5, lz], 0.08, STEEL);
            L.box('lamp', lx - 0.3, H - 0.7, lz - 0.3, lx + 0.3, H - 0.45, lz + 0.3, LAMP);
          }
          const wp = L.p(cx + nn[0] * 0.02, H + ph / 2, cz + nn[1] * 0.02);
          const yaw = psi + Math.atan2(nn[0], nn[1]);
          this.print.push({ m: worldQuad(wp.x, wp.y, wp.z, yaw, pw, ph), w: pw, h: ph, ad: [rng.int(0, nAds - 1), tri ? 3 : 1, rng.range(6, 9), rng.range(0, 60)] });
        }
        placed.push([x, z]);
        if (!this.billboard) this.billboard = new THREE.Vector3(x, g + H, z);
      }
    }
  }

  // ---------------------------------------------------------------- sky

  private makeBlimp(o: CityLifeOptions, rng: RNG, city: { x: number; z: number; r: number }): void {
    const mats = o.mats.materials;
    const group = new THREE.Group();
    // Smooth envelope in white with a coloured band, toy-bright fins and gondola.
    const band = new THREE.Color(rng.pick(['#e8352c', '#2f7de1', '#f5c21b', '#2fbf4f']));
    const body = new THREE.SphereGeometry(1, 28, 16).toNonIndexed();
    body.scale(7.5, 7.5, 24);
    const pos = body.getAttribute('position');
    const colors = new Float32Array(pos.count * 3);
    const white = new THREE.Color('#f4f4f2');
    for (let i = 0; i < pos.count; i += 3) {
      const zc = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
      const c = Math.abs(zc - 9) < 2.2 || zc < -21 ? band : white;
      for (let k = 0; k < 3; k++) colors.set([c.r, c.g, c.b], (i + k) * 3);
    }
    body.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    body.deleteAttribute('uv');
    group.add(new THREE.Mesh(body, mats.solid));
    const b = new MeshBuilder();
    const L = new LocalFrame(b, 0, 0, 0, 0);
    for (const [x, y] of [[0, 1], [0, -1], [1, 0], [-1, 0]] as [number, number][]) {
      const r0 = 4.2;
      L.poly('solid', [[x * r0, y * r0, 15], [x * 10.5, y * 10.5, 20], [x * 10.5, y * 10.5, 25.5], [x * 2, y * 2, 24]], band, [y, -x, 0]);
      L.poly('solid', [[x * r0, y * r0, 15], [x * 2, y * 2, 24], [x * 10.5, y * 10.5, 25.5], [x * 10.5, y * 10.5, 20]], band, [-y, x, 0]);
    }
    L.box('solid', -1.6, -9.3, -4, 1.6, -6.8, 4, col('#e9e6df'));
    L.box('glass', -1.62, -8.6, -3.6, 1.62, -7.4, 2.8, col('#2b3a48'));
    L.box('solid', -1.7, -9.5, -4.2, 1.7, -9.25, 4.2, band);
    const studs = col('#f4f4f2');
    for (let z = -12; z <= 12; z += 4) for (const x of [-1.2, 1.2]) L.shape('solid', SHAPES.cylLow, x, 7.45 * Math.sqrt(Math.max(0, 1 - (z / 24) ** 2)) - 0.1, z, 0.55, 0.4, 0.55, studs);
    group.add(b.build(mats));
    // Propellers on outriggers.
    const props: THREE.Object3D[] = [];
    const propGeo = new THREE.BoxGeometry(0.25, 3.2, 0.12);
    const propMat = new THREE.MeshStandardMaterial({ color: '#2a2b2e', roughness: 0.5 });
    this.materials.push(propMat);
    for (const s of [-1, 1]) {
      const p = new THREE.Mesh(propGeo, propMat);
      p.position.set(s * 3.4, -7.8, 2.5);
      group.add(p);
      props.push(p);
    }
    const light = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 6), new THREE.MeshBasicMaterial({ color: '#ff3b30' }));
    light.position.set(0, 0, 24.2);
    group.add(light);
    this.materials.push(light.material as THREE.Material);
    // Screens on the flanks.
    const nAds = AD_COUNTS.landscape;
    const side: Screen[] = [-1, 1].map((s) => ({ m: worldQuad(s * 7.7, 0.4, -1, (s * Math.PI) / 2, 17, 8.5), w: 17, h: 8.5, ad: [rng.int(0, nAds - 1), 6, 6, rng.range(0, 30)] as [number, number, number, number] }));
    const sm = screenMesh(side, this.ledMaterial());
    sm.frustumCulled = false;
    group.add(sm);
    this.screenMeshes.push(sm);
    group.traverse((o) => (o.castShadow = false));
    const skyline = 160;
    this.blimp = { group, props, light, c: [city.x, city.z], r: city.r * 0.32 + 120, y: skyline + rng.range(30, 70), a: rng.range(0, Math.PI * 2) };
    this.root.add(group);
    this.placeBlimp(0);
  }

  private placeBlimp(dt: number): void {
    const B = this.blimp;
    if (!B) return;
    B.a += (dt * 8) / B.r;
    const x = B.c[0] + Math.cos(B.a) * B.r;
    const z = B.c[1] + Math.sin(B.a) * B.r;
    B.group.position.set(x, B.y + Math.sin(this.time * 0.25) * 3, z);
    // Heading along the circle (nose at -z in its frame).
    const tx = -Math.sin(B.a);
    const tz = Math.cos(B.a);
    B.group.rotation.set(Math.sin(this.time * 0.3) * 0.02, Math.atan2(-tx, -tz), 0.04);
    for (const p of B.props) p.rotation.z += dt * 14;
    B.light.visible = Math.floor(this.time * 1.2) % 2 === 0;
  }

  private makeBirds(o: CityLifeOptions, rng: RNG, city: { x: number; z: number; r: number }): void {
    // A small gull/pigeon: body and two wings that flap in the vertex shader.
    const b = new MeshBuilder();
    const L = new LocalFrame(b, 0, 0, 0, 0);
    L.box('solid', -0.09, -0.07, -0.3, 0.09, 0.07, 0.3, col('#ffffff'));
    for (const s of [-1, 1]) L.poly('solid', [[s * 0.08, 0, -0.18], [s * 0.85, 0.02, 0.02], [s * 0.85, 0.02, 0.14], [s * 0.08, 0, 0.12]], col('#ffffff'), [0, 1, 0]);
    L.box('solid', -0.06, -0.04, 0.3, 0.06, 0.03, 0.5, col('#ffffff'));
    const geo = (b.build(o.mats.materials).children[0] as THREE.Mesh).geometry;
    const flocks: NonNullable<CityLife['birds']>['flocks'] = [];
    let total = 0;
    for (let f = 0; f < 7; f++) {
      const a = rng.range(0, Math.PI * 2);
      const d = rng.range(0, city.r * 0.8);
      const n = rng.int(8, 16);
      const offs = Array.from({ length: n }, () => new THREE.Vector3(rng.range(-9, 9), rng.range(-3, 3), rng.range(-9, 9)));
      flocks.push({ c: [city.x + Math.cos(a) * d, city.z + Math.sin(a) * d], r: rng.range(50, 130), y: rng.range(30, 70), a: rng.range(0, Math.PI * 2), speed: rng.range(9, 13) * (rng.chance(0.5) ? 1 : -1), n, offs });
      total += n;
    }
    const phase = new Float32Array(total);
    for (let i = 0; i < total; i++) phase[i] = rng.range(0, 6.28);
    geo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phase, 1));
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    const uTime = this.uTime;
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = uTime;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aPhase;\nuniform float uTime;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.y += sin(uTime * 9.0 + aPhase) * 0.55 * smoothstep(0.08, 0.85, abs(transformed.x));');
    };
    mat.customProgramCacheKey = () => 'flapping-birds';
    this.materials.push(mat);
    const mesh = new THREE.InstancedMesh(geo, mat, total);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    const tints = ['#f4f4f2', '#d9dde2', '#7c858c', '#5a5f66'];
    for (let i = 0; i < total; i++) mesh.setColorAt(i, new THREE.Color(rng.pick(tints)));
    this.root.add(mesh);
    this.birds = { mesh, flocks };
    this.moveBirds(0);
  }

  private moveBirds(dt: number): void {
    const B = this.birds;
    if (!B) return;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3(1.6, 1.6, 1.6);
    const p = new THREE.Vector3();
    let i = 0;
    for (const f of B.flocks) {
      f.a += (dt * f.speed) / f.r;
      const cx = f.c[0] + Math.cos(f.a) * f.r;
      const cz = f.c[1] + Math.sin(f.a) * f.r;
      const dir = Math.sign(f.speed);
      const tx = -Math.sin(f.a) * dir;
      const tz = Math.cos(f.a) * dir;
      const yaw = Math.atan2(-tx, -tz);
      for (let k = 0; k < f.n; k++) {
        const o = f.offs[k];
        const w = this.time * 0.6 + k;
        p.set(cx + o.x + Math.sin(w) * 1.5, f.y + o.y + Math.sin(w * 1.3) * 1.2, cz + o.z + Math.cos(w * 0.8) * 1.5);
        q.setFromEuler(new THREE.Euler(0, yaw, -0.25 * dir, 'YXZ'));
        B.mesh.setMatrixAt(i++, m.compose(p, q, s));
      }
    }
    B.mesh.instanceMatrix.needsUpdate = true;
  }

  private makeBalloons(o: CityLifeOptions, rng: RNG, city: { x: number; z: number; r: number }): void {
    const mats = o.mats.materials;
    const palettes = [['#e8352c', '#f5c21b'], ['#2f7de1', '#f4f4f2', '#e8352c'], ['#2fbf4f', '#f5c21b'], ['#9b4dd6', '#ff6fae', '#1fc4c4'], ['#ff8a1f', '#2a2b2e']];
    for (let k = 0; k < 5; k++) {
      // Over open land beyond the built-up area.
      let c: P2 | null = null;
      for (let tries = 0; tries < 20 && !c; tries++) {
        const a = rng.range(0, Math.PI * 2);
        const d = rng.range(city.r * 1.25, city.r * 2.2);
        const x = city.x + Math.cos(a) * d;
        const z = city.z + Math.sin(a) * d;
        if (Math.abs(x) < o.map.size / 2 - 300 && Math.abs(z) < o.map.size / 2 - 300 && heightAt(o.map, x, z) > 1) c = [x, z];
      }
      if (!c) continue;
      const pal = palettes[k % palettes.length].map((h) => new THREE.Color(h));
      const env = new THREE.SphereGeometry(10, 16, 12).toNonIndexed();
      env.scale(1, 1.15, 1);
      const cone = new THREE.CylinderGeometry(6.6, 2.4, 9, 16, 1, true).toNonIndexed();
      cone.translate(0, -12.6, 0);
      const parts = [env, cone];
      const group = new THREE.Group();
      for (const g of parts) {
        const pos = g.getAttribute('position');
        const cc = new Float32Array(pos.count * 3);
        for (let i = 0; i < pos.count; i += 3) {
          const ax = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3;
          const az = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
          const seg = Math.floor(((Math.atan2(ax, az) + Math.PI) / (Math.PI * 2)) * 16);
          const c0 = pal[seg % pal.length];
          for (let j = 0; j < 3; j++) cc.set([c0.r, c0.g, c0.b], (i + j) * 3);
        }
        g.setAttribute('color', new THREE.BufferAttribute(cc, 3));
        g.deleteAttribute('uv');
        g.computeVertexNormals();
        group.add(new THREE.Mesh(g, mats.solid));
      }
      const b = new MeshBuilder();
      const L = new LocalFrame(b, 0, 0, 0, 0);
      L.box('solid', -1.1, -21.5, -1.1, 1.1, -19.9, 1.1, col('#8a6a48'));
      for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) L.beam('solid', [x, -19.9, z], [x * 2.3, -17.1, z * 2.3], 0.06, col('#5a3a1a'));
      L.box('solid', -0.4, -19.3, -0.4, 0.4, -18.6, 0.4, col('#3a3d42'));
      group.add(b.build(mats));
      const flame = new THREE.Mesh(new THREE.ConeGeometry(0.35, 1.6, 8), new THREE.MeshBasicMaterial({ color: '#ffb347' }));
      flame.position.set(0, -17.8, 0);
      group.add(flame);
      this.materials.push(flame.material as THREE.Material);
      group.traverse((o) => (o.castShadow = false));
      this.root.add(group);
      this.balloons.push({ group, c, r: rng.range(150, 320), y: rng.range(120, 260), a: rng.range(0, Math.PI * 2), speed: rng.range(2, 4) * (rng.chance(0.5) ? 1 : -1), bob: rng.range(0, 10), flame });
    }
    this.moveBalloons(0);
  }

  private moveBalloons(dt: number): void {
    for (const b of this.balloons) {
      b.a += (dt * b.speed) / b.r;
      b.group.position.set(b.c[0] + Math.cos(b.a) * b.r, b.y + Math.sin(this.time * 0.12 + b.bob) * 12, b.c[1] + Math.sin(b.a) * b.r);
      b.group.rotation.y += dt * 0.05;
      // The burner fires in bursts.
      const on = Math.sin(this.time * 0.7 + b.bob * 3) > 0.55;
      b.flame.visible = on;
      if (on) b.flame.scale.setScalar(0.8 + Math.random() * 0.4);
    }
  }

  // ---------------------------------------------------------------- materials, assembly

  private ledMat: THREE.ShaderMaterial | null = null;
  private shaders: { tall: THREE.ShaderMaterial; print: THREE.ShaderMaterial; ticker: THREE.ShaderMaterial } | null = null;
  private ledMaterial(): THREE.ShaderMaterial {
    if (!this.ledMat) {
      const A = adAtlas();
      this.ledMat = shaderMat(FRAG_AD, {
        uAtlas: { value: A.landscape },
        uGrid: { value: new THREE.Vector2(...A.landscapeGrid) },
        uMargin: { value: new THREE.Vector2(4 / 512, 4 / 256) },
        uTime: this.uTime,
        uNight: this.uNight,
        uGain: { value: new THREE.Vector2(1.2, 1.08) },
        uLed: { value: 1 },
      });
      this.materials.push(this.ledMat);
    }
    return this.ledMat;
  }

  /** Instance the collected screens and mesh the hardware (rebuilt as more are added). */
  private finish(): void {
    for (const m of this.screenMeshes.filter((s) => s.parent === this.root)) {
      this.root.remove(m);
      m.geometry.dispose();
    }
    this.screenMeshes = this.screenMeshes.filter((s) => s.parent !== null && s.parent !== this.root);
    if (this.staticGroup) {
      this.root.remove(this.staticGroup);
      this.staticGroup.traverse((o) => o instanceof THREE.Mesh && o.geometry.dispose());
      this.staticGroup = null;
    }
    if (!this.mats) return;
    if (!this.shaders) {
      const A = adAtlas();
      const shaders = {
        tall: shaderMat(FRAG_AD, {
          uAtlas: { value: A.portrait },
          uGrid: { value: new THREE.Vector2(...A.portraitGrid) },
          uMargin: { value: new THREE.Vector2(4 / 256, 4 / 512) },
          uTime: this.uTime,
          uNight: this.uNight,
          uGain: { value: new THREE.Vector2(1.2, 1.08) },
          uLed: { value: 1 },
        }),
        print: shaderMat(FRAG_AD, {
          uAtlas: { value: A.landscape },
          uGrid: { value: new THREE.Vector2(...A.landscapeGrid) },
          uMargin: { value: new THREE.Vector2(4 / 512, 4 / 256) },
          uTime: this.uTime,
          uNight: this.uNight,
          uGain: { value: new THREE.Vector2(0.88, 0.62) },
          uLed: { value: 0 },
        }),
        ticker: shaderMat(FRAG_TICKER, { uTick: { value: A.ticker }, uAspect: { value: A.tickerAspect }, uTime: this.uTime, uNight: this.uNight }),
      };
      this.materials.push(shaders.tall, shaders.print, shaders.ticker);
      this.shaders = shaders;
    }
    const { tall, print, ticker } = this.shaders;
    for (const [list, mat] of [[this.led, this.ledMaterial()], [this.ledTall, tall], [this.print, print], [this.tickers, ticker]] as [Screen[], THREE.Material][]) {
      if (!list.length) continue;
      const im = screenMesh(list, mat);
      this.root.add(im);
      this.screenMeshes.push(im);
    }
    this.staticGroup = this.hardware.build(this.mats.materials);
    this.root.add(this.staticGroup);
    this.count = this.screenMeshes.length + this.people.length + this.balloons.length + (this.blimp ? 1 : 0) + (this.birds ? 1 : 0);
  }

  /** Where the blimp is now. */
  blimpAt(): THREE.Vector3 | null {
    return this.blimp ? this.blimp.group.position.clone() : null;
  }

  setNight(on: boolean): void {
    this.uNight.value = on ? 1 : 0;
    if (on !== this.night) this.nightChanged = true;
    this.night = on;
    this.beamGroup.visible = on && this.beams.length > 0;
  }

  update(dt: number, camera: THREE.Vector3): void {
    dt = Math.min(dt, 0.1);
    this.time += dt;
    this.uTime.value = this.time;
    // The crowd only moves (and is only drawn) near the camera, group by group.
    if (this.parts.head) {
      let changed = false;
      let any = false;
      for (const g of this.groups) {
        const near = camera.distanceTo(g.c) < (g === this.groups[0] ? 700 : 450);
        if (near !== g.shown) {
          g.shown = near;
          changed = true;
        }
        any ||= near;
      }
      if (changed || this.nightChanged) this.poseCrowd(true);
      else if (any) this.poseCrowd();
      this.nightChanged = false;
    }
    if (this.beamGroup.visible) {
      for (const b of this.beams) {
        const az = b.az + Math.sin(this.time * b.speed + b.phase) * 1.2;
        const tilt = b.tilt + Math.sin(this.time * b.speed * 1.7 + b.phase) * 0.1;
        b.mesh.rotation.set(Math.cos(az) * tilt, 0, Math.sin(az) * tilt);
      }
    }
    this.placeBlimp(dt);
    this.moveBirds(dt);
    this.moveBalloons(dt);
  }

  dispose(): void {
    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    for (const m of this.materials) m.dispose();
    this.materials = [];
    this.ledMat = null;
    this.shaders = null;
    this.root.clear();
    this.beamGroup = new THREE.Group();
    this.beams = [];
    this.led = [];
    this.ledTall = [];
    this.print = [];
    this.tickers = [];
    this.hardware = new MeshBuilder();
    this.screenMeshes = [];
    this.staticGroup = null;
    this.people = [];
    this.groups = [];
    this.jugglers = [];
    this.balls = null;
    this.parts = {};
    this.squares = [];
    this.club = null;
    this.acts = [];
    this.blimp = null;
    this.birds = null;
    this.balloons = [];
    this.plaza = null;
    this.billboard = null;
    this.plazaLots.clear();
    this.rooftopsDone = false;
    this.count = 0;
    this.time = 0;
    void this.seed;
  }
}
