import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleApps, safeUrl } from '../lib/apps.js';

test('returns configured app links, null when unset', async () => {
  const res = await handleApps(new Request('http://x/api/apps'), { AMIFIT_VOICE_URL: ' https://voice.amifitai.com ' });
  assert.deepEqual(await res.json(), { voice: 'https://voice.amifitai.com/', creator: null });
});

test('rejects non-http links', () => {
  assert.equal(safeUrl('javascript:alert(1)'), null);
  assert.equal(safeUrl('not a url'), null);
  assert.equal(safeUrl('http://localhost:4000/x'), 'http://localhost:4000/x');
});
