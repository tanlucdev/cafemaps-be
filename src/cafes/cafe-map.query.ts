import { BadRequestException } from '@nestjs/common';
import { Prisma, type PrismaClient } from '@prisma/client';
import { serializeLocalizedCafe } from './cafe.mapper';
import type { NearbyCafeRow } from './cafes.helpers';
import { addCafeListFilters, cafeRadiusFilter } from './cafe-list-filters.query';
import type { CafeMapDto } from './dto/cafe-map.dto';

type CafeMapRow = Pick<
  NearbyCafeRow,
  | 'id'
  | 'slug'
  | 'name'
  | 'nameEn'
  | 'address'
  | 'addressEn'
  | 'district'
  | 'districtEn'
  | 'openingTime'
  | 'closingTime'
  | 'coverImage'
  | 'coverImageCrop'
  | 'purposes'
  | 'purposesEn'
  | 'lat'
  | 'lng'
>;

export async function findCafeMapPins(prisma: Pick<PrismaClient, '$queryRaw'>, query: CafeMapDto) {
  const [west, south, east, north] = [query.west, query.south, query.east, query.north].map(Number);
  if (
    Math.abs(west) > 180 ||
    Math.abs(east) > 180 ||
    west === east ||
    west - east === 360 ||
    south < -90 ||
    north > 90 ||
    south >= north
  ) {
    throw new BadRequestException('Invalid map bounds');
  }

  const bounds = (minLng: number, maxLng: number) =>
    Prisma.sql`c.location::geometry && ST_MakeEnvelope(${minLng}, ${south}, ${maxLng}, ${north}, 4326)`;
  const conditions = [
    Prisma.sql`c.is_published = true AND c.is_hidden = false AND c.location IS NOT NULL`,
    west < east ? bounds(west, east) : Prisma.sql`(${bounds(west, 180)} OR ${bounds(-180, east)})`,
  ];
  addCafeListFilters(conditions, query);
  if (query.lat != null && query.lng != null) {
    conditions.push(cafeRadiusFilter(query.lat, query.lng, query.radius));
  } else if (query.lat != null || query.lng != null || query.radius != null) {
    throw new BadRequestException('Nearby map filter requires latitude and longitude');
  }
  if (query.cursor) conditions.push(Prisma.sql`c.id > ${query.cursor}::uuid`);

  const rows = await prisma.$queryRaw<CafeMapRow[]>`
    SELECT c.id, c.slug, c.name, c.name_en AS "nameEn",
      c.address, c.address_en AS "addressEn",
      c.district, c.district_en AS "districtEn",
      c.opening_time AS "openingTime", c.closing_time AS "closingTime",
      c.cover_image AS "coverImage", c.cover_image_crop AS "coverImageCrop",
      c.purposes, c.purposes_en AS "purposesEn",
      ST_Y(c.location::geometry) AS lat, ST_X(c.location::geometry) AS lng
    FROM cafes c
    WHERE ${Prisma.join(conditions, ' AND ')}
    ORDER BY c.id
    LIMIT ${query.limit + 1}
  `;
  const page = rows.slice(0, query.limit);
  return {
    data: page.map((cafe) => serializeLocalizedCafe(cafe, query.locale)),
    nextCursor: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null,
  };
}
