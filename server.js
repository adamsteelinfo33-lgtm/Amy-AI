// سرور ساده برای اجرای محلی (بدون نیاز به نصب هیچ پکیجی): npm start
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { handleChat } from './lib/chat.js';
import { handleTTS, handleTranscribe, handleVoices } from './lib/media.js';

const API = { '/api/chat': handleChat, '/api/tts': handleTTS, '/api/transcribe': handleTranscribe, '/api/voices': handleVoices };

const PORT = Number(process.env.PORT || 3000);

createServer(async (req, res) => {
  try {
    if (API[req.url]) {
      const request = new Request(`http://localhost${req.url}`, {
        method: req.method,
        headers: req.headers,
        body: req.method === 'POST' ? Readable.toWeb(req) : undefined,
        duplex: 'half',
      });
      const response = await API[req.url](request);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      if (response.body) for await (const chunk of response.body) res.write(chunk);
      return res.end();
    }
    if (req.url === '/video' || req.url === '/video/' || req.url === '/video/index.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(await readFile(new URL('./video/index.html', import.meta.url)));
    }
    if (req.url === '/i18n.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' });
      return res.end(await readFile(new URL('./i18n.js', import.meta.url)));
    }
    if (req.url === '/' || req.url === '/index.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(await readFile(new URL('./index.html', import.meta.url)));
    }
    res.writeHead(404).end('Not found');
  } catch (err) {
    console.error(err);
    if (!res.headersSent) res.writeHead(500);
    res.end('خطای سرور');
  }
}).listen(PORT, () => console.log(`Amy روی http://localhost:${PORT} اجرا شد`));
