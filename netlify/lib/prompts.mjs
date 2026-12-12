// Bump a part's version when its instructions change, so lectures read before get redone in the new style.
export const PROMPT_VERSION = { reviews: 1, topics: 2, notes: 4 };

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
/** clip (optional): { from, to } clock times when the topic list is made part by part. */
export const topicsSystem = (durationText, clip = null) => `${clip
    ? `You are given one part of a recorded lecture: the stretch from ${clip.from} to ${clip.to} of a lecture that is ${durationText} long. Other parts are read separately.
List the topics the teacher starts in this part, in order, with the time each one starts. If the part opens in the middle of a topic, don't list that topic (the part before lists it), unless nothing else starts in this part.
Give every time as the position in the whole lecture (between ${clip.from} and ${clip.to}), not counted from the start of this part.`
    : `You are given a recorded lecture video that is ${durationText} long.
List the topics the teacher covers, in order, with the time each one starts.`}
Rules:
- Write each title in English, at most 8 words, using the teacher's own technical terms. If the teacher speaks Hindi or Hinglish, translate the title into English. No numbering, no emoji.
- Times must be real moments in this video, written as M:SS or H:MM:SS.
- One entry per real change of topic. Solved examples or problems the teacher works through count as topics ("Solved problem: …").
- Roughly one topic every 5 to 12 minutes; a short video may have only 2 or 3.
- Skip greetings, sponsor messages and channel promotion.`;

// ---------- Topic titles from the video's own chapters (text only)
export const CHAPTERS_SCHEMA = obj({
  titles: arr(S('string'), 'One title per chapter, same order and same number as given; empty string for a chapter that is only a greeting, promotion or ad'),
});
export const chaptersSystem = `You are given the chapter titles a teacher's channel wrote for a recorded lecture, numbered in order.
Rewrite each as a topic title for a student.
Rules:
- Clear, simple English, at most 8 words. If a title is in Hindi or Hinglish, translate it faithfully into English.
- Keep the teacher's own technical terms, names of laws and symbols. Don't add anything that isn't in the title.
- Remove emoji, numbering, hashtags, timestamps and words like "part" or "chapter" that add nothing.
- Give an empty string for a chapter that is only a greeting, introduction to the channel, promotion, ad or ending.
- Return exactly one title per chapter, in the same order.`;
export const chaptersPrompt = (chapters) => chapters.map((c, i) => `${i + 1}. ${c.title}`).join('\n');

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
const TIME = (what) => S('string', { description: `When the teacher ${what}, M:SS or H:MM:SS` });
export const NOTES_SCHEMA = obj({
  sections: arr(obj({
    title: S('string', { description: 'The topic, in English, using the teacher’s own technical terms, at most 8 words' }),
    time: TIME('starts this topic'),
    points: arr(S('string'), 'The full explanation of this topic in the order the teacher builds it up. Each string is one of: a short paragraph (2 to 4 sentences); a bullet starting with "- ", which may open with a bold lead-in like "- **Electric field:** the region around a charge where …"; or a sub-heading starting with "## " when the topic has clear parts (e.g. "## Case 1: point inside the sphere").'),
    stressed: arr(S('string'), 'Up to 4 short phrases copied exactly from "points" that the teacher stressed or repeated'),
    definitions: arr(obj({ term: S('string'), meaning: S('string', { description: 'The definition as the teacher gives it' }), time: TIME('defines it') }), 'Terms, laws and rules the teacher defines in this topic'),
    formulas: arr(obj({
      formula: S('string', { description: 'The formula as the teacher writes it, plain text with Unicode symbols like ε₀ ² √' }),
      tex: S('string', { description: 'The same formula in LaTeX, without $ signs, e.g. F = \\frac{k q_1 q_2}{r^2}' }),
      symbols: arr(obj({ symbol: S('string', { description: 'LaTeX, without $ signs' }), meaning: S('string', { description: 'What it stands for, with its unit if the teacher gives one' }) }), 'Each symbol the teacher explains'),
      use: S('string', { description: 'When and how the teacher says to use it, conditions and units' }),
      time: TIME('writes it'),
    }), 'Formulas the teacher writes or states in this topic'),
    examples: arr(obj({
      problem: S('string', { description: 'The problem or example as the teacher states it' }),
      steps: arr(S('string'), 'The teacher’s solution, one step per string, in their order'),
      answer: S('string', { description: 'The final answer the teacher gets, or empty if none' }),
      time: TIME('starts this example'),
    }), 'Examples and problems the teacher solves in this topic'),
    tips: arr(obj({ text: S('string'), time: TIME('says it') }), 'Tips, tricks, shortcuts and common mistakes the teacher warns about in this topic'),
  }), 'One section per topic, in lecture order'),
  likely: arr(obj({
    question: S('string', { description: 'A question or problem type the teacher calls important or likely in exams' }),
    said: S('string', { description: 'What the teacher says about it' }),
    time: TIME('says it'),
  })),
  practice: arr(obj({
    question: S('string'),
    options: arr(S('string'), 'Exactly 4 options'),
    answer: S('integer', { description: 'Index 0-3 of the correct option' }),
    explain: S('string', { description: 'Why, in simple English, using the teacher’s method from this lecture' }),
    time: TIME('explains this'),
  })),
});
/**
 * clip (optional): { from, to, topics, practice } when the notes are made part by part. from/to are
 * clock times in the whole lecture, topics the titles already found in that stretch, practice e.g. "1 to 3".
 */
export const notesSystem = (durationText, clip = null) => `${clip
    ? `You are given one part of a recorded lecture: the stretch from ${clip.from} to ${clip.to} of a lecture that is ${durationText} long. Other parts are written separately. Write complete study notes for a student for this part only, so that reading them teaches everything taught in this part, then practice questions on this part.${clip.topics?.length ? `\nThe topics in this part, as already listed for the student: ${clip.topics.map((t) => `"${t}"`).join(', ')}. Use these as section titles where they fit. Start right at ${clip.from} and stop at ${clip.to}, even mid-topic.` : ''}\nTimes: give every time as the position in the whole lecture (between ${clip.from} and ${clip.to}), not counted from the start of this part. If this part opens in the middle of a topic, start with a section for it, titled with that topic's name, with time ${clip.from}.`
    : `You are given a recorded lecture video that is ${durationText} long. Write complete study notes for a student, so that reading them teaches everything this lecture teaches, then practice questions.`}
The most important rule: use ONLY what this teacher says, writes or shows in this video.
Language: write everything in clear, simple English that a school student understands easily, even when the teacher speaks Hindi or Hinglish.
- When the teacher speaks Hindi or Hinglish, translate faithfully into English. Keep the meaning, the order of ideas and the teacher's examples exactly; don't add, drop or improve anything while translating.
- Keep the teacher's own technical terms, names of laws, symbols and definitions (they are usually already in English). Stay close to the teacher's phrasing; don't polish it into textbook language.
- Do NOT add formulas, definitions, facts, units, derivations or examples the teacher did not give, even if they are correct and well known.
- If the teacher makes a slip and corrects it, use the corrected version. Never correct the teacher yourself.
Depth: these are full notes, not a summary.
- Make one section per topic, in the order of the lecture. Skip greetings and channel promotion.
- In "points", explain each idea fully the way the teacher does: what it is, why it is so, how it connects to the previous idea, and every reason, condition, special case, analogy and diagram description the teacher gives.
- Layout of "points": open with a 1 to 2 sentence paragraph saying what the topic is about. Then mostly bullets, each a full explanation of one idea in 1 to 3 sentences, with a bold lead-in naming the idea ("- **Scope:** …"). When a topic has distinct parts or cases, give each a "## " sub-heading followed by its bullets.
- Put every definition, formula, solved example and tip the teacher gives in its section's lists. For formulas, explain each symbol the teacher explains. For examples, write every step of the teacher's solution, not just the answer.
- An empty list is correct when a section has no formulas, examples or tips.
Other parts:
- likely: only questions or problem types the teacher calls important, says come in exams, or solves on the board. Put the teacher's reason in "said".
- practice: ${clip?.practice || '5 to 10'} multiple-choice questions that test only what was taught here, each with exactly 4 options and one correct answer. Prefer the kinds of problems the teacher solved. Numbers in options must follow from the teacher's own method. Explain the answer the way the teacher would.
Maths: everywhere except the plain "formula" field, write maths as LaTeX between single dollar signs, e.g. $q = ne$, $9 \\times 10^{9}$, $\\frac{1}{4\\pi\\varepsilon_0}$. Plain words stay outside the dollar signs. In "tex" and "symbol", give LaTeX without dollar signs.
Every item needs the time in the video where the teacher covers it.`;

export const durationText = (s) => {
  const h = Math.floor(s / 3600); const m = Math.round((s % 3600) / 60);
  return h ? `${h} hour${h > 1 ? 's' : ''} ${m} minutes` : `${m} minutes`;
};
