/**
 * Container terminal yard (a lot model, like any generator's): a gate with an office strip at the
 * front, then blocks of container stacks served by travelling gantry cranes, truck lanes between
 * them, floodlight masts.
 */
import { RNG } from '../core/rng';
import type { AnimSpec, HouseModel, Light, Mass, Prop, RoofSpec } from '../buildings/spec';

const CONTAINER = ['#c0392b', '#1f6fb5', '#27ae60', '#f39c12', '#8e44ad', '#7f8c8d', '#d35400', '#16a085', '#2c3e50', '#b03a2e', '#2e86c1'];

const flat = (color: string): RoofSpec => ({ type: 'flat', pitch: 0, axis: 'x', overhang: 0, gableOverhang: 0, highSide: 1, color, parapet: true });

export function generatePortYard(seed: number, W: number, D: number): HouseModel {
  const rng = new RNG(seed);
  const props: Prop[] = [];
  const lights: Light[] = [];
  const animated: AnimSpec[] = [];
  const masses: Mass[] = [];
  // Front strip: gatehouse and terminal office.
  const officeW = Math.min(30, W * 0.35);
  masses.push({ id: 1, kind: 'main', rect: { x0: 4, x1: 4 + officeW, z0: 3, z1: 15 }, baseY: 0, floors: 3, floorHeight: 3.4, wallColor: rng.pick(['#d8d4cc', '#c9ced3', '#e2ddd2']), roof: flat('#6f7275'), plinth: false });
  masses.push({ id: 2, kind: 'garage', rect: { x0: W - 16, x1: W - 8, z0: 4, z1: 9 }, baseY: 0, floors: 1, floorHeight: 3, wallColor: '#e6e0d4', roof: flat('#8a8d90'), plinth: false });
  // Container blocks: stacks of 40 ft boxes along z, rows across x, under rail-mounted gantries.
  const yard = { x0: 6, x1: W - 6, z0: 22, z1: D - 4 };
  const blockLen = Math.min(70, yard.z1 - yard.z0);
  const span = 19;
  let animN = 0;
  for (let bx = yard.x0; bx + span <= yard.x1; bx += span + 8) {
    for (let bz = yard.z0; bz + 26 <= yard.z1; bz += blockLen + 10) {
      const len = Math.min(blockLen, yard.z1 - bz);
      // 6 rows of stacks across the span, containers end to end along z.
      for (let r = 0; r < 6; r++) {
        const x = bx + 1.8 + r * 2.7;
        for (let z = bz + 6.5; z + 6.2 < bz + len; z += 12.6) {
          const levels = rng.int(1, 4);
          for (let l = 0; l < levels; l++) props.push({ kind: 'container', x, y: 0.05 + l * 2.6, z, rot: 0, color: rng.pick(CONTAINER), d: 12.2 });
        }
      }
      props.push({ kind: 'craneRails', x: bx + span / 2, y: 0.05, z: bz + len / 2, rot: 0, color: '#d1a530', w: span, d: len, h: 13 });
      if (animN++ < 6) animated.push({ kind: 'shuttle', part: 'gantry', x: bx + span / 2, y: 13.05, z: bz + 3, rot: 0, dx: 0, dy: 0, dz: len - 6, speed: rng.range(0.03, 0.06), phase: rng.next(), loop: false, size: span + 0.6, color: '#ffffff' });
      // Trucks waiting in the lane beside the block.
      if (bx + span + 4 < yard.x1) {
        for (let k = 0; k < 2; k++) props.push({ kind: 'truck', x: bx + span + 4, y: 0, z: bz + rng.range(8, Math.max(9, len - 14)), rot: 0, color: rng.pick(['#e0e0e0', '#2b5f9e', '#b03a2e']), color2: rng.pick(CONTAINER), d: 12 });
      }
    }
  }
  // Floodlight masts along the lanes.
  for (let x = yard.x0 + span + 4; x < yard.x1; x += (span + 8) * 2) for (let z = yard.z0 + 20; z < yard.z1; z += 60) lights.push({ kind: 'lotLight', x, y: 0, z, rot: 0 });
  return {
    seed,
    style: 'port',
    lot: { width: W, depth: D },
    lawnColor: '#8c8f8f',
    trimColor: '#e4e1da',
    foundationColor: '#9a968e',
    pavingColor: '#8c8f8f',
    masses,
    openings: [],
    porches: [],
    chimneys: [],
    driveways: [],
    paths: [],
    fences: [{ kind: 'iron', color: '#8f9498', height: 2.4, segments: [{ x0: 0.5, z0: 18, x1: 0.5, z1: D - 0.5 }, { x0: 0.5, z0: D - 0.5, x1: W - 0.5, z1: D - 0.5 }, { x0: W - 0.5, z0: D - 0.5, x1: W - 0.5, z1: 18 }] }],
    trees: [],
    balconies: [],
    paved: true,
    animated,
    props,
    lights,
    streetTreeXs: [],
    info: { use: 'Container terminal', stacks: `${props.filter((p) => p.kind === 'container').length} boxes`, gantries: animN },
  };
}
