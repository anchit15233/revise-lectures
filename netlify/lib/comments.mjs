// Decides which YouTube comments are worth reading, and checks the AI's pros and cons against them.
// Pure functions: no network, so they can be tested on their own.

export const MIN_USEFUL = 20;   // fewer useful comments than this: "Not enough comments yet to say."
export const MIN_SUPPORT = 3;   // a pro or con must be backed by at least this many different comments
export const MAX_POINTS = 3;    // at most 3 pros and 3 cons
export const MAX_POINT_WORDS = 14;

const LINK_RE = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|in|net|org|io|me|ly|gg)\b|t\.me\/|wa\.me\/|telegram|whatsapp)/i;
const FIRST_RE = /^(first|1st|frist|early|early gang|first comment|first view|first viewer|first like)\b/i;
const TIMESTAMP_ONLY_RE = /^[\s\d:.,\-–]+$/;

/** Plain words in a comment: letters in any script, digits allowed, emoji and punctuation dropped. */
export function wordsOf(text) {
  return String(text || '').toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'’]*/gu) || [];
}

/**
 * Why a comment is not useful, or '' if it is. Order matters only for the reason reported.
 * @param {{text:string, authorChannelId?:string}} c
 * @param {string} ownerChannelId the lecture channel's id (the teacher's own replies don't count as viewers)
 */
export function rejectReason(c, ownerChannelId = '') {
  const text = String(c?.text || '').trim();
  if (!text) return 'empty';
  if (ownerChannelId && c.authorChannelId && c.authorChannelId === ownerChannelId) return 'channel-owner';
  if (LINK_RE.test(text)) return 'link';
  if (TIMESTAMP_ONLY_RE.test(text)) return 'timestamp';
  const words = wordsOf(text);
  if (FIRST_RE.test(text.replace(/[^\p{L}\p{N}\s]/gu, '').trim()) && words.length <= 4) return 'first';
  if (words.length < 3) return 'too-short';
  const letters = (text.match(/\p{L}/gu) || []).length;
  if (letters < 8) return 'too-short';
  if (new Set(words).size === 1) return 'repeated';
  return '';
}

/** Keeps the useful comments, drops exact repeats (copy-paste spam). Keeps their original order. */
export function usefulComments(comments, ownerChannelId = '') {
  const seen = new Set();
  const out = [];
  for (const c of comments || []) {
    if (rejectReason(c, ownerChannelId)) continue;
    const key = wordsOf(c.text).join(' ');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ text: String(c.text).trim().replace(/\s+/g, ' ').slice(0, 500), likes: Number(c.likes) || 0 });
  }
  return out;
}

function cleanPoint(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim().replace(/[.。]+$/, '');
  if (!t) return '';
  const words = t.split(' ');
  if (words.length > MAX_POINT_WORDS) return '';
  return t[0].toUpperCase() + t.slice(1);
}

/**
 * Checks the AI's answer. Each point keeps only comment numbers that exist (1-based), counted once,
 * and survives only with MIN_SUPPORT or more. Sorted by support, at most MAX_POINTS each.
 * A point that appears as both a pro and a con (same words) is dropped from both.
 * @returns {{pros:{text,support}[], cons:{text,support}[]}}
 */
export function checkReviews(answer, commentCount) {
  const side = (list) => {
    const out = [];
    for (const p of Array.isArray(list) ? list : []) {
      const text = cleanPoint(p?.point);
      if (!text) continue;
      const ids = new Set((Array.isArray(p.comments) ? p.comments : [])
        .map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= commentCount));
      if (ids.size >= MIN_SUPPORT) out.push({ text, support: ids.size });
    }
    // The same point twice on one side: keep the better-backed copy.
    const byKey = new Map();
    for (const p of out) {
      const k = p.text.toLowerCase();
      if (!byKey.has(k) || byKey.get(k).support < p.support) byKey.set(k, p);
    }
    return [...byKey.values()];
  };
  let pros = side(answer?.pros);
  let cons = side(answer?.cons);
  const both = new Set(pros.map((p) => p.text.toLowerCase()).filter((k) => cons.some((c) => c.text.toLowerCase() === k)));
  pros = pros.filter((p) => !both.has(p.text.toLowerCase()));
  cons = cons.filter((c) => !both.has(c.text.toLowerCase()));
  const top = (l) => l.sort((a, b) => b.support - a.support).slice(0, MAX_POINTS);
  return { pros: top(pros), cons: top(cons) };
}
