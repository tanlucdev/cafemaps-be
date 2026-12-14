import { Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';

const INCREMENT = `
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('SET', KEYS[1], 1, 'PX', ARGV[2])
  return 0
end
if tonumber(redis.call('GET', KEYS[1])) >= tonumber(ARGV[1]) then
  return ttl + 1
end
redis.call('INCR', KEYS[1])
return 0
`;

type Bucket = { hits: number; expiresAt: number };
const buckets = new Map<string, Bucket>();
const logger = new Logger('RateLimit');
let retryStoreAt = 0;
let sweepAt = 0;

function takeLocal(key: string, limit: number, windowMs: number, now: number) {
  if (now >= sweepAt) {
    sweepAt = now + 15_000;
    for (const [id, bucket] of buckets) {
      if (bucket.expiresAt <= now) buckets.delete(id);
    }
  }
  const bucket = buckets.get(key);
  if (bucket && bucket.expiresAt > now) {
    if (bucket.hits >= limit) return bucket.expiresAt - now;
    bucket.hits++;
    return 0;
  }
  // ponytail: Single-process fallback. Configure Redis for a shared budget across replicas.
  if (!bucket && buckets.size >= 20_000) return 1000;
  buckets.set(key, { hits: 1, expiresAt: now + windowMs });
  return 0;
}

function counterKey(scope: string, subject: string) {
  const digest = createHash('sha256').update(subject).digest('hex');
  const namespace = process.env.RATE_LIMIT_NAMESPACE ?? process.env.NODE_ENV ?? 'local';
  return `cafemaps:be:${namespace}:${scope}:${digest}`;
}

async function redisCommand(command: (string | number)[]) {
  const url = process.env.RATE_LIMIT_REDIS_URL;
  const token = process.env.RATE_LIMIT_REDIS_TOKEN;
  if (!url || !token || Date.now() < retryStoreAt) return undefined;
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(500),
    });
    if (!response.ok) throw new Error('Redis request failed');
    const { result } = await response.json();
    if (!Number.isSafeInteger(result) || result < 0) throw new Error('Invalid Redis response');
    return result as number;
  } catch {
    if (Date.now() >= retryStoreAt) logger.warn('Shared store unavailable, using local counters');
    retryStoreAt = Date.now() + 5000;
  }
}

export async function takeRateLimit(
  scope: string,
  subject: string,
  limit: number,
  windowMs: number,
) {
  const key = counterKey(scope, subject);
  const result = await redisCommand(['EVAL', INCREMENT, 1, key, limit, windowMs]);
  return result ?? takeLocal(key, limit, windowMs, Date.now());
}

const REFUND = `
local hits = redis.call('GET', KEYS[1])
if hits and tonumber(hits) > 0 then
  return redis.call('DECR', KEYS[1])
end
return 0
`;

export async function reserveLoginAttempt(
  scope: string,
  subject: string,
  limit: number,
  windowMs: number,
) {
  const now = Date.now();
  const expiresAt = now - (now % windowMs) + windowMs;
  // The window is part of the key so a late success cannot refund a newer attempt.
  const key = counterKey(`${scope}:${expiresAt}`, subject);
  const result = await redisCommand(['EVAL', INCREMENT, 1, key, limit, expiresAt - now]);
  const wait = result ?? takeLocal(key, limit, expiresAt - now, now);
  return {
    wait,
    refund: async () => {
      if (wait) return;
      if (result !== undefined) {
        await redisCommand(['EVAL', REFUND, 1, key]);
      } else {
        const bucket = buckets.get(key);
        if (bucket && bucket.hits > 0) bucket.hits--;
      }
    },
  };
}
