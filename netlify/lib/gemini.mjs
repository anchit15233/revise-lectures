// Minimal Google Gemini API client (generateContent, REST). Asks for JSON that matches a schema.
import { HttpError } from './http.mjs';

export const DEFAULT_MODEL = 'gemini-3.8-flash';
// Least thinking first: it is the biggest part of response time. If a model rejects a level,
// the next one is tried and remembered for this warm instance (null = send no thinking setting).
const THINK_LEVELS = ['minimal', 'low', null];
const thinkIndex = new Map(); // model -> index into THINK_LEVELS

/** Converts a JSON-Schema-style object (lowercase types) to the Gemini Schema format (uppercase types). */
export function toGeminiSchema(s) {
  const out = { type: String(s.type).toUpperCase() };
  if (s.description) out.description = s.description;
  if (s.enum) out.enum = s.enum;
  if (s.items) out.items = toGeminiSchema(s.items);
  if (s.properties) {
    out.properties = Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, toGeminiSchema(v)]));
    out.propertyOrdering = Object.keys(s.properties);
  }
  if (s.required) out.required = s.required;
  return out;
}

/**
 * Reads a 429 body. Google sometimes includes RetryInfo (retryDelay "37s") and QuotaFailure
 * (quotaId mentioning PerDay); sometimes it sends only a generic message. Returns
 * { retryAfter: seconds|null, daily: boolean }.
 */
export function readRateLimit(text) {
  let retryAfter = null;
  let daily = false;
  try {
    const details = JSON.parse(text)?.error?.details || [];
    for (const d of details) {
      const t = String(d['@type'] || '');
      if (t.endsWith('RetryInfo') && typeof d.retryDelay === 'string') {
        const n = parseFloat(d.retryDelay);
        if (Number.isFinite(n)) retryAfter = Math.ceil(n);
      }
      if (t.endsWith('QuotaFailure')) {
        for (const v of d.violations || []) if (/per\s*day|perday/i.test(`${v.quotaId} ${v.quotaMetric}`)) daily = true;
      }
    }
  } catch { /* not JSON */ }
  if (/per\s*day|daily/i.test(text)) daily = true;
  return { retryAfter, daily };
}

/** Short, readable version of Google's own error, e.g. "Gemini (gemini-3.8-flash) said 503: The model is overloaded." */
export function googleError(status, text, model) {
  let msg = '';
  try { msg = JSON.parse(text)?.error?.message || ''; } catch { msg = ''; }
  msg = String(msg || text || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  return `Gemini (${model}) said ${status}${msg ? `: ${msg}` : ''}`;
}

/** What a student (or Harry) should read instead of Google's raw error. The raw one goes to the log. */
export function friendlyGoogleError(status, text) {
  if (/api key|API_KEY_INVALID|permission|PERMISSION_DENIED/i.test(text) || status === 401 || status === 403) {
    return 'The Gemini key in Netlify isn’t working. Check GEMINI_API_KEY.';
  }
  if (/video|youtube|file_uri|unsupported/i.test(text)) return 'Gemini couldn’t open this video. A different public lecture should work.';
  return 'Gemini couldn’t read this lecture right now. Please try again.';
}

/** Pulls the JSON object out of a generateContent response. */
export function readJsonAnswer(data) {
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const text = parts.filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join('').trim();
  if (!text) return null;
  try {
    const obj = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, ''));
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : null;
  } catch { return null; }
}

const API = 'https://generativelanguage.googleapis.com/v1beta';
const resting = new Map(); // model -> time (ms) until which this instance skips it after a 429
let discovered = null;     // cached fallback model name (or '' when none), per warm instance

/** Picks the newest stable Flash-Lite model from a models.list response; '' if none. */
export function pickFallback(list, exclude = '') {
  const versionOf = (n) => (n.match(/\d+(?:\.\d+)?/g) || []).map(Number);
  const names = (list?.models || [])
    .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map((m) => String(m.name || '').replace(/^models\//, ''))
    .filter((n) => /flash-lite/.test(n) && !/preview|exp|tts|image|live|audio|embed|latest/.test(n) && n !== exclude);
  names.sort((a, b) => {
    const va = versionOf(a); const vb = versionOf(b);
    for (let k = 0; k < Math.max(va.length, vb.length); k++) if ((vb[k] || 0) !== (va[k] || 0)) return (vb[k] || 0) - (va[k] || 0);
    return a.length - b.length;
  });
  return names[0] || '';
}

async function fallbackModel(env, fetchImpl, primary) {
  if (env.GEMINI_FALLBACK_MODEL) return env.GEMINI_FALLBACK_MODEL === 'none' ? '' : env.GEMINI_FALLBACK_MODEL;
  if (discovered !== null) return discovered;
  try {
    const res = await fetchImpl(`${API}/models?pageSize=200`, { headers: { 'x-goog-api-key': env.GEMINI_API_KEY } });
    discovered = res.ok ? pickFallback(await res.json(), primary) : '';
  } catch { discovered = ''; }
  if (discovered) console.log('Gemini fallback model:', discovered);
  return discovered;
}

export function _resetGeminiState() { resting.clear(); discovered = null; thinkIndex.clear(); }

// Google answers 500/503/504 when a model is overloaded ("high demand"). These pass, so we wait and
// try again, and meanwhile try the Flash-Lite model, which is busy at different times.
export const BUSY_MESSAGE = 'Gemini is very busy right now. Please try again in a few minutes.';
const BACKOFF_MS = [0, 4_000, 12_000, 30_000]; // wait before each round of tries
const sleepFor = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * system: instructions. parts: Gemini parts ([{ text }] or [{ file_data: … }, { text }]).
 * schema: JSON-Schema-style object describing the answer.
 * Tries GEMINI_MODEL first, then the newest Flash-Lite model. A model that is busy (5xx) or
 * rate-limited (429) hands over to the other; if both fail, it waits and tries again, up to
 * 4 rounds, as long as the deadline allows. Other errors (bad key, bad request) stop at once.
 */
export async function callJson(opts) {
  const { env = process.env, fetchImpl = fetch, timeoutMs = 8_000, deadlineAt, preferLite = false, sleep = sleepFor } = opts;
  // GEMINI_BACKOFF_MS ("0,4000,12000") overrides the waits; tests use tiny ones.
  const backoff = opts.backoff || (env.GEMINI_BACKOFF_MS ? env.GEMINI_BACKOFF_MS.split(',').map(Number) : BACKOFF_MS);
  if (!env.GEMINI_API_KEY) throw new HttpError(503, 'AI is not configured.');
  const primary = env.GEMINI_MODEL || DEFAULT_MODEL;
  const deadline = deadlineAt || Date.now() + timeoutMs;
  let lastErr = null;
  for (const wait of backoff) {
    if (wait) {
      if (deadline - Date.now() < wait + 5_000) break;
      await sleep(wait);
    }
    // A model refused recently goes last, so a working fallback is used first.
    const order = preferLite || (resting.get(primary) || 0) > Date.now() ? ['fallback', primary] : [primary, 'fallback'];
    const tried = [];
    for (const pick of order) {
      const model = pick === 'fallback' ? await fallbackModel(env, fetchImpl, primary) : pick;
      if (!model || tried.includes(model)) continue;
      if (deadline - Date.now() < 1_500) break;
      tried.push(model);
      const began = Date.now();
      try {
        const answer = await callModel({ ...opts, model, deadline });
        console.log(`timing gemini ${opts.label || 'call'} ${model} ${Math.round((Date.now() - began) / 100) / 10}s`);
        return answer;
      } catch (e) {
        console.log(`timing gemini ${opts.label || 'call'} ${model} failed ${e.status || ''} after ${Math.round((Date.now() - began) / 100) / 10}s`);
        if (e.status === 429) {
          const rl = e.extra?.rateLimit || {};
          resting.set(model, Date.now() + (rl.daily ? 3_600_000 : Math.max(20_000, (rl.retryAfter || 0) * 1000)));
          // A daily limit on every model won't pass by waiting a few seconds.
          lastErr = e;
          continue;
        }
        if (e.extra?.busy) { lastErr = e; continue; }
        throw e;
      }
    }
    if (lastErr?.status === 429 && lastErr.extra?.rateLimit?.daily && tried.every((m) => (resting.get(m) || 0) > Date.now() + 60_000)) break;
  }
  throw lastErr || new HttpError(503, BUSY_MESSAGE, { busy: true });
}

async function callModel({ env, fetchImpl = fetch, system, parts, schema, maxTokens = 800, model, deadline, mediaResolution }) {
  const key = env.GEMINI_API_KEY;
  const url = `${API}/models/${encodeURIComponent(model)}:generateContent`;

  const body = (level) => JSON.stringify({
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: toGeminiSchema(schema),
      maxOutputTokens: maxTokens,
      ...(mediaResolution ? { mediaResolution } : {}),
      ...(level ? { thinkingConfig: { thinkingLevel: level } } : {}),
    },
  });

  async function send(level) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Math.max(500, deadline - Date.now()));
    try {
      return await fetchImpl(url, {
        method: 'POST',
        signal: ctrl.signal,
        headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        body: body(level),
      });
    } catch (e) {
      if (e.name === 'AbortError') throw new HttpError(504, 'Gemini took too long with this lecture. Please try again.');
      throw new HttpError(503, BUSY_MESSAGE, { busy: true });
    } finally {
      clearTimeout(timer);
    }
  }

  let idx = thinkIndex.get(model) || 0;
  let res = await send(THINK_LEVELS[idx]);
  while (res.status === 400 && THINK_LEVELS[idx] !== null) {
    const detail = await res.text().catch(() => '');
    if (!/thinking/i.test(detail)) { console.error('Gemini 400', model, detail.slice(0, 500)); throw new HttpError(502, friendlyGoogleError(400, detail)); }
    idx += 1;
    thinkIndex.set(model, idx);
    if (deadline - Date.now() < 1_500) throw new HttpError(504, 'The AI took too long.');
    res = await send(THINK_LEVELS[idx]);
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    console.error('Gemini error', res.status, detail.slice(0, 500));
    if ([500, 502, 503, 504].includes(res.status)) {
      console.error('Gemini busy:', googleError(res.status, detail, model));
      throw new HttpError(503, BUSY_MESSAGE, { busy: true });
    }
    if (res.status === 429) {
      const rl = readRateLimit(detail);
      throw new HttpError(429, rl.daily ? 'Gemini’s free limit for today is used up. Please try again tomorrow.' : 'Gemini’s free limit for this minute is used up. Please try again in a minute.', { rateLimit: rl });
    }
    throw new HttpError(502, friendlyGoogleError(res.status, detail));
  }
  const data = await res.json();
  const answer = readJsonAnswer(data);
  if (!answer) {
    const finish = data?.candidates?.[0]?.finishReason || data?.promptFeedback?.blockReason || 'NO_TEXT';
    console.error('Gemini gave no usable JSON', model, finish, JSON.stringify(data).slice(0, 300));
    if (/SAFETY|BLOCK|PROHIBITED|RECITATION|SPII|OTHER/.test(finish)) {
      throw new HttpError(422, 'Gemini declined to read this lecture.', { reason: finish });
    }
    throw new HttpError(502, finish === 'MAX_TOKENS' ? 'The AI answer was cut off.' : 'The AI gave an unexpected answer.', { reason: finish });
  }
  return answer;
}
