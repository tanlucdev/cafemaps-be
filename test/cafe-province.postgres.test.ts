import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { JwtService } from '@nestjs/jwt';
import { PrismaClient } from '@prisma/client';

const api = process.env.CAFE_PROVINCE_TEST_API_URL;
const database = process.env.CAFE_PROVINCE_TEST_DATABASE_URL;
const secret = process.env.CAFE_PROVINCE_TEST_JWT_SECRET;

test(
  'province API filters before pagination and keeps nullable admin writes',
  {
    skip: !api || !database || !secret,
    timeout: 30_000,
  },
  async () => {
    assert.equal(new URL(api).protocol, 'http:');
    assert.equal(new URL(api).hostname, '127.0.0.1');
    assert.equal(new URL(database).hostname, '127.0.0.1');
    assert.match(new URL(database).pathname, /^\/cafe_province_(test|rehearsal)$/);
    const prisma = new PrismaClient({ datasourceUrl: database });
    const run = `province-${randomUUID()}`;
    const email = `${run}@example.test`;
    const token = new JwtService({ secret });
    let authorization: string;

    async function request(route: string, status = 200, method = 'GET', body?: object) {
      const res = await fetch(api + route, {
        method,
        headers: {
          ...(route.startsWith('/admin/') && { Authorization: authorization }),
          ...(body && { 'Content-Type': 'application/json' }),
        },
        body: body && JSON.stringify(body),
      });
      const result = await res.json();
      assert.equal(res.status, status, `${method} ${route}: ${JSON.stringify(result)}`);
      return result;
    }

    async function create(label: string, provinceCode?: string, isPublished = true, hasPin = true) {
      return request('/admin/cafes', 201, 'POST', {
        name: `${run}-${label}`,
        slug: `${run}-${label}`,
        provinceCode,
        isPublished,
        ...(hasPin && { lat: 10.77, lng: 106.69 }),
      });
    }

    try {
      const admin = await prisma.user.create({ data: { email, role: 'ADMIN' } });
      authorization = `Bearer ${token.sign({ sub: admin.id, role: admin.role })}`;
      assert.deepEqual(
        (await request('/cafes/provinces')).map(({ code }) => code),
        ['79', '01', '48'],
      );
      const hanoi = await create('hanoi', '01');
      const hanoi2 = await create('hanoi-two', '01');
      const danang = await create('danang', '48');
      const hcm = await create('hcm', '79');
      const unassigned = await create('unassigned');
      const unassignedWithoutPin = await create('unassigned-no-pin', undefined, true, false);
      const draft = await create('draft', '01', false);
      const hidden = await create('hidden', '01');
      await prisma.cafe.update({ where: { id: hidden.id }, data: { isHidden: true } });
      await create('unassigned-draft', undefined, false);
      const hiddenUnassigned = await create('unassigned-hidden');
      await prisma.cafe.update({ where: { id: hiddenUnassigned.id }, data: { isHidden: true } });

      const areas = {
        '01': `${run}-ba-dinh`,
        '48': `${run}-hai-chau`,
        '79': `${run}-district-one`,
      };
      for (const [cafe, district] of [
        [hanoi, areas['01']],
        [hanoi2, areas['01']],
        [danang, areas['48']],
        [hcm, areas['79']],
        [unassigned, `${run}-unassigned`],
        [draft, `${run}-draft`],
        [hidden, `${run}-hidden`],
      ] as const) {
        await prisma.cafe.update({ where: { id: cafe.id }, data: { district } });
      }
      for (const [code, district] of Object.entries(areas)) {
        const catalog: string[] = await request(`/cafes/districts?provinceCode=${code}`);
        assert.deepEqual(
          catalog.filter((value) => value.startsWith(run)),
          [district],
        );
        const scoped = await request(`/cafes?provinceCode=${code}&districts=${district}`);
        assert.equal(scoped.meta.total, code === '01' ? 2 : 1);
      }
      const allDistricts: string[] = await request('/cafes/districts');
      assert.deepEqual(
        allDistricts.filter((value) => value.startsWith(run)).sort(),
        [...Object.values(areas), `${run}-unassigned`].sort(),
      );
      for (const invalid of ['00', '01,48', '', '01&provinceCode=48']) {
        await request(`/cafes/districts?provinceCode=${invalid}`, 400);
      }

      const query = `search=${run}&limit=1`;
      const hanoiIds = [hanoi.id, hanoi2.id].sort();
      for (const sort of ['popular', 'rating', 'newest']) {
        const first = await request(`/cafes?${query}&sort=${sort}&provinceCode=01`);
        const next = await request(`/cafes?${query}&sort=${sort}&provinceCode=01&page=2`);
        assert.equal(first.meta.total, 2);
        assert.equal(next.meta.totalPages, 2);
        assert.deepEqual([first.data[0].id, next.data[0].id].sort(), hanoiIds);
      }
      const publicWithPins = [hanoi.id, hanoi2.id, danang.id, hcm.id, unassigned.id].sort();
      assert.equal((await request(`/cafes?${query}`)).meta.total, 6);
      for (const sort of ['popular', 'rating', 'newest']) {
        const allCities = await request(`/cafes?search=${run}&limit=10&sort=${sort}`);
        assert.deepEqual(
          allCities.data.map(({ id }) => id).sort(),
          [...publicWithPins, unassignedWithoutPin.id].sort(),
        );
        const hcmOnly = await request(`/cafes?${query}&sort=${sort}&provinceCode=79`);
        assert.equal(hcmOnly.meta.total, 1);
        assert.equal(hcmOnly.data[0].id, hcm.id);
      }
      assert.equal((await request(`/cafes?${query}&provinceCode=48`)).data[0].id, danang.id);

      const adminPage = await request(`/admin/cafes?${query}&provinceCode=01`);
      assert.equal(adminPage.meta.total, 3);
      assert.equal(adminPage.data[0].provinceCode, '01');
      const adminAll = await request(`/admin/cafes?search=${run}&limit=10`);
      assert.ok(
        adminAll.data.some(({ id, provinceCode }) => id === unassigned.id && provinceCode === null),
      );
      assert.ok(adminAll.data.some(({ id }) => id === draft.id));

      const viewport = `/cafes/map?${query}&west=106&south=10&east=107&north=11`;
      const pinPage = await request(`${viewport}&provinceCode=01`);
      assert.equal(pinPage.nextCursor, hanoiIds[0]);
      const pinNext = await request(`${viewport}&provinceCode=01&cursor=${pinPage.nextCursor}`);
      assert.deepEqual([pinPage.data[0].id, pinNext.data[0].id], hanoiIds);
      assert.equal(pinNext.nextCursor, null);
      const allPins = await request(viewport.replace('limit=1', 'limit=10'));
      assert.deepEqual(allPins.data.map(({ id }) => id).sort(), publicWithPins);
      const hcmPins = await request(`${viewport}&provinceCode=79`);
      assert.deepEqual(
        hcmPins.data.map(({ id }) => id),
        [hcm.id],
      );

      const nearbyAll = await request(
        `/cafes/nearby/discovery?search=${run}&limit=10&lat=10.77&lng=106.69&distanceMode=straight`,
      );
      assert.deepEqual(nearbyAll.data.map(({ id }) => id).sort(), publicWithPins);

      const nearby = await request(
        `/cafes/nearby/discovery?${query}&lat=10.77&lng=106.69&distanceMode=straight&provinceCode=01`,
      );
      assert.equal(nearby.meta.total, 2);
      assert.ok(hanoiIds.includes(nearby.data[0].id));

      for (const route of [`/cafes?${query}`, viewport, `/admin/cafes?${query}`]) {
        for (const invalid of ['00', '01,48', '', '01&provinceCode=48']) {
          await request(`${route}&provinceCode=${invalid}`, 400);
        }
      }
      await request('/admin/cafes', 400, 'POST', { name: run, provinceCode: 79 });
      const detail = `/admin/cafes/${hanoi.id}`;
      assert.equal(
        (await request(detail, 200, 'PATCH', { address: 'Updated' })).provinceCode,
        '01',
      );
      await request(detail, 400, 'PATCH', { provinceCode: 79 });
      // The single-province API leaves child geography fields to the geography API.
      await request(detail, 400, 'PATCH', { provinceCode: '79', wardSlug: null });
      assert.equal(
        (await request(detail, 200, 'PATCH', { provinceCode: '48' })).provinceCode,
        '48',
      );
      assert.equal(
        (await request(detail, 200, 'PATCH', { provinceCode: null })).provinceCode,
        null,
      );
      assert.equal((await request(detail)).provinceCode, null);
    } finally {
      try {
        await prisma.cafe.deleteMany({ where: { slug: { startsWith: run } } });
        await prisma.user.deleteMany({ where: { email } });
      } finally {
        await prisma.$disconnect();
      }
    }
  },
);
