// The work behind each screen, shared by the functions. Every dependency (store, fetch, env, clock)
// is passed in so tests can run it without Netlify, YouTube or Gemini.
import { HttpError } from './http.mjs';
import { callJson } from './gemini.mjs';
import { fetchComments } from './youtube.mjs';
import { usefulComments, checkReviews, MIN_USEFUL } from './comments.mjs';
import { checkTopics, checkNotes, framesPerSecond, planChunks, alignClipTimes, mergeNotes, keepInClip, MIN_PRACTICE } from './checks.mjs';
import { formatClock } from '../../public/lib/time.js';
import { CHAPTERS_SCHEMA, chaptersSystem, chaptersPrompt, TOPICS_SCHEMA, topicsSystem, REVIEWS_SCHEMA, reviewsSystem, reviewsPrompt, NOTES_SCHEMA, notesSystem, durationText } from './prompts.mjs';
import { needsStart, isOutdated } from './store.mjs';
import { PROMPT_VERSION } from './prompts.mjs';

export const PARTS = ['reviews', 'topics', 'notes'];

/** What the browser sees for one lecture. */
export async function stateOf(store, id) {
  const [video, reviews, topics, notes] = await Promise.all(['video', ...PARTS].map((k) => store.get(`${k}/${id}`)));
  if (!video) return null;
  // A result made with older instructions is hidden, so the page offers to make it again.
  const pub = (r, part) => (r && !isOutdated(r, PROMPT_VERSION[part]) ? { status: r.status, ...(r.result !== undefined ? { result: r.result } : {}), ...(r.progress ? { progress: r.progress } : {}), ...(r.error ? { error: r.error } : {}) } : null);
  const { channelId, chapters, ...v } = video;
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

/**
 * Runs one part if it is still queued; saves running → done / error. `work(progress)` may call
 * progress(partialResult, { done, total }) to show what is ready so far while it keeps running.
 */
async function runPart(store, id, part, work, now) {
  const rec = await store.get(`${part}/${id}`);
  if (!rec || rec.status !== 'queued') return;
  const v = rec.v || PROMPT_VERSION[part];
  const began = Date.now();
  await store.set(`${part}/${id}`, { status: 'running', at: now(), v });
  let saving = Promise.resolve();
  let finished = false;
  const progress = (result, p) => {
    saving = saving.then(() => (finished ? null : store.set(`${part}/${id}`, { status: 'running', at: now(), v, progress: p, ...(result ? { result } : {}) }))).catch(() => {});
    return saving;
  };
  try {
    const result = await work(progress);
    finished = true; await saving;
    await store.set(`${part}/${id}`, { status: 'done', at: now(), v, result });
    console.log(`timing ${part} ${id} done in ${Math.round((Date.now() - began) / 100) / 10}s`);
  } catch (e) {
    finished = true; await saving;
    console.error(`${part} failed for ${id} after ${Math.round((Date.now() - began) / 1000)}s:`, e.message);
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
    schema: REVIEWS_SCHEMA, maxTokens: 4096, timeoutMs: 90_000, preferLite: true, label: 'reviews',
  });
  const { pros, cons } = checkReviews(answer, useful.length);
  return { kind: 'points', basedOn: useful.length, pros, cons };
}

function videoPart(video, kind, clip = null) {
  // Same frames per second as one request for the whole lecture would get, so the parts together
  // send Gemini no more than before (and stay inside the per-minute token limit).
  const meta = { fps: framesPerSecond(video.duration, kind) };
  if (clip && (clip.start > 0 || clip.end < video.duration)) { meta.start_offset = `${clip.start}s`; meta.end_offset = `${clip.end}s`; }
  return { file_data: { file_uri: youtubeUrl(video.id) }, video_metadata: meta };
}

/** Topics of one stretch of the lecture (or the whole of a short one), as raw { start, title } in the whole lecture. */
async function topicsPart(video, clip, whole, env, fetchImpl, deadlineAt) {
  const answer = await callJson({
    env, fetchImpl, system: topicsSystem(durationText(video.duration), whole ? null : { from: formatClock(clip.start), to: formatClock(clip.end) }),
    parts: [videoPart(video, 'topics', whole ? null : clip), { text: whole ? 'List the topics with their start times.' : `List the topics that start between ${formatClock(clip.start)} and ${formatClock(clip.end)}, with their start times.` }],
    schema: TOPICS_SCHEMA, maxTokens: 8192, deadlineAt, mediaResolution: 'MEDIA_RESOLUTION_LOW', label: whole ? 'topics' : `topics ${clip.start}-${clip.end}`,
  });
  const list = checkTopics(whole ? answer : alignClipTimes(answer, clip.start, clip.end), video.duration);
  return whole ? list : list.filter((t) => t.start >= clip.start - 20 && t.start < clip.end);
}

/**
 * The topic list. A lecture longer than about 20 minutes is read in parts of about 15 minutes (at most 6), all
 * at once, and progress(partial) gets the topics found so far from the start of the lecture.
 */
/**
 * The topic list from the chapters the channel wrote in the description, titles rewritten into clear
 * English by the light model. Seconds instead of reading the video. null when it can't be used.
 */
export async function topicsFromChapters(video, env, fetchImpl) {
  const ch = Array.isArray(video.chapters) ? video.chapters : [];
  if (ch.length < 3) return null;
  try {
    const answer = await callJson({
      env, fetchImpl, system: chaptersSystem, parts: [{ text: chaptersPrompt(ch) }],
      schema: CHAPTERS_SCHEMA, maxTokens: 4096, timeoutMs: 45_000, preferLite: true, label: 'chapters',
    });
    const titles = Array.isArray(answer?.titles) ? answer.titles : [];
    if (titles.length !== ch.length) return null;
    const topics = checkTopics({ topics: ch.map((c, i) => ({ start: c.start, title: titles[i] })) }, video.duration);
    return topics.length >= 2 ? topics : null;
  } catch (e) {
    console.error('chapters failed, reading the video instead:', e.message);
    return null;
  }
}

export async function makeTopics(video, env, fetchImpl, { progress = () => {} } = {}) {
  const fromChapters = await topicsFromChapters(video, env, fetchImpl);
  if (fromChapters) return fromChapters;
  const deadlineAt = Date.now() + 6 * 60_000;
  // Fewer, longer parts than the notes: the notes start at the same time, and Gemini's free tier allows
  // only so many requests a minute.
  const clips = planChunks([], video.duration, { target: 900, maxChunks: 6 });
  const whole = clips.length === 1;
  const results = new Array(clips.length).fill(null);
  const report = () => {
    let k = 0;
    while (k < results.length && results[k]) k += 1;
    if (k && k < results.length) return progress(checkTopics({ topics: results.slice(0, k).flat() }, video.duration), { done: k, total: clips.length });
    return null;
  };
  await Promise.all(clips.map(async (clip, i) => {
    results[i] = await topicsPart(video, clip, whole, env, fetchImpl, deadlineAt);
    if (!whole) await report();
  }));
  let topics = checkTopics({ topics: results.flat() }, video.duration);
  // A topic carried across a part boundary may be listed twice in a row: keep the first.
  topics = topics.filter((t, i) => !i || t.title.toLowerCase() !== topics[i - 1].title.toLowerCase());
  if (!topics.length) throw new HttpError(422, 'We couldn’t find clear topics in this lecture.');
  return topics;
}

// How many parts of the notes are asked for at the same time: all of them (at most 10 parts), so no part waits for a second round.
const NOTES_PARALLEL = 10;
const NOTES_DEADLINE_MS = 13 * 60_000; // the background function may run 15 minutes

/** Practice questions asked of each part, so the whole lecture gets about 6 to 10. */
export function practiceAsk(parts) {
  if (parts <= 1) return '5 to 10';
  const lo = Math.max(1, Math.floor(6 / parts)); const hi = Math.max(2, Math.ceil(10 / parts));
  return lo === hi ? String(lo) : `${lo} to ${hi}`;
}

/** Notes for one stretch of the lecture (or the whole of a short one), checked. Cached per part, so a retry redoes only failed parts. */
async function notesPart(video, clip, total, ctx) {
  const { env, fetchImpl, store, deadlineAt, topics } = ctx;
  const key = `notes-part/${video.id}/${PROMPT_VERSION.notes}/${clip.start}-${clip.end}`;
  const kept = store && (await store.get(key));
  if (kept) return kept;
  const whole = total === 1;
  const inClip = whole ? [] : topics.filter((t, i) => t.start < clip.end && (topics[i + 1]?.start ?? Infinity) > clip.start).map((t) => t.title);
  const answer = await callJson({
    env, fetchImpl,
    system: notesSystem(durationText(video.duration), whole ? null : { from: formatClock(clip.start), to: formatClock(clip.end), topics: inClip, practice: practiceAsk(total) }),
    parts: [videoPart(video, 'notes', whole ? null : clip), { text: whole ? 'Make the exam notes and practice questions from this lecture only.' : `Make the exam notes and practice questions from this part of the lecture only (${formatClock(clip.start)} to ${formatClock(clip.end)}).` }],
    schema: NOTES_SCHEMA, maxTokens: 60_000, deadlineAt, mediaResolution: 'MEDIA_RESOLUTION_LOW', label: `notes ${clip.start}-${clip.end}`,
  });
  let checked = checkNotes(whole ? answer : alignClipTimes(answer, clip.start, clip.end), video.duration);
  // Each part keeps only what falls in its own stretch, so nothing is written twice by two parts.
  if (!whole) {
    // The topic already under way when this part starts may be dated to when it began. Without a
    // topic list, the part's earliest section is taken to be that one.
    const carried = topics.length ? ([...topics].reverse().find((t) => t.start < clip.start - 60)?.start ?? null)
      : (checked.sections.length ? Math.min(...checked.sections.map((x) => x.time)) : null);
    checked = keepInClip(checked, clip, carried);
  }
  if (store) await store.set(key, checked);
  return checked;
}

/**
 * Exam notes and practice, made part by part along the topic list, up to NOTES_PARALLEL parts at a
 * time. progress(partial, { done, total }) gets the notes of the parts ready so far from the start
 * of the lecture, so a student can begin reading while the rest is made.
 */
export async function makeNotes(video, env, fetchImpl, { store = null, topics = [], progress = () => {}, parallel } = {}) {
  const deadlineAt = Date.now() + NOTES_DEADLINE_MS;
  const clips = planChunks(topics, video.duration);
  const results = new Array(clips.length).fill(null);
  const width = Math.max(1, Number(parallel || env.NOTES_PARALLEL) || NOTES_PARALLEL);
  const ctx = { env, fetchImpl, store, deadlineAt, topics: [...topics].sort((a, b) => a.start - b.start) };
  let next = 0; let done = 0; let failure = null;
  const report = () => {
    let k = 0;
    while (k < results.length && results[k]) k += 1;
    const partial = k ? mergeNotes(results.slice(0, k)) : null;
    return progress(partial && k < results.length ? partial : null, { done, total: clips.length });
  };
  if (clips.length > 1) await report();
  const worker = async () => {
    while (next < clips.length && !failure) {
      const i = next++;
      try {
        results[i] = await notesPart(video, clips[i], clips.length, ctx);
        done += 1;
        if (clips.length > 1) await report();
      } catch (e) { failure = failure || e; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(width, clips.length) }, worker));
  if (failure) throw failure;
  const notes = mergeNotes(results);
  const empty = !notes.sections.length && !notes.practice.length;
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
      runPart(store, id, 'topics', (progress) => makeTopics(video, env, fetchImpl, { progress }), now),
    ]);
  } else if (part === 'notes') {
    const topics = await store.get(`topics/${id}`);
    const list = topics?.status === 'done' && Array.isArray(topics.result) ? topics.result : [];
    await runPart(store, id, 'notes', (progress) => makeNotes(video, env, fetchImpl, { store, topics: list, progress }), now);
  }
}
