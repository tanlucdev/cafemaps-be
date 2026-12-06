import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { ValidationPipe } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { AdminCafesService } from '../src/admin/cafes/admin-cafes.service';
import { CreateCafeDto } from '../src/admin/cafes/dto/create-cafe.dto';
import { UpdateCafeDto } from '../src/admin/cafes/dto/update-cafe.dto';
import { CafesService } from '../src/cafes/cafes.service';

const url = process.env.CAFE_LOCATION_TEST_DATABASE_URL;
const pipe = new ValidationPipe({
  transform: true,
  whitelist: true,
  forbidNonWhitelisted: true,
  transformOptions: { enableImplicitConversion: true },
});
const createBody = { type: 'body', metatype: CreateCafeDto } as const;

test('admin geography validates the original JSON types and optional values', async () => {
  const valid = { name: 'QA', provinceCode: '01', districtSlug: 'cau-giay', wardSlug: null };
  assert.deepEqual({ ...(await pipe.transform(valid, createBody)) }, valid);
  for (const invalid of [
    { provinceCode: 48 },
    { provinceCode: '00' },
    { districtSlug: 123 },
    { districtSlug: 'Cầu Giấy' },
    { wardSlug: 'a'.repeat(121) },
    { streetSlug: 'a'.repeat(161) },
    { streetSlug: ['tran-thai-tong'] },
  ]) {
    await assert.rejects(pipe.transform({ name: 'QA', ...invalid }, createBody), { status: 400 });
  }
});

test('admin geography writes and public pagination use the same persisted fields', { skip: !url }, async () => {
  const prisma = new PrismaClient({ datasourceUrl: url });
  const rollback = new Error('Rollback test data');
  try {
    await assert.rejects(prisma.$transaction(async (tx) => {
      const admin = new AdminCafesService(tx as any, {} as any, { trigger: async () => {} } as any);
      const cafes = new CafesService(tx as any, {} as any);
      const name = `location-test-${randomUUID()}`;
      const body = { name, address: '12 Trần Thái Tông, Hà Nội', isPublished: false,
        provinceCode: '01', districtSlug: 'cau-giay', streetSlug: 'tran-thai-tong' };
      const dto = await pipe.transform(body, createBody);
      const cafe = await admin.createCafe(dto);
      const patch = await pipe.transform({ wardSlug: 'dich-vong' }, { type: 'body', metatype: UpdateCafeDto });
      await admin.updateCafe(cafe.id, patch);
      const read = await admin.getCafe(cafe.id);
      assert.equal(read.id, cafe.id);
      assert.equal(read.isPublished, false);
      assert.equal(read.provinceCode, '01');
      assert.equal(read.districtSlug, 'cau-giay');
      assert.equal(read.wardSlug, 'dich-vong');
      assert.equal(read.streetSlug, 'tran-thai-tong');
      assert.equal((await cafes.findAll({ search: name, provinceCode: '01' })).meta.total, 0);

      await admin.updateCafe(cafe.id, { isPublished: true });
      for (const sort of ['popular', 'newest'] as const) {
        const filter = { sort, search: name, wardSlug: 'dich-vong', streetSlug: 'tran-thai-tong' };
        const page = await cafes.findAll({ ...filter, provinceCode: '01' });
        assert.equal(page.meta.total, 1);
        assert.equal(page.data[0].id, cafe.id);
        assert.equal((await cafes.findAll({ ...filter, provinceCode: '48' })).meta.total, 0);
      }
      throw rollback;
    }), (error) => error === rollback);
  } finally {
    await prisma.$disconnect();
  }
});
