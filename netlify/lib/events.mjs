// The anonymous usage log: what students do in the app, one row per step, for funnel and retention analysis.
// No names, emails, phone numbers or IP addresses are stored: only a random id made on the student's device.

export const EVENTS = ['visit', 'link_pasted', 'lecture_error', 'topics_seen', 'notes_requested', 'notes_opened', 'pdf_downloaded', 'practice_done'];

const ID = /^[a-z0-9]{6,32}$/;
const VIDEO = /^[A-Za-z0-9_-]{11}$/;
const SOURCE = /^[a-z0-9_-]{1,24}$/;
const int = (x, max) => (Number.isInteger(x) && x >= 0 && x <= max ? x : null);

/** Checks one event sent by the browser and keeps only known fields. Returns null for anything malformed. */
export function cleanEvent(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object') return null;
  const { event, user, session } = raw;
  if (!EVENTS.includes(event) || !ID.test(user || '') || !ID.test(session || '')) return null;
  const ev = { t: now, event, user, session, visit: int(raw.visit, 100_000) || 1 };
  ev.source = SOURCE.test(raw.source || '') ? raw.source : 'direct';
  ev.device = raw.device === 'mobile' || raw.device === 'desktop' ? raw.device : '';
  if (VIDEO.test(raw.video || '')) ev.video = raw.video;
  if (event === 'practice_done') {
    const total = int(raw.total, 200);
    const score = int(raw.score, 200);
    if (total === null || score === null || score > total) return null;
    Object.assign(ev, { score, total });
  }
  return ev;
}

export function eventKey(ev, rand = Math.random().toString(36).slice(2, 10)) {
  return `events/${new Date(ev.t).toISOString().slice(0, 10)}/${ev.t}-${rand}`;
}

export const COLUMNS = ['time_utc', 'date_ist', 'time_ist', 'user_id', 'session_id', 'visit_no', 'event', 'lecture_id', 'lecture_title', 'source', 'score', 'total', 'device'];

const IST_MS = 5.5 * 3600_000;
function cell(v) {
  const s = v === undefined || v === null ? '' : String(v);
  // Quote when needed; a leading = + - @ is neutralised so Excel never runs a title as a formula.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** The whole log as CSV, oldest first. `titles` maps lecture id to title. */
export function toCsv(events, titles = {}) {
  const rows = [...events].sort((a, b) => a.t - b.t).map((e) => {
    const ist = new Date(e.t + IST_MS).toISOString();
    return [new Date(e.t).toISOString().replace(/\.\d+Z$/, 'Z'), ist.slice(0, 10), ist.slice(11, 19), e.user, e.session, e.visit, e.event,
      e.video || '', e.video ? titles[e.video] || '' : '', e.source, e.score ?? '', e.total ?? '', e.device].map(cell).join(',');
  });
  return `${[COLUMNS.join(','), ...rows].join('\r\n')}\r\n`;
}
