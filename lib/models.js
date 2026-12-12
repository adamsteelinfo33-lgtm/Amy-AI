// فهرست مدل‌هایی که کاربر می‌تواند از داخل برنامه انتخاب کند (Claude، ChatGPT، Grok، Gemini، NVIDIA و بقیه).
//
// راه اصلی: همان سرویس اصلی (مثلاً AvalAI با AI_API_KEY) که خودش مدل‌های همه‌ی شرکت‌ها را با یک کلید می‌دهد.
// فهرست واقعی مدل‌ها از ‎/models‎ همان سرویس خوانده می‌شود، پس مدل‌های تازه خودکار اضافه می‌شوند.
// راه اختیاری: اگر کلید مستقیم یک شرکت را داشته باشید (OPENAI_API_KEY، ANTHROPIC_API_KEY، XAI_API_KEY،
// NVIDIA_API_KEY، GEMINI_API_KEY)، مدل‌های آن شرکت هم جدا اضافه می‌شوند.
import { resolveConfig, ConfigError } from './providers.js';
import { checkAccess } from './access.js';

// خانواده‌ها برای گروه‌بندی در منو (به همین ترتیب نمایش داده می‌شوند)
export const FAMILIES = [
  { id: 'claude', label: 'Claude · Anthropic', match: /claude/i },
  { id: 'gpt', label: 'ChatGPT · OpenAI', match: /^(openai\/)?(gpt|chatgpt|o\d)/i },
  { id: 'grok', label: 'Grok · xAI', match: /grok/i },
  { id: 'gemini', label: 'Gemini · Google', match: /gemini|gemma/i },
  { id: 'nvidia', label: 'NVIDIA', match: /nvidia|nemotron/i },
  { id: 'deepseek', label: 'DeepSeek', match: /deepseek/i },
  { id: 'llama', label: 'Llama · Meta', match: /llama/i },
  { id: 'qwen', label: 'Qwen', match: /qwen|qwq/i },
  { id: 'mistral', label: 'Mistral', match: /mistral|mixtral|codestral/i },
  { id: 'other', label: '…', match: /[\s\S]/ },
];
export const familyOf = (model) => FAMILIES.find((f) => f.match.test(model)).id;

// مدل‌هایی که چت نیستند (تصویر، صدا، embedding و…) از منو حذف می‌شوند
const NOT_CHAT = /embed|whisper|tts|transcri|dall-?e|image|imagen|flux|sora|veo|audio|realtime|moderation|rerank|search-preview|davinci|babbage|computer-use|stable-diffusion|midjourney|kling|video|speech|ocr/i;
export const isChatModel = (id) => typeof id === 'string' && id.length < 120 && !NOT_CHAT.test(id);

// کلیدهای مستقیم اختیاری. همه سازگار با رابط OpenAI هستند.
export const DIRECT = {
  openai: { key: 'OPENAI_API_KEY', baseUrl: 'https://api.openai.com/v1', suggested: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4.1'] },
  anthropic: { key: 'ANTHROPIC_API_KEY', baseUrl: 'https://api.anthropic.com/v1', suggested: ['claude-sonnet-4-5', 'claude-haiku-4-5'] },
  xai: { key: 'XAI_API_KEY', baseUrl: 'https://api.x.ai/v1', suggested: ['grok-4', 'grok-3-mini'] },
  nvidia: { key: 'NVIDIA_API_KEY', baseUrl: 'https://integrate.api.nvidia.com/v1', suggested: ['nvidia/llama-3.3-nemotron-super-49b-v1', 'meta/llama-3.3-70b-instruct', 'deepseek-ai/deepseek-r1'] },
  gemini: { key: 'GEMINI_API_KEY', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', suggested: ['gemini-2.5-flash', 'gemini-2.5-pro'] },
};

// اگر ‎/models‎ سرویس جواب نداد، این پیشنهادها نشان داده می‌شوند
export const SUGGESTED = {
  avalai: ['gpt-4o-mini', 'gpt-4.1', 'claude-sonnet-4-5', 'claude-haiku-4-5', 'gemini-2.5-flash', 'gemini-2.5-pro', 'grok-4', 'grok-3-mini', 'deepseek-chat'],
  openrouter: ['openai/gpt-4o-mini', 'anthropic/claude-sonnet-4.5', 'google/gemini-2.5-flash', 'x-ai/grok-4', 'nvidia/llama-3.3-nemotron-super-49b-v1'],
};

// کوتاه‌ترین و پرکاربردترین مدل‌ها اول؛ تاریخ‌دارها و نسخه‌های پیش‌نمایش آخر
function rank(id) {
  let r = 0;
  if (/\d{4}-?\d{2}-?\d{2}|\d{4}$|preview|exp|beta|latest/i.test(id)) r += 10;
  return r + id.length / 100;
}

function listEnv(value) {
  return String(value || '').split(',').map((s) => s.trim()).filter(Boolean);
}

// همه‌ی «راه‌های» در دسترس: سرویس اصلی + کلیدهای مستقیمی که تنظیم شده‌اند
export function sources(env = process.env) {
  const list = [];
  try {
    const main = resolveConfig(env);
    list.push({ id: 'main', name: main.provider, baseUrl: main.baseUrl, apiKey: main.apiKey, defaultModel: main.model, suggested: SUGGESTED[main.provider] || [main.model] });
  } catch (err) {
    if (!(err instanceof ConfigError)) throw err;
  }
  for (const [name, d] of Object.entries(DIRECT)) {
    const apiKey = (env[d.key] || '').trim();
    if (apiKey) list.push({ id: name, name, baseUrl: d.baseUrl, apiKey, defaultModel: d.suggested[0], suggested: d.suggested });
  }
  return list;
}

const cache = new Map(); // baseUrl → { at, ids }
const TTL = 10 * 60 * 1000;

async function fetchIds(src, fetchImpl) {
  const hit = cache.get(src.baseUrl + src.apiKey.slice(-6));
  if (hit && Date.now() - hit.at < TTL) return hit.ids;
  let ids = null;
  try {
    const ctrl = AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined;
    const res = await fetchImpl(`${src.baseUrl}/models`, { headers: { authorization: `Bearer ${src.apiKey}` }, signal: ctrl });
    if (res.ok) {
      const data = await res.json();
      const raw = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
      ids = raw.map((m) => (typeof m === 'string' ? m : m?.id)).filter(isChatModel);
      if (!ids.length) ids = null;
    }
  } catch {
    ids = null;
  }
  cache.set(src.baseUrl + src.apiKey.slice(-6), { at: Date.now(), ids });
  return ids;
}

// فهرست نهایی: [{ value: 'main:gpt-4o-mini', model, family, source }]
export async function catalog(env = process.env, fetchImpl = fetch) {
  const allow = listEnv(env.AI_MODELS); // صاحب برنامه می‌تواند فهرست را محدود کند
  const out = [];
  for (const src of sources(env)) {
    let ids = allow.length ? allow : (await fetchIds(src, fetchImpl)) || src.suggested;
    if (!ids.includes(src.defaultModel)) ids = [src.defaultModel, ...ids];
    const perFamily = {};
    for (const model of [...new Set(ids)].sort((a, b) => rank(a) - rank(b))) {
      const family = familyOf(model);
      // منو شلوغ نشود: حداکثر ۱۲ مدل از هر خانواده برای هر راه
      perFamily[family] = (perFamily[family] || 0) + 1;
      if (perFamily[family] > 12 && model !== src.defaultModel) continue;
      out.push({ value: `${src.id}:${model}`, model, family, source: src.id === 'main' ? src.name : src.id });
    }
  }
  return out;
}

// انتخاب کاربر را به تنظیمات واقعی تبدیل می‌کند. هر چیزی خارج از فهرست مجاز، به مدل پیش‌فرض برمی‌گردد.
export async function pickModel(choice, env = process.env, fetchImpl = fetch) {
  const srcs = sources(env);
  const main = srcs.find((s) => s.id === 'main');
  const fallback = main || srcs[0];
  if (!fallback) return null;
  const asConfig = (src, model) => ({ provider: src.name, baseUrl: src.baseUrl, apiKey: src.apiKey, model });
  if (typeof choice !== 'string' || !choice.includes(':')) return asConfig(fallback, fallback.defaultModel);
  const i = choice.indexOf(':');
  const src = srcs.find((s) => s.id === choice.slice(0, i));
  const model = choice.slice(i + 1);
  if (!src) return asConfig(fallback, fallback.defaultModel);
  const list = await catalog(env, fetchImpl);
  return list.some((m) => m.value === choice) ? asConfig(src, model) : asConfig(fallback, fallback.defaultModel);
}

export async function handleModels(request, env = process.env, fetchImpl = fetch) {
  const denied = checkAccess(request, env);
  if (denied) return denied;
  const list = await catalog(env, fetchImpl);
  const main = sources(env)[0];
  const body = {
    default: main ? `${main.id}:${main.defaultModel}` : null,
    families: FAMILIES.map(({ id, label }) => ({ id, label })),
    models: list,
  };
  return new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export function _clearCache() {
  cache.clear();
}
