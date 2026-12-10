// Checks what the AI returns about a lecture before a student sees it. Pure functions.
import { parseClock } from '../../public/lib/time.js';

export const MAX_SECONDS = 3 * 3600;          // longest lecture we accept
export const MIN_PRACTICE = 5;
export const MAX_PRACTICE = 10;

const clean = (s, max = 400) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** A time the AI gave, as seconds inside the lecture, or null if missing or past the end. */
export function timeIn(value, duration) {
  const s = parseClock(value);
  if (s === null) return null;
  if (duration && s > duration) return null;
  return s;
}

/**
 * Topics: each needs a title and a start time inside the video. Sorted by time; two topics that
 * start within 10 seconds of each other are one topic (the first title is kept). At most 20.
 */
export function checkTopics(answer, duration) {
  const raw = Array.isArray(answer?.topics) ? answer.topics : [];
  const list = [];
  for (const t of raw) {
    const title = clean(t?.title, 120);
    const start = timeIn(t?.start, duration);
    if (!title || start === null) continue;
    list.push({ start, title });
  }
  list.sort((a, b) => a.start - b.start);
  const out = [];
  for (const t of list) {
    if (out.length && t.start - out[out.length - 1].start < 10) continue;
    out.push(t);
  }
  return out.slice(0, 20);
}

/**
 * Highlight phrases must be words the teacher's line really contains (case-insensitive),
 * at most 2 per line, not the whole line, and not overlapping each other.
 */
export function checkHighlights(line, phrases) {
  const lower = line.toLowerCase();
  const picked = [];
  for (const p of Array.isArray(phrases) ? phrases : []) {
    const ph = clean(p, 120);
    if (ph.length < 3 || ph.length >= line.length) continue;
    const at = lower.indexOf(ph.toLowerCase());
    if (at < 0) continue;
    const end = at + ph.length;
    if (picked.some((q) => at < q.end && q.start < end)) continue;
    picked.push({ start: at, end });
    if (picked.length === 2) break;
  }
  return picked.sort((a, b) => a.start - b.start).map((q) => line.slice(q.start, q.end));
}

function noteItems(list, headKey, duration, max) {
  const out = [];
  for (const it of Array.isArray(list) ? list : []) {
    const head = clean(it?.[headKey], 300);
    const said = clean(it?.said, 500);
    const time = timeIn(it?.time, duration);
    if (!head || time === null) continue;
    const tex = clean(it?.tex, 400).replace(/^\$+|\$+$/g, '').trim();
    out.push({ head, ...(tex ? { tex } : {}), said, time, stressed: said ? checkHighlights(said, it?.stressed) : [] });
    if (out.length === max) break;
  }
  return out;
}

/**
 * One practice question: a question, exactly 4 different non-empty options, the right one's
 * index (0-3), the explanation and the time in the lecture that explains it.
 */
export function checkQuestion(q, duration) {
  const question = clean(q?.question, 600);
  const options = (Array.isArray(q?.options) ? q.options : []).map((o) => clean(o, 200));
  const answer = Number(q?.answer);
  const time = timeIn(q?.time, duration);
  if (!question || options.length !== 4 || options.some((o) => !o)) return null;
  if (new Set(options.map((o) => o.toLowerCase())).size !== 4) return null;
  if (!Number.isInteger(answer) || answer < 0 || answer > 3) return null;
  if (time === null) return null;
  return { question, options, answer, explain: clean(q?.explain, 800), time };
}

/** The whole notes answer. Empty sections stay empty (the lecture may have no formulas). */
export function checkNotes(answer, duration) {
  const practice = [];
  const seen = new Set();
  for (const q of Array.isArray(answer?.practice) ? answer.practice : []) {
    const ok = checkQuestion(q, duration);
    if (!ok || seen.has(ok.question.toLowerCase())) continue;
    seen.add(ok.question.toLowerCase());
    practice.push(ok);
    if (practice.length === MAX_PRACTICE) break;
  }
  return {
    formulas: noteItems(answer?.formulas, 'formula', duration, 25),
    definitions: noteItems(answer?.definitions, 'term', duration, 25),
    likely: noteItems(answer?.likely, 'question', duration, 10),
    practice,
  };
}

/**
 * How many video frames per second Gemini looks at. Sound is ~32 tokens a second whatever we do;
 * each low-resolution frame is ~66 tokens. Notes need the board, so they get as many frames as fit
 * in `budget` tokens (capped at 1 a second, at least 1 every 20 s). Topics only need the sound.
 */
export function framesPerSecond(duration, kind, budget = 300_000) {
  if (kind === 'topics') return 0.05;
  const d = Math.max(60, Number(duration) || 0);
  const fps = (budget / d - 32) / 66;
  return Math.round(Math.min(1, Math.max(0.05, fps)) * 100) / 100;
}
