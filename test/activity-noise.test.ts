import 'dotenv/config';
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { PrismaClient } from '@prisma/client';
import { CafeFilterDto } from '../src/cafes/dto/cafe-filter.dto';
import { CafeMapDto } from '../src/cafes/dto/cafe-map.dto';

test('activity and noise DTOs accept supported keys and reject unknown keys', () => {
  for (const hours of ['open_at_7', 'open_after_22', 'open_24h', 'from_7']) {
    const dto = plainToInstance(CafeFilterDto, { hours, noiseLevel: 'moderate' });
    assert.deepEqual(validateSync(dto), []);
    if (hours === 'from_7') assert.equal(dto.hours, 'open_at_7');
  }
  assert.ok(validateSync(plainToInstance(CafeFilterDto, { noiseLevel: 'unknown' })).length);
  assert.ok(validateSync(plainToInstance(CafeFilterDto, { hours: 'unknown' })).length);
  assert.deepEqual(
    validateSync(
      plainToInstance(CafeMapDto, {
        noiseLevel: 'quiet',
        hours: 'open_after_22',
        west: '106',
        south: '10',
        east: '108',
        north: '12',
      }),
    ),
    [],
  );
});

const api = process.env.CAFE_ACTIVITY_TEST_API_URL;
test(
  'activity and explicit noise filters agree with read-only database across sorts, preview, nearby and map',
  { skip: !api },
  async () => {
    assert.equal(new URL(api!).hostname, '127.0.0.1');
    assert.equal(new URL(process.env.DATABASE_URL!).hostname, '127.0.0.1');
    const prisma = new PrismaClient();
    try {
      const [setting] = await prisma.$queryRaw<
        { read_only: string }[]
      >`SELECT current_setting('default_transaction_read_only') AS read_only`;
      assert.equal(setting.read_only, 'on');
      const rows = await prisma.$queryRaw<
        {
          id: string;
          opens: string | null;
          closes: string | null;
          vibes: string[];
          vibes_en: string[];
          lat: number | null;
          lng: number | null;
          meters: number | null;
        }[]
      >`SELECT id, opening_time::text AS opens, closing_time::text AS closes, vibes, vibes_en,
      ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng,
      ST_Distance(location, ST_SetSRID(ST_MakePoint(106.7,10.77),4326)::geography) AS meters
      FROM cafes WHERE is_published=true AND is_hidden=false`;
      const seconds = (time: string) =>
        time.split(':').reduce((total, part) => total * 60 + Number(part), 0);
      const cases = [
        { hours: 'open_at_7' },
        { hours: 'open_after_22' },
        { hours: 'open_24h' },
        { noiseLevel: 'quiet' },
        { noiseLevel: 'moderate' },
        { noiseLevel: 'lively' },
        { noiseLevel: 'quiet', hours: 'open_after_22' },
      ];
      async function get(path: string) {
        const response = await fetch(api + path, { signal: AbortSignal.timeout(15_000) });
        const body = (await response.json()) as any;
        assert.equal(response.status, 200, JSON.stringify(body));
        return body;
      }
      for (const filter of cases) {
        const expected = rows.filter((row) => {
          if (filter.hours) {
            if (row.opens == null || row.closes == null) return false;
            const start = seconds(row.opens),
              end = seconds(row.closes);
            const fullDay = start === end;
            if (filter.hours === 'open_24h' && !fullDay) return false;
            if (filter.hours === 'open_after_22' && !fullDay && !(end > 79200 || end < start))
              return false;
            if (
              filter.hours === 'open_at_7' &&
              !fullDay &&
              !(end < start ? start <= 25200 || end > 25200 : start <= 25200 && end > 25200)
            )
              return false;
          }
          const labels = [...row.vibes, ...row.vibes_en].map((label) => label.toLowerCase());
          if (filter.noiseLevel === 'quiet')
            return labels.some((label) => ['yên tĩnh', 'quiet'].includes(label));
          if (filter.noiseLevel === 'moderate')
            return labels.some((label) => ['vừa phải', 'moderate'].includes(label));
          if (filter.noiseLevel === 'lively')
            return labels.some((label) => ['nhộn nhịp', 'sôi động', 'lively'].includes(label));
          return true;
        });
        const ids = new Set(expected.map((row) => row.id));
        const query = new URLSearchParams(filter as Record<string, string>).toString();
        for (const sort of ['popular', 'rating', 'newest']) {
          const result = await get(`/cafes?${query}&sort=${sort}&limit=1`);
          assert.equal(result.meta.total, expected.length, `${query} ${sort}`);
          assert.ok(result.data.every((row: { id: string }) => ids.has(row.id)));
        }
        const nearby = await get(
          `/cafes/nearby/discovery?${query}&lat=10.77&lng=106.7&radius=2&distanceMode=straight&limit=1`,
        );
        assert.equal(
          nearby.meta.total,
          expected.filter((row) => row.meters != null && row.meters <= 2000).length,
          `nearby ${query}`,
        );
        const mapIds = new Set<string>();
        let cursor = '';
        do {
          const pins = await get(
            `/cafes/map?${query}&west=106&south=10&east=108&north=12&limit=200${cursor ? `&cursor=${cursor}` : ''}`,
          );
          for (const row of pins.data) mapIds.add(row.id);
          cursor = pins.nextCursor ?? '';
        } while (cursor);
        const mapExpected = expected.filter(
          (row) =>
            row.lat != null &&
            row.lng != null &&
            row.lng >= 106 &&
            row.lng <= 108 &&
            row.lat >= 10 &&
            row.lat <= 12,
        );
        assert.deepEqual(
          [...mapIds].sort(),
          mapExpected.map((row) => row.id).sort(),
          `map ${query}`,
        );
        console.log(query, expected.length);
      }
    } finally {
      await prisma.$disconnect();
    }
  },
);
