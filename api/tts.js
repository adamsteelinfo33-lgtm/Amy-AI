// تابع سرور Vercel: مسیر /api/tts (صداگذاری ادیتور ویدئو)
import { handleTTS } from '../lib/media.js';

export async function POST(request) {
  return handleTTS(request);
}
