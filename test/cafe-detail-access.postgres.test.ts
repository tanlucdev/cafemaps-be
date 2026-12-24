import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

const apiUrl = process.env.CAFE_DETAIL_TEST_API_URL;
const dbUrl = process.env.CAFE_DETAIL_TEST_DATABASE_URL;

test('public detail bypasses legacy quota and keeps Plus entitlements', { skip: !apiUrl || !dbUrl }, async () => {
  for (const url of [apiUrl!, dbUrl!]) {
    assert(['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname));
  }
  const prisma = new PrismaClient({ datasourceUrl: dbUrl });
  const prefix = `free-detail-${randomUUID()}`;
  const browser = `guest:${randomUUID()}`;
  const staleCookie = `cafe-detail-guest=${browser.slice(6)}.old; cafe-detail-read=stale`;
  const cafes: { id: string; slug: string }[] = [];
  const month = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
  }).format(new Date());
  let userId: string | undefined;

  async function request(path: string, method = 'GET', headers: Record<string, string> = {}, body?: object, expected = 200) {
    const response = await fetch(apiUrl + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...headers },
      body: body && JSON.stringify(body),
    });
    const payload = await response.json();
    assert.equal(response.status, expected, `${method} ${path}: ${JSON.stringify(payload)}`);
    if (expected === 200 && path.includes('/detail')) {
      assert.equal(response.headers.get('cache-control'), 'private, no-store');
      assert.equal(response.headers.get('set-cookie'), null);
    }
    return payload;
  }

  try {
    const { user, token } = await request('/auth/register', 'POST', {}, {
      email: `${prefix}@example.test`,
      password: 'local-test-only',
    }, 201);
    userId = user.id;
    const signedIn = { Authorization: `Bearer ${token}`, Cookie: staleCookie };
    const loggedOut = { Cookie: staleCookie };
    const images = ['https://example.test/gallery.webp'];
    const menuImages = ['https://example.test/menu.webp'];
    for (let index = 0; index < 14; index++) {
      cafes.push(await prisma.cafe.create({
        data: {
          slug: `${prefix}-${index}`,
          name: `${prefix}-${index}`,
          images,
          menuImages,
          isPublished: index !== 12,
          isHidden: index === 13,
        },
        select: { id: true, slug: true },
      }));
    }
    const opens = cafes.slice(0, 10).flatMap(({ id }) =>
      [`user:${userId}`, browser].map((identity) => ({ identity, month, cafeId: id, free: true, openedAt: new Date() })),
    );
    await prisma.cafeDetailOpen.createMany({ data: opens });
    await prisma.cafeDetailBrowserMonth.create({ data: { browser, month } });

    const cafePath = (index: number) => `/cafes/${cafes[index].slug}`;
    for (const headers of [{}, signedIn, loggedOut]) {
      const quota = await request('/cafes/detail-quota', 'GET', headers);
      assert.equal(quota.status, 'measure');
      assert.deepEqual(quota.openedCafeIds, []);
      for (let index = 0; index < 12; index++) {
        const { cafe, recordOpen } = await request(`${cafePath(index)}/detail`, 'GET', headers);
        assert.equal(cafe.slug, cafes[index].slug);
        assert.deepEqual(cafe.menuImages, menuImages);
        assert.equal(recordOpen, false);
      }
      const path = cafePath(11);
      const { cafe } = await request(`${path}/detail?projection=core`, 'GET', headers);
      assert.equal(cafe.id, cafes[11].id);
      assert.equal(cafe.menuImages, undefined);
      const { media } = await request(`${path}/detail/media`, 'GET', headers);
      assert.deepEqual(media.images, images);
      assert.deepEqual(media.menuImages, menuImages);
      assert.deepEqual(await request(`${path}/detail-open`, 'POST', headers), { status: 'granted', quota });
      assert.equal((await request(`${path}/detail-access`, 'POST', headers)).slug, cafes[11].slug);
    }
    assert.equal(await prisma.cafeDetailOpen.count({ where: { cafeId: { in: cafes.map(({ id }) => id) } } }), opens.length);
    for (const path of [cafePath(12), cafePath(13), `/cafes/${prefix}-missing`]) {
      await request(`${path}/detail`, 'GET', signedIn, undefined, 404);
      await request(`${path}/detail/media`, 'GET', {}, undefined, 404);
      await request(`${path}/detail-access`, 'POST', {}, undefined, 404);
      await request(`${path}/detail-open`, 'POST', {}, undefined, 404);
    }

    const expiresAt = new Date(Date.now() + 86_400_000);
    await prisma.cafeDetailEntitlement.create({ data: { userId: user.id, expiresAt } });
    const pass = await request('/cafes/detail-quota', 'GET', signedIn);
    assert.equal(pass.status, 'unlimited');
    assert.equal(pass.expiresAt, expiresAt.toISOString());
    assert.equal((await request('/auth/me', 'GET', signedIn)).detailPassExpiresAt, pass.expiresAt);
    assert.equal((await request('/cafes/detail-quota', 'GET', loggedOut)).status, 'measure');
    await prisma.cafeDetailEntitlement.update({ where: { userId: user.id }, data: { expiresAt: new Date(0) } });
    assert.equal((await request('/cafes/detail-quota', 'GET', signedIn)).status, 'measure');
    assert.equal((await request('/auth/me', 'GET', signedIn)).detailPassExpiresAt, null);
    await request(`${cafePath(11)}/detail/media`, 'GET', signedIn);
  } finally {
    await prisma.cafeDetailOpen.deleteMany({ where: { cafeId: { in: cafes.map(({ id }) => id) } } });
    await prisma.cafeDetailBrowserMonth.deleteMany({ where: { browser } });
    if (userId) {
      await prisma.cafeDetailEntitlement.deleteMany({ where: { userId } });
      await prisma.user.delete({ where: { id: userId } });
    }
    await prisma.cafe.deleteMany({ where: { id: { in: cafes.map(({ id }) => id) } } });
    await prisma.$disconnect();
  }
});
