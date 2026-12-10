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
      { formula: 'F = k·q₁q₂ / r²', said: 'k is 1/4πε₀, 9 × 10⁹. Force acts along the line joining the two charges.', stressed: ['along the line joining the two charges'], time: '19:48' },
      { formula: 'E = F / q₀', said: 'Test charge must be small enough not to disturb the source charge.', stressed: ['small enough not to disturb'], time: '51:30' },
    ],
    definitions: [{ term: 'Quantisation of charge', said: 'Charge comes in whole packets of e: q = ne. Never 1.5e.', stressed: ['Never 1.5e'], time: '12:10' }],
    likely: [{ question: 'Where does a third charge feel zero net force between two like charges?', said: 'This comes every year in some form.', stressed: [], time: '1:03:15' }],
    practice: Array.from({ length: 6 }, (_, i) => ({
      question: i === 0 ? 'Two charges +2 μC and +8 μC are 3 m apart. Where should a third charge go so the net force on it is zero?' : `Practice question ${i + 1} from the lecture?`,
      options: i === 0 ? ['1 m from the +2 μC charge', '1.5 m from either charge', '2 m from the +2 μC charge', 'Beyond the +8 μC charge'] : ['one', 'two', 'three', 'four'],
      answer: 0, explain: 'Forces balance when r₁/r₂ = √(q₁/q₂) = 1/2.', time: '1:03:15',
    })),
  },
};
