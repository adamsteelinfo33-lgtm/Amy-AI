// تابع سرور Vercel: مسیر /api/models (فهرست مدل‌هایی که کاربر می‌تواند انتخاب کند)
import { handleModels } from '../lib/models.js';

export async function GET(request) {
  return handleModels(request);
}
