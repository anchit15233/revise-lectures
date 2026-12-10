// The work behind each screen, shared by the functions. Every dependency (store, fetch, env, clock)
// is passed in so tests can run it without Netlify, YouTube or Gemini.
import { HttpError } from './http.mjs';
import { callJson } from './gemini.mjs';
import { fetchComments } from './youtube.mjs';
import { usefulComments, checkReviews, MIN_USEFUL } from './comments.mjs';
import { checkTopics, checkNotes, framesPerSecond, MIN_PRACTICE } from './checks.mjs';
import { TOPICS_SCHEMA, topicsSystem, REVIEWS_SCHEMA, reviewsSystem, reviewsPrompt, NOTES_SCHEMA, notesSystem, durationText } from './prompts.mjs';
import { needsStart, isOutdated } from './store.mjs';
import { PROMPT_VERSION } from './prompts.mjs';

export const PARTS = ['reviews', 'topics', 'notes'];

/** What the browser sees for one lecture. */
export async function stateOf(store, id) {
  const [video, reviews, topics, notes] = await Promise.all(['video', ...PARTS].map((k) => store.get(`${k}/${id}`)));
  if (!video) return null;
  // A result made with older instructions is hidden, so the page offers to make it again.
  const pub = (r, part) => (r && !isOutdated(r, PROMPT_VERSION[part]) ? { status: r.status, ...(r.result !== undefined ? { result: r.result } : {}), ...(r.error ? { error: r.error } : {}) } : null);
  const { channelId, ...v } = video;
  return { video: v, reviews: pub(reviews, 'reviews'), topics: pub(topics, 'topics'), notes: pub(notes, 'notes') };
}

/** Starts the background function. It answers 202 at once, so this is quick. */
export async function trigger(origin, body, fetchImpl = fetch) {
  const res = await fetchImpl(new URL('/api/work', origin), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  if (res.status >= 400) throw new HttpError(502, 'Could not start the work. Try again.');
}

/**
 * Marks the given parts as queued (only those that need it) and returns them.
 * Counts one use per call that starts anything, per visitor IP per day, to protect the free AI quota.
 */
export async function queueParts(store, id, parts, { ip = '', limit = 30, now = Date.now() } = {}) {
  const recs = await Promise.all(parts.map((p) => store.get(`${p}/${id}`)));
  const toStart = parts.filter((p, i) => needsStart(recs[i], now, PROMPT_VERSION[p]));
  if (!toStart.length) return [];
  if (ip && limit > 0) {
    const key = `usage/${new Date(now).toISOString().slice(0, 10)}/${ip}`;
    const used = (await store.get(key))?.count || 0;
    if (used >= limit) throw new HttpError(429, 'You’ve reached today’s limit for new lectures. Lectures already made still open. Try again tomorrow.');
    await store.set(key, { count: used + 1 });
  }
  for (const p of toStart) await store.set(`${p}/${id}`, { status: 'queued', at: now, v: PROMPT_VERSION[p] });
  return toStart;
}

const friendly = (e) => (e instanceof HttpError ? e.message : 'Something went wrong while reading this lecture.');

/** Runs one part if it is still queued; saves running → done / error. */
async function runPart(store, id, part, work, now) {
  const rec = await store.get(`${part}/${id}`);
  if (!rec || rec.status !== 'queued') return;
  const v = rec.v || PROMPT_VERSION[part];
  await store.set(`${part}/${id}`, { status: 'running', at: now(), v });
  try {
    const result = await work();
    await store.set(`${part}/${id}`, { status: 'done', at: now(), v, result });
  } catch (e) {
    console.error(`${part} failed for ${id}:`, e.message);
    await store.set(`${part}/${id}`, { status: 'error', at: now(), v, error: friendly(e) });
  }
}

const youtubeUrl = (id) => `https://www.youtube.com/watch?v=${id}`;

export async function makeReviews(video, env, fetchImpl) {
  const { off, comments } = await fetchComments(video.id, env, fetchImpl);
  if (off) return { kind: 'off' };
  const useful = usefulComments(comments, video.channelId);
  if (useful.length < MIN_USEFUL) return { kind: 'few', basedOn: useful.length };
  const answer = await callJson({
    env, fetchImpl, system: reviewsSystem, parts: [{ text: reviewsPrompt(useful) }],
    schema: REVIEWS_SCHEMA, maxTokens: 4096, timeoutMs: 90_000,
  });
  const { pros, cons } = checkReviews(answer, useful.length);
  return { kind: 'points', basedOn: useful.length, pros, cons };
}

function videoPart(video, kind) {
  return { file_data: { file_uri: youtubeUrl(video.id) }, video_metadata: { fps: framesPerSecond(video.duration, kind) } };
}

export async function makeTopics(video, env, fetchImpl) {
  const answer = await callJson({
    env, fetchImpl, system: topicsSystem(durationText(video.duration)),
    parts: [videoPart(video, 'topics'), { text: 'List the topics with their start times.' }],
    schema: TOPICS_SCHEMA, maxTokens: 8192, timeoutMs: 6 * 60_000, mediaResolution: 'MEDIA_RESOLUTION_LOW',
  });
  const topics = checkTopics(answer, video.duration);
  if (!topics.length) throw new HttpError(422, 'We couldn’t find clear topics in this lecture.');
  return topics;
}

export async function makeNotes(video, env, fetchImpl) {
  const answer = await callJson({
    env, fetchImpl, system: notesSystem(durationText(video.duration)),
    parts: [videoPart(video, 'notes'), { text: 'Make the exam notes and practice questions from this lecture only.' }],
    schema: NOTES_SCHEMA, maxTokens: 24_000, timeoutMs: 10 * 60_000, mediaResolution: 'MEDIA_RESOLUTION_LOW',
  });
  const notes = checkNotes(answer, video.duration);
  const empty = !notes.formulas.length && !notes.definitions.length && !notes.likely.length && !notes.practice.length;
  if (empty) throw new HttpError(422, 'This video doesn’t seem to teach anything we can make notes from.');
  notes.fewQuestions = notes.practice.length < MIN_PRACTICE;
  return notes;
}

/** The background function's work for one lecture. part: 'overview' (reviews + topics) or 'notes'. */
export async function runJob(store, id, part, { env = process.env, fetchImpl = fetch, now = Date.now } = {}) {
  const video = await store.get(`video/${id}`);
  if (!video) return;
  if (part === 'overview') {
    await Promise.all([
      runPart(store, id, 'reviews', () => makeReviews(video, env, fetchImpl), now),
      runPart(store, id, 'topics', () => makeTopics(video, env, fetchImpl), now),
    ]);
  } else if (part === 'notes') {
    await runPart(store, id, 'notes', () => makeNotes(video, env, fetchImpl), now);
  }
}
