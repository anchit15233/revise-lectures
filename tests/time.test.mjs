import test from 'node:test';
import assert from 'node:assert/strict';
import { parseVideoId, parseIsoDuration, parseClock, formatClock, currentTopicIndex } from '../public/lib/time.js';

test('parseVideoId finds the id in every link shape students paste', () => {
  const id = 'dQw4w9WgXcQ';
  for (const s of [
    id, `https://www.youtube.com/watch?v=${id}`, `youtube.com/watch?v=${id}&t=120s`, `https://m.youtube.com/watch?feature=share&v=${id}`,
    `https://youtu.be/${id}`, `youtu.be/${id}?si=abc123`, `https://www.youtube.com/shorts/${id}`, `https://www.youtube.com/live/${id}?feature=share`,
    `https://www.youtube.com/embed/${id}`, `  https://youtu.be/${id}  `, `https://www.youtube-nocookie.com/embed/${id}`,
  ]) assert.equal(parseVideoId(s), id, s);
});

test('parseVideoId rejects things that are not one YouTube video', () => {
  for (const s of ['', 'hello', 'https://instagram.com/reel/abc', 'https://www.youtube.com/@channel', 'https://www.youtube.com/playlist?list=PL123',
    'https://youtu.be/short', 'https://evil.com/watch?v=dQw4w9WgXcQ', 'https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ', 'dQw4w9WgXc!'])
    assert.equal(parseVideoId(s), '', s);
});

test('parseIsoDuration', () => {
  assert.equal(parseIsoDuration('PT1H12M40S'), 4360); // 3600 + 720 + 40
  assert.equal(parseIsoDuration('PT59S'), 59);
  assert.equal(parseIsoDuration('PT3H'), 10800);
  assert.equal(parseIsoDuration('P1DT2H'), 93600);    // 86400 + 7200
  assert.equal(parseIsoDuration('PT0S'), 0);
  assert.equal(parseIsoDuration('PT'), null);
  assert.equal(parseIsoDuration('1:00'), null);
});

test('parseClock reads the time formats the AI writes', () => {
  assert.equal(parseClock('4:35'), 275);         // 4*60+35
  assert.equal(parseClock('01:03:15'), 3795);    // 3600+180+15
  assert.equal(parseClock('1:03:15'), 3795);
  assert.equal(parseClock('75'), 75);
  assert.equal(parseClock(95.7), 95);
  assert.equal(parseClock('1h3m15s'), 3795);
  assert.equal(parseClock('12m'), 720);
  assert.equal(parseClock('0:00'), 0);
  assert.equal(parseClock('4:75'), null);        // seconds can't be 75
  assert.equal(parseClock('1:60:00'), null);
  assert.equal(parseClock(''), null);
  assert.equal(parseClock('soon'), null);
  assert.equal(parseClock(-5), null);
});

test('formatClock matches YouTube', () => {
  assert.equal(formatClock(0), '0:00');
  assert.equal(formatClock(95), '1:35');
  assert.equal(formatClock(3795), '1:03:15');
  assert.equal(formatClock(36000), '10:00:00');
});

test('currentTopicIndex', () => {
  const t = [{ start: 0 }, { start: 100 }, { start: 300 }];
  assert.equal(currentTopicIndex(t, 50), 0);
  assert.equal(currentTopicIndex(t, 100), 1);
  assert.equal(currentTopicIndex(t, 9999), 2);
  assert.equal(currentTopicIndex([{ start: 30 }], 10), -1);
});
