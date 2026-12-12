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

const list = (v) => (Array.isArray(v) ? v : []);
const texOf = (v) => clean(v, 400).replace(/^\$+|\$+$/g, '').trim();

/** Items of one kind: each needs its main text and a time inside the lecture; at most `max`. */
function items(raw, duration, max, make) {
  const out = [];
  for (const it of list(raw)) {
    const time = timeIn(it?.time, duration);
    if (time === null) continue;
    const ok = make(it);
    if (!ok) continue;
    out.push({ ...ok, time });
    if (out.length === max) break;
  }
  return out;
}

/**
 * One topic section of the notes. Needs a title and a start time inside the lecture, and at least
 * some content. Points are paragraphs (p), bullets ("- ", li, with an optional **bold lead-in**) or sub-headings ("## ", h). Stressed phrases are checked against each
 * point they appear in (see checkHighlights), at most 2 per point.
 */
export function checkSection(sec, duration) {
  const title = clean(sec?.title, 120);
  const time = timeIn(sec?.time, duration);
  if (!title || time === null) return null;
  const points = [];
  for (const raw of list(sec?.points).slice(0, 50)) {
    let t = String(raw ?? '').trim();
    let kind = 'p';
    if (/^#{1,4}\s+/.test(t)) { kind = 'h'; t = t.replace(/^#{1,4}\s+/, ''); }
    else if (/^[-•*]\s+/.test(t)) { kind = 'li'; t = t.replace(/^[-•*]\s+/, ''); }
    let lead = '';
    const m = kind !== 'h' && /^\*\*([^*]{1,80}?)\*\*\s*:?\s*/.exec(t);
    if (m) { lead = clean(m[1], 80).replace(/:$/, ''); t = t.slice(m[0].length); }
    const text = clean(t.replace(/\*\*/g, ''), kind === 'h' ? 120 : 1200);
    if (!text && !lead) continue;
    if (kind === 'h') { points.push({ kind, text }); continue; }
    points.push({ kind, ...(lead ? { lead } : {}), text, stressed: checkHighlights(text, sec?.stressed) });
  }
  if (points.length && points[points.length - 1].kind === 'h') points.pop();
  const out = {
    title, time, points,
    definitions: items(sec?.definitions, duration, 15, (d) => {
      const term = clean(d?.term, 200); const meaning = clean(d?.meaning, 800);
      return term && meaning ? { term, meaning } : null;
    }),
    formulas: items(sec?.formulas, duration, 15, (f) => {
      const formula = clean(f?.formula, 300); const tex = texOf(f?.tex);
      if (!formula && !tex) return null;
      const symbols = list(f?.symbols).map((x) => ({ symbol: texOf(x?.symbol).slice(0, 60), meaning: clean(x?.meaning, 200) }))
        .filter((x) => x.symbol && x.meaning).slice(0, 12);
      return { formula: formula || tex, ...(tex ? { tex } : {}), symbols, use: clean(f?.use, 800) };
    }),
    examples: items(sec?.examples, duration, 8, (e) => {
      const problem = clean(e?.problem, 800);
      const steps = list(e?.steps).map((x) => clean(x, 600)).filter(Boolean).slice(0, 15);
      return problem ? { problem, steps, answer: clean(e?.answer, 300) } : null;
    }),
    tips: items(sec?.tips, duration, 8, (t) => { const text = clean(t?.text, 600); return text ? { text } : null; }),
  };
  const empty = !points.some((p) => p.kind !== 'h') && !out.definitions.length && !out.formulas.length && !out.examples.length && !out.tips.length;
  return empty ? null : out;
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

/** The whole notes answer: topic sections in lecture order, likely exam questions and practice. */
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
  const sections = list(answer?.sections).slice(0, 30).map((x) => checkSection(x, duration)).filter(Boolean)
    .sort((a, b) => a.time - b.time);
  const likely = items(answer?.likely, duration, 10, (q) => {
    const head = clean(q?.question, 400); const said = clean(q?.said, 600);
    return head ? { head, said } : null;
  });
  return { sections, likely, practice };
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

// ---------- Notes in parts
// One long answer for the whole lecture is slow (Gemini writes ~90 tokens a second). So the notes are
// made part by part, each from its own stretch of the video, all at once, and joined in lecture order.

/**
 * Splits a lecture into parts along its topic starts (even parts when there is no topic list). Each part is about `target` seconds, never more
 * than `max` unless one topic alone is longer (then that topic is cut into even pieces). A short
 * lecture stays one part. Returns [{ start, end }] covering 0 → duration with no gaps.
 */
export function planChunks(topics, duration, { target = 420, max = 840, maxChunks = 10 } = {}) {
  const d = Math.max(1, Math.floor(Number(duration) || 0));
  target = Math.max(target, Math.ceil(d / maxChunks));
  max = Math.max(max, Math.ceil(target * 1.8));
  if (d <= target * 1.5) return [{ start: 0, end: d }];
  const starts = [...new Set(list(topics).map((t) => Math.floor(Number(t?.start))).filter((s) => s > 30 && s < d - 30))].sort((a, b) => a - b);
  if (!starts.length) { // no topic list yet: even parts
    const n = Math.min(maxChunks, Math.max(1, Math.round(d / target)));
    return Array.from({ length: n }, (_, k) => ({ start: Math.round((d * k) / n), end: Math.round((d * (k + 1)) / n) }));
  }
  const edges = [0, ...starts, d];
  const segs = [];
  for (let i = 0; i < edges.length - 1; i++) {
    const [a, b] = [edges[i], edges[i + 1]];
    const n = b - a > max ? Math.ceil((b - a) / target) : 1; // one very long topic: cut evenly
    for (let k = 0; k < n; k++) segs.push([a + Math.round(((b - a) * k) / n), a + Math.round(((b - a) * (k + 1)) / n)]);
  }
  const out = [];
  let cur = null;
  for (const [a, b] of segs) {
    if (cur && b - cur.start > max) { out.push(cur); cur = null; }
    if (!cur) cur = { start: a, end: b }; else cur.end = b;
    if (cur.end - cur.start >= target) { out.push(cur); cur = null; }
  }
  if (cur) {
    const prev = out[out.length - 1];
    // A short tail joins the part before it when that keeps parts a sensible size.
    if (prev && cur.end - cur.start < target / 3 && cur.end - prev.start <= max * 1.3) prev.end = cur.end;
    else out.push(cur);
  }
  return out;
}

const TIME_KEYS = new Set(['time', 'start']);
function eachTime(node, fn) {
  if (Array.isArray(node)) { node.forEach((x) => eachTime(x, fn)); return; }
  if (!node || typeof node !== 'object') return;
  for (const [k, v] of Object.entries(node)) {
    if (TIME_KEYS.has(k) && (typeof v === 'string' || typeof v === 'number')) node[k] = fn(v);
    else if (v && typeof v === 'object') eachTime(v, fn);
  }
}

/**
 * Gemini is asked for times in the whole lecture, but with a clip it sometimes counts from the clip's
 * start. If the answer's times fit the clip better after adding `start`, all of them are moved.
 * Changes `answer` in place and returns it.
 */
export function alignClipTimes(answer, start, end) {
  if (!answer || !start) return answer;
  const times = [];
  eachTime(answer, (v) => { const s = parseClock(v); if (s !== null) times.push(s); return v; });
  const fits = (s) => s >= start - 60 && s <= end + 60;
  const asIs = times.filter(fits).length;
  const moved = times.filter((s) => fits(s + start)).length;
  if (moved > asIs) eachTime(answer, (v) => { const s = parseClock(v); return s === null ? v : s + start; });
  return answer;
}

/**
 * Checked notes of one part, without anything timed outside its stretch (a minute of slack before the
 * start, for a topic the teacher began just earlier). Gemini sometimes hears more than the clip.
 */
export function keepInClip(notes, { start, end }, carried = null) {
  const inside = (t) => t >= start - 60 && t < end + 15;
  // A part that starts mid-topic may date its first section to when that topic began (`carried`).
  const sectionOk = (t) => inside(t) || (carried !== null && Math.abs(t - carried) <= 60);
  return { ...notes, sections: notes.sections.filter((s) => sectionOk(s.time)), likely: notes.likely.filter((q) => inside(q.time)), practice: notes.practice.filter((q) => inside(q.time)) };
}

/** Joins checked notes of each part (in lecture order): sections in time order, practice spread over the parts. */
export function mergeNotes(parts) {
  const sections = [];
  for (const sec of parts.flatMap((p) => p.sections).sort((a, b) => a.time - b.time)) {
    const prev = sections[sections.length - 1];
    // One long topic split over two parts comes back as two sections with the same title: join them.
    if (prev && prev.title.toLowerCase() === sec.title.toLowerCase()) {
      for (const k of ['points', 'definitions', 'formulas', 'examples', 'tips']) prev[k] = [...prev[k], ...sec[k]];
    } else sections.push({ ...sec });
  }
  sections.splice(60);
  const likely = parts.flatMap((p) => p.likely).sort((a, b) => a.time - b.time).slice(0, 12);
  const practice = [];
  const seen = new Set();
  const queues = parts.map((p) => [...p.practice]);
  while (practice.length < MAX_PRACTICE && queues.some((q) => q.length)) {
    for (const q of queues) {
      const x = q.shift();
      if (!x || seen.has(x.question.toLowerCase())) continue;
      seen.add(x.question.toLowerCase());
      practice.push(x);
      if (practice.length === MAX_PRACTICE) break;
    }
  }
  practice.sort((a, b) => a.time - b.time);
  return { sections, likely, practice };
}

/**
 * YouTube chapters from a video description: lines with a timestamp at the start ("0:00 Intro",
 * "(12:30) - Ohm's law") or at the end ("Ohm's law - 12:30"). Like YouTube itself, they only count
 * when there are at least 3, the first is at 0:00 and they go forward at least 10 s apart.
 * Returns [{ start, title }] or [] when the description has no usable chapters.
 */
export function parseChapters(description, duration) {
  const out = [];
  const TIME = String.raw`\d{1,2}:\d{2}(?::\d{2})?`;
  const head = new RegExp(String.raw`^[\s>*•\-–]*[\(\[]?(${TIME})[\)\]]?\s*[-–—:|.)]*\s*(.+)$`);
  const tail = new RegExp(String.raw`^(.+?)\s*[-–—:|]*\s*[\(\[]?(${TIME})[\)\]]?\s*$`);
  for (const line of String(description || '').split(/\r?\n/)) {
    let m = head.exec(line); let time; let title;
    if (m) { time = m[1]; title = m[2]; } else if ((m = tail.exec(line))) { time = m[2]; title = m[1]; } else continue;
    const start = timeIn(time, duration);
    title = clean(title, 200).replace(/^[-–—:|.\s]+|[-–—:|.\s]+$/g, '');
    if (start === null || !title) continue;
    out.push({ start, title });
  }
  if (out.length < 3 || out[0].start !== 0) return [];
  for (let i = 1; i < out.length; i++) if (out[i].start - out[i - 1].start < 10) return [];
  return out.slice(0, 60);
}
