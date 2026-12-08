/**
 * Blocky toy figures shared by everyone in the streets (walkers, crowds): one geometry per body part,
 * each drawn as an instanced mesh tinted per person. Part origins: torso at the hips (y 0..0.7), head and
 * hair at the neck, arms at the shoulder and legs at the hip (hanging down), face towards +z.
 *
 * A standing figure: torso at y 0.72, head at 1.44, legs at (±0.155, 0.72), arms at (±0.45, 1.4).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const SKIN = ['#f5d27a', '#f1c27d', '#e0ac69', '#c68642', '#8d5524', '#ffdbac'];
export const SHIRT = ['#2f7de1', '#e8352c', '#2fbf4f', '#f5c21b', '#9b4dd6', '#ff8a1f', '#1fc4c4', '#f4f4f2', '#2a2b2e', '#ff6fae'];
export const PANTS = ['#2fbf4f', '#1f3f73', '#2a2b2e', '#7a4a2a', '#5a5f66', '#2f7de1', '#e8e2cf'];
export const HAIR = ['#2a1d12', '#5a3a1a', '#d8b04a', '#1d1d1f', '#a33a1a', '#e8352c', '#2f7de1'];

/** A vertex-coloured box between two corners (non-indexed, no uvs). */
export function colorBox(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, c = '#ffffff'): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).toNonIndexed();
  g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  const cc = new THREE.Color(c);
  const n = g.getAttribute('position').count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    a[i * 3] = cc.r;
    a[i * 3 + 1] = cc.g;
    a[i * 3 + 2] = cc.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  g.deleteAttribute('uv');
  return g;
}

export type PersonPart = 'head' | 'hair' | 'torso' | 'arm' | 'leg';

/** The body part geometries (white, tinted per instance; the face is drawn in fixed dark colours). */
export function personGeometries(): Record<PersonPart, THREE.BufferGeometry> {
  // Head: a chunky block with a simple smiling face on the front (+z).
  const head = mergeGeometries([
    colorBox(-0.23, 0, -0.21, 0.23, 0.44, 0.21),
    colorBox(-0.12, 0.24, 0.205, -0.06, 0.32, 0.22, '#1d1d1f'),
    colorBox(0.06, 0.24, 0.205, 0.12, 0.32, 0.22, '#1d1d1f'),
    colorBox(-0.1, 0.1, 0.205, 0.1, 0.13, 0.22, '#1d1d1f'),
    colorBox(-0.13, 0.12, 0.205, -0.1, 0.16, 0.22, '#1d1d1f'),
    colorBox(0.1, 0.12, 0.205, 0.13, 0.16, 0.22, '#1d1d1f'),
  ])!;
  return {
    head,
    hair: colorBox(-0.25, 0.36, -0.23, 0.25, 0.5, 0.2),
    torso: colorBox(-0.31, 0, -0.16, 0.31, 0.7, 0.16),
    arm: colorBox(-0.13, -0.66, -0.13, 0.13, 0, 0.13),
    leg: colorBox(-0.145, -0.7, -0.15, 0.145, 0, 0.15),
  };
}

/** The shared plastic look of toy figures and vehicles. */
export function toyPlastic(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.02 });
}
