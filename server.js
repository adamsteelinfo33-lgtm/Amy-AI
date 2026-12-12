// سرور Amifit: برای اجرای محلی (npm start) و میزبانی روی سرورهایی مثل لیارا. بدون نیاز به نصب هیچ پکیجی.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { handleChat } from './lib/chat.js';
import { handleTranslate } from './lib/translate.js';
import { handleCredit } from './lib/credit.js';
import { handleApps } from './lib/apps.js';
import { handleTTS, handleTranscribe, handleVoices } from './lib/media.js';
import { handleImage, handleVideo, handleStudio } from './lib/studio.js';

const PORT = Number(process.env.PORT || 3000);

const API = {
  '/api/chat': handleChat,
  '/api/translate': handleTranslate,
  '/api/credit': handleCredit,
  '/api/apps': handleApps,
  '/api/tts': handleTTS,
  '/api/transcribe': handleTranscribe,
  '/api/voices': handleVoices,
  '/api/image': handleImage,
  '/api/video': handleVideo,
  '/api/studio': handleStudio,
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
  '/studio': ['studio/index.html', 'text/html'],
  '/studio/': ['studio/index.html', 'text/html'],
  '/download': ['download.html', 'text/html'],
  '/apps/version.json': ['app-version.json', 'application/json'],
};

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;
    const handler = API[path];
    if (handler) {
      const request = new Request(`http://localhost${path}${url.search}`, {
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
