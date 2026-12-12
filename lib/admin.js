// API پنل مدیریت. فقط برای صاحب برنامه: رمز AMY_OWNER_CODE (سرآیند x-amy-owner)
// یا حساب مدیر (اگر بخش حساب‌ها فعال باشد، isOwner در credit.js آن را هم می‌پذیرد).
// برای بقیه همیشه 404 برمی‌گرداند، انگار چنین بخشی وجود ندارد.
import { isOwner, handleCredit } from './credit.js';
import { getSettingsSync, saveSettings, TONES } from './settings.js';
import { usageSummary, setControl, getControls, loadAccounts } from './usage.js';
import { readJSONSync } from './store.js';
import { appLinks } from './apps.js';

const json = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' },
});

// جلوی حدس زدن رمز: بعد از ۵ تلاش اشتباه از یک IP، ۱۵ دقیقه قفل
const fails = new Map();
const LOCK_MS = 15 * 60 * 1000;
const MAX_FAILS = 5;
function ipOf(request) {
  return (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || request.headers.get('x-real-ip') || 'local';
}
export function _resetFails() { fails.clear(); }

const pickUser = (u) => ({
  id: String(u.id),
  name: String(u.name || '').slice(0, 100),
  email: String(u.email || '').slice(0, 200),
  picture: typeof u.picture === 'string' && /^https:\/\//.test(u.picture) ? u.picture : '',
  provider: String(u.provider || ''),
  role: String(u.role || 'user'),
  blocked: !!u.blocked,
  dailyLimit: Number.isFinite(u.dailyLimit) ? u.dailyLimit : null,
  createdAt: u.createdAt || null,
  lastLoginAt: u.lastLoginAt || null,
  lastSeenAt: u.lastSeenAt || null,
});

// فهرست کاربران از بخش حساب‌های کاربری (اگر هست)
export async function listUsers() {
  const { listUsers: fromAccounts } = await loadAccounts();
  let arr = [];
  if (fromAccounts) arr = await fromAccounts();
  else {
    const raw = readJSONSync('users', null);
    arr = Array.isArray(raw) ? raw : Array.isArray(raw?.users) ? raw.users : [];
  }
  return (arr || []).filter((u) => u && u.id != null).map(pickUser);
}

export async function handleAdmin(request, env = process.env) {
  const ip = ipOf(request);
  const f = fails.get(ip);
  if (f && Date.now() - f.at > LOCK_MS) fails.delete(ip);
  else if (f && f.count >= MAX_FAILS) return json(429, { error: 'تلاش‌های اشتباه زیاد بود؛ ۱۵ دقیقه بعد دوباره امتحان کنید.' });

  if (!(await isOwner(request, env))) {
    if (request.headers.get('x-amy-owner')) fails.set(ip, { count: (fails.get(ip)?.count || 0) + 1, at: Date.now() });
    return json(404, { error: 'not found' });
  }
  fails.delete(ip);

  if (request.method === 'GET') {
    let credit = null;
    try { credit = await (await handleCredit(request, env)).json(); } catch { credit = { error: '—' }; }
    let users = [];
    try { users = await listUsers(); } catch (err) { console.error('[admin] users', err); }
    return json(200, {
      settings: getSettingsSync(),
      usage: usageSummary(),
      controls: getControls(),
      users,
      accounts: !!(await loadAccounts()).listUsers,
      credit,
      tones: TONES,
      env: {
        provider: (env.AI_PROVIDER || 'gemini').trim(),
        model: (env.AI_MODEL || '').trim(),
        accessCode: !!(env.AMY_ACCESS_CODE || '').trim(),
        dataDir: !!(env.AMIFIT_DATA_DIR || '').trim(),
        systemPrompt: !!(env.AMY_SYSTEM_PROMPT || '').trim(),
        appLinks: appLinks(env),
      },
    });
  }

  if (request.method !== 'POST') return json(405, { error: 'method' });
  // مدیرِ واردشده با کوکی هم مجاز است؛ پس جلوی درخواست از سایت‌های دیگر (CSRF) را می‌گیریم:
  // فقط JSON (که مرورگر بدون اجازه از سایت دیگر نمی‌فرستد) و فقط از همین آدرس
  if (!String(request.headers.get('content-type') || '').startsWith('application/json')) return json(415, { error: 'JSON لازم است.' });
  const origin = request.headers.get('origin');
  const host = request.headers.get('host');
  if (origin && host) {
    try { if (new URL(origin).host !== host) return json(403, { error: 'درخواست از جای دیگر پذیرفته نمی‌شود.' }); }
    catch { return json(403, { error: 'درخواست از جای دیگر پذیرفته نمی‌شود.' }); }
  }
  let body;
  try { body = await request.json(); } catch { return json(400, { error: 'درخواست نامعتبر است.' }); }

  if (body?.action === 'settings') {
    return json(200, { settings: await saveSettings(body.settings || {}) });
  }
  if (body?.action === 'control') {
    try {
      return json(200, { control: await setControl(body.key, body) });
    } catch {
      return json(400, { error: 'این کاربر پیدا نشد.' });
    }
  }
  return json(400, { error: 'دستور ناشناخته.' });
}
