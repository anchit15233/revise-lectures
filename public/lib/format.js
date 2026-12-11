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
  return `Based on ${n} comment${n === 1 ? '' : 's'}`;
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

/**
 * Splits text with LaTeX maths between single dollar signs into pieces:
 * "so $q = ne$ always" → [{text:"so ", math:false}, {text:"q = ne", math:true}, {text:" always", math:false}].
 * A dollar sign without a partner, or with nothing between, stays as plain text.
 */
export function splitMath(text) {
  const s = String(text || '');
  const out = [];
  let pos = 0;
  const re = /\$([^$\n]+?)\$/g;
  let m;
  while ((m = re.exec(s))) {
    if (!m[1].trim()) continue;
    if (m.index > pos) out.push({ text: s.slice(pos, m.index), math: false });
    out.push({ text: m[1].trim(), math: true });
    pos = m.index + m[0].length;
  }
  if (pos < s.length || !out.length) out.push({ text: s.slice(pos), math: false });
  return out;
}

/** Plain-text version of a line with $maths$, for places that can't show typeset maths. */
export function stripMath(text) {
  return splitMath(text).map((p) => p.text).join('');
}
