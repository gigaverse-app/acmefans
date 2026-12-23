// Runs the JavaScript inside the shipped workflow.json. Needs only Node.js 20 or newer.
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { SIGNING_SECRET, findNode, keyBytes, loadWorkflow, readmeSecretExpression, recordingEvent, sign } from './support.mjs';

const workflow = loadWorkflow();
const testSigningKey = (length) => 'whsec_' + randomBytes(length).toString('base64');
const AsyncFunction = (async () => {}).constructor;
const wrap = (json) => ({ json });

async function runCode(name, { items, context = {}, helpers = {} }) {
  const globals = { $input: { all: () => items, first: () => items[0] }, ...context };
  const run = new AsyncFunction(...Object.keys(globals), findNode(workflow, name).parameters.jsCode);
  return (await run.apply({ helpers }, Object.values(globals))).map((item) => item.json);
}

/** Read request -> Compute signature -> Verify and route. n8n.test.mjs covers the real Crypto node. */
async function verify(body, headers, secret = SIGNING_SECRET) {
  const [request] = await runCode('Read request', {
    items: [wrap({ headers })],
    helpers: { getBinaryDataBuffer: async () => Buffer.from(body) },
  });
  const expected = createHmac('sha256', keyBytes(secret)).update(request.signedContent).digest('base64');
  return (await runCode('Verify and route', { items: [wrap({ ...request, expected })] }))[0];
}

const deliver = (event) => {
  const body = JSON.stringify(event);
  return verify(body, sign(body));
};

test("accepts the signature Svix publishes in its own docs", async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1731705121_000 });
  const headers = {
    'svix-id': 'msg_loFOjxBNrRLzqYUf',
    'svix-timestamp': '1731705121',
    'svix-signature': 'v1,rAvfW3dJ/X/qxhsaXPOyyCGmRKsaKWcsNccKXlIktD0=',
  };
  const result = await verify(
    '{"event_type":"ping","data":{"success":true}}', headers, 'whsec_plJ3nmyCDGBKInavdOK15jsl',
  );
  // A verified event of another type is ignored with a 200. A bad signature would be a 401.
  assert.equal(result.httpStatus, 200);
});

test('signature and timestamp decide before the body is read', async (t) => {
  const now = Math.floor(Date.now() / 1000);
  t.mock.timers.enable({ apis: ['Date'], now: now * 1000 });
  const body = JSON.stringify(recordingEvent('evt_1'));
  const good = sign(body, { timestamp: now });
  const cases = {
    'valid': [body, good, 200],
    'white-labelled webhook- headers': [
      body,
      Object.fromEntries(Object.entries(good).map(([name, value]) => [name.replace('svix-', 'webhook-'), value])),
      200,
    ],
    'one of several signatures, during secret rotation': [
      body, { ...good, 'svix-signature': `v1,${'A'.repeat(43)}= ${good['svix-signature']}` }, 200,
    ],
    'exactly five minutes old': [body, sign(body, { timestamp: now - 300 }), 200],
    'older than five minutes': [body, sign(body, { timestamp: now - 301 }), 401],
    'more than five minutes ahead': [body, sign(body, { timestamp: now + 301 }), 401],
    'a truncated signature': [body, { ...good, 'svix-signature': good['svix-signature'].slice(0, -4) }, 401],
    'a signature with extra characters': [body, { ...good, 'svix-signature': `${good['svix-signature']}A` }, 401],
    'one byte added to the body': [`${body} `, good, 401],
    'another secret': [body, sign(body, { timestamp: now, secret: testSigningKey(12) }), 401],
    'another message id': [body, { ...good, 'svix-id': 'msg_other' }, 401],
    'another signature version': [body, { ...good, 'svix-signature': good['svix-signature'].replace('v1', 'v2') }, 401],
    'no headers': [body, {}, 401],
    'not JSON and not signed': ['{', good, 401],
    'bytes that are not text': [Buffer.from([0x7b, 0xff, 0x7d]), good, 401],
  };
  for (const [name, [payload, headers, expected]] of Object.entries(cases)) {
    assert.equal((await verify(payload, headers)).httpStatus, expected, name);
  }
});

test('the README expression turns a Svix secret into its key bytes', () => {
  for (const secret of [SIGNING_SECRET, testSigningKey(18), testSigningKey(25)]) {
    const expression = readmeSecretExpression(secret).slice('{{'.length, -'}}'.length);
    assert.deepEqual(Buffer.from(new Function(`return ${expression}`)()), keyBytes(secret), secret);
  }
});

test('only a finished recording from the chosen community is work', async () => {
  const { landscape, transcript } = recordingEvent('evt_1').data.assets;
  const assets = (changes) => ({ data: { assets: { landscape, transcript, ...changes } } });
  const cases = {
    'landscape and transcript ready': [{}, 200, 'accepted'],
    'signed sample': [{ data: { testMode: 'sample' } }, 200, 'ignored'],
    'signed replay': [{ data: { testMode: 'replay' } }, 200, 'ignored'],
    'no transcript': [assets({ transcript: undefined }), 200, 'ignored'],
    'transcript still processing': [assets({ transcript: { status: 'processing' } }), 200, 'ignored'],
    'transcript failed': [assets({ transcript: { status: 'failed' } }), 200, 'ignored'],
    'transcript not applicable': [assets({ transcript: { status: 'not_applicable' } }), 200, 'ignored'],
    'ready transcript without a VTT file': [assets({ transcript: { ...transcript, vttUrl: null } }), 200, 'ignored'],
    'landscape still processing': [assets({ landscape: { status: 'processing', url: null } }), 200, 'ignored'],
    'landscape not https': [assets({ landscape: { ...landscape, url: 'http://cdn.example.com/show.mp4' } }), 200, 'ignored'],
    'webhook.test': [{ type: 'webhook.test', data: undefined }, 200, 'ignored'],
    'another event type': [{ type: 'event.ended' }, 200, 'ignored'],
    'another community': [{ data: { communityHandle: 'alpha' } }, 200, 'ignored'],
    'unknown schema version': [{ schemaVersion: 2 }, 422, 'refused'],
    'no envelope id': [{ id: undefined }, 422, 'refused'],
  };
  for (const [name, [overrides, httpStatus, outcome]] of Object.entries(cases)) {
    const result = await deliver(recordingEvent('evt_1', overrides));
    assert.deepEqual([result.httpStatus, result.outcome], [httpStatus, outcome], name);
    assert.equal(result.videoUrl, outcome === 'accepted' ? landscape.url : undefined, name);
  }
});

test('the subscriber combines the editorial title, UTC start and community, never the delivery time', async () => {
  const expression = findNode(workflow, 'Create OpusClip project').parameters.jsonBody;
  const request = new Function('$json', 'return ' + expression.slice('={{'.length, -'}}'.length));
  const title = 'Artemis II: "Welcome Home" 🌙';
  const publishing = { title, titleSource: 'ai', description: 'Keep this out of the request' };
  const suffix = ' · 23 Dec 2026 18:00 UTC · Honey Badger';
  for (const [data, expected] of [
    [{ publishing, roomTitle: 'Room' }, title + suffix],
    [{ title: '  Editorial  ', roomTitle: 'Room' }, 'Editorial' + suffix],
    [{ publishing: { title: ' ' }, title: null, roomTitle: 'Room' }, 'Room' + suffix],
    [{ title: null, publishing: null }, 'Honey Badger · 23 Dec 2026 18:00 UTC'],
    [{ title: 'Honey Badger' }, 'Honey Badger · 23 Dec 2026 18:00 UTC'],
    [{ title: 'Two\nlines', community: null }, 'Two lines · 23 Dec 2026 18:00 UTC · Honey_Badger'],
    [{ title: 'Show', startedAt: '2026-04-16T01:00:00+02:00' }, 'Show · 15 Apr 2026 23:00 UTC · Honey Badger'],
    [{ title: 'Show', startedAt: null }, 'Show · Honey Badger'],
  ]) {
    const routed = await deliver(recordingEvent('evt_title', { data }));
    assert.equal(routed.outcome, 'accepted');
    const videoUrl = 'https://cdn.example.com/show.mp4';
    const body = expected ? { videoUrl, uploadedVideoAttr: { title: expected } } : { videoUrl };
    assert.deepEqual(JSON.parse(request(routed)), body);
  }
});

test('a run stops when another run also claimed the event', async () => {
  const mine = { envelopeId: 'evt_1', status: 'submitting', claimToken: '7' };
  const keep = (...rows) => runCode('Keep sole claim', { items: rows.map(wrap), context: { $execution: { id: '7' } } });
  assert.deepEqual(await keep(mine), [mine]);
  assert.equal((await keep(mine, { ...mine })).length, 1, 'two rows, one request');
  assert.equal((await keep(mine, { ...mine, status: '', claimToken: null })).length, 1, 'the other run will see this claim');
  assert.deepEqual(await keep(mine, { ...mine, claimToken: '8' }), []);
  assert.deepEqual(await keep(mine, { ...mine, status: 'submitted', claimToken: '5' }), []);
  const other = { ...mine, envelopeId: 'evt_2' };
  assert.deepEqual(await keep(mine, { ...mine, claimToken: '8' }, other), [other], 'events are judged separately');
});

test('an unanswered request is never reported as safe to repeat', async () => {
  const claim = wrap({ envelopeId: 'evt_1', claimToken: '7' });
  const classify = async (response) => {
    const context = { $: () => ({ all: () => [claim] }) };
    return (await runCode('Classify answer', { items: [wrap(response)], context }))[0];
  };
  const cases = [
    [{ statusCode: 201, data: '{"projectId":"P1","stage":"QUEUED"}' }, 'submitted'],
    [{ statusCode: 200, data: '{}' }, 'needs_review'],
    [{ statusCode: 200, data: '<html>' }, 'needs_review'],
    [{ statusCode: 302, data: '' }, 'needs_review'],
    [{ statusCode: 400, data: '' }, 'not_sent'],
    [{ statusCode: 401, data: '' }, 'not_sent'],
    [{ statusCode: 403, data: '{"code":"API_MONTHLY_CAP_REACHED"}' }, 'not_sent'],
    [{ statusCode: 408, data: '' }, 'needs_review'],
    [{ statusCode: 409, data: '' }, 'needs_review'],
    [{ statusCode: 429, data: '' }, 'not_sent'],
    [{ statusCode: 500, data: '{"projectId":"P1"}' }, 'needs_review'],
    [{ statusCode: 504, data: '' }, 'needs_review'],
    [{ error: { code: 'ECONNREFUSED' } }, 'not_sent'],
    [{ error: { code: 'ECONNRESET' } }, 'needs_review'],
    [{ error: { code: 'ECONNABORTED' } }, 'needs_review'],
  ];
  for (const [response, status] of cases) {
    assert.equal((await classify(response)).status, status, JSON.stringify(response));
  }
  assert.equal((await classify(cases[0][0])).projectId, 'P1');
});

test('nothing starts the workflow except a notification or a person', () => {
  const targets = new Set(Object.values(workflow.connections).flatMap(({ main }) => main.flat().map(({ node }) => node)));
  const starts = workflow.nodes.filter(({ name, type }) => !targets.has(name) && !type.endsWith('.stickyNote'));
  assert.deepEqual(starts.map(({ type }) => type).sort(), ['n8n-nodes-base.manualTrigger', 'n8n-nodes-base.webhook']);
});

test('the export carries no credential, and one outbound call', () => {
  const text = JSON.stringify(workflow);
  assert.doesNotMatch(text, /whsec_[A-Za-z0-9+/]{8}|Bearer [A-Za-z0-9]{8}|sk-[A-Za-z0-9]{8}/);
  assert.ok(workflow.nodes.every((node) => !node.credentials));
  assert.doesNotMatch(text, /\$env|\$vars|require\(/, 'the workflow needs no environment access and no unlocked module');
  assert.deepEqual(workflow.pinData, {});
  const calls = workflow.nodes.filter((node) => node.type === 'n8n-nodes-base.httpRequest');
  assert.deepEqual(calls.map(({ parameters }) => [parameters.method, parameters.url]), [
    ['POST', 'https://api.opus.pro/api/clip-projects'],
  ]);
});
