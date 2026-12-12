import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleChat } from '../lib/chat.js';
import { getSystemPrompt } from '../lib/persona.js';
import { catalog, pickModel, familyOf, handleModels, _clearCache } from '../lib/models.js';

const aval = { AI_PROVIDER: 'avalai', AI_API_KEY: 'aval-key' };
function sse(chunks) {
  const body = chunks.map((c) => `data: ${JSON.stringify({ choices: [{ delta: { content: c } }] })}\n\n`).join('') + 'data: [DONE]\n\n';
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}
const req = (body) => new Request('http://x/api/chat', { method: 'POST', body: JSON.stringify(body) });
const modelsFetch = (ids) => async (url) => {
  if (url.endsWith('/models')) return Response.json({ data: ids.map((id) => ({ id })) });
  return sse(['ok']);
};

test('model families are recognised', () => {
  assert.equal(familyOf('claude-sonnet-4-5'), 'claude');
  assert.equal(familyOf('gpt-4o-mini'), 'gpt');
  assert.equal(familyOf('o3-mini'), 'gpt');
  assert.equal(familyOf('grok-4'), 'grok');
  assert.equal(familyOf('gemini-2.5-flash'), 'gemini');
  assert.equal(familyOf('nvidia/llama-3.3-nemotron-super-49b-v1'), 'nvidia');
});

test('catalog reads the gateway model list and drops non-chat models', async () => {
  _clearCache();
  const list = await catalog(aval, modelsFetch(['gpt-4o-mini', 'claude-sonnet-4-5', 'grok-4', 'gemini-2.5-flash', 'text-embedding-3-small', 'dall-e-3', 'whisper-1']));
  const values = list.map((m) => m.value);
  assert.ok(values.includes('main:claude-sonnet-4-5'));
  assert.ok(values.includes('main:grok-4'));
  assert.ok(!values.some((v) => /embedding|dall-e|whisper/.test(v)));
});

test('catalog falls back to suggestions when the gateway list fails', async () => {
  _clearCache();
  const list = await catalog(aval, async () => new Response('no', { status: 500 }));
  assert.ok(list.some((m) => m.family === 'claude'));
  assert.ok(list.some((m) => m.family === 'grok'));
});

test('direct provider keys add their own models', async () => {
  _clearCache();
  const list = await catalog({ ...aval, NVIDIA_API_KEY: 'nv', XAI_API_KEY: 'x' }, async () => new Response('no', { status: 500 }));
  assert.ok(list.some((m) => m.value.startsWith('nvidia:')));
  assert.ok(list.some((m) => m.value === 'xai:grok-4'));
});

test('AI_MODELS limits what users can pick', async () => {
  _clearCache();
  const env = { ...aval, AI_MODELS: 'gpt-4o-mini, claude-haiku-4-5' };
  const list = await catalog(env, modelsFetch(['grok-4']));
  assert.deepEqual(list.map((m) => m.model).sort(), ['claude-haiku-4-5', 'gpt-4o-mini']);
  const c = await pickModel('main:grok-4', env, modelsFetch(['grok-4']));
  assert.equal(c.model, 'gpt-4o-mini'); // not allowed → default
});

test('chat uses the model the user picked and reports it', async () => {
  _clearCache();
  let sent;
  const f = async (url, init) => {
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'gpt-4o-mini' }, { id: 'claude-sonnet-4-5' }] });
    sent = { url, body: JSON.parse(init.body) };
    return sse(['سلام']);
  };
  const res = await handleChat(req({ messages: [{ role: 'user', content: 'سلام' }], model: 'main:claude-sonnet-4-5', tone: 'funny', voice: true }), aval, f);
  assert.equal(res.status, 200);
  assert.equal(sent.url, 'https://api.avalai.ir/v1/chat/completions');
  assert.equal(sent.body.model, 'claude-sonnet-4-5');
  assert.equal(decodeURIComponent(res.headers.get('x-amifit-model')), 'claude-sonnet-4-5');
  assert.match(sent.body.messages[0].content, /شوخ‌طبع/);
  assert.match(sent.body.messages[0].content, /## جواب صوتی/);
});

test('a direct key routes to that provider', async () => {
  _clearCache();
  let sent;
  const f = async (url, init) => {
    if (url.endsWith('/models')) return new Response('', { status: 500 });
    sent = { url, auth: init.headers.authorization };
    return sse(['hi']);
  };
  await handleChat(req({ messages: [{ role: 'user', content: 'hi' }], model: 'nvidia:meta/llama-3.3-70b-instruct' }), { ...aval, NVIDIA_API_KEY: 'nv-key' }, f);
  assert.equal(sent.url, 'https://integrate.api.nvidia.com/v1/chat/completions');
  assert.equal(sent.auth, 'Bearer nv-key');
});

test('unknown tone is ignored and /api/models responds', async () => {
  assert.doesNotMatch(getSystemPrompt({}, {}, { lang: 'fa', tone: 'hack' }), /لحن انتخاب‌شده/);
  _clearCache();
  const res = await handleModels(new Request('http://x/api/models'), aval, modelsFetch(['gpt-4o-mini']));
  const data = await res.json();
  assert.equal(data.default, 'main:gpt-4o-mini');
  assert.ok(data.families.length > 5);
});
