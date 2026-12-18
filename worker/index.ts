import { DurableObject } from "cloudflare:workers";
import {
  applyPollOp,
  pollAuthMode,
  redactPollForPublic,
  type AuthMode,
  type PollData,
} from "../src/engine";
import { resolveVoterId } from "../src/tally";
import {
  authenticateEmailOtp,
  configurationIssue,
  sendEmailOtp,
  stytchConfigured,
  type StytchConfig,
} from "./stytch";
import { resendConfigured, sendResendOtp, type ResendConfig } from "./resend";

export interface Env extends StytchConfig, ResendConfig {
  POLLS: DurableObjectNamespace<RunoffPoll>;
  ASSETS: Fetcher;
  AUTH_SECRET?: string;
  DEV_AUTH?: string;
}

interface StoredPoll {
  poll: PollData;
  creatorHash: string;
}

export interface ViewerInfo {
  email: string;
  opaqueId: string;
  displayName: string;
}

const MAX_BYTES = 256_000;
const MAX_CANDIDATES = 20;
const MAX_BALLOTS = 500;
const OTP_TTL_SECONDS = 10 * 60;
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const DEV_FALLBACK_SECRET = "runoff-local-dev-secret-not-for-production";

const encoder = new TextEncoder();

function json(value: unknown, status = 200, cookies: string[] = []): Response {
  const headers = new Headers({
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  });
  for (const c of cookies) headers.append("Set-Cookie", c);
  return new Response(JSON.stringify(value), { status, headers });
}

async function digest(token: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", encoder.encode(token));
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
}

/** Deterministic per-poll opaque ID for wire-level redaction (guaranteed disjoint from emails). */
export async function opaqueIdFor(pollId: string, email: string): Promise<string> {
  const hex = await digest(`runoff:opaque:${pollId}:${email.trim().toLowerCase()}`);
  return `v:${hex.slice(0, 16)}`;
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

function randomSixDigitCode(): string {
  const bytes = new Uint32Array(1);
  crypto.getRandomValues(bytes);
  return String(bytes[0] % 1_000_000).padStart(6, "0");
}

function isLoopbackHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

function localDevAuth(request: Request, env: Env): boolean {
  return env.DEV_AUTH === "local" && isLoopbackHost(new URL(request.url).hostname);
}

function signingSecret(request: Request, env: Env): string | null {
  const s = env.AUTH_SECRET?.trim();
  if (s && s.length >= 16) return s;
  if (localDevAuth(request, env)) return DEV_FALLBACK_SECRET;
  return null;
}

function emailAuthProvider(
  request: Request,
  env: Env,
): "resend" | "stytch" | "development" | "unconfigured" {
  const hasSecret = signingSecret(request, env) !== null;
  if (!hasSecret) return "unconfigured";
  if (resendConfigured(env)) return "resend";
  if (stytchConfigured(env)) return "stytch";
  if (localDevAuth(request, env)) return "development";
  return "unconfigured";
}

function emailAuthMode(request: Request, env: Env): "email" | "development" | "unconfigured" {
  const p = emailAuthProvider(request, env);
  if (p === "resend" || p === "stytch") return "email";
  return p;
}

function b64urlEncode(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlDecodeBytes(input: string): Uint8Array<ArrayBuffer> | null {
  try {
    const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((input.length + 3) % 4);
    const bin = atob(padded);
    const out = new Uint8Array(new ArrayBuffer(bin.length));
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

async function signToken(payload: Record<string, unknown>, secret: string, ttlSec: number): Promise<string> {
  const body = { ...payload, exp: Math.floor(Date.now() / 1000) + ttlSec };
  const data = b64urlEncode(encoder.encode(JSON.stringify(body)));
  const sig = new Uint8Array(
    await crypto.subtle.sign("HMAC", await importHmacKey(secret), encoder.encode(data)),
  );
  return `${data}.${b64urlEncode(sig)}`;
}

async function verifyToken(token: string, secret: string): Promise<Record<string, unknown> | null> {
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const data = token.slice(0, dot);
  const sigStr = token.slice(dot + 1);
  const sigBytes = b64urlDecodeBytes(sigStr);
  if (!sigBytes) return null;
  const ok = await crypto.subtle.verify(
    "HMAC",
    await importHmacKey(secret),
    sigBytes,
    encoder.encode(data),
  );
  if (!ok) return null;
  const rawBytes = b64urlDecodeBytes(data);
  if (!rawBytes) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(rawBytes)) as Record<string, unknown>;
    if (typeof parsed.exp !== "number" || parsed.exp <= Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function cookieName(request: Request, name: string): string {
  const secure = new URL(request.url).protocol === "https:";
  return `${secure ? "__Host-" : ""}runoff_${name}`;
}

function readCookie(request: Request, name: string): string {
  const target = cookieName(request, name) + "=";
  const header = request.headers.get("Cookie");
  if (!header) return "";
  for (const part of header.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith(target)) return trimmed.slice(target.length);
  }
  return "";
}

function serializeCookie(request: Request, name: string, value: string, maxAgeSec: number): string {
  const secure = new URL(request.url).protocol === "https:";
  return `${cookieName(request, name)}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure ? "; Secure" : ""}`;
}

async function verifiedSessionEmail(request: Request, env: Env): Promise<string | null> {
  const secret = signingSecret(request, env);
  if (!secret) return null;
  const raw = readCookie(request, "session");
  if (!raw) return null;
  const payload = await verifyToken(raw, secret);
  if (!payload || payload.k !== "session" || typeof payload.email !== "string" || !payload.email) {
    return null;
  }
  return payload.email.trim().toLowerCase();
}

function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const clean = raw.trim().toLowerCase();
  if (!clean || clean.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) return null;
  return clean;
}

export class RunoffPoll extends DurableObject<Env> {
  private record: StoredPoll | undefined;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.record = await ctx.storage.get<StoredPoll>("poll");
    });
  }

  private async buildPublicPoll(poll: PollData): Promise<PollData> {
    if (pollAuthMode(poll) !== "email") return poll;
    const map = new Map<string, string>();
    for (const b of poll.ballots) {
      map.set(b.voterId, await opaqueIdFor(poll.id, b.voterId));
    }
    return redactPollForPublic(poll, email => map.get(email)!);
  }

  private async buildViewer(poll: PollData, viewerEmail: string): Promise<ViewerInfo | undefined> {
    if (pollAuthMode(poll) !== "email" || !viewerEmail) return undefined;
    const normalized = viewerEmail.trim().toLowerCase();
    return {
      email: normalized,
      opaqueId: await opaqueIdFor(poll.id, normalized),
      displayName: poll.voterLabels?.[normalized] ?? "",
    };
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

  private async broadcast() {
    if (!this.record) return;
    const publicPoll = await this.buildPublicPoll(this.record.poll);
    const payload = { type: "state", poll: publicPoll };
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
          const authMode: AuthMode = body.authMode === "email" ? "email" : "open";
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
            authMode,
            ballots: [],
            ...(authMode === "email" ? { voterLabels: {} } : {}),
            createdAt: Date.now(),
          };
          const created: StoredPoll = { poll, creatorHash: await digest(creatorToken) };
          await this.ctx.storage.put("poll", created);
          this.record = created;
          return json({ poll }, 201);
        }

        if (!this.record) return json({ error: "Poll not found." }, 404);

        if (request.method === "GET") {
          const viewerEmail = (url.searchParams.get("viewerEmail") || "").trim().toLowerCase();
          const publicPoll = await this.buildPublicPoll(this.record.poll);
          const viewer = await this.buildViewer(this.record.poll, viewerEmail);
          return json({ poll: publicPoll, ...(viewer ? { viewer } : {}) });
        }

        if (request.method === "POST" && url.pathname.endsWith("/vote")) {
          const mode = pollAuthMode(this.record.poll);
          const verifiedEmail =
            typeof body.verifiedEmail === "string" ? body.verifiedEmail.trim().toLowerCase() : "";
          const claimedVoter = String(body.voterId || "").trim().slice(0, 64);
          const displayName =
            typeof body.displayName === "string" ? body.displayName.trim().slice(0, 64) : undefined;
          const ranking = Array.isArray(body.ranking) ? body.ranking.map(x => String(x)) : [];

          if (mode === "email") {
            if (!verifiedEmail) {
              return json({ error: "Verify your email before voting in this poll." }, 401);
            }
            if (claimedVoter && claimedVoter.toLowerCase() !== verifiedEmail) {
              return json({ error: "You can only submit or update a ballot for your verified email." }, 403);
            }
          }

          const effectiveVoterId = resolveVoterId(mode, claimedVoter, verifiedEmail);

          if (
            this.record.poll.ballots.length >= MAX_BALLOTS &&
            !this.record.poll.ballots.some(b => b.voterId === effectiveVoterId)
          ) {
            return json({ error: "Poll ballot limit reached." }, 400);
          }

          const { poll: next, accepted } = applyPollOp(this.record.poll, {
            kind: "vote",
            voterId: effectiveVoterId,
            verifiedEmail,
            displayName,
            ranking,
          });
          if (accepted) {
            this.record = { ...this.record, poll: next };
            await this.ctx.storage.put("poll", this.record);
            await this.broadcast();
          }
          const publicPoll = await this.buildPublicPoll(this.record.poll);
          const viewer = await this.buildViewer(this.record.poll, verifiedEmail);
          return json(
            { accepted, poll: publicPoll, ...(viewer ? { viewer } : {}) },
            accepted ? 200 : 409,
          );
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
            await this.broadcast();
          }
          const publicPoll = await this.buildPublicPoll(this.record.poll);
          return json({ accepted, poll: publicPoll });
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
          const publicPoll = await this.buildPublicPoll(this.record.poll);
          this.send(ws, { type: "state", poll: publicPoll });
          return;
        }
        if (msg.type === "vote") {
          if (pollAuthMode(this.record.poll) === "email") {
            this.send(ws, {
              type: "error",
              message: "Email-verified polls require authenticated HTTP voting.",
            });
            return;
          }
          const voterId = String(msg.voterId || "").trim().slice(0, 64);
          const ranking = Array.isArray(msg.ranking) ? msg.ranking.map(x => String(x)) : [];
          if (
            this.record.poll.ballots.length >= MAX_BALLOTS &&
            !this.record.poll.ballots.some(b => b.voterId === voterId)
          ) {
            this.send(ws, { type: "error", message: "Poll ballot limit reached." });
            return;
          }
          const { poll: next, accepted } = applyPollOp(this.record.poll, {
            kind: "vote",
            voterId,
            ranking,
          });
          if (accepted) {
            this.record = { ...this.record, poll: next };
            await this.ctx.storage.put("poll", this.record);
            await this.broadcast();
          } else {
            const publicPoll = await this.buildPublicPoll(this.record.poll);
            this.send(ws, { type: "state", poll: publicPoll });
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

    // ── Email OTP Authentication Endpoints ───────────────────────
    if (url.pathname === "/api/auth/session" && request.method === "GET") {
      const mode = emailAuthMode(request, env);
      const email = await verifiedSessionEmail(request, env);
      return json({ email, mode });
    }

    if (url.pathname === "/api/auth/otp/send" && request.method === "POST") {
      const provider = emailAuthProvider(request, env);
      const secret = signingSecret(request, env);
      if (provider === "unconfigured" || !secret) {
        const issue = configurationIssue(env);
        if (issue) console.error("Email verification configuration issue", issue);
        return json({ error: "Email verification is not configured on this server." }, 503);
      }
      try {
        const body = (await request.json()) as { email?: unknown };
        const email = normalizeEmail(body.email);
        if (!email) return json({ error: "Enter a valid email address." }, 400);

        if (provider === "development") {
          const devCode = randomSixDigitCode();
          const challenge = await signToken(
            { k: "otp", email, methodId: "dev", devCodeHash: await digest(devCode) },
            secret,
            OTP_TTL_SECONDS,
          );
          return json(
            { sent: true, email, devCode },
            200,
            [serializeCookie(request, "otp", challenge, OTP_TTL_SECONDS)],
          );
        }

        if (provider === "resend") {
          const code = randomSixDigitCode();
          const nonce = randomCode();
          await sendResendOtp(env, email, code);
          const challenge = await signToken(
            { k: "otp", email, methodId: "resend", nonce, codeHash: await digest(`${nonce}:${code}`) },
            secret,
            OTP_TTL_SECONDS,
          );
          return json(
            { sent: true, email },
            200,
            [serializeCookie(request, "otp", challenge, OTP_TTL_SECONDS)],
          );
        }

        const { methodId } = await sendEmailOtp(env, email);
        const challenge = await signToken(
          { k: "otp", email, methodId },
          secret,
          OTP_TTL_SECONDS,
        );
        return json(
          { sent: true, email },
          200,
          [serializeCookie(request, "otp", challenge, OTP_TTL_SECONDS)],
        );
      } catch (err) {
        return json(
          { error: err instanceof Error ? err.message : "Could not send verification code." },
          502,
        );
      }
    }

    if (url.pathname === "/api/auth/otp/verify" && request.method === "POST") {
      const provider = emailAuthProvider(request, env);
      const secret = signingSecret(request, env);
      if (provider === "unconfigured" || !secret) {
        return json({ error: "Email verification is not configured on this server." }, 503);
      }
      try {
        const body = (await request.json()) as { code?: unknown };
        const code = typeof body.code === "string" ? body.code.trim() : "";
        if (!/^\d{6}$/.test(code)) {
          return json({ error: "Enter the 6-digit verification code." }, 400);
        }
        const rawChallenge = readCookie(request, "otp");
        if (!rawChallenge) {
          return json({ error: "Request a verification code in this browser first." }, 401);
        }
        const challenge = await verifyToken(rawChallenge, secret);
        if (
          !challenge ||
          challenge.k !== "otp" ||
          typeof challenge.email !== "string" ||
          typeof challenge.methodId !== "string"
        ) {
          return json({ error: "Verification code expired. Request a new code." }, 401);
        }

        let verified: { email: string } | null = null;
        if (typeof challenge.devCodeHash === "string") {
          if (provider === "development" && (await digest(code)) === challenge.devCodeHash) {
            verified = { email: challenge.email.trim().toLowerCase() };
          }
        } else if (
          challenge.methodId === "resend" &&
          typeof challenge.nonce === "string" &&
          typeof challenge.codeHash === "string"
        ) {
          if (provider === "resend" && (await digest(`${challenge.nonce}:${code}`)) === challenge.codeHash) {
            verified = { email: challenge.email.trim().toLowerCase() };
          }
        } else if (provider === "stytch") {
          verified = await authenticateEmailOtp(env, challenge.methodId, code, challenge.email);
        }

        if (!verified) {
          return json({ error: "Invalid or expired verification code." }, 401);
        }

        const sessionToken = await signToken(
          { k: "session", email: verified.email },
          secret,
          SESSION_TTL_SECONDS,
        );
        return json({ email: verified.email }, 200, [
          serializeCookie(request, "session", sessionToken, SESSION_TTL_SECONDS),
          serializeCookie(request, "otp", "", 0),
        ]);
      } catch {
        return json({ error: "Invalid verification request." }, 400);
      }
    }

    if (url.pathname === "/api/auth/logout" && request.method === "POST") {
      return json({ ok: true }, 200, [
        serializeCookie(request, "session", "", 0),
        serializeCookie(request, "otp", "", 0),
      ]);
    }

    // ── Poll Endpoints ───────────────────────────────────────────
    if (request.method === "POST" && url.pathname === "/api/polls") {
      try {
        const body = (await request.json()) as {
          question?: unknown;
          candidates?: unknown;
          authMode?: unknown;
        };
        const authMode: AuthMode = body.authMode === "email" ? "email" : "open";
        if (authMode === "email" && emailAuthMode(request, env) === "unconfigured") {
          return json(
            { error: "Email-verified polls are not configured on this server." },
            503,
          );
        }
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
              authMode,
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
      const code = match[1];
      const suffix = match[2] ?? "";
      const stub = env.POLLS.getByName(code);

      if (suffix === "/socket") {
        return stub.fetch(request);
      }

      if (suffix === "" && request.method === "GET") {
        const viewerEmail = await verifiedSessionEmail(request, env);
        const internalUrl = new URL(`/api/polls/${code}`, "https://do.internal");
        if (viewerEmail) internalUrl.searchParams.set("viewerEmail", viewerEmail);
        return stub.fetch(new Request(internalUrl.toString(), { method: "GET" }));
      }

      if (suffix === "/vote" && request.method === "POST") {
        const raw = await request.text();
        if (raw.length > MAX_BYTES) return json({ error: "Payload too large." }, 413);
        let parsed: Record<string, unknown>;
        try {
          parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
        } catch {
          return json({ error: "Invalid JSON." }, 400);
        }
        const verifiedEmail = (await verifiedSessionEmail(request, env)) ?? "";
        // Construct a clean internal DO request so client headers/body can never spoof verifiedEmail.
        return stub.fetch(
          new Request(`https://do.internal/api/polls/${code}/vote`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              voterId: parsed.voterId,
              displayName: parsed.displayName,
              ranking: parsed.ranking,
              verifiedEmail,
            }),
          }),
        );
      }

      if (suffix === "/status" && request.method === "POST") {
        const raw = await request.text();
        if (raw.length > MAX_BYTES) return json({ error: "Payload too large." }, 413);
        const auth = request.headers.get("Authorization") ?? "";
        return stub.fetch(
          new Request(`https://do.internal/api/polls/${code}/status`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(auth ? { Authorization: auth } : {}),
            },
            body: raw,
          }),
        );
      }

      return json({ error: "Unknown poll action." }, 404);
    }

    return json({ error: "Unknown route." }, 404);
  },
} satisfies ExportedHandler<Env>;
