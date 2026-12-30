import {
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { performance } from 'node:perf_hooks';
import { PrismaService } from '../../prisma/prisma.service';
import { serializeLocalizedCafe } from '../cafe.mapper';
import { cafeListSelect } from '../cafes.helpers';
import type { CafeAiSearchDto } from './cafe-ai-search.dto';
import { candidateQuery, cafeSearchWhere, Candidate, rankCafes } from './cafe-search.query';
import { CafeSearchCatalog } from './cafe-search-catalog';
import { catalogFilterIntent, interpretCafeQuery, InvalidCafeIntentError, purposeVi, vibeVi } from './ollama';
import { embedCafePreference } from './embeddings';
import { lookupStreet } from './street-geocoding';
import { syncCafeSearchEmbeddings } from './sync-embeddings';
import { referencedCafeId, selectCafeContext } from './chat-history';
import { canAnswerCoffeeChat, canSearchCafeCatalog, lacksChatData } from './chat-scope';
import { AiQuotaExhaustedError, getEmbeddingModel, isWorkersAi } from './inference';

function getPreviousCafeIds(context?: string): string[] {
  try {
    const ids: unknown = context ? JSON.parse(context).cafeIds : [];
    const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
    return Array.isArray(ids)
      ? ids.slice(0, 5).filter((id): id is string => typeof id === 'string' && uuid.test(id))
      : [];
  } catch {
    return [];
  }
}

function unknownReply(locale: CafeAiSearchDto['locale']) {
  return {
    status: 'chat' as const,
    message:
      locale === 'en'
        ? 'I don’t have enough information to answer that. If you’re asking about a cafe, tell me its name or neighborhood.'
        : 'Mình chưa có đủ thông tin để trả lời câu này. Nếu bạn đang hỏi về một quán, gửi mình tên quán hoặc khu vực nhé.',
  };
}

@Injectable()
export class CafeAiSearchService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CafeAiSearchService.name);
  private starts: number[] = [];
  private refreshTimer?: ReturnType<typeof setInterval>;
  private refresh?: Promise<void>;

  private readonly catalog: CafeSearchCatalog;

  constructor(private readonly prisma: PrismaService) {
    this.catalog = new CafeSearchCatalog(prisma);
  }

  onModuleInit() {
    if (process.env.CAFE_AI_SEARCH_ENABLED !== 'true') return;
    // ponytail: one hourly worker for the single-instance beta. Move it to a scheduled job when scaling out.
    const refresh = () => {
      if (this.refresh) return;
      this.refresh = syncCafeSearchEmbeddings(this.prisma, this.catalog)
        .catch(() => this.logger.warn('Cafe search index refresh failed'))
        .finally(() => {
          this.refresh = undefined;
        });
    };
    if (isWorkersAi()) refresh();
    this.refreshTimer = setInterval(refresh, 60 * 60 * 1000);
    this.refreshTimer.unref();
  }

  async onModuleDestroy() {
    clearInterval(this.refreshTimer);
    await this.refresh;
    await this.catalog.disconnect();
  }

  async search(dto: CafeAiSearchDto) {
    if (process.env.CAFE_AI_SEARCH_ENABLED !== 'true') throw new NotFoundException();

    // ponytail: one instance-wide request cap. Move to a shared per-client limiter before public rollout.
    const started = performance.now();
    this.starts = this.starts.filter((at) => started - at < 60_000);
    if (this.starts.length >= 60) {
      throw new HttpException('CAFE_AI_RATE_LIMIT', HttpStatus.TOO_MANY_REQUESTS);
    }
    this.starts.push(started);

    const context = selectCafeContext(dto.query, dto.context, dto.history);
    if (lacksChatData(dto.query, context)) return unknownReply(dto.locale);

    let usedFilterFallback = false;
    const intent = await interpretCafeQuery(dto.query, context, dto.locale, dto.history).catch(
      (error: unknown) => {
        const fallback = catalogFilterIntent(dto.query, context, true);
        if (fallback) {
          usedFilterFallback = true;
          return fallback;
        }
        if (error instanceof AiQuotaExhaustedError) {
          throw new HttpException('CAFE_AI_DAILY_QUOTA', HttpStatus.TOO_MANY_REQUESTS);
        }
        const reason = error instanceof Error ? error.name : 'unknown';
        this.logger.warn(`interpret failed (${reason}) after ${Math.round(performance.now() - started)}ms`);
        if (error instanceof InvalidCafeIntentError) return null;
        throw new ServiceUnavailableException('CAFE_AI_UNAVAILABLE');
      },
    );
    if (!intent) return { status: 'clarify' as const };
    const interpretMs = Math.round(performance.now() - started);
    if (intent.action === 'chat') {
      if (!canAnswerCoffeeChat(dto.query, context)) return unknownReply(dto.locale);
      this.logger.log(`chat total=${interpretMs}ms`);
      return { status: 'chat' as const, message: intent.answer! };
    }

    if (!intent.name && !canSearchCafeCatalog(dto.query, context))
      return unknownReply(dto.locale);

    const referencedId = intent.name ? referencedCafeId(dto.query, context, dto.history) : undefined;
    const previousCafeIds = referencedId ? [referencedId] : intent.previousOnly ? getPreviousCafeIds(context) : undefined;
    if (previousCafeIds?.length === 0) return unknownReply(dto.locale);

    if (intent.action === 'clarify' || (intent.action === 'count' && intent.preference)) {
      return unknownReply(dto.locale);
    }

    const radiusKm = intent.nearMe ? (dto.radiusKm ?? intent.radiusKm ?? 2) : null;
    if (radiusKm !== null && (dto.latitude === undefined || dto.longitude === undefined)) {
      return { status: 'needs_location' as const };
    }
    const nearby = radiusKm !== null ? { lat: dto.latitude!, lng: dto.longitude!, radiusKm } : null;
    const streetRadiusKm = intent.streetRadiusKm ?? null;
    const geometry = intent.place && streetRadiusKm !== null ? await lookupStreet(this.prisma, intent.place) : null;
    const streetNearby = geometry && streetRadiusKm !== null ? { geometry, radiusKm: streetRadiusKm } : null;
    const where = cafeSearchWhere({
      ...intent,
      name: referencedId ? null : intent.name,
      place: streetNearby ? null : intent.place,
      city: streetNearby ? null : intent.city,
      streetNearby,
      vibes: intent.vibes.map((value) => `${value}|${vibeVi[value]}`),
      purposes: intent.purposes.map((value) => `${value}|${purposeVi[value]}`),
      nearby,
      previousCafeIds,
    });
    const applied = {
      district: intent.district,
      name: intent.name,
      place: intent.place,
      city: intent.city,
      streetRadiusKm,
      streetLookup: streetNearby ? ('osm' as const) : streetRadiusKm !== null ? ('address' as const) : null,
      radiusKm,
      priceMin: intent.priceMin,
      priceMax: intent.priceMax,
      openNow: intent.openNow,
      requiresPowerOutlet: intent.requiresPowerOutlet === true,
      vibes: dto.locale === 'vi' ? intent.vibes.map((value) => vibeVi[value]) : intent.vibes,
      purposes:
        dto.locale === 'vi' ? intent.purposes.map((value) => purposeVi[value]) : intent.purposes,
      preference: intent.preference,
    };

    if (intent.action === 'count') {
      const [row] = await this.catalog.read(
        (db) => db.$queryRaw<{ total: number }[]>`
        SELECT COUNT(*)::int AS total FROM cafes c WHERE ${where}
      `,
      );
      this.logger.log(
        `count interpret=${interpretMs}ms total=${Math.round(performance.now() - started)}ms`,
      );
      return { status: 'count' as const, total: row.total, applied };
    }

    const preference = intent.preference;
    const retrievalStarted = performance.now();
    const results = this.catalog.read((db) =>
      db.$queryRaw<(Omit<Candidate, 'embedding'> & { source: string | null })[]>(
        candidateQuery(where, nearby, Boolean(preference), streetNearby),
      ),
    );
    const vector = preference && !referencedId ? embedCafePreference(preference).catch(() => null) : null;
    const [candidates, embedding] = await Promise.all([results, vector]);
    const index =
      embedding && candidates.length
        ? await this.prisma.cafeSearchEmbedding.findMany({
            where: { model: getEmbeddingModel(), cafeId: { in: candidates.map(({ id }) => id) } },
          })
        : [];
    const entries = new Map(index.map((entry) => [entry.cafeId, entry]));
    const ranked = rankCafes(
      candidates.map(({ source, ...candidate }) => {
        const entry = entries.get(candidate.id);
        return { ...candidate, embedding: entry?.source === source ? entry.embedding : null };
      }),
      embedding,
    );
    const mode = ranked.semantic ? 'hybrid' : preference || usedFilterFallback ? 'fallback' : 'filters';
    const retrievalMs = Math.round(performance.now() - retrievalStarted);

    const cards = ranked.candidates.length
      ? await this.catalog.read((db) =>
          db.cafe.findMany({
            where: {
              id: { in: ranked.candidates.map(({ id }) => id) },
              isPublished: true,
              isHidden: false,
            },
            select: cafeListSelect,
          }),
        )
      : [];
    const byId = new Map(cards.map((cafe) => [cafe.id, cafe]));
    const cafes = ranked.candidates.flatMap(({ id, distanceKm }) => {
      const card = byId.get(id);
      if (!card) return [];
      const { _count, ...cafe } = card;
      return [
        {
          ...serializeLocalizedCafe(cafe, dto.locale),
          savedCount: _count.savedCafes,
          distanceKm,
          distanceMode: distanceKm === null ? null : ('straight' as const),
        },
      ];
    });
    this.logger.log(
      `${mode} interpret=${interpretMs}ms retrieve=${retrievalMs}ms total=${Math.round(performance.now() - started)}ms`,
    );
    if (!cafes.length && intent.name) return unknownReply(dto.locale);
    return { status: 'results' as const, mode, applied, cafes };
  }
}
