/**
 * Port pieces too big or too special for a lot: ship-to-shore gantry cranes on the quay edge (booms out
 * over the water), moored cargo ships (raked bow, deck containers, bridge with lit windows, funnel), and
 * the landside on the reclaimed strip between the terminal and the city: the gate complex (canopy over
 * the lanes, booths, barriers), a truck park with trucks waiting, an empty-container depot and floodlights.
 */
import * as THREE from 'three';
import { LocalFrame, MeshBuilder, col } from '../buildings/mesher/MeshBuilder';
import { drawProp } from '../buildings/mesher/propMesher';
import { STYLE_ID } from '../render/windowMaterial';
import type { CityMaterials } from '../render/materials';

export interface Crane {
  x: number;
  z: number;
  y: number;
  /** Rotation: the boom points along local -z. */
  rot: number;
  color: string;
}
export interface Ship {
  x: number;
  z: number;
  /** Bow along local +z. */
  rot: number;
  len: number;
  beam: number;
  seed: number;
}

/** The reclaimed landside strip: origin at the terminal gate on the road, local +z along the road to the city. */
export interface PortLand {
  x: number;
  z: number;
  y: number;
  rot: number;
  len: number;
  /** Half width of the strip, and of the road down its middle. */
  w: number;
  roadHw: number;
  seed: number;
}

const CONTAINER = ['#c0392b', '#1f6fb5', '#27ae60', '#f39c12', '#8e44ad', '#7f8c8d', '#d35400', '#16a085', '#2c3e50', '#b03a2e', '#e6e6e6'];

function rand(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

export function buildPort(cranes: Crane[], ships: Ship[], land: PortLand[], mats: CityMaterials): THREE.Group {
  const b = new MeshBuilder();
  for (const c of cranes) crane(b, c);
  for (const s of ships) ship(b, s);
  for (const l of land) landside(b, l);
  const g = b.build(mats.materials, mats.depthMaterials);
  return g;
}

function crane(b: MeshBuilder, c: Crane): void {
  const F = new LocalFrame(b, c.x, c.y, c.z, c.rot);
  const C = col(c.color);
  const W = col('#e8e6e0');
  const D = col('#3a3d40');
  const gauge = 18; // across the quay edge (local z: legs at 0 and +gauge, landside is +z)
  const span = 16; // along the quay (local x)
  const h = 38;
  for (const x of [-span / 2, span / 2]) {
    for (const z of [0, gauge]) F.box('solid', x - 0.7, 0, z - 0.7, x + 0.7, h, z + 0.7, C);
    F.box('solid', x - 0.8, 0, -1, x + 0.8, 1.2, gauge + 1, D); // bogie beam
    F.box('solid', x - 0.6, h * 0.45, 0, x + 0.6, h * 0.45 + 1.2, gauge, C); // portal brace
  }
  for (const z of [0, gauge]) F.box('solid', -span / 2, h - 1.5, z - 0.6, span / 2, h, z + 0.6, C);
  // Boom: out over the water (local -z) and a backreach over the quay.
  for (const x of [-3, 3]) F.box('solid', x - 0.5, h + 1, -48, x + 0.5, h + 3, gauge + 14, W);
  for (let z = -46; z < gauge + 12; z += 8) F.box('solid', -3, h + 1, z - 0.2, 3, h + 1.4, z + 0.2, W);
  // A-frame and stays.
  F.beam('solid', [-3, h + 3, gauge], [0, h + 26, gauge + 2], 0.8, C);
  F.beam('solid', [3, h + 3, gauge], [0, h + 26, gauge + 2], 0.8, C);
  F.beam('solid', [0, h + 26, gauge + 2], [0, h + 3, -44], 0.35, D);
  F.beam('solid', [0, h + 26, gauge + 2], [0, h + 3, gauge + 13], 0.35, D);
  // Machinery house, cab and trolley.
  F.box('solid', -4, h + 3, gauge + 4, 4, h + 8, gauge + 13, W);
  F.box('solid', -1.6, h - 3, -18, 1.6, h + 1, -14, W);
  F.box('glass', -1.5, h - 2.8, -18.1, 1.5, h - 0.6, -17.9, col('#22303c'));
  F.box('lamp', -0.4, h + 26, gauge + 1.6, 0.4, h + 26.8, gauge + 2.4, col('#ff3020'));
}

function ship(b: MeshBuilder, s: Ship): void {
  const r = rand(s.seed);
  const F = new LocalFrame(b, s.x, 0, s.z, s.rot);
  const L = s.len;
  const B = s.beam / 2;
  const hull = col(['#7a2a24', '#23384f', '#2f2f33', '#285a3a'][Math.floor(r() * 4)]);
  const boot = col('#8c2b20');
  const deck = col('#6b6e70');
  const draft = 7;
  const free = 7;
  const bowStart = L / 2 - 22;
  // Hull: a box for the body, tapered prism for the bow.
  F.box('solid', -B, -draft, -L / 2, B, 0.6, bowStart, boot);
  F.box('solid', -B, 0.6, -L / 2, B, free, bowStart, hull);
  const bow = (y0: number, y1: number, c: THREE.Color) => {
    const p = (x: number, y: number, z: number) => F.p(x, y, z);
    const tip = L / 2;
    b.quad('solid', p(-B, y0, bowStart), p(-B, y1, bowStart), p(0, y1, tip), p(0, y0, tip), c, F.dir(-1, 0, 0.6));
    b.quad('solid', p(B, y0, bowStart), p(0, y0, tip), p(0, y1, tip), p(B, y1, bowStart), c, F.dir(1, 0, 0.6));
  };
  bow(-draft, 0.6, boot);
  bow(0.6, free + 2, hull);
  // Deck (incl. the bow), forecastle.
  b.tri('solid', F.p(-B, free + 2, bowStart), F.p(B, free + 2, bowStart), F.p(0, free + 2, L / 2), deck, F.dir(0, 1, 0));
  F.box('solid', -B, free, -L / 2, B, free + 0.3, bowStart, deck);
  F.box('solid', -B, free, bowStart - 6, B, free + 2, bowStart, hull);
  // Containers: bays along the deck, stacks across the beam.
  const bridgeZ = -L / 2 + 14;
  for (let z = bridgeZ + 12; z + 12.5 < bowStart - 6; z += 13.2) {
    for (let x = -B + 1.3; x + 2.5 < B - 0.8; x += 2.55) {
      const tiers = 1 + Math.floor(r() * 5);
      if (r() < 0.06) continue;
      let y = free + 0.3;
      for (let t = 0; t < tiers; t++) {
        F.box('solid', x, y, z, x + 2.44, y + 2.55, z + 12.2, col(CONTAINER[Math.floor(r() * CONTAINER.length)]));
        y += 2.6;
      }
    }
  }
  // Superstructure at the stern: accommodation block, bridge wings, funnel.
  const sh = 16;
  const white = col('#ecebe6');
  F.box('solid', -B + 2, free + 0.3, -L / 2 + 3, B - 2, free + sh, bridgeZ, white);
  F.box('solid', -B - 1, free + sh - 2.5, bridgeZ - 5, B + 1, free + sh, bridgeZ, white);
  // Window bands (window shader) on the front of the bridge.
  for (let k = 0; k < 4; k++) {
    const y = free + 2 + k * 3.4;
    const bl = F.p(-B + 2.5, y, bridgeZ + 0.02);
    const br = F.p(B - 2.5, y, bridgeZ + 0.02);
    const tr = F.p(B - 2.5, y + 1.6, bridgeZ + 0.02);
    const tl = F.p(-B + 2.5, y + 1.6, bridgeZ + 0.02);
    b.winQuad('window', bl, br, tr, tl, white, (B - 2.5) * 2, 1.6, STYLE_ID.ribbon, 1 + r() * 0.98, F.dir(0, 0, 1));
  }
  F.box('solid', -2.5, free + sh, -L / 2 + 6, 2.5, free + sh + 7, -L / 2 + 11, col(['#c0392b', '#1f6fb5', '#e8b923', '#2c3e50'][Math.floor(r() * 4)]));
  F.box('lamp', -0.3, free + sh + 3, bridgeZ - 2, 0.3, free + sh + 3.6, bridgeZ - 1.4, col('#fff2c0'));
}

function landside(b: MeshBuilder, l: PortLand): void {
  const r = rand(l.seed);
  const F = new LocalFrame(b, l.x, l.y, l.z, l.rot);
  const flat = (x0: number, x1: number, z0: number, z1: number, c: THREE.Color, y = 0.03) => F.box('solid', x0, 0, z0, x1, y, z1, c);
  const white = col('#f1f0ea');
  const steel = col('#8f959b');
  const hw = l.roadHw;
  // Kerbs along the road.
  for (const s of [-1, 1]) flat(s * hw, s * (hw + 0.4), 0, l.len, col('#c9c4b8'), 0.18);
  // Gate complex: a canopy over the lanes with booths and barriers, 18-30 m in from the terminal.
  const gz0 = 16;
  const gz1 = Math.min(30, l.len - 6);
  if (gz1 > gz0 + 4) {
    for (const x of [-hw - 1.2, -hw / 2, 0, hw / 2, hw + 1.2]) for (const z of [gz0 + 1, gz1 - 1]) F.box('solid', x - 0.25, 0, z - 0.25, x + 0.25, 6.2, z + 0.25, steel);
    F.box('solid', -hw - 2, 6.2, gz0, hw + 2, 7.0, gz1, white);
    F.box('solid', -hw - 2.05, 6.3, gz0 - 0.05, hw + 2.05, 6.9, gz1 + 0.05, col('#c0392b'));
    for (const x of [-hw / 2, 0, hw / 2]) {
      F.box('solid', x - 0.7, 0.03, (gz0 + gz1) / 2 - 1.6, x + 0.7, 2.6, (gz0 + gz1) / 2 + 1.6, col('#e9e6df'));
      F.box('glass', x - 0.72, 1.2, (gz0 + gz1) / 2 - 1.4, x + 0.72, 2.2, (gz0 + gz1) / 2 + 1.4, col('#2b3a48'));
      // A barrier arm across each lane.
      for (const s of [-1, 1]) F.box('solid', x + s * 0.7, 1.0, (gz0 + gz1) / 2 - 0.06, x + s * (hw / 2 - 0.3), 1.12, (gz0 + gz1) / 2 + 0.06, col('#d23a2e'));
    }
    F.box('lamp', -hw - 1, 6.15, gz0 + 1, hw + 1, 6.2, gz1 - 1, col('#fff6d8'));
    // Trucks queueing at the gate on the inbound lanes.
    for (let k = 0; k < 3; k++) {
      if (r() < 0.3) continue;
      const p = F.p(hw / 2 + 0.2, 0, gz1 + 6 + k * 17);
      const dir = F.dir(0, 0, -1);
      drawProp(b, { kind: 'truck', x: p.x, y: p.y, z: p.z, rot: Math.atan2(-dir.x, -dir.z), color: ['#e0e0e0', '#2b5f9e', '#b03a2e'][k % 3], color2: CONTAINER[Math.floor(r() * CONTAINER.length)], d: 13 });
    }
  }
  const z0 = gz1 + 60;
  const z1 = l.len - 12;
  if (z1 > z0 + 20) {
    // Truck park (+x side): angled bays, trucks with boxes waiting for their slot.
    const x0 = hw + 5;
    const x1 = l.w - 3;
    flat(x0, x1, z0, z1, col('#55585d'), 0.05);
    for (let z = z0 + 2; z < z1 - 6; z += 4.6) {
      F.box('solid', x0 + 2, 0.05, z - 0.06, x1 - 2, 0.07, z + 0.06, white);
      if (r() < 0.65) {
        const p = F.p(x1 - 4, 0, z + 2.3);
        const dir = F.dir(-1, 0, 0);
        drawProp(b, { kind: 'truck', x: p.x, y: p.y + 0.05, z: p.z, rot: Math.atan2(-dir.x, -dir.z), color: ['#e0e0e0', '#2b5f9e', '#b03a2e', '#2e8b57'][Math.floor(r() * 4)], color2: CONTAINER[Math.floor(r() * CONTAINER.length)], d: Math.min(13, x1 - x0 - 8) });
      }
    }
    // Drivers' canteen at the park entrance.
    F.box('solid', x0 + 1, 0, z0 - 16, x0 + 13, 4.2, z0 - 4, col('#e2ddd2'));
    F.box('solid', x0 + 0.6, 4.2, z0 - 16.4, x0 + 13.4, 4.6, z0 - 3.6, col('#6f7275'));
    F.box('glass', x0 + 0.98, 1.2, z0 - 15, x0 + 1.02, 3, z0 - 5, col('#2b3a48'));
    // Empty-container depot (-x side): stacks in rows, a reach stacker, an office.
    const e0 = -l.w + 3;
    const e1 = -hw - 5;
    flat(e0, e1, z0, z1, col('#7e7b74'), 0.05);
    for (let z = z0 + 4; z + 12.6 < z1; z += 14) {
      for (let x = e0 + 2; x + 2.6 < e1 - 8; x += 2.8) {
        const tiers = 1 + Math.floor(r() * 5);
        for (let t = 0; t < tiers; t++) F.box('solid', x, 0.05 + t * 2.6, z, x + 2.44, 0.05 + (t + 1) * 2.6 - 0.05, z + 12.2, col(CONTAINER[Math.floor(r() * CONTAINER.length)]));
      }
    }
    const rs = F.p(e1 - 4, 0, (z0 + z1) / 2);
    const L2 = new LocalFrame(b, rs.x, rs.y + 0.05, rs.z, l.rot);
    L2.box('solid', -1.4, 0.5, -3, 1.4, 2.4, 3, col('#e0b228'));
    L2.box('glass', -1.1, 2.4, 0.5, 1.1, 3.6, 2, col('#2b3a48'));
    L2.beam('solid', [0, 2.2, 2.5], [0, 9, -4], 0.7, col('#e0b228'));
    // Floodlight masts along both edges.
    for (let z = z0; z < z1; z += 60) for (const x of [l.w - 1.5, -l.w + 1.5]) {
      F.box('solid', x - 0.3, 0, z - 0.3, x + 0.3, 22, z + 0.3, steel);
      F.box('lamp', x - 1.6, 21.6, z - 0.6, x + 1.6, 22.4, z + 0.6, col('#fffbe8'));
    }
  }
}
