import { test } from "node:test";
import assert from "node:assert/strict";
import { Miniflare, convertV4MiniflareOptions, type WebSocket } from "miniflare";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PollData } from "../src/engine.js";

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
    const queue: Array<{ type: string; poll?: PollData }> = [];
    const waiters: Array<(v: { type: string; poll?: PollData }) => void> = [];
    ws.addEventListener("message", ev => {
      const msg = JSON.parse(String(ev.data)) as { type: string; poll?: PollData };
      const w = waiters.shift();
      if (w) w(msg);
      else queue.push(msg);
    });
    const next = () =>
      queue.length
        ? Promise.resolve(queue.shift()!)
        : new Promise<{ type: string; poll?: PollData }>((resolve, reject) => {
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
    // 1. Create a real poll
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
