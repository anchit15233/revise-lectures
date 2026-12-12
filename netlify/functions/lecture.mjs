// POST /api/lecture { url }: checks the video, then starts viewer pros/cons, topics and exam notes in the background.
import { json, errorResponse, readJson, HttpError } from '../lib/http.mjs';
import { parseVideoId } from '../../public/lib/time.js';
import { videoInfo } from '../lib/youtube.mjs';
import { openStore } from '../lib/store.mjs';
import { stateOf, queueParts, trigger } from '../lib/jobs.mjs';

export async function run(req, { env = process.env, fetchImpl = fetch, ip = '' } = {}) {
  try {
    const body = await readJson(req);
    const id = parseVideoId(body.url);
    if (!id) throw new HttpError(400, 'That’s not a YouTube link. It should look like youtu.be/… or youtube.com/watch?v=…');
    if (!env.GEMINI_API_KEY) throw new HttpError(503, 'The app is not set up yet: GEMINI_API_KEY is missing in Netlify.');
    const store = await openStore(env);
    let video = await store.get(`video/${id}`);
    if (!video) {
      video = await videoInfo(id, env, fetchImpl);
      await store.set(`video/${id}`, video);
    }
    // Exam notes start at once too (NOTES_ON_OPEN=0 turns this off), so they are usually ready by the
    // time the student taps for them. They don't wait for the topic list: without it the lecture is
    // cut into even parts.
    const parts = env.NOTES_ON_OPEN === '0' ? ['reviews', 'topics'] : ['reviews', 'topics', 'notes'];
    const started = await queueParts(store, id, parts, { ip, limit: Number(env.DAILY_LIMIT ?? 30) });
    if (started.some((p) => p !== 'notes')) await trigger(req.url, { id, part: 'overview' }, fetchImpl);
    if (started.includes('notes')) await trigger(req.url, { id, part: 'notes' }, fetchImpl);
    return json(200, await stateOf(store, id));
  } catch (err) {
    return errorResponse(err);
  }
}

export default (req, context) => run(req, { ip: context?.ip || '' });
export const config = { path: '/api/lecture' };
