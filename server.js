// سرور Amifit: برای اجرای محلی (npm start) و میزبانی روی سرورهایی مثل لیارا. بدون نیاز به نصب هیچ پکیجی.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { handleChat } from './lib/chat.js';
import { handleTranslate } from './lib/translate.js';
import { handleCredit } from './lib/credit.js';
import { handleApps } from './lib/apps.js';
import { handleTTS, handleTranscribe, handleVoices } from './lib/media.js';
import { handleAuth } from './lib/auth.js';

const PORT = Number(process.env.PORT || 3000);

const API = {
  '/api/chat': handleChat,
  '/api/translate': handleTranslate,
  '/api/credit': handleCredit,
  '/api/apps': handleApps,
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
  '/account.js': ['account.js', 'text/javascript'],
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
  '/login': ['login.html', 'text/html'],
  '/account': ['login.html', 'text/html'],
};

createServer(async (req, res) => {
  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    const handler = API[path] || (path.startsWith('/api/auth/') ? handleAuth : null);
    if (handler) {
      const request = new Request(`http://localhost${req.url}`, {
        method: req.method,
        headers: req.headers,
        body: req.method === 'POST' || req.method === 'PUT' ? Readable.toWeb(req) : undefined,
        duplex: 'half',
      });
      const response = await handler(request);
      const headers = Object.fromEntries(response.headers);
      // چند کوکی باید جدا جدا فرستاده شوند
      const cookies = response.headers.getSetCookie();
      if (cookies.length) headers['set-cookie'] = cookies;
      res.writeHead(response.status, headers);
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
