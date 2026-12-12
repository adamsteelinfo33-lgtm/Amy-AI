// حساب‌های کاربری Amifit (ثبت‌نام با ایمیل و رمز، یا با گوگل).
// داده در data/users.json ذخیره می‌شود؛ رمزها فقط به صورت هش (scrypt) نگه داشته می‌شوند.
// این فایل API مشترک برای پنل مدیریت هم هست: listUsers / getUserById / updateUser / deleteUser.
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { readJSONSync, updateJSON } from './store.js';

const scryptAsync = promisify(scrypt);
const USERS = 'users';
const EMPTY = { users: [] };
const PASS_MIN = 8;
const PASS_MAX = 200;

const now = () => new Date().toISOString();
const all = () => readJSONSync(USERS, EMPTY).users;

export function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

export function validEmail(email) {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function cleanName(name, fallback = '') {
  const n = String(name || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 60);
  return n || fallback;
}

// ایمیل‌هایی که در OWNER_EMAILS هستند همیشه مدیر حساب می‌شوند
export function ownerEmails(env = process.env) {
  return (env.OWNER_EMAILS || '').split(',').map(normalizeEmail).filter(Boolean);
}

// مدیر شدن با OWNER_EMAILS فقط وقتی که مالکیت ایمیل ثابت شده (ورود با گوگل)،
// چون ثبت‌نام با ایمیل+رمز ایمیل را تأیید نمی‌کند و هر کسی می‌تواند ایمیل صاحب برنامه را بنویسد.
// راه دیگرِ مدیر شدن: وارد شوید و یک بار /?owner=رمزِ-صاحب-برنامه را باز کنید (role در حساب ذخیره می‌شود).
export function roleOf(u, env = process.env) {
  if (!u) return null;
  if (u.googleId && ownerEmails(env).includes(u.email)) return 'admin';
  return u.role === 'admin' ? 'admin' : 'user';
}

// چیزی که به مرورگر یا پنل مدیریت داده می‌شود (بدون هش رمز)
export function publicUser(u, env = process.env) {
  if (!u) return null;
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    picture: u.picture || null,
    provider: u.provider,
    providers: [u.passwordHash ? 'password' : null, u.googleId ? 'google' : null].filter(Boolean),
    role: roleOf(u, env),
    blocked: !!u.blocked,
    dailyLimit: u.dailyLimit ?? null,
    createdAt: u.createdAt,
    lastLoginAt: u.lastLoginAt || null,
    lastSeenAt: u.lastSeenAt || null,
  };
}

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await scryptAsync(String(password), salt, 32);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export async function verifyPassword(password, stored) {
  const [kind, saltHex, hashHex] = String(stored || '').split('$');
  if (kind !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const got = await scryptAsync(String(password), Buffer.from(saltHex, 'hex'), expected.length);
  return timingSafeEqual(got, expected);
}

export function passwordProblem(password) {
  const p = String(password || '');
  if (p.length < PASS_MIN) return 'short';
  if (p.length > PASS_MAX) return 'long';
  return null;
}

// ---------- خواندن ----------
export function listUsers() {
  return all();
}

export function getUserById(id) {
  return all().find((u) => u.id === id) || null;
}

export function findByEmail(email) {
  const e = normalizeEmail(email);
  return all().find((u) => u.email === e) || null;
}

export function findByGoogleId(googleId) {
  return all().find((u) => u.googleId === googleId) || null;
}

// ---------- نوشتن ----------
export async function createUser({ email, name, provider, passwordHash = null, googleId = null, picture = null }) {
  const e = normalizeEmail(email);
  const user = {
    id: randomBytes(9).toString('base64url'),
    email: e,
    name: cleanName(name, e.split('@')[0]),
    picture: picture || null,
    provider,
    googleId: googleId || null,
    passwordHash: passwordHash || null,
    role: 'user',
    blocked: false,
    dailyLimit: null,
    createdAt: now(),
    lastLoginAt: null,
    lastSeenAt: null,
  };
  await updateJSON(USERS, EMPTY, (d) => {
    if (d.users.some((u) => u.email === e)) throw Object.assign(new Error('email taken'), { code: 'EMAIL_TAKEN' });
    d.users.push(user);
  });
  return user;
}

const ADMIN_FIELDS = ['name', 'role', 'blocked', 'dailyLimit'];

// patch برای پنل مدیریت: name, role ('user'|'admin'), blocked (true/false), dailyLimit (عدد یا null)
// فیلدهای داخلی (passwordHash, googleId, lastLoginAt, ...) فقط از داخل همین فایل/‌auth.js تغییر می‌کنند.
export async function updateUser(id, patch = {}, { internal = false } = {}) {
  let found = null;
  await updateJSON(USERS, EMPTY, (d) => {
    const u = d.users.find((x) => x.id === id);
    if (!u) return;
    for (const [k, v] of Object.entries(patch)) {
      if (!internal && !ADMIN_FIELDS.includes(k)) continue;
      if (k === 'name') u.name = cleanName(v, u.name);
      else if (k === 'role') u.role = v === 'admin' ? 'admin' : 'user';
      else if (k === 'blocked') u.blocked = !!v;
      else if (k === 'dailyLimit') u.dailyLimit = v === null || v === '' ? null : Math.max(0, Math.floor(Number(v) || 0));
      else u[k] = v;
    }
    found = u;
  });
  return found;
}

export async function deleteUser(id) {
  let removed = false;
  await updateJSON(USERS, EMPTY, (d) => {
    const before = d.users.length;
    d.users = d.users.filter((u) => u.id !== id);
    removed = d.users.length !== before;
  });
  if (removed) {
    const { dropUserSessions } = await import('./auth.js');
    await dropUserSessions(id);
  }
  return removed;
}

// زمان آخرین فعالیت را حداکثر هر ۵ دقیقه یک بار روی دیسک می‌نویسیم
export function touchUser(u) {
  const last = u.lastSeenAt ? Date.parse(u.lastSeenAt) : 0;
  if (Date.now() - last < 5 * 60 * 1000) return;
  updateUser(u.id, { lastSeenAt: now() }, { internal: true }).catch(() => {});
}
