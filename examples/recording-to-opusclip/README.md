# Send each finished recording to OpusClip

An importable [n8n](https://n8n.io) workflow. When a Honey_Badger live has its landscape recording and
transcript ready, TapIn notifies n8n, and n8n asks OpusClip to make clips from it. Nothing checks for files on a timer.

```text
TapIn ── signed recording.landscape_ready ──▶ n8n: verify, save, answer 200
                                               └── POST /api/clip-projects ──▶ OpusClip
```

The webhook keeps the room name, recording title, description and time separate. This example combines the editorial
title, recording start in UTC and community name into [`uploadedVideoAttr.title`](https://help.opus.pro/api-reference/endpoints/create-project#uploaded-video-attributes).
It uses `data.title`, falling back to `data.roomTitle`. The clock comes from
`data.startedAt`. A missing community display name falls back to its handle. An untitled recording uses the
community and time once. Existing projects keep their names.


Need the transcript in a later step? [Read plain text or recover it from captions](TRANSCRIPT_TEXT.md).

```json
{
  "videoUrl": "https://cdn.example.com/show.mp4",
  "uploadedVideoAttr": { "title": "TestNameDrop · 15 Apr 2026 11:59 UTC · Honey Badger" }
}
```

## Before you start

- An n8n server that TapIn can reach over public HTTPS. The automated tests use self-hosted n8n with SQLite.
  The workflow is independent of the AcmeFans app and needs no booking database.
- A TapIn Developer API key that Gigaverse staff have allowed to manage webhooks, covering your community.
  `recording.landscape_ready` must be in the list that `GET /v1/webhook-event-types` returns.
- An OpusClip API key. Check OpusClip's [plans](https://help.opus.pro/api-reference/overview) and
  [credit minimum](https://help.opus.pro/api-reference/limitation) first, because every project costs credits.

## Set it up

**1. Import [`workflow.json`](workflow.json)** and click **Execute workflow** on **Run by hand**. This creates the
`opusclip_submissions` table. **Upgrading an existing workflow?** Add a String column named `projectTitle` to the
existing table first. Keep the rows so n8n can still detect duplicate deliveries. A manual retry uses the saved title.

**2. Add your OpusClip key.** Open **Create OpusClip project** and create a **Bearer Auth** credential with it.

**Set your community.** Look up its permanent ID by its current handle, and put the `id` in `COMMUNITY_ID` in
**Verify and route**:

```bash
curl -sS "https://api.tapin.io/v1/communities?handle=Honey_Badger" -H "Authorization: Api-Key $TAPIN_API_KEY"
```

**3. Register the webhook with TapIn.** Use the *production* URL shown in **Recording webhook**. The workflow is not live
yet. TapIn retries anything it sends before step 5.

```bash
curl -sS -X POST https://api.tapin.io/v1/webhooks \
  -H "Authorization: Api-Key $TAPIN_API_KEY" \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: honey-badger-opusclip-1' \
  -d '{
    "url": "https://n8n.example.com/webhook/tapin-recording-ready",
    "communityScope": "selected",
    "communityIds": ["REPLACE_WITH_COMMUNITY_ID"],
    "eventTypes": ["recording.landscape_ready"]
  }'
```

Keep the `id` from the answer as `ENDPOINT_ID`.

**4. Add the signing secret.** This command prints it, so run it where nobody else can see your screen:

```bash
curl -sS "https://api.tapin.io/v1/webhooks/$ENDPOINT_ID/secret" -H "Authorization: Api-Key $TAPIN_API_KEY"
```

Open **Compute signature** and create a **Crypto** credential. Switch **Hmac Secret** from *Fixed* to *Expression*,
paste this line, and replace `whsec_REPLACE_ME` with the `key` you received:

```text
{{ new Uint8Array('whsec_REPLACE_ME'.slice(6).replace(/=+$/, '').split('').map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'.indexOf(c).toString(2).padStart(6, '0')).join('').match(/.{8}/g).map((bits) => parseInt(bits, 2))) }}
```

The secret is base64 for a binary key, and n8n's Crypto node would otherwise use the letters themselves as the key.

**5. Publish the workflow and send a test event.** n8n refuses to publish until both credentials exist. The test proves
the address and the signature, and never reaches OpusClip:

```bash
curl -sS -X POST "https://api.tapin.io/v1/webhooks/$ENDPOINT_ID/test" \
  -H "Authorization: Api-Key $TAPIN_API_KEY" -H 'Idempotency-Key: honey-badger-opusclip-test-1'
```

In n8n's **Executions** list, the run should end at **Answer: nothing to do** with `event type webhook.test`. If it says
`invalid signature`, check the secret in step 4.

## Who can see what

- **The two keys** stay in n8n's encrypted credentials. Never put them in a node, an n8n variable or an environment
  variable. n8n hides ordinary secrets after you save them, but it shows expressions, so anyone who can *edit* the
  Crypto credential can read the signing secret. Do not share either credential.
- **The recording and transcript links** are in the execution history. The table stores the recording link and title. Anyone
  with a link can download the file. If other people use the same n8n, keep this workflow and its table where they have
  no access.
- **If the signing secret leaks,** delete the endpoint with `DELETE /v1/webhooks/{endpoint_id}` and register again with a
  new `Idempotency-Key`. That gives you a new secret.

## What n8n answers

| Notification | Answer | Sent to OpusClip |
| --- | --- | --- |
| Landscape recording and transcript both ready | 200 `accepted` | Once |
| The same notification again | 200 `duplicate` | No |
| Recording or transcript missing or not ready | 200 `ignored` | No |
| Signed recording sample or replay (`data.testMode` is set) | 200 `ignored` | No |
| `webhook.test`, another event type or another community | 200 `ignored` | No |
| Wrong signature, or a timestamp more than 5 minutes off | 401 | No |
| A new schema version, or no `id` | 422 | No |
| n8n cannot save it | 500 | No |

TapIn's delivery service, Svix, [retries](https://docs.svix.com/retries) anything other than a 2xx for about a day.

## When a submission fails

OpusClip documents no way to repeat a request safely, so n8n never repeats one by itself. It saves what happened in the
`opusclip_submissions` table and fails the run. Set an
[error workflow](https://docs.n8n.io/build/flow-logic/handle-errors-gracefully) if you want an alert.

| `status` | Does OpusClip have a project? | What to do |
| --- | --- | --- |
| `submitted` | Yes, in `projectId` | Nothing |
| `not_sent` | No. OpusClip refused it or was unreachable | Fix the cause in `detail`, then send it again |
| `needs_review` | Maybe. The answer was lost or unclear | Look in OpusClip. Send it again only if it is missing |
| `submitting` for over 2 minutes | Maybe. n8n stopped during the request | Same as `needs_review` |
| blank | No. n8n stopped just before the request | Send it again |

**To send again:** clear the row's `status`, then execute **Run by hand**. It sends every row whose `status` is blank.

## Limits

- One notification makes at most one request until you clear its `status`. A second notification with a *new* `id`
  for the same recording makes a second project.
- `submitted` means OpusClip queued the project. This workflow does not wait for the clips.
- Until `COMMUNITY_ID` is set, n8n ignores every recording. It never changes, so a renamed community keeps working.

## Test it

```bash
cd examples/recording-to-opusclip
node --test tests/code-nodes.test.mjs                        # Node.js 20+; under a second
node --test tests/transcript-text.test.mjs                   # Node.js 20+; offline
N8N_BIN=/path/to/n8n node --test tests/n8n.test.mjs          # Node.js 24+; about a minute
```

The first runs the code inside `workflow.json`. The second imports the file into a throwaway n8n with a local stand-in
for OpusClip, and checks the request body, manual retries, duplicates, lost answers and a killed n8n.
n8n 3 ships only as a Docker image, where `N8N_BIN` is
`/usr/local/bin/n8n`. Neither test contacts TapIn, OpusClip or a real video.
