// Fake YouTube Data API and Gemini, for tests and the end-to-end run. Records every Gemini request.
export const VIDEOS = {
  lecture0001: { duration: 'PT1H12M40S', privacy: 'public', title: "Electric Field and Coulomb's Law | Class 12 Physics", comments: 'many' },
  fewcomments: { duration: 'PT20M', privacy: 'public', title: 'Short revision', comments: 'few' },
  commentsOff: { duration: 'PT20M', privacy: 'public', title: 'Comments off', comments: 'off' },
  privateVid1: { duration: 'PT20M', privacy: 'unlisted', title: 'Hidden' },
  tooLongVid1: { duration: 'PT3H0M1S', privacy: 'public', title: 'Marathon' },
  chapters001: { duration: 'PT58M', privacy: 'public', title: 'Current Electricity One Shot', comments: 'many',
    description: 'Full chapter in one shot!\n\n0:00 Intro 🔥\n2:15 Ohm ka law kya hai\n(14:40) - Drift velocity\nResistivity and temperature - 31:05\n45:20 Join telegram for notes\n\n#physics' },
  noEmbedVid1: { duration: 'PT30M', privacy: 'public', title: 'No embed', comments: 'many', embeddable: false },
};

export const MANY_COMMENTS = [
  ...Array.from({ length: 12 }, (_, i) => `Best explanation of Coulomb law I have seen, thank you sir (${i})`),
  ...Array.from({ length: 6 }, (_, i) => `Perfect for beginners like me who are starting class 12 number ${i}`),
  ...Array.from({ length: 5 }, (_, i) => `The audio is very low in the first ten minutes, version ${i}`),
  'First', 'nice', 'Join telegram t.me/spam for free notes', '1:03:15', '🔥🔥🔥',
  ...Array.from({ length: 4 }, (_, i) => `Superposition part felt too fast for me honestly ${i}`),
];

export function makeFetch({ gemini = {}, log = [] } = {}) {
  return async function fakeFetch(url, init = {}) {
    const u = new URL(String(url));
    if (u.hostname === 'www.googleapis.com') {
      if (u.searchParams.get('key') !== 'yt-test-key') return Response.json({ error: { errors: [{ reason: 'keyInvalid' }] } }, { status: 400 });
      const id = u.searchParams.get('id') || u.searchParams.get('videoId');
      const v = VIDEOS[id];
      if (u.pathname.endsWith('/videos')) {
        if (!v) return Response.json({ items: [] });
        return Response.json({ items: [{ id, snippet: { title: v.title, description: v.description || '', channelTitle: 'Sample Physics Channel', channelId: 'UCowner', liveBroadcastContent: 'none' },
          contentDetails: { duration: v.duration }, status: { privacyStatus: v.privacy, embeddable: v.embeddable !== false }, statistics: { commentCount: '200' } }] });
      }
      if (u.pathname.endsWith('/commentThreads')) {
        if (v?.comments === 'off') return Response.json({ error: { errors: [{ reason: 'commentsDisabled' }] } }, { status: 403 });
        const texts = v?.comments === 'few' ? ['Great lecture, very clear and helpful', 'Thanks a lot for this revision', 'first'] : MANY_COMMENTS;
        return Response.json({ items: texts.map((t, i) => ({ snippet: { topLevelComment: { snippet: { textDisplay: t, likeCount: i, authorChannelId: { value: `UC${i}` } } } } })) });
      }
    }
    if (u.hostname === 'generativelanguage.googleapis.com') {
      if (u.pathname.endsWith('/models')) return Response.json({ models: [{ name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] }] });
      const body = JSON.parse(init.body);
      log.push(body);
      const sys = body.systemInstruction.parts[0].text;
      const kind = /chapter titles/.test(sys) ? 'chapters' : /viewer comments/.test(sys) ? 'reviews' : /complete study notes/.test(sys) ? 'notes' : 'topics';
      const model = decodeURIComponent(u.pathname.split('/models/')[1] || '').split(':')[0];
      let answer = (typeof gemini[kind] === 'function' ? gemini[kind](body, model) : gemini[kind]) ?? DEFAULT_ANSWERS[kind];
      if (kind === 'notes' && answer === DEFAULT_ANSWERS.notes) answer = clipOf(answer, body.contents[0].parts[0].video_metadata);
      if (kind === 'topics' && answer === DEFAULT_ANSWERS.topics) {
        const m = body.contents[0].parts[0].video_metadata || {};
        if (m.start_offset) { const [a, b] = [parseInt(m.start_offset, 10), parseInt(m.end_offset, 10)]; answer = { topics: answer.topics.filter((t) => secs(t.start) >= a && secs(t.start) < b) }; }
      }
      if (answer instanceof Response) return answer;
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] }, finishReason: 'STOP' }] });
    }
    throw new Error(`unexpected fetch ${url}`);
  };
}

// Notes asked for one part of the video (start_offset/end_offset) cover only what falls in that part, like Gemini's would.
const secs = (t) => { const p = String(t).split(':').map(Number); return p.reduce((a, b) => a * 60 + b, 0); };
export function clipOf(notes, meta = {}) {
  if (!meta.start_offset) return notes;
  const [a, b] = [parseInt(meta.start_offset, 10), parseInt(meta.end_offset, 10)];
  const inside = (x) => { const s = secs(x.time); return s >= a && s < b; };
  return { sections: notes.sections.filter(inside), likely: notes.likely.filter(inside), practice: notes.practice.filter(inside) };
}

// Comment numbers below refer to the useful comments list (spam removed), 1-based:
// 1-12 explanation, 13-18 beginners, 19-23 audio, 24-27 superposition.
export const DEFAULT_ANSWERS = {
  // Rewrites the 5 chapters of chapters001 (intro and promotion dropped).
  chapters: { titles: ['', "Ohm's law", 'Drift velocity', 'Resistivity and temperature', ''] },
  reviews: {
    pros: [{ point: 'Clear explanation of Coulomb’s law', comments: [1, 2, 3, 4, 5] }, { point: 'Good for beginners', comments: [13, 14, 15] }, { point: 'Funny teacher', comments: [1, 2] }],
    cons: [{ point: 'Audio is low in the first 10 minutes', comments: [19, 20, 21, 22] }, { point: 'Superposition part goes too fast', comments: [24, 25, 26] }],
  },
  topics: { topics: [
    { start: '0:00', title: 'What this chapter covers' }, { start: '4:35', title: 'Electric charge and its properties' },
    { start: '12:10', title: 'Quantisation and conservation of charge' }, { start: '19:48', title: "Coulomb's law" },
    { start: '31:22', title: "Coulomb's law in vector form" }, { start: '40:05', title: 'Superposition principle' },
    { start: '51:30', title: 'Electric field and field lines' }, { start: '1:03:15', title: 'Solved JEE problem: three charges on a triangle' },
  ] },
  notes: {
    sections: [
      { title: 'Electric charge and its properties', time: '4:35',
        points: [
          'The teacher starts from everyday experience: rub a plastic comb on dry hair and it picks up small bits of paper. That pull comes from electric charge.',
          '- **Two kinds of charge:** rubbing moves electrons from one body to the other. The body that gains electrons becomes negative, the one that loses them becomes positive.',
          '- **Like and unlike charges:** like charges repel and unlike charges attract. The teacher says this rule is the base of the whole chapter.',
          '- **Charge is a scalar:** it has only size and sign, no direction, so charges simply add as numbers with their signs.',
        ],
        stressed: ['base of the whole chapter'],
        definitions: [{ term: 'Electric charge', meaning: 'The property of matter because of which it feels a force in an electric or magnetic field. Its SI unit is the coulomb (C).', time: '6:20' }],
        formulas: [], examples: [],
        tips: [{ text: 'Students often think the positive body gained protons. Only electrons move when we rub two bodies.', time: '8:45' }] },
      { title: 'Quantisation and conservation of charge', time: '12:10',
        points: [
          'Next the teacher shows that charge does not come in any amount we like. It comes in fixed packets.',
          '## Quantisation',
          '- **Packets of e:** every charge is a whole number times the charge of one electron, $e = 1.6 \\times 10^{-19}$ C.',
          '- **Why it matters:** a charge like $1.5e$ or $1.6 \\times 10^{-20}$ C can never exist, because it is not a whole number of packets.',
          '## Conservation',
          '- **Isolated system:** the total charge never changes. When we rub a comb, the charge only moves from the hair to the comb; none is made or destroyed.',
        ],
        stressed: ['fixed packets', 'none is made or destroyed'],
        definitions: [
          { term: 'Quantisation of charge', meaning: 'Charge always comes in whole packets of $e$, so $q = ne$ where $n$ is an integer.', time: '12:40' },
          { term: 'Conservation of charge', meaning: 'The total charge of an isolated system stays the same.', time: '15:40' },
        ],
        formulas: [{ formula: 'q = ne', tex: 'q = ne', symbols: [{ symbol: 'q', meaning: 'total charge on the body' }, { symbol: 'n', meaning: 'a whole number (positive or negative)' }, { symbol: 'e', meaning: 'charge of one electron, $1.6 \\times 10^{-19}$ C' }], use: 'Use it to find how many electrons were added or removed.', time: '13:05' }],
        examples: [{ problem: 'How many electrons must be removed from a body to give it a charge of $+3.2\\ \\mu C$?', steps: ['Write $q = ne$, so $n = \\frac{q}{e}$.', 'Put in the values: $n = \\frac{3.2 \\times 10^{-6}}{1.6 \\times 10^{-19}}$.', 'So $n = 2 \\times 10^{13}$ electrons.'], answer: '$2 \\times 10^{13}$ electrons removed', time: '16:30' }],
        tips: [] },
      { title: "Coulomb's law", time: '19:48',
        points: [
          "Coulomb's law tells us how strong the force between two point charges is.",
          '- **Depends on charges:** the force is directly proportional to the product of the two charges.',
          '- **Depends on distance:** the force is inversely proportional to the square of the distance between them. Double the distance and the force becomes one quarter.',
          '- **Direction:** the force acts along the line joining the two charges.',
        ],
        stressed: ['along the line joining the two charges'],
        definitions: [],
        formulas: [
          { formula: 'F = k q₁q₂ / r²', tex: 'F = \\frac{k\\,q_1 q_2}{r^2}', symbols: [{ symbol: 'k', meaning: '$\\frac{1}{4\\pi\\varepsilon_0} = 9 \\times 10^{9}\\ \\text{N m}^2\\text{C}^{-2}$' }, { symbol: 'r', meaning: 'distance between the charges, in metres' }], use: 'Only for point charges. Put the charges in coulombs.', time: '21:10' },
          { formula: 'F₁₂ = (k q₁q₂ / r²) r̂₂₁', tex: '\\vec{F}_{12} = \\frac{k\\,q_1 q_2}{r^2}\\,\\hat{r}_{21}', symbols: [], use: 'Take the unit vector from the charge that applies the force to the charge that feels it.', time: '31:22' },
        ],
        examples: [], tips: [{ text: 'Convert $\\mu C$ to C first. Most wrong answers in this chapter come from skipping this.', time: '24:10' }] },
      { title: 'Superposition principle', time: '40:05',
        points: ['When there are many charges, the force on one charge is found by adding the forces from each of the others, one at a time, as vectors.'],
        stressed: [],
        definitions: [{ term: 'Superposition principle', meaning: 'The force on one charge is the vector sum of the forces from each other charge acting alone.', time: '40:05' }],
        formulas: [{ formula: 'r₁/r₂ = √(q₁/q₂)', tex: '\\frac{r_1}{r_2} = \\sqrt{\\frac{q_1}{q_2}}', symbols: [], use: 'For a third charge to feel zero net force between two like charges.', time: '1:03:15' }],
        examples: [], tips: [] },
    ],
    likely: [
      { question: 'Where does a third charge feel zero net force between two like charges?', said: 'This comes every year in some form.', time: '1:03:15' },
      { question: 'Why can a charge never be $1.6 \\times 10^{-20}$ C?', said: 'One-mark question: it is smaller than $e$, so it breaks quantisation.', time: '14:02' },
    ],
    practice: Array.from({ length: 6 }, (_, i) => ({
      question: i === 0 ? 'Two charges $+2\\,\\mu C$ and $+8\\,\\mu C$ are 3 m apart. Where should a third charge go so the net force on it is zero?' : `Practice question ${i + 1} from the lecture?`,
      options: i === 0 ? ['1 m from the $+2\\,\\mu C$ charge', '1.5 m from either charge', '2 m from the $+2\\,\\mu C$ charge', 'Beyond the $+8\\,\\mu C$ charge'] : ['one', 'two', 'three', 'four'],
      answer: 0, explain: 'Forces balance when $\\frac{r_1}{r_2} = \\sqrt{\\frac{q_1}{q_2}} = \\frac{1}{2}$, so 3 m splits into 1 m and 2 m.', time: '1:03:15',
    })),
  },
};
