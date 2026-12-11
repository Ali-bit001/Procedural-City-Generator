/** Lot plan -> HouseModel, using every Building Lab generator. */
import { generateCorner } from '../buildings/types/corner';
import { generateHouse } from '../buildings/types/house';
import { generateRowhouses } from '../buildings/types/rowhouse';
import { generateMidrise } from '../buildings/types/midrise';
import { generateTower } from '../buildings/types/tower';
import { generateApartment, type ApartmentForm } from '../buildings/types/apartment';
import { generateRetail, type RetailForm } from '../buildings/types/retail';
import { generateIndustrial, type IndustrialForm } from '../buildings/types/industrial';
import { generateWorship } from '../buildings/types/worship';
import { generateHotel } from '../buildings/types/hotel';
import { generatePower } from '../buildings/types/power';
import { generateFarm } from '../buildings/types/farm';
import { generateCivic } from '../buildings/types/civic';
import type { DetailOptions, HouseModel } from '../buildings/spec';
import type { HouseStyle, MidriseStyle } from '../buildings/styles/palettes';
import type { CityLot } from './layout';
import { generatePortYard } from './port';

/** Floors of the corner buildings on angled block corners, by district. */
const CORNER_FLOORS: Partial<Record<string, [number, number]>> = { cbd: [12, 26], inner: [6, 11], markaz: [4, 8], oldtown: [4, 6], townCenter: [3, 6], midres: [4, 7], island: [6, 12] };

export function generateCityLot(lot: CityLot, details: DetailOptions): HouseModel {
  const p = lot.plan;
  const seed = lot.seed;
  const base = { seed, lotWidth: p.w, lotDepth: p.d, details };
  switch (p.kind) {
    case 'house':
      return generateHouse({ ...base, style: p.style as HouseStyle | undefined });
    case 'row':
      return generateRowhouses(base);
    case 'midrise':
      if (p.poly) return generateCorner({ seed, lotWidth: p.w, lotDepth: p.d, poly: p.poly, corner: p.corner, floors: CORNER_FLOORS[lot.district] ?? [4, 7], office: lot.district === 'cbd' });
      return generateMidrise({ ...base, style: p.style as MidriseStyle | undefined });
    case 'apartment':
      return generateApartment({ ...base, form: p.form as ApartmentForm | undefined });
    case 'retail':
      return generateRetail({ ...base, form: p.form as RetailForm | undefined });
    case 'industrial':
      return generateIndustrial({ ...base, form: p.form as IndustrialForm | undefined });
    case 'worship':
      return generateWorship({ ...base, style: p.worship! });
    case 'hotel':
      return generateHotel({ ...base, style: p.hotel! });
    case 'power':
      return generatePower({ ...base, style: p.power! });
    case 'farm':
      return generateFarm({ ...base, style: p.farm! });
    case 'civic':
      return generateCivic({ ...base, form: p.civic!, variant: p.form });
    case 'tower':
      return generateTower(p.form === 'supertall' ? { ...base, design: 'supertall', style: 'glass' } : base);
    case 'port':
      return generatePortYard(seed, p.w, p.d);
  }
}
