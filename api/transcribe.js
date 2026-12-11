// تابع سرور Vercel: مسیر /api/transcribe (زیرنویس خودکار ادیتور ویدئو)
import { handleTranscribe } from '../lib/media.js';

export async function POST(request) {
  return handleTranscribe(request);
}
