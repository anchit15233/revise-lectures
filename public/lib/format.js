// Pure helpers for showing results. No DOM.

/**
 * Splits a teacher's line into pieces so stressed phrases can be highlighted:
 * splitHighlights("Force acts along the line", ["along the line"]) →
 * [{text:"Force acts ", mark:false}, {text:"along the line", mark:true}].
 * Case-insensitive; overlapping or missing phrases are ignored; the pieces always join back to the line.
 */
export function splitHighlights(line, phrases = []) {
  const text = String(line || '');
  const lower = text.toLowerCase();
  const spans = [];
  for (const p of phrases) {
    const ph = String(p || '').toLowerCase();
    if (!ph) continue;
    const at = lower.indexOf(ph);
    if (at < 0) continue;
    const end = at + ph.length;
    if (spans.some((s) => at < s.end && s.start < end)) continue;
    spans.push({ start: at, end });
  }
  spans.sort((a, b) => a.start - b.start);
  const out = [];
  let pos = 0;
  for (const s of spans) {
    if (s.start > pos) out.push({ text: text.slice(pos, s.start), mark: false });
    out.push({ text: text.slice(s.start, s.end), mark: true });
    pos = s.end;
  }
  if (pos < text.length || !out.length) out.push({ text: text.slice(pos), mark: false });
  return out;
}

/** "Based on N comments" wording. */
export function basedOnText(n) {
  return `from ${n} comment${n === 1 ? '' : 's'}`;
}

/** Practice score line at the end. */
export function scoreText(right, total) {
  if (!total) return '';
  if (right === total) return `All ${total} right.`;
  return `${right} of ${total} right.`;
}

/** File name for the saved PDF, from the lecture title. */
export function pdfTitle(title) {
  const t = String(title || 'Lecture').replace(/[\\/:*?"<>|#]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  return `${t} - exam notes`;
}
