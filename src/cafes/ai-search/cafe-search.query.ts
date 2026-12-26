import { Prisma } from '@prisma/client';
import { addCafeListFilters, cafeRadiusFilter } from '../cafe-list-filters.query';
import { accentCharacters, foldPlace, plainCharacters } from './ai-search-location';

export const publicCafeSql = Prisma.sql`c.is_published AND NOT c.is_hidden`;
export const profileText = Prisma.sql`left(concat_ws(E'\\n',
  nullif(c.one_liner, ''), nullif(c.one_liner_en, ''),
  nullif(c.description, ''), nullif(c.description_en, ''),
  array_to_string(c.vibes || c.vibes_en, ', '),
  array_to_string(c.purposes || c.purposes_en, ', '),
  array_to_string(c.amenities || c.amenities_en, ', '),
  array_to_string(c.tags || c.tags_en, ', ')
), 6000)`;

export type SearchFilters = {
  district: string | null;
  name: string | null;
  place?: string | null;
  city?: string | null;
  priceMin: number | null;
  priceMax: number | null;
  openNow: boolean;
  vibes: string[];
  purposes: string[];
  nearby: { lat: number; lng: number; radiusKm: number } | null;
  streetNearby?: { geometry: string; radiusKm: number } | null;
  previousCafeIds?: string[];
  requiresPowerOutlet?: boolean;
};

export type Candidate = {
  id: string;
  distanceKm: number | null;
  embedding: number[] | null;
};

export function cafeSearchWhere(filters: SearchFilters) {
  const { district, name, priceMin, priceMax, openNow, vibes, purposes, nearby } = filters;
  const parts = [publicCafeSql];
  if (filters.previousCafeIds?.length) {
    parts.push(
      Prisma.sql`c.id IN (${Prisma.join(filters.previousCafeIds.map((id) => Prisma.sql`${id}::uuid`))})`,
    );
  }
  if (filters.requiresPowerOutlet) {
    parts.push(Prisma.sql`EXISTS (
      SELECT 1 FROM unnest(c.amenities || c.amenities_en) AS amenity
      WHERE translate(lower(trim(amenity)), ${accentCharacters}, ${plainCharacters})
        IN ('o cam', 'o cam dien', 'power outlet', 'power outlets', 'outlet', 'outlets', 'charging socket', 'charging sockets')
    )`);
  }
  addCafeListFilters(parts, { openNow });
  // Each explicitly requested label is required. Search both stored languages.
  for (const vibe of vibes) addCafeListFilters(parts, { vibes: vibe.split('|') });
  for (const purpose of purposes) addCafeListFilters(parts, { purposes: purpose.split('|') });
  if (nearby)
    parts.push(
      Prisma.sql`c.location IS NOT NULL`,
      cafeRadiusFilter(nearby.lat, nearby.lng, nearby.radiusKm),
    );
  if (filters.streetNearby)
    parts.push(Prisma.sql`c.location IS NOT NULL AND ST_DWithin(
      c.location, ${streetGeography(filters.streetNearby.geometry)}, ${filters.streetNearby.radiusKm * 1000}
    )`);
  if (district) {
    parts.push(Prisma.sql`(
      lower(c.district) = lower(${district}) OR lower(c.district_en) = lower(${district})
      OR lower(c.district_legacy) = lower(${district})
    )`);
  }
  if (filters.place) {
    const place = foldPlace(filters.place);
    const terms =
      place === 'cach mang thang 8'
        ? [place, 'cach mang thang tam', 'cmt8']
        : place === 'hai ba trung'
          ? [place, '2 ba trung']
          : [place];
    parts.push(Prisma.sql`(${Prisma.join(terms.map((term) => Prisma.sql`
      strpos(translate(lower(coalesce(c.address, '')), ${accentCharacters}, ${plainCharacters}), ${term}) > 0
      OR strpos(translate(lower(coalesce(c.address_en, '')), ${accentCharacters}, ${plainCharacters}), ${term}) > 0
    `), ' OR ')})`);
  }
  // ponytail: use the recorded city text until the catalog has a structured municipality field.
  if (filters.city === 'Hồ Chí Minh') {
    parts.push(Prisma.sql`translate(lower(concat_ws(' ', c.address, c.address_en)),
      ${accentCharacters}, ${plainCharacters}) ~ ${'\\m(ho chi minh|h[. ]?c[. ]?m|sai gon)\\M'}`);
  }
  if (name) {
    parts.push(Prisma.sql`(
      strpos(lower(c.name), lower(${name})) > 0 OR strpos(lower(c.name_en), lower(${name})) > 0
    )`);
  }
  if (priceMin !== null) parts.push(Prisma.sql`c.price_min >= ${priceMin}`);
  if (priceMax !== null) parts.push(Prisma.sql`c.price_max <= ${priceMax}`);
  return Prisma.join(parts, ' AND ');
}

const streetGeography = (geometry: string) => Prisma.sql`ST_GeomFromGeoJSON(${geometry})::geography`;

export function candidateQuery(
  where: Prisma.Sql,
  nearby: SearchFilters['nearby'],
  semantic: boolean,
  streetNearby?: SearchFilters['streetNearby'],
) {
  const distance = nearby
    ? Prisma.sql`ST_Distance(c.location,
        ST_SetSRID(ST_MakePoint(${nearby.lng}, ${nearby.lat}), 4326)::geography
      ) / 1000`
    : streetNearby
      ? Prisma.sql`ST_Distance(c.location, ${streetGeography(streetNearby.geometry)}) / 1000`
      : Prisma.sql`NULL::double precision`;

  return Prisma.sql`
    SELECT c.id, ${distance} AS "distanceKm", ${semantic ? profileText : Prisma.sql`NULL::text`} AS source
    FROM cafes c
    WHERE ${where}
    ORDER BY "distanceKm" ASC NULLS LAST, c.view_count DESC, c.id ASC
    ${semantic ? Prisma.empty : Prisma.sql`LIMIT 5`}
  `;
}

function cosine(a: number[], b: number[]) {
  if (a.length !== b.length) return -Infinity;
  let dot = 0;
  let a2 = 0;
  let b2 = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    a2 += a[i] ** 2;
    b2 += b[i] ** 2;
  }
  return a2 && b2 ? dot / Math.sqrt(a2 * b2) : -Infinity;
}

export function rankCafes(candidates: Candidate[], query: number[] | null) {
  const ranked = query
    ? candidates
        .map((cafe) => ({
          cafe,
          score: cafe.embedding ? cosine(query, cafe.embedding) : -Infinity,
        }))
        .sort((a, b) => b.score - a.score)
    : [];
  return {
    semantic: ranked.some(({ score }) => Number.isFinite(score)),
    candidates: (ranked.length ? ranked.map(({ cafe }) => cafe) : candidates).slice(0, 5),
  };
}
