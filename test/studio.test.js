import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { handleImage, handleVideo, handleStudio, studioConfig, normalizeStatus, parseDataUrl, resetUsage } from '../lib/studio.js';
import { speechConfig } from '../lib/media.js';

const env = { AI_PROVIDER: 'avalai', AI_API_KEY: 'k' };
const post = (body, headers = {}) => new Request('http://x/api', { method: 'POST', headers, body: JSON.stringify(body) });
const ok = (data) => new Response(JSON.stringify(data), { status: 200 });
const PNG = 'data:image/png;base64,' + Buffer.from('fakepng').toString('base64');

beforeEach(() => resetUsage());

test('studioConfig picks the right key', () => {
  assert.equal(studioConfig({ AI_PROVIDER: 'gemini', AI_API_KEY: 'g' }), null);
  assert.deepEqual(studioConfig(env), { apiKey: 'k', baseUrl: 'https://api.avalai.ir/v1' });
  assert.deepEqual(studioConfig({ AI_PROVIDER: 'gemini', AI_API_KEY: 'g', AVALAI_API_KEY: 'a' }), { apiKey: 'a', baseUrl: 'https://api.avalai.ir/v1' });
  assert.equal(studioConfig({ STUDIO_API_KEY: 's', STUDIO_BASE_URL: 'https://e.x/v1/' }).baseUrl, 'https://e.x/v1');
});

test('speech also works with a separate AvalAI key', () => {
  assert.equal(speechConfig({ AI_PROVIDER: 'gemini', AI_API_KEY: 'g', AVALAI_API_KEY: 'a' }).apiKey, 'a');
  assert.equal(speechConfig({ AI_PROVIDER: 'gemini', AI_API_KEY: 'g' }), null);
});

test('image explains a missing key', async () => {
  const res = await handleImage(post({ prompt: 'x' }), { AI_PROVIDER: 'gemini', AI_API_KEY: 'g' }, async () => assert.fail());
  assert.equal(res.status, 503);
  assert.match((await res.json()).error, /AVALAI_API_KEY/);
});

test('image generation returns a data URL and falls back to the next model on 404', async () => {
  const models = [];
  const fetchImpl = async (url, init) => {
    assert.match(url, /\/images\/generations$/);
    const b = JSON.parse(init.body);
    models.push(b.model);
    if (b.model === 'gpt-image-1-mini') return new Response('model not found', { status: 404 });
    assert.equal(b.size, '1024x1536');
    return ok({ data: [{ b64_json: 'QUJD' }] });
  };
  const res = await handleImage(post({ prompt: 'گربه', aspect: 'portrait', quality: 'low' }), env, fetchImpl);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.image, 'data:image/png;base64,QUJD');
  assert.deepEqual(models, ['gpt-image-1-mini', 'gpt-image-1']);
});

test('image edit sends multipart with the source image', async () => {
  let form;
  const fetchImpl = async (url, init) => {
    assert.match(url, /\/images\/edits$/);
    form = init.body;
    return ok({ data: [{ b64_json: 'QUJD' }] });
  };
  const res = await handleImage(post({ prompt: 'پس‌زمینه را ساحل کن', image: PNG }), env, fetchImpl);
  assert.equal(res.status, 200);
  assert.ok(form instanceof FormData);
  assert.equal(form.get('prompt'), 'پس‌زمینه را ساحل کن');
  assert.equal(Buffer.from(await form.get('image').arrayBuffer()).toString(), 'fakepng');
});

test('daily image limit stops spending, owner is not limited, failures are refunded', async () => {
  const lim = { ...env, IMAGE_DAILY_LIMIT: '1', AMY_OWNER_CODE: 'boss' };
  const bad = async () => new Response('server', { status: 500 });
  assert.equal((await handleImage(post({ prompt: 'a' }), lim, bad)).status, 502); // refunded
  const good = async () => ok({ data: [{ b64_json: 'QQ==' }] });
  assert.equal((await handleImage(post({ prompt: 'a' }), lim, good)).status, 200);
  const blocked = await handleImage(post({ prompt: 'a' }), lim, good);
  assert.equal(blocked.status, 429);
  assert.match((await blocked.json()).error, /سقف/);
  assert.equal((await handleImage(post({ prompt: 'a' }, { 'x-amy-owner': 'boss' }), lim, good)).status, 200);
});

test('content policy errors are explained in Persian', async () => {
  const res = await handleImage(post({ prompt: 'x' }), env, async () => new Response('{"error":{"message":"rejected by safety system"}}', { status: 400 }));
  assert.match((await res.json()).error, /قوانین محتوا/);
});

test('video create, status and download', async () => {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push([init.method || 'GET', url]);
    if (init.method === 'POST') {
      assert.equal(init.body.get('model'), 'sora-2');
      assert.equal(init.body.get('seconds'), '8');
      assert.equal(init.body.get('size'), '1280x720');
      assert.ok(init.body.get('input_reference'));
      return ok({ id: 'video_123', status: 'queued', progress: 0 });
    }
    if (url.endsWith('/content')) return new Response('MP4DATA', { status: 200, headers: { 'content-type': 'video/mp4' } });
    return ok({ id: 'video_123', status: 'in_progress', progress: 42 });
  };
  const created = await handleVideo(post({ prompt: 'دریا', aspect: 'landscape', seconds: 8, image: PNG }), env, fetchImpl);
  assert.equal(created.status, 200);
  assert.deepEqual(await created.json(), { id: 'video_123', status: 'working', progress: 0, error: null, model: 'sora-2', seconds: '8', size: '1280x720' });
  const st = await handleVideo(new Request('http://x/api/video?id=video_123'), env, fetchImpl);
  assert.equal((await st.json()).progress, 42);
  const dl = await handleVideo(new Request('http://x/api/video?id=video_123&download=1'), env, fetchImpl);
  assert.equal(dl.headers.get('content-type'), 'video/mp4');
  assert.equal(await dl.text(), 'MP4DATA');
  assert.equal(calls[2][1], 'https://api.avalai.ir/v1/videos/video_123/content');
});

test('video rejects bad ids and respects the daily limit', async () => {
  assert.equal((await handleVideo(new Request('http://x/api/video?id=../../x'), env, async () => assert.fail())).status, 400);
  const lim = { ...env, VIDEO_DAILY_LIMIT: '0' };
  assert.equal((await handleVideo(post({ prompt: 'a' }), lim, async () => assert.fail())).status, 429);
});

test('helpers', async () => {
  assert.equal(normalizeStatus('completed'), 'done');
  assert.equal(normalizeStatus('succeeded'), 'done');
  assert.equal(normalizeStatus('failed'), 'failed');
  assert.equal(normalizeStatus('queued'), 'working');
  assert.equal(parseDataUrl('data:text/html;base64,AAAA'), null);
  assert.equal(parseDataUrl(PNG).mime, 'image/png');
  const s = await (await handleStudio(new Request('http://x/api/studio'), { ...env, IMAGE_DAILY_LIMIT: '5' })).json();
  assert.equal(s.image, true);
  assert.equal(s.left.image, 5);
});
