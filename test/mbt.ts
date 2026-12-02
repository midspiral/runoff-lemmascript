/**
 * Async Model-Based Testing (`lemmascript-quint/connect`) for Runoff.
 *
 * Replays Quint `--mbt` ITF traces from `specs/runoff.qnt` step-by-step against
 * the REAL `RunoffSession` + LemmaScript-verified `src/tally.ts`, asserting
 * exact canonical state equality after every transition (including `authMode`,
 * `verifiedVoters`, `Set[str]` eliminated sets, and discriminated-union
 * `RoundOutcome` ADTs).
 */

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { RunoffSession } from "../src/engine.js";
import type { AuthMode, RoundOutcome } from "../src/tally.js";

async function loadConnect() {
  for (const dir of [process.env.LEMMASCRIPT_QUINT_ROOT, ".tooling/lemmascript-quint", "../lemmascript-quint"].filter(Boolean) as string[]) {
    const local = resolve(dir, "dist/connect.js");
    if (existsSync(local)) return await import(pathToFileURL(local).href);
  }
  const pkg = "lemmascript-quint/connect";
  return await import(pkg);
}

const { runQuintMBT } = await loadConnect();

function getVar(s: Record<string, unknown>, name: string): unknown {
  return s[name] ?? s[`runoff::${name}`];
}

function normalizeSpecOutcome(raw: unknown): RoundOutcome {
  const obj = raw as { tag: string; value?: Record<string, unknown> };
  if (obj.tag === "Empty") return { tag: "empty" };
  if (obj.tag === "Winner") {
    const v = obj.value!;
    return {
      tag: "winner",
      candidate: String(v.candidate),
      votes: Number(v.votes),
      activeVotes: Number(v.activeVotes),
    };
  }
  if (obj.tag === "Eliminate") {
    const v = obj.value!;
    return {
      tag: "eliminate",
      candidate: String(v.candidate),
      votes: Number(v.votes),
      activeVotes: Number(v.activeVotes),
    };
  }
  if (obj.tag === "Tie") {
    const v = obj.value!;
    return {
      tag: "tie",
      votes: Number(v.votes),
      activeVotes: Number(v.activeVotes),
    };
  }
  throw new Error(`Unexpected RoundOutcome variant: ${JSON.stringify(raw)}`);
}

function createDriver() {
  let session: RunoffSession;

  return {
    step(action: string, picks: Record<string, unknown>) {
      if (action === "init") {
        const mode: AuthMode = picks.mode === "email" ? "email" : "open";
        session = new RunoffSession(["A", "B", "C"], mode);
        return;
      }
      if (action === "verifyVoter") {
        session.verifyVoter(String(picks.v));
        return;
      }
      if (action === "submitVote") {
        const voter = String(picks.v);
        const verifiedEmail = String(picks.ve ?? "");
        const ranking = (picks.r as unknown[]).map(String);
        session.submitVote(voter, ranking, verifiedEmail);
        return;
      }
      if (action === "closePoll") {
        session.closePoll();
        return;
      }
      if (action === "stepRunoff") {
        session.stepRunoff();
        return;
      }
      if (action === "reopenPoll") {
        session.reopenPoll();
        return;
      }
      throw new Error(`Unknown Quint action: ${action}`);
    },

    getState() {
      return {
        authMode: session.authMode,
        verifiedVoters: new Set(session.verifiedVoters),
        status: session.status,
        ballots: session.ballots,
        eliminated: new Set(session.eliminated),
        finalized: session.finalized,
        outcome: session.outcome,
        roundsRun: session.roundsRun,
      };
    },
  };
}

const report = await runQuintMBT({
  spec: "specs/runoff.qnt",
  main: "runoff",
  nTraces: 60,
  maxSteps: 25,
  seed: "0x42",
  invariant: "RunoffSafety",
  decode: { bigint: "number", sets: "set", maps: "map" },
  requiredActions: ["verifyVoter", "submitVote", "closePoll", "stepRunoff", "reopenPoll"],
  createDriver,
  extractSpecState(decoded: Record<string, unknown>) {
    return {
      authMode: getVar(decoded, "authMode"),
      verifiedVoters: getVar(decoded, "verifiedVoters"),
      status: getVar(decoded, "status"),
      ballots: getVar(decoded, "ballots"),
      eliminated: getVar(decoded, "eliminated"),
      finalized: getVar(decoded, "finalized"),
      outcome: normalizeSpecOutcome(getVar(decoded, "outcome")),
      roundsRun: getVar(decoded, "roundsRun"),
    };
  },
});

console.log(
  `ok   quint-connect MBT: replayed ${report.tracesReplayed} traces (${report.totalSteps} verified steps) against real RunoffSession + verified tally.ts`,
);
console.log("     action coverage:", report.actionCounts);
