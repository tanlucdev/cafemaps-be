import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request, Response } from 'express';
import { AuthController } from '../src/auth/auth.controller';
import { AuthCookieService } from '../src/auth/services/auth-cookie.service';
import { CafeDetailAccessService } from '../src/cafe-detail-access/cafe-detail-access.service';

test('Google callback sets the session and redirects if the quota transaction fails', async (t) => {
  const config = new ConfigService({ JWT_SECRET: 'local-test-only' });
  const authCookies = new AuthCookieService(config);
  const transaction = t.mock.fn(async () => { throw new Error('Quota transaction expired'); });
  const log = t.mock.method(Logger.prototype, 'error', () => {});
  const detailAccess = new CafeDetailAccessService({ $transaction: transaction } as any, config);
  const cookies = new Map<string, string>();
  const redirect = t.mock.fn();
  const res = {
    cookie: (name: string, value: string) => cookies.set(name, value),
    clearCookie: (name: string) => cookies.delete(name),
    redirect,
  } as unknown as Response;
  detailAccess.ensureBrowser(undefined, res);
  authCookies.setOAuthStateCookie(res, { state: 'test-state', returnUrl: '/vi/explore' });
  const req = {
    headers: { cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; ') },
  } as Request;
  const controller = new AuthController({} as any, authCookies, detailAccess, {
    finish: async () => ({ token: 'test-jwt', user: { id: 'user-1' } }),
  } as any);

  await controller.finishGoogleOAuth('test-code', 'test-state', req, res);

  assert.equal(transaction.mock.callCount(), 1);
  assert.equal(log.mock.callCount(), 1);
  assert.equal(cookies.get(authCookies.jwtCookieName), 'test-jwt');
  assert.equal(cookies.has('cafe-google-oauth-state'), false);
  assert.deepEqual(redirect.mock.calls[0].arguments, ['/vi/explore']);
});
