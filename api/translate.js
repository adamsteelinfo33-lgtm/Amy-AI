// تابع سرور Vercel: مسیر /api/translate (ترجمه‌ی خودکار متن‌های رابط)
import { handleTranslate } from '../lib/translate.js';

export async function POST(request) {
  return handleTranslate(request);
}
