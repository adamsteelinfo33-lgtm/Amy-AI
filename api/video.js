// تابع سرور Vercel: مسیر /api/video (استودیوی Amifit)
import { handleVideo } from '../lib/studio.js';

export async function GET(request) {
  return handleVideo(request);
}

export async function POST(request) {
  return handleVideo(request);
}
