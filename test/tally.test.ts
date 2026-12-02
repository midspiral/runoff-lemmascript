import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyPollOp,
  computeFullRunoff,
  getBallotLabel,
  redactPollForPublic,
  type PollData,
} from "../src/engine.js";
import { ballotConservation, firstActiveChoice, redactionPreservesCounts } from "../src/tally.js";
import { getSavedRecentPolls, rememberPoll } from "../src/store.js";

test("multi-round instant runoff eliminates lowest candidate and transfers votes to second choice", () => {
  const candidates = ["Ramen", "Tacos", "Sushi"];
  const ballots = [
    { voterId: "alice", ranking: ["Ramen", "Tacos"] },
    { voterId: "bob", ranking: ["Ramen", "Tacos"] },
    { voterId: "carol", ranking: ["Sushi", "Tacos"] },
    { voterId: "dave", ranking: ["Sushi", "Tacos"] },
    { voterId: "erin", ranking: ["Tacos", "Sushi"] },
  ];

  // Round 1: Ramen 2, Tacos 1, Sushi 2 (active 5, need 3) -> Tacos eliminated!
  // Round 2: Erin's vote transfers Tacos -> Sushi -> Sushi wins 3-2!
  const res = computeFullRunoff(candidates, ballots);
  assert.equal(res.rounds.length, 2);
  assert.equal(res.rounds[0].outcome.tag, "eliminate");
  if (res.rounds[0].outcome.tag === "eliminate") {
    assert.equal(res.rounds[0].outcome.candidate, "Tacos");
  }
  assert.equal(res.finalOutcome.tag, "winner");
  if (res.finalOutcome.tag === "winner") {
    assert.equal(res.finalOutcome.candidate, "Sushi");
    assert.equal(res.finalOutcome.votes, 3);
    assert.equal(res.finalOutcome.activeVotes, 5);
  }
  assert.ok(res.rounds.every(r => r.conserved));
});

test("revoting overwrites voter ballot without duplicating, and closed polls reject late votes", () => {
  let poll: PollData = {
    id: "p1",
    question: "Dinner?",
    candidates: ["A", "B", "C"],
    status: "open",
    ballots: [],
    createdAt: 1,
  };

  let step = applyPollOp(poll, { kind: "vote", voterId: "alice", ranking: ["A", "B"] });
  assert.equal(step.accepted, true);
  poll = step.poll;

  step = applyPollOp(poll, { kind: "vote", voterId: "alice", ranking: ["C", "B"] });
  assert.equal(step.accepted, true);
  poll = step.poll;
  assert.equal(poll.ballots.length, 1);
  assert.deepEqual(poll.ballots[0].ranking, ["C", "B"]);

  step = applyPollOp(poll, { kind: "close" });
  assert.equal(step.accepted, true);
  poll = step.poll;

  const late = applyPollOp(poll, { kind: "vote", voterId: "bob", ranking: ["A"] });
  assert.equal(late.accepted, false);
  assert.equal(late.poll.ballots.length, 1);
});

test("email-verified poll enforces verified identity, optional display names, and wire-level email redaction", () => {
  let poll: PollData = {
    id: "p-email",
    question: "Next talk?",
    candidates: ["Formal", "Systems", "ML"],
    status: "open",
    authMode: "email",
    ballots: [],
    voterLabels: {},
    createdAt: 1,
  };

  // Unverified vote rejected
  const unverified = applyPollOp(poll, {
    kind: "vote",
    voterId: "alice@example.com",
    verifiedEmail: "",
    ranking: ["Formal"],
  });
  assert.equal(unverified.accepted, false);

  // Impersonation rejected (verified as alice, claiming bob)
  const spoof = applyPollOp(poll, {
    kind: "vote",
    voterId: "bob@example.com",
    verifiedEmail: "alice@example.com",
    ranking: ["Formal"],
  });
  assert.equal(spoof.accepted, false);

  // Alice votes with optional display name "Alice"
  const v1 = applyPollOp(poll, {
    kind: "vote",
    voterId: "alice@example.com",
    verifiedEmail: "alice@example.com",
    displayName: "Alice",
    ranking: ["Formal", "Systems"],
  });
  assert.equal(v1.accepted, true);
  poll = v1.poll;

  // Bob votes leaving display name blank -> full email shown
  const v2 = applyPollOp(poll, {
    kind: "vote",
    voterId: "bob@example.com",
    verifiedEmail: "bob@example.com",
    displayName: "",
    ranking: ["Systems", "ML"],
  });
  assert.equal(v2.accepted, true);
  poll = v2.poll;

  // Wire-level redaction hides Alice's email completely while showing Bob's full email
  const opaqueMap: Record<string, string> = {
    "alice@example.com": "v:alice1234",
    "bob@example.com": "v:bob5678",
  };
  const publicPoll = redactPollForPublic(poll, email => opaqueMap[email]);
  assert.equal(JSON.stringify(publicPoll).includes("alice@example.com"), false);
  assert.equal(publicPoll.ballots[0].voterId, "v:alice1234");
  assert.equal(getBallotLabel(publicPoll, publicPoll.ballots[0].voterId), "Alice");
  assert.equal(publicPoll.ballots[1].voterId, "bob@example.com");
  assert.equal(getBallotLabel(publicPoll, publicPoll.ballots[1].voterId), "bob@example.com");

  // Verified tally invariance under redaction
  for (const cand of poll.candidates) {
    assert.equal(redactionPreservesCounts(poll.ballots, publicPoll.ballots, new Set(), cand), true);
  }
  assert.deepEqual(
    computeFullRunoff(poll.candidates, publicPoll.ballots),
    computeFullRunoff(poll.candidates, poll.ballots),
  );

  // Alice updates her ranking and clears display name -> still 2 ballots, now shows full email
  const v3 = applyPollOp(poll, {
    kind: "vote",
    voterId: "alice@example.com",
    verifiedEmail: "alice@example.com",
    displayName: "",
    ranking: ["ML"],
  });
  assert.equal(v3.accepted, true);
  assert.equal(v3.poll.ballots.length, 2);
  const publicAfterClear = redactPollForPublic(v3.poll, email => opaqueMap[email]);
  assert.equal(publicAfterClear.ballots[0].voterId, "alice@example.com");
  assert.equal(getBallotLabel(publicAfterClear, "alice@example.com"), "alice@example.com");
});

test("scales cleanly past finite Quint bounds (500 voters, exhausted ballots, exact conservation)", () => {
  const candidates = ["C1", "C2", "C3", "C4", "C5"];
  const ballots = Array.from({ length: 500 }, (_, i) => ({
    voterId: `voter-${i}`,
    ranking:
      i < 60
        ? ["C1"]
        : i < 150
          ? ["C2", "C5"]
          : i < 260
            ? ["C3", "C4", "C5"]
            : i < 380
              ? ["C4", "C5"]
              : ["C5", "C4"],
  }));

  assert.equal(firstActiveChoice(["C1"], new Set(["C1"])), "");
  const res = computeFullRunoff(candidates, ballots);
  assert.equal(res.rounds.length, 4);
  assert.ok(res.rounds.every(r => r.conserved));
  assert.equal(ballotConservation(candidates, ballots, new Set(res.eliminated)), true);
  assert.equal(res.finalOutcome.tag, "winner");
  if (res.finalOutcome.tag === "winner") {
    assert.equal(res.finalOutcome.candidate, "C4");
    assert.equal(res.finalOutcome.votes, 230);
    assert.equal(res.finalOutcome.activeVotes, 440);
  }
});

test("rememberPoll preserves saved creatorToken when reopening a vote-only link", () => {
  const mem = new Map<string, string>();
  const orig = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => {
        mem.set(k, v);
      },
      removeItem: (k: string) => {
        mem.delete(k);
      },
    },
  });
  try {
    rememberPoll({
      code: "abc1234",
      question: "Dinner?",
      creatorToken: "secret-creator-token",
      mode: "remote",
      openedAt: 100,
    });
    rememberPoll({
      code: "abc1234",
      question: "Dinner?",
      creatorToken: undefined,
      mode: "remote",
      openedAt: 200,
    });
    const saved = getSavedRecentPolls();
    assert.equal(saved.length, 1);
    assert.equal(saved[0].creatorToken, "secret-creator-token");
    assert.equal(saved[0].openedAt, 200);
  } finally {
    if (orig) Object.defineProperty(globalThis, "localStorage", orig);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});
