// POST /api/track: the browser reports one step (see netlify/lib/events.mjs). Always answers 204 so it never shows an error.
import { openStore } from '../lib/store.mjs';
import { cleanEvent, eventKey } from '../lib/events.mjs';

export async function run(req, { env = process.env, now = Date.now() } = {}) {
  try {
    if (req.method !== 'POST') return new Response(null, { status: 405 });
    const text = await req.text();
    if (text.length > 1000) return new Response(null, { status: 204 });
    const ev = cleanEvent(JSON.parse(text), now);
    if (ev) await (await openStore(env)).set(eventKey(ev), ev);
  } catch (err) {
    console.error('track failed', err?.message);
  }
  return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
}

export default (req) => run(req);
export const config = { path: '/api/track' };
