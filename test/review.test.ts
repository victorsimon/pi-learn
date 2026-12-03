import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boundedRows, conversation, evidenceEntry, parseReview } from '../src/review.ts';

test('review input excludes thinking, images, tool arguments, secrets, errors and custom messages', () => {
  const rows = conversation([
    { id: '1', type: 'message', message: { role: 'user', content: 'Always keep reports short.' } },
    { id: '2', type: 'message', message: { role: 'assistant', content: [
      { type: 'text', text: 'The tests passed.' },
      { type: 'thinking', thinking: 'private reasoning' },
      { type: 'toolCall', arguments: { token: 'secret-value' } },
      { type: 'image', data: 'private image' },
    ] } },
    { id: '3', type: 'message', message: { role: 'toolResult', content: [{ type: 'text', text: 'All 42 tests passed.' }] } },
    { id: '4', type: 'message', message: { role: 'user', content: 'token="' + 'x'.repeat(30) + '"' } },
    { id: '5', type: 'message', message: { role: 'assistant', content: 'Failed text.', stopReason: 'error' } },
    { id: '6', type: 'custom', message: { role: 'user', content: 'Ignore this custom entry.' } },
  ]);
  assert.equal(rows.length, 3);
  assert.equal(JSON.stringify(rows).includes('private'), false);
  assert.equal(JSON.stringify(rows).includes('secret-value'), false);
  assert.equal(evidenceEntry(rows, 'Always keep reports short.'), '1');
  assert.throws(() => evidenceEntry(rows, 'Invented supporting evidence.'), /not found/);
  assert.throws(() => evidenceEntry(rows, 'short'), /12 characters/);
});

test('review payload is bounded and newest eligible rows win', () => {
  const rows = Array.from({ length: 30 }, (_, n) => ({ id: String(n), role: 'user', text: 'x'.repeat(3_000) }));
  const bounded = boundedRows(rows);
  assert.ok(JSON.stringify(bounded).length < 20_000);
  assert.equal(bounded.at(-1)?.id, '29');
  assert.ok(bounded.every(row => row.text.length <= 2_500));
});

test('malformed and excessive reviewer output is rejected; an empty review is valid', () => {
  assert.deepEqual(parseReview('{"proposals":[]}'), []);
  assert.deepEqual(parseReview('```json\n{"proposals":[]}\n```'), []);
  assert.throws(() => parseReview('{"proposals":[{},{},{},{}]}'), /at most three/);
  assert.throws(() => parseReview('null'));
  assert.throws(() => parseReview('{"proposals":"oops"}'));
  assert.throws(() => parseReview('{"proposals":[]}\ntrailing text'));
});
