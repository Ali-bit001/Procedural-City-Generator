/**
 * Visual style switch, shared by the vehicle, aircraft and figure meshers:
 *   toy       - bright plastic paint, round studs on flat tops, chunky tyres with white hubs (the default)
 *   realistic - the same models with no studs, grey hubs and muted, real-world paint
 * Only the meshes change: generation (layouts, buildings, traffic) is the same in both, so a region looks
 * the same apart from its finish.
 */
import * as THREE from 'three';

export type VisualStyle = 'toy' | 'realistic';
let style: VisualStyle = 'toy';
export const getVisualStyle = (): VisualStyle => style;
export const isToy = (): boolean => style === 'toy';
export function setVisualStyle(s: VisualStyle): void {
  style = s;
}

/** A paint colour in the current style: toy keeps it, realistic mutes it (less saturated, a little darker). */
export function paint(c: string | THREE.Color): THREE.Color {
  const out = typeof c === 'string' ? new THREE.Color(c) : c.clone();
  if (style === 'toy') return out;
  const hsl = { h: 0, s: 0, l: 0 };
  out.getHSL(hsl);
  return out.setHSL(hsl.h, hsl.s * 0.5, hsl.l > 0.85 ? hsl.l * 0.95 : hsl.l * 0.86);
}
