// تابع سرور Vercel: مسیر /api/chat
import { handleChat } from '../lib/chat.js';

export async function POST(request) {
  return handleChat(request);
}
