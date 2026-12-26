import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { foldPlace } from './ai-search-location';

type Coordinate = [number, number];
type StreetMatch = {
  category?: string;
  name?: string;
  geojson?: { type?: string; coordinates?: unknown };
};
const normalizeStreet = (value: string) =>
  foldPlace(value)
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\bthang 8\b/g, 'thang tam');
const pending = new Map<string, Promise<string | null>>();
const provider = 'nominatim';
type CacheEntry = { geometry: string | null };

function isCoordinate(value: unknown): value is Coordinate {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    Number.isFinite(value[0]) &&
    Math.abs(value[0]) <= 180 &&
    Number.isFinite(value[1]) &&
    Math.abs(value[1]) <= 90
  );
}

export async function lookupStreet(db: PrismaClient, place: string): Promise<string | null> {
  const endpoint = process.env.CAFE_AI_NOMINATIM_SEARCH_URL;
  if (!endpoint) return null;
  const street = normalizeStreet(place);
  const key = JSON.stringify([endpoint, 'hcmc-central-v1', street]);
  const existing = pending.get(key);
  if (existing) return existing;
  const lookup = readOrLookup(db, endpoint, key, place, street)
    .catch(() => null)
    .finally(() => pending.delete(key));
  pending.set(key, lookup);
  return lookup;
}

async function readCache(db: PrismaClient, key: string) {
  const [entry] = await db.$queryRaw<CacheEntry[]>`
    SELECT geometry FROM cafe_street_cache WHERE key = ${key} AND expires_at > now()
  `;
  return entry;
}

async function readOrLookup(
  db: PrismaClient,
  endpoint: string,
  key: string,
  place: string,
  street: string,
) {
  const cached = await readCache(db, key);
  if (cached) return cached.geometry;

  const lease = randomUUID();
  // Share one lease across instances. Expiry also releases the slot if its owner crashes.
  const [claim] = await db.$queryRaw<{ lease_id: string }[]>`
    INSERT INTO cafe_street_lookup_gate (provider, active_key, lease_id, available_at)
    VALUES (${provider}, ${key}, ${lease}::uuid, clock_timestamp() + interval '10 seconds')
    ON CONFLICT (provider) DO UPDATE
    SET active_key = EXCLUDED.active_key, lease_id = EXCLUDED.lease_id,
        available_at = clock_timestamp() + interval '10 seconds'
    WHERE cafe_street_lookup_gate.available_at <= clock_timestamp()
    RETURNING lease_id
  `;
  if (!claim) {
    const [gate] = await db.$queryRaw<{ active_key: string | null }[]>`
      SELECT active_key FROM cafe_street_lookup_gate WHERE provider = ${provider}
    `;
    if (gate?.active_key === key) {
      // ponytail: bounded polling for the same street. Switch to notifications if polling adds DB load.
      for (let attempt = 0; attempt < 4; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 450));
        const shared = await readCache(db, key);
        if (shared) return shared.geometry;
      }
    }
    return (await readCache(db, key))?.geometry ?? null;
  }

  let providerFailed = false;
  try {
    const shared = await readCache(db, key);
    if (shared) return shared.geometry;
    const lookupName = street === 'cach mang thang tam' ? 'Cách Mạng Tháng Tám' : place;
    const geometry = await fetchStreet(endpoint, lookupName, street).catch((error: unknown) => {
      providerFailed = true;
      throw error;
    });
    const ttlSeconds = geometry === null ? 900 : 86_400;
    await db.$executeRaw`
      INSERT INTO cafe_street_cache (key, geometry, expires_at)
      SELECT ${key}, ${geometry}::text, now() + ${ttlSeconds} * interval '1 second'
      FROM cafe_street_lookup_gate WHERE provider = ${provider} AND lease_id = ${lease}::uuid
      ON CONFLICT (key) DO UPDATE SET geometry = EXCLUDED.geometry, expires_at = EXCLUDED.expires_at
    `;
    // Bound accumulated entries without a background job.
    await db.$executeRaw`
      DELETE FROM cafe_street_cache WHERE key IN (
        SELECT key FROM cafe_street_cache WHERE expires_at <= now() ORDER BY expires_at LIMIT 50
      )
    `;
    return geometry;
  } finally {
    await db.$executeRaw`
      UPDATE cafe_street_lookup_gate SET active_key = NULL,
        available_at = clock_timestamp() + ${providerFailed ? 60_000 : 1100} * interval '1 millisecond'
      WHERE provider = ${provider} AND lease_id = ${lease}::uuid
    `;
  }
}

async function fetchStreet(endpoint: string, place: string, street: string) {
  const url = new URL(endpoint);
  url.search = new URLSearchParams({
    street: place,
    format: 'jsonv2',
    countrycodes: 'vn',
    viewbox: '106.55,10.93,106.90,10.58',
    bounded: '1',
    polygon_geojson: '1',
    limit: '20',
  }).toString();
  const response = await fetch(url, {
    headers: { 'User-Agent': 'CafeMaps (https://cafemaps.net)' },
    redirect: 'error',
    signal: AbortSignal.timeout(1800),
  });
  if (!response.ok) throw new Error(`Street lookup returned ${response.status}`);
  const matches = (await response.json()) as StreetMatch[];
  const coordinates = matches.flatMap(({ category, name, geojson }) => {
    if (category !== 'highway' || typeof name !== 'string' || normalizeStreet(name) !== street)
      return [];
    const points = geojson?.coordinates;
    return geojson?.type === 'LineString' &&
      Array.isArray(points) &&
      points.length >= 2 &&
      points.length <= 2000 &&
      points.every(isCoordinate)
      ? [points]
      : [];
  });
  return coordinates.length ? JSON.stringify({ type: 'MultiLineString', coordinates }) : null;
}
