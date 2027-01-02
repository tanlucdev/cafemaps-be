import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { Prisma, PrismaClient } from '@prisma/client';
import { addAmenityFilters } from '../src/cafes/amenity-filters';

test(
  'cat SQL handles nulls, legacy labels, negatives and pets',
  { skip: !process.env.CAT_TEST_DATABASE_URL },
  async () => {
    const url = new URL(process.env.CAT_TEST_DATABASE_URL!);
    assert.ok(['localhost', '127.0.0.1'].includes(url.hostname));
    const prisma = new PrismaClient({ datasources: { db: { url: url.toString() } } });
    try {
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`CREATE TEMP TABLE cat_filter_fixture (id int, amenities text[], amenities_en text[]) ON COMMIT DROP`;
        await tx.$executeRaw`INSERT INTO cat_filter_fixture VALUES
        (1, ARRAY['mèo'], NULL), (2, NULL, ARRAY['mèo']),
        (3, ARRAY['Có mèo'], ARRAY['No cats on site']),
        (4, ARRAY['Thú cưng'], ARRAY['Pet-friendly']),
        (5, NULL, NULL), (6, ARRAY[]::text[], ARRAY['Cats on site'])`;
        const parts: Prisma.Sql[] = [];
        addAmenityFilters(parts, ['has_cats']);
        const rows = await tx.$queryRaw<
          { id: number }[]
        >`SELECT c.id FROM cat_filter_fixture c WHERE ${Prisma.join(parts, ' AND ')} ORDER BY c.id`;
        assert.deepEqual(
          rows.map((row) => row.id),
          [1, 2, 6],
        );
      });
    } finally {
      await prisma.$disconnect();
    }
  },
);
