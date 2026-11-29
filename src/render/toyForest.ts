/**
 * The terrain's forests in the toy style: one instanced mesh per tree kind and part (canopy, trunk),
 * with generated textures - round plastic studs over the leaves, planked bark on the trunks - and the
 * same positions, sizes and per-tree tints as the classic forest.
 *   broadleaf - a big ball with four smaller balls round it and one on top
 *   conifer   - three stacked cones and a ball tip
 *   palm      - a ringed, segmented trunk and a crown of drooping fronds
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { TerrainMap } from '../terrain/generate';

let leafTex: THREE.CanvasTexture | null = null;
let barkTex: THREE.CanvasTexture | null = null;

/** Grey studs on grey (so the per-tree tint gives the colour): soft highlight top-left, shade bottom-right. */
function leafTexture(): THREE.CanvasTexture {
  if (leafTex) return leafTex;
  const S = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#d9d9d9';
  g.fillRect(0, 0, S, S);
  // Fine mottling.
  for (let k = 0; k < 2600; k++) {
    const v = 190 + Math.floor(Math.random() * 60);
    g.fillStyle = `rgba(${v},${v},${v},0.35)`;
    g.fillRect(Math.random() * S, Math.random() * S, 3, 3);
  }
  const n = 8;
  const step = S / n;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const cx = (i + 0.5) * step;
      const cy = (j + 0.5) * step;
      const r = step * 0.3;
      // Drop shadow, stud face, rim highlight.
      g.fillStyle = 'rgba(70,70,70,0.45)';
      g.beginPath();
      g.arc(cx + r * 0.18, cy + r * 0.22, r, 0, Math.PI * 2);
      g.fill();
      const grad = g.createRadialGradient(cx - r * 0.35, cy - r * 0.35, r * 0.1, cx, cy, r);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.55, '#e6e6e6');
      grad.addColorStop(1, '#b4b4b4');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(cx, cy, r, 0, Math.PI * 2);
      g.fill();
    }
  }
  leafTex = new THREE.CanvasTexture(cv);
  leafTex.wrapS = leafTex.wrapT = THREE.RepeatWrapping;
  leafTex.colorSpace = THREE.SRGBColorSpace;
  leafTex.anisotropy = 4;
  return leafTex;
}

/** Brown planks with grain lines and knots. */
function barkTexture(): THREE.CanvasTexture {
  if (barkTex) return barkTex;
  const S = 128;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#7a4a26';
  g.fillRect(0, 0, S, S);
  const planks = 6;
  for (let p = 0; p < planks; p++) {
    const x = (p / planks) * S;
    g.fillStyle = p % 2 ? '#835030' : '#714322';
    g.fillRect(x, 0, S / planks, S);
    g.fillStyle = '#4e2e14';
    g.fillRect(x, 0, 2, S);
    for (let k = 0; k < 6; k++) {
      g.strokeStyle = 'rgba(60,34,14,0.5)';
      g.beginPath();
      const gx = x + 4 + Math.random() * (S / planks - 8);
      g.moveTo(gx, 0);
      g.lineTo(gx + (Math.random() - 0.5) * 6, S);
      g.stroke();
    }
    if (Math.random() < 0.6) {
      g.fillStyle = '#4e2e14';
      g.beginPath();
      g.ellipse(x + S / planks / 2, Math.random() * S, 3, 5, 0, 0, Math.PI * 2);
      g.fill();
    }
  }
  barkTex = new THREE.CanvasTexture(cv);
  barkTex.wrapS = barkTex.wrapT = THREE.RepeatWrapping;
  barkTex.colorSpace = THREE.SRGBColorSpace;
  return barkTex;
}

const ball = (r: number, x: number, y: number, z: number, sy = 1) => new THREE.SphereGeometry(r, 12, 9).scale(1, sy, 1).translate(x, y, z);

function canopy(kind: number): THREE.BufferGeometry {
  if (kind === 0) {
    const parts = [ball(2.0, 0, 4.0, 0, 0.95)];
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2 + 0.4;
      parts.push(ball(1.3, Math.cos(a) * 1.4, 3.7 + (k % 2) * 0.7, Math.sin(a) * 1.4, 0.9));
    }
    return mergeGeometries(parts)!;
  }
  if (kind === 1) {
    const tiers = [[1.95, 2.6, 2.6], [1.5, 2.3, 4.3], [1.05, 2.0, 5.8]];
    const parts: THREE.BufferGeometry[] = tiers.map(([r, h, y]) => new THREE.ConeGeometry(r, h, 14, 1).translate(0, y, 0));
    parts.push(ball(0.3, 0, 7.0, 0));
    return mergeGeometries(parts.map((p) => p.toNonIndexed()))!;
  }
  // Palm fronds: tapered slabs drooping from the crown.
  const parts: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * Math.PI * 2;
    const inner = new THREE.BoxGeometry(0.55, 0.14, 1.8).translate(0, 0, 0.9).rotateX(-0.25).translate(0, 6.6, 0).rotateY(a);
    const outer = new THREE.BoxGeometry(0.42, 0.12, 1.7).translate(0, 0, 0.85).rotateX(0.55).translate(0, 6.6 + 0.45, 1.6).rotateY(a);
    parts.push(inner.toNonIndexed(), outer.toNonIndexed());
  }
  parts.push(...[0, 1, 2].map((k) => ball(0.22, Math.cos(k * 2.1) * 0.3, 6.3, Math.sin(k * 2.1) * 0.3).toNonIndexed()));
  return mergeGeometries(parts)!;
}

function trunk(kind: number): THREE.BufferGeometry {
  if (kind === 2) {
    // Ringed segments, slightly narrowing.
    const parts: THREE.BufferGeometry[] = [];
    for (let k = 0; k < 6; k++) {
      const r = 0.3 - k * 0.02;
      parts.push(new THREE.CylinderGeometry(r * 0.92, r, 1.0, 12, 1).translate(0, k * 1.08 + 0.5, 0));
      parts.push(new THREE.CylinderGeometry(r * 1.08, r * 1.08, 0.1, 12, 1).translate(0, k * 1.08 + 1.03, 0));
    }
    return mergeGeometries(parts.map((p) => p.toNonIndexed()))!;
  }
  const h = kind === 0 ? 2.6 : 1.8;
  return mergeGeometries([
    new THREE.CylinderGeometry(0.24, 0.3, h, 12, 1).translate(0, h / 2, 0).toNonIndexed(),
    new THREE.CylinderGeometry(0.36, 0.42, 0.3, 12, 1).translate(0, 0.15, 0).toNonIndexed(),
  ])!;
}

function farCanopy(kind: number): THREE.BufferGeometry {
  if (kind === 0) return new THREE.SphereGeometry(2.3, 6, 4).scale(1, 0.95, 1).translate(0, 4.1, 0);
  if (kind === 1) return new THREE.ConeGeometry(1.95, 5.6, 7, 1).translate(0, 4.2, 0);
  return new THREE.SphereGeometry(2.4, 6, 3).scale(1, 0.35, 1).translate(0, 6.5, 0);
}
function farTrunk(kind: number): THREE.BufferGeometry {
  const h = kind === 2 ? 6.5 : kind === 0 ? 2.6 : 1.8;
  return new THREE.CylinderGeometry(0.22, 0.3, h, 4, 1, true).translate(0, h / 2, 0);
}

/**
 * The toy forest for the map's trees ([x, y, z, scale, kind] per tree): full detail within `nearR` of the
 * camera, a single textured ball (or cone) beyond; `update` re-sorts the trees as the camera moves.
 */
export class ToyForest {
  readonly root = new THREE.Group();
  private near: { leaves: THREE.InstancedMesh; wood: THREE.InstancedMesh }[] = [];
  private far: { leaves: THREE.InstancedMesh; wood: THREE.InstancedMesh }[] = [];
  private last = new THREE.Vector3(1e9, 0, 0);
  private mats: THREE.Material[] = [];

  constructor(private readonly map: TerrainMap, private readonly nearR = 320) {
    this.root.name = 'toyForest';
    const leafMat = new THREE.MeshStandardMaterial({ map: leafTexture(), roughness: 0.5, metalness: 0 });
    const barkMat = new THREE.MeshStandardMaterial({ map: barkTexture(), roughness: 0.75 });
    const farLeaf = new THREE.MeshStandardMaterial({ map: leafTexture(), roughness: 0.55 });
    this.mats = [leafMat, barkMat, farLeaf];
    const T = map.trees;
    const counts = [0, 0, 0];
    for (let q = 0; q < T.length; q += 5) counts[T[q + 4]]++;
    const mk = (g: THREE.BufferGeometry, m: THREE.Material, n: number, tint: boolean) => {
      const im = new THREE.InstancedMesh(g, m, Math.max(1, n));
      im.count = 0;
      im.frustumCulled = false;
      im.castShadow = true;
      im.receiveShadow = true;
      if (tint) im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, n) * 3).fill(1), 3);
      this.root.add(im);
      return im;
    };
    for (let kind = 0; kind < 3; kind++) {
      this.near.push({ leaves: mk(canopy(kind), leafMat, counts[kind], true), wood: mk(trunk(kind), barkMat, counts[kind], false) });
      this.far.push({ leaves: mk(farCanopy(kind), farLeaf, counts[kind], true), wood: mk(farTrunk(kind), barkMat, counts[kind], false) });
    }
  }

  /** Re-sort trees into near / far when the camera has moved far enough. */
  update(cam: THREE.Vector3, force = false): boolean {
    if (!force && Math.hypot(cam.x - this.last.x, cam.z - this.last.z) < 60) return false;
    this.last.copy(cam);
    const T = this.map.trees;
    const greens = [['#45c43c', '#5bd14a', '#36ad3a', '#7bd43a'], ['#2f9a4a', '#3aab52', '#278a43'], ['#4cc94c', '#62d65a']];
    const m4 = new THREE.Matrix4();
    const q4 = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const pos = new THREE.Vector3();
    const sc = new THREE.Vector3();
    const c = new THREE.Color();
    const n = [0, 0, 0];
    const f = [0, 0, 0];
    const r2 = this.nearR * this.nearR;
    for (let q = 0; q < T.length; q += 5) {
      const kind = T[q + 4];
      const s = T[q + 3];
      q4.setFromAxisAngle(up, (T[q] * 0.37 + T[q + 2] * 0.71) % (Math.PI * 2));
      m4.compose(pos.set(T[q], T[q + 1] - 0.2, T[q + 2]), q4, sc.set(s, s, s));
      const pal = greens[kind];
      c.set(pal[Math.floor(((T[q] * 13.7 + T[q + 2] * 7.1) % pal.length + pal.length) % pal.length)]);
      const dx = T[q] - cam.x;
      const dz = T[q + 2] - cam.z;
      const set = dx * dx + dz * dz < r2 ? this.near[kind] : this.far[kind];
      const k = set === this.near[kind] ? n[kind]++ : f[kind]++;
      set.leaves.setMatrixAt(k, m4);
      set.wood.setMatrixAt(k, m4);
      set.leaves.setColorAt(k, c);
    }
    for (let kind = 0; kind < 3; kind++) {
      for (const [set, cnt] of [[this.near[kind], n[kind]], [this.far[kind], f[kind]]] as const) {
        for (const m of [set.leaves, set.wood]) {
          m.count = cnt;
          m.instanceMatrix.needsUpdate = true;
        }
        if (set.leaves.instanceColor) set.leaves.instanceColor.needsUpdate = true;
      }
    }
    return true;
  }

  dispose(): void {
    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    for (const m of this.mats) m.dispose();
    this.root.removeFromParent();
  }
}
