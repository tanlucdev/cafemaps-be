import { Prisma } from '@prisma/client';
import { getVietnamTimeAsDate } from './cafes.helpers';
import type { CafeFilterDto } from './dto/cafe-filter.dto';
import { addAmenityFilters } from './amenity-filters';
import { addNoiseFilter } from './noise-filters';

export function addCafeListFilters(
  parts: Prisma.Sql[],
  filter: Pick<
    CafeFilterDto,
    | 'provinceCode'
    | 'districts'
    | 'district'
    | 'search'
    | 'vibes'
    | 'purposes'
    | 'tags'
    | 'priceRange'
    | 'hours'
    | 'openNow'
  >,
) {
  if (filter.provinceCode) parts.push(Prisma.sql`c.province_code = ${filter.provinceCode}`);

  const districts = filter.districts?.length
    ? filter.districts
    : filter.district
      ? [filter.district]
      : [];
  if (districts.length) {
    parts.push(
      Prisma.sql`(c.district IN (${Prisma.join(districts)}) OR c.district_en IN (${Prisma.join(districts)}))`,
    );
  }
  if (filter.search) {
    const search = `%${filter.search}%`;
    parts.push(Prisma.sql`(
      c.name ILIKE ${search} OR c.name_en ILIKE ${search} OR c.address ILIKE ${search}
      OR c.address_en ILIKE ${search} OR c.one_liner ILIKE ${search} OR c.one_liner_en ILIKE ${search}
    )`);
  }
  addDiscoveryArrayFilter(parts, 'vibes', filter.vibes);
  addDiscoveryArrayFilter(parts, 'purposes', filter.purposes);
  addDiscoveryArrayFilter(parts, 'tags', filter.tags);
  addAmenityFilters(parts, filter.amenities);
  addNoiseFilter(parts, filter.noiseLevel);
  if (filter.priceRange) {
    const price = discoveryPriceFilter(filter.priceRange);
    if (price !== Prisma.empty) parts.push(price);
  }
  if (filter.hours === 'open_at_7')
    parts.push(Prisma.sql`(
    c.opening_time IS NOT NULL AND c.closing_time IS NOT NULL AND (
      c.opening_time = c.closing_time
      OR (c.opening_time <= TIME '07:00:00' AND c.closing_time > TIME '07:00:00')
      OR (c.closing_time < c.opening_time AND (c.opening_time <= TIME '07:00:00' OR c.closing_time > TIME '07:00:00'))
    ))`);
  if (filter.hours === 'open_after_22')
    parts.push(Prisma.sql`(
    c.opening_time IS NOT NULL AND c.closing_time IS NOT NULL AND (
      c.opening_time = c.closing_time OR c.closing_time > TIME '22:00:00' OR c.closing_time < c.opening_time
    ))`);
  if (filter.hours === 'open_24h') parts.push(Prisma.sql`c.opening_time = c.closing_time`);
  if (filter.openNow) {
    const now = Prisma.sql`${getVietnamTimeAsDate().toISOString().slice(11, 19)}::time`;
    parts.push(Prisma.sql`(
      c.opening_time = c.closing_time
      OR (c.opening_time <= ${now} AND c.closing_time > ${now})
      OR (c.closing_time <= c.opening_time AND (c.opening_time <= ${now} OR c.closing_time > ${now}))
    )`);
  }
}

export function cafeRadiusFilter(lat: number, lng: number, radiusKm = 2) {
  const radiusMeters = radiusKm * 1000;
  return Prisma.sql`
    ST_DWithin(
      c.location,
      ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography,
      ${radiusMeters}
    )
  `;
}

function addDiscoveryArrayFilter(
  parts: Prisma.Sql[],
  column: 'vibes' | 'purposes' | 'tags',
  values?: string[],
) {
  if (!values?.length) return;
  const englishColumn = `${column}_en`;
  parts.push(Prisma.sql`(
    c.${Prisma.raw(column)} && ARRAY[${Prisma.join(values)}]::text[] OR
    c.${Prisma.raw(englishColumn)} && ARRAY[${Prisma.join(values)}]::text[]
  )`);
}

function discoveryPriceFilter(priceRange: string) {
  switch (priceRange) {
    case 'under_50k':
      return Prisma.sql`c.price_max <= 50000`;
    case 'price_50k_100k':
      return Prisma.sql`c.price_min >= 50000 AND c.price_max <= 100000`;
    case 'price_100k_150k':
      return Prisma.sql`c.price_min >= 100000 AND c.price_max <= 150000`;
    case 'above_150k':
      return Prisma.sql`c.price_min >= 150000`;
    default:
      return Prisma.empty;
  }
}
