// Gets the plain transcript text of a recording, including older recordings whose `textUrl` needs a login.
// Needs Node.js 20 or newer. See TRANSCRIPT_TEXT.md.

const TIMEOUT_MS = 30_000;

/** The spoken words of a WebVTT file, one cue per line, as in TapIn's own text file. */
export function webVttToText(vtt) {
  const [header, ...blocks] = vtt.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n{2,}/);
  if (!/^WEBVTT(?:[ \t\n]|$)/.test(header)) throw new Error('not a WebVTT file');
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', '#x27': "'", '#39': "'" };
  const lines = [];
  for (const block of blocks) {
    const rows = block.split('\n');
    // A cue has its timing on the first line, or on the second after a name. Notes and styles have none.
    const timing = rows.slice(0, 2).findIndex((row) => /^[\d:.]+[ \t]+-->[ \t]+[\d:.]+/.test(row));
    if (timing === -1) continue;
    const text = rows.slice(timing + 1).join(' ')
      .replace(/<\/?(?:v|c|i|b|u|ruby|rt|lang)(?:[ \t.][^>]*)?>|<[\d:.]+>/g, '')
      .replace(/&(amp|lt|gt|quot|nbsp|#x27|#39);/g, (_, name) => named[name])
      .trim();
    if (text) lines.push(`${text}\n`);
  }
  return lines.join('');
}

async function download(url, fetch) {
  if (!url?.startsWith('https://')) throw new Error('no HTTPS link');
  // No credentials: these are plain download links. A redirect here usually leads to a login page.
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response;
}

const READERS = {
  text: async ({ textUrl }, fetch) => {
    const response = await download(textUrl, fetch);
    if (!response.headers.get('content-type')?.startsWith('text/plain')) throw new Error('not a text file');
    return response.text();
  },
  vtt: async ({ vttUrl }, fetch) => webVttToText(await (await download(vttUrl, fetch)).text()),
};

/**
 * Returns `{ text, source }` for `data.assets.transcript` of a webhook whose signature you have verified.
 * Tries the text file once, then the captions once.
 */
export async function fetchTranscriptText(transcript, { fetch = globalThis.fetch } = {}) {
  if (transcript?.status !== 'ready') throw new Error('The transcript is not ready');
  const failures = [];
  for (const [source, read] of Object.entries(READERS)) {
    try {
      return { text: await read(transcript, fetch), source };
    } catch (error) {
      // Anyone with a link can download the file, and fetch errors can quote it. Keep only our own messages.
      failures.push(`${source}: ${error.constructor === Error ? error.message : error.name}`);
    }
  }
  throw new Error(`No transcript text (${failures.join('; ')})`);
}
