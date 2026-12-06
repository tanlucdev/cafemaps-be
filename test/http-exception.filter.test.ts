import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { ArgumentsHost, UnauthorizedException } from '@nestjs/common';
import { GlobalExceptionFilter } from '../src/common/filters/http-exception.filter';

test('OAuth errors return the callback path without authorization parameters', () => {
  const path = '/api/auth/oauth/google/callback';
  let body: unknown;
  const host = {
    switchToHttp: () => ({
      getRequest: () => ({ path, url: `${path}?code=sample-code&state=sample-state` }),
      getResponse: () => ({
        status: (status: number) => {
          assert.equal(status, 401);
          return { json: (value: unknown) => { body = value; } };
        },
      }),
    }),
  } as ArgumentsHost;

  new GlobalExceptionFilter().catch(new UnauthorizedException('User is disabled'), host);

  const response = body as { statusCode: number; path: string; message: string };
  assert.equal(response.statusCode, 401);
  assert.equal(response.path, path);
  assert.equal(response.message, 'User is disabled');
});
