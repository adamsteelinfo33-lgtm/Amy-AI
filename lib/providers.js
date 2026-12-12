// تنظیمات ارائه‌دهنده‌های مدل. همه از رابط سازگار با OpenAI استفاده می‌کنند،
// پس عوض کردن مدل فقط با تغییر متغیرهای محیطی انجام می‌شود.

export const PROVIDERS = {
  gemini: {
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-flash-latest',
  },
  groq: {
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
  },
  openrouter: {
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openrouter/auto',
  },
  // مدل محلی روی کامپیوتر خودتان با Ollama (رایگان، بدون کلید)
  ollama: {
    baseUrl: 'http://localhost:11434/v1',
    defaultModel: 'qwen3:8b',
    noKey: true,
  },
  // سرویس ایرانی سازگار با OpenAI، پرداخت ریالی (avalai.ir)
  avalai: {
    baseUrl: 'https://api.avalai.ir/v1',
    defaultModel: 'gpt-4o-mini',
  },
  openai: {
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
  },
  // Grok از xAI — هوش مصنوعی ساخته‌شده توسط xAI
  grok: {
    baseUrl: 'https://api.x.ai/v1',
    defaultModel: 'grok-beta',
  },
};

export class ConfigError extends Error {}

export function resolveConfig(env = process.env) {
  const name = (env.AI_PROVIDER || 'gemini').trim().toLowerCase();
  const preset = PROVIDERS[name];
  const baseUrl = (env.AI_BASE_URL || preset?.baseUrl || '').trim().replace(/\/+$/, '');
  const model = (env.AI_MODEL || preset?.defaultModel || '').trim();
  const apiKey = (env.AI_API_KEY || '').trim() || (preset?.noKey ? 'ollama' : '');

  if (!preset && !env.AI_BASE_URL) {
    throw new ConfigError(
      `ارائه‌دهنده «${name}» شناخته‌شده نیست. یکی از ${Object.keys(PROVIDERS).join('، ')} را بگذارید یا AI_BASE_URL را تنظیم کنید.`
    );
  }
  if (!model) throw new ConfigError('متغیر AI_MODEL تنظیم نشده است.');
  if (!apiKey) throw new ConfigError('کلید API تنظیم نشده است. متغیر AI_API_KEY را در تنظیمات هاست (مثلاً بخش «متغیرهای محیطی» در لیارا) اضافه کنید.');

  return { provider: name, baseUrl, model, apiKey };
}
