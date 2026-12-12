/**
 * Progressive, three-level chunked rendering for a whole city.
 *
 *   level 2 - massing (volumes + window-grid walls), built for every chunk first
 *   level 1 - far (silhouettes, facades, trees), built within `farDist`
 *   level 0 - near (full detail), built within `nearDist`, dropped again when the camera leaves
 *
 * Work (generating lot models, meshing them) is spread over frames: `pump` spends at most `budgetMs`
 * per call, nearest chunks first, so the page stays responsive while the city fills in. Each chunk
 * shows exactly one level: the one it wants if built, otherwise the closest built one.
 *
 * Where a whole block of BLOCK x BLOCK chunks shows its massing, one merged mesh per material stands in
 * for them (the distant city is then a hundred draw calls rather than several hundred).
 */
import * as THREE from 'three';
import { MeshBuilder } from '../buildings/mesher/MeshBuilder';
import { buildLotGeometry } from '../buildings/mesher/lotMesher';
import { buildMassingGeometry } from '../buildings/mesher/massingMesher';
import { massTop, roofRise, type DetailOptions, type HouseModel } from '../buildings/spec';
import type { CityMaterials } from '../render/materials';
import type { CityLot } from './layout';
import { SIDEWALK } from './layout';
import { generateCityLot } from './lots';

export interface CityLotInstance {
  index: number;
  lot: CityLot;
  model?: HouseModel;
  bounds?: THREE.Box3;
}

interface Chunk {
  key: string;
  centre: THREE.Vector3;
  box: THREE.Box3;
  lots: CityLotInstance[];
  levels: (THREE.Group | null)[];
  /** The mesh generation each level was built at (see remesh). */
  gens: number[];
  tris: number[];
  want: number;
  shown: number;
  dist: number;
}

interface Block {
  chunks: Chunk[];
  /** The merged massing, and the chunk groups it was made from (stale once any of them is rebuilt). */
  group: THREE.Group | null;
  from: (THREE.Group | null)[];
  on: boolean;
}

interface Job {
  chunk: Chunk;
  level: number;
  builder: MeshBuilder;
  next: number;
}

/** Chunks along each side of a block. */
const BLOCK = 3;

const MESH_OPTS = { apronDepth: SIDEWALK, streetTreeZ: -(1.6 + 0.6) };

export class CityChunks {
  readonly root = new THREE.Group();
  nearDist = 260;
  farDist = 900;
  budgetMs = 9;
  readonly lots: CityLotInstance[] = [];
  private chunks: Chunk[] = [];
  private blocks: Block[] = [];
  private job: Job | null = null;
  private modelsLeft = 0;
  private details: DetailOptions;

  constructor(
    private readonly mats: CityMaterials,
    lots: CityLot[],
    details: DetailOptions,
    chunkSize = 150,
  ) {
    this.details = details;
    const groups = new Map<string, Chunk>();
    const p = new THREE.Vector3();
    lots.forEach((lot, index) => {
      // Lot centre in world space.
      p.set(lot.plan.w / 2, 0, lot.plan.d / 2).applyMatrix4(lot.matrix);
      const key = `${Math.floor(p.x / chunkSize)},${Math.floor(p.z / chunkSize)}`;
      let ch = groups.get(key);
      if (!ch) {
        ch = { key, centre: new THREE.Vector3(), box: new THREE.Box3(), lots: [], levels: [null, null, null], gens: [0, 0, 0], tris: [0, 0, 0], want: 2, shown: -1, dist: Infinity };
        groups.set(key, ch);
      }
      const inst: CityLotInstance = { index, lot };
      ch.lots.push(inst);
      this.lots.push(inst);
      ch.box.expandByPoint(p.clone());
    });
    for (const ch of groups.values()) {
      ch.box.expandByScalar(40);
      ch.box.getCenter(ch.centre);
      this.chunks.push(ch);
    }
    const blocks = new Map<string, Block>();
    for (const ch of this.chunks) {
      const key = ch.key.split(',').map((k) => Math.floor(Number(k) / BLOCK)).join(',');
      let bl = blocks.get(key);
      if (!bl) blocks.set(key, (bl = { chunks: [], group: null, from: [], on: false }));
      bl.chunks.push(ch);
    }
    this.blocks = [...blocks.values()];
    this.modelsLeft = this.lots.length;
  }

  /** 0..1: share of lots with models and chunks with at least the massing level. */
  get progress(): number {
    const meshed = this.chunks.filter((c) => c.levels[2]).length / Math.max(1, this.chunks.length);
    return 0.5 * (1 - this.modelsLeft / Math.max(1, this.lots.length)) + 0.5 * meshed;
  }

  get ready(): boolean {
    return this.modelsLeft === 0 && this.chunks.every((c) => c.levels[2]);
  }

  /** Do up to `budgetMs` of work for the camera at `cam`; returns true if anything visible changed. */
  pump(cam: THREE.Vector3): boolean {
    const t0 = performance.now();
    let changed = false;
    for (const ch of this.chunks) {
      ch.dist = ch.box.distanceToPoint(cam);
      ch.want = ch.dist < this.nearDist ? 0 : ch.dist < this.farDist ? 1 : 2;
      // Free near detail that is well out of range.
      if (ch.levels[0] && ch.dist > this.nearDist * 2.2 && ch.want !== 0) {
        this.disposeLevel(ch, 0);
        changed = true;
      }
      if (this.updateShown(ch)) changed = true;
    }
    while (performance.now() - t0 < this.budgetMs) {
      if (!this.job) {
        this.job = this.nextJob();
        if (!this.job) break;
      }
      const j = this.job;
      // Generate this lot's model if needed, then mesh it into the job's builder.
      const inst = j.chunk.lots[j.next];
      if (!inst.model) this.makeModel(inst);
      const geo = j.level === 2 ? buildMassingGeometry(inst.model!) : buildLotGeometry(inst.model!, { ...MESH_OPTS, lod: j.level as 0 | 1 });
      j.builder.appendFrom(geo, this.toChunk(j.chunk).multiply(inst.lot.matrix));
      j.next++;
      if (j.next >= j.chunk.lots.length) {
        const g = j.builder.build(this.mats.materials, this.mats.depthMaterials);
        g.position.copy(j.chunk.centre).setY(0);
        g.updateMatrixWorld(true);
        g.visible = false;
        if (j.level === 2) g.traverse((o) => o instanceof THREE.Mesh && (o.castShadow = false));
        this.root.add(g);
        // Replacing an older build of this level (after a remesh): the old one goes now.
        const old = j.chunk.levels[j.level];
        if (old) {
          old.traverse((o) => o instanceof THREE.Mesh && o.geometry.dispose());
          old.removeFromParent();
          if (j.chunk.shown === j.level) j.chunk.shown = -1;
        }
        j.chunk.levels[j.level] = g;
        j.chunk.gens[j.level] = this.gen;
        j.chunk.tris[j.level] = j.builder.triangleCount;
        this.job = null;
        if (this.updateShown(j.chunk)) changed = true;
      }
    }
    if (this.updateBlocks()) changed = true;
    return changed;
  }

  /** Swap whole blocks of massing for their merged meshes and back; merges at most one block per call. */
  private updateBlocks(): boolean {
    let changed = false;
    let merged = false;
    for (const bl of this.blocks) {
      const far = bl.chunks.every((c) => c.shown === 2);
      if (far && !merged && (!bl.group || bl.chunks.some((c, i) => c.levels[2] !== bl.from[i]))) {
        this.dropBlock(bl);
        bl.from = bl.chunks.map((c) => c.levels[2]);
        bl.group = mergeGroups(bl.from as THREE.Group[]);
        this.root.add(bl.group);
        merged = true;
      }
      const on = far && !!bl.group && bl.chunks.every((c, i) => c.levels[2] === bl.from[i]);
      if (on !== bl.on) changed = true;
      bl.on = on;
      if (bl.group) bl.group.visible = on;
      for (const c of bl.chunks) if (c.levels[2]) c.levels[2].visible = c.shown === 2 && !on;
    }
    return changed;
  }

  private dropBlock(bl: Block): void {
    if (!bl.group) return;
    bl.group.traverse((o) => o instanceof THREE.Mesh && o.geometry.dispose());
    bl.group.removeFromParent();
    bl.group = null;
    bl.from = [];
  }

  private toChunk(ch: Chunk): THREE.Matrix4 {
    return new THREE.Matrix4().makeTranslation(-ch.centre.x, 0, -ch.centre.z);
  }

  /** The model of lot `index`, generated now if it hasn't been yet (the traffic reads parked cars and car parks). */
  ensureModel(index: number): HouseModel {
    const inst = this.lots[index];
    if (!inst.model) this.makeModel(inst);
    return inst.model!;
  }

  private makeModel(inst: CityLotInstance): void {
    inst.model = generateCityLot(inst.lot, this.details);
    // Safety net: a generator pushed outside its comfort zone can produce absurd geometry. Check the
    // full mesh extent once and fall back to a mid-rise if anything strays far from the lot.
    if (!sane(inst.model)) inst.model = generateCityLot({ ...inst.lot, plan: { ...inst.lot.plan, kind: 'midrise', form: undefined, style: undefined } }, this.details);
    inst.bounds = lotBounds(inst.model, inst.lot.matrix);
    this.modelsLeft--;
  }

  private gen = 0;

  /**
   * Rebuild every chunk's meshes (after a change in how lots are meshed, e.g. the tree style). The levels
   * on screen stay up until their replacements are built, nearest first; the hidden ones are dropped.
   */
  remesh(): void {
    this.gen++;
    this.job = null;
    for (const ch of this.chunks) for (let l = 0; l < 3; l++) if (ch.levels[l] && ch.shown !== l && l !== 2) this.disposeLevel(ch, l);
  }

  /** Next level to build: massing everywhere first, then wanted levels, nearest chunks first. */
  private nextJob(): Job | null {
    let best: Chunk | null = null;
    let level = -1;
    for (const ch of this.chunks) {
      if (!ch.levels[2] && (!best || level !== 2 || ch.dist < best.dist)) {
        best = ch;
        level = 2;
      }
    }
    if (!best) {
      for (const ch of this.chunks) {
        if (ch.want < 2 && !ch.levels[ch.want] && (!best || ch.dist < best.dist)) {
          best = ch;
          level = ch.want;
        }
      }
    }
    if (!best) {
      // Out-of-date levels (after a remesh): the one on show first, nearest chunks first; then massing.
      for (const ch of this.chunks) {
        const l = ch.shown >= 0 ? ch.shown : 2;
        if (ch.levels[l] && ch.gens[l] !== this.gen && (!best || ch.dist < best.dist)) {
          best = ch;
          level = l;
        }
      }
      if (!best) for (const ch of this.chunks) {
        if (ch.levels[2] && ch.gens[2] !== this.gen) {
          best = ch;
          level = 2;
          break;
        }
      }
    }
    if (!best) {
      // Idle: finish generating models (picking, labels and animation need them all).
      const inst = this.lots.find((l) => !l.model);
      if (inst) this.makeModel(inst);
      return null;
    }
    return { chunk: best, level, builder: new MeshBuilder(), next: 0 };
  }

  private updateShown(ch: Chunk): boolean {
    let show = ch.levels[ch.want] ? ch.want : -1;
    if (show < 0) {
      // Closest built level to the wanted one.
      for (const d of [1, 2]) {
        if (ch.levels[ch.want + d]) {
          show = ch.want + d;
          break;
        }
        if (ch.want - d >= 0 && ch.levels[ch.want - d]) {
          show = ch.want - d;
          break;
        }
      }
    }
    if (show === ch.shown) return false;
    ch.levels.forEach((g, i) => g && (g.visible = i === show));
    ch.shown = show;
    return true;
  }

  private disposeLevel(ch: Chunk, level: number): void {
    const g = ch.levels[level];
    if (!g) return;
    g.traverse((o) => o instanceof THREE.Mesh && o.geometry.dispose());
    g.removeFromParent();
    ch.levels[level] = null;
    if (ch.shown === level) ch.shown = -1;
    if (this.job && this.job.chunk === ch && this.job.level === level) this.job = null;
  }

  /** The most detailed meshes built for each chunk within r of (x, z) (for collisions; they may be hidden). */
  groupsNear(x: number, z: number, r: number): THREE.Group[] {
    const out: THREE.Group[] = [];
    for (const ch of this.chunks) {
      if (x < ch.box.min.x - r || x > ch.box.max.x + r || z < ch.box.min.z - r || z > ch.box.max.z + r) continue;
      const g = ch.levels[0] ?? ch.levels[1] ?? ch.levels[2];
      if (g) out.push(g);
    }
    return out;
  }

  /** Nearest lot whose bounds the ray hits. */
  pick(ray: THREE.Ray): CityLotInstance | null {
    let best: CityLotInstance | null = null;
    let bestD = Infinity;
    const hit = new THREE.Vector3();
    for (const l of this.lots) {
      if (!l.bounds || !ray.intersectBox(l.bounds, hit)) continue;
      const d = hit.distanceToSquared(ray.origin);
      if (d < bestD) {
        bestD = d;
        best = l;
      }
    }
    return best;
  }

  stats(): { chunks: number; levels: number[]; tris: number } {
    const levels = [0, 0, 0];
    let tris = 0;
    for (const ch of this.chunks) {
      if (ch.shown >= 0) {
        levels[ch.shown]++;
        tris += ch.tris[ch.shown];
      }
    }
    return { chunks: this.chunks.length, levels, tris };
  }

  dispose(): void {
    for (const ch of this.chunks) for (let l = 0; l < 3; l++) this.disposeLevel(ch, l);
    for (const bl of this.blocks) this.dropBlock(bl);
    this.root.clear();
    this.job = null;
  }
}

/** One group standing for several (each a translated set of indexed meshes named by their bucket). */
function mergeGroups(groups: THREE.Group[]): THREE.Group {
  const out = new THREE.Group();
  const centre = new THREE.Vector3();
  for (const g of groups) centre.addScaledVector(g.position, 1 / groups.length);
  const byName = new Map<string, THREE.Mesh[]>();
  for (const g of groups) {
    for (const m of g.children as THREE.Mesh[]) {
      const l = byName.get(m.name);
      if (l) l.push(m);
      else byName.set(m.name, [m]);
    }
  }
  for (const [name, meshes] of byName) {
    const verts = meshes.reduce((n, m) => n + m.geometry.getAttribute('position').count, 0);
    const corners = meshes.reduce((n, m) => n + m.geometry.index!.count, 0);
    const geo = new THREE.BufferGeometry();
    for (const key of Object.keys(meshes[0].geometry.attributes)) {
      const parts = meshes.map((m) => m.geometry.getAttribute(key) as THREE.BufferAttribute);
      const size = parts[0].itemSize;
      // (Colours are 16-bit, except where a chunk holds one brighter than 1: then floats for all.)
      const mixed = parts.some((p) => p.array.constructor !== parts[0].array.constructor);
      const Type = mixed ? Float32Array : (parts[0].array.constructor as Float32ArrayConstructor);
      const data = new Type(verts * size);
      let at = 0;
      parts.forEach((p, i) => {
        if (key === 'position') {
          const { x, y, z } = meshes[i].parent!.position;
          const a = p.array;
          for (let v = 0; v < a.length; v += 3) {
            data[at + v] = a[v] + x - centre.x;
            data[at + v + 1] = a[v + 1] + y - centre.y;
            data[at + v + 2] = a[v + 2] + z - centre.z;
          }
        } else if (mixed && p.normalized) for (let v = 0; v < p.array.length; v++) data[at + v] = p.array[v] / 65535;
        else data.set(p.array, at);
        at += p.array.length;
      });
      geo.setAttribute(key, new THREE.BufferAttribute(data, size, !mixed && parts[0].normalized));
    }
    const index = verts > 65535 ? new Uint32Array(corners) : new Uint16Array(corners);
    let at = 0;
    let base = 0;
    for (const m of meshes) {
      const ix = m.geometry.index!.array;
      for (let k = 0; k < ix.length; k++) index[at + k] = ix[k] + base;
      at += ix.length;
      base += m.geometry.getAttribute('position').count;
    }
    geo.setIndex(new THREE.BufferAttribute(index, 1));
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, meshes[0].material);
    mesh.name = name;
    mesh.receiveShadow = meshes[0].receiveShadow;
    mesh.matrixAutoUpdate = false;
    out.add(mesh);
  }
  out.position.copy(centre);
  out.updateMatrixWorld(true);
  return out;
}

function sane(m: HouseModel): boolean {
  const g = buildMassingGeometry(m) as unknown as { buckets: Map<string, { pos: number[] }> };
  const lim = Math.max(m.lot.width, m.lot.depth) * 2 + 60;
  for (const bk of g.buckets.values()) for (let i = 0; i < bk.pos.length; i += 3) if (!(Math.abs(bk.pos[i]) < lim && Math.abs(bk.pos[i + 2]) < lim && Math.abs(bk.pos[i + 1]) < 900)) return false;
  for (const p of m.props) if (!(Math.abs(p.x) < lim && Math.abs(p.z) < lim && Math.abs(p.y ?? 0) < 900)) return false;
  return Number.isFinite(m.height ?? 0) && (m.height ?? 0) < 900;
}

function lotBounds(m: HouseModel, matrix: THREE.Matrix4): THREE.Box3 {
  const h = Math.max(
    3,
    m.height ?? 0,
    ...m.masses.map((ms) => massTop(ms) + roofRise(ms)),
    ...(m.polyMasses ?? []).map((pm) => pm.baseY + pm.floors * pm.floorHeight),
  ) + 2;
  return new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(m.lot.width, h, m.lot.depth)).applyMatrix4(matrix);
}
