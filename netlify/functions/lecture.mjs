// POST /api/lecture { url }: checks the video, then starts viewer pros/cons and topics in the background.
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
    const started = await queueParts(store, id, ['reviews', 'topics'], { ip, limit: Number(env.DAILY_LIMIT ?? 30) });
    if (started.length) await trigger(req.url, { id, part: 'overview' }, fetchImpl);
    return json(200, await stateOf(store, id));
  } catch (err) {
    return errorResponse(err);
  }
}

export default (req, context) => run(req, { ip: context?.ip || '' });
export const config = { path: '/api/lecture' };
