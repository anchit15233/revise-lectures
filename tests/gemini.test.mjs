import test from 'node:test';
import assert from 'node:assert/strict';
import { callJson, _resetGeminiState, friendlyGoogleError, BUSY_MESSAGE } from '../netlify/lib/gemini.mjs';

const env = { GEMINI_API_KEY: 'k' };
const ok = (obj) => Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] }, finishReason: 'STOP' }] });
const busy = () => Response.json({ error: { message: 'This model is currently experiencing high demand.' } }, { status: 503 });
const models = { models: [{ name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] }] };

function fakeGemini(plan) {
  const calls = [];
  const fetchImpl = async (url) => {
    const u = new URL(url);
    if (u.pathname.endsWith('/models')) return Response.json(models);
    const model = u.pathname.split('/models/')[1].split(':')[0];
    calls.push(model);
    return plan(model, calls.length);
  };
  return { fetchImpl, calls };
}
const base = { env, system: 's', parts: [{ text: 'x' }], schema: { type: 'object', properties: { a: { type: 'string' } } }, timeoutMs: 600_000 };

test('busy main model: Flash-Lite answers instead', async () => {
  _resetGeminiState();
  const g = fakeGemini((m) => (m === 'gemini-3.8-flash' ? busy() : ok({ a: 'lite' })));
  const sleeps = [];
  assert.deepEqual(await callJson({ ...base, fetchImpl: g.fetchImpl, sleep: async (ms) => sleeps.push(ms) }), { a: 'lite' });
  assert.deepEqual(g.calls, ['gemini-3.8-flash', 'gemini-3.5-flash-lite']);
  assert.deepEqual(sleeps, []);
});

test('both busy: waits, tries again, succeeds', async () => {
  _resetGeminiState();
  const g = fakeGemini((m, n) => (n <= 2 ? busy() : ok({ a: m })));
  const sleeps = [];
  const out = await callJson({ ...base, fetchImpl: g.fetchImpl, sleep: async (ms) => sleeps.push(ms) });
  assert.equal(out.a, 'gemini-3.8-flash');
  assert.deepEqual(sleeps, [4000]);
  assert.equal(g.calls.length, 3);
});

test('busy for good: gives up after 4 rounds with the friendly message', async () => {
  _resetGeminiState();
  const g = fakeGemini(() => busy());
  const sleeps = [];
  await assert.rejects(callJson({ ...base, fetchImpl: g.fetchImpl, sleep: async (ms) => sleeps.push(ms) }), (e) => e.message === BUSY_MESSAGE && e.status === 503);
  assert.deepEqual(sleeps, [4000, 12000, 30000]);
  assert.equal(g.calls.length, 8);
});

test('short deadline: no long waits', async () => {
  _resetGeminiState();
  const g = fakeGemini(() => busy());
  const sleeps = [];
  await assert.rejects(callJson({ ...base, timeoutMs: 8_000, fetchImpl: g.fetchImpl, sleep: async (ms) => sleeps.push(ms) }));
  assert.deepEqual(sleeps, []);
});

test('a bad key stops at once with a clear message', async () => {
  _resetGeminiState();
  const g = fakeGemini(() => Response.json({ error: { message: 'API key not valid. Please pass a valid API key.' } }, { status: 400 }));
  await assert.rejects(callJson({ ...base, fetchImpl: g.fetchImpl, sleep: async () => {} }), /GEMINI_API_KEY/);
  assert.equal(g.calls.length, 1);
});

test('friendlyGoogleError never shows Google’s raw text', () => {
  assert.match(friendlyGoogleError(400, 'API key not valid'), /GEMINI_API_KEY/);
  assert.match(friendlyGoogleError(400, 'Unsupported file_uri'), /couldn’t open this video/);
  assert.equal(friendlyGoogleError(400, 'weird'), 'Gemini couldn’t read this lecture right now. Please try again.');
});
