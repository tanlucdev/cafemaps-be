import {
  applyDecorators,
  CanActivate,
  ExecutionContext,
  Global,
  HttpException,
  Logger,
  PayloadTooLargeException,
  Injectable,
  Module,
  SetMetadata,
  Type,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiTooManyRequestsResponse } from '@nestjs/swagger';
import { isEmail } from 'class-validator';
import type { Request, Response } from 'express';
import { rateLimitIdentity } from './client-identity';
import { reserveLoginAttempt, takeRateLimit } from './rate-limit.store';

const minute = 60_000;
const policies = {
  login: [20, 5 * minute],
  register: [10, 10 * minute],
  forgotPassword: [12, 5 * minute],
  resetPassword: [12, 5 * minute],
  feedback: [8, 10 * minute],
  community: [5, 10 * minute],
  ownerUpload: [60, minute],
  search: [120, minute],
  nearby: [60, minute],
  cafeDetail: [180, minute],
  detailAccess: [180, minute],
  cafeView: [60, minute],
  checkout: [30, minute],
  paymentStatus: [240, minute],
} as const;

type Policy = keyof typeof policies;
const policyKey = Symbol('rateLimitPolicy');
const logger = new Logger('RateLimit');
let lastMeasuredAt = 0;
let communityUploads = 0;

export class RateLimitException extends HttpException {
  constructor(
    public readonly retryAfter: number,
    message = 'RATE_LIMIT_EXCEEDED',
  ) {
    super(message, 429);
  }
}

@Injectable()
class RateLimitGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext) {
    const policy = this.reflector.get<Policy>(policyKey, context.getHandler())!;
    const [limit, windowMs] = policies[policy];
    const request = context.switchToHttp().getRequest<Request & { user?: { id: string } }>();
    const response = context.switchToHttp().getResponse<Response>();
    const identity = rateLimitIdentity(request);
    if (process.env.RATE_LIMIT_MODE !== 'off') {
      const userId = request.user?.id;
      const subject =
        identity.kind === 'ip' ? `${userId ? 'member' : 'guest'}-ip:${identity.ip}` : identity.kind;
      const multiplier =
        identity.kind === 'ip' ? (userId ? 4 : 1) : identity.kind === 'ssr' ? 20 : 60;
      await enforceBudget(policy, subject, limit * multiplier, windowMs);

      if (userId) await enforceBudget(policy, `user:${userId}`, limit, windowMs);

      const email = request.body?.email;
      if (
        policy === 'login' &&
        typeof email === 'string' &&
        email.length <= 254 &&
        isEmail(email)
      ) {
        const normalized = email.toLowerCase();
        if (identity.kind === 'ip') {
          await enforceLoginBudget(response, 'loginEmailIp', `${identity.ip}:${normalized}`, 8);
        }
        await enforceLoginBudget(response, 'loginEmail', normalized, 30);
      }
    }

    if (policy === 'community' && request.is('multipart/form-data')) {
      if (Number(request.get('content-length')) > 42 * 1024 * 1024) {
        throw new PayloadTooLargeException();
      }
      // ponytail: Per-process cap protects upload memory independently of the shared request budget.
      if (communityUploads >= 3) throw new RateLimitException(5);
      if (response.destroyed) return false;
      communityUploads++;
      response.once('close', releaseCommunityUpload);
    }
    return true;
  }
}

async function enforceBudget(scope: string, subject: string, limit: number, windowMs: number) {
  enforceWait(scope, await takeRateLimit(scope, subject, limit, windowMs));
}

async function enforceLoginBudget(
  response: Response,
  scope: string,
  subject: string,
  limit: number,
) {
  const attempt = await reserveLoginAttempt(scope, subject, limit, 15 * minute);
  enforceWait(scope, attempt.wait);
  if (attempt.wait) return;
  response.once('finish', () => {
    if (response.statusCode !== 401) void attempt.refund();
  });
}

function enforceWait(scope: string, wait: number) {
  if (!wait) return;
  if (process.env.RATE_LIMIT_MODE !== 'measure') {
    throw new RateLimitException(Math.ceil(wait / 1000));
  }
  const now = Date.now();
  if (now > lastMeasuredAt + 10_000) {
    logger.warn(`Would limit policy=${scope}`);
    lastMeasuredAt = now;
  }
}

function releaseCommunityUpload() {
  communityUploads--;
}

export function RateLimit(policy: Policy, ...guards: Type<CanActivate>[]) {
  return applyDecorators(
    SetMetadata(policyKey, policy),
    UseGuards(...guards, RateLimitGuard),
    ApiTooManyRequestsResponse({
      description: 'Request budget exhausted',
      headers: {
        'Retry-After': {
          schema: { type: 'integer', minimum: 1 },
          description: 'Seconds until retry',
        },
      },
    }),
  );
}

@Global()
@Module({ providers: [RateLimitGuard], exports: [RateLimitGuard] })
export class RateLimitModule {}
