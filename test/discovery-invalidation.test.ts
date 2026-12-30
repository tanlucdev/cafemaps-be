import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { AdminCafesService } from '../src/admin/cafes/admin-cafes.service';

test('ordinary edits refresh snapshots; visibility changes and slug moves remove stale snapshots', async () => {
  const calls: unknown[][] = [];
  let cafe = { id: 'cafe-1', slug: 'public-cafe', isPublished: true, isHidden: false };
  const prisma: any = {
    cafe: {
      findUnique: async () => ({ ...cafe }),
      update: async ({ data }: any) => (cafe = { ...cafe, ...data }),
      count: async () => cafe.isHidden ? 0 : 1,
      updateMany: async ({ data }: any) => { cafe = { ...cafe, ...data }; return { count: 1 }; },
    },
    $transaction: async (run: any) => run(prisma),
  };
  const service = new AdminCafesService(prisma, {} as any, {
    trigger: async (...args: unknown[]) => { calls.push(args); },
  } as any);
  await service.updateCafe(cafe.id, { oneLiner: 'Public edit' });
  assert.deepEqual(calls.pop(), ['public-cafe', 'refresh']);
  await service.togglePublish(cafe.id);
  assert.deepEqual(calls.pop(), ['public-cafe', 'remove']);
  await service.updateCafe(cafe.id, { oneLiner: 'Still unpublished' });
  assert.deepEqual(calls.pop(), ['public-cafe', 'remove']);
  await service.togglePublish(cafe.id);
  assert.deepEqual(calls.pop(), ['public-cafe', 'refresh']);
  await service.updateCafe(cafe.id, { slug: 'moved-cafe' });
  assert.deepEqual(calls.pop(), ['moved-cafe', 'remove']);
  await service.hideCafes([cafe.id]);
  assert.deepEqual(calls.pop(), [undefined, 'remove']);
});
