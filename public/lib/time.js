// Pure helpers shared by the browser and the server functions. No DOM, no network.

const ID_RE = /^[A-Za-z0-9_-]{11}$/;

/**
 * Finds the 11-character YouTube video id in anything a student might paste:
 * youtube.com/watch?v=ID, youtu.be/ID, m.youtube.com, /shorts/ID, /live/ID, /embed/ID,
 * with or without https://, extra parameters (&t=120s, &list=…), or the bare id itself.
 * Returns '' when it is not a YouTube video link.
 */
export function parseVideoId(input) {
  const raw = String(input || '').trim();
  if (!raw) return '';
  if (ID_RE.test(raw)) return raw;
  let url;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return '';
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  let id = '';
  if (host === 'youtu.be') {
    id = url.pathname.split('/')[1] || '';
  } else if (['youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com'].includes(host)) {
    if (url.pathname === '/watch') id = url.searchParams.get('v') || '';
    else {
      const m = url.pathname.match(/^\/(?:shorts|live|embed|v)\/([^/?#]+)/);
      id = m ? m[1] : '';
    }
  }
  return ID_RE.test(id) ? id : '';
}

/** YouTube's ISO 8601 durations ("PT1H12M40S", "P1DT2H") to seconds. Returns null if unreadable. */
export function parseIsoDuration(text) {
  const m = String(text || '').match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/);
  if (!m || text === 'P' || text === 'PT') return null;
  const [, d = 0, h = 0, min = 0, s = 0] = m;
  return Number(d) * 86400 + Number(h) * 3600 + Number(min) * 60 + Math.floor(Number(s));
}

/**
 * A clock time the AI wrote ("4:35", "01:03:15", "75", "1h3m15s", 95) to whole seconds.
 * Returns null when it is not a time. Minutes and seconds parts must be under 60 once an
 * hour or minute part comes before them, so "4:75" is rejected rather than guessed.
 */
export function parseClock(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
  const t = String(value ?? '').trim().toLowerCase();
  if (/^\d+(\.\d+)?$/.test(t)) return Math.floor(Number(t));
  let m = t.match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?(?:\.\d+)?$/);
  if (m) {
    const parts = [m[1], m[2], m[3]].filter((x) => x !== undefined).map(Number);
    if (parts.slice(1).some((p) => p >= 60)) return null;
    return parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + parts[1];
  }
  m = t.match(/^(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:(\d+)s)?$/);
  if (m && (m[1] || m[2] || m[3])) return Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0);
  return null;
}

/** Seconds to the clock students see on YouTube: 95 → "1:35", 3795 → "1:03:15". */
export function formatClock(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/** Index of the topic playing at `time` (topics sorted by start). -1 before the first one. */
export function currentTopicIndex(topics, time) {
  let idx = -1;
  for (let i = 0; i < topics.length; i++) if (topics[i].start <= time) idx = i;
  return idx;
}
