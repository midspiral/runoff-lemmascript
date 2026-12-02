import { test } from "node:test";
import assert from "node:assert/strict";
import { computeFullRunoff } from "../src/engine.js";
import {
  analyzeRoundElimination,
  getBallotStanding,
  majorityThreshold,
  ordinal,
} from "../src/runoffExplain.js";

test("majorityThreshold computes strict >50% vote requirement", () => {
  assert.equal(majorityThreshold(0), 0);
  assert.equal(majorityThreshold(1), 1);
  assert.equal(majorityThreshold(2), 2);
  assert.equal(majorityThreshold(5), 3);
  assert.equal(majorityThreshold(6), 4);
});

test("analyzeRoundElimination tracks transfers, exhaustions, and lowest-vote tie-breaks", () => {
  const candidates = ["Ramen", "Tacos", "Sushi", "Pizza"];
  const ballots = [
    { voterId: "Alice", ranking: ["Ramen", "Pizza"] },
    { voterId: "Bob", ranking: ["Ramen", "Sushi"] },
    { voterId: "Carol", ranking: ["Sushi", "Tacos"] },
    { voterId: "Dave", ranking: ["Sushi", "Pizza"] },
    { voterId: "Erin", ranking: ["Tacos", "Sushi"] },
    { voterId: "Frank", ranking: ["Pizza"] },
  ];

  // Round 1: Ramen 2, Tacos 1, Sushi 2, Pizza 1 -> Tacos & Pizza tie at 1; Tacos listed earlier so Tacos drops first
  const res = computeFullRunoff(candidates, ballots);
  const r1 = analyzeRoundElimination(candidates, ballots, res.rounds[0]);
  assert.ok(r1);
  assert.equal(r1.eliminatedCandidate, "Tacos");
  assert.deepEqual(r1.tiedForLowest, ["Tacos", "Pizza"]);
  assert.deepEqual(r1.transfers, [{ to: "Sushi", voters: ["Erin"] }]);
  assert.deepEqual(r1.newlyExhausted, []);

  // In Round 2, Sushi has 3 of 6 (50%, not >50%), Ramen 2, Pizza 1 -> Pizza drops, Frank exhausts!
  const r2 = analyzeRoundElimination(candidates, ballots, res.rounds[1]);
  assert.ok(r2);
  assert.equal(r2.eliminatedCandidate, "Pizza");
  assert.deepEqual(r2.tiedForLowest, ["Pizza"]);
  assert.deepEqual(r2.transfers, []);
  assert.deepEqual(r2.newlyExhausted, ["Frank"]);

  // Final standing for Erin (transferred to 2nd choice Sushi) and Frank (exhausted)
  const finalElim = new Set(res.eliminated);
  assert.deepEqual(getBallotStanding(ballots[4], finalElim), {
    activeChoice: "Sushi",
    rankIndex: 2,
    transferred: true,
  });
  assert.deepEqual(getBallotStanding(ballots[5], finalElim), {
    activeChoice: null,
    rankIndex: 0,
    transferred: true,
  });
});

test("ordinal formats preference numbers cleanly", () => {
  assert.equal(ordinal(1), "1st");
  assert.equal(ordinal(2), "2nd");
  assert.equal(ordinal(3), "3rd");
  assert.equal(ordinal(4), "4th");
  assert.equal(ordinal(11), "11th");
  assert.equal(ordinal(12), "12th");
  assert.equal(ordinal(13), "13th");
  assert.equal(ordinal(21), "21st");
});

import { getRoundAttribution, inspectBallotInRound } from "../src/runoffExplain.js";

test("inspectBallotInRound and getRoundAttribution trace crossed-out choices, transfers, and exhaustion per round", () => {
  const candidates = ["Ramen", "Tacos", "Sushi", "Wood-Fired Pizza"];
  const ballots = [
    { voterId: "Alice", ranking: ["Ramen", "Wood-Fired Pizza", "Tacos"] },
    { voterId: "Bob", ranking: ["Ramen", "Sushi"] },
    { voterId: "Carol", ranking: ["Sushi", "Tacos", "Ramen"] },
    { voterId: "Dave", ranking: ["Sushi", "Wood-Fired Pizza"] },
    { voterId: "Erin", ranking: ["Tacos", "Sushi"] },
    { voterId: "Frank", ranking: ["Wood-Fired Pizza"] },
  ];

  const res = computeFullRunoff(candidates, ballots);
  assert.equal(res.rounds.length, 3);

  // Round 1: Erin's Tacos is active-elim; Sushi is backup
  const erinR1 = inspectBallotInRound(ballots[4], res.rounds[0]);
  assert.equal(erinR1.activeChoice, "Tacos");
  assert.equal(erinR1.arrivedThisRound, false);
  assert.deepEqual(
    erinR1.pills.map(p => [p.choice, p.state]),
    [
      ["Tacos", "active-elim"],
      ["Sushi", "backup"],
    ],
  );

  // Round 2: Tacos is crossed out, Erin just moved to Sushi (2nd pick)
  const erinR2 = inspectBallotInRound(ballots[4], res.rounds[1], res.rounds[0]);
  assert.equal(erinR2.activeChoice, "Sushi");
  assert.equal(erinR2.arrivedThisRound, true);
  assert.equal(erinR2.previousChoice, "Tacos");
  assert.deepEqual(
    erinR2.pills.map(p => [p.choice, p.state]),
    [
      ["Tacos", "eliminated"],
      ["Sushi", "active"],
    ],
  );

  // Round 3: Frank's only pick (Wood-Fired Pizza) is crossed out -> just exhausted
  const frankR3 = inspectBallotInRound(ballots[5], res.rounds[2], res.rounds[1]);
  assert.equal(frankR3.activeChoice, null);
  assert.equal(frankR3.exhausted, true);
  assert.equal(frankR3.exhaustedThisRound, true);
  assert.equal(frankR3.previousChoice, "Wood-Fired Pizza");

  // Attribution in Round 3 credits Carol, Dave, Erin to Sushi and Frank to exhausted
  const attrR3 = getRoundAttribution(candidates, ballots, res.rounds[2], res.rounds[1]);
  assert.deepEqual(
    attrR3.byCandidate["Sushi"].map(v => v.voterId),
    ["Carol", "Dave", "Erin"],
  );
  assert.deepEqual(attrR3.exhausted, [{ voterId: "Frank", exhaustedThisRound: true }]);
});
