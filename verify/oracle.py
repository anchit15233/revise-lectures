"""Independent re-implementation of the app's rules in Python (no shared code), compared with the
app's own answers saved by gen_cases.mjs. Usage: python3 -I verify/oracle.py verify/cases.json"""
import json, re, sys, unicodedata
from urllib.parse import urlsplit, parse_qs

def is_letter(ch): return unicodedata.category(ch).startswith('L')
def is_num(ch): return unicodedata.category(ch).startswith('N')
def is_word_ch(ch): return is_letter(ch) or is_num(ch)

ID = re.compile(r'^[A-Za-z0-9_-]{11}$')
def video_id(s):
    s = s.strip()
    if not s: return ''
    if ID.match(s): return s
    if not re.match(r'^[a-z]+://', s, re.I): s = 'https://' + s
    try: p = urlsplit(s)
    except ValueError: return ''
    host = (p.hostname or '').lower()
    if host.startswith('www.'): host = host[4:]
    vid = ''
    if host == 'youtu.be': vid = p.path.split('/')[1] if len(p.path.split('/')) > 1 else ''
    elif host in ('youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com'):
        if p.path == '/watch': vid = (parse_qs(p.query).get('v') or [''])[0]
        else:
            m = re.match(r'^/(?:shorts|live|embed|v)/([^/?#]+)', p.path)
            vid = m.group(1) if m else ''
    return vid if ID.match(vid) else ''

def iso(s):
    if s in ('P', 'PT'): return None
    m = re.match(r'^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$', s)
    if not m: return None
    d, h, mi, se = (m.group(i) or '0' for i in range(1, 5))
    return int(d) * 86400 + int(h) * 3600 + int(mi) * 60 + int(float(se))

def clock(v):
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return int(v) if v >= 0 else None
    t = str(v).strip().lower()
    if re.fullmatch(r'\d+(\.\d+)?', t): return int(float(t))
    m = re.fullmatch(r'(\d+):(\d{1,2})(?::(\d{1,2}))?(?:\.\d+)?', t)
    if m:
        parts = [int(x) for x in m.groups() if x is not None]
        if any(p >= 60 for p in parts[1:]): return None
        return parts[0] * 3600 + parts[1] * 60 + parts[2] if len(parts) == 3 else parts[0] * 60 + parts[1]
    m = re.fullmatch(r'(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:(\d+)s)?', t)
    if m and any(m.groups()):
        h, mi, se = (int(x or 0) for x in m.groups())
        return h * 3600 + mi * 60 + se
    return None

def words(text):
    out, cur = [], ''
    for ch in text.lower():
        if cur:
            if is_word_ch(ch) or ch in "'’": cur += ch
            else: out.append(cur); cur = ''
        elif is_word_ch(ch): cur = ch
    if cur: out.append(cur)
    return out

LINK = re.compile(r"(https?://|www\.|\b[a-z0-9-]+\.(com|in|net|org|io|me|ly|gg)\b|t\.me/|wa\.me/|telegram|whatsapp)", re.I)
FIRST = re.compile(r'^(first|1st|frist|early|early gang|first comment|first view|first viewer|first like)\b', re.I)
def useful(comments, owner):
    seen, out = set(), []
    for c in comments:
        t = c['text'].strip()
        if not t: continue
        if owner and c.get('authorChannelId') and c['authorChannelId'] == owner: continue
        if LINK.search(t): continue
        if re.fullmatch(r'[\s\d:.,\-–]+', t): continue
        w = words(t)
        stripped = ''.join(ch for ch in t if is_word_ch(ch) or ch.isspace()).strip()
        if FIRST.match(stripped) and len(w) <= 4: continue
        if len(w) < 3: continue
        if sum(1 for ch in t if is_letter(ch)) < 8: continue
        if len(set(w)) == 1: continue
        key = ' '.join(w)
        if key in seen: continue
        seen.add(key)
        out.append({'text': re.sub(r'\s+', ' ', t)[:500], 'likes': c.get('likes') or 0})
    return out

def reviews(ans, n):
    def side(lst):
        res = []
        for p in lst or []:
            t = re.sub(r'\s+', ' ', str(p.get('point') or '')).strip()
            t = re.sub(r'[.。]+$', '', t)
            if not t or len(t.split(' ')) > 14: continue
            t = t[0].upper() + t[1:]
            ids = set()
            for x in p.get('comments') or []:
                try: f = float(x)
                except (TypeError, ValueError): continue
                if f == int(f) and 1 <= f <= n: ids.add(int(f))
            if len(ids) >= 3: res.append({'text': t, 'support': len(ids)})
        best = {}
        for p in res:
            k = p['text'].lower()
            if k not in best or best[k]['support'] < p['support']: best[k] = p
        return list(best.values())
    pros, cons = side(ans.get('pros')), side(ans.get('cons'))
    both = {p['text'].lower() for p in pros} & {c['text'].lower() for c in cons}
    pros = [p for p in pros if p['text'].lower() not in both]
    cons = [c for c in cons if c['text'].lower() not in both]
    top = lambda l: sorted(l, key=lambda p: -p['support'])[:3]
    return {'pros': top(pros), 'cons': top(cons)}

def clean(s, mx): return re.sub(r'\s+', ' ', '' if s is None else str(s)).strip()[:mx]
def time_in(v, d):
    s = clock(v)
    if s is None or (d and s > d): return None
    return s

def topics(ans, d):
    lst = []
    for t in ans.get('topics') or []:
        title, start = clean(t.get('title'), 120), time_in(t.get('start'), d)
        if title and start is not None: lst.append({'start': start, 'title': title})
    lst.sort(key=lambda t: t['start'])
    out = []
    for t in lst:
        if out and t['start'] - out[-1]['start'] < 10: continue
        out.append(t)
    return out[:20]

def highlights(line, phrases):
    low, picked = line.lower(), []
    for p in phrases:
        ph = clean(p, 120)
        if len(ph) < 3 or len(ph) >= len(line): continue
        at = low.find(ph.lower())
        if at < 0: continue
        end = at + len(ph)
        if any(at < q[1] and q[0] < end for q in picked): continue
        picked.append((at, end))
        if len(picked) == 2: break
    return [line[a:b] for a, b in sorted(picked)]

def question(q, d):
    qu = clean(q.get('question'), 600)
    opts = [clean(o, 200) for o in q.get('options') or []]
    try: a = float(q.get('answer'))
    except (TypeError, ValueError): a = None
    t = time_in(q.get('time'), d)
    if not qu or len(opts) != 4 or any(not o for o in opts): return None
    if len({o.lower() for o in opts}) != 4: return None
    if a is None or a != int(a) or not 0 <= a <= 3: return None
    if t is None: return None
    return {'question': qu, 'options': opts, 'answer': int(a), 'explain': clean(q.get('explain'), 800), 'time': t}

def fps(d, kind):
    if kind == 'topics': return 0.05
    d = max(60, d or 0)
    f = min(1, max(0.05, (300000 / d - 32) / 66))
    return round(f * 100 + 1e-9) / 100

def norm(v):
    if isinstance(v, float) and v == int(v): return int(v)
    if isinstance(v, list): return [norm(x) for x in v]
    if isinstance(v, dict): return {k: norm(x) for k, x in v.items()}
    return v

def main(path):
    c = json.load(open(path, encoding='utf-8'))
    checks = [
        ('videoId', lambda x: video_id(x['in'])), ('iso', lambda x: iso(x['in'])), ('clock', lambda x: clock(x['in'])),
        ('comments', lambda x: useful(x['in'], x['owner'])), ('reviews', lambda x: reviews(x['in'], x['n'])),
        ('topics', lambda x: topics(x['in'], x['d'])), ('highlights', lambda x: highlights(x['line'], x['phrases'])),
        ('questions', lambda x: question(x['in'], x['d'])), ('fps', lambda x: fps(x['d'], x['kind'])),
    ]
    total = bad = 0
    for name, fn in checks:
        for x in c[name]:
            total += 1
            want = fn(x)
            if json.dumps(norm(want), sort_keys=True, ensure_ascii=False) != json.dumps(norm(x['app']), sort_keys=True, ensure_ascii=False):
                bad += 1
                if bad <= 15: print(f'DIFF {name}: input={json.dumps(x.get("in", x), ensure_ascii=False)[:200]}\n   oracle={want}\n   app   ={x["app"]}')
    print(f'{total} checks, {bad} differences')
    sys.exit(1 if bad else 0)

main(sys.argv[1])
