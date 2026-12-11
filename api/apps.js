// تابع سرور Vercel: مسیر /api/apps (لینک Amifit Voice و Amifit Creator)
import { handleApps } from '../lib/apps.js';

export async function GET(request) {
  return handleApps(request);
}
