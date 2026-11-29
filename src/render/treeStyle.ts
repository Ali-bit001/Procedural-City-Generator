/**
 * Tree style switch, shared by every tree mesher (lots, massing, terrain forests):
 *   classic - the low-poly faceted trees
 *   toy     - blocky toy-style trees: smooth ball-cluster canopies with stud-textured leaves (the
 *             forests), stacked-cone conifers, ringed palm trunks, in bright plastic greens
 */
import * as THREE from 'three';

export type TreeStyle = 'classic' | 'toy';
let style: TreeStyle = 'classic';
export const getTreeStyle = (): TreeStyle => style;
export function setTreeStyle(s: TreeStyle): void {
  style = s;
}

/** Smooth templates for toy trees (non-indexed, smooth normals). */
export const TOY_SHAPES = {
  ball: new THREE.SphereGeometry(1, 12, 9).toNonIndexed(),
  ballLow: new THREE.SphereGeometry(1, 7, 5).toNonIndexed(),
  cone: new THREE.ConeGeometry(1, 1, 14, 1).toNonIndexed(),
  trunk: new THREE.CylinderGeometry(0.8, 1, 1, 8, 1, true).toNonIndexed(),
};

/** A brighter, more saturated version of a foliage colour (toy plastic greens). */
export function toyGreen(hex: string): THREE.Color {
  const c = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  return new THREE.Color().setHSL(hsl.h * 0.85 + 0.33 * 0.15, Math.min(1, hsl.s * 1.25 + 0.2), Math.min(0.62, hsl.l * 1.15 + 0.06));
}
