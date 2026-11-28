/** Lot plan -> HouseModel, using every Building Lab generator. */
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
      return generateTower(base);
    case 'port':
      return generatePortYard(seed, p.w, p.d);
  }
}
