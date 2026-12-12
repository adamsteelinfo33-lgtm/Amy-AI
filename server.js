// سرور Amifit: برای اجرای محلی (npm start) و میزبانی روی سرورهایی مثل لیارا. بدون نیاز به نصب هیچ پکیجی.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { handleChat } from './lib/chat.js';
import { handleTranslate } from './lib/translate.js';
import { handleCredit } from './lib/credit.js';
import { handleApps } from './lib/apps.js';
import { handleAdmin } from './lib/admin.js';
import { handleConfig } from './lib/settings.js';
import { handleTTS, handleTranscribe, handleVoices } from './lib/media.js';

const PORT = Number(process.env.PORT || 3000);

const API = {
  '/api/chat': handleChat,
  '/api/translate': handleTranslate,
  '/api/credit': handleCredit,
  '/api/apps': handleApps,
  '/api/admin': handleAdmin,
  '/api/config': handleConfig,
  '/api/tts': handleTTS,
  '/api/transcribe': handleTranscribe,
  '/api/voices': handleVoices,
};

// فقط همین فایل‌ها به مرورگر داده می‌شوند (کد سرور و تنظیمات هرگز)
const STATIC = {
  '/': ['index.html', 'text/html'],
  '/index.html': ['index.html', 'text/html'],
  '/i18n.js': ['i18n.js', 'text/javascript'],
  '/code-tools.js': ['code-tools.js', 'text/javascript'],
  '/sw.js': ['sw.js', 'text/javascript'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
  '/icons/icon.svg': ['icons/icon.svg', 'image/svg+xml'],
  '/icons/icon-180.png': ['icons/icon-180.png', 'image/png'],
  '/icons/icon-192.png': ['icons/icon-192.png', 'image/png'],
  '/icons/icon-512.png': ['icons/icon-512.png', 'image/png'],
  '/video': ['video/index.html', 'text/html'],
  '/video/': ['video/index.html', 'text/html'],
  '/video/index.html': ['video/index.html', 'text/html'],
  '/video/manifest.webmanifest': ['video/manifest.webmanifest', 'application/manifest+json'],
  '/video/sw.js': ['video/sw.js', 'text/javascript'],
  '/video/icon.svg': ['video/icon.svg', 'image/svg+xml'],
  '/download': ['download.html', 'text/html'],
  '/apps/version.json': ['app-version.json', 'application/json'],
};

// پنل مدیریت: هیچ لینکی در برنامه ندارد. آدرسش با AMIFIT_ADMIN_PATH (پیش‌فرض /admin) تعیین می‌شود
// و اگر AMIFIT_ADMIN_HOST (مثلاً admin.amifitai.com) تنظیم شود، روی آن زیردامنه در صفحهٔ اصلی باز می‌شود.
const ADMIN_PATH = '/' + (process.env.AMIFIT_ADMIN_PATH || 'admin').trim().replace(/^\/+|\/+$/g, '');
const ADMIN_HOST = (process.env.AMIFIT_ADMIN_HOST || '').trim().toLowerCase();
const ADMIN_HEADERS = {
  'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
  'x-robots-tag': 'noindex, nofollow', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer',
};

createServer(async (req, res) => {
  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    const host = String(req.headers.host || '').split(':')[0].toLowerCase();
    const adminHost = ADMIN_HOST && host === ADMIN_HOST;
    if (path === ADMIN_PATH || path === ADMIN_PATH + '/' || (adminHost && path === '/')) {
      res.writeHead(200, ADMIN_HEADERS);
      return res.end(await readFile(new URL('./admin.html', import.meta.url)));
    }
    // روی زیردامنهٔ مدیریت فقط پنل و API در دسترس است، نه خود برنامه
    if (adminHost && !path.startsWith('/api/')) return res.writeHead(404).end('Not found');
    const handler = API[path];
    if (handler) {
      const request = new Request(`http://localhost${path}`, {
        method: req.method,
        headers: req.headers,
        body: req.method === 'POST' ? Readable.toWeb(req) : undefined,
        duplex: 'half',
      });
      const response = await handler(request);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      if (response.body) for await (const chunk of response.body) res.write(chunk);
      return res.end();
    }
    const file = STATIC[path];
    if (file) {
      res.writeHead(200, {
        'content-type': file[1].startsWith('image/png') ? file[1] : `${file[1]}; charset=utf-8`,
        'cache-control': 'no-cache',
        'x-content-type-options': 'nosniff',
      });
      return res.end(await readFile(new URL(`./${file[0]}`, import.meta.url)));
    }
    if (path === '/health') return res.writeHead(200).end('ok');
    res.writeHead(404).end('Not found');
  } catch (err) {
    console.error(err);
    if (!res.headersSent) res.writeHead(500);
    res.end('خطای سرور');
  }
}).listen(PORT, () => console.log(`Amifit روی پورت ${PORT} اجرا شد`));
