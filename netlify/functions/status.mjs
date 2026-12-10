// GET /api/status?v=ID: what is ready so far. The page asks every couple of seconds while work runs.
import { json, errorResponse, HttpError } from '../lib/http.mjs';
import { openStore } from '../lib/store.mjs';
import { stateOf } from '../lib/jobs.mjs';

export async function run(req, { env = process.env } = {}) {
  try {
    const id = new URL(req.url).searchParams.get('v') || '';
    if (!/^[A-Za-z0-9_-]{11}$/.test(id)) throw new HttpError(400, 'Missing lecture.');
    const state = await stateOf(await openStore(env), id);
    if (!state) throw new HttpError(404, 'Open this lecture again.');
    return json(200, state);
  } catch (err) {
    return errorResponse(err);
  }
}

export default (req) => run(req);
export const config = { path: '/api/status' };
