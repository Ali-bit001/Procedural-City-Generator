/**
 * LOD 2 ("massing"): a building as its volumes only, for the whole-city view.
 *
 * Each wall of each mass is ONE facade quad in a style that repeats windows bay by bay and floor by
 * floor (window shader styles 22 / 23), so a distant skyline still reads as windows and lights up at
 * night. Roofs are simple prisms, the lot is one ground quad plus its paving / water / courts as flat
 * quads. Typically 30-150 triangles per building (vs ~500-3,600 for LOD 1).
 */
import { groundPoly } from './lotMesher';
import * as THREE from 'three';
import { MeshBuilder, TEMPLATES, col } from './MeshBuilder';
import { drawPropFar } from './propMesher';
import { LANDMARK_PROPS } from './landmarkMesher';
import { getTreeStyle, toyGreen } from '../../render/treeStyle';
import { bowlMesh } from './bowlMesher';
import { massTop, roofRise, type HouseModel, type Mass, type PolyMass } from '../spec';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const MASSING_PUNCHED = 22;
const MASSING_GLAZED = 23;
const GLAZED = new Set(['curtain', 'ribbon', 'glassPanel', 'claddingStrip']);

function h01(a: number, b: number): number {
  let h = (a * 374761393 + b * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function buildMassingGeometry(model: HouseModel): MeshBuilder {
  const b = new MeshBuilder();
  const { width: W, depth: D } = model.lot;
  if (model.lot.poly) groundPoly(b, model.lot.poly, col(model.paved ? model.pavingColor : model.lawnColor));
  else b.box('solid', 0, -0.1, 0, W, 0.02, D, col(model.paved ? model.pavingColor : model.lawnColor));
  const paving = col(model.pavingColor);
  for (const p of model.parkingLots ?? []) b.box('solid', p.rect.x0, 0.02, p.rect.z0, p.rect.x1, 0.05, p.rect.z1, col(p.color));
  for (const d of model.driveways) b.box('solid', d.x0, 0.02, d.z0, d.x1, 0.05, d.z1, paving);
  const COURT: Record<string, string> = { football: '#4f9a45', basketball: '#b86a45', tennis: '#3f7fa0', track: '#b5553f', cricket: '#7fae55', playground: '#c9b48a', field: '#b9a560' };
  for (const c of model.courts ?? []) b.box('solid', c.rect.x0, 0.02, c.rect.z0, c.rect.x1, 0.05, c.rect.z1, col(COURT[c.kind] ?? '#7fa35a'));
  for (const w of model.water ?? []) {
    const xs = w.pts.map((p) => p[0]);
    const zs = w.pts.map((p) => p[1]);
    const y = (w.y ?? 0.03) + 0.02;
    // A pond as its convex-ish polygon fan (good enough at this distance).
    const cx = xs.reduce((s, v) => s + v, 0) / xs.length;
    const cz = zs.reduce((s, v) => s + v, 0) / zs.length;
    const c = col('#3d7f97');
    for (let i = 0; i < w.pts.length; i++) {
      const [ax, az] = w.pts[i];
      const [bx, bz] = w.pts[(i + 1) % w.pts.length];
      b.tri('water', V(cx, y, cz), V(ax, y, az), V(bx, y, bz), c, V(0, 1, 0));
    }
  }
  for (const bw of model.bowls ?? []) bowlMesh(b, bw, 1);
  for (const m of model.masses) massBox(b, m, model.seed);
  // Trees as single low-poly crowns (8 triangles): suburbs read as leafy, not as bare boxes.
  const toy = getTreeStyle() === 'toy';
  for (const t of model.trees) {
    if (t.kind === 'shrub') continue;
    const sc = t.scale;
    if (toy) {
      // A round canopy far away (20 triangles), in the toy greens.
      const g = toyGreen(t.color);
      if (t.kind === 'cone') b.geometry('solid', TEMPLATES.cone, new THREE.Matrix4().compose(V(t.x, 2.9 * sc, t.z), new THREE.Quaternion(), V(1.6 * sc, 3.8 * sc, 1.6 * sc)), g);
      else b.geometry('solid', TEMPLATES.blob, new THREE.Matrix4().compose(V(t.x, (t.kind === 'palm' ? 6 : 3.4) * sc, t.z), new THREE.Quaternion(), V(1.9 * sc, 1.6 * sc, 1.9 * sc)), g);
      continue;
    }
    if (t.kind === 'cone') crown(b, t.x, 1.2 * sc, t.z, 1.3 * sc, 3.2 * sc, col(t.color));
    else crown(b, t.x, (t.kind === 'palm' ? 4.6 : 2.2) * sc, t.z, 1.8 * sc, 1.6 * sc, col(t.color));
  }
  for (const x of model.streetTreeXs) {
    if (toy) b.geometry('solid', TEMPLATES.blob, new THREE.Matrix4().compose(V(x, 3.6, -2.2), new THREE.Quaternion(), V(1.9, 1.6, 1.9)), toyGreen('#5a8838'));
    else crown(b, x, 2.4, -2.2, 1.7, 1.6, STREET_TREE);
  }
  (model.polyMasses ?? []).forEach((pm, i) => polyPrism(b, pm, model.seed + i * 7919));
  // Monuments and big domes are what a skyline is recognised by: they stay, in their far form.
  for (const p of model.props) if (LANDMARK_PROPS.has(p.kind) || (p.kind === 'dome' && (p.w ?? 0) >= 8)) drawPropFar(b, p);
  return b;
}

const STREET_TREE = col('#4f8a3a');

/** Octahedron crown: centre at (x, y + h/2, z), radius r, height h. */
function crown(b: MeshBuilder, x: number, y: number, z: number, r: number, h: number, c: THREE.Color): void {
  const top = V(x, y + h, z);
  const bot = V(x, y, z);
  const mid = y + h * 0.45;
  const ring = [V(x + r, mid, z), V(x, mid, z + r), V(x - r, mid, z), V(x, mid, z - r)];
  const dark = c.clone().multiplyScalar(0.8);
  for (let i = 0; i < 4; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % 4];
    const out = V((p.x + q.x) / 2 - x, 0, (p.z + q.z) / 2 - z);
    b.tri('solid', p, q, top, c, out.clone().setY(r));
    b.tri('solid', q, p, bot, dark, out.clone().setY(-r));
  }
}

function wallQuad(b: MeshBuilder, ax: number, az: number, bx: number, bz: number, y0: number, y1: number, nx: number, nz: number, c: THREE.Color, style: number, seed: number): void {
  const len = Math.hypot(bx - ax, bz - az);
  if (len < 0.05 || y1 - y0 < 0.05) return;
  b.winQuad('window', V(ax, y0, az), V(bx, y0, bz), V(bx, y1, bz), V(ax, y1, az), c, len, y1 - y0, style, 1 + seed, V(nx, 0, nz));
}

function massBox(b: MeshBuilder, m: Mass, seed: number): void {
  const { x0, x1, z0, z1 } = m.rect;
  const y0 = m.baseY;
  const y1 = massTop(m);
  const wall = col(m.wallColor);
  const roof = col(m.roof.color);
  const s = h01(seed, m.id) * 0.98;
  // Short outbuildings (garages, sheds) get plain walls; anything with floors gets the window grid.
  const style = m.kind === 'garage' || m.floorHeight * m.floors < 2.6 ? -1 : MASSING_PUNCHED;
  const sides: [number, number, number, number, number, number][] = [
    [x0, z0, x1, z0, 0, -1],
    [x1, z0, x1, z1, 1, 0],
    [x1, z1, x0, z1, 0, 1],
    [x0, z1, x0, z0, -1, 0],
  ];
  for (const [ax, az, bx, bz, nx, nz] of sides) {
    if (style < 0) b.quad('solid', V(ax, y0, az), V(bx, y0, bz), V(bx, y1, bz), V(ax, y1, az), wall, V(nx, 0, nz));
    else wallQuad(b, ax, az, bx, bz, y0, y1, nx, nz, wall, style, s);
  }
  const rise = m.roof.type === 'flat' ? 0 : roofRise(m);
  if (m.roof.type === 'flat' || rise < 0.2) {
    b.quad('solid', V(x0, y1, z0), V(x1, y1, z0), V(x1, y1, z1), V(x0, y1, z1), roof, V(0, 1, 0));
    return;
  }
  const o = Math.min(0.4, m.roof.overhang);
  const X0 = x0 - o, X1 = x1 + o, Z0 = z0 - o, Z1 = z1 + o;
  const top = y1 + rise;
  if (m.roof.type === 'shed') {
    // Sloped plane rising across the ridge axis towards the high side.
    if (m.roof.axis === 'x') {
      const hiZ = m.roof.highSide > 0 ? Z1 : Z0;
      const loZ = m.roof.highSide > 0 ? Z0 : Z1;
      b.quad('solid', V(X0, y1, loZ), V(X1, y1, loZ), V(X1, top, hiZ), V(X0, top, hiZ), roof, V(0, 1, 0));
      b.tri('solid', V(x0, y1, z0), V(x0, y1, z1), V(x0, m.roof.highSide > 0 ? top : y1, z1), wall, V(-1, 0, 0));
      b.tri('solid', V(x0, y1, z0), V(x0, m.roof.highSide > 0 ? y1 : top, z0), V(x0, y1, z1), wall, V(-1, 0, 0));
    } else {
      const hiX = m.roof.highSide > 0 ? X1 : X0;
      const loX = m.roof.highSide > 0 ? X0 : X1;
      b.quad('solid', V(loX, y1, Z0), V(loX, y1, Z1), V(hiX, top, Z1), V(hiX, top, Z0), roof, V(0, 1, 0));
    }
    return;
  }
  const hip = m.roof.type === 'hip';
  if (m.roof.axis === 'x') {
    const zc = (z0 + z1) / 2;
    const run = (z1 - z0) / 2;
    const ra = hip ? Math.min(run, (x1 - x0) / 2 - 0.1) : 0;
    const rx0 = X0 + ra;
    const rx1 = X1 - ra;
    b.quad('solid', V(X0, y1, Z0), V(X1, y1, Z0), V(rx1, top, zc), V(rx0, top, zc), roof, V(0, 1, -1));
    b.quad('solid', V(X1, y1, Z1), V(X0, y1, Z1), V(rx0, top, zc), V(rx1, top, zc), roof, V(0, 1, 1));
    if (hip) {
      b.tri('solid', V(X0, y1, Z1), V(X0, y1, Z0), V(rx0, top, zc), roof, V(-1, 1, 0));
      b.tri('solid', V(X1, y1, Z0), V(X1, y1, Z1), V(rx1, top, zc), roof, V(1, 1, 0));
    } else {
      b.tri('solid', V(x0, y1, z0), V(x0, y1, z1), V(x0, top, zc), wall, V(-1, 0, 0));
      b.tri('solid', V(x1, y1, z0), V(x1, y1, z1), V(x1, top, zc), wall, V(1, 0, 0));
    }
  } else {
    const xc = (x0 + x1) / 2;
    const run = (x1 - x0) / 2;
    const ra = hip ? Math.min(run, (z1 - z0) / 2 - 0.1) : 0;
    const rz0 = Z0 + ra;
    const rz1 = Z1 - ra;
    b.quad('solid', V(X0, y1, Z1), V(X0, y1, Z0), V(xc, top, rz0), V(xc, top, rz1), roof, V(-1, 1, 0));
    b.quad('solid', V(X1, y1, Z0), V(X1, y1, Z1), V(xc, top, rz1), V(xc, top, rz0), roof, V(1, 1, 0));
    if (hip) {
      b.tri('solid', V(X0, y1, Z0), V(X1, y1, Z0), V(xc, top, rz0), roof, V(0, 1, -1));
      b.tri('solid', V(X1, y1, Z1), V(X0, y1, Z1), V(xc, top, rz1), roof, V(0, 1, 1));
    } else {
      b.tri('solid', V(x0, y1, z0), V(x1, y1, z0), V(xc, top, z0), wall, V(0, 0, -1));
      b.tri('solid', V(x0, y1, z1), V(x1, y1, z1), V(xc, top, z1), wall, V(0, 0, 1));
    }
  }
}

function polyPrism(b: MeshBuilder, pm: PolyMass, seed: number): void {
  const P = pm.poly;
  const n = P.length;
  const y0 = pm.baseY;
  const y1 = pm.baseY + pm.floors * pm.floorHeight;
  const cx = P.reduce((s, p) => s + p[0], 0) / n;
  const cz = P.reduce((s, p) => s + p[1], 0) / n;
  const frame = col(pm.frameColor);
  const style = GLAZED.has(pm.facade) ? MASSING_GLAZED : MASSING_PUNCHED;
  const s = h01(seed, 1) * 0.98;
  for (let i = 0; i < n; i++) {
    const [ax, az] = P[i];
    const [bx, bz] = P[(i + 1) % n];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.05) continue;
    let nx = (bz - az) / len;
    let nz = -(bx - ax) / len;
    if (nx * ((ax + bx) / 2 - cx) + nz * ((az + bz) / 2 - cz) < 0) {
      nx = -nx;
      nz = -nz;
    }
    wallQuad(b, ax, az, bx, bz, y0, y1, nx, nz, frame, style, s);
  }
  const roof = col(pm.roofColor);
  for (let i = 1; i < n - 1; i++) b.tri('solid', V(P[0][0], y1, P[0][1]), V(P[i][0], y1, P[i][1]), V(P[i + 1][0], y1, P[i + 1][1]), roof, V(0, 1, 0));
}
