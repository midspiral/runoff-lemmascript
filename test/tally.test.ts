import { test } from "node:test";
import assert from "node:assert/strict";
import { applyPollOp, computeFullRunoff, type PollData } from "../src/engine.js";
import { ballotConservation, firstActiveChoice } from "../src/tally.js";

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

test("scales cleanly past finite Quint bounds (500 voters, exhausted ballots, exact conservation)", () => {
  const candidates = ["C1", "C2", "C3", "C4", "C5"];
  // Distribution: C1=60 (bullet votes -> exhausts on elimination), C2=90 (-> C5), C3=110 (-> C4), C4=120, C5=120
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
