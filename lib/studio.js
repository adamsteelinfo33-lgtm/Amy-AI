// استودیوی Amifit: ساخت و ویرایش عکس، ساخت ویدئو از متن یا عکس.
// همه از رابط سازگار با OpenAI صدا زده می‌شوند (AvalAI یا OpenAI)، پس با همان یک کلید AvalAI کار می‌کند.
// کلید هرگز به مرورگر نمی‌رود. برای جلوگیری از هزینه‌ی ناخواسته، هر روز سقف تعداد دارد (صاحب برنامه سقف ندارد).

import { checkAccess } from './access.js';
import { isOwner } from './credit.js';
import { PROVIDERS } from './providers.js';

const MAX_PROMPT = 2000;
const MAX_IMAGE_B64 = 14_000_000; // حدود ۱۰ مگابایت عکس
const STUDIO_PROVIDERS = new Set(['avalai', 'openai']);

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

// کلید و آدرس استودیو. اولویت: STUDIO_API_KEY، بعد AVALAI_API_KEY، بعد خود AI_API_KEY اگر ارائه‌دهنده AvalAI/OpenAI است.
export function studioConfig(env = process.env) {
  const provider = (env.AI_PROVIDER || '').trim().toLowerCase();
  const own = (env.STUDIO_API_KEY || '').trim();
  const aval = (env.AVALAI_API_KEY || '').trim();
  let apiKey = '';
  let baseUrl = '';
  if (own) {
    apiKey = own;
    baseUrl = env.STUDIO_BASE_URL || PROVIDERS.avalai.baseUrl;
  } else if (aval) {
    apiKey = aval;
    baseUrl = env.STUDIO_BASE_URL || PROVIDERS.avalai.baseUrl;
  } else if (STUDIO_PROVIDERS.has(provider) && (env.AI_API_KEY || '').trim()) {
    apiKey = env.AI_API_KEY.trim();
    baseUrl = env.STUDIO_BASE_URL || env.AI_BASE_URL || PROVIDERS[provider].baseUrl;
  }
  if (!apiKey) return null;
  return { apiKey, baseUrl: String(baseUrl).trim().replace(/\/+$/, '') };
}

const NO_KEY =
  'استودیو هنوز فعال نیست: کلید AvalAI لازم است. در تنظیمات لیارا یکی از این‌ها را بگذارید: AI_PROVIDER=avalai همراه AI_API_KEY، یا متغیر جداگانه‌ی AVALAI_API_KEY.';

function upstreamError(status, detail = '') {
  if (status === 401 || status === 403) return 'کلید AvalAI نامعتبر است یا اجازه‌ی این مدل را ندارد.';
  if (status === 402 || /insufficient|credit|balance|quota/i.test(detail)) return 'اعتبار حساب AvalAI کافی نیست؛ کیف پول را شارژ کنید.';
  if (status === 429) return 'درخواست‌ها زیاد شد؛ کمی بعد دوباره امتحان کنید.';
  if (status === 404) return 'این مدل در AvalAI پیدا نشد؛ نام مدل را در تنظیمات (IMAGE_MODEL یا VIDEO_MODEL) عوض کنید.';
  if (status === 400 && /safety|policy|moderation|content/i.test(detail)) return 'این درخواست با قوانین محتوای سرویس جور نبود؛ متن را عوض کنید.';
  return 'سرویس ساخت تصویر/ویدئو خطا داد.';
}

// ---------- سقف روزانه (در حافظه‌ی سرور؛ با هر بار راه‌اندازی دوباره صفر می‌شود) ----------
const usage = new Map();
const today = () => new Date().toISOString().slice(0, 10);

export function limits(env = process.env) {
  const n = (v, d) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Math.max(0, Math.floor(Number(v))) : d);
  return { image: n(env.IMAGE_DAILY_LIMIT, 30), video: n(env.VIDEO_DAILY_LIMIT, 3) };
}

export function usedToday(kind) {
  const u = usage.get(kind);
  return u && u.day === today() ? u.count : 0;
}

function take(kind, request, env) {
  if (isOwner(request, env)) return null;
  const max = limits(env)[kind];
  const used = usedToday(kind);
  if (used >= max) {
    const what = kind === 'video' ? 'ویدئو' : 'عکس';
    return json(429, { error: `سقف ساخت ${what} برای امروز (${max} بار) پر شده تا هزینه بالا نرود. فردا دوباره امتحان کنید، یا صاحب برنامه سقف را در تنظیمات عوض کند.` });
  }
  usage.set(kind, { day: today(), count: used + 1 });
  return null;
}

function refund(kind) {
  const u = usage.get(kind);
  if (u && u.day === today() && u.count > 0) u.count -= 1;
}

export function resetUsage() {
  usage.clear();
}

async function readJson(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

const cleanPrompt = (p) => (typeof p === 'string' ? p.trim().slice(0, MAX_PROMPT) : '');

// data:image/png;base64,... → { mime, buf }
export function parseDataUrl(value) {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(value || ''));
  if (!m || m[2].length > MAX_IMAGE_B64) return null;
  return { mime: m[1], buf: Buffer.from(m[2], 'base64') };
}

// ---------- عکس ----------
const ASPECTS = {
  square: { gpt: '1024x1024', dalle: '1024x1024' },
  landscape: { gpt: '1536x1024', dalle: '1792x1024' },
  portrait: { gpt: '1024x1536', dalle: '1024x1792' },
};
const QUALITIES = new Set(['low', 'medium', 'high']);

export function imageModels(env = process.env) {
  return [...new Set([env.IMAGE_MODEL, 'gpt-image-1-mini', 'gpt-image-1', 'dall-e-3'].map((m) => (m || '').trim()).filter(Boolean))];
}

async function imageFromResponse(data, fetchImpl) {
  const item = data?.data?.[0];
  if (item?.b64_json) return `data:image/png;base64,${item.b64_json}`;
  if (item?.url && /^https:\/\//.test(item.url)) {
    const r = await fetchImpl(item.url);
    if (!r.ok) return null;
    const type = (r.headers.get('content-type') || 'image/png').split(';')[0];
    return `data:${type.startsWith('image/') ? type : 'image/png'};base64,${Buffer.from(await r.arrayBuffer()).toString('base64')}`;
  }
  return null;
}

export async function handleImage(request, env = process.env, fetchImpl = fetch) {
  if (request.method !== 'POST') return json(405, { error: 'فقط POST پشتیبانی می‌شود.' });
  const denied = checkAccess(request, env);
  if (denied) return denied;
  const cfg = studioConfig(env);
  if (!cfg) return json(503, { error: NO_KEY });
  const body = await readJson(request);
  const prompt = cleanPrompt(body?.prompt);
  if (!prompt) return json(400, { error: 'بنویسید چه عکسی می‌خواهید.' });
  const aspect = ASPECTS[body?.aspect] ? body.aspect : 'square';
  const quality = QUALITIES.has(body?.quality) ? body.quality : 'low';
  let source = null;
  if (body?.image) {
    source = parseDataUrl(body.image);
    if (!source) return json(400, { error: 'عکس ورودی نامعتبر یا خیلی بزرگ است (حداکثر حدود ۱۰ مگابایت، PNG/JPG/WebP).' });
  }
  const limited = take('image', request, env);
  if (limited) return limited;

  let last = { status: 500, detail: '' };
  for (const model of imageModels(env)) {
    const isDalle = /^dall-e/i.test(model);
    if (source && isDalle) continue; // dall-e-3 ویرایش عکس ندارد
    let res;
    if (source) {
      const form = new FormData();
      form.set('model', model);
      form.set('prompt', prompt);
      form.set('size', ASPECTS[aspect].gpt);
      form.set('quality', quality);
      form.set('n', '1');
      form.set('image', new Blob([source.buf], { type: source.mime }), `input.${source.mime.split('/')[1]}`);
      res = await fetchImpl(`${cfg.baseUrl}/images/edits`, {
        method: 'POST',
        headers: { authorization: `Bearer ${cfg.apiKey}` },
        body: form,
      });
    } else {
      const payload = isDalle
        ? { model, prompt, n: 1, size: ASPECTS[aspect].dalle, quality: quality === 'high' ? 'hd' : 'standard', response_format: 'b64_json' }
        : { model, prompt, n: 1, size: ASPECTS[aspect].gpt, quality };
      res = await fetchImpl(`${cfg.baseUrl}/images/generations`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.apiKey}` },
        body: JSON.stringify(payload),
      });
    }
    if (res.ok) {
      const image = await imageFromResponse(await res.json().catch(() => null), fetchImpl);
      if (image) return json(200, { image, model });
      last = { status: 502, detail: 'empty' };
      continue;
    }
    const detail = await res.text().catch(() => '');
    last = { status: res.status, detail };
    console.error(`[amy-image] ${model} ${res.status}: ${detail.slice(0, 300)}`);
    // فقط وقتی مدل پیدا نشد یا پشتیبانی نشد سراغ مدل بعدی می‌رویم
    const modelProblem = res.status === 404 || (res.status === 400 && /model/i.test(detail) && !/safety|policy|moderation/i.test(detail));
    if (!modelProblem) break;
  }
  refund('image');
  return json(502, { error: `${upstreamError(last.status, last.detail)} (کد ${last.status})` });
}

// ---------- ویدئو ----------
const VIDEO_SIZES = { portrait: '720x1280', landscape: '1280x720' };
const VIDEO_SECONDS = new Set(['4', '8', '12']);

export function videoModel(env = process.env) {
  return (env.VIDEO_MODEL || 'sora-2').trim();
}

// وضعیت‌ها در سرویس‌های مختلف فرق دارد؛ یکدستشان می‌کنیم
export function normalizeStatus(s) {
  const v = String(s || '').toLowerCase();
  if (['completed', 'succeeded', 'success', 'done'].includes(v)) return 'done';
  if (['failed', 'error', 'cancelled', 'canceled', 'expired'].includes(v)) return 'failed';
  return 'working';
}

const VIDEO_ID = /^[A-Za-z0-9_.:-]{3,200}$/;

function videoStatus(data) {
  return {
    id: data?.id,
    status: normalizeStatus(data?.status),
    progress: Number.isFinite(Number(data?.progress)) ? Math.max(0, Math.min(100, Number(data.progress))) : null,
    error: data?.error ? String(data.error.message || data.error.code || data.error).slice(0, 300) : null,
  };
}

export async function handleVideo(request, env = process.env, fetchImpl = fetch) {
  const denied = checkAccess(request, env);
  if (denied) return denied;
  const cfg = studioConfig(env);
  if (!cfg) return json(503, { error: NO_KEY });
  const auth = { authorization: `Bearer ${cfg.apiKey}` };

  if (request.method === 'GET') {
    const url = new URL(request.url);
    const id = url.searchParams.get('id') || '';
    if (!VIDEO_ID.test(id)) return json(400, { error: 'شناسه‌ی ویدئو نامعتبر است.' });
    const path = `${cfg.baseUrl}/videos/${encodeURIComponent(id)}`;
    if (url.searchParams.get('download')) {
      const res = await fetchImpl(`${path}/content`, { headers: auth });
      if (!res.ok || !res.body) return json(502, { error: `دریافت ویدئو ممکن نشد (کد ${res.status}).` });
      return new Response(res.body, {
        headers: {
          'content-type': 'video/mp4',
          'content-disposition': `attachment; filename="amifit-${id.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40)}.mp4"`,
          'cache-control': 'no-store',
        },
      });
    }
    const res = await fetchImpl(path, { headers: auth });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      return json(502, { error: `${upstreamError(res.status, detail)} (کد ${res.status})` });
    }
    return json(200, videoStatus(await res.json().catch(() => null)));
  }

  if (request.method !== 'POST') return json(405, { error: 'فقط GET و POST پشتیبانی می‌شود.' });
  const body = await readJson(request);
  const prompt = cleanPrompt(body?.prompt);
  if (!prompt) return json(400, { error: 'بنویسید چه ویدئویی می‌خواهید.' });
  const size = VIDEO_SIZES[body?.aspect] || VIDEO_SIZES.portrait;
  const seconds = VIDEO_SECONDS.has(String(body?.seconds)) ? String(body.seconds) : '4';
  let source = null;
  if (body?.image) {
    source = parseDataUrl(body.image);
    if (!source) return json(400, { error: 'عکس ورودی نامعتبر یا خیلی بزرگ است.' });
  }
  const limited = take('video', request, env);
  if (limited) return limited;

  const model = videoModel(env);
  const form = new FormData();
  form.set('model', model);
  form.set('prompt', prompt);
  form.set('seconds', seconds);
  form.set('size', size);
  if (source) form.set('input_reference', new Blob([source.buf], { type: source.mime }), `start.${source.mime.split('/')[1]}`);
  const res = await fetchImpl(`${cfg.baseUrl}/videos`, { method: 'POST', headers: auth, body: form });
  if (!res.ok) {
    refund('video');
    const detail = await res.text().catch(() => '');
    console.error(`[amy-video] ${model} ${res.status}: ${detail.slice(0, 300)}`);
    return json(502, { error: `${upstreamError(res.status, detail)} (کد ${res.status})` });
  }
  const data = await res.json().catch(() => null);
  if (!data?.id || !VIDEO_ID.test(String(data.id))) {
    refund('video');
    return json(502, { error: 'سرویس ویدئو جواب نامعتبر داد.' });
  }
  return json(200, { ...videoStatus(data), model, seconds, size });
}

// ---------- وضعیت استودیو برای صفحه ----------
export async function handleStudio(request, env = process.env) {
  const denied = checkAccess(request, env);
  if (denied) return denied;
  const ready = Boolean(studioConfig(env));
  const max = limits(env);
  const owner = isOwner(request, env);
  return json(200, {
    image: ready,
    video: ready,
    owner,
    imageModel: ready ? imageModels(env)[0] : null,
    videoModel: ready ? videoModel(env) : null,
    left: owner ? null : { image: Math.max(0, max.image - usedToday('image')), video: Math.max(0, max.video - usedToday('video')) },
  });
}
