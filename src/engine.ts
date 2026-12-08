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
  redactBallots,
  resolveVoterId,
  tallyRound,
  upsertBallot,
} from "./tally.guarded.js";
import type {
  AuthMode,
  Ballot,
  PollStatus,
  RoundOutcome,
} from "./tally.js";

export type { AuthMode };

export interface PollData {
  id: string;
  question: string;
  candidates: string[];
  status: PollStatus;
  authMode?: AuthMode;
  ballots: Ballot[];
  /**
   * Optional voter display names.
   * - In Durable Object storage: keyed by canonical voterId (lowercased email).
   * - In public redacted responses: keyed by the ballot's public voterId (opaqueId),
   *   so raw emails never appear on the wire when a display name is set.
   */
  voterLabels?: Record<string, string>;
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
  | {
      kind: "vote";
      voterId: string;
      verifiedEmail?: string;
      displayName?: string;
      ranking: string[];
    }
  | { kind: "close" }
  | { kind: "reopen" };

/** Canonical auth mode for a poll (defaults to "open" for legacy stored polls). */
export function pollAuthMode(poll: Pick<PollData, "authMode">): AuthMode {
  return poll.authMode === "email" ? "email" : "open";
}

/** Public label shown for a ballot in the UI (optional display name, else voterId). */
export function getBallotLabel(poll: Pick<PollData, "voterLabels">, voterId: string): string {
  const label = poll.voterLabels?.[voterId]?.trim();
  return label || voterId;
}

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
    const authMode = pollAuthMode(poll);
    const validSet = new Set(poll.candidates);
    const cleanRanking = sanitizeRanking(op.ranking, validSet);
    const verifiedEmail = (op.verifiedEmail ?? "").trim().toLowerCase();
    const claimed = op.voterId.trim();
    const effectiveVoterId =
      authMode === "email"
        ? claimed
          ? claimed.toLowerCase()
          : resolveVoterId("email", "", verifiedEmail)
        : resolveVoterId("open", claimed, verifiedEmail);

    if (!canAcceptBallot(poll.status, authMode, effectiveVoterId, verifiedEmail, cleanRanking, validSet)) {
      return { poll, accepted: false };
    }

    const nextBallots = upsertBallot(poll.ballots, effectiveVoterId, cleanRanking);
    let nextLabels = poll.voterLabels;
    if (authMode === "email" && op.displayName !== undefined) {
      const cleanLabel = op.displayName.trim().slice(0, 64);
      const copy: Record<string, string> = { ...(poll.voterLabels ?? {}) };
      if (cleanLabel) {
        copy[effectiveVoterId] = cleanLabel;
      } else {
        delete copy[effectiveVoterId];
      }
      nextLabels = copy;
    }

    return {
      poll: {
        ...poll,
        ballots: nextBallots,
        ...(nextLabels !== undefined ? { voterLabels: nextLabels } : {}),
      },
      accepted: true,
    };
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
 * Produce the wire-safe public poll snapshot using the LemmaScript-verified
 * `redactBallots`. For email-verified polls, any voter who set a display name
 * has their raw email replaced by `opaqueIdFor(email)` everywhere in the payload;
 * voters who left display name blank keep their full verified email.
 */
export function redactPollForPublic(
  poll: PollData,
  opaqueIdFor: (email: string) => string,
): PollData {
  const authMode = pollAuthMode(poll);
  if (authMode !== "email") {
    return poll;
  }
  const labels = poll.voterLabels ?? {};
  const opaqueIds = poll.ballots.map(b => opaqueIdFor(b.voterId));
  const hasDisplayName = poll.ballots.map(b => Boolean(labels[b.voterId]?.trim()));
  const redactedBallots = redactBallots("email", poll.ballots, opaqueIds, hasDisplayName);
  const publicLabels: Record<string, string> = {};
  for (let i = 0; i < poll.ballots.length; i++) {
    const lbl = labels[poll.ballots[i].voterId]?.trim();
    if (lbl) {
      publicLabels[redactedBallots[i].voterId] = lbl;
    }
  }
  return {
    ...poll,
    authMode: "email",
    ballots: redactedBallots,
    voterLabels: publicLabels,
  };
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
  readonly authMode: AuthMode;
  verifiedVoters = new Set<string>();
  status: PollStatus = "open";
  ballots: Ballot[] = [];
  eliminated = new Set<string>();
  finalized = false;
  outcome: RoundOutcome = { tag: "empty" };
  roundsRun = 0;

  constructor(
    public readonly candidates: string[],
    authMode: AuthMode = "open",
  ) {
    this.authMode = authMode;
  }

  verifyVoter(voter: string): boolean {
    if (this.authMode !== "email" || this.verifiedVoters.has(voter)) return false;
    this.verifiedVoters.add(voter);
    return true;
  }

  submitVote(voterId: string, ranking: string[], verifiedEmail = ""): boolean {
    const valid = new Set(this.candidates);
    if (!canAcceptBallot(this.status, this.authMode, voterId, verifiedEmail, ranking, valid)) {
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
