import test from 'node:test';
import assert from 'node:assert/strict';
import { checkTopics, checkHighlights, checkQuestion, checkNotes, framesPerSecond, timeIn } from '../netlify/lib/checks.mjs';
import { splitHighlights, scoreText, pdfTitle, basedOnText, splitMath, stripMath } from '../public/lib/format.js';

test('timeIn rejects times past the end', () => {
  assert.equal(timeIn('1:00', 100), 60);
  assert.equal(timeIn('2:00', 100), null);
  assert.equal(timeIn('x', 100), null);
});

test('checkTopics sorts, drops bad rows and merges near-duplicates', () => {
  const t = checkTopics({ topics: [
    { start: '19:48', title: "Coulomb's law" }, { start: '0:00', title: 'What this chapter covers' },
    { start: '19:52', title: 'Coulomb law again' },  // 4 s after the previous: merged away
    { start: '99:00', title: 'Past the end' },       // video is 4360 s: dropped
    { start: '4:35', title: '' },                    // no title: dropped
    { start: 'soon', title: 'No time' },
  ] }, 4360);
  assert.deepEqual(t, [{ start: 0, title: 'What this chapter covers' }, { start: 1188, title: "Coulomb's law" }]);
  assert.deepEqual(checkTopics({}, 100), []);
});

test('checkHighlights: only exact phrases from the line, max 2, no overlaps, not the whole line', () => {
  const line = 'Force acts along the line joining the two charges';
  assert.deepEqual(checkHighlights(line, ['along the line', 'joining the two', 'two charges', 'gravity', line]), ['along the line', 'joining the two']);
  assert.deepEqual(checkHighlights(line, ['gravity', 'joining the two', 'two charges', 'along the line']), ['along the line', 'joining the two']); // overlap with 'joining the two' drops 'two charges'
  assert.deepEqual(checkHighlights(line, ['ALONG THE LINE']), ['along the line']); // keeps the line's own casing
  assert.deepEqual(checkHighlights(line, ['on']), []); // too short
});

test('checkQuestion needs 4 distinct options, a valid answer and a time', () => {
  const ok = { question: 'Q?', options: ['a', 'b', 'c', 'd'], answer: 2, explain: 'because', time: '1:00' };
  assert.deepEqual(checkQuestion(ok, 100), { question: 'Q?', options: ['a', 'b', 'c', 'd'], answer: 2, explain: 'because', time: 60 });
  assert.equal(checkQuestion({ ...ok, options: ['a', 'b', 'c'] }, 100), null);
  assert.equal(checkQuestion({ ...ok, options: ['a', 'b', 'c', 'A'] }, 100), null);
  assert.equal(checkQuestion({ ...ok, answer: 4 }, 100), null);
  assert.equal(checkQuestion({ ...ok, answer: '1' }, 100).answer, 1);
  assert.equal(checkQuestion({ ...ok, time: '3:00' }, 100), null);
});

test('checkNotes keeps empty sections empty, caps practice at 10 and drops repeats', () => {
  const q = (i) => ({ question: `Q${i}?`, options: ['a', 'b', 'c', 'd'], answer: 0, explain: '', time: '0:30' });
  const n = checkNotes({ formulas: [{ formula: 'E = F/q₀', said: 'test charge must be small', stressed: ['must be small'], time: '0:10' }],
    practice: [...Array.from({ length: 12 }, (_, i) => q(i)), q(0)] }, 100);
  assert.equal(n.formulas.length, 1);
  assert.deepEqual(n.formulas[0], { head: 'E = F/q₀', said: 'test charge must be small', time: 10, stressed: ['must be small'] });
  assert.deepEqual(n.definitions, []);
  assert.equal(n.practice.length, 10);
});

test('framesPerSecond fits the token budget', () => {
  assert.equal(framesPerSecond(3600, 'topics'), 0.05);
  // 1 hour: (300000/3600 - 32)/66 = 0.778 → 0.78
  assert.equal(framesPerSecond(3600, 'notes'), 0.78);
  // 10 min: (500 - 32)/66 = 7.1 → capped at 1
  assert.equal(framesPerSecond(600, 'notes'), 1);
  // 3 hours: (27.8 - 32)/66 < 0 → floor 0.05
  assert.equal(framesPerSecond(10800, 'notes'), 0.05);
});

test('format helpers', () => {
  assert.deepEqual(splitHighlights('Force acts along the line', ['along the line']), [{ text: 'Force acts ', mark: false }, { text: 'along the line', mark: true }]);
  assert.deepEqual(splitHighlights('abc', []), [{ text: 'abc', mark: false }]);
  const parts = splitHighlights('Never 1.5e, only ne', ['never 1.5e', 'ne']);
  assert.equal(parts.map((p) => p.text).join(''), 'Never 1.5e, only ne');
  assert.equal(scoreText(8, 8), 'All 8 right.');
  assert.equal(scoreText(5, 8), '5 of 8 right.');
  assert.equal(pdfTitle('Electric Field | Class 12: JEE'), 'Electric Field Class 12 JEE - exam notes');
  assert.equal(basedOnText(1), 'from 1 comment');
});

test('splitMath finds $…$ maths and leaves the rest as text', () => {
  assert.deepEqual(splitMath('so $q = ne$ always'), [{ text: 'so ', math: false }, { text: 'q = ne', math: true }, { text: ' always', math: false }]);
  assert.deepEqual(splitMath('$x$'), [{ text: 'x', math: true }]);
  assert.deepEqual(splitMath('no maths'), [{ text: 'no maths', math: false }]);
  assert.deepEqual(splitMath('a $ $ b'), [{ text: 'a $ $ b', math: false }]);   // nothing inside
  assert.deepEqual(splitMath('costs $5'), [{ text: 'costs $5', math: false }]);   // no partner
  assert.equal(stripMath('Never $1.5e$.'), 'Never 1.5e.');
});

test('formula LaTeX is kept, with stray dollar signs removed', () => {
  const n = checkNotes({ formulas: [{ formula: 'E = F/q0', tex: '$\\vec{E} = \\frac{F}{q_0}$', said: 'x', time: '0:10' }, { formula: 'a = b', said: 'y', time: '0:20' }] }, 100);
  assert.equal(n.formulas[0].tex, '\\vec{E} = \\frac{F}{q_0}');
  assert.equal(n.formulas[1].tex, undefined);
});
