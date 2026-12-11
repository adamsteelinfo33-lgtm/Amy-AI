// تابع سرور Vercel: مسیر /api/credit (اعتبار AvalAI، فقط برای صاحب برنامه)
import { handleCredit } from '../lib/credit.js';

export async function GET(request) {
  return handleCredit(request);
}
