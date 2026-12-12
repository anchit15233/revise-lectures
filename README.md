# Studly

Paste a YouTube lecture link. First you see **what viewers say** (pros and cons from the comments) and the **topics with timestamps**, so you can decide whether the lecture is worth your time. When you're ready, one tap makes **exam notes** (formulas, definitions, likely exam questions, saved as PDF) and **5 to 10 practice questions**, using only what the teacher taught, in the teacher's own words. Every note and question links back to the moment in the lecture.

Live at studly-learn.netlify.app (once deployed).

## How it works

| Step | What happens | Where |
|---|---|---|
| Paste link | The link is checked in the browser, then YouTube's official API checks the video is public, finished and up to 3 hours | `public/lib/time.js`, `netlify/functions/lecture.mjs` |
| What viewers say | Up to 300 top comments; spam, "first", links, timestamps and tiny comments are removed. Under 20 useful comments → "Not enough comments yet to say". Gemini groups the rest; **code keeps a point only if 3+ different comments back it**, max 3 pros and 3 cons | `netlify/lib/comments.mjs` |
| Topics | Gemini watches the public video by its link (mostly the sound, 1 frame every 20 s); times are checked against the video length, sorted, near-duplicates merged | `netlify/lib/checks.mjs` |
| Notes + practice | Only when the student taps the button. Gemini watches again with more frames (to read the board). Code checks: times inside the video, highlights must be words from the teacher's line, each question has 4 different options and one right answer | `netlify/lib/checks.mjs`, `prompts.mjs` |
| Saving | Results are kept per video in Netlify Blobs, so the second student to open a lecture gets it instantly and uses no AI quota | `netlify/lib/store.mjs` |

Long AI work runs in a Netlify **background function** (up to 15 minutes); the page asks `/api/status` every 2 to 4 seconds and fills in as parts finish.

Why Gemini reads the link instead of captions: YouTube blocks caption downloads from cloud servers like Netlify, and Gemini's YouTube link input works for any public video, with or without captions.

## Set up on Netlify

Environment variables (Site configuration → Environment variables):

| Name | Needed | What |
|---|---|---|
| `GEMINI_API_KEY` | yes | Google AI Studio key (free tier works) |
| `YOUTUBE_API_KEY` | yes | Google Cloud key with "YouTube Data API v3" enabled |
| `GEMINI_MODEL` | no | default `gemini-3.8-flash` |
| `GEMINI_FALLBACK_MODEL` | no | blank = newest Flash-Lite found automatically; `none` = no fallback |
| `DAILY_LIMIT` | no | new lectures per visitor per day, default 30 (`0` = no limit). Lectures already made are free |
| `NOTES_ON_OPEN` | no | `0` = make notes only when the student taps; default: start them as soon as a lecture opens |
| `NOTES_PARALLEL` | no | how many parts of the notes are made at the same time, default 10 (all parts at once) |
| `EXPORT_PASSWORD` | for the usage log | password for downloading the usage log (8+ characters) |

Build settings: none needed. `netlify.toml` sets the publish folder (`public`), functions folder and security headers. Netlify installs `@netlify/blobs` from `package.json` automatically.

## Usage log (anonymous)

Each device gets a random id (no name, email, phone or IP address is kept). Key steps write one row to Netlify Blobs:
`visit`, `link_pasted` (a lecture opened), `lecture_error`, `topics_seen`, `notes_requested`, `notes_opened`, `pdf_downloaded`, `practice_done` (with score and total).

- **Download:** open `/api/export`, enter any user name and the `EXPORT_PASSWORD`. You get `studly-usage-<date>.csv`, oldest first.
- **Columns:** `time_utc, date_ist, time_ist, user_id, session_id, visit_no, event, lecture_id, lecture_title, source, score, total, device`. `visit_no` counts visits from that device (2+ means a return), `source` is the first tagged link the device came from.
- **Tagged links:** `/?src=instagram`, `/?src=reddit`, `/?src=whatsapp` (any short lowercase word works). The tag is removed from the address bar so shared links don't carry it. No tag = `direct`.
- **Leave yourself out:** open `/?notrack=1` once on each of your own devices (`/?notrack=0` undoes it).

## Run and test locally

```
npm install
npm test          # unit + function tests (YouTube and Gemini faked)
npm run verify    # 2,720 random cases checked against an independent Python re-implementation
npm run e2e       # real Chrome at phone size, every screen, screenshots in docs/screenshots
npm run dev       # local server on :8888 (needs real keys in your shell to do real work)
```

## Known limits (v1)

- Only public videos up to 3 hours. Private, unlisted and live videos get a clear message.
- Gemini's free tier allows about 8 hours of YouTube video a day for the whole app; each lecture is read once for topics and once for notes (only if asked), then cached.
- "Teacher's own words" is enforced by the instructions and by checks on the answer's shape; code cannot compare against a transcript, so check a few notes against the video.
- "Download as PDF" uses the browser's Save as PDF (sharp text, correct symbols). On Android Chrome it opens the print screen; choose "Save as PDF".
