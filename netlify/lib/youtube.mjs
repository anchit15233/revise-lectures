// YouTube Data API v3 (needs YOUTUBE_API_KEY). Official API, so it works from Netlify's servers.
import { HttpError } from './http.mjs';
import { parseIsoDuration } from '../../public/lib/time.js';
import { MAX_SECONDS, parseChapters } from './checks.mjs';

const API = 'https://www.googleapis.com/youtube/v3';

async function get(path, params, env, fetchImpl) {
  if (!env.YOUTUBE_API_KEY) throw new HttpError(503, 'The app is not set up yet: YOUTUBE_API_KEY is missing in Netlify.');
  const url = `${API}/${path}?${new URLSearchParams({ ...params, key: env.YOUTUBE_API_KEY })}`;
  let res;
  try {
    res = await fetchImpl(url, { signal: AbortSignal.timeout(6_000) });
  } catch {
    throw new HttpError(504, 'YouTube took too long to answer. Try again.');
  }
  const text = await res.text();
  let data = {};
  try { data = JSON.parse(text); } catch { /* keep {} */ }
  if (!res.ok) {
    const reason = data?.error?.errors?.[0]?.reason || '';
    const e = new HttpError(res.status === 403 && reason === 'quotaExceeded' ? 429 : 502,
      reason === 'quotaExceeded' ? 'YouTube’s daily limit for this app is used up. Try again tomorrow.'
        : reason === 'keyInvalid' || reason === 'badRequest' ? 'The YouTube API key in Netlify is not valid.'
          : `YouTube said ${res.status}${reason ? ` (${reason})` : ''}.`, { reason });
    throw e;
  }
  return data;
}

/**
 * The facts we need about a video, or an error a student can act on.
 * Only public, finished (not live), embeddable videos up to 3 hours can be read.
 */
export async function videoInfo(id, env = process.env, fetchImpl = fetch) {
  const data = await get('videos', { part: 'snippet,contentDetails,status,statistics', id }, env, fetchImpl);
  const v = data.items?.[0];
  if (!v) throw new HttpError(404, 'We couldn’t find this video. It may be private or deleted.');
  return describeVideo(v);
}

/** Turns a videos.list item into our record, throwing the student-facing reason when it can't be used. */
export function describeVideo(v) {
  const privacy = v.status?.privacyStatus;
  if (privacy && privacy !== 'public') throw new HttpError(422, 'This lecture is private or unlisted, so it can’t be read. A public lecture will work.', { code: 'not-public' });
  const live = v.snippet?.liveBroadcastContent;
  if (live === 'live' || live === 'upcoming') throw new HttpError(422, 'This is a live stream that hasn’t finished. Try again once it’s over.', { code: 'live' });
  const duration = parseIsoDuration(v.contentDetails?.duration);
  if (!duration) throw new HttpError(422, 'We couldn’t read this video’s length.', { code: 'no-duration' });
  if (duration > MAX_SECONDS) throw new HttpError(422, 'This lecture is longer than 3 hours, which is too long to read. A shorter one will work.', { code: 'too-long' });
  return {
    id: v.id,
    title: String(v.snippet?.title || 'Untitled lecture'),
    channel: String(v.snippet?.channelTitle || ''),
    channelId: String(v.snippet?.channelId || ''),
    duration,
    embeddable: v.status?.embeddable !== false,
    commentCount: Number(v.statistics?.commentCount ?? -1),
    // Chapter timestamps the channel wrote in the description, if any: the quickest topic list.
    chapters: parseChapters(v.snippet?.description, duration),
  };
}

/**
 * Top-level comments, most relevant first, up to `max`. Returns { off: true } when the
 * channel turned comments off.
 */
export async function fetchComments(id, env = process.env, fetchImpl = fetch, max = 300) {
  const out = [];
  let pageToken = '';
  try {
    while (out.length < max) {
      const data = await get('commentThreads', {
        part: 'snippet', videoId: id, order: 'relevance', textFormat: 'plainText', maxResults: '100',
        ...(pageToken ? { pageToken } : {}),
      }, env, fetchImpl);
      for (const item of data.items || []) {
        const s = item.snippet?.topLevelComment?.snippet || {};
        out.push({ text: s.textDisplay || s.textOriginal || '', likes: s.likeCount || 0, authorChannelId: s.authorChannelId?.value || '' });
      }
      pageToken = data.nextPageToken || '';
      if (!pageToken) break;
    }
  } catch (e) {
    if (e.extra?.reason === 'commentsDisabled') return { off: true, comments: [] };
    throw e;
  }
  return { off: false, comments: out.slice(0, max) };
}
