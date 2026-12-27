import 'dotenv/config';
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

const api = process.env.CAFE_AMENITY_TEST_API_URL;

test(
  'required amenities agree with real database rows across counts, sorts, nearby and map',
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
          amenities: string[];
          amenities_en: string[];
          lat: number | null;
          lng: number | null;
          meters: number | null;
        }[]
      >`
      SELECT id, amenities, amenities_en, ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng,
        ST_Distance(location, ST_SetSRID(ST_MakePoint(106.7, 10.77), 4326)::geography) AS meters
      FROM cafes WHERE is_published = true AND is_hidden = false
    `;
      // Independent oracle: known explicit labels, with no substring inference.
      const wifi = ['wifi', 'wi-fi', 'wi fi'];
      const outlets = ['ổ cắm', 'ổ cắm điện', 'power outlets', 'power outlet', 'outlets'];
      const negatives = [
        'không wifi',
        'no wifi',
        'không có wifi',
        'no wi-fi',
        'không có ổ cắm',
        'không ổ cắm',
        'no power outlets',
        'no outlets',
      ];
      const matching = rows.filter((row) => {
        const values = [...(row.amenities ?? []), ...(row.amenities_en ?? [])].map((value) =>
          value.trim().toLowerCase(),
        );
        return (
          values.some((value) => wifi.includes(value)) &&
          values.some((value) => outlets.includes(value)) &&
          !values.some((value) => negatives.includes(value))
        );
      });
      assert.ok(matching.length > 0);
      const ids = new Set(matching.map((row) => row.id));
      async function get(path: string) {
        const response = await fetch(api + path, { signal: AbortSignal.timeout(10_000) });
        const body = (await response.json()) as any;
        assert.equal(response.status, 200, JSON.stringify(body));
        return body;
      }
      for (const sort of ['popular', 'rating', 'newest']) {
        const page = await get(`/cafes?amenities=wifi,power_outlets&sort=${sort}&limit=9`);
        assert.equal(page.meta.total, matching.length, sort);
        assert.ok(page.data.every((row: { id: string }) => ids.has(row.id)));
        const second = await get(`/cafes?amenities=wifi,power_outlets&sort=${sort}&limit=9&page=2`);
        assert.equal(second.meta.total, matching.length);
        assert.ok(second.data.every((row: { id: string }) => ids.has(row.id)));
      }
      const preview = await get('/cafes?amenities=wifi,power_outlets&limit=1');
      assert.equal(preview.meta.total, matching.length);
      const nearby = await get(
        '/cafes/nearby/discovery?amenities=wifi,power_outlets&lat=10.77&lng=106.7&radius=2&distanceMode=straight&limit=9',
      );
      assert.equal(
        nearby.meta.total,
        matching.filter((row) => row.meters != null && row.meters <= 2000).length,
      );
      assert.ok(nearby.data.every((row: { id: string }) => ids.has(row.id)));
      const mapIds = new Set<string>();
      let cursor = '';
      do {
        const result = await get(
          `/cafes/map?amenities=wifi,power_outlets&west=106&south=10&east=108&north=12&limit=200${cursor ? `&cursor=${cursor}` : ''}`,
        );
        for (const row of result.data) {
          assert.ok(ids.has(row.id));
          mapIds.add(row.id);
        }
        cursor = result.nextCursor;
      } while (cursor);
      const expectedMapIds = matching
        .filter(
          (row) =>
            row.lng != null &&
            row.lat != null &&
            row.lng >= 106 &&
            row.lng <= 108 &&
            row.lat >= 10 &&
            row.lat <= 12,
        )
        .map((row) => row.id);
      assert.deepEqual([...mapIds].sort(), expectedMapIds.sort());
      console.log(
        JSON.stringify({
          public: rows.length,
          wifiAndOutlets: matching.length,
          nearby: nearby.meta.total,
          mapPins: mapIds.size,
        }),
      );
    } finally {
      await prisma.$disconnect();
    }
  },
);
