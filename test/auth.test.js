import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'amifit-auth-'));
process.env.AMIFIT_DATA_DIR = dir;

const { handleAuth, getUser } = await import('../lib/auth.js');
const { checkAccess } = await import('../lib/access.js');
const { isOwner } = await import('../lib/credit.js');
const { listUsers, updateUser, deleteUser, publicUser } = await import('../lib/users.js');

const env = { PUBLIC_URL: 'https://amifitai.com', AMY_ACCESS_CODE: 'family', OWNER_EMAILS: 'boss@amifit.ir' };
const base = 'http://localhost/api/auth/';
const post = (path, body, headers = {}) => new Request(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const get = (path, headers = {}) => new Request(base + path, { headers });
const sid = (res) => /amifit_sid=([^;]*)/.exec(res.headers.get('set-cookie') || '')?.[1];
const withCookie = (token) => ({ cookie: `amifit_sid=${token}` });
const chatReq = (headers = {}) => new Request('http://localhost/api/chat', { method: 'POST', headers });

let token;
before(async () => {
  const res = await handleAuth(post('signup', { email: 'Mina@Example.com ', password: 'secret123', name: 'مینا' }), env);
  assert.equal(res.status, 200);
  token = sid(res);
  assert.ok(token);
});

test('signup stores a hashed password and sets a secure HttpOnly cookie', async () => {
  const raw = JSON.parse(readFileSync(join(dir, 'users.json'), 'utf8'));
  const u = raw.users.find((x) => x.email === 'mina@example.com');
  assert.ok(u.passwordHash.startsWith('scrypt$'));
  assert.doesNotMatch(JSON.stringify(raw), /secret123/);
  const res = await handleAuth(post('signup', { email: 'a@b.co', password: 'longenough' }), env);
  const c = res.headers.get('set-cookie');
  assert.match(c, /HttpOnly/); assert.match(c, /Secure/); assert.match(c, /SameSite=Lax/);
  const sessions = readFileSync(join(dir, 'sessions.json'), 'utf8');
  assert.doesNotMatch(sessions, new RegExp(sid(res)));
});

test('signup validation', async () => {
  assert.equal((await (await handleAuth(post('signup', { email: 'bad', password: 'secret123' }), env)).json()).error, 'bad_email');
  assert.equal((await (await handleAuth(post('signup', { email: 'x@y.zz', password: 'short' }), env)).json()).error, 'password_short');
  const dup = await handleAuth(post('signup', { email: 'MINA@example.com', password: 'secret123' }), env);
  assert.equal(dup.status, 409);
  assert.equal((await handleAuth(post('signup', { email: 'c@d.ee', password: 'secret123' }), { ...env, SIGNUP_DISABLED: '1' })).status, 403);
});

test('login, me, wrong password, logout', async () => {
  const bad = await handleAuth(post('login', { email: 'mina@example.com', password: 'nope-nope' }), env);
  assert.equal(bad.status, 401);
  const ok = await handleAuth(post('login', { email: 'mina@example.com', password: 'secret123' }), env);
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.equal(body.user.name, 'مینا');
  assert.equal(body.user.passwordHash, undefined);
  const t = sid(ok);
  const me = await (await handleAuth(get('me', withCookie(t)), env)).json();
  assert.equal(me.user.email, 'mina@example.com');
  await handleAuth(post('logout', {}, withCookie(t)), env);
  assert.equal((await (await handleAuth(get('me', withCookie(t)), env)).json()).user, null);
});

test('too many wrong passwords are throttled', async () => {
  let last;
  for (let i = 0; i < 11; i++) last = await handleAuth(post('login', { email: 'a@b.co', password: 'wrongwrong' }, { 'x-forwarded-for': '9.9.9.9' }), env);
  assert.equal(last.status, 429);
});

test('access: signed-in users skip the access code; others still need it', () => {
  assert.equal(checkAccess(chatReq(withCookie(token)), env), null);
  assert.equal(checkAccess(chatReq(), env).status, 401);
  assert.equal(checkAccess(chatReq({ 'x-amy-code': 'family' }), env), null);
  assert.equal(checkAccess(chatReq({ cookie: 'amifit_sid=forged' }), env).status, 401);
  assert.equal(checkAccess(chatReq(), {}), null); // no code, login optional: open like before
});

test('access: LOGIN_REQUIRED and owner code', async () => {
  const strict = { ...env, AMY_ACCESS_CODE: '', LOGIN_REQUIRED: '1', AMY_OWNER_CODE: 'boss' };
  const res = checkAccess(chatReq(), strict);
  assert.equal(res.status, 401);
  assert.equal((await res.json()).needLogin, true);
  assert.equal(checkAccess(chatReq({ 'x-amy-owner': 'boss' }), strict), null);
  assert.equal(checkAccess(chatReq(withCookie(token)), strict), null);
});

test('blocked users are refused everywhere and cannot log in', async () => {
  const u = listUsers().find((x) => x.email === 'mina@example.com');
  await updateUser(u.id, { blocked: true, passwordHash: 'hack' }); // admin patch cannot touch passwordHash
  assert.equal(listUsers().find((x) => x.id === u.id).passwordHash.startsWith('scrypt$'), true);
  const res = checkAccess(chatReq(withCookie(token)), env);
  assert.equal(res.status, 403);
  assert.equal((await handleAuth(post('login', { email: 'mina@example.com', password: 'secret123' }), env)).status, 403);
  await updateUser(u.id, { blocked: false });
  assert.equal(checkAccess(chatReq(withCookie(token)), env), null);
});

test('OWNER_EMAILS alone does not make a password account admin; owner code claim does', async () => {
  const res = await handleAuth(post('signup', { email: 'boss@amifit.ir', password: 'bosspass1' }), env);
  const t = sid(res);
  assert.equal((await res.json()).user.role, 'user'); // ایمیل تأییدنشده
  const owned = { ...env, AMY_OWNER_CODE: 'boss-code' };
  assert.equal((await handleAuth(post('claim-owner', {}, { ...withCookie(t), 'x-amy-owner': 'nope' }), owned)).status, 403);
  const ok = await handleAuth(post('claim-owner', {}, { ...withCookie(t), 'x-amy-owner': 'boss-code' }), owned);
  assert.equal((await ok.json()).user.role, 'admin');
  assert.equal(isOwner(new Request('http://x/api/credit', { headers: withCookie(t) }), env), true);
  assert.equal(isOwner(new Request('http://x/api/credit', { headers: withCookie(token) }), env), false);
});

test('CSRF: cross-site or non-JSON writes are refused', async () => {
  const form = new Request(base + 'login', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{"email":"a@b.co","password":"x"}' });
  assert.equal((await handleAuth(form, env)).status, 403);
  const evil = post('login', { email: 'a@b.co', password: 'x' }, { origin: 'https://evil.example' });
  assert.equal((await handleAuth(evil, env)).status, 403);
  const mine = post('login', { email: 'nobody@b.co', password: 'xxxxxxxx' }, { origin: 'https://amifitai.com' });
  assert.equal((await handleAuth(mine, env)).status, 401);
});

test('signups can be closed from the admin settings file', async () => {
  const { updateJSON } = await import('../lib/store.js');
  await updateJSON('settings', {}, (d) => ({ ...d, signupsOpen: false }));
  assert.equal((await handleAuth(post('signup', { email: 'late@x.io', password: 'latelate1' }), env)).status, 403);
  assert.equal((await (await handleAuth(get('config'), env)).json()).signup, false);
  await updateJSON('settings', {}, (d) => ({ ...d, signupsOpen: true }));
});

test('bad cookies do not crash', async () => {
  assert.equal((await handleAuth(get('me', { cookie: 'amifit_sid=%E0%A4%A' }), env)).status, 200);
});

test('memory sync data per user', async () => {
  assert.equal((await handleAuth(get('data'), env)).status, 401);
  const put = new Request(base + 'data', { method: 'PUT', headers: { ...withCookie(token), 'content-type': 'application/json' }, body: JSON.stringify({ data: { memory: { facts: ['اسمم مینا است'], rules: [] } } }) });
  assert.equal((await handleAuth(put, env)).status, 200);
  const got = await (await handleAuth(get('data', withCookie(token)), env)).json();
  assert.deepEqual(got.data.memory.facts, ['اسمم مینا است']);
});

test('google login: redirect, state check, account creation and linking', async () => {
  const genv = { ...env, GOOGLE_CLIENT_ID: 'cid.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'gsecret' };
  const start = await handleAuth(get('google'), genv);
  assert.equal(start.status, 302);
  const loc = new URL(start.headers.get('location'));
  assert.equal(loc.host, 'accounts.google.com');
  assert.equal(loc.searchParams.get('redirect_uri'), 'https://amifitai.com/api/auth/google/callback');
  const state = loc.searchParams.get('state');

  // state اشتباه
  const bad = await handleAuth(get(`google/callback?code=c&state=${state}`, { cookie: 'amifit_gstate=other' }), genv);
  assert.match(bad.headers.get('location'), /error=google_state/);

  const idToken = (p) => `x.${Buffer.from(JSON.stringify(p)).toString('base64url')}.sig`;
  const fakeGoogle = (payload) => async (url, init) => {
    assert.equal(url, 'https://oauth2.googleapis.com/token');
    assert.match(String(init.body), /client_secret=gsecret/);
    return new Response(JSON.stringify({ id_token: idToken(payload) }), { status: 200 });
  };
  const cb = (payload) => handleAuth(get(`google/callback?code=abc&state=${state}`, { cookie: `amifit_gstate=${state}` }), genv, fakeGoogle(payload));
  const good = { iss: 'https://accounts.google.com', aud: genv.GOOGLE_CLIENT_ID, sub: 'g-1', email: 'Sara@gmail.com', email_verified: true, name: 'سارا', exp: Date.now() / 1000 + 600 };

  assert.match((await cb({ ...good, aud: 'someone-else' })).headers.get('location'), /error=google_bad/);
  const { email_verified, ...unverified } = good;
  assert.match((await cb(unverified)).headers.get('location'), /error=google_bad/);
  const ok = await cb(good);
  assert.equal(ok.headers.get('location'), '/');
  const t = /amifit_sid=([^;]+)/.exec(ok.headers.getSetCookie().join('\n'))[1];
  const me = getUser(new Request('http://x', { headers: withCookie(t) }), genv);
  assert.equal(me.email, 'sara@gmail.com');
  assert.deepEqual(me.providers, ['google']);
  // ایمیل+رمز برای حساب گوگلی: راهنمایی به ورود با گوگل
  assert.equal((await (await handleAuth(post('login', { email: 'sara@gmail.com', password: 'whatever1' }), genv)).json()).error, 'use_google');
  // حساب ایمیلی موجود با همان ایمیل به گوگل وصل می‌شود (حساب تکراری ساخته نمی‌شود)
  // و چون ایمیل آن تأیید نشده بود، رمز قبلی و نشست‌های قبلی باطل می‌شوند
  const n = listUsers().length;
  await cb({ ...good, sub: 'g-2', email: 'mina@example.com' });
  assert.equal(listUsers().length, n);
  const mina = listUsers().find((u) => u.email === 'mina@example.com');
  assert.equal(mina.googleId, 'g-2');
  assert.equal(mina.passwordHash, null);
  assert.equal(getUser(new Request('http://x', { headers: withCookie(token) }), genv), null);
  // OWNER_EMAILS با حساب گوگلی (ایمیل تأییدشده) مدیر می‌شود
  await cb({ ...good, sub: 'g-boss', email: 'boss@amifit.ir' });
  assert.equal(publicUser(listUsers().find((u) => u.email === 'boss@amifit.ir'), genv).role, 'admin');
  // گوگل در دسترس نیست
  const down = await handleAuth(get(`google/callback?code=abc&state=${state}`, { cookie: `amifit_gstate=${state}` }), genv, async () => { throw new Error('blocked'); });
  assert.match(down.headers.get('location'), /error=google_net/);
});

test('deleteUser removes the account and its sessions', async () => {
  const res = await handleAuth(post('signup', { email: 'gone@x.io', password: 'gonegone1' }), env);
  const t = sid(res);
  const id = (await res.json()).user.id;
  assert.equal(await deleteUser(id), true);
  assert.equal(getUser(new Request('http://x', { headers: withCookie(t) }), env), null);
  assert.equal(publicUser(null), null);
});
