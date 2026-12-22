# Hook Gate

Hook Gate is a GitHub webhook receiver built with Fastify and TypeScript.

It receives GitHub webhook deliveries, verifies their HMAC SHA-256 signatures, and prevents duplicate delivery IDs from being accepted more than once during the current process lifetime.

## Prerequisites

The project specifies:

- Node.js
- pnpm `12.30.1`

The package manager version is declared in `package.json`.

## Project Structure

```text
malibaalex-hook-gate/
├── nodemon.json
├── package.json
├── pnpm-lock.yaml
├── pnpm-workspace.yaml
├── tsconfig.json
└── src/
    ├── server.ts
    └── verify.ts
```

Relevant files:

| File            | Responsibility                                                         |
| --------------- | ---------------------------------------------------------------------- |
| `package.json`  | Dependencies and project scripts.                                      |
| `nodemon.json`  | Development process configuration.                                     |
| `tsconfig.json` | TypeScript compiler configuration.                                     |
| `src/server.ts` | Fastify server, request parsing, webhook route, and delivery tracking. |
| `src/verify.ts` | GitHub webhook signature verification.                                 |

## Installation

Install dependencies:

```bash
pnpm install
```

## Environment Configuration

The application requires two environment variables:

| Variable                | Description                                                                   |
| ----------------------- | ----------------------------------------------------------------------------- |
| `PORT`                  | Port on which the server listens. Defaults to `3000` if not provided.         |
| `GITHUB_WEBHOOK_SECRET` | Shared secret used to verify GitHub webhook signatures. Required for startup. |

Create a `.env` file in the project root:

```env
PORT=3000
GITHUB_WEBHOOK_SECRET=your-generated-secret
```

Generate a random secret using OpenSSL:

```bash
openssl rand -hex 32
```

Use the generated value for `GITHUB_WEBHOOK_SECRET`.

The same secret must be configured in GitHub's webhook settings.

Do not commit `.env` or expose the secret.

## Running Locally

Start the development server:

```bash
pnpm dev
```

The development script invokes `nodemon`. Refer to `nodemon.json` to understand how the TypeScript application is executed and monitored.

The package also provides a production start command:

```bash
pnpm start
```

This executes:

```bash
node dist/server.js
```

The compiled file must exist before running this command.

Check `tsconfig.json` for the compiler configuration. The current `package.json` does not define a build script.

## Exposing the Local Server

GitHub cannot deliver webhooks directly to a local `localhost` address. It needs a publicly accessible HTTPS endpoint.

For local testing, Cloudflare Tunnel can expose the application without requiring a permanent public server.

Start the tunnel:

```bash
pnpm dlx cloudflared tunnel --url http://localhost:3000
```

If you configured a different `PORT`, replace `3000` with that port.

Cloudflare Tunnel will generate a temporary HTTPS URL similar to:

```text
https://<generated-subdomain>.trycloudflare.com
```

Keep the tunnel running while testing.

## Configuring the GitHub Webhook

Once the tunnel is running:

1. Open your GitHub repository.
2. Navigate to **Settings → Webhooks**.
3. Select **Add webhook**.
4. Configure the following fields:

| Field        | Value                                                             |
| ------------ | ----------------------------------------------------------------- |
| Payload URL  | `https://<generated-subdomain>.trycloudflare.com/webhooks/github` |
| Content type | `application/json`                                                |
| Secret       | The exact value of `GITHUB_WEBHOOK_SECRET` from `.env`            |
| Events       | Select the repository events you want to test.                    |

Select **Send me everything** if you want to test deliveries across different event types, or select individual events.

Make sure **Active** is enabled and click **Add webhook**.

After triggering an event, open **Recent Deliveries** to inspect the delivery request and response.

GitHub also provides an option to redeliver an existing webhook.

**Note:** The receiver currently verifies signatures and delivery IDs. It does not implement event-specific processing. The event name is currently used for logging.

## Endpoint Contract

The receiver exposes the following webhook endpoint:

`POST /webhooks/github`

### Required Headers

| Header                | Purpose                                                    |
| --------------------- | ---------------------------------------------------------- |
| `X-GitHub-Delivery`   | Identifies the webhook delivery.                           |
| `X-GitHub-Event`      | Identifies the event type. Used for logging.               |
| `X-Hub-Signature-256` | Contains the HMAC SHA-256 signature used for verification. |

The request must use `application/json`.

### Request Verification

The receiver performs the following checks:

1. Checks that `X-GitHub-Delivery` exists and is not empty.
2. Retrieves the original request body.
3. Checks that the signature header is present.
4. Calculates the expected HMAC SHA-256 signature using `GITHUB_WEBHOOK_SECRET` and the raw request body.
5. Compares the expected signature with the received signature.
6. Checks whether the delivery ID has already been accepted.
7. Records the delivery ID and returns an acceptance response.

The raw request body is retained during parsing because signature verification must use the original request bytes rather than a re-serialized JSON object.

### HTTP Responses

| Status             | Condition                                                                      |
| ------------------ | ------------------------------------------------------------------------------ |
| `200 OK`           | Signature is valid and the delivery ID has not previously been accepted.       |
| `400 Bad Request`  | `X-GitHub-Delivery` is missing or empty.                                       |
| `401 Unauthorized` | Signature header or raw body is missing, or signature verification fails.      |
| `409 Conflict`     | The delivery ID has already been accepted during the current process lifetime. |

Example successful response:

```json
{
  "status": "accepted",
  "deliveryId": "delivery-id"
}
```

Example duplicate response:

```json
{
  "error": "Duplicate delivery",
  "deliveryId": "delivery-id"
}
```

## Delivery Tracking

The receiver currently uses an in-memory JavaScript `Set` to track accepted delivery IDs.

This provides single-process duplicate detection:

- A delivery ID is recorded after successful signature verification.
- A repeated delivery ID receives `409 Conflict`.
- Different delivery IDs can be accepted independently.
- All recorded IDs are lost when the application process restarts.

This is not persistent storage. Duplicate detection does not survive application restarts.

## Local Verification

You can test signature verification and duplicate delivery handling without sending requests through GitHub.

Make sure the application is running and `.env` contains the required variables.

Load the environment variables:

```bash
set -a
source .env
set +a
```

Prepare a test payload and generate its signature:

```bash
URL="http://localhost:${PORT:-3000}/webhooks/github"

BODY='{"ref":"refs/heads/main"}'

SIG="sha256=$(printf '%s' "$BODY" |
  openssl dgst -sha256 \
    -hmac "$GITHUB_WEBHOOK_SECRET" |
  awk '{print $2}')"

ID="11111111-1111-4111-8111-111111111111"
```

### 1. First Delivery

Send a valid request:

```bash
curl -i -X POST "$URL" \
  -H "Content-Type: application/json" \
  -H "X-GitHub-Event: push" \
  -H "X-GitHub-Delivery: $ID" \
  -H "X-Hub-Signature-256: $SIG" \
  --data-raw "$BODY"
```

Expected result: `200 OK`.

### 2. Duplicate Delivery

Send the exact same request again, keeping the same delivery ID:

```bash
curl -i -X POST "$URL" \
  -H "Content-Type: application/json" \
  -H "X-GitHub-Event: push" \
  -H "X-GitHub-Delivery: $ID" \
  -H "X-Hub-Signature-256: $SIG" \
  --data-raw "$BODY"
```

Expected result: `409 Conflict`.

The duplicate is detected because its delivery ID has already been recorded in the running application.

Restarting the application clears the in-memory delivery store, so the same test ID can be accepted again.

## Official GitHub Documentation

Use the official documentation for additional information about webhook configuration, delivery behavior, signature verification, and event payloads.

- [Webhooks overview](https://docs.github.com/en/webhooks)
- [Creating repository webhooks](https://docs.github.com/en/webhooks/using-webhooks/creating-webhooks)
- [Validating webhook deliveries](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries)
- [Webhook events and payloads](https://docs.github.com/en/webhooks/webhook-events-and-payloads)
