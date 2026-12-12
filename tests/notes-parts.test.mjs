import test from 'node:test';
import assert from 'node:assert/strict';
import { planChunks, alignClipTimes, mergeNotes } from '../netlify/lib/checks.mjs';
import { makeNotes, practiceAsk, makeReviews } from '../netlify/lib/jobs.mjs';
import { _resetGeminiState } from '../netlify/lib/gemini.mjs';
import { makeFetch, DEFAULT_ANSWERS } from '../verify/mock-upstream.mjs';
import { checkTopics } from '../netlify/lib/checks.mjs';

const env = { GEMINI_API_KEY: 'g', GEMINI_BACKOFF_MS: '0,1,1,1', YOUTUBE_API_KEY: 'yt-test-key' };
const video = { id: 'lecture0001', duration: 4360, channelId: 'UCowner' };
const topics = checkTopics(DEFAULT_ANSWERS.topics, 4360);
const memStore = () => { const m = new Map(); return { m, get: async (k) => (m.has(k) ? structuredClone(m.get(k)) : null), set: async (k, v) => { m.set(k, structuredClone(v)); } }; };

test('parts follow topic starts, cover the whole lecture with no gaps, and stay near 7 to 12 minutes', () => {
  const c = planChunks(topics, 4360);
  assert.deepEqual(c.map((x) => [x.start, x.end]), [[0, 730], [730, 1188], [1188, 1882], [1882, 2405], [2405, 3090], [3090, 3795], [3795, 4360]]);
  for (const d of [600, 1167, 2700, 3 * 3600]) {
    const p = planChunks([], d);
    assert.equal(p[0].start, 0); assert.equal(p.at(-1).end, d);
    p.slice(1).forEach((x, i) => assert.equal(x.start, p[i].end));
    assert.ok(p.length <= 12);
  }
  assert.equal(planChunks(topics, 800).length, 1, 'a short lecture is one part');
  assert.equal(planChunks([], 3 * 3600).length, 10, 'a 3-hour lecture is at most 10 parts');
  assert.deepEqual(planChunks([], 3600).map((x) => x.end - x.start), Array(9).fill(400), 'no topic list: even parts');
  // one 40-minute topic is cut into even pieces
  const long = planChunks([{ start: 0 }, { start: 300 }, { start: 2700 }], 3000);
  assert.ok(long.every((x) => x.end - x.start <= 1200), JSON.stringify(long));
});

test('times counted from the start of a clip are moved into the whole lecture', () => {
  const rel = { sections: [{ time: '0:30', formulas: [{ time: '2:00' }] }], practice: [{ time: '5:00' }] };
  alignClipTimes(rel, 1200, 1800);
  assert.deepEqual([rel.sections[0].time, rel.sections[0].formulas[0].time, rel.practice[0].time], [1230, 1320, 1500]);
  const abs = { sections: [{ time: '20:30' }], practice: [{ time: '25:00' }] };
  alignClipTimes(abs, 1200, 1800);
  assert.deepEqual([abs.sections[0].time, abs.practice[0].time], ['20:30', '25:00'], 'already right: unchanged');
});

test('practice questions are spread over the parts, at most 10, in lecture order', () => {
  const q = (t, n) => ({ question: `q${n}`, time: t });
  const parts = [0, 1, 2, 3].map((p) => ({ sections: [{ title: `t${p}`, time: p * 100 }], likely: [], practice: [q(p * 100 + 1, `${p}a`), q(p * 100 + 2, `${p}b`), q(p * 100 + 3, `${p}c`)] }));
  const m = mergeNotes(parts);
  assert.equal(m.practice.length, 10);
  assert.deepEqual(m.practice.filter((x) => x.time < 100).length, 3);
  assert.ok(m.practice.every((x, i, a) => !i || a[i - 1].time <= x.time));
  assert.equal(practiceAsk(1), '5 to 10');
  assert.equal(practiceAsk(6), '1 to 2');
});

test('notes parts run at the same time, report progress from the start, and a retry redoes only failed parts', async () => {
  _resetGeminiState();
  const store = memStore();
  let inFlight = 0; let most = 0; let failOnce = true;
  const upstream = makeFetch({ gemini: { notes: (body) => {
    if (failOnce && body.contents[0].parts[0].video_metadata.start_offset === '2405s') { failOnce = false; return new Response('{"error":{"message":"bad"}}', { status: 400 }); }
    return undefined;
  } } });
  const fetchImpl = async (u, i) => { inFlight += 1; most = Math.max(most, inFlight); await new Promise((r) => setTimeout(r, 5)); try { return await upstream(u, i); } finally { inFlight -= 1; } };
  const seen = [];
  await assert.rejects(makeNotes(video, env, fetchImpl, { store, topics, progress: (p, n) => { seen.push([p?.sections.length ?? 0, n.done]); } }));
  assert.ok(most >= 3, `parts ran in parallel (${most})`);
  const cached = [...store.m.keys()].filter((k) => k.startsWith('notes-part/'));
  assert.ok(cached.length >= 4 && !cached.some((k) => k.endsWith('2405-3090')));
  let calls = 0;
  const counting = async (u, i) => { if (/generateContent/.test(String(u))) calls += 1; return upstream(u, i); };
  seen.length = 0;
  const notes = await makeNotes(video, env, counting, { store, topics, progress: (p, n) => { seen.push([p?.sections.length ?? 0, n.done]); } });
  assert.equal(calls, 7 - cached.length, 'only the parts not saved before');
  assert.equal(cached.length, 6, 'every part ran in the first round, so all but the failed one were saved');
  assert.equal(notes.sections.length, 4);
  assert.equal(notes.practice.length, 6);
  assert.deepEqual(seen[0], [0, 0]);
});

test('viewer pros/cons ask the lighter model first', async () => {
  _resetGeminiState();
  const log = [];
  const upstream = makeFetch({ log });
  const models = [];
  const r = await makeReviews(video, env, async (u, i) => { if (/generateContent/.test(String(u))) models.push(String(u).split('/models/')[1]); return upstream(u, i); });
  assert.equal(r.kind, 'points');
  assert.match(models[0], /flash-lite/);
});

test('a part drops anything Gemini timed outside its stretch', async () => {
  const { keepInClip } = await import('../netlify/lib/checks.mjs');
  const n = { sections: [{ time: 100 }, { time: 700 }, { time: 1300 }], likely: [{ time: 2000 }], practice: [{ time: 900 }, { time: 50 }] };
  const k = keepInClip(n, { start: 650, end: 1250 });
  assert.deepEqual(k.sections.map((s) => s.time), [700]);
  assert.deepEqual(k.practice.map((s) => s.time), [900]);
  assert.equal(k.likely.length, 0);
  assert.deepEqual(keepInClip(n, { start: 650, end: 1250 }, 100).sections.map((s) => s.time), [100, 700], 'a topic carried over from before the part is kept');
});

test('one topic split over two parts becomes one section', () => {
  const sec = (title, time, pt) => ({ title, time, points: [{ kind: 'p', text: pt }], definitions: [], formulas: [], examples: [], tips: [] });
  const m = mergeNotes([{ sections: [sec('Intro', 0, 'a'), sec("Gauss's law", 300, 'b')], likely: [], practice: [] }, { sections: [sec("Gauss's law", 310, 'c')], likely: [], practice: [] }]);
  assert.deepEqual(m.sections.map((s) => [s.title, s.points.map((p) => p.text).join('')]), [['Intro', 'a'], ["Gauss's law", 'bc']]);
});

test('topic list: long lecture read in parts at once, shown as found, joined without repeats', async () => {
  _resetGeminiState();
  const { makeTopics } = await import('../netlify/lib/jobs.mjs');
  let inFlight = 0; let most = 0;
  const upstream = makeFetch({ gemini: { topics: (body) => {
    const m = body.contents[0].parts[0].video_metadata;
    const a = parseInt(m.start_offset || '0', 10);
    // each part repeats the topic it opened in, and counts one time from the clip start
    return { topics: [{ start: '0:05', title: a ? `Topic at ${a - 100}` : 'Intro' }, { start: '2:00', title: `Topic at ${a + 120}` }] };
  } } });
  const fetchImpl = async (u, i) => { inFlight += 1; most = Math.max(most, inFlight); await new Promise((r) => setTimeout(r, 5)); try { return await upstream(u, i); } finally { inFlight -= 1; } };
  const seen = [];
  const t = await makeTopics(video, env, fetchImpl, { progress: (p) => { seen.push(p.length); } });
  assert.equal(most, 5, 'all 5 parts at once');
  assert.ok(t.every((x, i) => !i || x.start > t[i - 1].start), 'in time order');
  assert.ok(seen.length >= 1 && seen.every((n) => n < t.length), 'partial lists before the full one');
  assert.equal(t[0].start, 5);
  assert.ok(t.some((x) => x.start === 872 + 120), 'times counted from a part start are moved into the lecture');
});

test('YouTube chapters in the description are read like YouTube does', async () => {
  const { parseChapters } = await import('../netlify/lib/checks.mjs');
  const d = 'Great lecture\n0:00 Intro\n2:15 - Ohm ka law\n(14:40) Drift velocity\nResistivity - 31:05\nlink: example.com';
  assert.deepEqual(parseChapters(d, 3600), [{ start: 0, title: 'Intro' }, { start: 135, title: 'Ohm ka law' }, { start: 880, title: 'Drift velocity' }, { start: 1865, title: 'Resistivity' }]);
  assert.deepEqual(parseChapters('2:00 a\n3:00 b\n4:00 c', 3600), [], 'must start at 0:00');
  assert.deepEqual(parseChapters('0:00 a\n3:00 b', 3600), [], 'at least 3');
  assert.deepEqual(parseChapters('0:00 a\n0:05 b\n4:00 c', 3600), [], 'at least 10 s apart');
  assert.deepEqual(parseChapters('', 3600), []);
});

test('a lecture with chapters gets its topic list from them in one quick text request', async () => {
  _resetGeminiState();
  const { videoInfo } = await import('../netlify/lib/youtube.mjs');
  const { makeTopics } = await import('../netlify/lib/jobs.mjs');
  const log = [];
  const fetchImpl = makeFetch({ log });
  const v = await videoInfo('chapters001', env, fetchImpl);
  assert.equal(v.chapters.length, 5);
  const t = await makeTopics(v, env, fetchImpl);
  assert.deepEqual(t, [{ start: 135, title: "Ohm's law" }, { start: 880, title: 'Drift velocity' }, { start: 1865, title: 'Resistivity and temperature' }]);
  assert.equal(log.length, 1, 'one text request, no video');
  assert.ok(!log[0].contents[0].parts[0].file_data);
  // A wrong-length answer falls back to reading the video.
  _resetGeminiState();
  const log2 = [];
  const t2 = await makeTopics(v, env, makeFetch({ log: log2, gemini: { chapters: { titles: ['x'] } } }));
  assert.ok(log2.some((b) => b.contents[0].parts[0].file_data), 'video read instead');
  assert.ok(Array.isArray(t2));
});
