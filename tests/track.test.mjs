import test from 'node:test';
import assert from 'node:assert/strict';
import { run as track } from '../netlify/functions/track.mjs';
import { run as exportLog } from '../netlify/functions/export.mjs';
import { _clearMemory, openStore } from '../netlify/lib/store.mjs';
import { cleanEvent, toCsv, COLUMNS } from '../netlify/lib/events.mjs';

const env = { LECTURE_STORE: 'memory', EXPORT_PASSWORD: 'correct-horse' };
const send = (body, now) => track(new Request('http://local/api/track', { method: 'POST', body: JSON.stringify(body) }), { env, now });
const base = { user: 'u83kd2abcd12', session: 's1abcdef1234', visit: 1, source: 'instagram', device: 'mobile' };
const basic = (pw) => ({ authorization: `Basic ${Buffer.from(`harry:${pw}`).toString('base64')}` });
const get = (headers = {}) => exportLog(new Request('http://local/api/export', { headers }), { env, now: Date.UTC(2026, 11, 11, 20) });

test('cleanEvent keeps known fields only and rejects junk', () => {
  assert.equal(cleanEvent({ ...base, event: 'hack' }), null);
  assert.equal(cleanEvent({ ...base, event: 'visit', user: 'Harry Sharma' }), null);
  assert.equal(cleanEvent({ ...base, event: 'practice_done', video: 'lecture0001', score: 8, total: 6 }), null);
  const e = cleanEvent({ ...base, event: 'link_pasted', video: 'lecture0001', email: 'x@y.z', source: 'Bad Source!' }, 5);
  assert.deepEqual(e, { t: 5, event: 'link_pasted', user: base.user, session: base.session, visit: 1, source: 'direct', device: 'mobile', video: 'lecture0001' });
});

test('events are stored and downloaded as CSV with the password only', async () => {
  _clearMemory();
  const store = await openStore(env);
  await store.set('video/lecture0001', { title: 'Thermodynamics L1, "basics"' });
  const t0 = Date.UTC(2026, 11, 11, 15, 32); // 9:02 PM IST
  assert.equal((await send({ ...base, event: 'visit' }, t0)).status, 204);
  await send({ ...base, event: 'link_pasted', video: 'lecture0001' }, t0 + 1000);
  await send({ ...base, event: 'practice_done', video: 'lecture0001', score: 7, total: 10 }, t0 + 8 * 60_000);
  await send({ ...base, event: 'nope' }, t0);
  assert.equal((await track(new Request('http://local/api/track', { method: 'POST', body: '{bad' }), { env })).status, 204);

  assert.equal((await get()).status, 401);
  assert.match((await get()).headers.get('www-authenticate'), /^Basic/);
  assert.equal((await get(basic('wrong'))).status, 401);
  const res = await get(basic('correct-horse'));
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-disposition'), /studly-usage-2026-12-12\.csv/);
  const lines = (await res.text()).replace(/^﻿/, '').trim().split('\r\n');
  assert.equal(lines[0], COLUMNS.join(','));
  assert.equal(lines.length, 4);
  assert.equal(lines[1], '2026-12-11T15:32:00Z,2026-12-11,21:02:00,u83kd2abcd12,s1abcdef1234,1,visit,,,instagram,,,mobile');
  assert.equal(lines[2], '2026-12-11T15:32:01Z,2026-12-11,21:02:01,u83kd2abcd12,s1abcdef1234,1,link_pasted,lecture0001,"Thermodynamics L1, ""basics""",instagram,,,mobile');
  assert.match(lines[3], /,practice_done,lecture0001,.*,instagram,7,10,mobile$/);
});

test('export refuses when no password is set', async () => {
  const res = await exportLog(new Request('http://local/api/export'), { env: { LECTURE_STORE: 'memory' } });
  assert.equal(res.status, 503);
});

test('titles that look like formulas cannot run in Excel', () => {
  const csv = toCsv([{ t: 0, event: 'link_pasted', user: 'a', session: 'b', visit: 1, source: 'direct', device: '', video: 'lecture0001' }], { lecture0001: '=HYPERLINK("x")' });
  assert.match(csv, /,"'=HYPERLINK\(""x""\)",/);
});
