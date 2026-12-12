import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.AMIFIT_DATA_DIR = mkdtempSync(join(tmpdir(), 'amifit-admin-'));
const { handleAdmin, _resetFails } = await import('../lib/admin.js');
const { handleConfig, saveSettings } = await import('../lib/settings.js');
const { gate, _setAccounts } = await import('../lib/usage.js');
const { handleChat } = await import('../lib/chat.js');
const { handleApps } = await import('../lib/apps.js');
const { _resetStore } = await import('../lib/store.js');

const env = { AMY_OWNER_CODE: 'boss', AI_PROVIDER: 'groq', AI_API_KEY: 'k' };
const req = (headers = {}, body, ip = '1.1.1.1') => new Request('http://x/api/admin', {
  method: body ? 'POST' : 'GET', headers: { 'x-forwarded-for': ip, ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined,
});
const owner = { 'x-amy-owner': 'boss' };
const chatReq = (ip = '9.9.9.9') => new Request('http://x/api/chat', {
  method: 'POST', headers: { 'x-forwarded-for': ip }, body: JSON.stringify({ messages: [{ role: 'user', content: 'سلام' }] }),
});

let users;
beforeEach(() => {
  process.env.AMIFIT_DATA_DIR = mkdtempSync(join(tmpdir(), 'amifit-admin-'));
  _resetStore(); _resetFails();
  users = [{ id: 'a1', name: 'Ali', email: 'ali@example.com', provider: 'google', role: 'user', blocked: false, dailyLimit: null, passwordHash: 'SECRET' }];
  _setAccounts({
    getUser: (r) => (r.headers.get('x-test-user') ? users.find((u) => u.id === r.headers.get('x-test-user')) : null),
    listUsers: async () => users,
    updateUser: async (id, patch) => { const u = users.find((x) => x.id === id); if (u) Object.assign(u, patch); return u; },
  });
});

test('strangers and wrong codes get 404; 5 wrong tries lock the IP', async () => {
  assert.equal((await handleAdmin(req(), env)).status, 404);
  for (let i = 0; i < 5; i++) assert.equal((await handleAdmin(req({ 'x-amy-owner': 'nope' }), env)).status, 404);
  assert.equal((await handleAdmin(req(owner), env)).status, 429);
  assert.equal((await handleAdmin(req(owner, null, '2.2.2.2'), env)).status, 200);
  assert.equal((await handleAdmin(req(owner, null, '3.3.3.3'), { ...env, AMY_OWNER_CODE: '' })).status, 404);
});

test('POST needs JSON from the same site', async () => {
  const body = { action: 'settings', settings: { defaultTone: 'funny' } };
  assert.equal((await handleAdmin(req({ ...owner, 'content-type': 'text/plain' }, body), env)).status, 415);
  assert.equal((await handleAdmin(req({ ...owner, origin: 'https://evil.example', host: 'amifitai.com' }, body), env)).status, 403);
  assert.equal((await handleAdmin(req({ ...owner, origin: 'https://amifitai.com', host: 'amifitai.com' }, body), env)).status, 200);
});

test('owner sees users without password hashes', async () => {
  const data = await (await handleAdmin(req(owner), env)).json();
  assert.equal(data.users.length, 1);
  assert.equal(data.users[0].email, 'ali@example.com');
  assert.ok(!JSON.stringify(data).includes('SECRET'));
  assert.equal(data.accounts, true);
});

test('settings are saved to disk, cleaned, and shown publicly', async () => {
  const res = await handleAdmin(req(owner, { action: 'settings', settings: {
    announcement: { text: 'سلام به همه', active: true }, defaultTone: 'funny', limits: { chat: '3', image: -5 },
    appLinks: { voice: 'javascript:alert(1)', creator: 'https://c.example.com' }, evil: 1,
  } }), env);
  const { settings } = await res.json();
  assert.equal(settings.limits.chat, 3);
  assert.equal(settings.limits.image, 0);
  assert.equal(settings.appLinks.voice, '');
  assert.equal(settings.evil, undefined);
  await new Promise((r) => setTimeout(r, 20));
  const disk = JSON.parse(readFileSync(join(process.env.AMIFIT_DATA_DIR, 'settings.json'), 'utf8'));
  assert.equal(disk.defaultTone, 'funny');
  const pub = await (await handleConfig(new Request('http://x/api/config'))).json();
  assert.equal(pub.announcement.text, 'سلام به همه');
  assert.equal(pub.defaultTone, 'funny');
  assert.equal(pub.systemPrompt, undefined);
  const links = await (await handleApps(new Request('http://x/api/apps'), { AMIFIT_VOICE_URL: 'https://v.example.com' })).json();
  assert.deepEqual(links, { voice: 'https://v.example.com/', creator: 'https://c.example.com/' });
});

test('daily limit, guest blocking and maintenance are enforced', async () => {
  await saveSettings({ limits: { chat: 2 } });
  const r = () => new Request('http://x', { headers: { 'x-forwarded-for': '5.5.5.5' } });
  assert.equal(await gate(r()), null);
  assert.equal(await gate(r()), null);
  assert.equal((await gate(r())).status, 429);
  assert.equal(await gate(new Request('http://x', { headers: { 'x-forwarded-for': '6.6.6.6' } })), null);

  const data = await (await handleAdmin(req(owner), env)).json();
  const guest = data.usage.people.find((p) => p.key.startsWith('ip:') && p.chat === 2);
  assert.ok(guest);
  await handleAdmin(req(owner, { action: 'control', key: guest.key, blocked: true }), env);
  assert.equal((await gate(r())).status, 403);

  await saveSettings({ maintenance: { active: true, text: 'تعمیرات' } });
  const m = await gate(new Request('http://x', { headers: { 'x-forwarded-for': '7.7.7.7' } }));
  assert.equal(m.status, 503);
  assert.match((await m.json()).error, /تعمیرات/);
});

test('signed-in users: per-user limit and block go to the account', async () => {
  await handleAdmin(req(owner, { action: 'control', key: 'u:a1', limits: { chat: 1 } }), env);
  assert.equal(users[0].dailyLimit, 1);
  const r = () => new Request('http://x', { headers: { 'x-test-user': 'a1' } });
  assert.equal(await gate(r()), null);
  assert.equal((await gate(r())).status, 429);
  await handleAdmin(req(owner, { action: 'control', key: 'u:a1', blocked: true }), env);
  assert.equal(users[0].blocked, true);
  assert.equal((await gate(r())).status, 403);
  assert.equal((await handleAdmin(req(owner, { action: 'control', key: 'u:nobody', blocked: true }), env)).status, 400);
  assert.equal((await handleAdmin(req(owner, { action: 'control', key: '../etc', blocked: true }), env)).status, 400);
});

test('chat uses the panel system prompt and default model', async () => {
  await saveSettings({ systemPrompt: 'تو دستیار باشگاه ورزشی هستی', defaultModel: 'gpt-4o-mini' });
  let sent;
  const fakeFetch = async (_url, init) => { sent = JSON.parse(init.body); return new Response('data: [DONE]\n\n'); };
  const res = await handleChat(chatReq(), env, fakeFetch);
  assert.equal(res.status, 200);
  assert.equal(sent.model, 'gpt-4o-mini');
  assert.match(sent.messages[0].content, /باشگاه ورزشی/);
});
