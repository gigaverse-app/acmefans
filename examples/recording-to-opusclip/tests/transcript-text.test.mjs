// Runs transcript-text.mjs against stubbed downloads. Needs only Node.js 20 or newer.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fetchTranscriptText, webVttToText } from '../transcript-text.mjs';
import { recordingEvent } from './support.mjs';

const { transcript } = recordingEvent('evt_1').data.assets;
const { vttUrl, textUrl } = transcript;

// The bytes that render_vtt and render_text in src/gv/ai/common/recording_transcript_files.py write for one recording.
const VTT = 'WEBVTT\n\n1\n00:00:00.200 --> 00:00:01.400\nWelcome back to AT&T Park.\n\n2\n01:02:03.500 --> 01:02:04.500\nשלום 42\n\n';
const TEXT = 'Welcome back to AT&T Park.\nשלום 42\n';
const EMPTY_VTT = 'WEBVTT\n\n';

const plain = (body) => () => new Response(body, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
// Older captions are stored without a content type, so the CDN calls them binary data.
const captions = (body) => () => new Response(body, { headers: { 'content-type': 'binary/octet-stream' } });
const json = (status) => () => Response.json({ detail: 'Authentication credentials were not provided.' }, { status });

/** Answers each URL from `routes` and records the requests. */
function download(routes) {
  const requests = [];
  const fetch = async (url, options) => {
    requests.push({ url, options });
    return routes[url]();
  };
  return { requests, run: (asset = transcript) => fetchTranscriptText(asset, { fetch }) };
}

test('a new recording uses its text file and downloads nothing else', async () => {
  const { requests, run } = download({ [textUrl]: plain(TEXT) });
  assert.deepEqual(await run(), { text: TEXT, source: 'text' });
  assert.deepEqual(requests.map(({ url }) => url), [textUrl]);
});

test('an unusable text link gives the same text from the captions, asking once for each file', async () => {
  const cases = {
    'an older link that needs a login': json(401),
    'forbidden': json(403),
    'gone': json(404),
    'server error': json(503),
    'a login page instead of the file': () => new Response('<html>', { headers: { 'content-type': 'text/html' } }),
    'a redirect or a lost connection': () => Promise.reject(new TypeError('fetch failed')),
    'a body cut off midway': () => {
      const body = new ReadableStream({ start: (controller) => controller.error(new TypeError('terminated')) });
      return new Response(body, { headers: { 'content-type': 'text/plain' } });
    },
  };
  for (const [name, answer] of Object.entries(cases)) {
    const { requests, run } = download({ [textUrl]: answer, [vttUrl]: captions(VTT) });
    assert.deepEqual(await run(), { text: TEXT, source: 'vtt' }, name);
    assert.deepEqual(requests.map(({ url }) => url), [textUrl, vttUrl], name);
  }
});

test('no request carries credentials, follows a redirect or waits forever', async () => {
  const { requests, run } = download({ [textUrl]: json(401), [vttUrl]: captions(VTT) });
  await run();
  for (const { options } of requests) {
    assert.deepEqual(Object.keys(options).sort(), ['redirect', 'signal']);
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
  }
});

test('a silent recording is an empty text, not a failure', async () => {
  assert.deepEqual(await download({ [textUrl]: plain('') }).run(), { text: '', source: 'text' });
  const older = download({ [textUrl]: json(401), [vttUrl]: captions(EMPTY_VTT) });
  assert.deepEqual(await older.run(), { text: '', source: 'vtt' });
});

test('when both files fail, the error says why without showing a link', async () => {
  const cases = {
    'captions refused': [json(403), /text: HTTP 401; vtt: HTTP 403/],
    'captions are not WebVTT': [captions('<html>Sign in</html>'), /vtt: not a WebVTT file/],
    'captions unreachable': [() => Promise.reject(new TypeError(`cannot reach ${vttUrl}`)), /vtt: TypeError/],
  };
  for (const [name, [answer, message]] of Object.entries(cases)) {
    await assert.rejects(download({ [textUrl]: json(401), [vttUrl]: answer }).run(), (error) => {
      assert.match(error.message, message, name);
      assert.doesNotMatch(`${error.stack} ${JSON.stringify(error)} ${error.cause ?? ''}`, /example\.com/, name);
      return true;
    });
  }
});

test('nothing is requested before the transcript is ready, or from a link that is not HTTPS', async () => {
  const { requests, run } = download({});
  for (const asset of [undefined, { status: 'processing' }, { status: 'failed' }]) {
    await assert.rejects(run(asset ?? null), /not ready/);
  }
  const insecure = { status: 'ready', textUrl: 'http://cdn.example.com/a.txt', vttUrl: 'file:///etc/passwd' };
  await assert.rejects(run(insecure), /text: no HTTPS link; vtt: no HTTPS link/);
  assert.deepEqual(requests, []);
});

test('captions become the spoken words, one cue per line', () => {
  const cases = {
    'files written for a recording': [VTT, TEXT],
    'Windows line endings and a byte order mark': [`\uFEFF${VTT.replaceAll('\n', '\r\n')}`, TEXT],
    'no blank line at the end': [VTT.trimEnd(), TEXT],
    // GET /v1/communities/{handle}/events/{id}/transcript names speakers and escapes the text.
    'the Developer API transcript': [
      'WEBVTT\n\n00:00:12.200 --> 00:00:16.900\n<v @marcia>Q&amp;A: is 1 &lt; 2? &quot;Yes&quot;, it&#x27;s true.</v>\n',
      'Q&A: is 1 < 2? "Yes", it\'s true.\n',
    ],
    'escaped markup stays text': ['WEBVTT\n\n00:00.000 --> 00:01.000\nWrite &lt;b&gt; or &amp;lt;\n', 'Write <b> or &lt;\n'],
    'signs that are not markup': ['WEBVTT\n\n00:00.000 --> 00:01.000\nif a < b and c > d\n', 'if a < b and c > d\n'],
    'styling, settings, notes and a cue on two lines': [
      'WEBVTT - Show\nKind: captions\n\nSTYLE\n::cue { color: red }\n\nNOTE not spoken\n\n'
        + 'intro\n00:01.000 --> 00:02.000 align:start\n<c.loud>One</c> <00:01.500><i>two</i>\nthree\n',
      'One two three\n',
    ],
    'a cue without words': ['WEBVTT\n\n00:00.000 --> 00:01.000\n\n00:01.000 --> 00:02.000\nHello\n', 'Hello\n'],
    'no speech': [EMPTY_VTT, ''],
  };
  for (const [name, [input, expected]] of Object.entries(cases)) assert.equal(webVttToText(input), expected, name);
  for (const other of ['', '{"detail":"no"}', 'WEBVTTX\n', '1\n00:00:00,200 --> 00:00:01,400\nSRT\n']) {
    assert.throws(() => webVttToText(other), /not a WebVTT file/);
  }
});

test('webVttToText works on its own, so it can be pasted into an n8n Code node', () => {
  const pasted = new Function('$json', `${webVttToText}\nreturn [{ json: { text: webVttToText($json.data) } }];`);
  assert.deepEqual(pasted({ data: VTT }), [{ json: { text: TEXT } }]);
});
