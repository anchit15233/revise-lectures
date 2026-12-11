// Anonymous usage log. The device gets a random id (no name, email or phone), and each key step sends one small
// event to /api/track. Nothing is shown to the student and a failed send is ignored.
// Links can carry ?src=instagram (or reddit, whatsapp…): the first source a device arrives from is kept.
// Open the site once with ?notrack=1 to switch the log off on your own phone or laptop (?notrack=0 turns it back on).

const rid = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 12);
function get(store, k) { try { return store.getItem(k); } catch { return null; } }
function put(store, k, v) { try { store.setItem(k, v); } catch { /* private mode: fine */ } }

let ctx = null;

export function startTracking() {
  const ls = window.localStorage;
  const ss = window.sessionStorage;
  const url = new URL(location.href);
  const src = (url.searchParams.get('src') || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 24);
  const off = url.searchParams.get('notrack');
  if (off === '1') put(ls, 'studly_notrack', '1');
  if (off === '0') try { ls.removeItem('studly_notrack'); } catch { /* fine */ }
  // Keep the address clean so a link a student shares onwards doesn't carry our tag.
  if (url.searchParams.has('src') || off !== null) {
    url.searchParams.delete('src'); url.searchParams.delete('notrack');
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  }
  if (get(ls, 'studly_notrack') === '1') return;

  let user = get(ls, 'studly_uid');
  if (!user) { user = rid(); put(ls, 'studly_uid', user); }
  if (src && !get(ls, 'studly_src')) put(ls, 'studly_src', src);
  let session = get(ss, 'studly_sid');
  let visit = Number(get(ss, 'studly_visit')) || 0;
  const fresh = !session;
  if (fresh) {
    session = rid();
    visit = (Number(get(ls, 'studly_visits')) || 0) + 1;
    put(ss, 'studly_sid', session); put(ss, 'studly_visit', String(visit)); put(ls, 'studly_visits', String(visit));
  }
  ctx = { user, session, visit, source: get(ls, 'studly_src') || 'direct', device: matchMedia('(pointer: coarse)').matches ? 'mobile' : 'desktop' };
  if (fresh) track('visit');
}

/** Sends one event. `key` (optional) makes it count once per visit, e.g. topics seen for one lecture, even after a reload. */
export function track(event, extra = {}, key = '') {
  if (!ctx) return;
  if (key) {
    const seen = `studly_once_${key}`;
    if (get(window.sessionStorage, seen)) return;
    put(window.sessionStorage, seen, '1');
  }
  const body = JSON.stringify({ event, ...ctx, ...extra });
  try {
    if (navigator.sendBeacon?.('/api/track', new Blob([body], { type: 'application/json' }))) return;
  } catch { /* fall back to fetch */ }
  fetch('/api/track', { method: 'POST', body, keepalive: true, headers: { 'content-type': 'application/json' } }).catch(() => {});
}
