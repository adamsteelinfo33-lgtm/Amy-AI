// اعتبار باقی‌مانده‌ی حساب AvalAI، فقط برای صاحب برنامه.
// صاحب برنامه با رمز جداگانه‌ی AMY_OWNER_CODE شناخته می‌شود (نه رمز ورود دوستان).
// کلید API هرگز به مرورگر نمی‌رود؛ سرور خودش از AvalAI می‌پرسد و فقط عددها را برمی‌گرداند.
import { timingSafeEqual, createHash } from 'node:crypto';
import { isAdmin } from './auth.js';

const CREDIT_URL = 'https://api.avalai.ir/user/v1/credit';
const digest = (s) => createHash('sha256').update(String(s)).digest();

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

// صاحب برنامه: یا رمز AMY_OWNER_CODE را دارد، یا با حسابی وارد شده که مدیر است (ایمیلش در OWNER_EMAILS)
export function isOwner(request, env = process.env) {
  const expected = (env.AMY_OWNER_CODE || '').trim();
  const given = (request.headers.get('x-amy-owner') || '').trim();
  if (expected && given && timingSafeEqual(digest(given), digest(expected))) return true;
  try {
    return isAdmin(request, env);
  } catch {
    return false;
  }
}

// شکل دقیق جواب AvalAI مستند نشده؛ همه‌ی فیلدهای عددی را (حتی تو در تو) پیدا می‌کنیم
export function numericFields(data, prefix = '', out = [], depth = 0) {
  if (!data || typeof data !== 'object' || depth > 3 || out.length >= 12) return out;
  for (const [k, v] of Object.entries(data)) {
    if (out.length >= 12) break;
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'number' && Number.isFinite(v)) out.push({ key, value: v });
    else if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim()) && v.length < 30) out.push({ key, value: Number(v) });
    else if (v && typeof v === 'object') numericFields(v, key, out, depth + 1);
  }
  return out;
}

// مهم‌ترین عدد: اول «باقی‌مانده»، بعد «اعتبار/موجودی»، وگرنه اولین عدد
export function pickMain(fields) {
  const find = (re) => fields.find((f) => re.test(f.key));
  return find(/remain/i) || find(/credit|balance/i) || find(/amount|total/i) || fields[0] || null;
}

export function unitOf(key = '') {
  if (/irt|toman/i.test(key)) return 'IRT';
  if (/irr|rial/i.test(key)) return 'IRR';
  if (/usd|dollar/i.test(key)) return 'USD';
  return '';
}

export async function handleCredit(request, env = process.env, fetchImpl = fetch) {
  // اگر رمز صاحب برنامه تنظیم نشده یا درست نیست، طوری جواب می‌دهیم که انگار این بخش وجود ندارد
  if (!isOwner(request, env)) return json(404, { error: 'not found' });

  const provider = (env.AI_PROVIDER || '').trim().toLowerCase();
  const apiKey = (env.AI_API_KEY || '').trim();
  if (provider !== 'avalai') return json(200, { available: false, reason: 'provider' });
  if (!apiKey) return json(500, { error: 'AI_API_KEY تنظیم نشده است.' });

  let res;
  try {
    res = await fetchImpl(CREDIT_URL, {
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    return json(502, { error: 'اتصال به AvalAI برقرار نشد.' });
  }
  if (!res.ok) return json(502, { error: `AvalAI خطا داد (${res.status}).` });
  const data = await res.json().catch(() => null);
  const fields = numericFields(data);
  const main = pickMain(fields);
  if (!main) return json(502, { error: 'جواب AvalAI عددی نداشت.' });
  return json(200, { available: true, main: { ...main, unit: unitOf(main.key) }, fields });
}
