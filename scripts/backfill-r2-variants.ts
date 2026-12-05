import 'dotenv/config';
import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { PrismaClient } from '@prisma/client';
import { mkdir, writeFile } from 'fs/promises';
import { dirname } from 'path';
import { createWebpVariants } from '../src/storage/storage-images';
import {
  isCloudinaryUrl,
  r2ObjectKeyFromPublicUrl,
  r2PublicUrlForKey,
  r2VariantKeys,
} from '../src/storage/storage.helpers';

type Ref = { kind: string; id: string; field: string; url: string };
type ObjectStore = {
  read(key: string): Promise<Buffer>;
  exists(key: string): Promise<boolean>;
  put(key: string, body: Buffer): Promise<void>;
};
type Options = {
  publicUrl: string;
  dryRun: boolean;
  limit: number;
  id?: string;
  prefix?: string;
  retries: number;
};

export function classify(url: string, publicUrl: string) {
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol)) return 'invalid';
    if (isCloudinaryUrl(url)) return 'cloudinary';
    const key = r2ObjectKeyFromPublicUrl(url, publicUrl);
    if (key)
      return /\.webp$/i.test(key) && !/\.w(?:160|480|960)\.webp$/i.test(key)
        ? 'r2'
        : 'r2-unsupported';
    return 'external';
  } catch {
    return 'invalid';
  }
}

async function retry<T>(fn: () => Promise<T>, retries: number): Promise<T> {
  let last: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      last = error;
      if (attempt < retries)
        await new Promise((resolve) => setTimeout(resolve, 100 * 2 ** attempt));
    }
  }
  throw last;
}

export async function backfill(refs: Ref[], store: ObjectStore, options: Options) {
  const selected = refs.filter(
    (ref) =>
      (!options.id || ref.id === options.id) &&
      (!options.prefix || ref.url.startsWith(options.prefix)),
  );
  const groups: Record<string, Ref[]> = {};
  for (const ref of selected) (groups[classify(ref.url, options.publicUrl)] ??= []).push(ref);
  const urls = [...new Set((groups.r2 ?? []).map((ref) => ref.url))].slice(
    0,
    options.limit || undefined,
  );
  const mapping: Record<
    string,
    { oldUrl: string; newUrl: string; variants: string[]; status: string }
  > = {};
  const errors: Record<string, string> = {};
  for (const url of urls) {
    const key = r2ObjectKeyFromPublicUrl(url, options.publicUrl)!;
    const keys = r2VariantKeys(key);
    mapping[url] = {
      oldUrl: url,
      newUrl: url,
      variants: keys.map((k) => r2PublicUrlForKey(options.publicUrl, k)),
      status: options.dryRun ? 'planned' : 'pending',
    };
    if (options.dryRun) continue;
    try {
      const original = await retry(() => store.read(key), options.retries);
      const exists = await Promise.all(
        keys.map((k) => retry(() => store.exists(k), options.retries)),
      );
      if (exists.some((value) => !value)) {
        const variants = await createWebpVariants(original, 92);
        for (let index = 0; index < keys.length; index++) {
          if (!exists[index])
            await retry(
              () => store.put(keys[index], variants[[160, 480, 960][index]]),
              options.retries,
            );
        }
      }
      for (const objectKey of [key, ...keys]) {
        const data = await retry(() => store.read(objectKey), options.retries);
        if (!data.length) throw new Error(`Empty object: ${objectKey}`);
      }
      mapping[url].status = 'verified';
    } catch (error) {
      mapping[url].status = 'failed';
      errors[url] = String(error);
    }
  }
  return { groups, mapping, errors };
}

function arg(name: string) {
  return process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3);
}
function numberArg(name: string, fallback: number) {
  const value = arg(name);
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error(`Invalid --${name}`);
  return parsed;
}
function add(refs: Ref[], kind: string, id: string, field: string, value: unknown) {
  if (typeof value === 'string') refs.push({ kind, id, field, url: value });
  else if (Array.isArray(value)) value.forEach((item) => add(refs, kind, id, field, item));
}

async function main() {
  const publicUrl = process.env.R2_PUBLIC_URL;
  if (!publicUrl) throw new Error('R2_PUBLIC_URL is required');
  if (process.argv.includes('--dry-run') && process.argv.includes('--write'))
    throw new Error('Choose either --dry-run or --write');
  const dryRun = !process.argv.includes('--write');
  const options: Options = {
    publicUrl,
    dryRun,
    limit: numberArg('limit', 0),
    id: arg('id'),
    prefix: arg('prefix'),
    retries: numberArg('retry', 2),
  };
  const prisma = new PrismaClient();
  const refs: Ref[] = [];
  try {
    const [cafes, submissions, assets, posts] = await Promise.all([
      prisma.cafe.findMany({
        select: { id: true, coverImage: true, images: true, menuImage: true, menuImages: true },
      }),
      prisma.cafeSubmission.findMany({ select: { id: true, payload: true } }),
      prisma.submissionAsset.findMany({ select: { id: true, secureUrl: true } }),
      prisma.blogPost.findMany({ select: { id: true, heroImage: true } }),
    ]);
    for (const cafe of cafes)
      for (const field of ['coverImage', 'images', 'menuImage', 'menuImages'] as const)
        add(refs, 'cafe', cafe.id, field, cafe[field]);
    for (const submission of submissions) {
      const payload = submission.payload;
      if (payload && typeof payload === 'object' && !Array.isArray(payload))
        for (const field of ['coverImage', 'images', 'menuImage', 'menuImages'])
          add(refs, 'submission', submission.id, field, payload[field]);
    }
    for (const asset of assets) add(refs, 'asset', asset.id, 'secureUrl', asset.secureUrl);
    for (const post of posts) add(refs, 'blogPost', post.id, 'heroImage', post.heroImage);
    const account = process.env.R2_ACCOUNT_ID;
    const accessKeyId = process.env.R2_ACCESS_KEY_ID;
    const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
    const bucket = process.env.R2_BUCKET;
    if (!dryRun && (!account || !accessKeyId || !secretAccessKey || !bucket))
      throw new Error('R2 credentials and bucket are required for --write');
    const client = new S3Client({
      region: 'auto',
      endpoint: `https://${account}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId: accessKeyId ?? '', secretAccessKey: secretAccessKey ?? '' },
    });
    const store: ObjectStore = {
      async read(key) {
        const result = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }), {
          abortSignal: AbortSignal.timeout(30_000),
        });
        return Buffer.from(await result.Body!.transformToByteArray());
      },
      async exists(key) {
        try {
          await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }), {
            abortSignal: AbortSignal.timeout(30_000),
          });
          return true;
        } catch (error) {
          if (
            error.$metadata?.httpStatusCode === 404 ||
            error.name === 'NotFound' ||
            error.name === 'NoSuchKey'
          )
            return false;
          throw error;
        }
      },
      async put(key, body) {
        await client
          .send(
            new PutObjectCommand({
              Bucket: bucket,
              Key: key,
              Body: body,
              ContentType: 'image/webp',
              IfNoneMatch: '*',
            }),
            { abortSignal: AbortSignal.timeout(30_000) },
          )
          .catch((error) => {
            if (error.$metadata?.httpStatusCode !== 412) throw error;
          });
      },
    };
    try {
      const result = await backfill(refs, store, options);
      const out = arg('out') ?? 'r2-variant-report.json';
      await mkdir(dirname(out), { recursive: true });
      await writeFile(out, JSON.stringify(result, null, 2) + '\n');
      console.log(
        JSON.stringify({
          output: out,
          dryRun,
          counts: Object.fromEntries(
            Object.entries(result.groups).map(([key, value]) => [key, value.length]),
          ),
          errors: Object.keys(result.errors).length,
        }),
      );
      if (Object.keys(result.errors).length) process.exitCode = 1;
    } finally {
      client.destroy();
    }
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module)
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
