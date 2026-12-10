import test from 'node:test';
import assert from 'node:assert/strict';
import { rejectReason, usefulComments, checkReviews } from '../netlify/lib/comments.mjs';

test('rejectReason drops spam, "first", timestamps, tiny and owner comments', () => {
  assert.equal(rejectReason({ text: 'First!!' }), 'first');
  assert.equal(rejectReason({ text: '1st 🔥🔥' }), 'first');
  assert.equal(rejectReason({ text: '12:45' }), 'timestamp');
  assert.equal(rejectReason({ text: 'Join my telegram for notes' }), 'link');
  assert.equal(rejectReason({ text: 'see www.example.com now' }), 'link');
  assert.equal(rejectReason({ text: 'nice' }), 'too-short');
  assert.equal(rejectReason({ text: '🔥🔥🔥🔥 ❤️❤️' }), 'too-short');
  assert.equal(rejectReason({ text: 'wow wow wow wow' }), 'repeated');
  assert.equal(rejectReason({ text: 'Thanks everyone for watching!', authorChannelId: 'UC1' }, 'UC1'), 'channel-owner');
  assert.equal(rejectReason({ text: 'Sir aapne bahut accha samjhaya, thank you' }), '');
  assert.equal(rejectReason({ text: 'First time I understood Coulomb law properly' }), '');
  assert.equal(rejectReason({ text: 'Audio is very low at the start' }), '');
});

test('usefulComments drops copy-paste repeats and keeps order', () => {
  const out = usefulComments([
    { text: 'Best lecture on this topic ever' }, { text: 'first' }, { text: 'Best lecture on this topic ever!!' }, { text: 'Audio is too low in the beginning', likes: 4 },
  ]);
  assert.deepEqual(out.map((c) => c.text), ['Best lecture on this topic ever', 'Audio is too low in the beginning']);
  assert.equal(out[1].likes, 4);
});

test('checkReviews keeps only points backed by 3+ real, distinct comments', () => {
  const r = checkReviews({
    pros: [
      { point: 'Clear explanation', comments: [1, 2, 3, 3] },          // 3 distinct: kept
      { point: 'Good for beginners', comments: [4, 5] },               // 2: dropped
      { point: 'Great solved problems', comments: [1, 2, 99, 0, 7] }, // 99 and 0 don't exist: 3 left (1,2,7): kept
      { point: 'Fast', comments: ['6', '7', '8', '9'] },              // strings of numbers ok: 4
    ],
    cons: [{ point: 'Audio low at start.', comments: [10, 11, 12] }, { point: '', comments: [1, 2, 3] }],
  }, 20);
  assert.deepEqual(r.pros, [{ text: 'Fast', support: 4 }, { text: 'Clear explanation', support: 3 }, { text: 'Great solved problems', support: 3 }]);
  assert.deepEqual(r.cons, [{ text: 'Audio low at start', support: 3 }]);
});

test('checkReviews: at most 3, no point on both sides, no long sentences', () => {
  const many = Array.from({ length: 5 }, (_, i) => ({ point: `Point ${i}`, comments: [1, 2, 3, 4, 5].slice(0, 3 + (i % 3)) }));
  const r = checkReviews({ pros: [...many, { point: 'Pace', comments: [1, 2, 3] }], cons: [{ point: 'pace', comments: [4, 5, 6] }, { point: 'this point has far too many words to be shown on a small phone screen at all', comments: [1, 2, 3] }] }, 10);
  assert.equal(r.pros.length, 3);
  assert.ok(!r.pros.some((p) => p.text.toLowerCase() === 'pace'));
  assert.deepEqual(r.cons, []);
  assert.deepEqual(checkReviews(null, 10), { pros: [], cons: [] });
});
