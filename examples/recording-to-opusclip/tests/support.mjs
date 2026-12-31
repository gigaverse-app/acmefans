// What both test files share: the shipped export, a TapIn event, and a Svix signature.
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

// Bytes that are not valid text, as in a real secret, so a key handled as a string gives a wrong signature.
export const SIGNING_SECRET = `whsec_${Buffer.from(Array.from({ length: 24 }, (_, i) => (i * 37 + 129) % 256)).toString('base64')}`;

export const keyBytes = (secret) => Buffer.from(secret.slice('whsec_'.length), 'base64');

/** The credential text that the README tells people to paste, with `secret` filled in. */
export function readmeSecretExpression(secret) {
  const [expression] = read('../README.md').match(/^\{\{ new Uint8Array\(.*\}\}$/m);
  return expression.replace('whsec_REPLACE_ME', secret);
}

export const COMMUNITY_ID = '0197f3c2-5b1e-7c44-9a55-3f0d1c2b4a69';

/** The shipped workflow, with the community ID that the README tells people to fill in. */
export const loadWorkflow = () => JSON.parse(read('../workflow.json').replace('REPLACE_WITH_COMMUNITY_ID', COMMUNITY_ID));

export const findNode = (workflow, name) => {
  const node = workflow.nodes.find((candidate) => candidate.name === name);
  if (!node) throw new Error(`workflow.json has no node named ${name}`);
  return node;
};

/** A `RecordingLandscapeReadyWebhook` from the Developer API's OpenAPI document. */
export function recordingEvent(id, overrides = {}) {
  const { data, ...envelope } = overrides;
  return {
    id,
    type: 'recording.landscape_ready',
    organizationId: '01K8MG6JKV3QV9XK8QKSKTNPGM',
    community: { id: COMMUNITY_ID, handle: 'Honey_Badger' },
    occurredAt: '2026-12-23T20:00:00Z',
    schemaVersion: 1,
    resourceVersion: 3,
    ...envelope,
    data: {
      eventId: 'evt123',
      community: { id: COMMUNITY_ID, handle: 'Honey_Badger', name: 'Honey Badger' },
      resourcePath: `/v1/communities/${COMMUNITY_ID}/events/evt123`,
      title: 'Friday night live',
      description: null,
      startedAt: '2026-12-23T18:00:00Z',
      finishedAt: '2026-12-23T19:30:00Z',
      durationSeconds: 5400,
      assets: {
        landscape: { status: 'ready', url: 'https://cdn.example.com/show.mp4' },
        transcript: {
          status: 'ready',
          vttUrl: 'https://cdn.example.com/show.vtt',
          srtUrl: 'https://cdn.example.com/show.srt',
          textUrl: 'https://cdn.example.com/show.txt',
        },
      },
      ...data,
    },
  };
}

export function sign(body, { secret = SIGNING_SECRET, timestamp = Math.floor(Date.now() / 1000), id = 'msg_test' } = {}) {
  const signature = createHmac('sha256', keyBytes(secret)).update(`${id}.${timestamp}.${body}`).digest('base64');
  return { 'svix-id': id, 'svix-timestamp': String(timestamp), 'svix-signature': `v1,${signature}` };
}
