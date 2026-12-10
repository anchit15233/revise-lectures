// Generates many random inputs, runs the app's own functions on them, and saves both to
// verify/cases.json. oracle.py re-implements the same rules separately in Python and compares.
import { writeFileSync } from 'node:fs';
import { parseVideoId, parseIsoDuration, parseClock } from '../public/lib/time.js';
import { usefulComments, checkReviews } from '../netlify/lib/comments.mjs';
import { checkTopics, checkHighlights, checkQuestion, framesPerSecond } from '../netlify/lib/checks.mjs';

let seed = 12345;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const ID = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-';
const randId = (n = 11) => Array.from({ length: n }, () => pick([...ID])).join('');

const cases = { videoId: [], iso: [], clock: [], comments: [], reviews: [], topics: [], highlights: [], questions: [], fps: [] };

for (let i = 0; i < 400; i++) {
  const id = randId(pick([11, 11, 11, 10, 12]));
  const s = pick([
    id, `https://www.youtube.com/watch?v=${id}`, `youtube.com/watch?v=${id}&t=${int(1, 999)}s`, `https://youtu.be/${id}?si=${randId(6)}`,
    `https://m.youtube.com/watch?feature=share&v=${id}`, `https://www.youtube.com/shorts/${id}`, `https://www.youtube.com/live/${id}`,
    `https://example.com/watch?v=${id}`, `https://youtube.com.evil.net/watch?v=${id}`, `https://www.youtube.com/@${id}`, `  youtu.be/${id}  `, `ftp://youtu.be/${id}`,
  ]);
  cases.videoId.push({ in: s, app: parseVideoId(s) });
}
for (let i = 0; i < 300; i++) {
  const s = pick([`PT${int(0, 3)}H${int(0, 59)}M${int(0, 59)}S`, `PT${int(1, 200)}M`, `PT${int(0, 59)}S`, `P${int(0, 2)}DT${int(0, 23)}H`, 'PT', 'P', `${int(1, 9)}:00`, `PT${int(1, 9)}H${int(0, 59)}.5S`]);
  cases.iso.push({ in: s, app: parseIsoDuration(s) });
}
for (let i = 0; i < 500; i++) {
  const h = int(0, 3); const m = int(0, 75); const s = int(0, 75);
  const v = pick([`${m}:${String(s).padStart(2, '0')}`, `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`, String(int(0, 9999)), int(0, 9999) + rnd(),
    `${h}h${m}m${s}s`, `${m}m`, `${s}s`, '', 'soon', `${m}:${s}`, -int(1, 9), `${h}:${m}:${s}.5`]);
  cases.clock.push({ in: v, app: parseClock(v) });
}
const bits = ['Best', 'lecture', 'sir', 'audio', 'low', 'first', 'nice', '🔥', '❤️', 'thank you', 'aapne', 'bahut', 'accha', 'samjhaya', 'pace', 'fast', 'www.site.com', 'telegram', '12:30', '1st', 'wow', 'beginners', 'clear', '!!', '...', 'JEE', 'NEET'];
for (let i = 0; i < 120; i++) {
  const owner = 'UCowner';
  const list = Array.from({ length: int(0, 40) }, () => ({ text: Array.from({ length: int(0, 9) }, () => pick(bits)).join(pick([' ', ' ', ''])), likes: int(0, 50), authorChannelId: pick(['UCa', 'UCb', owner, '']) }));
  cases.comments.push({ in: list, owner, app: usefulComments(list, owner) });
}
const points = ['Clear explanation', 'Good for beginners', 'Audio low', 'Too fast', 'pace', 'Pace', 'Great problems', '', 'Very long point that has more than fourteen words in it so it must be dropped by the check', 'Helpful.'];
for (let i = 0; i < 300; i++) {
  const n = int(0, 30);
  const side = () => Array.from({ length: int(0, 6) }, () => ({ point: pick(points), comments: Array.from({ length: int(0, 7) }, () => pick([int(-1, n + 2), String(int(1, n)), 1.5])) }));
  const ans = { pros: side(), cons: side() };
  cases.reviews.push({ in: ans, n, app: checkReviews(ans, n) });
}
for (let i = 0; i < 300; i++) {
  const d = int(60, 10800);
  const ans = { topics: Array.from({ length: int(0, 14) }, () => ({ start: pick([int(0, d + 300), `${int(0, 200)}:${String(int(0, 59)).padStart(2, '0')}`, 'x', '']), title: pick(['Intro', 'Coulomb law', '', '  Field lines  ', 'Solved problem']) })) };
  cases.topics.push({ in: ans, d, app: checkTopics(ans, d) });
}
const lines = ['Force acts along the line joining the two charges', 'Never 1.5e, only whole packets of e', 'Test charge must be small enough not to disturb'];
const words = (l) => l.split(' ');
for (let i = 0; i < 300; i++) {
  const line = pick(lines);
  const w = words(line);
  const phrases = Array.from({ length: int(0, 5) }, () => { const a = int(0, w.length - 1); const b = int(a, Math.min(w.length, a + 4)); const p = w.slice(a, b + 1).join(' '); return pick([p, p.toUpperCase(), 'gravity', 'on', line]); });
  cases.highlights.push({ line, phrases, app: checkHighlights(line, phrases) });
}
for (let i = 0; i < 300; i++) {
  const d = int(60, 5000);
  const q = { question: pick(['Q?', '', 'Where?']), options: Array.from({ length: pick([3, 4, 4, 4, 5]) }, () => pick(['a', 'b', 'c', 'd', 'A', ''])), answer: pick([0, 1, 2, 3, 4, '2', -1, 1.5]), explain: 'e', time: pick([int(0, d + 100), 'x']) };
  cases.questions.push({ in: q, d, app: checkQuestion(q, d) });
}
for (let i = 0; i < 200; i++) {
  const d = int(0, 10800); const kind = pick(['topics', 'notes']);
  cases.fps.push({ d, kind, app: framesPerSecond(d, kind) });
}
writeFileSync(new URL('./cases.json', import.meta.url), JSON.stringify(cases));
console.log('cases:', Object.fromEntries(Object.entries(cases).map(([k, v]) => [k, v.length])));
