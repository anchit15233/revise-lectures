// Where results live between requests: Netlify Blobs on Netlify, an in-memory map locally and in tests.
// Keys: video/<id>, reviews/<id>, topics/<id>, notes/<id>, usage/<yyyy-mm-dd>/<ip>,
// events/<yyyy-mm-dd>/<time>-<random> (the anonymous usage log, one blob per event so writes never clash).

const memory = new Map();

function memoryStore() {
  return {
    async get(key) { return memory.has(key) ? structuredClone(memory.get(key)) : null; },
    async set(key, value) { memory.set(key, structuredClone(value)); },
    async delete(key) { memory.delete(key); },
    async list(prefix) { return [...memory.keys()].filter((k) => k.startsWith(prefix)).sort(); },
  };
}

let cached = null;
export async function openStore(env = process.env) {
  if (env.LECTURE_STORE === 'memory') return memoryStore();
  if (cached) return cached;
  const { getStore } = await import('@netlify/blobs');
  const s = getStore({ name: 'lectures', consistency: 'strong' });
  cached = {
    async get(key) { return s.get(key, { type: 'json' }); },
    async set(key, value) { await s.setJSON(key, value); },
    async delete(key) { await s.delete(key); },
    async list(prefix) { const { blobs } = await s.list({ prefix }); return blobs.map((b) => b.key).sort(); },
  };
  return cached;
}

export function _clearMemory() { memory.clear(); }

// A job left "running" longer than a background function can live has died; it may be restarted.
export const STALE_MS = 16 * 60_000;
export const QUEUED_STALE_MS = 2 * 60_000; // the background function never picked it up

/** A finished result made with older instructions than `version` (records before versions count as 1). */
export function isOutdated(rec, version = 1) {
  return !!rec && rec.status === 'done' && (rec.v || 1) !== version;
}

/** True when a part (reviews, topics or notes) should be started: never started, failed, died, or outdated. */
export function needsStart(rec, now = Date.now(), version = 1) {
  if (!rec) return true;
  if (isOutdated(rec, version)) return true;
  if (rec.status === 'error') return true;
  if (rec.status === 'queued' && now - (rec.at || 0) > QUEUED_STALE_MS) return true;
  if (rec.status === 'running' && now - (rec.at || 0) > STALE_MS) return true;
  return false;
}
