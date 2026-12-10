// ترجمه‌ی خودکار متن‌های رابط کاربری برای زبان‌هایی که ترجمه‌ی دستی ندارند.
import { resolveConfig, ConfigError } from './providers.js';
import { languageName } from './persona.js';
import { checkAccess } from './access.js';

const MAX_KEYS = 80;
const MAX_CHARS = 400;

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

// فقط کلیدها و مقدارهای متنی (یا آرایه‌ای از متن) را نگه می‌دارد
export function cleanStrings(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const out = {};
  for (const [k, v] of Object.entries(input).slice(0, MAX_KEYS)) {
    if (!/^[a-z_]{1,40}$/.test(k)) continue;
    if (typeof v === 'string') out[k] = v.slice(0, MAX_CHARS);
    else if (Array.isArray(v) && v.every((x) => typeof x === 'string')) out[k] = v.slice(0, 5).map((x) => x.slice(0, MAX_CHARS));
  }
  return Object.keys(out).length ? out : null;
}

// از جواب مدل، شیء JSON را بیرون می‌کشد و فقط کلیدهای اصلی با نوع درست را برمی‌گرداند
export function parseTranslation(text, source) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let data;
  try {
    data = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  const out = {};
  for (const [k, v] of Object.entries(source)) {
    const tv = data[k];
    if (typeof v === 'string' && typeof tv === 'string' && tv.trim()) {
      out[k] = v.includes('{n}') && !tv.includes('{n}') ? v : tv.slice(0, MAX_CHARS);
    } else if (Array.isArray(v) && Array.isArray(tv) && tv.length === v.length && tv.every((x) => typeof x === 'string')) {
      out[k] = tv;
    }
  }
  return Object.keys(out).length ? out : null;
}

export async function handleTranslate(request, env = process.env, fetchImpl = fetch) {
  if (request.method !== 'POST') return json(405, { error: 'POST only' });
  const denied = checkAccess(request, env);
  if (denied) return denied;
  let config;
  try {
    config = resolveConfig(env);
  } catch (err) {
    if (err instanceof ConfigError) return json(500, { error: err.message });
    throw err;
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return json(400, { error: 'bad request' });
  }
  const target = languageName(body?.lang);
  const strings = cleanStrings(body?.strings);
  if (!target || !strings) return json(400, { error: 'bad request' });

  const upstream = await fetchImpl(`${config.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${config.apiKey}` },
    body: JSON.stringify({
      model: config.model,
      temperature: 0.2,
      messages: [
        {
          role: 'system',
          content:
            `You translate user-interface strings of a chat app called "Amifit" into ${target}. ` +
            'Return ONLY a JSON object with exactly the same keys. Translate the values naturally and concisely for buttons and labels. ' +
            'Keep emojis, the name "Amifit", and placeholders like {n} unchanged. Arrays must keep the same length.',
        },
        { role: 'user', content: JSON.stringify(strings) },
      ],
    }),
  });
  if (!upstream.ok) {
    console.error(`[amy] translate error ${upstream.status}`);
    return json(502, { error: `upstream ${upstream.status}` });
  }
  const data = await upstream.json().catch(() => null);
  const text = data?.choices?.[0]?.message?.content || '';
  const result = parseTranslation(text, strings);
  if (!result) return json(502, { error: 'could not parse translation' });
  return json(200, { strings: result });
}
