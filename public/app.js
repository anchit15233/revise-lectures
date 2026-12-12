import { parseVideoId, formatClock, currentTopicIndex } from './lib/time.js';
import { splitHighlights, basedOnText, scoreText, pdfTitle, splitMath } from './lib/format.js';
import { startTracking, track } from './lib/track.js';

startTracking();

// Maths typesetting (KaTeX, served from /vendor). Loaded only when notes or practice are shown.
let K = null;
let kLoading = null;
function needKatex() {
  if (K || kLoading) return;
  kLoading = import('/vendor/katex/katex.mjs').then((m) => { K = m.default; S.renderedNotes = ''; S.renderedPractice = ''; if (S.data?.notes) renderNotesState(); })
    .catch(() => { kLoading = null; });
}
/** One piece of maths as typeset HTML; falls back to the plain LaTeX text if KaTeX can't read it. */
function mathNode(tex, display = false) {
  const span = el('span', { class: display ? 'math display' : 'math' });
  if (!K) { span.textContent = tex; return span; }
  try { span.innerHTML = K.renderToString(tex, { displayMode: display, throwOnError: true, strict: 'ignore', trust: false, maxSize: 20, maxExpand: 200 }); }
  catch { span.textContent = tex; span.classList.add('raw'); }
  return span;
}
/** A line with $maths$ and teacher-stressed phrases: typeset maths, highlighted phrases, plain text. */
function rich(text, stressed = []) {
  return splitMath(text).flatMap((p) => (p.math ? [mathNode(p.text)]
    : splitHighlights(p.text, stressed).map((h) => (h.mark ? el('mark', { text: h.text }) : h.text))));
}

const $ = (id) => document.getElementById(id);
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) n.append(c.nodeType ? c : document.createTextNode(String(c)));
  return n;
};

const S = {
  id: '', data: null, tab: 'overview', poll: null, pollStart: 0, player: null, ready: false, pending: null,
  tick: null, practice: { i: 0, picked: [], done: false }, renderedNotes: '', renderedPractice: '',
};
const busy = (r) => r && (r.status === 'queued' || r.status === 'running');

// ---------- API
async function api(path, body) {
  const res = await fetch(path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  let data = {};
  try { data = await res.json(); } catch { /* not JSON */ }
  if (!res.ok) { const e = new Error(data.error || 'Something went wrong. Try again.'); e.status = res.status; e.code = data.code; throw e; }
  return data;
}

// ---------- Views
function show(view) {
  for (const v of ['home', 'lecture', 'problem']) $(v).hidden = v !== view;
  if (view !== 'lecture') { $('cta').hidden = true; stopPoll(); }
}

function showProblem(message, title = 'We couldn’t open this lecture') {
  $('problem-title').textContent = title;
  $('problem-text').textContent = message;
  show('problem');
  document.title = 'Studly';
}

// ---------- Home
const input = $('link');
function setFieldError(msg) {
  $('link-error').textContent = msg || '';
  $('field').classList.toggle('invalid', !!msg);
  input.setAttribute('aria-invalid', msg ? 'true' : 'false');
}
// One button inside the box: "Paste" while the box is empty (reads the clipboard and opens the lecture),
// "Open" once there is a link. Without clipboard access it is always "Open".
const canPaste = !!navigator.clipboard?.readText;
function syncGo() { $('go').textContent = canPaste && !input.value.trim() ? 'Paste' : 'Open'; }
function openFromInput() {
  const id = parseVideoId(input.value);
  if (!id) { setFieldError(input.value.trim() ? 'That’s not a YouTube link. It should look like youtu.be/… or youtube.com/watch?v=…' : 'Paste a YouTube lecture link first.'); input.focus(); return; }
  setFieldError('');
  location.hash = `v=${id}`;
}
$('link-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (canPaste && !input.value.trim()) {
    try {
      const t = (await navigator.clipboard.readText()).trim();
      if (t) { input.value = t; syncGo(); }
    } catch { /* no permission: fall through to the message */ }
  }
  openFromInput();
});
input.addEventListener('input', () => { setFieldError(''); syncGo(); });
syncGo();
for (const a of [$('back'), $('problem-back')]) a.addEventListener('click', (e) => { e.preventDefault(); history.pushState('', '', location.pathname); route(); });

// ---------- Notes reader (full screen; the address gets &notes so the phone's back button closes it)
function openReader() { if (!location.hash.includes('&notes')) location.hash = `v=${S.id}&notes`; }
function closeReader() { if (location.hash.includes('&notes')) history.back(); else showReader(false); }
function showReader(on) {
  const r = $('reader');
  if (r.hidden === !on) return;
  r.hidden = !on;
  document.body.classList.toggle('reading', on);
  if (on) { track('notes_opened', { video: S.id }); foldPlayer(true); r.querySelector('.reader-scroll').scrollTop = 0; $('reader-close').focus({ preventScroll: true }); }
}
$('reader-close').addEventListener('click', closeReader);
$('reader-dl').addEventListener('click', () => savePdf());

// ---------- Routing
function route() {
  const m = location.hash.match(/v=([A-Za-z0-9_-]{11})/);
  if (!m) { showReader(false); resetLecture(); show('home'); document.title = 'Studly: exam notes from YouTube lectures'; if (matchMedia('(pointer: fine)').matches) input.focus({ preventScroll: true }); return; }
  openLecture(m[1]).then(() => showReader(/&notes/.test(location.hash) && !!S.data?.notes?.result));
}
window.addEventListener('hashchange', route);

function resetLecture() {
  stopPoll();
  clearInterval(S.tick);
  if (S.player?.destroy) try { S.player.destroy(); } catch { /* gone */ }
  clearInterval(S.mkTick);
  $('lecture').classList.remove('player-off'); $('resume').hidden = true;
  Object.assign(S, { mkTick: null, makingSince: 0, id: '', data: null, tab: 'overview', player: null, ready: false, pending: null, practice: { i: 0, picked: [], done: false }, renderedNotes: '', renderedPractice: '', notesAsked: false });
  $('player-wrap').replaceChildren(el('div', { id: 'player' }));
}

async function openLecture(id) {
  if (S.id === id && S.data) { show('lecture'); if (!/&notes/.test(location.hash)) showReader(false); return; }
  resetLecture();
  S.id = id;
  show('lecture');
  $('v-title').textContent = 'Opening lecture…';
  $('v-meta').textContent = '';
  renderViewers(null); renderTopics(null);
  try {
    const data = await api('/api/lecture', { url: id });
    if (S.id !== id) return;
    track('link_pasted', { video: id }, `open:${id}`);
    apply(data);
    if (data.notes) selectTab(/&notes/.test(location.hash) ? 'notes' : S.tab, true);
  } catch (e) {
    if (S.id !== id) return;
    track('lecture_error', { video: id });
    showProblem(e.message);
  }
}

function apply(data) {
  S.data = data;
  const v = data.video;
  $('v-title').textContent = v.title;
  const nTopics = data.topics?.status === 'done' && data.topics.result?.length;
  $('v-meta').textContent = [v.channel, formatClock(v.duration), nTopics ? `${nTopics} topics` : ''].filter(Boolean).join(' · ');
  document.title = `${v.title} · Studly`;
  setupPlayer(v);
  renderViewers(data.reviews);
  renderTopics(data.topics);
  renderNotesState();
  if ([data.reviews, data.topics, data.notes].some(busy)) startPoll(); else stopPoll();
}

// ---------- Polling
function startPoll() {
  if (S.poll) return;
  S.pollStart = Date.now();
  const step = async () => {
    const id = S.id;
    try {
      const data = await api(`/api/status?v=${id}`);
      if (S.id !== id) return;
      apply(data);
    } catch { /* network blip: try again */ }
    if (!S.poll || S.id !== id) return;
    const waited = Date.now() - S.pollStart;
    if (waited > 20 * 60_000) { stopPoll(); return; }
    S.poll = setTimeout(step, waited > 60_000 ? 4000 : 2000);
  };
  S.poll = setTimeout(step, 1500);
}
function stopPoll() { clearTimeout(S.poll); S.poll = null; }

// ---------- Player
function setupPlayer(v) {
  if (S.playerFor === v.id) return;
  S.playerFor = v.id;
  const wrap = $('player-wrap');
  if (!v.embeddable) {
    wrap.replaceChildren(
      el('img', { class: 'thumb', src: `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`, alt: '' }),
      el('a', { class: 'no-embed', href: `https://www.youtube.com/watch?v=${v.id}`, target: '_blank', rel: 'noopener', text: 'Watch on YouTube' }),
    );
    return;
  }
  const make = () => {
    S.player = new YT.Player('player', {
      videoId: v.id, host: 'https://www.youtube-nocookie.com',
      playerVars: { playsinline: 1, rel: 0, modestbranding: 1 },
      events: { onReady: () => { S.ready = true; if (S.pending !== null) { seek(S.pending); S.pending = null; } } },
    });
    clearInterval(S.tick);
    S.tick = setInterval(markPlaying, 1000);
  };
  if (window.YT?.Player) make();
  else {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { prev?.(); make(); };
    if (!document.querySelector('script[data-yt]')) document.head.append(el('script', { src: 'https://www.youtube.com/iframe_api', 'data-yt': '1' }));
  }
}

function seek(t) {
  const v = S.data?.video;
  if (!v) return;
  if (!v.embeddable) { window.open(`https://www.youtube.com/watch?v=${v.id}&t=${t}s`, '_blank', 'noopener'); return; }
  foldPlayer(false);
  if (!S.ready) { S.pending = t; return; }
  S.player.seekTo(t, true);
  S.player.playVideo();
  markPlaying(t);
}
function timeLink(t, label, cls, fromReader) {
  return el('button', { type: 'button', class: cls ? `ts ${cls}` : 'ts', onclick: () => { if (fromReader) closeReader(); seek(t); }, text: label || `at ${formatClock(t)}` });
}

function markPlaying(forced) {
  const topics = S.data?.topics?.result;
  if (!Array.isArray(topics) || !topics.length) return;
  let time = typeof forced === 'number' ? forced : null;
  if (time === null) {
    if (!S.ready || !S.player?.getPlayerState) return;
    const st = S.player.getPlayerState();
    if (st === -1 || st === 5) return; // not started
    time = S.player.getCurrentTime();
  }
  const idx = currentTopicIndex(topics, time);
  document.querySelectorAll('#topics a').forEach((a, i) => {
    const on = i === idx;
    if (a.classList.contains('playing') === on) return;
    a.classList.toggle('playing', on);
    a.querySelector('.now')?.remove();
    if (on) a.append(el('span', { class: 'now', text: 'Now playing' }));
  });
}

// ---------- Overview
function skeleton(widths) { return widths.map((w) => el('div', { class: 'skel', 'aria-hidden': 'true' }, el('span', { style: 'width:48px' }), el('span', { style: `width:${w}px` }))); }

function retryBox(message, onRetry) {
  return el('div', { class: 'retry' }, el('p', { class: 'quiet', text: message }), el('button', { type: 'button', class: 'secondary', onclick: onRetry, text: 'Try again' }));
}
async function retryOverview() {
  try { apply(await api('/api/lecture', { url: S.id })); } catch (e) { showProblem(e.message); }
}

function renderViewers(r) {
  const body = $('viewers-body');
  const count = $('viewers-count');
  const key = JSON.stringify(r);
  if (body.dataset.key === key) return;
  body.dataset.key = key;
  count.textContent = '';
  if (!r || busy(r)) { body.replaceChildren(el('p', { class: 'quiet', text: 'Reading comments…' })); return; }
  if (r.status === 'error') { body.replaceChildren(retryBox(r.error, retryOverview)); return; }
  const res = r.result || {};
  if (res.kind === 'off') { body.replaceChildren(el('p', { class: 'quiet', text: 'Comments are turned off for this video.' })); return; }
  if (res.kind === 'few') { body.replaceChildren(el('p', { class: 'quiet', text: 'Not enough comments yet to say.' })); return; }
  count.textContent = basedOnText(res.basedOn);
  if (!res.pros.length && !res.cons.length) { body.replaceChildren(el('p', { class: 'quiet', text: 'Viewers don’t agree on anything clear yet.' })); return; }
  const side = (title, list, sign, cls) => list.length ? el('div', { class: `side ${cls}` }, el('h3', { text: title }),
    el('ul', { class: 'points' }, list.map((p) => el('li', { 'data-sign': sign, text: p.text })))) : null;
  body.replaceChildren(el('div', { class: 'viewers-grid' }, side('Pros', res.pros, '+', 'pro'), side('Cons', res.cons, '−', 'con')));
}

function renderTopics(r) {
  const list = $('topics');
  const note = $('topics-note');
  const key = JSON.stringify(r);
  if (list.dataset.key === key) return;
  list.dataset.key = key;
  note.textContent = '';
  const row = (t) => el('li', {}, el('a', { href: `https://www.youtube.com/watch?v=${S.id}&t=${t.start}s`, onclick: (e) => { e.preventDefault(); seek(t.start); } },
    el('span', { class: 't', text: formatClock(t.start) }), el('span', { class: 'n', text: t.title })));
  // Long lectures are read in parts: the topics found so far show at once, the rest as placeholders.
  if (!r || busy(r)) {
    const found = Array.isArray(r?.result) ? r.result : [];
    if (!found.length) note.textContent = 'Marking topics…';
    list.replaceChildren(...found.map(row), ...skeleton(found.length ? [210, 170] : [210, 170, 240, 190]));
    if (found.length) markPlaying();
    return;
  }
  if (r.status === 'error') { list.replaceChildren(el('li', {}, retryBox(r.error, retryOverview))); return; }
  track('topics_seen', { video: S.id }, `topics:${S.id}`);
  list.replaceChildren(...r.result.map(row));
  markPlaying();
}

// ---------- Notes state, tabs and the button
$('make-notes').addEventListener('click', async () => {
  const b = $('make-notes');
  b.disabled = true;
  S.notesAsked = true;
  track('notes_requested', { video: S.id });
  try { apply(await api('/api/notes', { v: S.id })); selectTab('notes'); }
  catch (e) { b.disabled = false; $('cta').querySelector('.meta').textContent = e.message; }
});

function renderNotesState() {
  const n = S.data?.notes;
  const topicsReady = S.data?.topics?.status === 'done';
  // Notes start on their own when a lecture opens; the tabs show once they are done or the student asks.
  const started = !!n && (n.status === 'done' || !!S.notesAsked);
  $('tabs').hidden = !started;
  $('lecture').classList.toggle('has-tabs', started);
  $('cta').hidden = started || !topicsReady;
  if (!$('cta').hidden) { $('make-notes').disabled = false; $('cta').querySelector('.meta').textContent = busy(n) ? 'Being made now' : 'Takes about a minute'; }
  if (!started) { selectTab('overview', true); return; }
  if (n.result) needKatex();
  renderNotes(n);
  renderPractice(n);
}

for (const t of ['overview', 'notes', 'practice']) $(`tab-${t}`).addEventListener('click', () => {
  selectTab(t);
  // Reading notes or practising: pause the video and fold it away (YouTube doesn't allow a tiny or hidden playing player).
  if (t === 'overview') foldPlayer(false);
  else if (S.data?.notes?.status === 'done') foldPlayer(true);
});

function foldPlayer(on) {
  const was = $('lecture').classList.contains('player-off');
  if (was === on) return;
  $('lecture').classList.toggle('player-off', on);
  $('resume').hidden = !on;
  if (!on) return;
  let t = 0;
  try { S.player?.pauseVideo?.(); t = S.ready ? Math.floor(S.player.getCurrentTime() || 0) : 0; } catch { /* player not ready */ }
  $('resume').querySelector('.r-text').textContent = t > 1 ? `Video paused at ${formatClock(t)}` : 'Video';
  $('resume').querySelector('.r-act').textContent = t > 1 ? 'Resume' : 'Show';
}
$('resume').addEventListener('click', () => {
  const resume = $('resume').querySelector('.r-act').textContent === 'Resume';
  foldPlayer(false);
  if (resume) try { S.player?.playVideo?.(); } catch { /* not ready */ }
  window.scrollTo({ top: 0, behavior: 'smooth' });
});
function selectTab(t, quiet) {
  if (S.tab === t && quiet) return;
  S.tab = t;
  for (const x of ['overview', 'notes', 'practice']) {
    $(`tab-${x}`).setAttribute('aria-selected', String(x === t));
    $(`p-${x}`).hidden = x !== t;
  }
}

function making(r) {
  if (r.status === 'error') {
    return retryBox(r.error, async () => { try { apply(await api('/api/notes', { v: S.id })); } catch (e) { alertInline(e.message); } });
  }
  if (!S.makingSince) S.makingSince = Date.now();
  startMakingTick();
  const m = makingNow();
  return el('div', { class: 'making' },
    el('h2', { text: 'Making your notes' }),
    el('p', { class: 'quiet', text: 'Keep watching. They’ll appear here when ready.' }),
    el('div', { class: 'est', role: 'progressbar', 'aria-label': 'Making your notes' }, el('div', { class: 'est-fill', style: `width:${m.pct}%` })),
    el('span', { class: 'est-time', text: m.clock }));
}
// The bar is an estimate (the server doesn't report progress): it eases towards 90% and waits there until the notes arrive.
// When the notes are made in parts, the parts already done set the bar's floor.
function makingNow() {
  const secs = Math.max(0, Math.floor((Date.now() - S.makingSince) / 1000));
  const p = S.data?.notes?.progress;
  const est = 90 * (1 - Math.exp(-secs / 70));
  const real = p?.total > 1 ? (95 * p.done) / p.total : 0;
  return { pct: Math.round(Math.min(95, Math.max(est, real))), clock: formatClock(secs) };
}
function startMakingTick() {
  if (S.mkTick) return;
  S.mkTick = setInterval(() => {
    if (!busy(S.data?.notes)) { clearInterval(S.mkTick); S.mkTick = null; S.makingSince = 0; return; }
    const m = makingNow();
    document.querySelectorAll('.est-fill').forEach((f) => { f.style.width = `${m.pct}%`; });
    document.querySelectorAll('.est-time').forEach((t) => { t.textContent = m.clock; });
  }, 1000);
}
function alertInline(msg) { $('notes-body').prepend(el('p', { class: 'field-error', text: msg })); }

function formulaBox(f) {
  return el('div', { class: 'formula' }, f.tex ? mathNode(f.tex, true) : rich(f.formula));
}

/**
 * The notes as a document, shared by the Notes tab and the PDF. `at(t)` makes the time marker
 * (a tap-to-seek link on screen, plain text in print).
 */
function notesDoc(n, at, partial = false) {
  const box = (kind, label, time, ...kids) => el('div', { class: `box ${kind}` },
    el('div', { class: 'box-top' }, el('span', { class: 'label', text: label }), time === undefined ? null : at(time)), ...kids);
  const section = (s, i) => {
    const body = [];
    let ul = null; let sub = 0;
    for (const p of s.points) {
      if (p.kind === 'li') {
        if (!ul) { ul = el('ul', { class: 'pts' }); body.push(ul); }
        ul.append(el('li', {}, p.lead ? el('strong', { text: `${p.lead}: ` }) : null, rich(p.text, p.stressed)));
        continue;
      }
      ul = null;
      if (p.kind === 'h') { sub += 1; body.push(el('h3', { class: 'sub', text: `${sub}. ${p.text}` })); }
      else body.push(el('p', { class: 'para' }, p.lead ? el('strong', { text: `${p.lead}: ` }) : null, rich(p.text, p.stressed)));
    }
    const sec = el('section', { class: 'topic', id: `sec-${i + 1}` },
      el('div', { class: 'topic-head' }, el('h2', { text: `${i + 1}. ${s.title}` }), at(s.time)),
      ...body,
      ...s.definitions.map((d) => box('def', 'Definition', d.time, el('p', {}, el('strong', {}, rich(d.term)), ': ', rich(d.meaning)))),
      ...s.formulas.map((f) => box('fml', 'Formula', f.time, formulaBox(f),
        f.symbols.length ? el('ul', { class: 'where' }, el('li', { class: 'w', text: 'where' }),
          f.symbols.map((x) => el('li', {}, mathNode(x.symbol), el('span', {}, ' = ', rich(x.meaning))))) : null,
        f.use ? el('p', {}, rich(f.use)) : null)),
      ...s.examples.map((e, k) => box('ex', s.examples.length > 1 ? `Example ${k + 1}` : 'Example', e.time,
        el('p', { class: 'problem' }, rich(e.problem)),
        e.steps.length ? el('ol', { class: 'steps' }, e.steps.map((t) => el('li', {}, rich(t)))) : null,
        e.answer ? el('p', { class: 'answer' }, el('strong', { text: 'Answer: ' }), rich(e.answer)) : null)),
      ...s.tips.map((t) => box('tip', 'Teacher’s tip', t.time, el('p', {}, rich(t.text)))),
    );
    return sec;
  };
  const allF = n.sections.flatMap((s) => s.formulas);
  const allD = n.sections.flatMap((s) => s.definitions);
  const revision = !partial && (allF.length || allD.length || n.likely.length) ? el('section', { class: 'topic revision' },
    el('div', { class: 'topic-head' }, el('h2', { text: 'Quick revision' })),
    allF.length ? [el('h3', { class: 'sub', text: 'Formulas' }), el('div', { class: 'f-sheet' }, allF.map((f) => el('div', { class: 'f-row' }, formulaBox(f), at(f.time))))] : null,
    allD.length ? [el('h3', { class: 'sub', text: 'Key terms' }), el('ul', { class: 'pts' }, allD.map((d) => el('li', {}, el('strong', {}, rich(d.term)), ': ', rich(d.meaning))))] : null,
    n.likely.length ? [el('h3', { class: 'sub', text: 'Likely in the exam' }), el('ol', { class: 'likely' }, n.likely.map((q) => el('li', {},
      el('div', { class: 'q-line' }, el('span', {}, rich(q.head)), at(q.time)), q.said ? el('p', {}, rich(q.said)) : null)))] : null) : null;
  const toc = n.sections.length > 1 ? el('nav', { class: 'toc', 'aria-label': 'Contents' }, el('div', { class: 'label', text: 'In this lecture' }),
    el('ol', {}, n.sections.map((s, i) => el('li', {}, el('a', { href: `#sec-${i + 1}`, onclick: (e) => { e.preventDefault(); document.getElementById(`sec-${i + 1}`)?.scrollIntoView({ behavior: 'smooth' }); } },
      el('span', { class: 'n', text: `${i + 1}. ${s.title}` }), el('span', { class: 'at', text: formatClock(s.time) })))),
    revision ? el('li', { class: 'rev' }, el('a', { href: '#rev', onclick: (e) => { e.preventDefault(); revision.scrollIntoView({ behavior: 'smooth' }); } }, el('span', { class: 'n', text: 'Quick revision' }))) : null)) : null;
  const more = partial ? el('p', { class: 'more-coming' }, el('span', { class: 'dot', 'aria-hidden': 'true' }), 'Making the rest of the notes…') : null;
  return [toc, ...n.sections.map(section), revision, more];
}

function renderNotes(r) {
  const key = JSON.stringify(r);
  if (S.renderedNotes === key) return;
  S.renderedNotes = key;
  const body = $('notes-body');
  const partial = busy(r) && r.result?.sections?.length > 0;
  $('reader-dl').hidden = r.status !== 'done';
  if (r.status !== 'done' && !partial) { body.replaceChildren(making(r)); return; }
  if (partial) { if (!S.makingSince) S.makingSince = Date.now(); startMakingTick(); }
  const n = r.result;
  const thumb = el('div', { class: 'pdf-thumb', 'aria-hidden': 'true' }, el('i', { class: 'h' }), el('i'), el('i'), el('i', { class: 'm' }), el('i'), el('i', { class: 'f' }), el('i', { class: 's' }));
  body.replaceChildren(
    el('div', { class: 'notes-top' },
      el('div', { class: 'pdf-card' }, thumb, el('div', { class: 'pdf-info' }, el('h2', { text: 'Exam notes' }),
        el('span', { class: 'meta', text: partial ? `${n.sections.length} topic${n.sections.length === 1 ? '' : 's'} ready · more coming`
          : `${n.sections.length} topic${n.sections.length === 1 ? '' : 's'}${n.likely.length || n.sections.some((x) => x.formulas.length) ? ' · revision sheet' : ''}` }))),
      partial ? el('div', { class: 'est', role: 'progressbar', 'aria-label': 'Making the rest of the notes' }, el('div', { class: 'est-fill', style: `width:${makingNow().pct}%` })) : null,
      el('button', { type: 'button', class: 'primary', id: 'open-notes', onclick: openReader, text: partial ? 'Start reading' : 'Open notes' })),
  );
  // The notes themselves live in the full-screen reader, laid out like the PDF. Tapping a time closes it and plays that part.
  const v = S.data.video;
  $('reader-body').replaceChildren(
    el('header', { class: 'sheet-head' }, el('h1', { text: v.title }), el('p', { class: 'meta', text: [v.channel, formatClock(v.duration)].filter(Boolean).join(' · ') })),
    el('div', { class: 'doc' }, notesDoc(n, (t) => timeLink(t, formatClock(t), null, true), partial)));
}
function savePdf() {
  if (S.data?.notes?.status !== 'done') return;
  track('pdf_downloaded', { video: S.id });
  const n = S.data.notes.result;
  const v = S.data.video;
  const today = new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  $('print').replaceChildren(
    el('header', { class: 'p-head' },
      el('div', { class: 'kicker' }, el('span', { class: 'brand', text: 'Studly' }), el('span', { text: 'Lecture notes' })),
      el('h1', { text: v.title }),
      el('p', { class: 'src', text: [v.channel, formatClock(v.duration), today].filter(Boolean).join('  ·  ') }),
      el('p', { class: 'rule-note', text: 'Only what this lecture teaches, in simple English. Times show where to rewatch each part.' })),
    el('div', { class: 'doc' }, notesDoc(n, (t) => el('span', { class: 'at', text: formatClock(t) }))),
    el('footer', { class: 'p-foot', text: `youtube.com/watch?v=${v.id}` }));
  const old = document.title;
  document.title = pdfTitle(v.title);
  const restore = () => { document.title = old; window.removeEventListener('afterprint', restore); };
  window.addEventListener('afterprint', restore);
  window.print();
  setTimeout(restore, 3000);
}

// ---------- Practice
function renderPractice(r) {
  const key = JSON.stringify(r) + JSON.stringify(S.practice);
  if (S.renderedPractice === key) return;
  S.renderedPractice = key;
  const body = $('practice-body');
  if (r.status !== 'done') { body.replaceChildren(making(r)); return; }
  const qs = r.result.practice;
  if (!qs.length) { body.replaceChildren(el('p', { class: 'quiet', style: 'padding-top:24px', text: 'This lecture doesn’t have enough in it for practice questions.' })); return; }
  const P = S.practice;
  const right = P.picked.filter((p, i) => p === qs[i]?.answer).length;
  if (P.done) {
    const missed = qs.map((q, i) => ({ q, i })).filter(({ q, i }) => P.picked[i] !== q.answer);
    const topicOf = (t) => { const ts = S.data?.topics?.result; const k = Array.isArray(ts) ? currentTopicIndex(ts, t) : -1; return k >= 0 ? ts[k].title : ''; };
    body.replaceChildren(el('div', { class: 'done-box' },
      el('h2', { text: scoreText(right, qs.length) }),
      missed.length ? [el('span', { class: 'label-sm', text: 'Rewatch these' }),
        el('div', { class: 'missed' }, missed.map(({ q }) => el('div', { class: 'miss' },
          topicOf(q.time) ? el('span', { class: 'meta', text: topicOf(q.time) }) : null,
          el('p', {}, rich(q.question)),
          timeLink(q.time, `Rewatch ${formatClock(q.time)}`, 'chip'))))]
        : el('p', { class: 'quiet', text: 'You’ve got this lecture.' }),
      el('div', { class: 'two' },
        el('button', { type: 'button', class: 'primary', onclick: () => { S.practice = { i: 0, picked: [], done: false }; renderPractice(r); }, text: 'Try again' }),
        el('button', { type: 'button', class: 'secondary', onclick: () => { selectTab('notes'); window.scrollTo({ top: 0 }); }, text: 'Back to notes' }))));
    return;
  }
  const q = qs[P.i];
  const picked = P.picked[P.i];
  const answered = picked !== undefined;
  const opts = q.options.map((o, k) => {
    let cls = 'opt';
    if (answered) cls += k === q.answer ? ' right' : k === picked ? ' wrong' : ' dim';
    return el('button', { type: 'button', class: cls, disabled: answered, onclick: () => { P.picked[P.i] = k; renderPractice(r); } },
      el('span', { class: 'badge', text: 'ABCD'[k] }), el('span', {}, rich(o)));
  });
  const last = P.i === qs.length - 1;
  body.replaceChildren(el('div', { class: 'q-wrap' },
    el('div', { class: 'q-top' }, el('span', { class: 'count', text: `${P.i + 1} of ${qs.length}` })),
    el('div', { class: 'progress' }, el('div', { style: `width:${((P.i + (answered ? 1 : 0)) / qs.length) * 100}%` })),
    el('p', { class: 'q-text' }, rich(q.question)),
    el('div', { class: 'options' }, opts),
    answered ? el('div', { class: 'explain' },
      el('span', { class: `verdict ${picked === q.answer ? 'ok' : 'no'}`, text: picked === q.answer ? 'Right.' : 'Not this one.' }),
      el('p', {}, `The answer is ${'ABCD'[q.answer]}. `, rich(q.explain)),
      timeLink(q.time, `Watch explanation ${formatClock(q.time)}`, 'chip')) : null,
    answered ? el('button', { type: 'button', class: 'primary', onclick: () => { if (last) { P.done = true; track('practice_done', { video: S.id, score: qs.filter((x, k) => P.picked[k] === x.answer).length, total: qs.length }); } else P.i += 1; renderPractice(r); window.scrollTo({ top: 0, behavior: 'smooth' }); }, text: last ? 'See my score' : 'Next question' }) : null,
  ));
}

route();
