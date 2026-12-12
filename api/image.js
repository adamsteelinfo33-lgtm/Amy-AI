// تابع سرور Vercel: مسیر /api/image (استودیوی Amifit)
import { handleImage } from '../lib/studio.js';

export async function GET(request) {
  return handleImage(request);
}

export async function POST(request) {
  return handleImage(request);
}
