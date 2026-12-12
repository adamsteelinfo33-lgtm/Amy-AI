// شمارش مصرف روزانه (پیام، عکس، ویدئو) برای هر نفر، و اعمال سقف‌ها و مسدودی‌ها از پنل مدیریت.
// هر نفر: اگر وارد حساب شده باشد با شناسهٔ کاربر (u:...)، وگرنه با هش IP (ip:...) شناخته می‌شود.
// مسدودی و سقف کاربرانِ حساب‌دار در خود حساب (users.json، فیلدهای blocked و dailyLimit) نگه داشته می‌شود؛
// برای مهمان‌ها در controls.json.
import { createHash } from 'node:crypto';
import { readJSONSync, updateJSON } from './store.js';
import { getSettingsSync } from './settings.js';

export const KINDS = ['chat', 'image', 'video'];
const KEEP_DAYS = 31;

// ماژول‌های بخش حساب‌های کاربری (اگر هنوز نیامده باشند، پنل بدون آن‌ها کار می‌کند)
let accounts;
export async function loadAccounts() {
  if (accounts) return accounts;
  const tryImport = async (p) => { try { return await import(p); } catch { return {}; } };
  const [auth, users] = await Promise.all([tryImport('./auth.js'), tryImport('./users.js')]);
  accounts = {
    getUser: typeof auth.getUser === 'function' ? auth.getUser : () => null,
    listUsers: typeof users.listUsers === 'function' ? users.listUsers : null,
    updateUser: typeof users.updateUser === 'function' ? users.updateUser : null,
  };
  return accounts;
}
export function _setAccounts(a) { accounts = a; } // برای تست‌ها

export function today(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' }).format(now); // روز به وقت تهران
}

function clientIp(request) {
  const h = request.headers;
  return (h.get('x-forwarded-for') || '').split(',')[0].trim() || h.get('x-real-ip') || 'local';
}

export async function identify(request, env = process.env) {
  const { getUser } = await loadAccounts();
  let user = null;
  try { user = (await getUser(request, env)) || null; } catch { user = null; }
  if (user && user.id != null) return { key: `u:${user.id}`, user };
  const ip = createHash('sha256').update(clientIp(request)).digest('hex').slice(0, 16);
  return { key: `ip:${ip}`, user: null };
}

const errRes = (status, error, extra = {}) =>
  new Response(JSON.stringify({ error, ...extra }), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

// قبل از هر کار پرهزینه صدا زده می‌شود. null یعنی آزاد است (و یک واحد شمرده شد)؛ وگرنه Response خطا.
export async function gate(request, kind = 'chat', env = process.env) {
  const s = getSettingsSync();
  if (s.maintenance.active) return errRes(503, s.maintenance.text || 'Amifit چند دقیقه در حال به‌روزرسانی است؛ کمی بعد دوباره سر بزنید.', { maintenance: true });

  const who = await identify(request, env);
  const ctrl = readJSONSync('controls', {})[who.key] || {};
  if (who.user?.blocked || ctrl.blocked) return errRes(403, 'دسترسی شما به Amifit توسط مدیر بسته شده است.', { blocked: true });

  let limit = s.limits[kind] || 0;
  if (Number.isFinite(ctrl.limits?.[kind])) limit = ctrl.limits[kind];
  if (kind === 'chat' && Number.isFinite(who.user?.dailyLimit)) limit = who.user.dailyLimit;

  const day = today();
  const oldest = today(new Date(Date.now() - KEEP_DAYS * 864e5));
  let allowed = true;
  await updateJSON('usage', {}, (u) => {
    for (const d of Object.keys(u)) if (d < oldest) delete u[d];
    const row = ((u[day] ||= {})[who.key] ||= {});
    if (limit > 0 && (row[kind] || 0) >= limit) { allowed = false; return; }
    row[kind] = (row[kind] || 0) + 1;
    row.last = Date.now();
    if (who.user) row.name = String(who.user.name || who.user.email || '').slice(0, 80);
  });
  if (!allowed) return errRes(429, `سقف روزانهٔ شما (${limit}) تمام شده؛ فردا دوباره امتحان کنید.`, { limit: true });
  return null;
}

// خلاصه برای پنل: جمع هر روز، و مصرف امروز هر نفر
export function usageSummary(days = 14) {
  const u = readJSONSync('usage', {});
  const series = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = today(new Date(Date.now() - i * 864e5));
    const tot = { day: d, people: 0, chat: 0, image: 0, video: 0 };
    for (const row of Object.values(u[d] || {})) {
      tot.people++;
      for (const k of KINDS) tot[k] += row[k] || 0;
    }
    series.push(tot);
  }
  const people = Object.entries(u[today()] || {})
    .map(([key, row]) => ({ key, ...row }))
    .sort((a, b) => (b.chat || 0) - (a.chat || 0));
  return { series, people };
}

export function getControls() {
  return readJSONSync('controls', {});
}

// مسدود کردن یا سقف جداگانه برای یک نفر.
// کاربر حساب‌دار (u:id) → از طریق users.js در خود حساب؛ مهمان (ip:...) → controls.json
export async function setControl(key, patch = {}) {
  if (typeof key !== 'string' || !/^(u|ip):[\w@.+-]{1,128}$/.test(key)) throw new Error('bad key');
  const { updateUser } = await loadAccounts();
  if (key.startsWith('u:') && updateUser) {
    const up = {};
    if (typeof patch.blocked === 'boolean') up.blocked = patch.blocked;
    if (patch.limits && 'chat' in patch.limits) {
      const v = patch.limits.chat;
      up.dailyLimit = v === null || v === '' ? null : Math.max(0, Math.floor(Number(v))) || null;
    }
    const u = await updateUser(key.slice(2), up);
    if (!u) throw new Error('no user');
    return { blocked: !!u.blocked, limits: u.dailyLimit != null ? { chat: u.dailyLimit } : {} };
  }
  let out = null;
  await updateJSON('controls', {}, (c) => {
    const cur = c[key] || {};
    if (typeof patch.blocked === 'boolean') cur.blocked = patch.blocked;
    if (patch.limits && typeof patch.limits === 'object') {
      cur.limits = { ...(cur.limits || {}) };
      for (const k of KINDS) {
        if (!(k in patch.limits)) continue;
        const v = patch.limits[k];
        if (v === null || v === '') delete cur.limits[k];
        else if (Number.isFinite(Number(v)) && Number(v) >= 0) cur.limits[k] = Math.floor(Number(v));
      }
      if (!Object.keys(cur.limits).length) delete cur.limits;
    }
    if (!cur.blocked && !cur.limits) delete c[key]; else c[key] = cur;
    out = c[key] || null;
  });
  return out;
}
