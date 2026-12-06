import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { AddressInfo } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { PrismaClient } from '@prisma/client';
import { CafesController } from '../src/cafes/cafes.controller';

const apiUrl = process.env.CAFE_DETAIL_TEST_API_URL;
const dbUrl = process.env.CAFE_DETAIL_TEST_DATABASE_URL;
const measureUrl = process.env.CAFE_DETAIL_TEST_MEASURE_URL;

test('monthly detail access through HTTP and PostgreSQL', { skip: !apiUrl || !dbUrl }, async () => {
  for (const url of [apiUrl!, dbUrl!, measureUrl ?? apiUrl!]) {
    assert(['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname));
  }
  const prisma = new PrismaClient({ datasourceUrl: dbUrl });
  const prefix = `detail-${randomUUID()}`;
  const password = 'test-local-only';
  const cafes: { id: string; slug: string }[] = [];
  const accounts: string[] = [];
  const browsers: string[] = [];

  function browser(base = apiUrl) {
    const cookies = new Map<string, string>();
    return {
      guestId: () => cookies.get('cafe-detail-guest'),
      get cookie() {
        return [...cookies].map(([key, value]) => `${key}=${value}`).join('; ');
      },
      async request(path: string, method = 'GET', body?: object) {
        const response = await fetch(`${base}${path}`, {
          method,
          headers: { Cookie: this.cookie, 'Content-Type': 'application/json' },
          body: body && JSON.stringify(body),
        });
        for (const header of response.headers.getSetCookie()) {
          const [, key, value] = /^([^=]+)=([^;]*)/.exec(header)!;
          if (value) cookies.set(key, value);
          else cookies.delete(key);
          if (key === 'cafe-detail-guest' && value) browsers.push(`guest:${value.split('.')[0]}`);
        }
        const payload = await response.json();
        return { response, payload };
      },
    };
  }

  type Browser = ReturnType<typeof browser>;
  const openPath = (index: number) => `/cafes/${cafes[index].slug}/detail-access`;
  const readPath = (index: number) => `/cafes/${cafes[index].slug}/detail`;
  const mediaPath = (index: number) => `${readPath(index)}/media`;
  const writePath = (index: number) => `/cafes/${cafes[index].slug}/detail-open`;

  async function checked(
    client: Browser,
    status: number,
    path: string,
    method = 'GET',
    body?: object,
  ) {
    const result = await client.request(path, method, body);
    assert.equal(
      result.response.status,
      status,
      `${method} ${path}: ${JSON.stringify(result.payload)}`,
    );
    return result;
  }

  async function quota(client: Browser) {
    const result = await checked(client, 200, '/cafes/detail-quota');
    assert.equal(result.response.headers.get('cache-control'), 'private, no-store');
    assert.match(result.response.headers.get('set-cookie') ?? '', /cafe-detail-read=.*HttpOnly/);
    const resetInVietnam = new Date(Date.parse(result.payload.resetAt) + 7 * 60 * 60 * 1000);
    assert.match(resetInVietnam.toISOString(), /-01T00:00:00.000Z$/);
    return result.payload;
  }

  async function open(client: Browser, index: number, status = 200) {
    const result = await checked(client, status, openPath(index), 'POST');
    assert.equal(result.response.headers.get('cache-control'), 'private, no-store');
    return result.payload;
  }

  async function register(client: Browser, name: string) {
    const email = `${prefix}-${name}@example.test`;
    const { payload } = await checked(client, 201, '/auth/register', 'POST', { email, password });
    accounts.push(payload.user.id);
    return { email, id: payload.user.id };
  }

  const free = (id: string) =>
    prisma.cafeDetailOpen.findMany({
      where: { identity: `user:${id}`, free: true },
    });

  try {
    for (let i = 0; i < 18; i++) {
      const cafe = await prisma.cafe.create({
        data: {
          slug: `${prefix}-${i}`,
          name: `${prefix} ${i}`,
          vibes: ['Cozy'],
          purposes: [],
          amenities: [],
          coverImage: 'https://example.test/cover.webp',
          description: 'Private detail',
          images: ['https://example.test/album.webp'],
          menuImages: ['https://example.test/menu.webp'],
        },
        select: { id: true, slug: true },
      });
      cafes.push(cafe);
    }

    const guest = browser();
    const accountBrowser = browser();
    const account = await register(accountBrowser, 'merge');
    assert.equal((await quota(guest)).remaining, 10);
    await checked(browser(), 428, readPath(0));
    const read = await checked(guest, 200, readPath(0));
    assert.equal(read.response.headers.get('cache-control'), 'private, no-store');
    assert.equal(read.payload.cafe.description, 'Private detail');
    assert.equal(read.payload.recordOpen, true);
    const core = await checked(guest, 200, `${readPath(0)}?projection=core`);
    assert.equal(core.payload.cafe.coverImage, 'https://example.test/cover.webp');
    assert.equal(core.payload.cafe.description, 'Private detail');
    for (const field of [
      'images',
      'imageOrientations',
      'imageSourceUsernames',
      'experienceUrls',
      'menuImage',
      'menuImages',
    ])
      assert.equal(field in core.payload.cafe, false);
    await checked(guest, 401, mediaPath(0));
    await checked(guest, 200, writePath(0), 'POST');
    const media = await checked(guest, 200, mediaPath(0));
    assert.equal(media.response.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(media.payload.media.images, ['https://example.test/album.webp']);
    assert.deepEqual(media.payload.media.menuImages, ['https://example.test/menu.webp']);
    await prisma.cafeDetailOpen.deleteMany({
      where: { cafeId: cafes[0].id, identity: browsers.at(-1) },
    });
    assert.equal(await prisma.cafeDetailOpen.count({ where: { identity: browsers.at(-1) } }), 0);
    const copiedGrant = guest.cookie.replace(/cafe-detail-guest=[^;]+; /, '');
    assert.equal(
      (await fetch(apiUrl + readPath(0), { headers: { Cookie: copiedGrant } })).status,
      428,
    );
    assert.equal(
      (await fetch(apiUrl + mediaPath(0), { headers: { Cookie: copiedGrant } })).status,
      428,
    );
    const badSignature = guest.cookie.replace(
      /(cafe-detail-read=[^.]+\.)(.)/,
      (_match, prefix, first) => prefix + (first === 'a' ? 'b' : 'a'),
    );
    assert.equal(
      (await fetch(apiUrl + readPath(0), { headers: { Cookie: badSignature } })).status,
      428,
    );

    // Put two test cafés at the same point. Only the visible one should be returned and counted.
    await prisma.$executeRaw`
      UPDATE cafes
      SET location = ST_SetSRID(ST_MakePoint(106.7, 10.77), 4326)::geography,
          is_hidden = id = ${cafes[1].id}::uuid
      WHERE id IN (${cafes[0].id}::uuid, ${cafes[1].id}::uuid)
    `;
    const { payload: nearby } = await checked(
      guest,
      200,
      `/cafes/nearby/discovery?lat=10.77&lng=106.7&search=${prefix}`,
    );
    assert.deepEqual(
      nearby.data.map(({ id }: { id: string }) => id),
      [cafes[0].id],
    );
    assert.equal(nearby.meta.total, 1);
    await prisma.cafe.update({ where: { id: cafes[1].id }, data: { isHidden: false } });

    for (const path of [
      `/cafes/${cafes[0].slug}`,
      `/cafes?search=${prefix}&page=2&limit=9`,
      `/cafes/${cafes[0].slug}/similar`,
      '/cafes/quiz-match?vibes=Cozy',
    ]) {
      const { response, payload } = await checked(guest, 200, path);
      assert.equal(response.headers.get('set-cookie'), null);
      assert.doesNotMatch(JSON.stringify(payload), /Private detail|album\.webp|menu\.webp/);
      if (path.startsWith('/cafes?')) assert.equal(payload.data.length, 6);
    }
    assert.equal((await free(account.id)).length, 0);

    const missing = await fetch(`${apiUrl}${openPath(0)}`, { method: 'POST' });
    assert.equal(missing.status, 428);
    assert.equal((await missing.json()).message, 'DETAIL_COOKIE_REQUIRED');
    for (let i = 8; i < 13; i++) await open(guest, i);
    assert.equal((await quota(guest)).remaining, 5);
    await open(accountBrowser, 0, 428);
    for (let i = 0; i < 8; i++) await open(accountBrowser, i);

    const guestCookie = guest.guestId();
    const guestOpen = await prisma.cafeDetailOpen.findFirstOrThrow({
      where: { identity: `guest:${guestCookie!.split('.')[0]}`, cafeId: cafes[8].id },
    });
    await prisma.cafeDetailOpen.create({
      data: { ...guestOpen, identity: `user:${account.id}`, free: false },
    });
    await checked(guest, 201, '/auth/login', 'POST', { email: account.email, password });
    assert.equal(guest.guestId(), guestCookie);
    await checked(guest, 428, readPath(8));
    const exhausted = await quota(guest);
    assert.equal(exhausted.remaining, 0);
    assert.equal(exhausted.openedCafeIds.length, 10);
    assert.equal((await checked(guest, 200, readPath(9))).payload.recordOpen, false);
    await checked(guest, 403, readPath(10));
    assert.deepEqual(
      new Set((await free(account.id)).map(({ cafeId }) => cafeId)),
      new Set(cafes.slice(0, 10).map(({ id }) => id)),
    );
    const detail = await open(guest, 9);
    assert.deepEqual(detail.images, ['https://example.test/album.webp']);
    assert.deepEqual(detail.menuImages, ['https://example.test/menu.webp']);
    assert.equal(detail.description, 'Private detail');
    for (let i = 10; i < 13; i++) {
      assert.equal((await open(guest, i, 403)).message, 'DETAIL_QUOTA_EXHAUSTED');
    }

    await prisma.cafeDetailEntitlement.create({
      data: { userId: account.id, expiresAt: new Date(Date.now() + 2500) },
    });
    const { payload: profile } = await checked(guest, 200, '/auth/me');
    assert.ok(profile.detailPassExpiresAt);
    const pass = await checked(guest, 200, readPath(10));
    assert.equal(pass.payload.recordOpen, false);
    assert.deepEqual((await checked(guest, 200, mediaPath(10))).payload.media.images, [
      'https://example.test/album.webp',
    ]);
    const passCookie = guest.cookie;
    await checked(guest, 201, '/auth/login', 'POST', { email: account.email, password });
    await checked(guest, 428, readPath(10));
    const { payload: renewed } = await checked(guest, 200, '/auth/me');
    assert.equal(renewed.detailPassExpiresAt, profile.detailPassExpiresAt);
    assert.notEqual(guest.cookie, passCookie);
    await open(guest, 10);
    await open(guest, 11);
    assert.equal((await free(account.id)).length, 10);
    await delay(Math.max(0, Date.parse(profile.detailPassExpiresAt) - Date.now() + 20));
    await checked(guest, 428, readPath(10));
    assert.equal((await quota(guest)).remaining, 0);
    await open(guest, 9);
    await open(guest, 10, 403);
    await checked(guest, 201, '/auth/logout', 'POST');
    assert.equal(guest.guestId(), guestCookie);
    assert.equal((await quota(guest)).status, 'login-required');
    assert.equal((await open(guest, 13, 401)).message, 'DETAIL_LOGIN_REQUIRED');
    await open(guest, 8, 401);

    const tab = browser();
    const racer = await register(tab, 'race');
    await open(tab, 0, 428);
    for (let i = 0; i < 8; i++) await open(tab, i);
    let committed: Promise<Response> | undefined;
    const proxy = createServer((_req, res) => {
      committed = fetch(`${apiUrl}${openPath(8)}`, {
        method: 'POST',
        headers: { Cookie: tab.cookie },
      });
      res.on('close', () => res.destroy());
    });
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
    try {
      await assert.rejects(
        fetch(`http://127.0.0.1:${(proxy.address() as AddressInfo).port}`, {
          signal: AbortSignal.timeout(400),
        }),
        { name: 'TimeoutError' },
      );
      assert.equal((await committed)?.status, 200);
      await open(tab, 8);
      assert.equal((await free(racer.id)).length, 9);
    } finally {
      proxy.closeAllConnections();
      await new Promise<void>((resolve) => proxy.close(() => resolve()));
    }

    assert.equal((await quota(tab)).remaining, 1);
    await checked(tab, 200, readPath(9));
    await checked(tab, 200, readPath(10));
    const competing = await Promise.all(
      [9, 10].map((i) => checked(tab, 200, writePath(i), 'POST')),
    );
    assert.deepEqual(competing.map(({ payload }) => payload.status).sort(), [
      'granted',
      'quota-exhausted',
    ]);
    const winning = competing.findIndex(({ payload }) => payload.status === 'granted') + 9;
    const retry = await checked(tab, 200, writePath(winning), 'POST');
    assert.equal(retry.payload.status, 'granted');
    assert.equal(retry.payload.quota.remaining, 0);
    const current = await free(racer.id);
    assert.equal(current.length, 10);
    const month = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
    }).format(new Date());
    assert.ok(current.every((row) => row.month === month));

    const old = '2020-01';
    await prisma.cafeDetailOpen.updateMany({
      where: { identity: `user:${racer.id}`, month },
      data: { month: old },
    });
    await prisma.cafeDetailBrowserMonth.updateMany({
      where: { browser: browsers.at(-1), month },
      data: { month: old },
    });
    const newMonth = await quota(tab);
    assert.equal(newMonth.remaining, 10);
    assert.deepEqual(newMonth.openedCafeIds, []);
    await open(tab, 13);
    assert.equal((await free(racer.id)).filter((row) => row.month === month).length, 1);
    await checked(tab, 201, '/auth/logout', 'POST');
    await open(tab, 14, 401);

    const rollover = browser();
    await open(rollover, 14, 428);
    await prisma.cafeDetailBrowserMonth.create({ data: { browser: browsers.at(-1)!, month: old } });
    await open(rollover, 14);
    for (let i = 0; i < 9; i++) await open(rollover, i);
    await open(rollover, 14);
    await open(rollover, 15, 401);

    if (measureUrl) {
      const observer = browser(measureUrl);
      assert.equal((await quota(observer)).status, 'measure');
      const measured = await register(observer, 'measure');
      assert.equal((await quota(observer)).status, 'measure');
      for (let i = 0; i < 12; i++) {
        await checked(observer, 200, readPath(i));
        assert.equal(
          (await checked(observer, 200, writePath(i), 'POST')).payload.status,
          'granted',
        );
      }
      await checked(observer, 200, writePath(11), 'POST');
      assert.equal((await free(measured.id)).length, 10);
      assert.equal(
        await prisma.cafeDetailOpen.count({ where: { identity: `user:${measured.id}` } }),
        12,
      );
      await checked(observer, 201, '/auth/logout', 'POST');
      await open(observer, 15);
    }
  } finally {
    await prisma.cafeDetailOpen.deleteMany({
      where: { cafeId: { in: cafes.map(({ id }) => id) } },
    });
    await prisma.cafeDetailBrowserMonth.deleteMany({ where: { browser: { in: browsers } } });
    await prisma.user.deleteMany({ where: { id: { in: accounts } } });
    await prisma.cafe.deleteMany({ where: { id: { in: cafes.map(({ id }) => id) } } });
    await prisma.$disconnect();
  }
});

test('detail media requires a subject-bound open or unlimited grant', async () => {
  let grant: any = { status: 'limited', expires: Date.now() + 10000 };
  let opened = false;
  const access = { readGrant: () => grant, readBrowser: () => 'guest:browser' };
  const cafes = {
    findPublicCafeId: async () => 'cafe-id',
    hasDetailOpen: async (identity: string, id: string, limited: boolean) => {
      assert.equal(identity, 'guest:browser');
      assert.equal(id, 'cafe-id');
      assert.equal(limited, true);
      return opened;
    },
    findDetailMedia: async () => ({ images: ['gallery'], menuImages: ['menu'] }),
  };
  const controller = new CafesController(access as any, cafes as any, null, null, null);
  const request = { headers: { cookie: '' } } as any;
  await assert.rejects(
    () => controller.readDetailMedia('slug', request),
    (error: any) => error.getStatus() === 401,
  );
  opened = true;
  assert.deepEqual(await controller.readDetailMedia('slug', request), {
    media: { images: ['gallery'], menuImages: ['menu'] },
  });
  grant = { status: 'unlimited' };
  opened = false;
  assert.deepEqual(await controller.readDetailMedia('slug', request), {
    media: { images: ['gallery'], menuImages: ['menu'] },
  });
});
