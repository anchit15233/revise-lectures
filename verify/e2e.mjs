// End-to-end: real Chrome at phone size against the local server, with YouTube and Gemini faked.
// Saves screenshots to docs/screenshots and fails on any console error.
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { start } from '../tools/dev-server.mjs';
import { makeFetch } from './mock-upstream.mjs';

const env = { ...process.env, LECTURE_STORE: 'memory', YOUTUBE_API_KEY: 'yt-test-key', GEMINI_API_KEY: 'g', DAILY_LIMIT: '0', EXPORT_PASSWORD: 'test-password' };
const upstream = makeFetch({});
const delayed = async (url, init) => {
  const u = String(url);
  // Notes come in parts; later parts take longer, so the first ones can be read while the rest are made.
  if (u.includes('generativelanguage') && init?.body && /complete study notes/.test(init.body)) {
    const off = parseInt(JSON.parse(init.body).contents[0].parts[0].video_metadata.start_offset || '0', 10);
    await new Promise((r) => setTimeout(r, 8000 + off * 1.5)); // notes start on open, so they take longer than topics here
  }
  // Topics come in parts too; later parts later, so the list fills in from the top.
  if (u.includes('generativelanguage') && init?.body && /List the topics/.test(init.body)) {
    const off = parseInt(JSON.parse(init.body).contents[0].parts[0].video_metadata.start_offset || '0', 10);
    await new Promise((r) => setTimeout(r, 2500 + off * 0.8));
  }
  return upstream(url, init);
};
const server = await start({ port: 0, fetchImpl: delayed, env });
const base = `http://localhost:${server.address().port}`;
const shots = new URL('../docs/screenshots/', import.meta.url).pathname;
mkdirSync(shots, { recursive: true });

// A stand-in for the YouTube player that records seeks.
const FAKE_YT = `window.__seeks=[];window.YT={Player:function(id,o){var el=document.getElementById(id);var f=document.createElement('div');
f.style.cssText='width:100%;height:100%;background:#222;color:#aaa;display:flex;align-items:center;justify-content:center;font:13px sans-serif';f.textContent='YouTube player (test stand-in)';el.replaceWith(f);
var t=0;this.seekTo=function(s){t=s;window.__seeks.push(s)};this.playVideo=function(){};this.getPlayerState=function(){return window.__seeks.length?1:-1};this.getCurrentTime=function(){return t};this.destroy=function(){};
var self=this;setTimeout(function(){o.events.onReady({target:self})},50)}};setTimeout(function(){window.onYouTubeIframeAPIReady&&window.onYouTubeIframeAPIReady()},0);`;

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const errors = [];
async function newPage(opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, ...opts });
  const page = await ctx.newPage();
  // 422 is the expected answer for the private-video case, logged by the browser as a failed request.
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 422/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.route('https://www.youtube.com/iframe_api', (r) => r.fulfill({ contentType: 'text/javascript', body: FAKE_YT }));
  await page.route(/i\.ytimg\.com/, (r) => r.fulfill({ contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64') }));
  return page;
}
const shot = (page, name, full = false) => page.screenshot({ path: `${shots}${name}.png`, fullPage: full });
let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks++; };

// ---- Main flow
const page = await newPage();
await page.goto(`${base}/?src=instagram`);
ok(!(await page.evaluate(() => location.search)), 'source tag removed from the address');
await page.waitForTimeout(1800);
await shot(page, '01-home');
ok((await page.getAttribute('meta[property="og:image"]', 'content')).endsWith('/og.jpg'), 'share preview image');
ok((await page.textContent('#go')) === 'Paste', 'one button: Paste while empty');
await page.fill('#link', 'x'); ok((await page.textContent('#go')) === 'Open', 'Open once there is text'); await page.fill('#link', '');
await page.click('#go');
await page.waitForFunction(() => document.querySelector('#link-error').textContent.length > 0);
ok((await page.textContent('#link-error')).includes('Paste a YouTube'), 'empty link error');
await page.fill('#link', 'instagram.com/reel/abc');
await page.click('#go');
ok((await page.textContent('#link-error')).includes('not a YouTube link'), 'wrong link error');
await shot(page, '02-home-wrong-link');
await page.fill('#link', 'https://youtu.be/lecture0001?si=share');
await page.click('#go');
await page.waitForSelector('#lecture:not([hidden])');
await page.waitForFunction(() => document.querySelector('#topics-note').textContent.includes('Marking'));
await page.waitForFunction(() => document.querySelectorAll('.points li').length > 0);
await shot(page, '03-first-look-arriving');
await page.waitForFunction(() => document.querySelectorAll('#topics a').length > 0 && document.querySelectorAll('#topics a').length < 8);
ok((await page.locator('#topics .skel').count()) > 0, 'topics fill in from the top, placeholders below');
await shot(page, '03b-topics-arriving');
ok(await page.isHidden('#cta'), 'no notes button before topics are ready');
await page.waitForFunction(() => document.querySelectorAll('#topics a').length === 8);
ok((await page.textContent('#viewers-count')) === 'Based on 27 comments', 'based-on count');
ok((await page.locator('.points li').allTextContents()).join('|') === 'Clear explanation of Coulomb’s law|Good for beginners|Audio is low in the first 10 minutes|Superposition part goes too fast', 'pros and cons shown');
ok(await page.isVisible('#cta'), 'notes button appears with topics');
ok((await page.textContent('#cta .meta')) === 'Being made now', 'notes already started when the lecture opened');
await page.waitForTimeout(400);
ok(await page.isHidden('#tabs'), 'no tabs before notes');
await shot(page, '04-overview');
await page.locator('#topics a').nth(3).click();
await page.waitForFunction(() => window.__seeks.includes(1188));
await page.waitForSelector('#topics a.playing');
ok((await page.textContent('#topics a.playing')).includes("Coulomb's law"), 'tapped topic is marked as playing');
await shot(page, '05-overview-playing', true);

await page.click('#make-notes');
await page.waitForSelector('#tabs:not([hidden])');
ok(await page.isVisible('.making'), 'notes in progress shown');
ok(await page.isHidden('#cta'), 'button gone once notes start');
await page.waitForTimeout(500);
await shot(page, '06-notes-making');
await page.waitForSelector('#open-notes', { timeout: 25000 });
ok((await page.textContent('#open-notes')) === 'Start reading', 'first parts readable while the rest are made');
ok((await page.textContent('.pdf-info .meta')).includes('ready'), 'shows how much is ready');
await page.waitForTimeout(300);
await shot(page, '06b-notes-partial');
await page.click('#open-notes');
await page.waitForSelector('#reader:not([hidden])');
ok(await page.isVisible('#reader .more-coming'), 'reader says the rest is coming');
ok(await page.isHidden('#reader-dl'), 'no download until all notes are ready');
await page.waitForTimeout(300);
await shot(page, '08b-notes-reader-partial');
await page.click('#reader-close');
await page.waitForSelector('#reader', { state: 'hidden' });
await page.waitForFunction(() => document.querySelector('#open-notes')?.textContent === 'Open notes', null, { timeout: 25000 });
await page.waitForTimeout(400);
await shot(page, '07-notes');
ok(await page.isHidden('#reader'), 'notes tab: just the PDF card and Open notes');
await page.click('#open-notes');
await page.waitForSelector('#reader:not([hidden])');
ok((await page.evaluate(() => location.hash)).endsWith('&notes'), 'reader has its own address so back closes it');
ok((await page.locator('.topic h2').allTextContents()).join('|') === "1. Electric charge and its properties|2. Quantisation and conservation of charge|3. Coulomb's law|4. Superposition principle|Quick revision", 'topic sections in lecture order, then revision');
ok((await page.locator('#reader .toc li').count()) === 5, 'contents list in the reader');
ok((await page.locator('#reader h3.sub').allTextContents()).join('|') === '1. Quantisation|2. Conservation|Formulas|Key terms|Likely in the exam', 'numbered sub-headings');
ok((await page.locator('#reader .pts li strong').count()) >= 9, 'bold lead-ins');
ok((await page.locator('#reader .box.ex .steps li').count()) === 3, 'worked example steps');
ok((await page.locator('#reader .box.tip').count()) === 2, 'teacher tips');
ok((await page.locator('#reader mark').count()) === 4, 'teacher-stressed highlights');
await page.waitForSelector('#reader .formula .katex-display');
ok((await page.locator('#reader .formula .katex-display').count()) === 8, 'formulas typeset (sections + revision sheet)');
ok((await page.locator('#reader .math.raw').count()) === 0, 'no maths fell back to plain text');
ok((await page.locator('#reader p .katex').count()) >= 5, 'inline maths typeset');
await page.waitForTimeout(300);
await shot(page, '08-notes-reader');
await page.locator('#reader .topic .ts').first().click();
ok((await page.evaluate(() => window.__seeks.at(-1))) === 275, 'note time link seeks');
await page.waitForSelector('#reader', { state: 'hidden' });
ok(true, 'time link closes the reader');
await page.click('#open-notes');
await page.waitForSelector('#reader:not([hidden])');
await page.goBack();
await page.waitForSelector('#reader', { state: 'hidden' });
ok(await page.isVisible('#open-notes'), 'back button closes the reader');
await page.click('#open-notes');
await page.waitForSelector('#reader:not([hidden])');
await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; window.__printTitle = document.title; window.__printHtml = document.getElementById('print').innerText; }; });
await page.click('#reader-dl');
ok((await page.evaluate(() => window.__printed)) === 1, 'Download in the reader opens print');
ok((await page.evaluate(() => window.__printTitle)).endsWith('- exam notes'), 'PDF file name');
ok((await page.locator('#print .formula .katex-display').count()) === 8, 'PDF has the typeset formulas');
await page.emulateMedia({ media: 'print' });
await page.pdf({ path: new URL('../docs/sample-notes.pdf', import.meta.url).pathname, format: 'A4', preferCSSPageSize: true, printBackground: true });
await page.emulateMedia({ media: 'screen' });

await page.click('#reader-close');
await page.waitForSelector('#reader', { state: 'hidden' });
await page.click('#tab-practice');
await page.waitForSelector('.opt');
ok(await page.isVisible('#resume'), 'video folds away with a resume bar on practice');
ok(await page.isHidden('#player-wrap iframe, #player-wrap > div') || (await page.evaluate(() => document.getElementById('player-wrap').offsetHeight)) === 0, 'player folded');
await shot(page, '09-practice-question', true);
await page.locator('.opt').nth(2).click();
ok(await page.isVisible('.opt.wrong'), 'wrong pick marked');
ok(await page.isVisible('.opt.right'), 'right answer revealed');
ok((await page.textContent('.explain .verdict')) === 'Not this one.', 'verdict');
await page.waitForTimeout(400);
await shot(page, '10-practice-answered', true);
for (let i = 0; i < 6; i++) {
  if (i > 0) await page.locator('.opt').first().click();
  await page.click('.q-wrap .primary');
}
ok((await page.textContent('.done-box h2')) === '5 of 6 right.', 'score');
ok((await page.locator('.miss').count()) === 1, 'only the missed question listed to rewatch');
await shot(page, '11-practice-score', true);

await page.click('#resume');
ok(await page.isHidden('#resume'), 'resume brings the video back');
ok((await page.evaluate(() => document.getElementById('player-wrap').offsetHeight)) > 100, 'player shown again');

// Reload keeps the lecture (link in the address bar) and reuses results.
await page.reload();
await page.waitForSelector('#tabs:not([hidden])');
ok((await page.locator('#topics a').count()) === 8, 'reload restores the lecture');

// ---- Problems
const p2 = await newPage();
await p2.goto(`${base}/#v=privateVid1`);
await p2.waitForSelector('#problem:not([hidden])');
ok((await p2.textContent('#problem-text')).includes('private or unlisted'), 'private video message');
await shot(p2, '12-problem-private');
await p2.goto(`${base}/#v=fewcomments`);
await p2.waitForFunction(() => document.querySelector('#viewers-body').textContent.includes('Not enough comments'));
ok(true, 'few comments message');
await p2.waitForFunction(() => document.querySelectorAll('#topics a').length > 0);
await shot(p2, '13-few-comments');
await p2.goto(`${base}/#v=noEmbedVid1`);
await p2.waitForSelector('.no-embed');
ok(true, 'no-embed fallback');

// ---- A lecture with YouTube chapters: topics from them, in clear English, without reading the video
const started = Date.now();
await p2.goto(`${base}/#v=chapters001`);
await p2.waitForFunction(() => document.querySelectorAll('#topics a').length === 3);
ok(Date.now() - started < 2500, 'chapter topics arrive before any video part could');
ok((await p2.locator('#topics a .n').allTextContents()).join('|') === "Ohm's law|Drift velocity|Resistivity and temperature", 'chapter titles rewritten, intro and promotion dropped');

// ---- Desktop look
const p3 = await newPage({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 });
await p3.goto(`${base}/#v=lecture0001`);
await p3.waitForFunction(() => document.querySelectorAll('#topics a').length === 8);
await shot(p3, '14-desktop');

// ---- Usage log: the first phone came from Instagram and went through every step; the download needs the password.
await new Promise((r) => setTimeout(r, 300));
ok((await fetch(`${base}/api/export`)).status === 401, 'usage log needs the password');
const csv = await (await fetch(`${base}/api/export`, { headers: { authorization: `Basic ${Buffer.from('me:test-password').toString('base64')}` } })).text();
const rows = csv.replace(/^\uFEFF/, '').trim().split('\r\n').map((l) => l.split(','));
const first = rows.filter((r) => r[9] === 'instagram');
const steps = first.map((r) => r[6]);
for (const e of ['visit', 'link_pasted', 'topics_seen', 'notes_requested', 'notes_opened', 'pdf_downloaded', 'practice_done']) ok(steps.includes(e), `logged ${e}`);
ok(steps.filter((e) => e === 'link_pasted').length === 1, 'reload does not log the same lecture twice');
ok(first.find((r) => r[6] === 'practice_done').slice(10, 12).join('/') === '5/6', 'practice score logged');
ok(new Set(first.map((r) => r[3])).size === 1, 'one anonymous id for the phone');
ok(rows.some((r) => r[6] === 'lecture_error' && r[9] === 'direct'), 'failed lecture logged, other phone counted as direct');
console.log(csv.split('\r\n').slice(0, 12).join('\n'));

await browser.close();
server.close();
assert.deepEqual(errors, [], `console errors: ${errors.join('\n')}`);
console.log(`e2e: ${checks} checks passed, 0 console errors`);
process.exit(0);
