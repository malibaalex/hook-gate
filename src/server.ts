import Fastify from "fastify";
import "dotenv/config";
import verifyGitHubSignature from "./verify.js";

const PORT = Number(process.env.PORT ?? 3000);
const WEBHOOK_SECRET = process.env.GITHUB_WEBHOOK_SECRET ?? "";

if (!WEBHOOK_SECRET) {
  throw new Error("GITHUB_WEBHOOK_SECRET is required");
}

const rawBodies = new WeakMap<object, Buffer>();

const app = Fastify({
  logger: {
    redact: ['req.headers["x-hub-signature-256"]'],
  },
});

// Single-process A1 idempotency store (resets on restart).
const seenDeliveries = new Set<string>();

app.addContentTypeParser(
  "application/json",
  { parseAs: "buffer" },
  (req, body, done) => {
    const raw = body as Buffer;

    rawBodies.set(req, raw);
    try {
      const parsed = body.length > 0 ? JSON.parse(body.toString("utf8")) : {};
      done(null, parsed);
    } catch (err) {
      done(err as Error, undefined);
    }
  },
);

app.post("/", async () => {
  status: "ok";
});

app.post("/webhooks/github", async (request, reply) => {
  const deliveryId = request.headers["x-github-delivery"];
  const eventName = request.headers["x-github-event"];
  const signature = request.headers["x-hub-signature-256"];
  const rawBody = rawBodies.get(request);

  if (typeof deliveryId !== "string" || deliveryId.trim() === "") {
    return reply.code(400).send({ error: "Missing X-GitHub-Delivery" });
  }

  if (!rawBody || typeof signature !== "string") {
    return reply.code(401).send({ error: "Missing signature or raw body" });
  }

  if (!verifyGitHubSignature(WEBHOOK_SECRET, rawBody, signature)) {
    request.log.warn({ deliveryId, eventName }, "Invalid signature");
    return reply.code(401).send({ error: "Invalid signature" });
  }

  if (seenDeliveries.has(deliveryId)) {
    request.log.info({ deliveryId, eventName }, "Duplicate delivery");
    return reply.code(409).send({ error: "Duplicate delivery", deliveryId });
  }

  seenDeliveries.add(deliveryId);
  request.log.info({ deliveryId, eventName }, "Webhook verified and accepted");

  return reply.code(200).send({ status: "accepted", deliveryId });
});

await app.listen({ port: PORT, host: "0.0.0.0" });
