import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { HttpException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { Request, Response } from 'express';
import { parseCookies } from '../auth/services/auth-cookie.service';
import { extractAuthToken } from '../auth/strategies/jwt.strategy';
import { PrismaService } from '../prisma/prisma.service';

const COOKIE = 'cafe-detail-guest';
const FREE_LIMIT = 10;
const READ_COOKIE = 'cafe-detail-read';
const READ_TTL_MS = 2 * 60_000;

type DetailUser = { id: string };
type Quota = ReturnType<CafeDetailAccessService['monthlyQuota']>;
type Grant = {
  subject: string;
  expires: number;
  status: Quota['status'] | 'unlimited';
  openedOnly?: string[];
};
const vietnamMonth = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Ho_Chi_Minh',
  year: 'numeric',
  month: '2-digit',
});

@Injectable()
export class CafeDetailAccessService {
  private readonly logger = new Logger(CafeDetailAccessService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  private enforceFor(userId?: string) {
    return (
      this.config.get('CAFE_DETAIL_ACCESS_MODE') === 'enforce' ||
      Boolean(userId && this.config.get('PAYOS_SMOKE_TEST_USER_ID') === userId)
    );
  }

  private signature(id: string) {
    return createHmac('sha256', this.config.getOrThrow<string>('JWT_SECRET'))
      .update(`${COOKIE}:${id}`)
      .digest('base64url');
  }

  readBrowser(cookieHeader?: string) {
    const token = parseCookies(cookieHeader)[COOKIE] ?? '';
    const match = /^([a-f0-9-]{36})\.([\w-]{43})$/.exec(token);
    if (!match) return null;
    const [, id, signature] = match;
    return timingSafeEqual(Buffer.from(signature), Buffer.from(this.signature(id)))
      ? `guest:${id}`
      : null;
  }

  private setCookie(res: Response, name: string, value: string, maxAge: number) {
    res.cookie(name, value, {
      httpOnly: true,
      secure: this.config.get('NODE_ENV') === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge,
    });
  }

  ensureBrowser(cookieHeader: string | undefined, res: Response) {
    const browser = this.readBrowser(cookieHeader);
    if (browser) return browser;
    const id = randomUUID();
    this.setCookie(res, COOKIE, `${id}.${this.signature(id)}`, 365 * 24 * 60 * 60 * 1000);
    return `guest:${id}`;
  }

  requireBrowser(cookieHeader: string | undefined, res: Response) {
    const browser = this.readBrowser(cookieHeader);
    if (browser) return browser;
    this.ensureBrowser(cookieHeader, res);
    throw new HttpException('DETAIL_COOKIE_REQUIRED', 428);
  }

  private grantSubject(req: Request, user?: DetailUser) {
    if (!user) return this.readBrowser(req.headers.cookie);
    const token = extractAuthToken(req, this.config);
    return token ? `user:${user.id}:${createHash('sha256').update(token).digest('base64url')}` : null;
  }

  private writeGrant(res: Response, grant: Grant) {
    const encoded = Buffer.from(JSON.stringify(grant)).toString('base64url');
    const maxAge = grant.expires - Date.now();
    if (maxAge > 0) this.setCookie(res, READ_COOKIE, `${encoded}.${this.signatureGrant(encoded)}`, maxAge);
  }

  private signatureGrant(encoded: string) {
    return createHmac('sha256', this.config.getOrThrow<string>('JWT_SECRET'))
      .update(`${READ_COOKIE}:${encoded}`)
      .digest('base64url');
  }

  readGrant(req: Request, user?: DetailUser): Grant {
    const token = parseCookies(req.headers.cookie)[READ_COOKIE] ?? '';
    const match = /^([\w-]{1,2048})\.([\w-]{43})$/.exec(token);
    if (match && timingSafeEqual(Buffer.from(match[2]), Buffer.from(this.signatureGrant(match[1])))) {
      const grant = JSON.parse(Buffer.from(match[1], 'base64url').toString()) as Grant;
      if (grant.expires > Date.now() && grant.subject === this.grantSubject(req, user)) return grant;
    }
    throw new HttpException('DETAIL_READ_GRANT_REQUIRED', 428);
  }

  async pass(req: Request, res: Response, user: DetailUser) {
    const { expiresAt } = (await this.prisma.cafeDetailEntitlement.findUnique({
      where: { userId: user.id },
      select: { expiresAt: true },
    })) ?? {};
    if (!expiresAt || expiresAt.getTime() <= Date.now()) return null;
    const subject = this.grantSubject(req, user);
    if (!subject) return null;
    this.writeGrant(res, { subject, expires: expiresAt.getTime(), status: 'unlimited' });
    return expiresAt;
  }

  private monthlyQuota(month: string, opens: { cafeId: string; free: boolean }[], enforce: boolean, login = false) {
    const [year, monthNumber] = month.split('-').map(Number);
    const resetAt = new Date(Date.UTC(year, monthNumber, 1, -7));
    if (login) return { status: 'login-required', resetAt, openedCafeIds: [] } as const;
    if (!enforce) return { status: 'measure', resetAt, openedCafeIds: opens.map(({ cafeId }) => cafeId) } as const;
    const openedCafeIds = opens.filter(({ free }) => free).map(({ cafeId }) => cafeId);
    return { status: 'limited', resetAt, openedCafeIds, remaining: Math.max(0, FREE_LIMIT - openedCafeIds.length), limit: FREE_LIMIT } as const;
  }

  private issueMonthlyGrant(req: Request, res: Response, browser: string, quota: Quota, user?: DetailUser) {
    const subject = user ? this.grantSubject(req, user) : browser;
    const expires = Math.min(Date.now() + READ_TTL_MS, quota.resetAt.getTime());
    if (subject) this.writeGrant(res, {
      subject,
      expires,
      status: quota.status,
      openedOnly: quota.status === 'limited' && quota.remaining === 0 ? quota.openedCafeIds : undefined,
    });
  }

  async quota(req: Request, res: Response, user?: DetailUser) {
    const month = vietnamMonth.format(new Date());
    const expiresAt = user && await this.pass(req, res, user);
    if (expiresAt) return { status: 'unlimited', expiresAt, openedCafeIds: [], resetAt: this.monthlyQuota(month, [], true).resetAt } as const;

    const browser = this.ensureBrowser(req.headers.cookie, res);
    const enforce = this.enforceFor(user?.id);
    const login = !user && enforce && Boolean(await this.prisma.cafeDetailBrowserMonth.findUnique({
      where: { browser_month: { browser, month } },
      select: { browser: true },
    }));
    const identity = user ? `user:${user.id}` : browser;
    const opens = login ? [] : await this.prisma.cafeDetailOpen.findMany({
      where: { identity, month, ...(enforce && { free: true }) },
      select: { cafeId: true, free: true },
    });
    const quota = this.monthlyQuota(month, opens, enforce, login);
    this.issueMonthlyGrant(req, res, browser, quota, user);
    return quota;
  }

  async recordOpen(req: Request, res: Response, cafeId: string, user?: DetailUser) {
    const browser = this.requireBrowser(req.headers.cookie, res);
    const result = await this.open(browser, user?.id, cafeId, async () => undefined);
    if (result.quota) {
      this.issueMonthlyGrant(req, res, browser, result.quota, user);
      return { status: result.status, quota: result.quota };
    }
    const expiresAt = result.expiresAt;
    const subject = this.grantSubject(req, user);
    if (subject) this.writeGrant(res, { subject, expires: expiresAt.getTime(), status: 'unlimited' });
    return { status: 'granted', quota: { status: 'unlimited', expiresAt } } as const;
  }

  async mergeOnLogin(browser: string | null, userId: string) {
    if (!browser) return;
    const account = `user:${userId}`;
    try {
      await this.prisma.$transaction(
        async (tx) => {
          const { month } = await this.lock(tx, browser, account);
          await this.merge(tx, browser, account, month);
          await tx.cafeDetailBrowserMonth.upsert({ where: { browser_month: { browser, month } }, create: { browser, month }, update: {} });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
      );
    } catch (error) {
      // ponytail: open() retries the merge when the browser month has no record.
      this.logger.error(`Failed to merge detail access on login for ${userId}`, error);
    }
  }

  async open<T>(
    browser: string,
    userId: string | undefined,
    cafeId: string,
    loadDetail: (tx: Prisma.TransactionClient) => Promise<T>,
  ) {
    const account = userId ? `user:${userId}` : undefined;
    const identity = account ?? browser;
    const enforce = this.enforceFor(userId);

    return this.prisma.$transaction(
      async (tx) => {
        const { month, now } = await this.lock(tx, browser, account);
        const browserMonth = { browser, month };
        const usedAccount = await tx.cafeDetailBrowserMonth.findUnique({
          where: { browser_month: browserMonth },
        });

        if (!account && usedAccount && enforce) {
          return { status: 'login-required', quota: this.monthlyQuota(month, [], enforce, true) } as const;
        }
        if (account && !usedAccount) await this.merge(tx, browser, account, month);

        const entitlement = userId
          ? await tx.cafeDetailEntitlement.findUnique({ where: { userId }, select: { expiresAt: true } })
          : null;
        if (entitlement && entitlement.expiresAt > now) {
          if (account && !usedAccount) await tx.cafeDetailBrowserMonth.create({ data: browserMonth });
          return { status: 'granted', cafe: await loadDetail(tx), expiresAt: entitlement.expiresAt } as const;
        }
        const key = { identity, month, cafeId };
        const opens = await tx.cafeDetailOpen.findMany({
          where: { identity, month, ...(enforce && { free: true }) },
          select: { cafeId: true, free: true },
        });
        const existing = opens.find((open) => open.cafeId === cafeId);
        if (!existing?.free) {
          const used = opens.filter(({ free }) => free).length;
          const free = Boolean(account || !usedAccount) && used < FREE_LIMIT;
          if (!free && enforce) {
            return {
              status: account ? 'quota-exhausted' : 'guest-quota-exhausted',
              quota: this.monthlyQuota(month, opens, enforce),
            } as const;
          }
          if (!existing || free) {
            await tx.cafeDetailOpen.upsert({
              where: { identity_month_cafeId: key },
              create: { ...key, openedAt: now, free },
              update: { free, openedAt: now },
            });
            if (existing) existing.free = free;
            else opens.push({ cafeId, free });
          }
        }

        if (account && !usedAccount) {
          await tx.cafeDetailBrowserMonth.create({ data: browserMonth });
        }

        return { status: 'granted', cafe: await loadDetail(tx), quota: this.monthlyQuota(month, opens, enforce) } as const;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  }

  private async lock(tx: Prisma.TransactionClient, browser: string, account?: string) {
    const identities = account ? [browser, account].sort() : [browser];
    for (const identity of identities) {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${identity}, 0)) IS NULL`;
    }
    const [{ now }] = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
    return { now, month: vietnamMonth.format(now) };
  }

  private async merge(
    tx: Prisma.TransactionClient,
    browser: string,
    account: string,
    month: string,
  ) {
    await tx.$executeRaw`
      WITH kept AS (
        SELECT cafe_id
        FROM cafe_detail_opens
        WHERE identity = ${account} AND month = ${month} AND free = true
      ), candidates AS (
        SELECT guest.cafe_id, guest.opened_at
        FROM cafe_detail_opens AS guest
        WHERE guest.identity = ${browser}
          AND guest.month = ${month}
          AND guest.free = true
          AND NOT EXISTS (
            SELECT 1
            FROM kept
            WHERE kept.cafe_id = guest.cafe_id
          )
        ORDER BY guest.opened_at ASC, guest.cafe_id ASC
        LIMIT (SELECT GREATEST(${FREE_LIMIT} - COUNT(*), 0) FROM kept)
      )
      INSERT INTO cafe_detail_opens (identity, month, cafe_id, opened_at, free)
      SELECT ${account}, ${month}, cafe_id, opened_at, true
      FROM candidates
      ON CONFLICT (identity, month, cafe_id)
      DO UPDATE SET opened_at = EXCLUDED.opened_at, free = true
    `;
  }
}
