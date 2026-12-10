// POST /api/notes { v }: starts exam notes and practice questions for a lecture already opened.
import { json, errorResponse, readJson, HttpError } from '../lib/http.mjs';
import { openStore } from '../lib/store.mjs';
import { stateOf, queueParts, trigger } from '../lib/jobs.mjs';

const ID_RE = /^[A-Za-z0-9_-]{11}$/;

export async function run(req, { env = process.env, fetchImpl = fetch, ip = '' } = {}) {
  try {
    const body = await readJson(req);
    const id = String(body.v || '');
    if (!ID_RE.test(id)) throw new HttpError(400, 'Open a lecture first.');
    const store = await openStore(env);
    if (!(await store.get(`video/${id}`))) throw new HttpError(404, 'Open this lecture again first.');
    const started = await queueParts(store, id, ['notes'], { ip, limit: Number(env.DAILY_LIMIT ?? 30) });
    if (started.length) await trigger(req.url, { id, part: 'notes' }, fetchImpl);
    return json(200, await stateOf(store, id));
  } catch (err) {
    return errorResponse(err);
  }
}

export default (req, context) => run(req, { ip: context?.ip || '' });
export const config = { path: '/api/notes' };
