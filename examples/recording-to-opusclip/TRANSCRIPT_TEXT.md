# Get the transcript text of any recording

New recordings have a plain text file at `data.assets.transcript.textUrl` that downloads without signing in. On some
older recordings that link opens a TapIn page for signed-in members and answers 401 to an automation. A TapIn API key
does not open that page either.

The caption file at `vttUrl` holds the same words. [`transcript-text.mjs`](transcript-text.mjs) tries the text file once.
If it cannot use it, it reads the captions once and returns the same plain text, one caption per line.

```text
textUrl ── works ──────────────────────▶ text
        └─ fails ──▶ vttUrl ──▶ convert ─▶ text
```

## In Node.js

Node.js 20 or newer, with no packages to install. First
[check the webhook signature](https://docs.svix.com/receiving/verifying-payloads/how), because the links come from the payload.

```js
import { fetchTranscriptText } from './transcript-text.mjs';

const { text, source } = await fetchTranscriptText(event.data.assets.transcript);
// source is 'text' or 'vtt'
```

- **No speech** gives an empty `text`. That is not an error.
- **If both files fail,** it throws an error such as `No transcript text (text: HTTP 401; vtt: HTTP 404)`. Retry with
  your normal job retries. The helper never repeats a request or waits for a file.
- **Each request** can take up to 30 seconds. It sends no credentials and does not follow redirects.
- **Links stay out of error messages,** because anyone with a link can download the file. Keep them out of your logs too.

## In n8n

Always read the captions here. It works for old and new recordings and needs no branch.

1. Add an **HTTP Request** node after your signature check. Set **URL** to the event's `data.assets.transcript.vttUrl`,
   **Authentication** to *None*, and the **Response Format** option to *Text*.
2. Add a **Code** node after it. Paste the whole `webVttToText` function from `transcript-text.mjs` without the word
   `export`, then add this line:

```js
return [{ json: { text: webVttToText($json.data) } }];
```

The OpusClip workflow in this folder sends the video link and does not need this.

## If you need timing or have no caption link

- For timed words, use `jsonUrl` when the event has one. Otherwise the VTT and SRT files have a time for each caption.
- Without a webhook event, call `GET /v1/communities/{communityId}/events/{eventId}/transcript` with your API key.
  `webVttToText` reads its answer too. It comes from the live transcript, so the words can differ, and its times
  count from the start of the event instead of the start of the video.

Send your API key only to `api.tapin.io`, never to a download link.

## Test it

```bash
cd examples/recording-to-opusclip
node --test tests/transcript-text.test.mjs    # Node.js 20+; under a second, no network
```
