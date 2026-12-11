// GET /api/export: the whole usage log as a CSV download, for the owner only.
// The browser asks for a password (any user name; the password is the EXPORT_PASSWORD environment variable).
import { timingSafeEqual, createHash } from 'node:crypto';
import { openStore } from '../lib/store.mjs';
import { toCsv } from '../lib/events.mjs';

const text = (status, body, headers = {}) => new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...headers } });
const hash = (s) => createHash('sha256').update(String(s)).digest();

function passwordOk(req, expected) {
  const m = (req.headers.get('authorization') || '').match(/^Basic\s+(.+)$/i);
  if (!m) return false;
  let given = '';
  try { given = Buffer.from(m[1], 'base64').toString('utf8').split(':').slice(1).join(':'); } catch { return false; }
  return timingSafeEqual(hash(given), hash(expected));
}

async function inBatches(items, size, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  return out;
}

export async function run(req, { env = process.env, now = Date.now() } = {}) {
  const expected = env.EXPORT_PASSWORD || '';
  if (expected.length < 8) return text(503, 'The download is not set up yet. Add EXPORT_PASSWORD (8 characters or more) in Netlify and redeploy.');
  if (!passwordOk(req, expected)) return text(401, 'Password needed.', { 'www-authenticate': 'Basic realm="Studly usage log", charset="UTF-8"' });
  try {
    const store = await openStore(env);
    const keys = await store.list('events/');
    const events = (await inBatches(keys, 50, (k) => store.get(k))).filter(Boolean);
    const ids = [...new Set(events.map((e) => e.video).filter(Boolean))];
    const videos = await inBatches(ids, 50, (id) => store.get(`video/${id}`));
    const titles = Object.fromEntries(ids.map((id, i) => [id, videos[i]?.title || '']));
    const day = new Date(now + 5.5 * 3600_000).toISOString().slice(0, 10);
    return new Response(`﻿${toCsv(events, titles)}`, { status: 200, headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="studly-usage-${day}.csv"`,
      'cache-control': 'no-store',
    } });
  } catch (err) {
    console.error(err);
    return text(500, 'Could not read the log. Try again in a minute.');
  }
}

export default (req) => run(req);
export const config = { path: '/api/export' };
