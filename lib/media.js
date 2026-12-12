// صداگذاری (TTS)، فهرست گوینده‌ها و زیرنویس خودکار برای ادیتور ویدئو Amifit Video.
// صدای طبیعی و زیرنویس با Gemini ساخته می‌شود (همان کلید رایگان AI Studio).
// اگر ELEVENLABS_API_KEY تنظیم شود، گوینده‌های ElevenLabs هم به فهرست اضافه می‌شوند.

import { checkAccess } from './access.js';
import { PROVIDERS } from './providers.js';

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const MAX_TTS_CHARS = 4000;
const MAX_AUDIO_B64 = 4_000_000; // حدود ۳ مگابایت صدا در هر تکه

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

export function geminiKey(env = process.env) {
  const provider = (env.AI_PROVIDER || 'gemini').trim().toLowerCase();
  return (env.GEMINI_API_KEY || (provider === 'gemini' ? env.AI_API_KEY : '') || '').trim();
}

const NO_KEY =
  'برای صداگذاری و زیرنویس، کلید Gemini لازم است. اگر Amifit با Gemini کار می‌کند همان کافی است؛ وگرنه متغیر GEMINI_API_KEY را در تنظیمات هاست (مثلاً لیارا) اضافه کنید (کلید رایگان از aistudio.google.com/apikey).';

function upstreamError(status) {
  if (status === 401 || status === 403) return 'کلید API نامعتبر است.';
  if (status === 429) return 'سهمیه‌ی رایگان فعلاً تمام شده؛ کمی بعد دوباره امتحان کنید.';
  if (status === 404) return 'مدل پیدا نشد؛ TTS_MODEL یا STT_MODEL را بررسی کنید.';
  return 'سرویس هوش مصنوعی خطا داد.';
}

// PCM خام ۱۶ بیتی را در هدر WAV می‌پیچد.
export function pcmToWav(pcm, sampleRate = 24000, channels = 1) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * channels * 2, 28);
  header.writeUInt16LE(channels * 2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function audioFromGemini(data) {
  const part = data?.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
  if (!part) return null;
  const buf = Buffer.from(part.inlineData.data, 'base64');
  if (buf.subarray(0, 4).toString() === 'RIFF') return buf;
  const rate = Number(/rate=(\d+)/.exec(part.inlineData.mimeType || '')?.[1]) || 24000;
  return pcmToWav(buf, rate);
}

async function geminiTTS({ text, voice, style }, env, fetchImpl) {
  const key = geminiKey(env);
  if (!key) return json(500, { error: NO_KEY });
  const models = [env.TTS_MODEL, 'gemini-3.8-flash-tts', 'gemini-2.5-flash-preview-tts'].filter(Boolean);
  const voiceName = /^[A-Za-z]{2,30}$/.test(voice || '') ? voice : 'Kore';
  let last = 500;
  for (const model of [...new Set(models)]) {
    // اول با سبک گفتار، و اگر مدل آن را نپذیرفت، بدون آن
    for (const withStyle of style ? [true, false] : [false]) {
      const part = { text };
      if (withStyle) part.speech_metadata = { style };
      const res = await fetchImpl(`${GEMINI_BASE}/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [part] }],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } },
          },
        }),
      });
      if (res.ok) {
        const wav = audioFromGemini(await res.json().catch(() => null));
        if (wav) return new Response(wav, { headers: { 'content-type': 'audio/wav' } });
        last = 502;
        continue;
      }
      last = res.status;
      const detail = await res.text().catch(() => '');
      console.error(`[amy-tts] ${model} ${res.status}: ${detail.slice(0, 300)}`);
      if (res.status === 401 || res.status === 403 || res.status === 429) return json(502, { error: `${upstreamError(res.status)} (کد ${res.status})` });
      if (res.status !== 400) break; // ۴۰۴ و بقیه: مدل بعدی
    }
  }
  return json(502, { error: `${upstreamError(last)} (کد ${last})` });
}

async function elevenTTS({ text, voice }, env, fetchImpl) {
  const key = (env.ELEVENLABS_API_KEY || '').trim();
  if (!key) return json(500, { error: 'ELEVENLABS_API_KEY تنظیم نشده است.' });
  const id = String(voice).replace(/^el:/, '').replace(/[^A-Za-z0-9]/g, '');
  const res = await fetchImpl(`https://api.elevenlabs.io/v1/text-to-speech/${id}?output_format=mp3_44100_128`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'xi-api-key': key, accept: 'audio/mpeg' },
    body: JSON.stringify({ text, model_id: env.ELEVENLABS_MODEL || 'eleven_multilingual_v2' }),
  });
  if (!res.ok) return json(502, { error: `${upstreamError(res.status)} (کد ${res.status})` });
  return new Response(await res.arrayBuffer(), { headers: { 'content-type': 'audio/mpeg' } });
}

// ارائه‌دهنده‌هایی که رابط /audio/speech سازگار با OpenAI دارند (مثل AvalAI)
const SPEECH_PROVIDERS = new Set(['avalai', 'openai']);

export function speechConfig(env = process.env) {
  const provider = (env.AI_PROVIDER || 'gemini').trim().toLowerCase();
  const apiKey = (env.AI_API_KEY || '').trim();
  if (!SPEECH_PROVIDERS.has(provider) || !apiKey) {
    // کلید جداگانه‌ی AvalAI (مثلاً وقتی چت با مدل دیگری است) هم برای صدا کافی است
    const extra = (env.STUDIO_API_KEY || env.AVALAI_API_KEY || '').trim();
    if (!extra) return null;
    return { baseUrl: (env.STUDIO_BASE_URL || PROVIDERS.avalai.baseUrl).trim().replace(/\/+$/, ''), apiKey: extra };
  }
  const baseUrl = (env.AI_BASE_URL || PROVIDERS[provider].baseUrl).trim().replace(/\/+$/, '');
  return { baseUrl, apiKey };
}

const SPEECH_VOICES = new Set(['alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'nova', 'onyx', 'sage', 'shimmer', 'verse']);

async function speechTTS({ text, voice }, env, fetchImpl) {
  const cfg = speechConfig(env);
  if (!cfg) return json(500, { error: 'برای این صدا، AI_PROVIDER باید avalai یا openai باشد و AI_API_KEY تنظیم شده باشد.' });
  const name = String(voice || '').replace(/^oa:/, '');
  const voiceName = SPEECH_VOICES.has(name) ? name : (env.SPEECH_VOICE || 'nova');
  const models = [env.SPEECH_MODEL, 'gpt-4o-mini-tts', 'tts-1'].filter(Boolean);
  let last = 500;
  for (const model of [...new Set(models)]) {
    const res = await fetchImpl(`${cfg.baseUrl}/audio/speech`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify({ model, voice: voiceName, input: text, response_format: 'mp3' }),
    });
    if (res.ok) return new Response(await res.arrayBuffer(), { headers: { 'content-type': 'audio/mpeg' } });
    last = res.status;
    const detail = await res.text().catch(() => '');
    console.error(`[amy-tts] ${model} ${res.status}: ${detail.slice(0, 300)}`);
    if (res.status === 401 || res.status === 403 || res.status === 429) break;
  }
  return json(502, { error: `${upstreamError(last)} (کد ${last})` });
}

export async function handleTTS(request, env = process.env, fetchImpl = fetch) {
  if (request.method !== 'POST') return json(405, { error: 'فقط POST پشتیبانی می‌شود.' });
  const denied = checkAccess(request, env);
  if (denied) return denied;
  let body;
  try {
    body = await request.json();
  } catch {
    return json(400, { error: 'درخواست نامعتبر است.' });
  }
  const text = typeof body?.text === 'string' ? body.text.trim().slice(0, MAX_TTS_CHARS) : '';
  if (!text) return json(400, { error: 'متنی برای خواندن پیدا نشد.' });
  const style = typeof body?.style === 'string' ? body.style.slice(0, 200) : '';
  const voice = typeof body?.voice === 'string' ? body.voice : '';
  if (voice.startsWith('el:')) return elevenTTS({ text, voice }, env, fetchImpl);
  // بدون کلید Gemini، اگر AvalAI/OpenAI داریم صدا را از همان می‌سازیم
  if (voice.startsWith('oa:') || (!geminiKey(env) && speechConfig(env))) return speechTTS({ text, voice }, env, fetchImpl);
  return geminiTTS({ text, voice, style }, env, fetchImpl);
}

export async function handleVoices(request, env = process.env, fetchImpl = fetch) {
  const denied = checkAccess(request, env);
  if (denied) return denied;
  const out = { gemini: Boolean(geminiKey(env)), elevenlabs: [] };
  const key = (env.ELEVENLABS_API_KEY || '').trim();
  if (key) {
    try {
      const res = await fetchImpl('https://api.elevenlabs.io/v1/voices', { headers: { 'xi-api-key': key } });
      if (res.ok) {
        const data = await res.json();
        out.elevenlabs = (data.voices || []).slice(0, 100).map((v) => ({
          id: `el:${v.voice_id}`,
          name: String(v.name || '').slice(0, 60),
          labels: v.labels || {},
        }));
      }
    } catch {
      // فهرست ElevenLabs اختیاری است
    }
  }
  return json(200, out);
}

export function parseSegments(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    const a = text.indexOf('['), b = text.lastIndexOf(']');
    if (a < 0 || b <= a) return [];
    try {
      data = JSON.parse(text.slice(a, b + 1));
    } catch {
      return [];
    }
  }
  const list = Array.isArray(data) ? data : data?.segments;
  if (!Array.isArray(list)) return [];
  return list
    .map((s) => ({ start: Number(s.start), end: Number(s.end), text: String(s.text || '').trim() }))
    .filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > s.start && s.text)
    .slice(0, 400);
}

export async function handleTranscribe(request, env = process.env, fetchImpl = fetch) {
  if (request.method !== 'POST') return json(405, { error: 'فقط POST پشتیبانی می‌شود.' });
  const denied = checkAccess(request, env);
  if (denied) return denied;
  const key = geminiKey(env);
  if (!key) return json(500, { error: NO_KEY });
  let body;
  try {
    body = await request.json();
  } catch {
    return json(400, { error: 'درخواست نامعتبر است.' });
  }
  const audio = typeof body?.audio === 'string' ? body.audio : '';
  if (!audio || audio.length > MAX_AUDIO_B64) return json(400, { error: 'فایل صوتی خالی یا خیلی بزرگ است.' });
  const mimeType = /^audio\/[a-z0-9.+-]+$/i.test(body?.mimeType || '') ? body.mimeType : 'audio/wav';
  const language = typeof body?.language === 'string' ? body.language.slice(0, 60) : '';
  const target = language
    ? `Write every segment's text in ${language} (translate naturally if the speech is in another language).`
    : 'Write each segment in the language that is spoken, in its normal script.';
  const prompt = `Transcribe the speech in this audio as subtitles.
Return ONLY a JSON array: [{"start": seconds, "end": seconds, "text": "..."}].
Segments of 1-6 seconds, at most about 12 words each, split at natural pauses, times relative to the start of this audio with 0.1 s precision.
${target}
If there is no speech, return [].`;
  const model = env.STT_MODEL || 'gemini-flash-latest';
  const res = await fetchImpl(`${GEMINI_BASE}/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }, { inlineData: { mimeType, data: audio } }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.1 },
    }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    console.error(`[amy-stt] ${model} ${res.status}: ${detail.slice(0, 300)}`);
    return json(502, { error: `${upstreamError(res.status)} (کد ${res.status})` });
  }
  const data = await res.json().catch(() => null);
  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  return json(200, { segments: parseSegments(text) });
}
