import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConfigService } from '@nestjs/config';
import { Request, Response } from 'express';
import { AuthController } from '../src/auth/auth.controller';
import { AuthCookieService } from '../src/auth/services/auth-cookie.service';

test('Google callback sets the session and redirects with an old quota cookie', async (t) => {
  const config = new ConfigService({ JWT_SECRET: 'local-test-only' });
  const authCookies = new AuthCookieService(config);
  const cookies = new Map([['cafe-detail-guest', 'stale']]);
  const redirect = t.mock.fn();
  const res = {
    cookie: (name: string, value: string) => cookies.set(name, value),
    clearCookie: (name: string) => cookies.delete(name),
    redirect,
  } as unknown as Response;
  authCookies.setOAuthStateCookie(res, { state: 'test-state', returnUrl: '/vi/explore' });
  const req = {
    headers: { cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; ') },
  } as Request;
  const controller = new AuthController({} as any, authCookies, null, {
    finish: async () => ({ token: 'test-jwt', user: { id: 'user-1' } }),
  } as any);

  await controller.finishGoogleOAuth('test-code', 'test-state', req, res);

  assert.equal(cookies.get(authCookies.jwtCookieName), 'test-jwt');
  assert.equal(cookies.has('cafe-google-oauth-state'), false);
  assert.deepEqual(redirect.mock.calls[0].arguments, ['/vi/explore']);
});
