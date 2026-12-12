import { resolveConfig, ConfigError } from './providers.js';
import { getSystemPrompt } from './persona.js';
import { checkAccess } from './access.js';
import { gate } from './usage.js';
import { getSettingsSync } from './settings.js';

const MAX_MESSAGES = 30;
const MAX_CHARS = 8000;

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

export function sanitizeMessages(input) {
  if (!Array.isArray(input)) return null;
  const cleaned = input
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_CHARS) }))
    .filter((m) => m.content.trim().length > 0)
    .slice(-MAX_MESSAGES);
  if (cleaned.length === 0 || cleaned[cleaned.length - 1].role !== 'user') return null;
  return cleaned;
}

// پاسخ SSE سازگار با OpenAI را به متن ساده‌ی جریانی تبدیل می‌کند.
export function sseToText(upstreamBody) {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = '';
  return upstreamBody.pipeThrough(
    new TransformStream({
      transform(chunk, controller) {
        buffer += decoder.decode(chunk, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop();
        for (const raw of lines) {
          const line = raw.trim();
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (!data || data === '[DONE]') continue;
          try {
            const text = JSON.parse(data).choices?.[0]?.delta?.content;
            if (text) controller.enqueue(encoder.encode(text));
          } catch {
            // خط ناقص یا غیر JSON را نادیده بگیر
          }
        }
      },
    })
  );
}

export async function handleChat(request, env = process.env, fetchImpl = fetch) {
  if (request.method !== 'POST') return json(405, { error: 'فقط POST پشتیبانی می‌شود.' });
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
    return json(400, { error: 'درخواست نامعتبر است.' });
  }
  const messages = sanitizeMessages(body?.messages);
  if (!messages) return json(400, { error: 'پیامی برای ارسال پیدا نشد.' });

  // تنظیمات پنل مدیریت: حالت تعمیر، مسدودی، سقف روزانه، مدل و شخصیت پیش‌فرض
  const limited = await gate(request, 'chat', env);
  if (limited) return limited;
  const admin = getSettingsSync();
  if (admin.defaultModel && !admin.defaultModel.includes(':')) config = { ...config, model: admin.defaultModel };
  const promptEnv = admin.systemPrompt ? { ...env, AMY_SYSTEM_PROMPT: admin.systemPrompt } : env;

  const upstream = await fetchImpl(`${config.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.model,
      stream: true,
      messages: [{ role: 'system', content: getSystemPrompt(promptEnv, body?.memory || {}, typeof body?.lang === 'string' ? body.lang : 'fa') }, ...messages],
    }),
  });

  if (!upstream.ok || !upstream.body) {
    const detail = await upstream.text().catch(() => '');
    console.error(`[amy] ${config.provider} error ${upstream.status}: ${detail.slice(0, 500)}`);
    const hint =
      upstream.status === 401 || upstream.status === 403
        ? 'کلید API نامعتبر است.'
        : upstream.status === 429
          ? 'سهمیه‌ی رایگان فعلاً تمام شده؛ کمی بعد دوباره امتحان کنید.'
          : upstream.status === 404
            ? `مدل «${config.model}» پیدا نشد؛ AI_MODEL را بررسی کنید.`
            : 'سرویس هوش مصنوعی خطا داد.';
    return json(502, { error: `${hint} (کد ${upstream.status})` });
  }

  return new Response(sseToText(upstream.body), {
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-cache',
    },
  });
}
