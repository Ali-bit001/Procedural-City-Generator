/**
 * Zoning map: the region drawn flat in the colours planners use (residential yellow -> brown by
 * density, commercial red, downtown crimson, industrial purple, institutional blue, parks green...),
 * lot by lot, with the street network, names and a legend.
 */
import * as THREE from 'three';
import type { TerrainMap } from '../terrain/generate';
import type { CityLayout, CityLot, District } from './layout';
import { PLAN_NAMES, type PlanType } from './plans';

export const ZONES = {
  r1: { name: 'Residential, low density', color: '#f6e27a' },
  re: { name: 'Residential, estates / villas', color: '#fbf2bf' },
  r2: { name: 'Residential, medium density', color: '#f2b45c' },
  r3: { name: 'Residential, high density', color: '#d9873c' },
  mixed: { name: 'Mixed use / high street', color: '#ef7b53' },
  c: { name: 'Commercial', color: '#e04f45' },
  cbd: { name: 'Central business district', color: '#a8202d' },
  heritage: { name: 'Old town (heritage)', color: '#e48fbd' },
  m: { name: 'Industrial', color: '#9b7fd0' },
  port: { name: 'Port', color: '#5e54a8' },
  inst: { name: 'Institutional / civic', color: '#5b8fd8' },
  park: { name: 'Parks and open space', color: '#69b95a' },
  util: { name: 'Utilities / power', color: '#7c7c7c' },
  agri: { name: 'Agriculture', color: '#cfe3a3' },
} as const;
export type ZoneKey = keyof typeof ZONES;

/** The zoning class of a lot (from what's built on it, then its district). */
export function zoneOfLot(l: CityLot): ZoneKey {
  const p = l.plan;
  const d = l.district;
  if (p.kind === 'farm') return 'agri';
  if (p.kind === 'power') return 'util';
  if (p.kind === 'port') return 'port';
  if (p.kind === 'industrial') return d === 'port' ? 'port' : 'm';
  if (p.kind === 'civic') return p.civic === 'park' || p.civic === 'zoo' ? 'park' : p.civic === 'utility' || p.civic === 'wasteYard' || p.civic === 'collectionPoint' ? 'util' : 'inst';
  if (p.kind === 'worship') return 'inst';
  if (p.kind === 'tower') return 'cbd';
  if (d === 'oldtown') return 'heritage';
  if (p.kind === 'retail' || p.kind === 'hotel') return d === 'cbd' ? 'cbd' : 'c';
  if (p.kind === 'midrise') return d === 'cbd' ? 'cbd' : d === 'markaz' || d === 'townCenter' ? 'c' : 'mixed';
  if (p.kind === 'apartment') return d === 'cbd' ? 'cbd' : 'r3';
  if (p.kind === 'row') return 'r2';
  if (p.kind === 'house') return p.w >= 24 ? 're' : 'r1';
  return 'r1';
}

const BLOCK_TINT: Partial<Record<District, string>> = {
  cbd: '#d9a3a6', inner: '#ecc9a5', oldtown: '#f1c6dc', midres: '#f4d9a8', suburb: '#f8edbd', elite: '#fbf5d8',
  markaz: '#efb4a8', industrial: '#cfc2e8', port: '#bdb7de', townCenter: '#efc0a8', town: '#f8edbd', island: '#e9d7c4', rural: '#b9dca6',
};

/** Draw the zoning map of `layout` over `map` onto `canvas` (square). */
export function drawZoningMap(canvas: HTMLCanvasElement, map: TerrainMap, layout: CityLayout): void {
  const S = canvas.width;
  const ctx = canvas.getContext('2d')!;
  const px = (v: number) => ((v + map.size / 2) / map.size) * S;
  // Ground: land pale, water blue, by sampling the height map.
  const img = ctx.createImageData(S, S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = Math.round((x / (S - 1)) * (map.res - 1));
      const j = Math.round((y / (S - 1)) * (map.res - 1));
      const k = j * map.res + i;
      const o = (y * S + x) * 4;
      const w = map.water[k];
      const h = map.heights[k];
      const c = w ? [168, 205, 228] : h > 220 ? [214, 210, 204] : [238, 240, 232];
      img.data.set([c[0], c[1], c[2], 255], o);
    }
  }
  ctx.putImageData(img, 0, 0);
  const poly = (pts: [number, number][], fill: string, stroke?: string) => {
    ctx.beginPath();
    pts.forEach(([x, z], i) => (i ? ctx.lineTo(px(x), px(z)) : ctx.moveTo(px(x), px(z))));
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.stroke();
    }
  };
  // Farmland and its fields.
  for (const s of map.sites) if (s.kind === 'farm') poly(s.outline, ZONES.agri.color);
  // Blocks tinted by district, then each lot in its zoning colour.
  for (const b of layout.blocks) poly(b.pts, BLOCK_TINT[b.district] ?? '#eee');
  const v = new THREE.Vector3();
  ctx.lineWidth = 0.4;
  for (const l of layout.lots) {
    const corners: [number, number][] = [[0, 0], [l.plan.w, 0], [l.plan.w, l.plan.d], [0, l.plan.d]].map(([x, z]) => {
      v.set(x, 0, z).applyMatrix4(l.matrix);
      return [v.x, v.z];
    });
    poly(corners, ZONES[zoneOfLot(l)].color, 'rgba(60,50,40,.35)');
  }
  // Streets, highways, the bridge.
  ctx.strokeStyle = '#fdfdfb';
  for (const r of layout.roads) {
    ctx.lineWidth = Math.max(0.6, (r.hw * 2 * S) / map.size);
    ctx.beginPath();
    ctx.moveTo(px(r.ax), px(r.az));
    ctx.lineTo(px(r.bx), px(r.bz));
    ctx.stroke();
  }
  for (const l of map.links) {
    ctx.strokeStyle = l.kind === 'bridge' ? '#555' : '#888';
    ctx.lineWidth = 2;
    ctx.beginPath();
    l.pts.forEach((p, i) => (i ? ctx.lineTo(px(p.x), px(p.z)) : ctx.moveTo(px(p.x), px(p.z))));
    ctx.stroke();
  }
  // Names.
  ctx.textAlign = 'center';
  for (const lb of layout.labels) {
    if (lb.kind === 'landmark') continue;
    ctx.font = lb.kind === 'site' ? 'bold 15px system-ui' : '600 11px system-ui';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(255,255,255,.9)';
    ctx.strokeText(lb.text, px(lb.x), px(lb.z));
    ctx.fillStyle = lb.kind === 'site' ? '#3a1f1f' : '#333';
    ctx.fillText(lb.text, px(lb.x), px(lb.z));
  }
  ctx.font = 'bold 13px system-ui';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#333';
  ctx.fillText(`Plan: ${PLAN_NAMES[layout.plan.type as PlanType] ?? layout.plan.type}`, 10, 20);
}

/** Legend HTML (only the zones that appear). */
export function zoningLegend(layout: CityLayout): string {
  const used = new Set<ZoneKey>(layout.lots.map(zoneOfLot));
  return (Object.keys(ZONES) as ZoneKey[])
    .filter((k) => used.has(k))
    .map((k) => `<div><span style="display:inline-block;width:12px;height:12px;border-radius:2px;margin-right:6px;vertical-align:-2px;background:${ZONES[k].color}"></span>${ZONES[k].name}</div>`)
    .join('');
}
