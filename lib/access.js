// چه کسی اجازه‌ی استفاده از Amifit را دارد؟ (این تابع sync است و در همه‌ی /api/* صدا زده می‌شود)
// ۱. کاربر مسدودشده: نه (403)
// ۲. کاربر واردشده (حساب Amifit): بله
// ۳. صاحب برنامه با رمز AMY_OWNER_CODE: بله
// ۴. اگر LOGIN_REQUIRED=1 باشد، بقیه باید وارد شوند (401 با needLogin)
// ۵. اگر رمز ورود قدیمی AMY_ACCESS_CODE تنظیم شده باشد، با آن رمز هم می‌شود (تا دوستانِ فعلی قطع نشوند)
import { timingSafeEqual, createHash } from 'node:crypto';
import { getUser } from './auth.js';

const digest = (s) => createHash('sha256').update(String(s)).digest();
const same = (a, b) => !!a && !!b && timingSafeEqual(digest(a), digest(b));

function deny(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

export function checkAccess(request, env = process.env) {
  let user = null;
  try {
    user = getUser(request, env);
  } catch (err) {
    console.error('access: خواندن حساب ناموفق بود', err.message);
  }
  if (user?.blocked) return deny(403, { error: 'account blocked', blocked: true });
  if (user) return null;

  const owner = (env.AMY_OWNER_CODE || '').trim();
  if (same((request.headers.get('x-amy-owner') || '').trim(), owner)) return null;

  const expected = (env.AMY_ACCESS_CODE || '').trim();
  const loginRequired = env.LOGIN_REQUIRED === '1';
  if (expected && same((request.headers.get('x-amy-code') || '').trim(), expected)) return null;
  if (loginRequired) return deny(401, { error: 'login required', needLogin: true, needCode: !!expected });
  if (!expected) return null;
  return deny(401, { error: 'access code required', needCode: true, needLogin: false });
}
