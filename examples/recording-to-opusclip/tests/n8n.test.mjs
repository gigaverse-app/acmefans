// Imports the shipped workflow.json into a real, throwaway n8n and drives it over HTTP.
// Run with N8N_BIN set to an n8n executable. Needs Node.js 24 or newer for node:sqlite.
// The imported copy differs from the file in two ways only: the OpusClip URL points at a local stub,
// and two test credentials are attached.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { SIGNING_SECRET, findNode, loadWorkflow, readmeSecretExpression, recordingEvent, sign } from './support.mjs';

const { N8N_BIN } = process.env;
const skip = N8N_BIN ? false : 'set N8N_BIN to an n8n executable';
const API_KEY = 'fake-opusclip-key';

let folder, n8n, env, port, stub, stubPort, sqlite;
const sent = []; // every request the OpusClip stub received
const answers = new Map(); // video URL -> how the stub answers it

async function freePort() {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port: free } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return free;
}

async function eventually(what, check, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}\n${n8n?.log ?? ''}`.slice(0, 6000));
    await sleep(100);
  }
}

async function startStub() {
  stub = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks));
    sent.push({ method: request.method, url: request.url, authorization: request.headers.authorization, body });
    const answer = answers.get(body.videoUrl)?.shift() ?? { status: 201, body: { projectId: 'P0000000demo' } };
    if (answer.hang) return;
    if (answer.drop) return void request.socket.destroy();
    response.writeHead(answer.status, { 'content-type': 'application/json' }).end(JSON.stringify(answer.body ?? {}));
  }).listen(stubPort, '127.0.0.1');
  await once(stub, 'listening');
}

function stopStub() {
  stub.closeAllConnections();
  return new Promise((resolve) => stub.close(resolve));
}

const unsignedStatus = async () =>
  (await fetch(`http://127.0.0.1:${port}/webhook/tapin-recording-ready`, { method: 'POST' }).catch(() => {}))?.status;

async function startN8n() {
  n8n = spawn(N8N_BIN, ['start'], { env });
  n8n.log = '';
  for (const stream of [n8n.stdout, n8n.stderr]) stream.on('data', (chunk) => (n8n.log += chunk));
  await eventually('n8n to start', async () => {
    assert.equal(n8n.exitCode, null, n8n.log);
    return (await fetch(`http://127.0.0.1:${port}/healthz/readiness`).catch(() => {}))?.ok;
  }, 60_000);
}

/** Calls the API that the n8n editor uses, signed in as the owner. */
async function editor(path, body) {
  const response = await fetch(`http://127.0.0.1:${port}/rest${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: editor.cookie ?? '' },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  assert.ok(response.ok, `${path} answered ${response.status}: ${text.slice(0, 1000)}`);
  editor.cookie ??= response.headers.getSetCookie().map((cookie) => cookie.split(';')[0]).join('; ');
  return JSON.parse(text).data;
}

let saved; // the workflow as n8n stored it

const runByHand = () =>
  editor(`/workflows/${saved.id}/run`, { workflowData: saved, triggerToStartFrom: { name: 'Run by hand' } });

const clearStatus = (id) =>
  database((db, table) => db.prepare(`UPDATE ${table} SET status = NULL WHERE envelopeId = ?`).run(id));

async function importSetUpAndPublish() {
  await editor('/owner/setup', { email: 'owner@example.com', firstName: 'Test', lastName: 'Owner', password: randomBytes(12).toString('hex') + 'Aa1' });
  const workflow = loadWorkflow();
  const post = findNode(workflow, 'Create OpusClip project');
  post.parameters.url = `http://127.0.0.1:${stubPort}${new URL(post.parameters.url).pathname}`;
  const attach = async (node, type, data) => {
    const { id, name } = await editor('/credentials', { name: type, type, data });
    node.credentials = { [type]: { id, name } };
  };
  await attach(post, 'httpBearerAuth', { token: API_KEY });
  await attach(findNode(workflow, 'Compute signature'), 'crypto', { hmacSecret: `=${readmeSecretExpression(SIGNING_SECRET)}` });

  saved = await editor('/workflows', workflow);
  await runByHand();
  await eventually('the submissions table', () => database(() => true).catch(() => false));
  await editor(`/workflows/${saved.id}/activate`, { versionId: saved.versionId });
}

async function stopN8n(signal) {
  n8n.kill(signal);
  if (n8n.exitCode === null && n8n.signalCode === null) await once(n8n, 'exit');
}

async function database(use) {
  const { DatabaseSync } = sqlite;
  const db = new DatabaseSync(join(folder, '.n8n', 'database.sqlite'));
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    const { id } = db.prepare("SELECT id FROM data_table WHERE name = 'opusclip_submissions'").get();
    return use(db, `"data_table_user_${id}"`);
  } finally {
    db.close();
  }
}

const rowsFor = (id) => database((db, table) => db.prepare(`SELECT * FROM ${table} WHERE envelopeId = ?`).all(id));
const failedRuns = () =>
  database((db) => db.prepare("SELECT count(*) AS n FROM execution_entity WHERE status = 'error'").get().n);

const settled = (id, status) =>
  eventually(`${id} to be ${status}`, async () => (await rowsFor(id)).find((row) => row.status === status));

async function deliver(event, headers) {
  const body = JSON.stringify(event);
  const response = await fetch(`http://127.0.0.1:${port}/webhook/tapin-recording-ready`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(headers ?? sign(body)) },
    body,
  });
  return { status: response.status, body: await response.json().catch(() => undefined) };
}

/** An event with its own video, so each test sees only its own requests. */
function recording(id, ...stubAnswers) {
  const url = `https://cdn.example.com/${id}.mp4`;
  answers.set(url, stubAnswers);
  const event = recordingEvent(id);
  event.data.assets.landscape.url = url;
  return { event, url };
}

const requestsFor = (url) => sent.filter((request) => request.body.videoUrl === url);

before(async () => {
  if (skip) return;
  sqlite = await import('node:sqlite');
  folder = mkdtempSync(join(tmpdir(), 'recording-to-opusclip-'));
  let brokerPort;
  [port, stubPort, brokerPort] = [await freePort(), await freePort(), await freePort()];
  env = {
    PATH: process.env.PATH,
    HOME: folder,
    N8N_USER_FOLDER: folder,
    N8N_PORT: String(port),
    N8N_LISTEN_ADDRESS: '127.0.0.1',
    N8N_RUNNERS_BROKER_PORT: String(brokerPort),
    N8N_ENCRYPTION_KEY: 'test-only',
    N8N_DIAGNOSTICS_ENABLED: 'false',
    N8N_VERSION_NOTIFICATIONS_ENABLED: 'false',
    N8N_TEMPLATES_ENABLED: 'false',
  };
  await startStub();

  await startN8n();
  await importSetUpAndPublish();
  await eventually('the webhook', async () => (await unsignedStatus()) === 401);
}, { timeout: 120_000 });

after(async () => {
  if (skip) return;
  if (n8n) await stopN8n('SIGKILL');
  if (stub) await stopStub();
  if (folder) rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test('a ready recording becomes one OpusClip project', { skip }, async () => {
  const { event, url } = recording('evt_ready');
  const title = 'TestNameDrop · 15 Apr 2026 11:59 UTC · Honey Badger';
  event.data.title = 'TestNameDrop';
  event.data.startedAt = '2026-04-15T11:59:06Z';
  event.data.roomTitle = 'Original room';
  event.data.publishing = { title: event.data.title, titleSource: 'creator' };
  assert.deepEqual(await deliver(event), { status: 200, body: { outcome: 'accepted', id: 'evt_ready' } });
  const row = await settled('evt_ready', 'submitted');
  assert.deepEqual([row.projectId, row.eventId], ['P0000000demo', 'evt123']);
  assert.equal(row.projectTitle, title);
  assert.deepEqual(requestsFor(url), [
    {
      method: 'POST',
      url: '/api/clip-projects',
      authorization: `Bearer ${API_KEY}`,
      body: { videoUrl: url, uploadedVideoAttr: { title } },
    },
  ]);
});

test('an untitled recording gets its community name and UTC start', { skip }, async () => {
  const { event, url } = recording('evt_untitled');
  event.data.publishing = { title: ' ' };
  event.data.title = null;
  assert.equal((await deliver(event)).body.outcome, 'accepted');
  await settled(event.id, 'submitted');
  assert.deepEqual(requestsFor(url).map((request) => request.body), [{
    videoUrl: url, uploadedVideoAttr: { title: 'Honey Badger · 23 Dec 2026 18:00 UTC' },
  }]);
});

test('a repeated notification is acknowledged and sends nothing', { skip }, async () => {
  const { event, url } = recording('evt_repeat');
  await deliver(event);
  await settled('evt_repeat', 'submitted');
  assert.deepEqual(await deliver(event), { status: 200, body: { outcome: 'duplicate', id: 'evt_repeat' } });
  await sleep(1000);
  assert.equal(requestsFor(url).length, 1);
});

test('simultaneous copies of one notification send one request', { skip }, async () => {
  const { event, url } = recording('evt_burst');
  const responses = await Promise.all(Array.from({ length: 8 }, () => deliver(event)));
  assert.ok(responses.every(({ status }) => status === 200));
  await settled('evt_burst', 'submitted');
  await sleep(1000);
  assert.equal(requestsFor(url).length, 1);
  assert.equal((await rowsFor('evt_burst')).length, 1);
});

test('requests that are not work save nothing and send nothing', { skip }, async () => {
  const before = sent.length;
  const { event } = recording('evt_no_work');
  const forged = { ...sign(JSON.stringify(event)), 'svix-signature': `v1,${'A'.repeat(43)}=` };
  assert.equal((await deliver(event, forged)).status, 401);
  const { landscape } = event.data.assets;
  const withoutTranscript = { ...event, data: { ...event.data, assets: { landscape } } };
  assert.deepEqual((await deliver(withoutTranscript)).body, { outcome: 'ignored', reason: 'transcript not ready' });
  assert.equal((await deliver({ ...event, type: 'webhook.test', data: {} })).body.outcome, 'ignored');
  assert.equal((await deliver({ ...event, data: { ...event.data, communityHandle: 'alpha' } })).body.outcome, 'ignored');
  for (const testMode of ['sample', 'replay']) {
    assert.equal((await deliver({ ...event, data: { ...event.data, testMode } })).body.outcome, 'ignored');
  }
  await sleep(1000);
  assert.deepEqual(await rowsFor('evt_no_work'), []);
  assert.equal(sent.length, before);
});

for (const [name, answer, status] of [
  ['a rate limit', { status: 429 }, 'not_sent'],
  ['a refused API key', { status: 401 }, 'not_sent'],
  ['a server error', { status: 502 }, 'needs_review'],
  ['a dropped connection', { drop: true }, 'needs_review'],
]) {
  test(`${name} is saved as ${status}, fails the run, and is sent again only by hand`, { skip }, async () => {
    const id = `evt_${answer.status ?? 'dropped'}`;
    const failures = await failedRuns();
    const { event, url } = recording(id, answer);
    assert.equal((await deliver(event)).status, 200);
    await settled(id, status);
    await eventually('a failed execution', async () => (await failedRuns()) > failures);

    assert.equal((await deliver(event)).body.outcome, 'duplicate');
    await runByHand();
    await sleep(1000);
    assert.equal(requestsFor(url).length, 1, 'neither a duplicate nor a manual run repeats a decided event');

    await clearStatus(id);
    await runByHand();
    await settled(id, 'submitted');
    const expected = { videoUrl: url, uploadedVideoAttr: { title: event.data.title + ' · 23 Dec 2026 18:00 UTC · Honey Badger' } };
    assert.deepEqual(requestsFor(url).map((request) => request.body), [expected, expected]);
  });
}

test('an unreachable OpusClip is saved as not_sent', { skip }, async () => {
  await stopStub();
  const { event } = recording('evt_unreachable');
  assert.equal((await deliver(event)).status, 200);
  assert.match((await settled('evt_unreachable', 'not_sent')).detail, /ECONNREFUSED/);
  await startStub();
});

test('n8n killed during a request does not repeat it after a restart', { skip, timeout: 90_000 }, async () => {
  const { event, url } = recording('evt_killed', { hang: true });
  // The answer arrives while OpusClip is still holding the request, so the sender never waits for it.
  assert.equal((await deliver(event)).status, 200);
  await eventually('the request', () => requestsFor(url).length === 1);
  await stopN8n('SIGKILL');
  // An event that was acknowledged but never claimed.
  const waiting = recording('evt_waiting');
  await database((db, table) =>
    db.prepare(`INSERT INTO ${table} (envelopeId, eventId, videoUrl) VALUES (?, ?, ?)`).run('evt_waiting', 'evt123', waiting.url),
  );
  await startN8n();
  await runByHand();
  await settled('evt_waiting', 'submitted');
  assert.deepEqual(requestsFor(waiting.url).map((request) => request.body), [{ videoUrl: waiting.url }]);
  assert.equal(requestsFor(url).length, 1);
  assert.equal((await rowsFor('evt_killed'))[0].status, 'submitting');
});

test('if n8n cannot save the event, the sender is told to retry', { skip }, async () => {
  await database((db) => db.exec("UPDATE data_table SET name = 'elsewhere' WHERE name = 'opusclip_submissions'"));
  const { event, url } = recording('evt_unsaved');
  assert.equal((await deliver(event)).status, 500);
  assert.equal(requestsFor(url).length, 0);
});
