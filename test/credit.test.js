import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleCredit, numericFields, pickMain } from '../lib/credit.js';

const env = { AI_PROVIDER: 'avalai', AI_API_KEY: 'aa-secret', AMY_OWNER_CODE: 'boss', AMY_ACCESS_CODE: 'family' };
const req = (headers = {}) => new Request('http://x/api/credit', { headers });
const ok = (body) => async (url, init) => { ok.last = { url, auth: init.headers.authorization }; return new Response(JSON.stringify(body), { status: 200 }); };

test('owner sees credit; key goes only to AvalAI', async () => {
  const res = await handleCredit(req({ 'x-amy-owner': 'boss' }), env, ok({ total_irt: 500000, remaining_irt: 123456.5 }));
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.main.value, 123456.5);
  assert.equal(data.main.unit, 'IRT');
  assert.equal(ok.last.url, 'https://api.avalai.ir/user/v1/credit');
  assert.equal(ok.last.auth, 'Bearer aa-secret');
  assert.doesNotMatch(JSON.stringify(data), /aa-secret/);
});

test('friends (access code only), wrong code, or no owner code configured get 404', async () => {
  const never = async () => { throw new Error('should not call AvalAI'); };
  assert.equal((await handleCredit(req({ 'x-amy-code': 'family' }), env, never)).status, 404);
  assert.equal((await handleCredit(req({ 'x-amy-owner': 'nope' }), env, never)).status, 404);
  assert.equal((await handleCredit(req({ 'x-amy-owner': 'boss' }), { ...env, AMY_OWNER_CODE: '' }, never)).status, 404);
});

test('other providers report not available', async () => {
  const res = await handleCredit(req({ 'x-amy-owner': 'boss' }), { ...env, AI_PROVIDER: 'gemini' });
  assert.deepEqual(await res.json(), { available: false, reason: 'provider' });
});

test('handles nested and string numbers defensively', () => {
  const f = numericFields({ data: { credit: '42.5', name: 'x' }, user: { id: 7 } });
  assert.deepEqual(f, [{ key: 'data.credit', value: 42.5 }, { key: 'user.id', value: 7 }]);
  assert.equal(pickMain(f).key, 'data.credit');
});

test('AvalAI error is reported', async () => {
  const res = await handleCredit(req({ 'x-amy-owner': 'boss' }), env, async () => new Response('no', { status: 401 }));
  assert.equal(res.status, 502);
});
