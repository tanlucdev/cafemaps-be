import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';
import { PrismaClient } from '@prisma/client';

const api = process.env.MEETUP_TEST_API_URL;
const database = process.env.MEETUP_TEST_DATABASE_URL;
const secret = process.env.MEETUP_TEST_JWT_SECRET;

test(
  'egress-sensitive API contracts on PostgreSQL/PostGIS',
  { skip: !api || !database || !secret },
  async () => {
    for (const url of [api, database]) {
      if (url) assert(['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname));
    }
    const prisma = new PrismaClient({ datasourceUrl: database });
    const run = `egress-${randomUUID().slice(0, 8)}`;
    const district = `Quận ${run}`;
    const slug = (n: number) => `${run}-${n}`;
    const idPrefix = randomUUID().slice(0, 24);
    const id = (n: number) => idPrefix + String(n).padStart(12, '0');
    const date = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const startsAt = new Date(`${date}T12:00:00+07:00`);
    const endsAt = new Date(`${date}T14:00:00+07:00`);

    async function checked(
      route: string,
      options: {
        access?: string;
        status?: number;
        method?: string;
        payload?: object;
        cache?: string;
      } = {},
    ) {
      const { access, status = 200, method, payload, cache } = options;
      const res = await fetch(api + route, {
        method,
        headers: {
          ...(access ? { Authorization: `Bearer ${access}` } : {}),
          ...(payload ? { 'Content-Type': 'application/json' } : {}),
        },
        body: payload ? JSON.stringify(payload) : undefined,
      });
      const body = await res.json();
      assert.equal(res.status, status, `${route}: ${JSON.stringify(body)}`);
      if (cache) assert.equal(res.headers.get('cache-control'), cache);
      return body;
    }

    try {
      const chain = await prisma.chain.create({ data: { name: run, slug: run } });
      const [host, pending, accepted, admin] = await Promise.all(
        ['host', 'pending', 'accepted', 'admin'].map((label) =>
          prisma.user.create({
            data: {
              email: `${run}-${label}@example.test`,
              displayName: label,
              role: label === 'admin' ? 'ADMIN' : 'USER',
            },
          }),
        ),
      );
      const jwt = new JwtService({ secret });
      const token = jwt.sign({ sub: host.id, role: host.role });
      const otherToken = jwt.sign({ sub: pending.id, role: pending.role });
      const adminToken = jwt.sign({ sub: admin.id, role: admin.role });

      await prisma.cafe.createMany({
        data: Array.from({ length: 24 }, (_, index) => {
          const n = 24 - index;
          const common = {
            id: id(n),
            slug: slug(n),
            name: `QA Coffee ${slug(n)}`,
            nameEn: `QA Café ${slug(n)}`,
            district,
            createdAt: new Date(Date.UTC(2026, 0, n)),
            rating: '4.25',
            vibes: [`Yên tĩnh ${run}`],
            vibesEn: [] as string[],
            purposes: ['HỌC TẬP'],
            priceMin: 10_000,
            priceMax: 20_000,
            menuImage: 'https://example.test/menu',
            images: ['https://example.test/gallery'],
          };
          switch (n) {
            case 1:
              return {
                ...common,
                districtEn: '',
                vibesEn: [`ĐẸP ${run}`, 'Quiet'],
                purposesEn: ['Work'],
              };
            case 2:
              return {
                ...common,
                districtEn: `District ${run}`,
                chainId: chain.id,
                vibesEn: [' QUIET ', `\u00a0đẸp ${run}\ufeff`],
                purposesEn: [' work '],
              };
            case 3:
              return {
                ...common,
                districtEn: `Later ${run}`,
                chainId: chain.id,
                vibesEn: [`ĐẸP ${run}`, 'Quiet'],
                purposesEn: ['Work'],
              };
            case 4:
              return {
                ...common,
                vibes: [],
                vibesEn: [`ĐẸP ${run}`, 'Quiet', `YÊN TĨNH ${run}`],
                purposes: [' học tập '],
                purposesEn: ['Work'],
                priceMin: 20_000,
                priceMax: 30_000,
              };
            case 5:
              return { ...common, vibesEn: [`DEP ${run}`, 'Quiet'], purposesEn: ['Work'] };
            case 6:
              return {
                ...common,
                vibesEn: [`ĐẸP ${run}`, 'Quiet'],
                purposesEn: ['Work'],
                priceMin: null,
              };
            case 7:
              return { ...common, vibesEn: [`ĐẸP ${run}`, 'Quiet'], purposesEn: ['Study'] };
            case 8:
              return { ...common, vibes: [`yên tĩnh ${run}`], vibesEn: ['quiet', `đẹp ${run}`] };
            case 9:
              return { ...common, isHidden: true, vibesEn: [`ĐẸP ${run}`, 'Quiet'] };
            case 10:
              return { ...common, vibes: [' '], vibesEn: [] };
            case 11:
              return { ...common, vibes: [' '], vibesEn: [] };
            case 12:
              return { ...common, district: `Phường ${run}` };
            default:
              return common;
          }
        }),
      });
      await prisma.$executeRaw`
      UPDATE cafes SET location = ST_Project(
        ST_SetSRID(ST_MakePoint(106.7, 10.77), 4326)::geography,
        CASE id WHEN ${id(1)}::uuid THEN 1999 WHEN ${id(2)}::uuid THEN 1998 ELSE 2001 END,
        0
      ) WHERE id IN (${id(1)}::uuid, ${id(2)}::uuid, ${id(3)}::uuid, ${id(9)}::uuid)
    `;
      const hiddenDiscovery = await checked(
        `/cafes/nearby/discovery?lat=10.77&lng=106.7&radius=3&search=QA+Coffee+${slug(9)}`,
        { cache: 'private, no-store' },
      );
      assert.deepEqual(hiddenDiscovery.data, []);
      assert.equal(hiddenDiscovery.meta.total, 0);

      const meetup = (n: number, cafe: number | null, overrides: object = {}) => ({
        id: id(100 + n),
        cafeId: cafe ? id(cafe) : null,
        organizerId: host.id,
        purpose: 'LÀM VIỆC',
        title: `QA Coffee ${run}`,
        startsAt,
        endsAt,
        maxParticipants: 4,
        ...overrides,
      });
      await prisma.coffeeMeetup.createMany({
        data: [
          meetup(1, 1),
          meetup(2, 2),
          meetup(3, 3),
          meetup(4, 1, { status: 'full' }),
          meetup(5, 1, { purpose: 'study' }),
          meetup(6, 1, { isHidden: true }),
          meetup(7, null, { externalPlaceName: `QA Coffee ${run}` }),
          meetup(8, 1, {
            startsAt: new Date(startsAt.getTime() + 86_400_000),
            endsAt: new Date(endsAt.getTime() + 86_400_000),
          }),
          meetup(9, 2, {
            startsAt: new Date(startsAt.getTime() - 1000),
            title: 'Other meetup title',
          }),
          meetup(10, 1, { endsAt: new Date(0) }),
        ],
      });
      await prisma.coffeeMeetupRequest.createMany({
        data: [
          { meetupId: id(101), requesterId: pending.id, status: 'pending', message: 'Private' },
          { meetupId: id(101), requesterId: accepted.id, status: 'accepted' },
        ],
      });
      await prisma.cafeVote.createMany({
        data: [id(24), id(8), id(2)].map((cafeId) => ({ userId: host.id, cafeId })),
      });
      await prisma.savedCollection.createMany({
        data: [run, 'Diverse', 'dIVERSE', 'WORK'].map((name) => ({ userId: host.id, name })),
      });

      const similar = await checked(`/cafes/${slug(1)}/similar?locale=en`, { cache: 'no-store' });
      assert.deepEqual(
        similar.data.map(({ cafe }: any) => cafe.id),
        [2, 4, 6, 7].map(id),
      );
      assert(!('menuImage' in similar.data[0].cafe));
      assert(!('menuImages' in similar.data[0].cafe));
      assert.equal(similar.data[0].cafe.name, `QA Café ${slug(2)}`);
      assert.equal(similar.data[0].matchedVibe, 'quiet');
      assert.equal(similar.data[1].matchedVibe, `đẹp ${run}`);
      const vietnameseSimilar = await checked(`/cafes/${slug(1)}/similar?locale=vi`);
      assert.deepEqual(
        vietnameseSimilar.data.map(({ cafe }: any) => cafe.id),
        similar.data.map(({ cafe }: any) => cafe.id),
      );
      assert.equal(vietnameseSimilar.data[0].cafe.name, `QA Coffee ${slug(2)}`);
      assert.equal(vietnameseSimilar.data[0].matchedVibe, `yên tĩnh ${run}`);
      assert.equal(
        (await checked(`/cafes/${slug(10)}/similar?locale=en`)).data[0].matchedVibe,
        'similar atmosphere',
      );
      assert.equal(
        (await checked(`/cafes/${slug(10)}/similar`)).data[0].matchedVibe,
        'không gian tương đồng',
      );
      await checked(`/cafes/${run}-missing/similar`, { status: 404 });
      const districts = await checked('/cafes/districts', {
        cache: 'public, max-age=3600, stale-while-revalidate=7200',
      });
      assert.equal(districts.filter((name: string) => name === district).length, 1);
      const english = await checked('/cafes/districts?locale=en');
      assert(english.includes(`District ${run}`));
      assert(!english.includes(`Later ${run}`));
      assert(english.includes(`Phường ${run}`));
      const districtFilter = await checked(
        `/cafes?sort=newest&locale=en&district=${encodeURIComponent(`District ${run}`)}`,
      );
      assert.deepEqual(
        districtFilter.data.map((cafe: { id: string }) => cafe.id),
        [id(2)],
      );

      const nearby = new URLSearchParams({
        nearMe: 'true',
        lat: '10.77',
        lng: '106.7',
        radiusKm: '2',
        available: 'true',
        purpose: 'work',
        search: run,
        area: district,
        date,
        limit: '2',
      });
      const listing = `/coffee-meetups?${nearby}`;
      const first = await checked(listing);
      assert.deepEqual(
        first.data.map(({ id, distanceKm }: any) => [id, distanceKm]),
        [
          [id(109), 2],
          [id(101), 2],
        ],
      );
      assert.equal(first.meta.total, 3);
      assert.equal(first.data[1].pendingCount, 1);
      assert.equal(first.data[1].acceptedCount, 2);
      assert.deepEqual(first.data[1].requests, []);
      assert(!('images' in first.data[1].cafe));
      assert.equal((await checked(`${listing}&page=2`)).data[0].id, id(102));
      assert.deepEqual(await checked(`${listing}&page=3`), {
        data: [],
        meta: { total: 3, page: 3, limit: 2, totalPages: 2 },
      });
      assert.equal((await checked(`${listing}&cafeId=${id(3)}`)).meta.total, 3);
      nearby.set('search', `unmatched-${run}`);
      assert.equal((await checked(`/coffee-meetups?${nearby}`)).meta.total, 0);
      assert.equal((await checked(`/coffee-meetups/${id(101)}`)).pendingCount, 1);
      assert.equal(
        (await checked(`/coffee-meetups/${id(101)}`, { access: token })).requests.length,
        2,
      );
      await checked(`/coffee-meetups?search=${run}`);

      for (const sort of ['rating', 'newest']) {
        for (const [index, size] of [9, 6, 0].entries()) {
          const route = `/cafes?sort=${sort}&search=${run}&page=${index + 1}&limit=9`;
          const guests = await checked(route);
          assert.equal(guests.data.length, size);
          assert.equal(guests.meta.total, 23);
          assert.equal(guests.meta.discovery.teaserSlots, [0, 3, 5][index]);
          assert(guests.data.every((cafe: any) => cafe.weeklyVoteCount === 0));
          if (!index) assert.equal(guests.data[0].voteCount, 1);
          await checked(route, { access: token });
        }
      }

      // All visible cafes now tie on the original sort fields.
      await prisma.cafe.updateMany({
        where: { slug: { startsWith: `${run}-` } },
        data: { createdAt: new Date('2026-01-01T00:00:00Z') },
      });
      const tiedIds = Array.from({ length: 24 }, (_, index) => index + 1)
        .filter((n) => n !== 9)
        .map(id);
      for (const sort of ['rating', 'newest']) {
        for (const [index, size] of [9, 6, 0].entries()) {
          const route = `/cafes?sort=${sort}&search=${run}&page=${index + 1}&limit=9`;
          const pageIds = tiedIds.slice(index * 9, (index + 1) * 9);
          const member = await checked(route, { access: token });
          const guest = await checked(route);
          assert.deepEqual(
            member.data.map((cafe: { id: string }) => cafe.id),
            pageIds,
          );
          assert.deepEqual(
            guest.data.map((cafe: { id: string }) => cafe.id),
            pageIds.slice(0, size),
          );
        }
      }

      const usedNames = [' Work ', 'work', '  ', 'Dates', 'Dates'];
      await prisma.savedCafe.createMany({
        data: usedNames.map((collectionName, n) => ({
          userId: host.id,
          cafeId: id(n + 1),
          collectionName,
        })),
      });
      const collections = await checked('/saved/collections', { access: token });
      const created = await prisma.savedCollection.findMany({
        where: { userId: host.id, name: { in: ['Diverse', 'dIVERSE', run] } },
        orderBy: { name: 'asc' },
      });
      const createdFirst = created.find(({ name }) => name.toLowerCase() === 'diverse')!;
      const emptyCollection = created.find(({ name }) => name === run)!;
      assert.deepEqual(collections, [
        { name: 'Dates' },
        { name: createdFirst.name, createdAt: createdFirst.createdAt.toISOString() },
        { name: run, createdAt: emptyCollection.createdAt.toISOString() },
        { name: 'Work' },
      ]);
      await checked('/saved/collections', { status: 401 });
      const otherSaved = await prisma.savedCafe.create({
        data: { userId: pending.id, cafeId: id(1), collectionName: 'work' },
      });
      const legacyName = collections.find(({ name }) => name.toLowerCase() === 'work').name;
      const newName = 'Team 100%';
      await checked(`/saved/collections/${encodeURIComponent(legacyName)}`, {
        access: token,
        method: 'PATCH',
        payload: { name: newName },
      });
      const countSaved = (collectionName: string | null) =>
        prisma.savedCafe.count({ where: { userId: host.id, collectionName } });
      assert.equal(await countSaved(newName), 2);
      assert.equal(await countSaved('work'), 0);
      assert.equal(await countSaved(' Work '), 0);
      assert.equal(
        await prisma.savedCollection.count({ where: { userId: host.id, name: 'WORK' } }),
        0,
      );
      await prisma.savedCollection.create({ data: { userId: host.id, name: ' team 100% ' } });
      await checked(`/saved/collections/${encodeURIComponent(newName)}`, {
        access: token,
        method: 'DELETE',
      });
      assert.equal(await countSaved(null), 2);
      assert.equal(await countSaved(newName), 0);
      assert.equal(
        await prisma.savedCollection.count({
          where: { userId: host.id, name: { in: [newName, ' team 100% '] } },
        }),
        0,
      );
      assert.deepEqual(await checked('/saved/collections', { access: otherToken }), [
        { name: 'work' },
      ]);
      assert.equal(
        (await prisma.savedCafe.findUniqueOrThrow({ where: { id: otherSaved.id } })).collectionName,
        'work',
      );

      const seatTitle = `Snapshot ${run}`;
      const seat = await prisma.coffeeMeetup.create({
        data: meetup(11, 1, { title: seatTitle, maxParticipants: 2 }),
      });
      const seatRequest = await prisma.coffeeMeetupRequest.create({
        data: { meetupId: seat.id, requesterId: pending.id, status: 'pending' },
      });
      const seatSearch = `search=${encodeURIComponent(seatTitle)}`;
      const publicSeat = `/coffee-meetups?${seatSearch}`;
      const adminSeat = `/admin/coffee-meetups?${seatSearch}`;
      await checked(adminSeat, { access: token, status: 403 });
      for (let iteration = 0; iteration < 8; iteration++) {
        const full = iteration % 2 === 0;
        const [regular, nearby, admin] = await Promise.all([
          checked(publicSeat),
          checked(`${publicSeat}&nearMe=true&lat=10.77&lng=106.7`),
          checked(adminSeat, { access: adminToken }),
          prisma.$transaction([
            prisma.coffeeMeetup.update({
              where: { id: seat.id },
              data: { status: full ? 'full' : 'open' },
            }),
            prisma.coffeeMeetupRequest.update({
              where: { id: seatRequest.id },
              data: { status: full ? 'accepted' : 'pending' },
            }),
          ]),
        ]);
        for (const page of [regular, nearby, admin]) {
          assert.equal(page.meta.total, 1);
          const [row] = page.data;
          assert.equal(row.id, seat.id);
          assert.deepEqual(
            [row.acceptedCount, row.pendingCount],
            row.status === 'full' ? [2, 0] : [1, 1],
          );
        }
      }
    } finally {
      await prisma.user.deleteMany({ where: { email: { startsWith: `${run}-` } } });
      await prisma.cafe.deleteMany({ where: { slug: { startsWith: `${run}-` } } });
      await prisma.chain.deleteMany({ where: { slug: run } });
      await prisma.$disconnect();
    }
  },
);
