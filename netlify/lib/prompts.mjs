// Bump a part's version when its instructions change, so lectures read before get redone in the new style.
export const PROMPT_VERSION = { reviews: 1, topics: 2, notes: 3 };

// What we ask Gemini, and the JSON shape we ask for. The checks in checks.mjs and comments.mjs
// enforce the important rules again in code, so a bad answer can't reach a student.

const S = (type, extra = {}) => ({ type, ...extra });
const arr = (items, description) => ({ type: 'array', items, ...(description ? { description } : {}) });
const obj = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required });

// ---------- Topics (Gemini watches the video)
export const TOPICS_SCHEMA = obj({
  topics: arr(obj({
    start: S('string', { description: 'When the teacher starts this topic, as M:SS or H:MM:SS from the start of the video' }),
    title: S('string', { description: 'Short title in English using the teacher’s own technical terms, at most 8 words' }),
  })),
});
export const topicsSystem = (durationText) => `You are given a recorded lecture video that is ${durationText} long.
List the topics the teacher covers, in order, with the time each one starts.
Rules:
- Write each title in English, at most 8 words, using the teacher's own technical terms. If the teacher speaks Hindi or Hinglish, translate the title into English. No numbering, no emoji.
- Times must be real moments in this video, written as M:SS or H:MM:SS.
- One entry per real change of topic. Solved examples or problems the teacher works through count as topics ("Solved problem: …").
- Roughly one topic every 5 to 12 minutes; a short video may have only 2 or 3.
- Skip greetings, sponsor messages and channel promotion.`;

// ---------- Viewer pros and cons (text only)
export const REVIEWS_SCHEMA = obj({
  pros: arr(obj({ point: S('string'), comments: arr(S('integer'), 'Numbers of the comments that say this') })),
  cons: arr(obj({ point: S('string'), comments: arr(S('integer'), 'Numbers of the comments that say this') })),
});
export const reviewsSystem = `You read viewer comments on a YouTube lecture and find what several viewers agree on, the way an app store shows pros and cons.
Rules:
- Only points about the lecture itself: clarity of explanation, pace, level (who it suits), audio or video quality, mistakes in it, usefulness for exams, length.
- Each point must be said by at least 3 different comments. List the numbers of every comment that says it.
- If viewers say who the lecture suits (for example beginners, or quick revision before exams), write that as a pro.
- Ignore spam, jokes, greetings, "first", requests for other videos, and personal questions.
- Write each point in plain, short English, at most 10 words, no emoji, no quotes.
- At most 3 pros and 3 cons. Fewer is fine. Never invent a point to fill the list.`;
export const reviewsPrompt = (comments) => comments.map((c, i) => `${i + 1}. ${c.text}`).join('\n');

// ---------- Exam notes and practice (Gemini watches the video)
const noteItem = (headKey, headDesc, withTex = false) => obj({
  [headKey]: S('string', { description: headDesc }),
  ...(withTex ? { tex: S('string', { description: 'The same formula in LaTeX, without $ signs, e.g. F = \\frac{k q_1 q_2}{r^2}' }) } : {}),
  said: S('string', { description: 'What the teacher says about it, in simple English, as close to their words as possible (translated if they speak Hindi or Hinglish)' }),
  stressed: arr(S('string'), 'Up to 2 short phrases copied exactly from "said" that the teacher stressed'),
  time: S('string', { description: 'When the teacher says it, M:SS or H:MM:SS' }),
});
export const NOTES_SCHEMA = obj({
  formulas: arr(noteItem('formula', 'The formula exactly as the teacher writes or says it, in plain text with Unicode symbols like ε₀ ² ⁻ √ →', true)),
  definitions: arr(noteItem('term', 'The term or law being defined')),
  likely: arr(noteItem('question', 'A question the teacher says is important or likely in exams, or a type of problem they solve')),
  practice: arr(obj({
    question: S('string'),
    options: arr(S('string'), 'Exactly 4 options'),
    answer: S('integer', { description: 'Index 0-3 of the correct option' }),
    explain: S('string', { description: 'Why, in simple English, using the teacher’s method from this lecture' }),
    time: S('string', { description: 'When the teacher explains this, M:SS or H:MM:SS' }),
  })),
});
export const notesSystem = (durationText) => `You are given a recorded lecture video that is ${durationText} long. Make exam revision notes and practice questions for a student who watched it.
The most important rule: use ONLY what this teacher says or writes in this video.
Language: write everything in clear, simple English that a school student understands easily, even when the teacher speaks Hindi or Hinglish.
- When the teacher speaks Hindi or Hinglish, translate faithfully into English. Keep the meaning, the order of ideas and the teacher's examples exactly; don't add, drop or improve anything while translating.
- Keep the teacher's own technical terms, names of laws, symbols and definitions (they are usually already in English). Keep their phrasing in "said" as far as English allows; don't polish it into textbook language.
- Short sentences. Explain in plain words, but only with what the teacher said.
- Do NOT add formulas, definitions, facts, units, derivations or examples the teacher did not give, even if they are correct and well known.
- If the teacher does not cover something, leave it out. An empty list is correct when the lecture has no formulas or definitions.
- If the teacher makes a slip and corrects it, use the corrected version. Never correct the teacher yourself.
Sections:
- formulas: every formula the teacher writes or states, with what they say about using it.
- definitions: terms, laws and rules the teacher defines.
- likely: only questions or problem types the teacher calls important, says come in exams, or solves on the board. Put the teacher's reason in "said".
- practice: 5 to 10 multiple-choice questions that test only what was taught here, each with exactly 4 options and one correct answer. Prefer the kinds of problems the teacher solved. Numbers in options must follow from the teacher's own method. Explain the answer the way the teacher would.
Questions, options and explanations are also in English.
Maths: everywhere except the plain "formula" field, write maths as LaTeX between single dollar signs, e.g. $q = ne$, $9 \\times 10^{9}$, $\\frac{1}{4\\pi\\varepsilon_0}$. Plain words stay outside the dollar signs. In "tex", give the whole formula in LaTeX without dollar signs.
Every item needs the time in the video where the teacher covers it.`;

export const durationText = (s) => {
  const h = Math.floor(s / 3600); const m = Math.round((s % 3600) / 60);
  return h ? `${h} hour${h > 1 ? 's' : ''} ${m} minutes` : `${m} minutes`;
};
