import { test } from "node:test";
import assert from "node:assert/strict";
import { Miniflare, convertV4MiniflareOptions, type WebSocket } from "miniflare";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PollData } from "../src/engine.js";
import type { ViewerInfo } from "../src/store.js";

/** Tiny cookie jar for simulating separate browser clients against Miniflare. */
class CookieJar {
  private cookies = new Map<string, string>();

  absorb(res: { headers: { getSetCookie?(): string[] } }) {
    const setCookies = res.headers.getSetCookie?.() ?? [];
    for (const line of setCookies) {
      const [pair, ...attrs] = line.split(";").map(s => s.trim());
      const eq = pair.indexOf("=");
      if (eq <= 0) continue;
      const name = pair.slice(0, eq);
      const val = pair.slice(eq + 1);
      const maxAge = attrs.find(a => a.toLowerCase().startsWith("max-age="));
      if (maxAge && maxAge.split("=")[1] === "0") {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, val);
      }
    }
  }

  header(): string {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
  }
}

test("real Worker + Durable Object: create poll, live WebSocket fan-out, revote, creator auth, close lock, durable restart", async () => {
  const dir = mkdtempSync(join(tmpdir(), "runoff-worker-"));
  const make = () =>
    new Miniflare({
      ...convertV4MiniflareOptions({
        name: "runoff-test",
        modules: true,
        scriptPath: "dist/worker/index.js",
        compatibilityDate: "2026-11-27",
        durableObjects: { POLLS: { className: "RunoffPoll", useSQLite: true } },
        durableObjectsPersist: dir,
      }),
      resourcePersistencePath: dir,
    });

  let mf = make();
  const sockets: WebSocket[] = [];

  async function openSocket(code: string) {
    const res = await mf.dispatchFetch(`http://runoff.test/api/polls/${code}/socket`, {
      headers: { Upgrade: "websocket" },
    });
    assert.equal(res.status, 101);
    const ws = res.webSocket!;
    ws.accept();
    sockets.push(ws);
    const queue: Array<{ type: string; poll?: PollData; message?: string }> = [];
    const waiters: Array<(v: { type: string; poll?: PollData; message?: string }) => void> = [];
    ws.addEventListener("message", ev => {
      const msg = JSON.parse(String(ev.data)) as { type: string; poll?: PollData; message?: string };
      const w = waiters.shift();
      if (w) w(msg);
      else queue.push(msg);
    });
    const next = () =>
      queue.length
        ? Promise.resolve(queue.shift()!)
        : new Promise<{ type: string; poll?: PollData; message?: string }>((resolve, reject) => {
            const t = setTimeout(() => reject(new Error("Timed out waiting for WS state")), 4000);
            waiters.push(v => {
              clearTimeout(t);
              resolve(v);
            });
          });
    ws.send(JSON.stringify({ type: "hello" }));
    const first = await next();
    assert.equal(first.type, "state");
    return { ws, next };
  }

  try {
    // 1. Create a real open poll
    const createRes = await mf.dispatchFetch("http://runoff.test/api/polls", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: "Friday dinner?", candidates: ["Ramen", "Tacos", "Sushi"] }),
    });
    assert.equal(createRes.status, 201);
    const { code, creatorToken } = (await createRes.json()) as {
      code: string;
      creatorToken: string;
      poll: PollData;
    };

    // 2. Two browsers connect live via WebSockets
    const clientA = await openSocket(code);
    const clientB = await openSocket(code);

    // 3. Alice votes over HTTP -> both WebSocket clients receive the live update
    const vote1 = await mf.dispatchFetch(`http://runoff.test/api/polls/${code}/vote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ voterId: "Alice", ranking: ["Ramen", "Tacos"] }),
    });
    assert.equal(vote1.status, 200);
    assert.equal((await clientA.next()).poll?.ballots.length, 1);
    assert.equal((await clientB.next()).poll?.ballots.length, 1);

    // 4. Alice revotes over WS -> still 1 ballot, updated ranking broadcast to both
    clientA.ws.send(JSON.stringify({ type: "vote", voterId: "Alice", ranking: ["Sushi", "Tacos"] }));
    const revoteA = await clientA.next();
    const revoteB = await clientB.next();
    assert.equal(revoteA.poll?.ballots.length, 1);
    assert.deepEqual(revoteB.poll?.ballots[0].ranking, ["Sushi", "Tacos"]);

    // 5. Wrong creator token cannot close the poll (403)
    const badClose = await mf.dispatchFetch(`http://runoff.test/api/polls/${code}/status`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer wrong-token" },
      body: JSON.stringify({ action: "close" }),
    });
    assert.equal(badClose.status, 403);

    // 6. Real creator closes poll -> broadcast to clients; late vote rejected (409)!
    const closeRes = await mf.dispatchFetch(`http://runoff.test/api/polls/${code}/status`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${creatorToken}` },
      body: JSON.stringify({ action: "close" }),
    });
    assert.equal(closeRes.status, 200);
    assert.equal((await clientA.next()).poll?.status, "closed");
    assert.equal((await clientB.next()).poll?.status, "closed");

    const lateVote = await mf.dispatchFetch(`http://runoff.test/api/polls/${code}/vote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ voterId: "Bob", ranking: ["Ramen"] }),
    });
    assert.equal(lateVote.status, 409);

    // 7. Durable Object restart preserves poll & ballots
    for (const ws of sockets) {
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
    await mf.dispose();
    mf = make();

    const afterRestart = await mf.dispatchFetch(`http://runoff.test/api/polls/${code}`);
    assert.equal(afterRestart.status, 200);
    const { poll: persisted } = (await afterRestart.json()) as { poll: PollData };
    assert.equal(persisted.status, "closed");
    assert.equal(persisted.ballots.length, 1);
    assert.deepEqual(persisted.ballots[0].ranking, ["Sushi", "Tacos"]);
  } finally {
    for (const ws of sockets) {
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
    await mf.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("email-verified poll: OTP handshake, cross-browser/replay rejection, impersonation rejection, WS vote block, wire-level redaction, and durability", async () => {
  const dir = mkdtempSync(join(tmpdir(), "runoff-email-worker-"));
  const make = (bindings: Record<string, string>) =>
    new Miniflare({
      ...convertV4MiniflareOptions({
        name: "runoff-email-test",
        modules: true,
        scriptPath: "dist/worker/index.js",
        compatibilityDate: "2026-11-27",
        bindings,
        durableObjects: { POLLS: { className: "RunoffPoll", useSQLite: true } },
        durableObjectsPersist: dir,
      }),
      resourcePersistencePath: dir,
    });

  // First confirm fail-closed when email auth is unconfigured
  let mf = make({});
  const sockets: WebSocket[] = [];
  const origin = "http://127.0.0.1:8787";

  try {
    const unconfigured = await mf.dispatchFetch(`${origin}/api/polls`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        question: "Board vote?",
        candidates: ["Option A", "Option B"],
        authMode: "email",
      }),
    });
    assert.equal(unconfigured.status, 503);
    await mf.dispose();

    // Now boot with loopback dev OTP + AUTH_SECRET
    const bindings = {
      DEV_AUTH: "local",
      AUTH_SECRET: "test-secret-key-at-least-32-chars-long",
    };
    mf = make(bindings);

    const browserA = new CookieJar();
    const browserB = new CookieJar();

    const fetchAs = async (
      jar: CookieJar,
      path: string,
      init: { method?: string; headers?: Record<string, string>; body?: string } = {},
    ) => {
      const headers: Record<string, string> = { ...(init.headers ?? {}) };
      const cookie = jar.header();
      if (cookie) headers["Cookie"] = cookie;
      const res = await mf.dispatchFetch(`${origin}${path}`, {
        method: init.method,
        headers,
        body: init.body,
      });
      jar.absorb(res);
      return res;
    };

    // 1. Create an email-verified poll (no creator login required)
    const createRes = await mf.dispatchFetch(`${origin}/api/polls`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        question: "Committee pick?",
        candidates: ["Ramen", "Tacos", "Sushi"],
        authMode: "email",
      }),
    });
    assert.equal(createRes.status, 201);
    const { code, creatorToken, poll: createdPoll } = (await createRes.json()) as {
      code: string;
      creatorToken: string;
      poll: PollData;
    };
    assert.equal(createdPoll.authMode, "email");

    // 2. Connect a WebSocket listener as Browser B (unauthenticated viewer)
    const wsRes = await mf.dispatchFetch(`${origin}/api/polls/${code}/socket`, {
      headers: { Upgrade: "websocket" },
    });
    assert.equal(wsRes.status, 101);
    const ws = wsRes.webSocket!;
    ws.accept();
    sockets.push(ws);
    const queue: Array<{ type: string; poll?: PollData; message?: string }> = [];
    const waiters: Array<(v: { type: string; poll?: PollData; message?: string }) => void> = [];
    ws.addEventListener("message", ev => {
      const msg = JSON.parse(String(ev.data)) as { type: string; poll?: PollData; message?: string };
      const w = waiters.shift();
      if (w) w(msg);
      else queue.push(msg);
    });
    const nextWs = () =>
      queue.length
        ? Promise.resolve(queue.shift()!)
        : new Promise<{ type: string; poll?: PollData; message?: string }>((resolve, reject) => {
            const t = setTimeout(() => reject(new Error("Timed out waiting for WS frame")), 4000);
            waiters.push(v => {
              clearTimeout(t);
              resolve(v);
            });
          });
    ws.send(JSON.stringify({ type: "hello" }));
    assert.equal((await nextWs()).type, "state");

    // 3. Unauthenticated HTTP vote rejected (401) & WS vote rejected (error frame)
    const unauthVote = await fetchAs(browserA, `/api/polls/${code}/vote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ voterId: "alice@example.com", ranking: ["Ramen"] }),
    });
    assert.equal(unauthVote.status, 401);

    ws.send(JSON.stringify({ type: "vote", voterId: "alice@example.com", ranking: ["Ramen"] }));
    const wsErr = await nextWs();
    assert.equal(wsErr.type, "error");

    // 4. Browser A requests Email OTP -> sets HttpOnly otp cookie
    const sendA = await fetchAs(browserA, "/api/auth/otp/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "Alice@Example.com" }),
    });
    assert.equal(sendA.status, 200);
    const { devCode: codeA } = (await sendA.json()) as { sent: boolean; email: string; devCode: string };
    assert.match(codeA, /^\d{6}$/);

    // Wrong code on Browser A rejected (401)
    const wrongCode = await fetchAs(browserA, "/api/auth/otp/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: codeA === "000000" ? "111111" : "000000" }),
    });
    assert.equal(wrongCode.status, 401);

    // Cross-browser hijack: Browser B tries to verify Browser A's code -> rejected (401)!
    const crossBrowser = await fetchAs(browserB, "/api/auth/otp/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: codeA }),
    });
    assert.equal(crossBrowser.status, 401);

    // Browser A verifies with the real code -> succeeds & sets HttpOnly session cookie
    const verifyA = await fetchAs(browserA, "/api/auth/otp/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: codeA }),
    });
    assert.equal(verifyA.status, 200);
    assert.deepEqual(await verifyA.json(), { email: "alice@example.com" });

    // Replaying the same code fails (otp cookie cleared)
    const replayA = await fetchAs(browserA, "/api/auth/otp/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: codeA }),
    });
    assert.equal(replayA.status, 401);

    // 5. Impersonation attempt: Browser A (alice@example.com) claims bob@example.com -> 403!
    const spoofVote = await fetchAs(browserA, `/api/polls/${code}/vote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ voterId: "bob@example.com", ranking: ["Ramen"] }),
    });
    assert.equal(spoofVote.status, 403);

    // 6. Browser A votes with optional displayName "Alice" -> wire-level email redaction!
    const voteA = await fetchAs(browserA, `/api/polls/${code}/vote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ displayName: "Alice", ranking: ["Ramen", "Sushi"] }),
    });
    assert.equal(voteA.status, 200);
    const voteAData = (await voteA.json()) as {
      accepted: boolean;
      poll: PollData;
      viewer: ViewerInfo;
    };
    assert.equal(voteAData.accepted, true);
    assert.equal(voteAData.viewer.email, "alice@example.com");
    assert.equal(voteAData.viewer.displayName, "Alice");
    assert.equal(JSON.stringify(voteAData.poll).includes("alice@example.com"), false);
    assert.equal(voteAData.poll.ballots[0].voterId, voteAData.viewer.opaqueId);
    assert.equal(voteAData.poll.voterLabels?.[voteAData.viewer.opaqueId], "Alice");

    // WebSocket broadcast to Browser B also redacts Alice's email!
    const wsUpdate1 = await nextWs();
    assert.equal(wsUpdate1.type, "state");
    assert.equal(JSON.stringify(wsUpdate1.poll).includes("alice@example.com"), false);
    assert.equal(wsUpdate1.poll?.ballots.length, 1);

    // Public GET as unauthenticated Browser B also redacts Alice's email!
    const publicGetB = await fetchAs(browserB, `/api/polls/${code}`);
    const publicGetBData = (await publicGetB.json()) as { poll: PollData; viewer?: ViewerInfo };
    assert.equal(publicGetBData.viewer, undefined);
    assert.equal(JSON.stringify(publicGetBData.poll).includes("alice@example.com"), false);

    // 7. Browser B verifies bob@example.com and votes with NO display name -> full email shown!
    const sendB = await fetchAs(browserB, "/api/auth/otp/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "bob@example.com" }),
    });
    const { devCode: codeB } = (await sendB.json()) as { devCode: string };
    const verifyB = await fetchAs(browserB, "/api/auth/otp/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: codeB }),
    });
    assert.equal(verifyB.status, 200);

    const voteB = await fetchAs(browserB, `/api/polls/${code}/vote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ displayName: "", ranking: ["Sushi", "Tacos"] }),
    });
    assert.equal(voteB.status, 200);
    const wsUpdate2 = await nextWs();
    assert.equal(wsUpdate2.poll?.ballots.length, 2);
    assert.equal(wsUpdate2.poll?.ballots[1].voterId, "bob@example.com");

    // 8. Browser A updates her ranking & clears display name -> still 2 ballots, now shows alice@example.com
    const revoteA = await fetchAs(browserA, `/api/polls/${code}/vote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ displayName: "", ranking: ["Tacos", "Sushi"] }),
    });
    assert.equal(revoteA.status, 200);
    const wsUpdate3 = await nextWs();
    assert.equal(wsUpdate3.poll?.ballots.length, 2);
    assert.equal(wsUpdate3.poll?.ballots[0].voterId, "alice@example.com");
    assert.deepEqual(wsUpdate3.poll?.ballots[0].ranking, ["Tacos", "Sushi"]);

    // Set display name back to "Alice N." before restart to test persistence of redaction!
    const relabelA = await fetchAs(browserA, `/api/polls/${code}/vote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ displayName: "Alice N.", ranking: ["Tacos", "Sushi"] }),
    });
    assert.equal(relabelA.status, 200);
    await nextWs();

    // 9. Logout clears Browser A's session -> subsequent vote rejected (401)
    const logoutA = await fetchAs(browserA, "/api/auth/logout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal(logoutA.status, 200);
    const afterLogout = await fetchAs(browserA, `/api/polls/${code}/vote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ranking: ["Ramen"] }),
    });
    assert.equal(afterLogout.status, 401);

    // 10. Creator closes poll via private creatorToken (no creator sign-in needed) -> Bob's late vote 409
    const closeRes = await mf.dispatchFetch(`${origin}/api/polls/${code}/status`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${creatorToken}` },
      body: JSON.stringify({ action: "close" }),
    });
    assert.equal(closeRes.status, 200);
    await nextWs();

    const lateVoteB = await fetchAs(browserB, `/api/polls/${code}/vote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ranking: ["Ramen"] }),
    });
    assert.equal(lateVoteB.status, 409);

    // 11. Durable Object restart preserves authMode, canonical ballots, and wire redaction!
    for (const s of sockets) {
      try {
        s.close();
      } catch {
        // ignore
      }
    }
    await mf.dispose();
    mf = make(bindings);

    const afterRestart = await mf.dispatchFetch(`${origin}/api/polls/${code}`);
    assert.equal(afterRestart.status, 200);
    const { poll: persisted } = (await afterRestart.json()) as { poll: PollData };
    assert.equal(persisted.authMode, "email");
    assert.equal(persisted.status, "closed");
    assert.equal(persisted.ballots.length, 2);
    assert.equal(JSON.stringify(persisted).includes("alice@example.com"), false);
    assert.equal(persisted.voterLabels?.[persisted.ballots[0].voterId], "Alice N.");
    assert.equal(persisted.ballots[1].voterId, "bob@example.com");
  } finally {
    for (const s of sockets) {
      try {
        s.close();
      } catch {
        // ignore
      }
    }
    await mf.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});
