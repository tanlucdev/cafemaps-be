import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import sharp from 'sharp';
import { backfill } from '../scripts/backfill-r2-variants';

const base = 'https://images.test/root';
const refs = [
  { kind: 'cafe', id: '1', field: 'images', url: `${base}/x.webp` },
  { kind: 'cafe', id: '1', field: 'coverImage', url: `${base}/x.webp` },
  { kind: 'cafe', id: '1', field: 'images', url: 'bad url' },
  { kind: 'cafe', id: '1', field: 'images', url: 'https://other.test/x.jpg' },
  {
    kind: 'cafe',
    id: '1',
    field: 'images',
    url: 'https://res.cloudinary.com/a/image/upload/x.jpg',
  },
];
const options = { publicUrl: base, dryRun: false, limit: 0, retries: 1 };

test('backfill skips existing variants, retries and verifies all reads, preserves URLs', async () => {
  const original = await sharp({
    create: { width: 320, height: 640, channels: 3, background: 'white' },
  })
    .webp()
    .toBuffer();
  const objects = new Map<string, Buffer>([
    ['x.webp', original],
    ['x.w160.webp', original],
  ]);
  const writes: string[] = [];
  let first = true;
  const store = {
    async read(key: string) {
      if (!objects.has(key)) throw Error('missing');
      return objects.get(key)!;
    },
    async exists(key: string) {
      return objects.has(key);
    },
    async put(key: string, body: Buffer) {
      if (first) {
        first = false;
        throw Error('transient');
      }
      writes.push(key);
      objects.set(key, body);
    },
  };
  const result = await backfill(refs, store, options);
  assert.deepEqual(writes, ['x.w480.webp', 'x.w960.webp']);
  assert.equal(result.mapping[refs[0].url].status, 'verified');
  assert.equal(result.mapping[refs[0].url].oldUrl, result.mapping[refs[0].url].newUrl);
  assert.equal(result.groups.invalid.length, 1);
  assert.equal(result.groups.external.length, 1);
  assert.equal(result.groups.cloudinary.length, 1);
  const meta = await sharp(objects.get('x.w480.webp')!).metadata();
  assert.deepEqual([meta.width, meta.height], [320, 640]);
  await backfill(refs, store, options);
  assert.equal(writes.length, 2);
  const dry = await backfill(refs, store, {
    ...options,
    dryRun: true,
    id: '1',
    prefix: base,
    limit: 1,
  });
  assert.equal(dry.mapping[refs[0].url].status, 'planned');
  assert.equal(writes.length, 2);
  const failing = await backfill(
    refs,
    {
      ...store,
      read: async () => {
        throw Error('unreadable');
      },
    },
    options,
  );
  assert.equal(failing.mapping[refs[0].url].status, 'failed');
});
