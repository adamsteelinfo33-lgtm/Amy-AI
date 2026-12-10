// رمز ورود اختیاری: اگر AMY_ACCESS_CODE تنظیم شده باشد، فقط کسانی که رمز را دارند می‌توانند از Amifit استفاده کنند
// (تا غریبه‌ها از هزینه‌ی کلید هوش مصنوعی شما استفاده نکنند).
import { timingSafeEqual, createHash } from 'node:crypto';

const digest = (s) => createHash('sha256').update(String(s)).digest();

export function checkAccess(request, env = process.env) {
  const expected = (env.AMY_ACCESS_CODE || '').trim();
  if (!expected) return null;
  const given = (request.headers.get('x-amy-code') || '').trim();
  if (given && timingSafeEqual(digest(given), digest(expected))) return null;
  return new Response(JSON.stringify({ error: 'access code required', needCode: true }), {
    status: 401,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}
