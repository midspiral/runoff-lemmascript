/**
 * Shared Runoff Poll Engine — thin production layer over the LemmaScript-verified
 * unbounded IRV core (`src/tally.ts`). Runs identically in the browser, inside
 * the Cloudflare Durable Object (`worker/index.ts`), and under Quint MBT.
 */

import {
  ballotConservation,
  canAcceptBallot,
  countExhausted,
  countVotesFor,
  tallyRound,
  upsertBallot,
  type Ballot,
  type PollStatus,
  type RoundOutcome,
} from "./tally.js";

export interface PollData {
  id: string;
  question: string;
  candidates: string[];
  status: PollStatus;
  ballots: Ballot[];
  createdAt: number;
}

export interface RunoffRoundSnapshot {
  round: number;
  eliminatedBefore: string[];
  counts: Record<string, number>;
  exhausted: number;
  activeVotes: number;
  totalBallots: number;
  outcome: RoundOutcome;
  conserved: boolean;
}

export interface FullRunoffResult {
  rounds: RunoffRoundSnapshot[];
  finalOutcome: RoundOutcome;
  eliminated: string[];
}

export type PollOp =
  | { kind: "vote"; voterId: string; ranking: string[] }
  | { kind: "close" }
  | { kind: "reopen" };

/** Deduplicate a voter's ranking while preserving preference order. */
export function sanitizeRanking(ranking: string[], validCandidates: ReadonlySet<string>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const c of ranking) {
    if (c && validCandidates.has(c) && !seen.has(c)) {
      seen.add(c);
      out.push(c);
    }
  }
  return out;
}

/**
 * Pure verified state transition for a poll (shared by browser & Durable Object).
 * Returns `{ poll, accepted }` without mutating the input poll.
 */
export function applyPollOp(poll: PollData, op: PollOp): { poll: PollData; accepted: boolean } {
  if (op.kind === "vote") {
    const validSet = new Set(poll.candidates);
    const cleanRanking = sanitizeRanking(op.ranking, validSet);
    if (!canAcceptBallot(poll.status, op.voterId.trim(), cleanRanking, validSet)) {
      return { poll, accepted: false };
    }
    const nextBallots = upsertBallot(poll.ballots, op.voterId.trim(), cleanRanking);
    return { poll: { ...poll, ballots: nextBallots }, accepted: true };
  }
  if (op.kind === "close") {
    if (poll.status !== "open") return { poll, accepted: false };
    return { poll: { ...poll, status: "closed" }, accepted: true };
  }
  if (op.kind === "reopen") {
    if (poll.status !== "closed") return { poll, accepted: false };
    return { poll: { ...poll, status: "open" }, accepted: true };
  }
  return { poll, accepted: false };
}

/**
 * Compute the complete round-by-round Instant-Runoff Voting breakdown using
 * the LemmaScript-verified `tallyRound` and `ballotConservation`.
 */
export function computeFullRunoff(candidates: string[], ballots: Ballot[]): FullRunoffResult {
  const eliminated = new Set<string>();
  const rounds: RunoffRoundSnapshot[] = [];
  let finalOutcome: RoundOutcome = { tag: "empty" };

  // At most candidates.length rounds since each non-terminal round eliminates 1 active candidate.
  const maxRounds = Math.max(1, candidates.length);
  for (let r = 1; r <= maxRounds; r++) {
    const eliminatedBefore = [...eliminated];
    const counts: Record<string, number> = {};
    for (const c of candidates) {
      counts[c] = eliminated.has(c) ? 0 : countVotesFor(ballots, eliminated, c);
    }
    const exhausted = countExhausted(ballots, eliminated);
    const activeVotes = ballots.length - exhausted;
    const conserved = ballotConservation(candidates, ballots, eliminated);
    const outcome = tallyRound(candidates, ballots, eliminated);

    rounds.push({
      round: r,
      eliminatedBefore,
      counts,
      exhausted,
      activeVotes,
      totalBallots: ballots.length,
      outcome,
      conserved,
    });

    finalOutcome = outcome;
    if (outcome.tag === "eliminate") {
      eliminated.add(outcome.candidate);
    } else {
      break;
    }
  }

  return { rounds, finalOutcome, eliminated: [...eliminated] };
}

/**
 * Step-by-step stateful Runoff controller matching `specs/runoff.qnt` directly
 * (used both by the server/runtime tests and `lemmascript-quint/connect` MBT).
 */
export class RunoffSession {
  status: PollStatus = "open";
  ballots: Ballot[] = [];
  eliminated = new Set<string>();
  finalized = false;
  outcome: RoundOutcome = { tag: "empty" };
  roundsRun = 0;

  constructor(public readonly candidates: string[]) {}

  submitVote(voterId: string, ranking: string[]): boolean {
    const valid = new Set(this.candidates);
    if (!canAcceptBallot(this.status, voterId, ranking, valid)) {
      return false;
    }
    this.ballots = upsertBallot(this.ballots, voterId, [...ranking]);
    return true;
  }

  closePoll(): boolean {
    if (this.status !== "open") return false;
    this.status = "closed";
    this.eliminated = new Set();
    this.finalized = false;
    this.outcome = { tag: "empty" };
    this.roundsRun = 0;
    return true;
  }

  stepRunoff(): boolean {
    if (this.status !== "closed" || this.finalized) return false;
    const res = tallyRound(this.candidates, this.ballots, this.eliminated);
    this.roundsRun += 1;
    this.outcome = res;
    if (res.tag === "eliminate") {
      this.eliminated.add(res.candidate);
      this.finalized = false;
    } else {
      this.finalized = true;
    }
    return true;
  }

  reopenPoll(): boolean {
    if (this.status !== "closed") return false;
    this.status = "open";
    this.eliminated = new Set();
    this.finalized = false;
    this.outcome = { tag: "empty" };
    this.roundsRun = 0;
    return true;
  }
}
