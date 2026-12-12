import { getSettingsSync } from './settings.js';

// لینک برنامه‌های جانبی Amifit (Amifit Voice و Amifit Creator) از تنظیمات سرور.
// آدرس‌ها در متغیرهای AMIFIT_VOICE_URL و AMIFIT_CREATOR_URL گذاشته می‌شوند؛ اگر خالی باشند دکمه «به‌زودی» نشان می‌دهد.
export const APP_ENV = { voice: 'AMIFIT_VOICE_URL', creator: 'AMIFIT_CREATOR_URL' };

export function safeUrl(value) {
  if (!value) return null;
  try {
    const u = new URL(String(value).trim());
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch {
    return null;
  }
}

export function appLinks(env = process.env) {
  return Object.fromEntries(Object.entries(APP_ENV).map(([id, key]) => [id, safeUrl(env[key])]));
}

// لینک‌هایی که در پنل مدیریت گذاشته شوند بر متغیرهای محیطی مقدم‌اند
export function effectiveLinks(env = process.env) {
  const fromPanel = getSettingsSync().appLinks || {};
  const fromEnv = appLinks(env);
  return Object.fromEntries(Object.keys(APP_ENV).map((id) => [id, safeUrl(fromPanel[id]) || fromEnv[id]]));
}

export async function handleApps(_request, env = process.env) {
  return new Response(JSON.stringify(effectiveLinks(env)), {
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}
