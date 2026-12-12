import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleTTS, handleTranscribe, handleVoices, parseSegments, pcmToWav, geminiKey } from '../lib/media.js';

const env = { AI_PROVIDER: 'gemini', AI_API_KEY: 'k' };
const post = (body) => new Request('http://x/api', { method: 'POST', body: JSON.stringify(body) });
const ok = (data) => new Response(JSON.stringify(data), { status: 200 });

test('geminiKey uses AI_API_KEY only for the gemini provider', () => {
  assert.equal(geminiKey({ AI_PROVIDER: 'gemini', AI_API_KEY: 'a' }), 'a');
  assert.equal(geminiKey({ AI_PROVIDER: 'groq', AI_API_KEY: 'a' }), '');
  assert.equal(geminiKey({ AI_PROVIDER: 'groq', AI_API_KEY: 'a', GEMINI_API_KEY: 'g' }), 'g');
});

test('tts wraps raw PCM from Gemini into a WAV file', async () => {
  let sent;
  const pcm = Buffer.alloc(480);
  const fetchImpl = async (url, init) => {
    sent = { url, body: JSON.parse(init.body) };
    return ok({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/L16;rate=24000', data: pcm.toString('base64') } }] } }] });
  };
  const res = await handleTTS(post({ text: 'سلام', voice: 'Puck' }), env, fetchImpl);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'audio/wav');
  const buf = Buffer.from(await res.arrayBuffer());
  assert.equal(buf.subarray(0, 4).toString(), 'RIFF');
  assert.equal(buf.length, 44 + 480);
  assert.equal(sent.body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, 'Puck');
});

test('tts retries without style when the model rejects it', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const b = JSON.parse(init.body);
    calls.push(b.contents[0].parts[0].speech_metadata);
    if (b.contents[0].parts[0].speech_metadata) return new Response('bad', { status: 400 });
    return ok({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/wav', data: pcmToWav(Buffer.alloc(4)).toString('base64') } }] } }] });
  };
  const res = await handleTTS(post({ text: 'hi', voice: 'Kore', style: 'cheerful' }), env, fetchImpl);
  assert.equal(res.status, 200);
  assert.equal(calls.length, 2);
});

test('tts explains a missing Gemini key', async () => {
  const res = await handleTTS(post({ text: 'hi' }), { AI_PROVIDER: 'groq', AI_API_KEY: 'x' }, async () => assert.fail());
  assert.equal(res.status, 500);
  assert.match((await res.json()).error, /GEMINI_API_KEY/);
});

test('transcribe returns cleaned segments and passes the target language', async () => {
  let prompt;
  const fetchImpl = async (url, init) => {
    prompt = JSON.parse(init.body).contents[0].parts[0].text;
    return ok({ candidates: [{ content: { parts: [{ text: '[{"start":0,"end":1.5,"text":"Hello"},{"start":2,"end":1,"text":"bad"}]' }] } }] });
  };
  const res = await handleTranscribe(post({ audio: 'AAAA', mimeType: 'audio/wav', language: 'English' }), env, fetchImpl);
  assert.deepEqual((await res.json()).segments, [{ start: 0, end: 1.5, text: 'Hello' }]);
  assert.match(prompt, /in English/);
});

test('parseSegments accepts wrapped objects and text around JSON', () => {
  assert.equal(parseSegments('{"segments":[{"start":0,"end":1,"text":"a"}]}').length, 1);
  assert.equal(parseSegments('here: [{"start":0,"end":1,"text":"a"}] done').length, 1);
  assert.deepEqual(parseSegments('nope'), []);
});

test('voices lists ElevenLabs voices only when a key is set', async () => {
  const none = await (await handleVoices(new Request('http://x'), env, async () => assert.fail())).json();
  assert.deepEqual(none, { gemini: true, elevenlabs: [] });
  const withEl = await (await handleVoices(new Request('http://x'), { ...env, ELEVENLABS_API_KEY: 'e' }, async () => ok({ voices: [{ voice_id: 'abc', name: 'Rachel', labels: { gender: 'female' } }] }))).json();
  assert.equal(withEl.elevenlabs[0].id, 'el:abc');
});

test('media endpoints respect AMY_ACCESS_CODE', async () => {
  const locked = { ...env, AMY_ACCESS_CODE: 'secret' };
  const req = (code) => new Request('http://x/api/tts', { method: 'POST', headers: code ? { 'x-amy-code': code } : {}, body: JSON.stringify({ text: 'hi' }) });
  const never = async () => { throw new Error('should not call upstream'); };
  assert.equal((await handleTTS(req(''), locked, never)).status, 401);
  assert.equal((await handleTTS(req('wrong'), locked, never)).status, 401);
  assert.equal((await handleVoices(new Request('http://x/api/voices'), locked)).status, 401);
  assert.equal((await handleTranscribe(post({ audio: 'AAAA' }), locked, never)).status, 401);
});

test('tts uses AvalAI /audio/speech when there is no Gemini key', async () => {
  let sent;
  const fetchImpl = async (url, init) => {
    sent = { url, auth: init.headers.authorization, body: JSON.parse(init.body) };
    return new Response(Buffer.from('ID3'), { status: 200 });
  };
  const res = await handleTTS(post({ text: 'سلام رفیق' }), { AI_PROVIDER: 'avalai', AI_API_KEY: 'av' }, fetchImpl);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'audio/mpeg');
  assert.equal(sent.url, 'https://api.avalai.ir/v1/audio/speech');
  assert.equal(sent.auth, 'Bearer av');
  assert.equal(sent.body.input, 'سلام رفیق');
  assert.equal(sent.body.voice, 'nova');
});

test('AvalAI tts falls back to tts-1 when the first model is missing', async () => {
  const models = [];
  const fetchImpl = async (url, init) => {
    const m = JSON.parse(init.body).model;
    models.push(m);
    return m === 'tts-1' ? new Response('x', { status: 200 }) : new Response('nf', { status: 404 });
  };
  const res = await handleTTS(post({ text: 'hi' }), { AI_PROVIDER: 'avalai', AI_API_KEY: 'av' }, fetchImpl);
  assert.equal(res.status, 200);
  assert.deepEqual(models, ['gpt-4o-mini-tts', 'tts-1']);
});
