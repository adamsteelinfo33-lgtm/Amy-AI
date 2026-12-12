// تابع سرور Vercel: مسیر /api/studio (استودیوی Amifit)
import { handleStudio } from '../lib/studio.js';

export async function GET(request) {
  return handleStudio(request);
}

export async function POST(request) {
  return handleStudio(request);
}
