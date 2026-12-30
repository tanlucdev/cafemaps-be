import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  cafeHistoryPrompt,
  referencedCafeId,
  selectCafeContext,
} from '../src/cafes/ai-search/chat-history';
import { interpretCafeQuery } from '../src/cafes/ai-search/ollama';

test('follow-ups can return to the original catalog list after newer searches and chat', async () => {
  const id = '85e89ada-6484-4d43-b34b-8a081b8c9adb';
  const first = JSON.stringify({
    question: 'Quán gần Hai Bà Trưng?',
    cafes: ['WorkFlow Space Hai Bà Trưng'],
    cafeIds: [id],
    filters: {
      name: null,
      place: 'Hai Bà Trưng',
      nearMe: false,
      priceMin: 0,
      vibes: [],
      streetLookup: 'osm',
    },
  });
  const newer = JSON.stringify({
    question: 'Ở quận 1 thì sao?',
    cafes: ['Thái Yên Cafe'],
    filters: { district: 'Quận 1' },
  });
  const chat = JSON.stringify({ question: 'Cảm ơn', answer: 'Rất vui được giúp bạn.' });
  const query = 'Quay lại quán đầu tiên trong danh sách đầu tiên, mở cửa mấy giờ?';
  const context = selectCafeContext(query, chat, [first, newer]);
  assert.equal(context, first);
  assert.equal(referencedCafeId(query, context), id);
  const named = 'WorkFlow Space Hai Bà Trưng mở cửa mấy giờ?';
  assert.equal(referencedCafeId(named, chat, [first, newer]), id);
  assert.equal(
    (await interpretCafeQuery(named, chat, 'vi', [first, newer])).name,
    'WorkFlow Space Hai Bà Trưng',
  );
  assert.equal((await interpretCafeQuery(query, context)).name, 'WorkFlow Space Hai Bà Trưng');
  assert.equal(selectCafeContext('Quán đầu tiên mở cửa mấy giờ?', chat, [first, newer]), newer);
  assert.equal(selectCafeContext('Còn dưới 80k?', chat, [first, newer]), newer);
  const prompt = cafeHistoryPrompt('WorkFlow Space Hai Bà Trưng có gì?', chat, [
    first,
    newer,
    '{}',
  ]);
  assert.match(prompt, /WorkFlow Space Hai Bà Trưng/);
  assert.doesNotMatch(prompt, new RegExp(id));
  assert.doesNotMatch(prompt, /Ở quận 1 thì sao\?/);
  const active = cafeHistoryPrompt('Còn dưới 80k?', first);
  assert.match(active, /"place":"Hai Bà Trưng","priceMin":0/);
  assert.doesNotMatch(active, /"nearMe"|"vibes"|"streetLookup"|"name":null/);
});
