import { DurableObject } from "cloudflare:workers";
import { applyPollOp, type PollData } from "../src/engine";

interface Env {
  POLLS: DurableObjectNamespace<RunoffPoll>;
  ASSETS: Fetcher;
}

interface StoredPoll {
  poll: PollData;
  creatorHash: string;
}

const MAX_BYTES = 256_000;
const MAX_CANDIDATES = 20;
const MAX_BALLOTS = 500;

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });

async function digest(token: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
}

function randomCode(): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  const bytes = new Uint8Array(7);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => alphabet[b % alphabet.length]).join("");
}

function randomSecret(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}

export class RunoffPoll extends DurableObject<Env> {
  private record: StoredPoll | undefined;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.record = await ctx.storage.get<StoredPoll>("poll");
    });
  }

  private send(ws: WebSocket, data: unknown) {
    try {
      ws.send(JSON.stringify(data));
    } catch {
      try {
        ws.close(1011, "Connection interrupted");
      } catch {
        // ignore close failure
      }
    }
  }

  private broadcast() {
    if (!this.record) return;
    const payload = { type: "state", poll: this.record.poll };
    for (const ws of this.ctx.getWebSockets()) {
      this.send(ws, payload);
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
      return await this.ctx.blockConcurrencyWhile(async () => {
        if (!this.record) return json({ error: "Poll not found." }, 404);
        if (this.ctx.getWebSockets().length >= 128) return json({ error: "Too many open connections." }, 429);
        const pair = new WebSocketPair();
        const [client, server] = Object.values(pair);
        this.ctx.acceptWebSocket(server);
        return new Response(null, { status: 101, webSocket: client });
      });
    }

    try {
      const raw = request.method === "POST" || request.method === "PUT" ? await request.text() : "";
      if (raw.length > MAX_BYTES) return json({ error: "Payload too large." }, 413);
      const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};

      return await this.ctx.blockConcurrencyWhile(async () => {
        if (request.method === "PUT" && url.pathname.endsWith("/init")) {
          if (this.record) return json({ error: "Poll already exists." }, 409);
          const id = String(body.id || "").trim();
          const question = String(body.question || "").trim().slice(0, 160);
          const rawCandidates = Array.isArray(body.candidates) ? body.candidates : [];
          const candidates: string[] = [];
          const seen = new Set<string>();
          for (const c of rawCandidates) {
            const clean = String(c || "").trim().slice(0, 80);
            if (clean && !seen.has(clean) && candidates.length < MAX_CANDIDATES) {
              seen.add(clean);
              candidates.push(clean);
            }
          }
          if (!question || candidates.length < 2) {
            return json({ error: "Provide a question and at least 2 distinct choices." }, 400);
          }
          const creatorToken = String(body.creatorToken || "");
          if (creatorToken.length < 16) return json({ error: "Invalid creator token." }, 400);

          const poll: PollData = {
            id,
            question,
            candidates,
            status: "open",
            ballots: [],
            createdAt: Date.now(),
          };
          const created: StoredPoll = { poll, creatorHash: await digest(creatorToken) };
          await this.ctx.storage.put("poll", created);
          this.record = created;
          return json({ poll }, 201);
        }

        if (!this.record) return json({ error: "Poll not found." }, 404);

        if (request.method === "GET") {
          return json({ poll: this.record.poll });
        }

        if (request.method === "POST" && url.pathname.endsWith("/vote")) {
          const voterId = String(body.voterId || "").trim().slice(0, 64);
          const ranking = Array.isArray(body.ranking) ? body.ranking.map(x => String(x)) : [];
          if (
            this.record.poll.ballots.length >= MAX_BALLOTS &&
            !this.record.poll.ballots.some(b => b.voterId === voterId)
          ) {
            return json({ error: "Poll ballot limit reached." }, 400);
          }
          const { poll: next, accepted } = applyPollOp(this.record.poll, {
            kind: "vote",
            voterId,
            ranking,
          });
          if (accepted) {
            this.record = { ...this.record, poll: next };
            await this.ctx.storage.put("poll", this.record);
            this.broadcast();
          }
          return json({ accepted, poll: this.record.poll }, accepted ? 200 : 409);
        }

        if (request.method === "POST" && url.pathname.endsWith("/status")) {
          const auth = request.headers.get("Authorization")?.replace(/^Bearer /, "") || "";
          if (!auth || (await digest(auth)) !== this.record.creatorHash) {
            return json({ error: "Creator management link required." }, 403);
          }
          const action = body.action === "close" ? "close" : body.action === "reopen" ? "reopen" : null;
          if (!action) return json({ error: "Expected action 'close' or 'reopen'." }, 400);
          const { poll: next, accepted } = applyPollOp(this.record.poll, { kind: action });
          if (accepted) {
            this.record = { ...this.record, poll: next };
            await this.ctx.storage.put("poll", this.record);
            this.broadcast();
          }
          return json({ accepted, poll: this.record.poll });
        }

        return json({ error: "Unknown poll action." }, 404);
      });
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : "Invalid request." }, 400);
    }
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    if (typeof message !== "string" || message.length > MAX_BYTES) {
      ws.close(1009, "Message too large");
      return;
    }
    try {
      const msg = JSON.parse(message) as Record<string, unknown>;
      await this.ctx.blockConcurrencyWhile(async () => {
        if (!this.record) {
          this.send(ws, { type: "error", message: "Poll not found." });
          return;
        }
        if (msg.type === "hello") {
          this.send(ws, { type: "state", poll: this.record.poll });
          return;
        }
        if (msg.type === "vote") {
          const voterId = String(msg.voterId || "").trim().slice(0, 64);
          const ranking = Array.isArray(msg.ranking) ? msg.ranking.map(x => String(x)) : [];
          const { poll: next, accepted } = applyPollOp(this.record.poll, { kind: "vote", voterId, ranking });
          if (accepted) {
            this.record = { ...this.record, poll: next };
            await this.ctx.storage.put("poll", this.record);
            this.broadcast();
          } else {
            this.send(ws, { type: "state", poll: this.record.poll });
          }
          return;
        }
        this.send(ws, { type: "error", message: "Unknown message type." });
      });
    } catch {
      this.send(ws, { type: "error", message: "Malformed WebSocket message." });
    }
  }

  webSocketClose(ws: WebSocket, code: number) {
    try {
      ws.close(code === 1006 ? 1000 : code, "");
    } catch {
      // ignore
    }
  }

  webSocketError(ws: WebSocket) {
    try {
      ws.close(1011, "Connection interrupted");
    } catch {
      // ignore
    }
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.headers.get("Origin") && request.headers.get("Origin") !== url.origin) {
      return json({ error: "Origin not allowed." }, 403);
    }

    if (request.method === "POST" && url.pathname === "/api/polls") {
      try {
        const body = (await request.json()) as { question?: unknown; candidates?: unknown };
        const code = randomCode();
        const creatorToken = randomSecret();
        const stub = env.POLLS.getByName(code);
        const initRes = await stub.fetch(
          new Request(new URL(`/api/polls/${code}/init`, url.origin), {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              id: code,
              question: body.question,
              candidates: body.candidates,
              creatorToken,
            }),
          }),
        );
        if (!initRes.ok) return initRes;
        const { poll } = (await initRes.json()) as { poll: PollData };
        return json({ code, creatorToken, poll }, 201);
      } catch (err) {
        return json({ error: err instanceof Error ? err.message : "Invalid request." }, 400);
      }
    }

    const match = /^\/api\/polls\/([a-z0-9]{4,24})(\/socket|\/vote|\/status)?$/.exec(url.pathname);
    if (match) {
      return env.POLLS.getByName(match[1]).fetch(request);
    }

    return json({ error: "Unknown route." }, 404);
  },
} satisfies ExportedHandler<Env>;
