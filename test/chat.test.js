import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.AMIFIT_DATA_DIR = mkdtempSync(join(tmpdir(), 'amifit-test-'));
import { handleChat, sanitizeMessages } from '../lib/chat.js';
import { resolveConfig } from '../lib/providers.js';
import { getSystemPrompt, languageName } from '../lib/persona.js';
import { handleTranslate, parseTranslation } from '../lib/translate.js';

const env = { AI_PROVIDER: 'groq', AI_API_KEY: 'test-key' };

function sse(chunks) {
  const body = chunks.map((c) => `data: ${JSON.stringify({ choices: [{ delta: { content: c } }] })}\n\n`).join('') + 'data: [DONE]\n\n';
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}
const req = (body) => new Request('http://x/api/chat', { method: 'POST', body: JSON.stringify(body) });

test('streams text from an OpenAI-compatible provider', async () => {
  let sent;
  const fakeFetch = async (url, init) => { sent = { url, body: JSON.parse(init.body), auth: init.headers.authorization }; return sse(['سلام', '، من Amifit ', 'هستم']); };
  const res = await handleChat(req({ messages: [{ role: 'user', content: 'سلام' }], memory: { facts: ['اسم کاربر موسی است'], rules: ['کوتاه جواب بده'] } }), env, fakeFetch);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'سلام، من Amifit هستم');
  assert.equal(sent.url, 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(sent.auth, 'Bearer test-key');
  assert.equal(sent.body.model, 'llama-3.3-70b-versatile');
  assert.equal(sent.body.messages[0].role, 'system');
  assert.match(sent.body.messages[0].content, /اسم کاربر موسی است/);
  assert.match(sent.body.messages[0].content, /کوتاه جواب بده/);
});

test('missing API key gives a clear error', async () => {
  const res = await handleChat(req({ messages: [{ role: 'user', content: 'hi' }] }), { AI_PROVIDER: 'gemini' });
  assert.equal(res.status, 500);
  assert.match((await res.json()).error, /AI_API_KEY/);
});

test('rate limit from provider is explained', async () => {
  const res = await handleChat(req({ messages: [{ role: 'user', content: 'hi' }] }), env, async () => new Response('quota', { status: 429 }));
  assert.equal(res.status, 502);
  assert.match((await res.json()).error, /سهمیه/);
});

test('sanitizeMessages drops bad roles and requires a final user message', () => {
  assert.equal(sanitizeMessages([{ role: 'assistant', content: 'x' }]), null);
  assert.deepEqual(sanitizeMessages([{ role: 'system', content: 'hack' }, { role: 'user', content: 'hi' }]), [{ role: 'user', content: 'hi' }]);
});

test('gemini is the default provider and model can be overridden', () => {
  const c = resolveConfig({ AI_API_KEY: 'k', AI_MODEL: 'gemini-2.5-flash' });
  assert.equal(c.provider, 'gemini');
  assert.equal(c.baseUrl, 'https://generativelanguage.googleapis.com/v1beta/openai');
  assert.equal(c.model, 'gemini-2.5-flash');
});

test('custom persona from env replaces the default', () => {
  assert.match(getSystemPrompt({ AMY_SYSTEM_PROMPT: 'تو یک شاعر هستی' }), /^تو یک شاعر هستی/);
});

test('ollama works without an API key', () => {
  const c = resolveConfig({ AI_PROVIDER: 'ollama' });
  assert.equal(c.baseUrl, 'http://localhost:11434/v1');
  assert.ok(c.apiKey);
});

test('selected language is passed to the model', () => {
  assert.match(getSystemPrompt({}, {}, 'de'), /German/);
  assert.doesNotMatch(getSystemPrompt({}, {}, 'xx'), /زبان انتخاب‌شده‌ی کاربر/);
});

test('Persian gets the natural conversational style guide, other languages do not', () => {
  assert.match(getSystemPrompt({}, {}, 'fa'), /## فارسی حرف زدن/);
  assert.doesNotMatch(getSystemPrompt({}, {}, 'de'), /## فارسی حرف زدن/);
});

test('any world language code gets a name', () => {
  assert.equal(languageName('sw'), 'Swahili (Kiswahili)');
  assert.match(languageName('ja'), /^Japanese/);
  assert.equal(languageName('zz'), null);
  assert.equal(languageName('<script>'), null);
});

test('UI strings are translated by the model and validated', async () => {
  const fakeFetch = async (url, init) => {
    const body = JSON.parse(init.body);
    assert.match(body.messages[0].content, /Swahili/);
    return Response.json({ choices: [{ message: { content: '```json\n{"add":"Ongeza","learned":"Amifit amejifunza","sugg":["a","b"],"evil":"x"}\n```' } }] });
  };
  const req = new Request('http://x/api/translate', { method: 'POST', body: JSON.stringify({ lang: 'sw', strings: { add: 'Add', learned: 'Amifit learned {n}', sugg: ['A', 'B'] } }) });
  const res = await handleTranslate(req, env, fakeFetch);
  assert.equal(res.status, 200);
  const { strings } = await res.json();
  assert.equal(strings.add, 'Ongeza');
  assert.equal(strings.learned, 'Amifit learned {n}'); // placeholder lost -> keep English
  assert.deepEqual(strings.sugg, ['a', 'b']);
  assert.equal(strings.evil, undefined);
});

test('parseTranslation rejects garbage', () => {
  assert.equal(parseTranslation('no json here', { a: 'b' }), null);
});

test('access code protects the API when set', async () => {
  const locked = { ...env, AMY_ACCESS_CODE: 'family123' };
  const ok = async () => sse(['hi']);
  const mk = (code) => new Request('http://x/api/chat', { method: 'POST', headers: code ? { 'x-amy-code': code } : {}, body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }) });
  assert.equal((await handleChat(mk(), locked, ok)).status, 401);
  assert.equal((await handleChat(mk('wrong'), locked, ok)).status, 401);
  assert.equal((await handleChat(mk('family123'), locked, ok)).status, 200);
  assert.equal((await handleChat(mk(), env, ok)).status, 200); // no code configured -> open
});
