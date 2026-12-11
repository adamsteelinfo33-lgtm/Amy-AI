// تابع سرور Vercel: مسیر /api/voices (فهرست گوینده‌های اضافه، مثل ElevenLabs)
import { handleVoices } from '../lib/media.js';

export async function GET(request) {
  return handleVoices(request);
}
