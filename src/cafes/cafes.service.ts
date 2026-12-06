import { createHash } from 'crypto';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CafeFilterDto } from './dto/cafe-filter.dto';
import { provinceCodes } from './geography';
import { RouteDistanceService } from './route-distance.service';
import { serializeLocalizedCafe } from './cafe.mapper';
import {
  cafeListSelect,
  cafeOrderBy,
  DistanceMode,
  getVietnamTimeAsDate,
  NearbyCafeRow,
  hoursWhere,
  openNowWhere,
  priceRangeToFilter,
} from './cafes.helpers';
import { CafeVotesService } from './cafe-votes.service';

const publicCafeWhere = { isPublished: true, isHidden: false };
const detailMediaSelect = {
  images: true,
  imageOrientations: true,
  imageSourceUsernames: true,
  experienceUrls: true,
  menuImage: true,
  menuImages: true,
} as const;

@Injectable()
export class CafesService {
  constructor(
    private prisma: PrismaService,
    private routeDistance: RouteDistanceService,
  ) {}

  getSitemapEntries() {
    return this.prisma.cafe.findMany({
      where: publicCafeWhere,
      select: { slug: true, district: true },
      orderBy: { slug: 'asc' },
    });
  }

  async findAll(filter: CafeFilterDto, user?: { id: string }) {
    const {
      locale,
      district,
      districts,
      search,
      priceRange,
      vibes,
      purposes,
      tags,
      hours,
      chainId,
    } = filter;
    const { page = 1, limit = 12, sort, openNow } = filter;

    if (!sort || sort === 'popular') return this.findAllPopular(filter, page, limit, user);

    const and: any[] = [];
    const selectedDistricts = districts?.length ? districts : district ? [district] : [];
    if (selectedDistricts.length) {
      and.push({
        OR: [{ district: { in: selectedDistricts } }, { districtEn: { in: selectedDistricts } }],
      });
    }
    if (search) {
      and.push({
        OR: [
          { name: { contains: search, mode: 'insensitive' } },
          { nameEn: { contains: search, mode: 'insensitive' } },
          { address: { contains: search, mode: 'insensitive' } },
          { addressEn: { contains: search, mode: 'insensitive' } },
          { oneLiner: { contains: search, mode: 'insensitive' } },
          { oneLinerEn: { contains: search, mode: 'insensitive' } },
        ],
      });
    }
    if (vibes?.length) {
      and.push({ OR: [{ vibes: { hasSome: vibes } }, { vibesEn: { hasSome: vibes } }] });
    }
    if (purposes?.length) {
      and.push({
        OR: [{ purposes: { hasSome: purposes } }, { purposesEn: { hasSome: purposes } }],
      });
    }
    if (tags?.length) {
      and.push({ OR: [{ tags: { hasSome: tags } }, { tagsEn: { hasSome: tags } }] });
    }
    if (hours) and.push(hoursWhere(hours, this.prisma.cafe.fields.closingTime));

    const regions = selectedProvinces(filter);
    const { districtSlug, wardSlug, streetSlug } = filter;
    const where: Prisma.CafeWhereInput = {
      isPublished: true,
      ...(regions.length && { provinceCode: { in: regions } }),
      ...(districtSlug && { districtSlug }),
      ...(wardSlug && { wardSlug }),
      ...(streetSlug && { streetSlug }),
      isHidden: false,
      ...(chainId && { chainId }),
      ...(priceRange && priceRangeToFilter(priceRange)),
      ...(openNow && openNowWhere(this.prisma.cafe.fields.openingTime)),
      ...(and.length && { AND: and }),
    };

    const skip = (page - 1) * limit;
    const take = readableCafeCount(skip, limit, user);
    const [cafes, total] = await Promise.all([
      take
        ? this.prisma.cafe.findMany({
            where,
            skip,
            take,
            orderBy: cafeOrderBy(sort),
            select: cafeListSelect,
          })
        : [],
      this.prisma.cafe.count({ where }),
    ]);
    const { totalByCafe } = await this.getVoteCountMaps(
      cafes.map((cafe) => cafe.id),
      { includeWeekly: false },
    );

    const data = cafes.map((cafe) =>
      this.serializeListCafe(cafe, locale, 0, totalByCafe.get(cafe.id) ?? 0),
    );

    return cafePage(data, total, page, limit, user);
  }

  private async findAllPopular(
    filter: CafeFilterDto,
    page: number,
    limit: number,
    user?: { id: string },
  ) {
    const offset = Math.min((page - 1) * limit, Number.MAX_SAFE_INTEGER);
    const take = readableCafeCount(offset, limit, user);
    const rows = await this.prisma.$queryRaw<
      { total: number; id: string | null; weeklyVoteCount: number; voteCount: number }[]
    >(popularPageQuery(filter, offset, take));
    const total = rows[0]?.total ?? 0;
    const ids = rows.flatMap(({ id }) => (id === null ? [] : [id]));
    if (!ids.length) return cafePage([], total, page, limit, user);

    const cafes = await this.prisma.cafe.findMany({
      where: { id: { in: ids }, isPublished: true, isHidden: false },
      select: cafeListSelect,
    });
    const cafesById = new Map(cafes.map((cafe) => [cafe.id, cafe]));
    const data = rows.flatMap(({ id, weeklyVoteCount, voteCount }) => {
      const cafe = id === null ? undefined : cafesById.get(id);
      return cafe ? [this.serializeListCafe(cafe, filter.locale, weeklyVoteCount, voteCount)] : [];
    });

    return cafePage(data, total, page, limit, user);
  }

  private serializeListCafe(cafe: any, locale?: string, weeklyVoteCount = 0, voteCount = 0) {
    const { _count, ...rest } = cafe;
    return {
      ...serializeLocalizedCafe(rest, locale),
      savedCount: _count?.savedCafes ?? Number(cafe.savedCount ?? 0),
      viewCount: rest.viewCount ?? 0,
      voteCount,
      weeklyVoteCount,
    };
  }

  async findSimilar(slug: string, locale?: string) {
    const source = await this.prisma.cafe.findFirst({
      where: {
        isPublished: true,
        isHidden: false,
        ...(this.isUuid(slug) ? { id: slug } : { slug }),
      },
      select: {
        id: true,
        vibes: true,
        vibesEn: true,
        purposes: true,
        purposesEn: true,
        priceMin: true,
        priceMax: true,
      },
    });
    if (!source) throw new NotFoundException(`Cafe not found with slug: ${slug}`);

    const sourceVibes = normalizeSimilarTags([...(source.vibes ?? []), ...(source.vibesEn ?? [])]);
    const sourcePurposes = normalizeSimilarTags([
      ...(source.purposes ?? []),
      ...(source.purposesEn ?? []),
    ]);
    const ranked = await this.prisma.$queryRaw<{ id: string }[]>`
      WITH scored AS (
        SELECT c.id, c.chain_id,
          ${similarTagRatio(Prisma.sql`c.vibes || c.vibes_en`, sourceVibes)} AS vibe_score,
          ${similarTagRatio(Prisma.sql`c.purposes || c.purposes_en`, sourcePurposes)} AS purpose_score,
          COALESCE(
            GREATEST(c.price_min, ${source.priceMin}::int) <= LEAST(c.price_max, ${source.priceMax}::int)
              AND c.price_min IS NOT NULL AND c.price_max IS NOT NULL
              AND ${source.priceMin}::int IS NOT NULL AND ${source.priceMax}::int IS NOT NULL,
            false
          ) AS price_overlap
        FROM cafes c
        WHERE c.is_published AND NOT c.is_hidden AND c.id <> ${source.id}::uuid
          AND (c.vibes && ${source.vibes}::text[] OR c.vibes_en && ${source.vibesEn}::text[])
      ), ranked AS (
        SELECT *, ROW_NUMBER() OVER (
          PARTITION BY chain_id, CASE WHEN chain_id IS NULL THEN id END
          ORDER BY vibe_score DESC, purpose_score DESC, price_overlap DESC, id ASC
        ) AS chain_rank
        FROM scored
      )
      SELECT id FROM ranked WHERE chain_rank = 1
      ORDER BY vibe_score DESC, purpose_score DESC, price_overlap DESC, id ASC
      LIMIT 4
    `;

    if (!ranked.length) return { data: [] };
    const cafes = await this.prisma.cafe.findMany({
      where: { ...publicCafeWhere, id: { in: ranked.map(({ id }) => id) } },
      select: cafeListSelect,
    });
    const cafesById = new Map(cafes.map((cafe) => [cafe.id, cafe]));
    const fallback = locale === 'en' ? 'similar atmosphere' : 'không gian tương đồng';
    return {
      data: ranked.flatMap(({ id }) => {
        const cafe = cafesById.get(id);
        if (!cafe) return [];
        const vibes =
          locale === 'en' ? [...cafe.vibesEn, ...cafe.vibes] : [...cafe.vibes, ...cafe.vibesEn];
        const matchedVibe = normalizeSimilarTags(vibes).find((value) =>
          sourceVibes.includes(value),
        );
        return [{ cafe: this.serializeListCafe(cafe, locale), matchedVibe: matchedVibe ?? fallback }];
      }),
    };
  }

  async trackView(cafeId: string, visitorKey: string) {
    const cafe = await this.prisma.cafe.findFirst({
      where: { id: cafeId, isPublished: true, isHidden: false },
      select: { id: true, viewCount: true },
    });

    if (!cafe) throw new NotFoundException(`Cafe not found with id: ${cafeId}`);

    const bucketStart = new Date(Math.floor(Date.now() / 86_400_000) * 86_400_000);
    const visitorKeyHash = createHash('sha256').update(visitorKey).digest('hex');

    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        await tx.cafeViewEvent.create({
          data: { cafeId, visitorKeyHash, bucketStart },
        });
        return tx.cafe.update({
          where: { id: cafeId },
          data: { viewCount: { increment: 1 } },
          select: { viewCount: true },
        });
      });

      return { viewCount: updated.viewCount, counted: true };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const current = await this.prisma.cafe.findUnique({
          where: { id: cafeId },
          select: { viewCount: true },
        });
        return { viewCount: current?.viewCount ?? cafe.viewCount, counted: false };
      }
      throw error;
    }
  }

  private async getVoteCountMaps(
    cafeIds: string[],
    {
      db = this.prisma,
      includeWeekly = true,
    }: { db?: Prisma.TransactionClient; includeWeekly?: boolean } = {},
  ) {
    if (!cafeIds.length)
      return { weeklyByCafe: new Map<string, number>(), totalByCafe: new Map<string, number>() };
    const { start, end } = CafeVotesService.weekRange();
    try {
      const [weekly, total] = await Promise.all([
        includeWeekly
          ? db.cafeVote.groupBy({
              by: ['cafeId'],
              where: { createdAt: { gte: start, lt: end }, cafeId: { in: cafeIds } },
              _count: { cafeId: true },
            })
          : [],
        db.cafeVote.groupBy({
          by: ['cafeId'],
          where: { cafeId: { in: cafeIds } },
          _count: { cafeId: true },
        }),
      ]);

      return {
        weeklyByCafe: new Map(weekly.map((row) => [row.cafeId, row._count.cafeId] as const)),
        totalByCafe: new Map(total.map((row) => [row.cafeId, row._count.cafeId])),
      };
    } catch {
      // ponytail: supports deployments before cafe_votes migration; remove after migrate deploy is guaranteed.
      return { weeklyByCafe: new Map<string, number>(), totalByCafe: new Map<string, number>() };
    }
  }

  private byPublicSlug(slug: string) {
    return { ...publicCafeWhere, ...(this.isUuid(slug) ? { id: slug } : { slug }) };
  }

  async findPublicCafeId(slug: string) {
    const cafe = await this.prisma.cafe.findFirst({
      where: this.byPublicSlug(slug),
      select: { id: true },
    });
    if (!cafe) throw new NotFoundException(`Cafe not found with slug: ${slug}`);
    return cafe.id;
  }

  async findPreview(slug: string, locale?: string) {
    const cafe = await this.prisma.cafe.findFirst({
      where: this.byPublicSlug(slug),
      select: { ...cafeListSelect, googleMapsUrl: true },
    });
    if (!cafe) throw new NotFoundException(`Cafe not found with slug: ${slug}`);
    return this.serializeCafeWithVotes(cafe, locale);
  }

  async findBySlug(slug: string, locale?: string, db: Prisma.TransactionClient = this.prisma) {
    const cafe = await db.cafe.findFirst({
      where: this.byPublicSlug(slug),
      include: { chain: cafeListSelect.chain, _count: cafeListSelect._count },
    });
    if (!cafe) throw new NotFoundException(`Cafe not found with slug: ${slug}`);
    return this.serializeCafeWithVotes(cafe, locale, db);
  }

  async findDetailCore(slug: string, locale?: string) {
    const fields = Object.fromEntries(
      Object.values(Prisma.CafeScalarFieldEnum)
        .filter((field) => !(field in detailMediaSelect))
        .map((field) => [field, true]),
    );
    const cafe = await this.prisma.cafe.findFirst({
      where: this.byPublicSlug(slug),
      select: { ...fields, id: true, chain: cafeListSelect.chain, _count: cafeListSelect._count },
    });
    if (!cafe) throw new NotFoundException(`Cafe not found with slug: ${slug}`);
    return this.serializeCafeWithVotes(cafe, locale);
  }

  async findDetailMedia(slug: string) {
    const cafe = await this.prisma.cafe.findFirst({
      where: this.byPublicSlug(slug),
      select: detailMediaSelect,
    });
    if (!cafe) throw new NotFoundException(`Cafe not found with slug: ${slug}`);
    return cafe;
  }

  async hasDetailOpen(identity: string, cafeId: string, limited: boolean) {
    const month = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
    }).format(new Date());
    return Boolean(
      await this.prisma.cafeDetailOpen.findFirst({
        where: { identity, cafeId, month, ...(limited && { free: true }) },
        select: { cafeId: true },
      }),
    );
  }

  private async serializeCafeWithVotes(
    cafe: { id: string },
    locale?: string,
    db?: Prisma.TransactionClient,
  ) {
    const { weeklyByCafe, totalByCafe } = await this.getVoteCountMaps([cafe.id], { db });
    return this.serializeListCafe(
      cafe,
      locale,
      weeklyByCafe.get(cafe.id) ?? 0,
      totalByCafe.get(cafe.id) ?? 0,
    );
  }

  private isUuid(value: string) {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
  }

  async findNearby(
    lat: number,
    lng: number,
    radiusKm: number = 2,
    distanceMode: DistanceMode = 'straight',
    locale?: string,
    filters: { search?: string; vibes?: string[]; purposes?: string[] } = {},
  ) {
    const radiusMeters = radiusKm * 1000;
    const conditions = [
      Prisma.sql`c.is_published = true`,
      Prisma.sql`c.is_hidden = false`,
      Prisma.sql`c.location IS NOT NULL`,
      Prisma.sql`ST_DWithin(c.location, ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography, ${radiusMeters})`,
    ];
    if (filters.search?.trim()) {
      const search = `%${filters.search.trim()}%`;
      conditions.push(
        Prisma.sql`(c.name ILIKE ${search} OR c.name_en ILIKE ${search} OR c.address ILIKE ${search} OR c.address_en ILIKE ${search})`,
      );
    }
    for (const [column, values] of [
      ['vibes', filters.vibes],
      ['purposes', filters.purposes],
    ] as const) {
      if (values?.length) {
        const array = Prisma.sql`ARRAY[${Prisma.join(values)}]::text[]`;
        conditions.push(
          Prisma.sql`(c.${Prisma.raw(column)} && ${array} OR c.${Prisma.raw(`${column}_en`)} && ${array})`,
        );
      }
    }

    const result = await this.prisma.$queryRaw<NearbyCafeRow[]>`
      SELECT
        c.id, c.name, c.name_en AS "nameEn", c.slug,
        c.address, c.address_en AS "addressEn",
        c.district, c.district_en AS "districtEn",
        c.opening_time AS "openingTime", c.closing_time AS "closingTime",
        c.price_min AS "priceMin", c.price_max AS "priceMax",
        c.one_liner AS "oneLiner", c.one_liner_en AS "oneLinerEn",
        c.parking_location AS "parkingLocation",
        c.parking_location_en AS "parkingLocationEn",
        c.vibes, c.vibes_en AS "vibesEn",
        c.purposes, c.purposes_en AS "purposesEn",
        c.amenities, c.amenities_en AS "amenitiesEn",
        c.tags, c.tags_en AS "tagsEn",
        c.cover_image AS "coverImage",
        c.cover_image_crop AS "coverImageCrop",
        ST_Y(c.location::geometry) AS lat,
        ST_X(c.location::geometry) AS lng,
        ROUND(
          (ST_Distance(
            c.location,
            ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography
          ) / 1000)::numeric,
          2
        ) AS distance_km
      FROM cafes c
      WHERE ${Prisma.join(conditions, ' AND ')}
      ORDER BY distance_km ASC
      LIMIT 20
    `;

    const straightResult = result.map((cafe) => ({
      ...serializeLocalizedCafe(cafe, locale),
      distanceMode: 'straight' as const,
      distance_mode: 'straight' as const,
    }));

    if (distanceMode !== 'route') return straightResult;

    const routes = await this.routeDistance.getDrivingDistances(
      { lat, lng },
      straightResult.map((cafe) => ({
        id: cafe.id,
        lat: Number(cafe.lat),
        lng: Number(cafe.lng),
      })),
    );

    if (!routes?.length) return straightResult;

    const routeById = new Map(routes.map((route) => [route.id, route]));
    return straightResult
      .map((cafe) => {
        const route = routeById.get(cafe.id);
        if (!route) return cafe;

        return {
          ...cafe,
          straight_distance_km: cafe.distance_km,
          distance_km: route.distanceKm,
          duration_min: route.durationMin,
          distanceMode: 'route' as const,
          distance_mode: 'route' as const,
        };
      })
      .sort((a, b) => Number(a.distance_km) - Number(b.distance_km));
  }

  async findNearbyDiscovery(filter: CafeFilterDto, user?: { id: string }) {
    if (filter.lat == null || filter.lng == null) {
      throw new Error('Nearby discovery requires lat and lng');
    }

    const page = filter.page ?? 1;
    const limit = filter.limit ?? 12;
    const where = discoveryWhere(filter);
    const [{ total }] = await this.prisma.$queryRaw<{ total: bigint }[]>`
      SELECT COUNT(*)::bigint AS total FROM cafes c WHERE ${where}
    `;
    const count = Number(total);
    const pageStart = (page - 1) * limit;
    const readableOnPage = Math.max(
      0,
      Math.min(readableCafeCount(pageStart, limit, user), count - pageStart),
    );
    const rows = readableOnPage
      ? await this.prisma.$queryRaw<any[]>(
          discoveryPageQuery(filter, where, pageStart, readableOnPage),
        )
      : [];
    const cafes = rows.map((cafe) =>
      this.serializeListCafe(
        cafe,
        filter.locale,
        Number(cafe.weeklyVoteCount ?? 0),
        Number(cafe.voteCount ?? 0),
      ),
    );
    const data = await this.enrichDiscoveryRoutes(cafes, filter);
    return cafePage(data, count, page, limit, user);
  }

  private async enrichDiscoveryRoutes(cafes: any[], filter: CafeFilterDto) {
    const straight = cafes.map((cafe) => ({
      ...cafe,
      distanceMode: 'straight' as const,
      distance_mode: 'straight' as const,
    }));
    if (filter.distanceMode !== 'route' || !straight.length) return straight;

    const routes = await this.routeDistance.getDrivingDistances(
      { lat: filter.lat!, lng: filter.lng! },
      straight.map((cafe) => ({ id: cafe.id, lat: Number(cafe.lat), lng: Number(cafe.lng) })),
    );
    if (!routes?.length) return straight;

    const routeById = new Map(routes.map((route) => [route.id, route]));
    // Keep the SQL-selected order; route distance only enriches the selected page.
    return straight.map((cafe) => {
      const route = routeById.get(cafe.id);
      return route
        ? {
            ...cafe,
            straight_distance_km: cafe.distance_km,
            distance_km: route.distanceKm,
            duration_min: route.durationMin,
            distanceMode: 'route' as const,
            distance_mode: 'route' as const,
          }
        : cafe;
    });
  }

  async getDistricts(locale?: string) {
    const result = await this.prisma.$queryRaw<{ district: string; districtEn: string | null }[]>`
      SELECT DISTINCT ON (district) district, district_en AS "districtEn"
      FROM cafes
      WHERE is_published AND NOT is_hidden AND district IS NOT NULL
      ORDER BY district ASC, (NULLIF(district_en, '') IS NULL) ASC, id ASC
    `;

    return result
      .map((district) => serializeLocalizedCafe(district, locale).district)
      .filter(Boolean);
  }

  async quizMatch(
    vibes: string[],
    purposes: string[],
    locale?: string,
    tags: string[] = [],
    limit?: string | number,
  ) {
    const parsedLimit = Number(limit);
    const normalizedLimit = Math.min(
      50,
      Math.max(1, Number.isFinite(parsedLimit) ? Math.trunc(parsedLimit) : 36),
    );
    const and: any[] = [];
    if (vibes?.length) {
      and.push({ OR: [{ vibes: { hasSome: vibes } }, { vibesEn: { hasSome: vibes } }] });
    }
    if (purposes?.length) {
      and.push({
        OR: [{ purposes: { hasSome: purposes } }, { purposesEn: { hasSome: purposes } }],
      });
    }
    if (tags?.length) {
      and.push({ OR: [{ tags: { hasSome: tags } }, { tagsEn: { hasSome: tags } }] });
    }

    const cafes = await this.prisma.cafe.findMany({
      where: {
        isPublished: true,
        isHidden: false,
        ...(and.length && { AND: and }),
      },
      take: normalizedLimit,
      orderBy: [{ isFeatured: 'desc' }, { featuredOrder: 'asc' }],
      select: {
        id: true,
        name: true,
        nameEn: true,
        slug: true,
        oneLiner: true,
        oneLinerEn: true,
        parkingLocation: true,
        parkingLocationEn: true,
        vibes: true,
        vibesEn: true,
        purposes: true,
        purposesEn: true,
        amenities: true,
        amenitiesEn: true,
        tags: true,
        tagsEn: true,
        coverImage: true,
        coverImageCrop: true,
        openingTime: true,
        closingTime: true,
        isFeatured: true,
        district: true,
        districtEn: true,
      },
    });

    return cafes.map((cafe) => serializeLocalizedCafe(cafe, locale));
  }
}

function normalizeSimilarTags(values: string[]) {
  return [...new Set(values.map((value) => value.trim().toLowerCase()).filter(Boolean))];
}

// ECMAScript trim whitespace. ICU lowercases Vietnamese and keeps its accents.
const similarTrimChars =
  '\u0009\u000a\u000b\u000c\u000d\u0020\u00a0\u1680' +
  '\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a' +
  '\u2028\u2029\u202f\u205f\u3000\ufeff';

function similarTagRatio(values: Prisma.Sql, source: string[]) {
  return Prisma.sql`(
    SELECT COALESCE(matched::float8 / NULLIF(cardinality(${source}::text[]) + size - matched, 0), 0)
    FROM (
      SELECT COUNT(*) AS size, COUNT(*) FILTER (WHERE tag = ANY(${source}::text[])) AS matched
      FROM (
        SELECT DISTINCT lower(btrim(value, ${similarTrimChars}) COLLATE "und-x-icu") AS tag
        FROM unnest(${values}) AS value
      ) normalized
      WHERE tag <> ''
    ) counts
  )`;
}

// ponytail: the guest cap is fixed. Make it configurable if discovery adds access tiers.
const GUEST_VISIBLE_CAFES = 15;

function readableCafeCount(offset: number, limit: number, user?: { id: string }) {
  return user ? limit : Math.min(limit, Math.max(0, GUEST_VISIBLE_CAFES - offset));
}

function cafePage<T>(data: T[], total: number, page: number, limit: number, user?: { id: string }) {
  const totalPages = Math.ceil(total / limit);
  const meta = { total, page, limit, totalPages };
  if (user) return { data, meta };

  const pageCapacity = Math.max(0, Math.min(limit, total - (page - 1) * limit));
  return {
    data,
    meta: {
      ...meta,
      discovery: {
        displayTotal: total,
        totalPages,
        teaserSlots: Math.max(0, pageCapacity - data.length),
        previewTotal: GUEST_VISIBLE_CAFES,
      },
    },
  };
}

function discoveryWhere(filter: CafeFilterDto) {
  const parts: Prisma.Sql[] = [
    Prisma.sql`c.is_published = true AND c.is_hidden = false`,
    Prisma.sql`c.location IS NOT NULL`,
  ];
  const radiusMeters = (filter.radius ?? 2) * 1000;
  parts.push(Prisma.sql`
    ST_DWithin(
      c.location,
      ST_SetSRID(ST_MakePoint(${filter.lng!}, ${filter.lat!}), 4326)::geography,
      ${radiusMeters}
    )
  `);
  addCafeListFilters(parts, filter);
  if (filter.openNow) {
    parts.push(Prisma.sql`
        c.opening_time IS NOT NULL AND c.closing_time IS NOT NULL AND (
        c.opening_time = c.closing_time OR
        (c.closing_time > c.opening_time AND timezone('Asia/Ho_Chi_Minh', NOW())::time BETWEEN c.opening_time AND c.closing_time) OR
        (c.closing_time <= c.opening_time AND (timezone('Asia/Ho_Chi_Minh', NOW())::time >= c.opening_time OR timezone('Asia/Ho_Chi_Minh', NOW())::time < c.closing_time))
      )
    `);
  }
  return Prisma.join(parts, ' AND ');
}

function selectedProvinces(filter: CafeFilterDto): string[] {
  const { provinceCode, provinceScopes, districtSlug, wardSlug, streetSlug } = filter;
  if (provinceCode && provinceScopes) throw new BadRequestException('Use provinceCode or provinceScopes.');
  const codes = provinceScopes?.split(',') ?? (provinceCode ? [provinceCode] : []);
  if (codes.some((code) => !provinceCodes.has(code))) throw new BadRequestException('Unknown province code.');
  if (!codes.length && (districtSlug || wardSlug || streetSlug)) {
    throw new BadRequestException('A province is required for district, ward or street filters.');
  }
  return codes;
}

function addCafeListFilters(parts: Prisma.Sql[], filter: CafeFilterDto) {
  const codes = selectedProvinces(filter);
  const { districtSlug, wardSlug, streetSlug } = filter;
  if (codes.length) parts.push(Prisma.sql`c.province_code IN (${Prisma.join(codes)})`);
  if (districtSlug) parts.push(Prisma.sql`c.district_slug = ${districtSlug}`);
  if (wardSlug) parts.push(Prisma.sql`c.ward_slug = ${wardSlug}`);
  if (streetSlug) parts.push(Prisma.sql`c.street_slug = ${streetSlug}`);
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
  if (filter.priceRange) {
    const price = discoveryPriceFilter(filter.priceRange);
    if (price !== Prisma.empty) parts.push(price);
  }
  if (filter.hours === 'open_at_7') parts.push(Prisma.sql`c.opening_time = TIME '07:00:00'`);
  if (filter.hours === 'open_24h') parts.push(Prisma.sql`c.opening_time = c.closing_time`);
}

function popularPageQuery(filter: CafeFilterDto, offset: number, limit: number) {
  const parts = [Prisma.sql`c.is_published = true AND c.is_hidden = false`];
  addCafeListFilters(parts, filter);
  if (filter.chainId) parts.push(Prisma.sql`c.chain_id = ${filter.chainId}::uuid`);
  if (filter.openNow) {
    const now = Prisma.sql`${getVietnamTimeAsDate().toISOString().slice(11, 19)}::time`;
    parts.push(Prisma.sql`(
      c.opening_time = c.closing_time
      OR (c.opening_time <= ${now} AND c.closing_time > ${now})
      OR (c.closing_time <= c.opening_time AND (c.opening_time <= ${now} OR c.closing_time > ${now}))
    )`);
  }

  const { start, end } = CafeVotesService.weekRange();
  const order = Prisma.sql`
    view_count DESC, weekly_vote_count DESC, vote_count DESC,
    COALESCE(is_featured, false) DESC, featured_order ASC NULLS LAST,
    saved_count DESC, created_at DESC, id ASC
  `;
  return Prisma.sql`
    WITH matched AS (
      SELECT c.id, c.view_count, c.is_featured, c.featured_order, c.created_at
      FROM cafes c
      WHERE ${Prisma.join(parts, ' AND ')}
    )
    SELECT totals.total, ranked.id, COALESCE(ranked.weekly_vote_count, 0) AS "weeklyVoteCount",
      COALESCE(ranked.vote_count, 0) AS "voteCount"
    FROM (SELECT COUNT(*)::int AS total FROM matched) totals
    LEFT JOIN (
      SELECT matched.*, votes.weekly_vote_count, votes.vote_count,
        (SELECT COUNT(*) FROM saved_cafes s WHERE s.cafe_id = matched.id) AS saved_count
      FROM matched
      CROSS JOIN LATERAL (
        SELECT COUNT(*)::int AS vote_count,
          (COUNT(*) FILTER (WHERE v.created_at >= ${start} AND v.created_at < ${end}))::int AS weekly_vote_count
        FROM cafe_votes v
        WHERE v.cafe_id = matched.id
      ) votes
      ORDER BY ${order}
      LIMIT ${limit} OFFSET ${offset}
    ) ranked ON true
    ORDER BY ${order}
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

function discoveryOrder(sort: CafeFilterDto['sort']) {
  if (sort === 'rating')
    return Prisma.sql`c.rating DESC NULLS LAST, c.is_featured DESC, c.featured_order ASC NULLS LAST, c.created_at DESC`;
  if (sort === 'newest') return Prisma.sql`c.created_at DESC`;
  return Prisma.sql`
    c.view_count DESC, "weeklyVoteCount" DESC, "voteCount" DESC,
    c.is_featured DESC, c.featured_order ASC NULLS LAST, "savedCount" DESC, c.created_at DESC
  `;
}

function discoveryPageQuery(
  filter: CafeFilterDto,
  where: Prisma.Sql,
  offset: number,
  limit: number,
) {
  const point = Prisma.sql`ST_SetSRID(ST_MakePoint(${filter.lng!}, ${filter.lat!}), 4326)::geography`;
  const weekStart = Prisma.sql`date_trunc('week', NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh') AT TIME ZONE 'Asia/Ho_Chi_Minh'`;
  return Prisma.sql`
    SELECT
      c.id, c.name, c.name_en AS "nameEn", c.slug, c.address, c.address_en AS "addressEn",
      c.province_code AS "provinceCode", c.district_slug AS "districtSlug",
      c.ward_slug AS "wardSlug", c.street_slug AS "streetSlug",
      c.district, c.district_en AS "districtEn", c.opening_time AS "openingTime", c.closing_time AS "closingTime",
      c.price_min AS "priceMin", c.price_max AS "priceMax", c.one_liner AS "oneLiner", c.one_liner_en AS "oneLinerEn",
      c.parking_location AS "parkingLocation", c.parking_location_en AS "parkingLocationEn",
      c.vibes, c.vibes_en AS "vibesEn", c.purposes, c.purposes_en AS "purposesEn", c.amenities, c.amenities_en AS "amenitiesEn",
      c.tags, c.tags_en AS "tagsEn", c.cover_image AS "coverImage", c.cover_image_crop AS "coverImageCrop",
      c.rating, c.is_featured AS "isFeatured",
      c.featured_order AS "featuredOrder", c.view_count AS "viewCount", c.created_at AS "createdAt", c.updated_at AS "updatedAt",
      ST_Y(c.location::geometry) AS lat, ST_X(c.location::geometry) AS lng,
      ROUND((ST_Distance(c.location, ${point}) / 1000)::numeric, 2) AS distance_km,
      (SELECT COUNT(*)::int FROM saved_cafes s WHERE s.cafe_id = c.id) AS "savedCount",
      (SELECT COUNT(*)::int FROM cafe_votes v WHERE v.cafe_id = c.id) AS "voteCount",
      (SELECT COUNT(*)::int FROM cafe_votes v WHERE v.cafe_id = c.id AND v.created_at >= ${weekStart}) AS "weeklyVoteCount"
    FROM cafes c
    WHERE ${where}
    ORDER BY ${discoveryOrder(filter.sort)}
    LIMIT ${limit} OFFSET ${offset}
  `;
}
