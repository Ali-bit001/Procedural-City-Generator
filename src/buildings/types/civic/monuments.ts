/**
 * Landmark lots: the monuments a city is known by, each on its own grounds.
 *   observationTower - a ~250 m observation / TV tower on a round plaza, fountains at the entrance
 *   monumentGate     - a triumphal gate at the end of an avenue between two reflecting pools
 *   museum           - a domed museum behind a columned portico and a forecourt with fountains
 *   minar            - a monument tower on a terraced plinth in a formal garden
 * The monuments themselves are single props (see mesher/landmarkMesher.ts).
 */
import type { Rect, Tree } from '../../spec';
import { treeColor } from '../../details/planting';
import { Site, jitter } from './site';

const FLAG_COLORS = ['#01411c', '#ffffff', '#c0392b', '#1f6fb5', '#f1c40f'];

/** A tree at (x, z) unless something's already there. */
function tree(s: Site, kind: Tree['kind'], x: number, z: number, scale: number): void {
  if (x < 2 || x > s.W - 2 || z < 2.5 || z > s.D - 2) return;
  if (s.trees.some((t) => Math.hypot(t.x - x, t.z - z) < 3.5)) return;
  s.trees.push({ kind, x, z, scale, rot: s.rng.range(0, 6.28), color: treeColor(s.rng, kind), trunkColor: '#6b4a33' });
}

const inRect = (r: Rect, x: number, z: number, pad = 0) => x > r.x0 - pad && x < r.x1 + pad && z > r.z0 - pad && z < r.z1 + pad;

/** Lamp posts round a circle, skipping where paths cross it. */
function lampCircle(s: Site, cx: number, cz: number, r: number, n: number, skip: Rect[]): void {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const x = cx + Math.cos(a) * r;
    const z = cz + Math.sin(a) * r;
    if (skip.some((q) => inRect(q, x, z, 1))) continue;
    s.lights.push({ kind: 'post', x, y: 0.05, z, rot: 0 });
  }
}

export function observationTower(s: Site): void {
  const { rng, W, D } = s;
  const cx = W / 2;
  const cz = D / 2 + 2;
  const sphere = rng.chance(0.4);
  const w = rng.range(5.6, 6.4);
  const h = rng.range(190, 215);
  const mast = rng.range(45, 62);
  s.lawnColor = jitter('#74ab4c', rng, 0.04);
  s.pavingColor = jitter(rng.pick(['#ddd6c7', '#d2cbbd', '#e2dccf']), rng, 0.03);
  s.info.name = 'observation tower';
  s.info.height = `${Math.round(h + mast + 4)} m`;

  const r = w * 4 + 3;
  s.plazas.push({ x: cx, z: cz, r });
  const walk: Rect = { x0: cx - 4, x1: cx + 4, z0: 0, z1: cz - r + 2 };
  s.paths.push(walk);
  s.props.push({ kind: 'obsTower', x: cx, y: 0.05, z: cz, rot: rng.range(0, Math.PI * 2), color: jitter('#dcd8cf', rng, 0.02), color2: rng.pick(['#c0392b', '#2f7de1', '#e0a020', '#1f8a7a']), w, h, d: mast, n: sphere ? 1 : 0 });
  // Fountains either side of the entrance walk, flags at the street.
  for (const sx of [-1, 1]) {
    const fx = cx + sx * 12;
    const fz = Math.min(walk.z1 - 4, 11);
    s.plazas.push({ x: fx, z: fz, r: 4.2 });
    s.props.push({ kind: 'fountain', x: fx, y: 0.05, z: fz, rot: 0, color: '#d8d2c4', w: 2.6 });
    s.animated.push({ kind: 'spray', x: fx, y: 1.98, z: fz, height: 2.6, radius: 1.8 });
    for (let k = 0; k < 3; k++) s.props.push({ kind: 'flagpole', x: cx + sx * (6 + k * 2.4), y: 0.05, z: 2.2, rot: 0, color: rng.pick(FLAG_COLORS), color2: rng.pick(FLAG_COLORS), h: 9 });
  }
  s.furnishPath(walk, 10);
  lampCircle(s, cx, cz, r + 1.2, 14, [walk]);
  // A ring of trees round the plaza, a few clumps in the corners.
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2 + 0.17;
    const x = cx + Math.cos(a) * (r + 6);
    const z = cz + Math.sin(a) * (r + 6);
    if (inRect(walk, x, z, 3)) continue;
    tree(s, 'round', x, z, rng.range(1.0, 1.25));
  }
  for (const [x, z] of [[5, 6], [W - 5, 6], [5, D - 5], [W - 5, D - 5], [9, D - 9], [W - 9, D - 9]]) tree(s, rng.chance(0.4) ? 'cone' : 'round', x, z, rng.range(0.9, 1.2));
  s.height = h + mast + 4;
}

export function monumentGate(s: Site): void {
  const { rng, W, D } = s;
  const cx = W / 2;
  const hw = rng.range(17, 20);
  const H = rng.range(36, 42);
  const depth = rng.range(10, 12.5);
  const az = Math.min(D - depth / 2 - 14, D * 0.6);
  const stone = rng.pick(['#e6dcc6', '#d8cfc0', '#ebe6dc', '#d6c2a2']);
  s.lawnColor = jitter('#72aa4a', rng, 0.04);
  s.pavingColor = jitter(rng.pick(['#e0d8c8', '#d6cfc0', '#cfc6b4']), rng, 0.03);
  s.info.name = 'monument';
  s.info.height = `${Math.round(H + 14)} m`;

  // Paved forecourt round the gate, the avenue up to it from the street, and its continuation behind.
  const court: Rect = { x0: cx - hw - 7, x1: cx + hw + 7, z0: az - depth / 2 - 8, z1: az + depth / 2 + 8 };
  const avenue: Rect = { x0: cx - 6, x1: cx + 6, z0: 0, z1: court.z0 + 0.5 };
  s.paths.push(court, avenue);
  s.props.push({ kind: 'triumphArch', x: cx, y: 0.05, z: az, rot: 0, color: stone, w: hw, h: H, d: depth });
  // Reflecting pools either side of the avenue, with a row of jets each.
  const pz0 = 6;
  const pz1 = court.z0 - 4;
  for (const sx of [-1, 1]) {
    const xa = cx + sx * 8.5;
    const xb = cx + sx * 17;
    const [x0, x1] = sx < 0 ? [xb, xa] : [xa, xb];
    if (pz1 - pz0 < 8) break;
    s.water.push({ pts: [[x0, pz0], [x1, pz0], [x1, pz1], [x0, pz1]], shore: '#cfc8b8', y: 0.25 });
    s.reserved.push({ x0: x0 - 0.5, x1: x1 + 0.5, z0: pz0 - 0.5, z1: pz1 + 0.5 });
    for (let z = pz0 + 4; z < pz1 - 2; z += 7) s.animated.push({ kind: 'spray', x: (x0 + x1) / 2, y: 0.3, z, height: 2.4, radius: 1.1 });
    // Flags along the outer side of each pool.
    for (let z = pz0 + 2; z < pz1; z += 6.5) s.props.push({ kind: 'flagpole', x: cx + sx * 19.5, y: 0.05, z, rot: 0, color: rng.pick(FLAG_COLORS), color2: rng.pick(FLAG_COLORS), h: 10 });
  }
  s.furnishPath(avenue, 12);
  // Lamps at the forecourt's corners.
  for (const x of [court.x0 + 1, court.x1 - 1]) for (const z of [court.z0 + 1, court.z1 - 1]) s.lights.push({ kind: 'post', x, y: 0.05, z, rot: 0 });
  // Formal rows of trees down both sides, a lawn with clumps behind.
  for (let z = 6; z < D - 4; z += 8) {
    tree(s, 'cone', 4.5, z, 1.1);
    tree(s, 'cone', W - 4.5, z, 1.1);
  }
  for (let z = 6; z < court.z0 - 2; z += 9) {
    tree(s, 'round', cx - 25, z, 1.05);
    tree(s, 'round', cx + 25, z, 1.05);
  }
  s.trees_({ x0: 8, x1: W - 8, z0: court.z1 + 3, z1: D - 3 }, Math.round(W / 14), [['round', 3], ['cone', 1]]);
  s.height = H + 14;
}

export function museum(s: Site): void {
  const { rng, W, D } = s;
  const wall = jitter(rng.pick(['#efe6d2', '#e8dcc3', '#f2efe8', '#e2d3b8']), rng, 0.02);
  const trim = rng.pick(['#d8ccb4', '#cfc3ab', '#e6dfd0']);
  const roofC = '#8d9599';
  s.lawnColor = jitter('#73a94b', rng, 0.04);
  s.pavingColor = jitter(rng.pick(['#e3dccd', '#d9d1c1']), rng, 0.03);
  s.info.name = 'museum';

  const bx0 = Math.round(W * 0.17);
  const bx1 = Math.round(W * 0.83);
  const bz0 = 30;
  const bz1 = D - 12;
  const fh = 6.5;
  const main = s.mass('main', { x0: bx0, x1: bx1, z0: bz0, z1: bz1 }, 2, fh, wall, { type: 'flat', parapet: true, color: roofC }, { cornice: trim, floorBands: true });
  s.windows(main, { bay: 5.5, w: 2.2, h: 3.8, sill: 1.3, style: 'arch', frame: '#3a3d40', litChance: 0.55 });
  const pw = Math.min(34, (bx1 - bx0) * 0.46);
  const pd = 8;
  s.opening(main, 'front', 0.5, 'door', 3.4, 5.4, '#5a3a22', 'door');
  s.clear(main, 'front', W / 2, bz0, pw + 1.5, 40);
  s.props.push({ kind: 'portico', x: W / 2, y: 0.05, z: bz0, rot: 0, color: wall, color2: roofC, w: pw, d: pd, h: 10.5, n: pw > 28 ? 8 : 6 });
  // The dome over the central hall: on a drum, lead-grey, green copper or gilded.
  const top = main.baseY + main.floors * fh;
  const dr = Math.min(13, (bx1 - bx0) * 0.17, (bz1 - bz0) * 0.32);
  s.props.push({ kind: 'dome', x: W / 2, y: top, z: (bz0 + bz1) / 2 + 2, rot: 0, color: rng.pick(['#7fa89a', '#8a9096', '#c9a64a']), color2: wall, w: dr, n: 4, d: 0 });
  // Forecourt: paved, two fountains, statues on the lawns, flags at the street corners.
  const court: Rect = { x0: W * 0.24, x1: W * 0.76, z0: 0, z1: bz0 - pd - 2.2 };
  s.paths.push(court);
  for (const sx of [-1, 1]) {
    const fx = W / 2 + sx * W * 0.14;
    const fz = court.z1 / 2 + 1;
    s.props.push({ kind: 'fountain', x: fx, y: 0.05, z: fz, rot: 0, color: '#d8d2c4', w: 2.8 });
    s.animated.push({ kind: 'spray', x: fx, y: 1.98, z: fz, height: 2.8, radius: 1.9 });
    s.props.push({ kind: 'statue', x: W / 2 + sx * W * 0.32, y: 0.05, z: 13, rot: 0, color: '#cfc8bb' });
    for (let k = 0; k < 3; k++) s.props.push({ kind: 'flagpole', x: W / 2 + sx * (W * 0.4 + k * 2.4), y: 0.05, z: 3, rot: 0, color: rng.pick(FLAG_COLORS), color2: rng.pick(FLAG_COLORS), h: 9 });
  }
  for (const x of [court.x0 + 1, court.x1 - 1]) for (const z of [6, court.z1 - 1]) s.lights.push({ kind: 'post', x, y: 0.05, z, rot: 0 });
  // A path round the building, trees in the side and back gardens.
  s.paths.push({ x0: bx0 - 4, x1: bx0 - 1.5, z0: bz0 - 4, z1: bz1 + 3 }, { x0: bx1 + 1.5, x1: bx1 + 4, z0: bz0 - 4, z1: bz1 + 3 }, { x0: bx0 - 4, x1: bx1 + 4, z0: bz1 + 1, z1: bz1 + 3 });
  s.trees_({ x0: 2, x1: bx0 - 5, z0: 4, z1: D - 2 }, 6, [['round', 3], ['cone', 1]]);
  s.trees_({ x0: bx1 + 5, x1: W - 2, z0: 4, z1: D - 2 }, 6, [['round', 3], ['cone', 1]]);
  s.trees_({ x0: 2, x1: court.x0 - 1, z0: 2, z1: bz0 - 6 }, 3);
  s.trees_({ x0: court.x1 + 1, x1: W - 2, z0: 2, z1: bz0 - 6 }, 3);
  s.height = top + dr * 1.9;
}

export function minar(s: Site): void {
  const { rng, W, D } = s;
  const cx = W / 2;
  const cz = D / 2 + 3;
  const h = rng.range(58, 70);
  const w = rng.range(4, 4.6);
  s.lawnColor = jitter('#70a948', rng, 0.04);
  s.pavingColor = jitter(rng.pick(['#e6dfd2', '#ddd5c6', '#d4ccbd']), rng, 0.03);
  s.info.name = 'monument';
  s.info.height = `${Math.round(h * 0.86 + 16)} m`;

  const r = w * 4.6 + 4;
  s.plazas.push({ x: cx, z: cz, r });
  s.props.push({ kind: 'minarTower', x: cx, y: 0.05, z: cz, rot: 0, color: rng.pick(['#f2efe8', '#ebe4d6', '#e0d9cc']), color2: rng.pick(['#2f7a4a', '#2b6cb0', '#c9a64a']), w, h });
  // Four walks out from the plaza: to the street and to the other three sides.
  const walks: Rect[] = [
    { x0: cx - 3, x1: cx + 3, z0: 0, z1: cz - r + 1 },
    { x0: cx - 3, x1: cx + 3, z0: cz + r - 1, z1: D - 1 },
    { x0: 1, x1: cx - r + 1, z0: cz - 3, z1: cz + 3 },
    { x0: cx + r - 1, x1: W - 1, z0: cz - 3, z1: cz + 3 },
  ];
  s.paths.push(...walks);
  for (const wk of walks) s.furnishPath(wk, 11);
  lampCircle(s, cx, cz, r + 1, 12, walks);
  // Flower beds and fountains in the four garden quarters, a hedge of trees round the edge.
  for (const [qx, qz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const fx = cx + qx * (r * 0.5 + 9);
    const fz = cz + qz * (r * 0.5 + 9);
    if (fx < 6 || fx > W - 6 || fz < 6 || fz > D - 5) continue;
    s.plazas.push({ x: fx, z: fz, r: 4 });
    s.props.push({ kind: 'fountain', x: fx, y: 0.05, z: fz, rot: 0, color: '#d8d2c4', w: 2.4 });
    s.animated.push({ kind: 'spray', x: fx, y: 1.98, z: fz, height: 2.4, radius: 1.6 });
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
      s.props.push({ kind: 'gardenBed', x: fx + Math.cos(a) * 6.5, y: 0.05, z: fz + Math.sin(a) * 6.5, rot: -a, color: '#8f6f4f', color2: rng.pick(['#e74c3c', '#f1c40f', '#ff6fae', '#ffffff']) });
    }
  }
  for (let x = 4; x < W - 2; x += 7) {
    if (Math.abs(x - cx) < 6) continue;
    tree(s, 'round', x, 3.5, 0.9);
    tree(s, 'round', x, D - 3.5, 0.95);
  }
  for (let z = 10; z < D - 6; z += 7) {
    if (Math.abs(z - cz) < 6) continue;
    tree(s, 'cone', 3.5, z, 1);
    tree(s, 'cone', W - 3.5, z, 1);
  }
  s.height = h * 0.86 + 16;
}
