// Fake YouTube Data API and Gemini, for tests and the end-to-end run. Records every Gemini request.
export const VIDEOS = {
  lecture0001: { duration: 'PT1H12M40S', privacy: 'public', title: "Electric Field and Coulomb's Law | Class 12 Physics", comments: 'many' },
  fewcomments: { duration: 'PT20M', privacy: 'public', title: 'Short revision', comments: 'few' },
  commentsOff: { duration: 'PT20M', privacy: 'public', title: 'Comments off', comments: 'off' },
  privateVid1: { duration: 'PT20M', privacy: 'unlisted', title: 'Hidden' },
  tooLongVid1: { duration: 'PT3H0M1S', privacy: 'public', title: 'Marathon' },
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
        return Response.json({ items: [{ id, snippet: { title: v.title, channelTitle: 'Sample Physics Channel', channelId: 'UCowner', liveBroadcastContent: 'none' },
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
      const kind = /viewer comments/.test(sys) ? 'reviews' : /exam revision notes/.test(sys) ? 'notes' : 'topics';
      const model = decodeURIComponent(u.pathname.split('/models/')[1] || '').split(':')[0];
      const answer = (typeof gemini[kind] === 'function' ? gemini[kind](body, model) : gemini[kind]) ?? DEFAULT_ANSWERS[kind];
      if (answer instanceof Response) return answer;
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] }, finishReason: 'STOP' }] });
    }
    throw new Error(`unexpected fetch ${url}`);
  };
}

// Comment numbers below refer to the useful comments list (spam removed), 1-based:
// 1-12 explanation, 13-18 beginners, 19-23 audio, 24-27 superposition.
export const DEFAULT_ANSWERS = {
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
    formulas: [
      { formula: 'F = k q₁q₂ / r²', tex: 'F = \\frac{k\\,q_1 q_2}{r^2}', said: 'Here $k = \\frac{1}{4\\pi\\varepsilon_0} = 9 \\times 10^{9}\\ \\text{N m}^2\\text{C}^{-2}$. The force acts along the line joining the two charges.', stressed: ['along the line joining the two charges'], time: '19:48' },
      { formula: 'F₁₂ = (k q₁q₂ / r²) r̂₂₁', tex: '\\vec{F}_{12} = \\frac{k\\,q_1 q_2}{r^2}\\,\\hat{r}_{21}', said: 'Take the unit vector from the charge that applies the force to the charge that feels it.', stressed: ['from the charge that applies the force'], time: '31:22' },
      { formula: 'E = F / q₀', tex: '\\vec{E} = \\frac{\\vec{F}}{q_0}', said: 'The test charge $q_0$ must be small enough not to disturb the source charge.', stressed: ['small enough not to disturb'], time: '51:30' },
      { formula: 'r₁/r₂ = √(q₁/q₂)', tex: '\\frac{r_1}{r_2} = \\sqrt{\\frac{q_1}{q_2}}', said: 'For a third charge to feel zero net force between two like charges, use this ratio of distances.', stressed: [], time: '1:03:15' },
    ],
    definitions: [
      { term: 'Quantisation of charge', said: 'Charge always comes in whole packets of $e$: $q = ne$, where $n$ is an integer. Never $1.5e$.', stressed: ['whole packets'], time: '12:10' },
      { term: 'Conservation of charge', said: 'The total charge of an isolated system never changes. Charge only moves from one body to another.', stressed: ['never changes'], time: '15:40' },
      { term: 'Superposition principle', said: 'The force on one charge is the vector sum of the forces from each other charge acting alone.', stressed: ['vector sum'], time: '40:05' },
    ],
    likely: [
      { question: 'Where does a third charge feel zero net force between two like charges?', said: 'This comes every year in some form.', stressed: ['every year'], time: '1:03:15' },
      { question: 'Why can a charge never be $1.6 \\times 10^{-20}$ C?', said: 'One-mark question: it is smaller than $e$, so it breaks quantisation.', stressed: [], time: '14:02' },
    ],
    practice: Array.from({ length: 6 }, (_, i) => ({
      question: i === 0 ? 'Two charges $+2\\,\\mu C$ and $+8\\,\\mu C$ are 3 m apart. Where should a third charge go so the net force on it is zero?' : `Practice question ${i + 1} from the lecture?`,
      options: i === 0 ? ['1 m from the $+2\\,\\mu C$ charge', '1.5 m from either charge', '2 m from the $+2\\,\\mu C$ charge', 'Beyond the $+8\\,\\mu C$ charge'] : ['one', 'two', 'three', 'four'],
      answer: 0, explain: 'Forces balance when $\\frac{r_1}{r_2} = \\sqrt{\\frac{q_1}{q_2}} = \\frac{1}{2}$, so 3 m splits into 1 m and 2 m.', time: '1:03:15',
    })),
  },
};
