import { createHmac, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import type { Request } from 'express';

function ipBucket(address: string) {
  const ip = address.replace(/^::ffff:(?=\d+\.)/i, '');
  if (isIP(ip) === 4) return ip;
  if (isIP(ip) !== 6 || ip.includes('%')) return undefined;

  const canonical = new URL(`http://[${ip}]`).hostname.slice(1, -1);
  const [prefix, suffix] = canonical.split('::');
  const leading = prefix ? prefix.split(':') : [];
  const trailing = suffix ? suffix.split(':') : [];
  const parts = [...leading, ...Array(8 - leading.length - trailing.length).fill('0'), ...trailing];
  if (parts.slice(0, 6).join(':') === '0:0:0:0:0:ffff') {
    const a = parseInt(parts[6], 16);
    const b = parseInt(parts[7], 16);
    return [a >> 8, a & 255, b >> 8, b & 255].join('.');
  }
  return parts.slice(0, 4).join(':');
}

export function rateLimitIdentity(request: Request) {
  const secret = process.env.RATE_LIMIT_PROXY_SECRET;
  const identity = request.get('x-cafemaps-rate-client');
  const signature = request.get('x-cafemaps-rate-signature');
  if (secret && identity && signature && /^[0-9a-f]{64}$/.test(signature)) {
    const expected = createHmac('sha256', secret).update(identity).digest();
    if (timingSafeEqual(expected, Buffer.from(signature, 'hex'))) {
      if (identity === 'ssr' && ['GET', 'HEAD'].includes(request.method))
        return { kind: 'ssr' } as const;
      const ip = ipBucket(identity);
      if (ip) return { kind: 'ip', ip } as const;
    }
  }

  const hops = Number(process.env.RATE_LIMIT_PROXY_HOPS ?? 0);
  if (Number.isInteger(hops) && hops > 0 && hops <= 10) {
    const forwarded = request
      .get('x-forwarded-for')
      ?.split(',')
      .map((value) => value.trim());
    const ip = ipBucket(forwarded?.at(-hops) ?? '');
    if (ip) return { kind: 'ip', ip } as const;
  } else if (process.env.RENDER !== 'true') {
    const ip = ipBucket(request.socket.remoteAddress ?? '');
    if (ip) return { kind: 'ip', ip } as const;
  }
  return { kind: 'unknown' } as const;
}
