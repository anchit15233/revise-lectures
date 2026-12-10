export class HttpError extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; }
}

export const json = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

export function errorResponse(err) {
  const status = err instanceof HttpError ? err.status : 500;
  if (status >= 500) console.error(err);
  // Our own errors carry safe, specific messages; only unexpected crashes are hidden.
  const body = { error: err instanceof HttpError ? err.message : 'Something went wrong on the server.' };
  return json(status, err instanceof HttpError ? { ...err.extra, ...body } : body);
}

export async function readJson(req, maxBytes = 8_000) {
  if (req.method !== 'POST') throw new HttpError(405, 'Use POST.');
  const text = await req.text();
  if (text.length > maxBytes) throw new HttpError(413, 'Request too large.');
  try { return JSON.parse(text || '{}'); } catch { throw new HttpError(400, 'Invalid JSON.'); }
}
