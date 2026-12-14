import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AuthController } from '../src/auth/auth.controller';
import { AuthService } from '../src/auth/auth.service';
import { AuthCookieService } from '../src/auth/services/auth-cookie.service';
import { GoogleOAuthService } from '../src/auth/services/google-oauth.service';
import { CafeDetailAccessService } from '../src/cafe-detail-access/cafe-detail-access.service';
import { GlobalExceptionFilter } from '../src/common/filters/http-exception.filter';
import { RateLimitModule } from '../src/common/rate-limit/rate-limit';
import { FeedbackController } from '../src/feedback/feedback.controller';
import { FeedbackService } from '../src/feedback/feedback.service';
import { HealthController } from '../src/health.controller';
import { PrismaService } from '../src/prisma/prisma.service';

test('HTTP rate limits reject before side effects and isolate routes and clients', async (t) => {
  const secret = 'local-test-only-proxy-secret';
  const oldSecret = process.env.RATE_LIMIT_PROXY_SECRET;
  process.env.RATE_LIMIT_PROXY_SECRET = secret;
  t.after(() => {
    if (oldSecret === undefined) delete process.env.RATE_LIMIT_PROXY_SECRET;
    else process.env.RATE_LIMIT_PROXY_SECRET = oldSecret;
  });

  let loginAttempts = 0;
  let loginSuccesses = 0;
  let feedbackWrites = 0;
  const module = await Test.createTestingModule({
    imports: [RateLimitModule],
    controllers: [AuthController, FeedbackController, HealthController],
    providers: [
      {
        provide: AuthService,
        useValue: {
          login({ email }: { email: string }) {
            if (email === 'success@example.test') {
              loginSuccesses++;
              return { token: 'test', user: { id: 'test' } };
            }
            loginAttempts++;
            throw new UnauthorizedException();
          },
        },
      },
      { provide: AuthCookieService, useValue: { setJwtCookie() {} } },
      { provide: CafeDetailAccessService, useValue: { readBrowser() {}, mergeOnLogin() {} } },
      { provide: GoogleOAuthService, useValue: {} },
      { provide: PrismaService, useValue: {} },
      {
        provide: FeedbackService,
        useValue: {
          create() {
            feedbackWrites++;
            return { id: 'test' };
          },
        },
      },
    ],
  }).compile();

  const app = module.createNestApplication({ logger: false });
  app.setGlobalPrefix('api');
  app.useGlobalFilters(new GlobalExceptionFilter());
  t.after(() => app.close());
  await app.listen(0, '127.0.0.1');
  const { port } = app.getHttpServer().address() as AddressInfo;
  const base = `http://127.0.0.1:${port}/api`;

  function post(path: string, identity: string, body: object) {
    return fetch(base + path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-cafemaps-rate-client': identity,
        'x-cafemaps-rate-signature': createHmac('sha256', secret).update(identity).digest('hex'),
      },
      body: JSON.stringify(body),
    });
  }

  for (let attempt = 0; attempt < 8; attempt++) {
    const email = attempt % 2 ? 'Person@example.test' : 'person@example.test';
    const response = await post('/auth/login', '192.0.2.1', { email });
    assert.equal(response.status, 401);
    await response.arrayBuffer();
  }
  const limited = await post('/auth/login', '192.0.2.1', { email: 'person@example.test' });
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('Retry-After')) > 0);
  assert.equal(limited.headers.get('Cache-Control'), 'no-store');
  assert.equal((await limited.json()).message, 'RATE_LIMIT_EXCEEDED');
  assert.equal(loginAttempts, 8);

  const independentlyLimited = await post('/auth/login', '192.0.2.2', {
    email: 'person@example.test',
  });
  assert.equal(independentlyLimited.status, 401);
  await independentlyLimited.arrayBuffer();

  for (let attempt = 0; attempt < 9; attempt++) {
    const success = await post('/auth/login', '192.0.2.3', { email: 'success@example.test' });
    assert.ok(success.ok, await success.text());
  }
  assert.equal(loginSuccesses, 9);

  const feedback = await Promise.all(
    Array.from({ length: 9 }, () => post('/feedback', '192.0.2.1', { message: 'test' })),
  );
  assert.equal(feedback.filter(({ status }) => status === 201).length, 8);
  assert.equal(feedback.filter(({ status }) => status === 429).length, 1);
  assert.equal(feedbackWrites, 8);
  await Promise.all(feedback.map((response) => response.arrayBuffer()));

  const health = await fetch(base + '/health');
  assert.deepEqual(await health.json(), { ok: true });
});
