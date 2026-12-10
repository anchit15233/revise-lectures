// POST /api/work { id, part }: background function (Netlify answers 202 at once; this can run up to
// 15 minutes). It only does work that lecture.mjs or notes.mjs queued, so calling it directly does nothing.
import { openStore } from '../lib/store.mjs';
import { runJob } from '../lib/jobs.mjs';

export async function run(req, { env = process.env, fetchImpl = fetch } = {}) {
  let body = {};
  try { body = JSON.parse(await req.text()); } catch { return; }
  const id = String(body.id || '');
  if (!/^[A-Za-z0-9_-]{11}$/.test(id) || !['overview', 'notes'].includes(body.part)) return;
  await runJob(await openStore(env), id, body.part, { env, fetchImpl });
}

export default async (req) => { await run(req); };
export const config = { path: '/api/work', background: true };
