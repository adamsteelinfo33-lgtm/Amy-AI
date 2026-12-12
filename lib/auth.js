// ورود و ثبت‌نام Amifit: ایمیل + رمز، و ورود با گوگل.
// نشست با کوکی HttpOnly به نام amifit_sid نگه داشته می‌شود (۳۰ روز). خود توکن ذخیره نمی‌شود، فقط هش آن.
//
// مسیرها (همه زیر /api/auth/):
//   GET  config            کدام روش‌های ورود فعال‌اند
//   GET  me                کاربر واردشده یا null
//   POST signup            {email, password, name}
//   POST login             {email, password}
//   POST logout
//   POST password          {current, password}   عوض کردن رمز
//   POST claim-owner       با هدر x-amy-owner (رمز صاحب برنامه): حساب فعلی مدیر می‌شود
//   GET  google            رفتن به صفحه‌ی ورود گوگل
//   GET  google/callback   برگشت از گوگل
//   GET/PUT data           حافظه‌ی Amifit (و تنظیمات) برای همگام‌سازی بین دستگاه‌ها
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readJSONSync, updateJSON } from './store.js';
import {
  createUser, findByEmail, findByGoogleId, getUserById, hashPassword, normalizeEmail, passwordProblem,
  publicUser, touchUser, updateUser, validEmail, verifyPassword,
} from './users.js';

export const COOKIE = 'amifit_sid';
const STATE_COOKIE = 'amifit_gstate';
const SESSION_DAYS = 30;
const SESSIONS = 'sessions';
const EMPTY_SESSIONS = { sessions: {} };
const DATA_MAX = 256 * 1024;
const SESSIONS_PER_USER = 10;

const sha = (s) => createHash('sha256').update(String(s)).digest('hex');

function json(status, body, headers = {}) {
  const h = new Headers({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  return new Response(JSON.stringify(body), { status, headers: h });
}

function redirect(location, cookies = []) {
  const h = new Headers({ location, 'cache-control': 'no-store' });
  for (const c of cookies) h.append('set-cookie', c);
  return new Response(null, { status: 302, headers: h });
}

export function parseCookies(request) {
  const out = {};
  for (const part of (request.headers.get('cookie') || '').split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    try {
      out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      // کوکی خراب را نادیده بگیر
    }
  }
  return out;
}

// آدرس عمومی سایت (برای لینک برگشت گوگل). بهتر است PUBLIC_URL تنظیم شود، مثلاً https://amifitai.com
export function publicUrl(request, env = process.env) {
  if (env.PUBLIC_URL) return env.PUBLIC_URL.replace(/\/+$/, '');
  const proto = (request.headers.get('x-forwarded-proto') || new URL(request.url).protocol.replace(':', '')).split(',')[0].trim();
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host') || new URL(request.url).host;
  return `${proto}://${host}`;
}

function isHttps(request, env) {
  return publicUrl(request, env).startsWith('https://');
}

function cookie(request, env, name, value, maxAge) {
  return [
    `${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAge}`,
    isHttps(request, env) ? 'Secure' : null,
  ].filter(Boolean).join('; ');
}

// ---------- نشست‌ها ----------
export async function createSession(userId) {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = Date.now() + SESSION_DAYS * 864e5;
  await updateJSON(SESSIONS, EMPTY_SESSIONS, (d) => {
    const t = Date.now();
    for (const [k, s] of Object.entries(d.sessions)) if (s.expiresAt < t) delete d.sessions[k];
    // هر کاربر حداکثر ۱۰ دستگاهِ واردشده؛ قدیمی‌ترین‌ها خارج می‌شوند
    const mine = Object.entries(d.sessions).filter(([, s]) => s.userId === userId).sort((a, b) => a[1].expiresAt - b[1].expiresAt);
    for (const [k] of mine.slice(0, Math.max(0, mine.length - SESSIONS_PER_USER + 1))) delete d.sessions[k];
    d.sessions[sha(token)] = { userId, createdAt: new Date().toISOString(), expiresAt };
  });
  return token;
}

export async function dropSession(token) {
  if (!token) return;
  await updateJSON(SESSIONS, EMPTY_SESSIONS, (d) => { delete d.sessions[sha(token)]; });
}

export async function dropUserSessions(userId) {
  await updateJSON(SESSIONS, EMPTY_SESSIONS, (d) => {
    for (const [k, s] of Object.entries(d.sessions)) if (s.userId === userId) delete d.sessions[k];
  });
}

// کاربر خامِ ذخیره‌شده برای این درخواست (یا null). همزمان (sync) است تا checkAccess هم sync بماند.
export function getUserRecord(request) {
  const token = parseCookies(request)[COOKIE];
  if (!token) return null;
  const s = readJSONSync(SESSIONS, EMPTY_SESSIONS).sessions[sha(token)];
  if (!s || s.expiresAt < Date.now()) return null;
  return getUserById(s.userId);
}

// کاربر واردشده برای این درخواست (بدون هش رمز) یا null. کاربر مسدود هم برگردانده می‌شود (blocked: true).
export function getUser(request, env = process.env) {
  const u = getUserRecord(request);
  if (u) touchUser(u);
  return publicUser(u, env);
}

export function isAdmin(request, env = process.env) {
  const u = getUser(request, env);
  return !!u && !u.blocked && u.role === 'admin';
}

// ---------- محدودیت تلاش‌ها (ساده، در حافظه) ----------
// IP واقعی = آخرین مقدار X-Forwarded-For (که پراکسی لیارا اضافه می‌کند)؛ مقدارهای قبلی را خود کاربر می‌تواند بنویسد.
export function clientIp(request) {
  const parts = (request.headers.get('x-forwarded-for') || '').split(',').map((x) => x.trim()).filter(Boolean);
  return parts[parts.length - 1] || 'local';
}

function limiter(max, windowMs) {
  const hits = new Map();
  return {
    blocked(key) {
      const f = hits.get(key);
      if (!f || Date.now() - f.first > windowMs) { hits.delete(key); return false; }
      return f.count >= max;
    },
    hit(key) {
      const f = hits.get(key);
      if (!f || Date.now() - f.first > windowMs) {
        hits.delete(key);
        hits.set(key, { count: 1, first: Date.now() });
        // قدیمی‌ترین‌ها را دور بریز (Map به ترتیب اضافه شدن است)
        while (hits.size > 10000) hits.delete(hits.keys().next().value);
      } else f.count++;
    },
    reset(key) { hits.delete(key); },
  };
}
const loginByIp = limiter(30, 15 * 60 * 1000);
const loginByEmail = limiter(10, 15 * 60 * 1000);
const signupByIp = limiter(20, 60 * 60 * 1000);

// ---------- ورود با گوگل ----------
export function googleEnabled(env = process.env) {
  return !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

function decodeJwtPayload(jwt) {
  const part = String(jwt || '').split('.')[1];
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
}

async function googleStart(request, env) {
  if (!googleEnabled(env)) return redirect('/login?error=google_off');
  const state = randomBytes(16).toString('base64url');
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: `${publicUrl(request, env)}/api/auth/google/callback`,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
  });
  return redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`, [cookie(request, env, STATE_COOKIE, state, 600)]);
}

async function googleCallback(request, env, fetchImpl) {
  const url = new URL(request.url);
  const clearState = cookie(request, env, STATE_COOKIE, '', 0);
  const fail = (code) => redirect(`/login?error=${code}`, [clearState]);
  if (!googleEnabled(env)) return fail('google_off');
  const state = url.searchParams.get('state');
  const code = url.searchParams.get('code');
  if (!state || !code || parseCookies(request)[STATE_COOKIE] !== state) return fail('google_state');

  let payload;
  try {
    // id_token مستقیم از سرور گوگل (روی HTTPS) گرفته می‌شود، پس طبق مستندات گوگل نیازی به بررسی امضا نیست
    const res = await fetchImpl('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: `${publicUrl(request, env)}/api/auth/google/callback`,
        grant_type: 'authorization_code',
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`token ${res.status}`);
    payload = decodeJwtPayload((await res.json()).id_token);
  } catch (err) {
    console.error('google login failed:', err.message);
    return fail('google_net');
  }
  const issOk = payload.iss === 'https://accounts.google.com' || payload.iss === 'accounts.google.com';
  if (!issOk || payload.aud !== env.GOOGLE_CLIENT_ID || !payload.sub || !payload.email || payload.email_verified !== true
      || (payload.exp && payload.exp * 1000 < Date.now())) {
    return fail('google_bad');
  }

  let user = findByGoogleId(payload.sub) || findByEmail(payload.email);
  if (user) {
    const patch = { googleId: payload.sub, picture: payload.picture || user.picture || null, lastLoginAt: new Date().toISOString() };
    if (!user.googleId && user.passwordHash) {
      // حساب با ایمیل+رمز ساخته شده بود ولی ایمیلش تأیید نشده بود. صاحب واقعی ایمیل (که گوگل تأییدش کرده) حساب را می‌گیرد:
      // رمز قبلی و همه‌ی نشست‌ها باطل می‌شوند تا اگر کس دیگری با ایمیل او ثبت‌نام کرده بود، دیگر راهی نداشته باشد.
      patch.passwordHash = null;
      await dropUserSessions(user.id);
    }
    user = await updateUser(user.id, patch, { internal: true });
  } else {
    user = await createUser({ email: payload.email, name: payload.name, provider: 'google', googleId: payload.sub, picture: payload.picture });
    await updateUser(user.id, { lastLoginAt: new Date().toISOString() }, { internal: true });
  }
  if (user.blocked) return fail('blocked');
  const token = await createSession(user.id);
  return redirect('/', [clearState, cookie(request, env, COOKIE, token, SESSION_DAYS * 86400)]);
}

// ---------- ایمیل و رمز ----------
// بدنه‌ی JSON با سقف اندازه (بیشتر از سقف خوانده نمی‌شود)
async function readBody(request, max = DATA_MAX + 1024) {
  if (Number(request.headers.get('content-length') || 0) > max) return null;
  try {
    const reader = request.body?.getReader();
    if (!reader) return null;
    const chunks = [];
    let size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > max) { reader.cancel().catch(() => {}); return null; }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return null;
  }
}

// پنل مدیریت می‌تواند ثبت‌نام را در data/settings.json ببندد (signupsOpen: false)
function signupOpen(env) {
  if (env.SIGNUP_DISABLED === '1') return false;
  try {
    return readJSONSync('settings', {})?.signupsOpen !== false;
  } catch {
    return true;
  }
}

async function signup(request, env) {
  if (!signupOpen(env)) return json(403, { error: 'signup_closed' });
  const ip = clientIp(request);
  if (signupByIp.blocked(ip)) return json(429, { error: 'too_many' });
  const body = await readBody(request, 4096);
  if (!body) return json(400, { error: 'bad_request' });
  const email = normalizeEmail(body.email);
  if (!validEmail(email)) return json(400, { error: 'bad_email' });
  const problem = passwordProblem(body.password);
  if (problem) return json(400, { error: `password_${problem}` });
  if (findByEmail(email)) return json(409, { error: 'email_taken' });
  signupByIp.hit(ip);
  let user;
  try {
    user = await createUser({ email, name: body.name, provider: 'password', passwordHash: await hashPassword(body.password) });
  } catch (err) {
    if (err.code === 'EMAIL_TAKEN') return json(409, { error: 'email_taken' });
    throw err;
  }
  await updateUser(user.id, { lastLoginAt: new Date().toISOString() }, { internal: true });
  const token = await createSession(user.id);
  return json(200, { user: publicUser(getUserById(user.id), env) }, { 'set-cookie': cookie(request, env, COOKIE, token, SESSION_DAYS * 86400) });
}

async function login(request, env) {
  const body = await readBody(request, 4096);
  if (!body) return json(400, { error: 'bad_request' });
  const email = normalizeEmail(body.email);
  const ip = clientIp(request);
  if (loginByIp.blocked(ip) || loginByEmail.blocked(email)) return json(429, { error: 'too_many' });
  const user = findByEmail(email);
  const ok = user?.passwordHash ? await verifyPassword(body.password || '', user.passwordHash) : false;
  if (!ok) {
    loginByIp.hit(ip);
    loginByEmail.hit(email);
    // اگر حساب فقط با گوگل ساخته شده، راهنمایی کنیم
    if (user && !user.passwordHash && user.googleId) return json(401, { error: 'use_google' });
    return json(401, { error: 'wrong_login' });
  }
  loginByEmail.reset(email);
  if (user.blocked) return json(403, { error: 'blocked' });
  await updateUser(user.id, { lastLoginAt: new Date().toISOString() }, { internal: true });
  const token = await createSession(user.id);
  return json(200, { user: publicUser(getUserById(user.id), env) }, { 'set-cookie': cookie(request, env, COOKIE, token, SESSION_DAYS * 86400) });
}

async function logout(request, env) {
  await dropSession(parseCookies(request)[COOKIE]);
  return json(200, { ok: true }, { 'set-cookie': cookie(request, env, COOKIE, '', 0) });
}

async function changePassword(request, env) {
  const user = getUserRecord(request);
  if (!user) return json(401, { error: 'need_login' });
  const body = await readBody(request, 4096);
  if (!body) return json(400, { error: 'bad_request' });
  if (user.passwordHash && !(await verifyPassword(body.current || '', user.passwordHash))) return json(401, { error: 'wrong_login' });
  const problem = passwordProblem(body.password);
  if (problem) return json(400, { error: `password_${problem}` });
  await updateUser(user.id, { passwordHash: await hashPassword(body.password) }, { internal: true });
  // همه‌ی دستگاه‌های دیگر خارج شوند، این دستگاه با نشست تازه بماند
  await dropUserSessions(user.id);
  const token = await createSession(user.id);
  return json(200, { ok: true }, { 'set-cookie': cookie(request, env, COOKIE, token, SESSION_DAYS * 86400) });
}

// حافظه‌ی همگام (یادداشت‌ها و قانون‌های Amifit و تنظیمات کوچک) برای هر کاربر
async function userData(request) {
  const user = getUserRecord(request);
  if (!user) return json(401, { error: 'need_login' });
  const name = `userdata-${user.id}`;
  if (request.method === 'GET') return json(200, readJSONSync(name, { data: null, updatedAt: null }));
  if (request.method !== 'PUT' && request.method !== 'POST') return json(405, { error: 'method' });
  const body = await readBody(request);
  if (!body || typeof body.data !== 'object') return json(400, { error: 'bad_request' });
  if (JSON.stringify(body.data).length > DATA_MAX) return json(413, { error: 'too_big' });
  const saved = { data: body.data, updatedAt: new Date().toISOString() };
  await updateJSON(name, null, () => saved);
  return json(200, { ok: true, updatedAt: saved.updatedAt });
}

// صاحب برنامه (با رمز AMY_OWNER_CODE) حساب فعلی خودش را مدیر می‌کند
async function claimOwner(request, env) {
  const user = getUserRecord(request);
  if (!user) return json(401, { error: 'need_login' });
  const expected = (env.AMY_OWNER_CODE || '').trim();
  const given = (request.headers.get('x-amy-owner') || '').trim();
  const d = (x) => createHash('sha256').update(x).digest();
  if (!expected || !given || !timingSafeEqual(d(given), d(expected))) return json(403, { error: 'wrong_code' });
  await updateUser(user.id, { role: 'admin' });
  return json(200, { user: publicUser(getUserById(user.id), env) });
}

// جلوگیری از CSRF: درخواست‌های تغییردهنده باید JSON باشند و از همین سایت بیایند
function sameSiteWrite(request, env) {
  const type = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') return false;
  const origin = request.headers.get('origin');
  if (!origin || origin === 'null') return !origin;
  try {
    const host = new URL(origin).host;
    const own = [new URL(publicUrl(request, env)).host, request.headers.get('x-forwarded-host'), request.headers.get('host')];
    return own.filter(Boolean).includes(host);
  } catch {
    return false;
  }
}

export function authConfig(env = process.env) {
  return {
    password: true,
    google: googleEnabled(env),
    signup: signupOpen(env),
    required: env.LOGIN_REQUIRED === '1',
  };
}

export async function handleAuth(request, env = process.env, fetchImpl = fetch) {
  const path = new URL(request.url).pathname.replace(/^\/api\/auth\/?/, '').replace(/\/+$/, '');
  const m = request.method;
  try {
    if (path === 'config' && m === 'GET') return json(200, authConfig(env));
    if (path === 'me' && m === 'GET') return json(200, { user: getUser(request, env), config: authConfig(env) });
    if (path === 'google' && m === 'GET') return await googleStart(request, env);
    if (path === 'google/callback' && m === 'GET') return await googleCallback(request, env, fetchImpl);
    if ((m === 'POST' || m === 'PUT') && !sameSiteWrite(request, env)) return json(403, { error: 'bad_origin' });
    if (path === 'data') return await userData(request);
    if (m !== 'POST') return json(404, { error: 'not found' });
    if (path === 'signup') return await signup(request, env);
    if (path === 'login') return await login(request, env);
    if (path === 'logout') return await logout(request, env);
    if (path === 'password') return await changePassword(request, env);
    if (path === 'claim-owner') return await claimOwner(request, env);
    return json(404, { error: 'not found' });
  } catch (err) {
    console.error('auth error:', err);
    return json(500, { error: 'server' });
  }
}
