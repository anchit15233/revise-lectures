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

/**
 * system: instructions. parts: Gemini parts ([{ text }] or [{ inline_data: { mime_type, data } }, { text }]).
 * schema: JSON-Schema-style object describing the answer.
 * Tries GEMINI_MODEL first. If Google refuses it with a rate limit (some models have no free quota at all),
 * tries the newest Flash-Lite model, which has its own, usually larger, free quota.
 */
export async function callJson(opts) {
  const { env = process.env, fetchImpl = fetch, timeoutMs = 8_000, deadlineAt, preferLite = false } = opts;
  if (!env.GEMINI_API_KEY) throw new HttpError(503, 'AI is not configured.');
  const primary = env.GEMINI_MODEL || DEFAULT_MODEL;
  const deadline = deadlineAt || Date.now() + timeoutMs;
  let lastErr = null;
  const tried = [];
  // A model refused recently goes last, so a working fallback is used first.
  // preferLite: a Flash-Lite model answers faster.
  const order = preferLite || (resting.get(primary) || 0) > Date.now() ? ['fallback', primary] : [primary, 'fallback'];
  for (const pick of order) {
    const model = pick === 'fallback' ? await fallbackModel(env, fetchImpl, primary) : pick;
    if (!model || tried.includes(model)) continue;
    if (deadline - Date.now() < 1_500) break;
    tried.push(model);
    try {
      return await callModel({ ...opts, model, deadline });
    } catch (e) {
      if (e.status !== 429) throw e;
      const rl = e.extra?.rateLimit || {};
      resting.set(model, Date.now() + (rl.daily ? 3_600_000 : Math.max(20_000, (rl.retryAfter || 0) * 1000)));
      lastErr = e;
    }
  }
  throw lastErr || new HttpError(429, 'Gemini’s per-minute limit was reached.', { rateLimit: { retryAfter: null, daily: false } });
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
      throw new HttpError(504, e.name === 'AbortError' ? 'The AI took too long.' : 'Could not reach the AI.');
    } finally {
      clearTimeout(timer);
    }
  }

  let idx = thinkIndex.get(model) || 0;
  let res = await send(THINK_LEVELS[idx]);
  while (res.status === 400 && THINK_LEVELS[idx] !== null) {
    const detail = await res.text().catch(() => '');
    if (!/thinking/i.test(detail)) { console.error('Gemini 400', model, detail.slice(0, 500)); throw new HttpError(502, googleError(400, detail, model)); }
    idx += 1;
    thinkIndex.set(model, idx);
    if (deadline - Date.now() < 1_500) throw new HttpError(504, 'The AI took too long.');
    res = await send(THINK_LEVELS[idx]);
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    console.error('Gemini error', res.status, detail.slice(0, 500));
    if (res.status === 429) {
      const rl = readRateLimit(detail);
      throw new HttpError(429, rl.daily ? 'Gemini’s daily free limit is used up.' : 'Gemini’s per-minute limit was reached.', { rateLimit: rl });
    }
    throw new HttpError(502, googleError(res.status, detail, model));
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
