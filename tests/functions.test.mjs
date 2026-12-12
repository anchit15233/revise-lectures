import test from 'node:test';
import assert from 'node:assert/strict';
import { run as lecture } from '../netlify/functions/lecture.mjs';
import { run as notes } from '../netlify/functions/notes.mjs';
import { run as status } from '../netlify/functions/status.mjs';
import { run as work } from '../netlify/functions/work.mjs';
import { _clearMemory, openStore } from '../netlify/lib/store.mjs';
import { _resetGeminiState } from '../netlify/lib/gemini.mjs';
import { makeFetch } from '../verify/mock-upstream.mjs';

// NOTES_ON_OPEN '0' here: these tests follow notes made on the tap; the last test covers notes made on open.
const env = { LECTURE_STORE: 'memory', YOUTUBE_API_KEY: 'yt-test-key', GEMINI_API_KEY: 'g', DAILY_LIMIT: '30', GEMINI_BACKOFF_MS: '0,1,1,1', NOTES_ON_OPEN: '0' };
const post = (path, body) => new Request(`http://local${path}`, { method: 'POST', body: JSON.stringify(body) });

/** fetch that runs /api/work right away (awaited), like Netlify's background function but synchronous for tests. */
function harness(opts = {}) {
  const log = [];
  const upstream = makeFetch({ ...opts, log });
  const triggers = [];
  const fetchImpl = async (url, init) => {
    if (new URL(String(url)).pathname === '/api/work') {
      triggers.push(JSON.parse(init.body));
      await work(new Request(String(url), init), { env: opts.env || env, fetchImpl: upstream });
      return new Response(null, { status: 202 });
    }
    return upstream(url, init);
  };
  return { fetchImpl, log, triggers };
}
const reset = () => { _clearMemory(); _resetGeminiState(); };

test('full flow: overview first, notes only when asked, results cached', async () => {
  reset();
  const h = harness();
  let res = await lecture(post('/api/lecture', { url: 'https://youtu.be/lecture0001?si=x' }), { env, fetchImpl: h.fetchImpl, ip: '1.1.1.1' });
  assert.equal(res.status, 200);
  res = await status(new Request('http://local/api/status?v=lecture0001'), { env });
  const s = await res.json();
  assert.equal(s.video.duration, 4360);
  assert.equal(s.video.channelId, undefined, 'internal ids are not sent to the browser');
  assert.equal(s.reviews.status, 'done');
  assert.equal(s.reviews.result.basedOn, 27); // 32 comments - 5 spam
  assert.deepEqual(s.reviews.result.pros.map((p) => p.text), ['Clear explanation of Coulomb’s law', 'Good for beginners']); // "Funny teacher" had 2
  assert.equal(s.reviews.result.cons.length, 2);
  assert.equal(s.topics.result.length, 8);
  assert.equal(s.topics.result[7].start, 3795);
  assert.equal(s.notes, null, 'no notes until the student asks');
  assert.equal(h.log.length, 1 + 5, 'Gemini calls: comments, and topics in 5 parts read at once');
  const topicsReq = h.log.find((b) => b.contents[0].parts[0].file_data);
  assert.equal(topicsReq.contents[0].parts[0].file_data.file_uri, 'https://www.youtube.com/watch?v=lecture0001');
  assert.equal(topicsReq.generationConfig.mediaResolution, 'MEDIA_RESOLUTION_LOW');

  res = await notes(post('/api/notes', { v: 'lecture0001' }), { env, fetchImpl: h.fetchImpl, ip: '1.1.1.1' });
  const n = (await res.json()).notes;
  assert.equal(n.status, 'done');
  assert.equal(n.result.practice.length, 6);
  assert.equal(n.result.sections.length, 4);
  assert.equal(n.result.sections[2].formulas[0].time, 1270);
  assert.equal(n.result.sections[2].formulas[0].tex, 'F = \\frac{k\\,q_1 q_2}{r^2}');
  assert.equal(n.result.fewQuestions, false);
  const parts = h.log.filter((b) => /complete study notes/.test(b.systemInstruction.parts[0].text));
  assert.equal(parts.length, 7, 'notes made in 7 parts along the topics');
  assert.deepEqual(parts.map((b) => b.contents[0].parts[0].video_metadata.start_offset).sort((x, y) => parseInt(x, 10) - parseInt(y, 10)),
    ['0s', '730s', '1188s', '1882s', '2405s', '3090s', '3795s']);
  assert.equal(parts[0].contents[0].parts[0].video_metadata.fps, 0.56, 'same frames as one whole-lecture request: (300000/4360 - 32)/66 = 0.557');
  assert.match(parts[0].systemInstruction.parts[0].text, /one part of a recorded lecture/);
});

test('opening the same lecture again reuses everything (no new AI calls)', async () => {
  const h = harness();
  const res = await lecture(post('/api/lecture', { url: 'lecture0001' }), { env, fetchImpl: h.fetchImpl, ip: '2.2.2.2' });
  assert.equal(res.status, 200);
  assert.equal(h.log.length, 0);
  assert.equal(h.triggers.length, 0);
});

test('students get a clear reason for videos that cannot be read', async () => {
  reset();
  const h = harness();
  const cases = { 'not a link': 400, 'https://youtu.be/privateVid1': 422, 'https://youtu.be/tooLongVid1': 422, 'https://youtu.be/missingVid1': 404 };
  for (const [url, code] of Object.entries(cases)) {
    const res = await lecture(post('/api/lecture', { url }), { env, fetchImpl: h.fetchImpl });
    assert.equal(res.status, code, url);
    assert.ok((await res.json()).error.length > 10);
  }
  const noKey = await lecture(post('/api/lecture', { url: 'lecture0001' }), { env: { ...env, YOUTUBE_API_KEY: '' }, fetchImpl: h.fetchImpl });
  assert.equal(noKey.status, 503);
  assert.match((await noKey.json()).error, /YOUTUBE_API_KEY/);
});

test('few comments and comments turned off', async () => {
  reset();
  const h = harness();
  for (const [id, kind] of [['fewcomments', 'few'], ['commentsOff', 'off']]) {
    await lecture(post('/api/lecture', { url: id }), { env, fetchImpl: h.fetchImpl });
    const s = await (await status(new Request(`http://local/api/status?v=${id}`), { env })).json();
    assert.equal(s.reviews.result.kind, kind);
  }
  assert.equal(h.log.filter((b) => /viewer comments/.test(b.systemInstruction.parts[0].text)).length, 0, 'no AI call when there are too few comments');
});

test('a Gemini failure becomes a friendly, retryable error, and retry works', async () => {
  reset();
  let fail = true;
  const h = harness({ gemini: { topics: () => (fail ? new Response(JSON.stringify({ error: { message: 'overloaded' } }), { status: 503 }) : undefined) } });
  await lecture(post('/api/lecture', { url: 'lecture0001' }), { env, fetchImpl: h.fetchImpl });
  let s = await (await status(new Request('http://local/api/status?v=lecture0001'), { env })).json();
  assert.equal(s.topics.status, 'error');
  assert.equal(s.topics.error, 'Gemini is very busy right now. Please try again in a few minutes.');
  assert.equal(s.reviews.status, 'done', 'one part failing does not break the other');
  fail = false;
  await lecture(post('/api/lecture', { url: 'lecture0001' }), { env, fetchImpl: h.fetchImpl });
  s = await (await status(new Request('http://local/api/status?v=lecture0001'), { env })).json();
  assert.equal(s.topics.status, 'done');
});

test('notes that break the rules are cleaned before saving', async () => {
  reset();
  const h = harness({ gemini: { notes: { sections: [{ title: 'Kept', time: '0:30', points: ['abc def'], stressed: ['not in line'], formulas: [{ formula: 'X', tex: '', symbols: [], use: '', time: '99:00:00' }] }], likely: [],
    practice: [{ question: 'Q', options: ['a', 'a', 'b', 'c'], answer: 0, time: '1:00' }, { question: 'Q2', options: ['a', 'b', 'c', 'd'], answer: 1, explain: 'e', time: '1:00' }] } } });
  await lecture(post('/api/lecture', { url: 'lecture0001' }), { env, fetchImpl: h.fetchImpl });
  const n = (await (await notes(post('/api/notes', { v: 'lecture0001' }), { env, fetchImpl: h.fetchImpl })).json()).notes;
  assert.equal(n.status, 'done');
  assert.deepEqual(n.result.sections[0].formulas, []); // time past the end
  assert.deepEqual(n.result.sections[0].points[0].stressed, []); // phrase not in the text
  assert.equal(n.result.practice.length, 1);         // duplicate options dropped
  assert.equal(n.result.fewQuestions, true);
});

test('daily limit per visitor counts only new work', async () => {
  reset();
  const h = harness();
  const e2 = { ...env, DAILY_LIMIT: '1' };
  assert.equal((await lecture(post('/api/lecture', { url: 'lecture0001' }), { env: e2, fetchImpl: h.fetchImpl, ip: '9.9.9.9' })).status, 200);
  assert.equal((await lecture(post('/api/lecture', { url: 'lecture0001' }), { env: e2, fetchImpl: h.fetchImpl, ip: '9.9.9.9' })).status, 200, 'cached: free');
  assert.equal((await lecture(post('/api/lecture', { url: 'fewcomments' }), { env: e2, fetchImpl: h.fetchImpl, ip: '9.9.9.9' })).status, 429);
});

test('work does nothing unless something was queued', async () => {
  reset();
  const h = harness();
  await work(post('/api/work', { id: 'lecture0001', part: 'notes' }), { env, fetchImpl: h.fetchImpl });
  assert.equal(h.log.length, 0);
  const store = await openStore(env);
  assert.equal(await store.get('notes/lecture0001'), null);
});

test('lectures read with older instructions get fresh topics and notes; viewer pros/cons are kept', async () => {
  reset();
  const h = harness();
  const store = await openStore(env);
  // As saved by the first version (no instruction version on the records).
  await lecture(post('/api/lecture', { url: 'lecture0001' }), { env, fetchImpl: h.fetchImpl });
  await notes(post('/api/notes', { v: 'lecture0001' }), { env, fetchImpl: h.fetchImpl });
  for (const p of ['reviews', 'topics', 'notes']) { const r = await store.get(`${p}/lecture0001`); delete r.v; await store.set(`${p}/lecture0001`, r); }

  let s = await (await status(new Request('http://local/api/status?v=lecture0001'), { env })).json();
  assert.equal(s.notes, null, 'old notes are hidden so the button shows again');
  assert.equal(s.topics, null);
  assert.equal(s.reviews.status, 'done', 'pros/cons instructions did not change');

  const before = h.log.length;
  await lecture(post('/api/lecture', { url: 'lecture0001' }), { env, fetchImpl: h.fetchImpl });
  s = await (await status(new Request('http://local/api/status?v=lecture0001'), { env })).json();
  assert.equal(s.topics.status, 'done');
  assert.equal(h.log.length - before, 5, 'only topics were redone (in 5 parts)');
  assert.match(h.log.at(-1).systemInstruction.parts[0].text, /in English/);
  await notes(post('/api/notes', { v: 'lecture0001' }), { env, fetchImpl: h.fetchImpl });
  assert.match(h.log.find((b) => /complete study notes/.test(b.systemInstruction.parts[0].text)).systemInstruction.parts[0].text, /even when the teacher speaks Hindi or Hinglish/);
  assert.equal((await store.get('notes/lecture0001')).v, 4);
});

test('notes start when the lecture opens, without waiting for topics; tapping later starts nothing new', async () => {
  reset();
  const onOpen = { ...env, NOTES_ON_OPEN: '1' };
  const h = harness({ env: onOpen });
  await lecture(post('/api/lecture', { url: 'lecture0001' }), { env: onOpen, fetchImpl: h.fetchImpl, ip: '3.3.3.3' });
  assert.deepEqual(h.triggers.map((t) => t.part), ['overview', 'notes']);
  const s = await (await status(new Request('http://local/api/status?v=lecture0001'), { env: onOpen })).json();
  assert.equal(s.notes.status, 'done');
  assert.equal(s.notes.result.sections.length, 4, 'even parts still give every section once');
  const store = await openStore(onOpen);
  assert.equal((await store.get('usage/' + new Date().toISOString().slice(0, 10) + '/3.3.3.3')).count, 1, 'opening counts once');
  const before = h.log.length;
  const res = await notes(post('/api/notes', { v: 'lecture0001' }), { env: onOpen, fetchImpl: h.fetchImpl, ip: '3.3.3.3' });
  assert.equal((await res.json()).notes.status, 'done');
  assert.equal(h.log.length, before, 'no new Gemini calls on the tap');
});
