import { foldPlace } from './ai-search-location';

type Coordinate = [number, number];
type StreetMatch = { category?: string; name?: string; geojson?: { type?: string; coordinates?: unknown } };
const normalizeStreet = (value: string) =>
  foldPlace(value).trim().replace(/\s+/g, ' ').replace(/\bthang 8\b/g, 'thang tam');
const cached = new Map<string, { geometry: string | null; expires: number }>();
let pending: { key: string; result: Promise<string | null> } | undefined;
let nextRequest = 0;

function isCoordinate(value: unknown): value is Coordinate {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    Number.isFinite(value[0]) && Math.abs(value[0]) <= 180 &&
    Number.isFinite(value[1]) && Math.abs(value[1]) <= 90
  );
}

export async function lookupStreet(place: string): Promise<string | null> {
  const endpoint = process.env.CAFE_AI_NOMINATIM_SEARCH_URL;
  if (!endpoint) return null;
  const street = normalizeStreet(place);
  const key = JSON.stringify([endpoint, street]);
  const entry = cached.get(key);
  if (entry && entry.expires > Date.now()) return entry.geometry;
  if (pending?.key === key) return pending.result;
  // ponytail: one local beta process. Share the cache and rate limit before running multiple instances.
  if (pending || Date.now() < nextRequest) return null;
  nextRequest = Date.now() + 1100;
  const lookupName = street === 'cach mang thang tam' ? 'Cách Mạng Tháng Tám' : place;
  const result = fetchStreet(endpoint, lookupName, street)
    .then((geometry) => {
      if (cached.size >= 200) cached.delete(cached.keys().next().value!);
      cached.set(key, { geometry, expires: Date.now() + (geometry ? 86_400_000 : 900_000) });
      return geometry;
    })
    .catch(() => {
      nextRequest = Math.max(nextRequest, Date.now() + 60_000);
      return null;
    })
    .finally(() => { pending = undefined; });
  pending = { key, result };
  return result;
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
    headers: { 'User-Agent': 'CafeMaps beta (https://cafefinder.vn)' },
    redirect: 'error',
    signal: AbortSignal.timeout(1800),
  });
  if (!response.ok) throw new Error(`Street lookup returned ${response.status}`);
  const matches = (await response.json()) as StreetMatch[];
  const coordinates = matches.flatMap(({ category, name, geojson }) => {
    if (category !== 'highway' || typeof name !== 'string' || normalizeStreet(name) !== street)
      return [];
    const points = geojson?.coordinates;
    return geojson?.type === 'LineString' && Array.isArray(points) &&
      points.length >= 2 && points.length <= 2000 && points.every(isCoordinate)
      ? [points]
      : [];
  });
  return coordinates.length ? JSON.stringify({ type: 'MultiLineString', coordinates }) : null;
}
