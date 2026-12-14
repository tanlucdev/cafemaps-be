import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { NestFactory } from '@nestjs/core';
import { PayOS, type WebhookData } from '@payos/node';
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../src/app.module';
import { GlobalExceptionFilter } from '../src/common/filters/http-exception.filter';
import { PaymentsService } from '../src/payments/payments.service';

const database = process.env.PAYOS_TEST_DATABASE_URL;

test(
  'checkout, signed PayOS webhook, and exactly-once 30-day access',
  { skip: !database },
  async () => {
    assert.equal(new URL(database!).hostname, '127.0.0.1');
    const prisma = new PrismaClient({ datasourceUrl: database });
    const checksumKey = 'local-payment-checksum';
    const signer = new PayOS({ clientId: 'test', apiKey: 'test', checksumKey });
    const signature = (data: object) => signer.crypto.createSignatureFromObj(data, checksumKey);
    const ids: string[] = [];
    const links = new Map<number, string>();
    const amounts = new Map<number, number>();
    const deadlines = new Map<number, number>();
    const expired = new Set<number>();
    const paid = new Set<number>();
    const partial = new Set<number>();
    const unavailable = new Set<number>();
    let rejectCheckout = false;
    const vendor = createServer(async (req, res) => {
      if (req.method === 'GET' && req.url?.startsWith('/v2/payment-requests/')) {
        const orderCode = Number(req.url.split('/').at(-1));
        if (unavailable.has(orderCode)) {
          res.writeHead(503).end();
          return;
        }
        const amount = amounts.get(orderCode)!;
        const amountPaid = partial.has(orderCode) ? amount - 1 : paid.has(orderCode) ? amount : 0;
        const data = {
          id: links.get(orderCode),
          orderCode,
          amount,
          amountPaid,
          amountRemaining: amount - amountPaid,
          status: paid.has(orderCode) ? 'PAID' : expired.has(orderCode) ? 'EXPIRED' : 'PENDING',
        };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({ code: '00', desc: 'success', data, signature: await signature(data) }),
        );
        return;
      }
      if (req.method !== 'POST' || req.url !== '/v2/payment-requests') {
        res.writeHead(501).end();
        return;
      }
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (rejectCheckout) {
        res.writeHead(503).end();
        return;
      }
      amounts.set(body.orderCode, body.amount);
      deadlines.set(body.orderCode, body.expiredAt);
      assert.equal(
        await signer.crypto.createSignatureOfPaymentRequest(body, checksumKey),
        body.signature,
      );
      const paymentLinkId = randomUUID();
      links.set(body.orderCode, paymentLinkId);
      const data = {
        orderCode: body.orderCode,
        amount: body.amount,
        currency: 'VND',
        description: body.description,
        accountNumber: '0000000000',
        accountName: 'Test',
        bin: '000000',
        paymentLinkId,
        status: 'PENDING',
        checkoutUrl: 'https://pay.payos.vn/web/test-only',
        qrCode: 'test-only-payOS-qr',
      };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({ code: '00', desc: 'success', data, signature: await signature(data) }),
      );
    });
    await new Promise<void>((resolve) => vendor.listen(0, '127.0.0.1', resolve));

    Object.assign(process.env, {
      DATABASE_URL: database,
      JWT_SECRET: 'local-payment-test-jwt',
      GOOGLE_CLIENT_ID: 'test',
      GOOGLE_CLIENT_SECRET: 'test',
      GOOGLE_OAUTH_REDIRECT_URI: 'http://127.0.0.1/auth/oauth/google/callback',
      RESEND_API_KEY: 're_local_only',
      CAFE_DETAIL_ACCESS_MODE: 'enforce',
      PAYOS_CLIENT_ID: 'test',
      PAYOS_API_KEY: 'test',
      PAYOS_CHECKSUM_KEY: checksumKey,
      PAYOS_RETURN_URL: 'http://127.0.0.1/vi',
      PAYOS_BASE_URL: `http://127.0.0.1:${(vendor.address() as AddressInfo).port}`,
    });

    const app = await NestFactory.create(AppModule, { logger: false });
    app.useGlobalFilters(new GlobalExceptionFilter());
    await app.listen(0, '127.0.0.1');
    const root = await app.getUrl();
    const payments = app.get(PaymentsService);
    function makeDue(orderCode: number) {
      return prisma.cafeDetailPayment.update({
        where: { orderCode: BigInt(orderCode) },
        data: { nextReconcileAt: new Date(0) },
      });
    }
    async function call(path: string, status: number, options: RequestInit = {}) {
      const response = await fetch(root + path, options);
      const payload = await response.json();
      assert.equal(response.status, status, JSON.stringify(payload));
      return { payload, response };
    }

    async function register() {
      const { payload } = await call('/auth/register', 201, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: `${randomUUID()}@example.test`,
          password: 'local-test-only',
        }),
      });
      ids.push(payload.user.id);
      return { Authorization: `Bearer ${payload.token}` };
    }

    const checkoutPath = '/payments/cafe-detail';
    async function deliver(data: WebhookData, valid: boolean, status = 200) {
      return call('/payments/payos/webhook', status, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: '00',
          desc: 'success',
          success: true,
          data,
          signature: valid ? await signature(data) : 'invalid',
        }),
      });
    }

    try {
      await call(checkoutPath, 401, { method: 'POST' });
      const pricingPath = checkoutPath + '/pricing';
      assert.deepEqual((await call(pricingPath, 200)).payload, {
        launchPrice: 10_000,
        standardPrice: 19_000,
        launchLimit: 5,
        launchRemaining: 5,
      });
      const buyer = await register();
      const stranger = await register();
      process.env.CAFE_DETAIL_ACCESS_MODE = 'measure';
      assert.equal(
        (await call(checkoutPath, 503, { method: 'POST', headers: buyer })).payload.message,
        'PAYOS_CHECKOUT_DISABLED',
      );
      process.env.PAYOS_SMOKE_TEST_USER_ID = ids[0];
      await call(checkoutPath, 503, { method: 'POST', headers: stranger });
      assert.equal(
        (await call('/cafes/detail-quota', 200, { headers: stranger })).payload.status,
        'measure',
      );
      assert.equal(
        (await call('/cafes/detail-quota', 200, { headers: buyer })).payload.status,
        'limited',
      );
      const checkoutStartedAt = Date.now();
      const results = await Promise.all(
        Array.from({ length: 2 }, () =>
          fetch(root + checkoutPath, { method: 'POST', headers: buyer }),
        ),
      );
      const response = results.find((result) => result.status === 201)!;
      const order = await response.json();
      process.env.CAFE_DETAIL_ACCESS_MODE = 'enforce';
      delete process.env.PAYOS_SMOKE_TEST_USER_ID;
      for (const result of results.filter((result) => result !== response)) {
        assert.ok([201, 409].includes(result.status));
        const payload = await result.json();
        if (result.status === 409) assert.equal(payload.message, 'CAFE_CHECKOUT_PREPARING');
        else assert.equal(payload.orderCode, order.orderCode);
      }
      assert.equal(links.size, 1);
      assert.equal(order.amount, 10_000);
      assert.equal(amounts.get(order.orderCode), order.amount);
      const deadline = Date.parse(order.expiresAt);
      assert.equal(deadlines.get(order.orderCode), deadline / 1000);
      assert.ok(deadline >= checkoutStartedAt + 599_000);
      assert.ok(deadline <= Date.now() + 600_000);
      const resumed = (await call(checkoutPath, 201, { method: 'POST', headers: buyer })).payload;
      assert.equal(resumed.orderCode, order.orderCode);
      assert.match(order.qrImage, /^data:image\/png;base64,/);
      assert.equal(response.headers.get('cache-control'), 'private, no-store');
      const status = checkoutPath + '/' + order.orderCode;
      assert.equal((await call(status, 200, { headers: buyer })).payload.status, 'pending');
      await call(status, 404, { headers: stranger });

      const event = {
        orderCode: order.orderCode,
        amount: 10_000,
        currency: 'VND',
        description: 'Cafe Maps 30 ngay',
        paymentLinkId: links.get(order.orderCode)!,
        accountNumber: '0000000000',
        reference: 'LOCAL001',
        transactionDateTime: '2026-11-26 09:00:00',
        code: '00',
        desc: 'success',
      };
      await deliver(event, false, 400);
      await deliver({ ...event, amount: 9000 }, true);
      await deliver({ ...event, paymentLinkId: randomUUID() }, true);
      assert.equal(await prisma.cafeDetailEntitlement.count({ where: { userId: ids[0] } }), 0);

      await Promise.all([deliver(event, true), deliver(event, true)]);
      assert.equal((await call(status, 200, { headers: buyer })).payload.status, 'paid');
      const entitlement = await prisma.cafeDetailEntitlement.findUniqueOrThrow({
        where: { userId: ids[0] },
      });
      const difference = Math.abs(entitlement.expiresAt.getTime() - Date.now() - 30 * 86_400_000);
      assert.ok(difference < 5000);
      await deliver(event, true);
      assert.equal(
        (
          await prisma.cafeDetailEntitlement.findUniqueOrThrow({ where: { userId: ids[0] } })
        ).expiresAt.getTime(),
        entitlement.expiresAt.getTime(),
      );
      assert.equal(
        (await call(checkoutPath, 201, { method: 'POST', headers: buyer })).payload.status,
        'paid',
      );
      const mockPathFor = (code: number) => `${checkoutPath}/${code}/mock-complete`;
      await call(mockPathFor(order.orderCode), 404, { method: 'POST', headers: buyer });
      Object.assign(process.env, { NODE_ENV: 'development', PAYOS_MOCK_ENABLED: 'true' });
      const { payload: mockOrder } = await call(checkoutPath, 201, {
        method: 'POST',
        headers: stranger,
      });
      assert.equal(mockOrder.mock, true);
      assert.equal(mockOrder.checkoutUrl, null);
      assert.match(mockOrder.qrImage, /^data:image\/png;base64,/);
      assert.equal(links.size, 1);
      const mockPath = mockPathFor(mockOrder.orderCode);
      await call(mockPath, 404, { method: 'POST', headers: buyer });
      await Promise.all(
        Array.from({ length: 2 }, () => call(mockPath, 200, { method: 'POST', headers: stranger })),
      );
      const grant = await prisma.cafeDetailEntitlement.findUniqueOrThrow({
        where: { userId: ids[1] },
      });
      assert.ok(Math.abs(grant.expiresAt.getTime() - Date.now() - 30 * 86_400_000) < 5000);
      assert.equal(
        (await call(checkoutPath + '/' + mockOrder.orderCode, 200, { headers: stranger })).payload
          .status,
        'paid',
      );
      process.env.NODE_ENV = 'production';
      await call(mockPath, 404, { method: 'POST', headers: stranger });

      assert.equal((await call(pricingPath, 200)).payload.launchRemaining, 4);
      const englishBuyer = await register();
      const englishPath = checkoutPath + '?locale=en';
      const englishPricing = (await call(pricingPath + '?locale=en', 200)).payload;
      assert.equal(englishPricing.standardPrice, 26_000);
      assert.equal(englishPricing.displayUsd, 1);
      const englishOptions = { method: 'POST', headers: englishBuyer };
      const englishOrder = (await call(englishPath, 201, englishOptions)).payload;
      assert.equal(englishOrder.amount, englishPricing.standardPrice);
      assert.equal(englishOrder.displayUsd, englishPricing.displayUsd);
      assert.equal(amounts.get(englishOrder.orderCode), 26_000);
      assert.equal(
        (await call(englishPath, 201, englishOptions)).payload.orderCode,
        englishOrder.orderCode,
      );
      assert.equal(
        (await call(checkoutPath, 409, englishOptions)).payload.message,
        'CAFE_CHECKOUT_LOCALE_MISMATCH',
      );
      await deliver(
        {
          ...event,
          amount: 26_000,
          orderCode: englishOrder.orderCode,
          paymentLinkId: links.get(englishOrder.orderCode)!,
        },
        true,
      );
      assert.equal(
        (await call(checkoutPath + '/' + englishOrder.orderCode, 200, { headers: englishBuyer }))
          .payload.status,
        'paid',
      );
      assert.equal((await call(pricingPath, 200)).payload.launchRemaining, 4);
      const participants = await Promise.all(Array.from({ length: 5 }, () => register()));
      const batch = await Promise.all(
        participants.map(async (headers) => {
          const response = await fetch(root + checkoutPath, { method: 'POST', headers });
          return { status: response.status, payload: await response.json(), headers };
        }),
      );
      const held = batch.filter((entry) => entry.status === 201);
      assert.equal(held.length, 4);
      assert.ok(held.every(({ payload }) => payload.amount === 10_000));
      const waiting = batch.find((entry) => entry.status === 409)!;
      assert.equal(waiting.payload.message, 'CAFE_LAUNCH_OFFER_RESERVED');
      const abandoned = held.pop()!.payload;
      await prisma.cafeDetailPayment.update({
        where: { orderCode: BigInt(abandoned.orderCode) },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      await call(checkoutPath, 409, { method: 'POST', headers: waiting.headers });
      expired.add(abandoned.orderCode);
      await makeDue(abandoned.orderCode);
      await payments.reconcileDue();
      const { payload: replacement } = await call(checkoutPath, 201, {
        method: 'POST',
        headers: waiting.headers,
      });
      assert.equal(replacement.amount, 10_000);
      for (const { orderCode } of [...held.map(({ payload }) => payload), replacement]) {
        await deliver({ ...event, orderCode, paymentLinkId: links.get(orderCode)! }, true);
      }
      assert.equal((await call(pricingPath, 200)).payload.launchRemaining, 0);
      const regularBuyer = await register();
      const { payload: standard } = await call(checkoutPath, 201, {
        method: 'POST',
        headers: regularBuyer,
      });
      assert.equal(standard.amount, 19_000);
      assert.equal(amounts.get(standard.orderCode), 19_000);
      const standardEvent = {
        ...event,
        orderCode: standard.orderCode,
        paymentLinkId: links.get(standard.orderCode)!,
      };
      await deliver(standardEvent, true);
      const standardPath = checkoutPath + '/' + standard.orderCode;
      assert.equal(
        (await call(standardPath, 200, { headers: regularBuyer })).payload.status,
        'pending',
      );
      paid.add(standard.orderCode);
      unavailable.add(standard.orderCode);
      await makeDue(standard.orderCode);
      await payments.reconcileDue();
      assert.equal(
        (await call(standardPath, 200, { headers: regularBuyer })).payload.status,
        'pending',
      );
      unavailable.delete(standard.orderCode);
      partial.add(standard.orderCode);
      await makeDue(standard.orderCode);
      await payments.reconcileDue();
      assert.equal(
        (await call(standardPath, 200, { headers: regularBuyer })).payload.status,
        'pending',
      );
      partial.delete(standard.orderCode);
      await makeDue(standard.orderCode);
      await payments.reconcileDue();
      assert.equal(
        (await call(standardPath, 200, { headers: regularBuyer })).payload.status,
        'paid',
      );
      const validUntil = async () =>
        (
          await prisma.cafeDetailEntitlement.findUniqueOrThrow({
            where: { userId: ids.at(-1)! },
          })
        ).expiresAt.getTime();
      const reconciled = await validUntil();
      assert.ok(Math.abs(reconciled - Date.now() - 30 * 86_400_000) < 5000);
      await deliver({ ...standardEvent, amount: 19_000 }, true);
      assert.equal(await validUntil(), reconciled);

      const retryBuyer = await register();
      rejectCheckout = true;
      for (let attempt = 0; attempt < 6; attempt++) {
        await call(checkoutPath, 502, { method: 'POST', headers: retryBuyer });
      }
      rejectCheckout = false;
      const throttled = await call(checkoutPath, 429, { method: 'POST', headers: retryBuyer });
      assert.equal(throttled.payload.message, 'CAFE_CHECKOUT_RATE_LIMIT');
      assert.ok(Number(throttled.response.headers.get('Retry-After')) > 0);
    } finally {
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
      await prisma.$disconnect();
      await app.close();
      await new Promise<void>((resolve) => vendor.close(() => resolve()));
    }
  },
);
