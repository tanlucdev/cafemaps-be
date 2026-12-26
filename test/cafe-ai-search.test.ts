import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  candidateQuery,
  cafeSearchWhere,
  rankCafes,
} from '../src/cafes/ai-search/cafe-search.query';
test('semantic search ranks beyond the first five and keeps unindexed cafes as fallback', () => {
  const cafes = Array.from({ length: 6 }, (_, index) => ({
    id: String(index),
    distanceKm: index,
    embedding: index === 0 ? null : index === 5 ? [1, 0] : [0, 1],
  }));
  assert.deepEqual(
    rankCafes(cafes, [1, 0]).candidates.map(({ id }) => id),
    ['5', '1', '2', '3', '4'],
  );
  assert.deepEqual(
    rankCafes(cafes, null).candidates.map(({ id }) => id),
    ['0', '1', '2', '3', '4'],
  );
  assert.equal(
    rankCafes(
      cafes.map((cafe) => ({ ...cafe, embedding: null })),
      [1, 0],
    ).semantic,
    false,
  );
  const nearby = { lat: 10.77, lng: 106.7, radiusKm: 2 };
  const where = cafeSearchWhere({
    district: null,
    name: null,
    openNow: false,
    vibes: ['quiet|yên tĩnh'],
    purposes: [],
    priceMin: 50000,
    priceMax: 100000,
    nearby,
  });
  const plain = candidateQuery(where, nearby, false).sql;
  assert.match(plain, /c\.is_published AND NOT c\.is_hidden/);
  assert.match(plain, /ST_DWithin/);
  assert.match(plain, /c\.price_min >= .*c\.price_max <=/s);
  assert.doesNotMatch(plain, /cafe_search_embeddings/);
  assert.doesNotMatch(candidateQuery(where, nearby, true).sql, /LIMIT/);
});
test('local inference speaks Ollama HTTP without API credentials', async () => {
  const { createServer } = await import('node:http');
  const { interpretCafeQuery } = await import('../src/cafes/ai-search/ollama');
  const { embedCafePreference } = await import('../src/cafes/ai-search/embeddings');
  const seen: { url: string | undefined; authorization: string | undefined; body: any }[] = [];
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    seen.push({ url: req.url, authorization: req.headers.authorization, body });
    res.setHeader('Content-Type', 'application/json');
    const street = body.messages?.at(-1)?.content?.includes('điẹn biên phủ');
    const text = body.messages?.at(-1)?.content;
    const chat = text === 'Cold brew là gì?' || text === 'Ai vô địch World Cup?';
    const intent = {
      action: chat ? 'chat' : 'search',
      answer: chat ? 'Cold brew là cà phê được ngâm chiết xuất bằng nước lạnh.' : null,
      previousOnly: false,
      nearMe: true,
      openNow: false,
      radiusKm: null,
      priceMin: 50_000,
      priceMax: 100_000,
      district: street ? 'Điện Biên Phủ' : null,
      name: null,
      place: null,
      vibes: [],
      purposes: [],
      atmosphereDetails: 'yên tĩnh',
    };
    res.end(
      JSON.stringify(
        req.url === '/api/chat'
          ? { message: { content: JSON.stringify(intent) } }
          : { embeddings: [Array.from({ length: 1024 }, (_, i) => Number(i === 0))] },
      ),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert(address && typeof address !== 'string');
  const previousUrl = process.env.CAFE_AI_OLLAMA_URL;
  process.env.CAFE_AI_OLLAMA_URL = `http://127.0.0.1:${address.port}`;
  try {
    const intent = await interpretCafeQuery('Quán gần tôi, giá 50–100k, yên tĩnh');
    assert.equal(intent.priceMin, 50_000);
    assert.equal((await interpretCafeQuery('CafeMaps có bao nhiêu quán cà phê?')).action, 'count');
    assert.deepEqual(intent.vibes, ['quiet']);
    assert.equal(intent.preference, null);
    const context = JSON.stringify({
      filters: {
        district: 'Quận 3',
        name: null,
        nearMe: false,
        radiusKm: null,
        openNow: false,
        vibes: ['yên tĩnh'],
        purposes: [],
        priceMin: 50000,
        priceMax: 100000,
      },
      cafes: ['Quán A', 'Quán B'],
    });
    const workspace = await interpretCafeQuery(
      'Quán nào rộng rãi phù hợp làm việc',
      JSON.stringify({
        filters: { ...JSON.parse(context).filters, district: null, place: 'Hai Bà Trưng' },
      }),
    );
    assert.equal(workspace.action, 'search');
    assert.equal(workspace.place, 'Hai Bà Trưng');
    assert.equal(workspace.preference, 'rộng rãi');
    assert.deepEqual(workspace.purposes, ['work']);
    assert.equal((await interpretCafeQuery('Quán nào rộng rãi phù hợp làm việc')).action, 'search');
    assert.equal(
      (await interpretCafeQuery('Quán đầu tiên mở cửa mấy giờ?', context)).name,
      'Quán A',
    );
    assert.deepEqual(
      (await interpretCafeQuery('Có quán nào phù hợp học bài không?', context)).purposes,
      ['study'],
    );
    const elsewhere = await interpretCafeQuery(
      'Còn quán rộng rãi để làm việc ở Quận 1 thì sao?',
      context,
    );
    assert.equal(elsewhere.district, 'Quận 1');
    assert.equal(elsewhere.place, null);
    const outlets = await interpretCafeQuery(
      'Trong mấy quán đó có quán nào có ổ cắm không?',
      context,
    );
    assert.equal(outlets.previousOnly, true);
    assert.equal(outlets.requiresPowerOutlet, true);
    const outletBudget = await interpretCafeQuery(
      'Còn dưới 70k không?',
      JSON.stringify({ filters: { ...JSON.parse(context).filters, requiresPowerOutlet: true } }),
    );
    assert.equal(outletBudget.requiresPowerOutlet, true);
    assert.match(
      cafeSearchWhere({ ...outlets, nearby: null }).sql,
      /unnest/,
    );
    const refined = await interpretCafeQuery('Còn dưới 70k không?', context);
    assert.equal(refined.district, 'Quận 3');
    assert.equal(refined.priceMin, null);
    assert.equal(refined.priceMax, 70000);
    assert.deepEqual(refined.vibes, ['quiet']);
    assert.equal((await interpretCafeQuery('Quán thứ hai thì sao?', context)).name, 'Quán B');
    const restricted = await interpretCafeQuery(
      'Trong mấy quán đó, có quán nào dưới 70k không?',
      context,
    );
    assert.equal(restricted.action, 'search');
    assert.equal(restricted.previousOnly, true);
    assert.deepEqual(restricted.vibes, ['quiet']);
    const { CafeAiSearchService } = await import('../src/cafes/ai-search/cafe-ai-search.service');
    const previousEnabled = process.env.CAFE_AI_SEARCH_ENABLED;
    process.env.CAFE_AI_SEARCH_ENABLED = 'true';
    try {
      const service = new CafeAiSearchService(
        {} as ConstructorParameters<typeof CafeAiSearchService>[0],
      );
      for (const query of [
        'Thời tiết ở TP.HCM thế nào?',
        'Quán thứ hai thì sao?',
        'Quán nào mở lúc 23 giờ tối mai?',
        'Ai vô địch World Cup?',
      ]) {
        assert.deepEqual(await service.search({ query, locale: 'vi' }), {
          status: 'chat',
          message:
            'Mình chưa có đủ thông tin để trả lời câu này. Nếu bạn đang hỏi về một quán, gửi mình tên quán hoặc khu vực nhé.',
        });
      }
      assert.deepEqual(await service.search({ query: 'Cold brew là gì?', locale: 'vi' }), {
        status: 'chat',
        message: 'Cold brew là cà phê được ngâm chiết xuất bằng nước lạnh.',
      });
    } finally {
      if (previousEnabled === undefined) delete process.env.CAFE_AI_SEARCH_ENABLED;
      else process.env.CAFE_AI_SEARCH_ENABLED = previousEnabled;
    }
    const street = await interpretCafeQuery('có quán nào gần điẹn biên phủ không');
    assert.equal(street.nearMe, false);
    assert.equal(street.district, null);
    assert.equal(street.place, 'Điện Biên Phủ');
    const streetWhere = cafeSearchWhere({
      ...street,
      nearby: null,
    });
    assert.match(streetWhere.sql, /translate\(lower\(coalesce\(c\.address/);
    assert(streetWhere.values.includes('dien bien phu'));
    assert.doesNotMatch(streetWhere.sql, /ST_DWithin/);
    const stale = JSON.stringify({ filters: { district: 'Quận Hoàng Mai', nearMe: true } });
    for (const [query, place, city] of [
      ['Vậy có quán nào gần đường cách mạng tháng 8 không', 'Cách Mạng Tháng 8', null],
      ['Vậy có quán nào gần đường 2 bà trưng không', 'Hai Bà Trưng', null],
      ['hai bà trưng hồ chí minh', 'Hai Bà Trưng', 'Hồ Chí Minh'],
    ] as const) {
      const location = await interpretCafeQuery(query, stale);
      assert.equal(location.action, 'search');
      assert.equal(location.place, place);
      assert.equal(location.city, city);
      assert.equal(location.district, null);
      assert.equal(location.nearMe, false);
    }
    const vector = await embedCafePreference('quán có nắng chiều');
    assert.equal(vector.length, 1024);
    assert.deepEqual(
      seen.map(({ url, authorization }) => [url, authorization]),
      [
        ['/api/chat', undefined],
        ['/api/chat', undefined],
        ['/api/chat', undefined],
        ['/api/embed', undefined],
      ],
    );
    assert.equal(seen[0].body.stream, false);
    assert.match(seen[3].body.input[0], /Query: quán có nắng chiều/);
  } finally {
    if (previousUrl === undefined) delete process.env.CAFE_AI_OLLAMA_URL;
    else process.env.CAFE_AI_OLLAMA_URL = previousUrl;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
test('Workers AI uses hosted inference and stops retrying after the Free allowance is exhausted', async (t) => {
  const { interpretCafeQuery } = await import('../src/cafes/ai-search/ollama');
  const { embedCafeText } = await import('../src/cafes/ai-search/embeddings');
  const { getEmbeddingModel, AiQuotaExhaustedError } =
    await import('../src/cafes/ai-search/inference');
  const env = {
    CAFE_AI_PROVIDER: 'cloudflare',
    CLOUDFLARE_ACCOUNT_ID: '0'.repeat(32),
    CLOUDFLARE_WORKERS_AI_TOKEN: 'test-token',
  };
  for (const [key, value] of Object.entries(env)) {
    const prior = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (prior === undefined) delete process.env[key];
      else process.env[key] = prior;
    });
  }
  const calls: string[] = [];
  let exhausted = false;
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push(url);
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer test-token');
    const body = JSON.parse(String(init.body));
    if (exhausted)
      return Response.json({ success: false, errors: [{ code: 3036 }] }, { status: 429 });
    if (url.endsWith('/@cf/meta/llama-3.3-70b-instruct-fp8-fast')) {
      assert.equal(body.response_format.type, 'json_schema');
      const filters = body.response_format.json_schema.anyOf[0].properties;
      assert.equal(filters.vibes.maxItems, filters.vibes.items.enum.length);
      assert.equal(filters.purposes.maxItems, filters.purposes.items.enum.length);
      return Response.json({
        success: true,
        result: { response: { action: 'chat', answer: 'Xin chào!' } },
      });
    }
    assert(url.endsWith('/@cf/qwen/qwen3-embedding-0.6b'));
    assert.deepEqual(body.text, ['quán yên tĩnh']);
    return Response.json({
      success: true,
      result: { data: [Array.from({ length: 1024 }, (_, i) => Number(i === 0))] },
    });
  });
  assert.equal((await interpretCafeQuery('Xin chào!')).answer, 'Xin chào!');
  assert.equal((await embedCafeText(['quán yên tĩnh']))[0].length, 1024);
  assert.match(getEmbeddingModel(), /^workers-ai:/);
  exhausted = true;
  await assert.rejects(interpretCafeQuery('Xin chào!'), AiQuotaExhaustedError);
  await assert.rejects(embedCafeText(['quán yên tĩnh']), AiQuotaExhaustedError);
  const direct = await interpretCafeQuery('Có quán nào ở Quận 1, giá 50–100k, có ổ cắm không?');
  assert.deepEqual([direct.district, direct.priceMin, direct.priceMax, direct.requiresPowerOutlet],
    ['Quận 1', 50_000, 100_000, true]);
  const { catalogFilterIntent } = await import('../src/cafes/ai-search/ollama');
  const fallback = catalogFilterIntent('Tìm quán ở Quận 1, yên tĩnh, có nắng chiều', undefined, true);
  assert.deepEqual([fallback?.district, fallback?.vibes], ['Quận 1', ['quiet']]);
  assert.equal(catalogFilterIntent('Tìm quán Quận 1 hoặc Quận 3, có ổ cắm', undefined, true), null);
  const work = await interpretCafeQuery('phù hợp ngồi làm việc');
  const streetWork = await interpretCafeQuery('Quán ở đường trường sa phù hợp ngồi làm veic65 á', JSON.stringify({ filters: { ...work, district: 'Quận 1' } }));
  assert.deepEqual([work.purposes, streetWork.purposes, streetWork.place, streetWork.district], [['work'], ['work'], 'trường sa', null]);
  const reading = await interpretCafeQuery('Quán nào thiên nhiên phù hợp đọc sách');
  assert.deepEqual([reading.vibes, reading.preference], [['nature'], 'phù hợp đọc sách']);
  const previous = { ...reading, place: 'Hai Bà Trưng', nearMe: true, radiusKm: 2, priceMax: 80000 };
  const followUp = await interpretCafeQuery('Ở quận 1 thì sao?', JSON.stringify({ filters: previous }));
  assert.deepEqual([followUp.district, followUp.place, followUp.radiusKm, followUp.nearMe], ['Quận 1', null, null, false]);
  assert.deepEqual([followUp.vibes, followUp.preference, followUp.priceMax], [['nature'], reading.preference, 80000]);
  assert.equal(calls.length, 3);
});
