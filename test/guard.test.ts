import assert from "node:assert/strict";
import test from "node:test";
import { applyPollOp, computeFullRunoff, redactPollForPublic, type PollData } from "../src/engine.js";
import {
  PreconditionError,
  ballotConservation,
  can,
  redactBallots,
  redactionPreservesCounts,
  upsertBallot,
} from "../src/tally.guarded.js";

function sampleEmailPoll(): PollData {
  return {
    id: "poll-guard",
    question: "Team lunch?",
    candidates: ["Sushi", "Tacos", "Ramen"],
    status: "open",
    authMode: "email",
    ballots: [
      { voterId: "alice@example.com", ranking: ["Sushi", "Ramen"] },
      { voterId: "bob@example.com", ranking: ["Tacos"] },
    ],
    voterLabels: {
      "alice@example.com": "Alice",
      "bob@example.com": "Bob",
    },
    createdAt: 1,
  };
}

test("lsc guard fails closed on wire-privacy collisions in redactPollForPublic / redactBallots", () => {
  const poll = sampleEmailPoll();

  // Bug 1: broken opaqueIdFor leaks raw email -> violates disjointness (redactBallots#4)
  assert.throws(
    () => redactPollForPublic(poll, email => email),
    (err: unknown) =>
      err instanceof PreconditionError &&
      err.fn === "redactBallots" &&
      err.clauseId === "redactBallots#4",
  );

  // Bug 2: broken opaqueIdFor collides across voters -> violates distinctness (redactBallots#3)
  assert.throws(
    () => redactPollForPublic(poll, () => "v:constant-collision"),
    (err: unknown) =>
      err instanceof PreconditionError &&
      err.fn === "redactBallots" &&
      err.clauseId === "redactBallots#3",
  );

  // Bug 3: mismatched array lengths -> caught by redactBallots#0 / #1
  assert.throws(
    () => redactBallots("email", poll.ballots, ["v:only-one"], [true, true]),
    (err: unknown) =>
      err instanceof PreconditionError &&
      err.fn === "redactBallots" &&
      err.clauseId === "redactBallots#0",
  );

  // Valid disjoint opaque IDs pass cleanly
  const safe = redactPollForPublic(poll, email => `v:${email.split("@")[0]}`);
  assert.deepEqual(
    safe.ballots.map(b => b.voterId),
    ["v:alice", "v:bob"],
  );
});

test("lsc guard fails closed on malformed candidates or unknown rankings in computeFullRunoff / ballotConservation", () => {
  // Empty candidate string -> ballotConservation#0
  assert.throws(
    () => computeFullRunoff(["Sushi", ""], [{ voterId: "a", ranking: ["Sushi"] }]),
    (err: unknown) =>
      err instanceof PreconditionError &&
      err.fn === "ballotConservation" &&
      err.clauseId === "ballotConservation#0",
  );

  // Duplicate candidates -> would double-count votes in sumActiveVotes! Caught by ballotConservation#1
  assert.throws(
    () => computeFullRunoff(["Sushi", "Sushi"], [{ voterId: "a", ranking: ["Sushi"] }]),
    (err: unknown) =>
      err instanceof PreconditionError &&
      err.fn === "ballotConservation" &&
      err.clauseId === "ballotConservation#1",
  );

  // Ballot referencing an unknown candidate -> would break conservation! Caught by ballotConservation#2
  assert.throws(
    () => computeFullRunoff(["Sushi", "Tacos"], [{ voterId: "a", ranking: ["Ghost"] }]),
    (err: unknown) =>
      err instanceof PreconditionError &&
      err.fn === "ballotConservation" &&
      err.clauseId === "ballotConservation#2",
  );

  // Valid inputs pass and preserve conservation
  assert.equal(
    ballotConservation(["Sushi", "Tacos"], [{ voterId: "a", ranking: ["Sushi"] }], new Set()),
    true,
  );
});

test("lsc guard fails closed on corrupted duplicate ballots in applyPollOp / upsertBallot", () => {
  // Corrupted storage containing two ballots for the same voterId -> caught by upsertBallot#1
  const corrupted: PollData = {
    id: "corrupt",
    question: "Q",
    candidates: ["A", "B"],
    status: "open",
    authMode: "open",
    ballots: [
      { voterId: "alice", ranking: ["A"] },
      { voterId: "alice", ranking: ["B"] },
    ],
    createdAt: 1,
  };

  assert.throws(
    () =>
      applyPollOp(corrupted, {
        kind: "vote",
        voterId: "bob",
        ranking: ["B"],
      }),
    (err: unknown) =>
      err instanceof PreconditionError &&
      err.fn === "upsertBallot" &&
      err.clauseId === "upsertBallot#1",
  );

  // Empty voterId -> caught by upsertBallot#0
  assert.throws(
    () => upsertBallot([], "", ["A"]),
    (err: unknown) =>
      err instanceof PreconditionError &&
      err.fn === "upsertBallot" &&
      err.clauseId === "upsertBallot#0",
  );
});

test("lsc guard catches altered rankings in redactionPreservesCounts and exposes can.* preflight checks", () => {
  const original = [{ voterId: "alice@example.com", ranking: ["Sushi"] }];
  const tampered = [{ voterId: "v:alice", ranking: ["Tacos"] }];

  assert.throws(
    () => redactionPreservesCounts(original, tampered, new Set(), "Sushi"),
    (err: unknown) =>
      err instanceof PreconditionError &&
      err.fn === "redactionPreservesCounts" &&
      err.clauseId === "redactionPreservesCounts#1",
  );

  assert.equal(can.ballotConservation(["A", "B"], [{ voterId: "v1", ranking: ["A"] }], new Set()), true);
  assert.equal(can.ballotConservation(["A", "A"], [{ voterId: "v1", ranking: ["A"] }], new Set()), false);
  assert.equal(
    can.redactBallots("email", original, ["alice@example.com"], [true]),
    false,
  );
  assert.equal(
    can.redactBallots("email", original, ["v:alice"], [true]),
    true,
  );
});
