import { firstActiveChoice } from "./tally.guarded.js";
import type { Ballot } from "./tally.js";
import type { RunoffRoundSnapshot } from "./engine.js";

export interface VoteTransferGroup {
  to: string;
  voters: string[];
}

export interface RoundTransferDetail {
  eliminatedCandidate: string;
  eliminatedVotes: number;
  tiedForLowest: string[];
  transfers: VoteTransferGroup[];
  newlyExhausted: string[];
}

export interface BallotStanding {
  activeChoice: string | null;
  rankIndex: number; // 1-based preference rank of activeChoice, or 0 if exhausted
  transferred: boolean; // true if activeChoice is not their 1st choice
}

export type BallotPillState =
  | "eliminated"
  | "active"
  | "active-win"
  | "active-elim"
  | "backup";

export interface BallotPillView {
  choice: string;
  rank: number; // 1-based
  state: BallotPillState;
}

export interface BallotRoundView {
  pills: BallotPillView[];
  activeChoice: string | null;
  rankIndex: number;
  transferred: boolean;
  arrivedThisRound: boolean;
  exhausted: boolean;
  exhaustedThisRound: boolean;
  previousChoice: string | null;
}

export interface RoundVoterCredit {
  voterId: string;
  rankIndex: number;
  transferred: boolean;
  arrivedThisRound: boolean;
}

export interface RoundAttribution {
  byCandidate: Record<string, RoundVoterCredit[]>;
  exhausted: Array<{ voterId: string; exhaustedThisRound: boolean }>;
}

/** Strict majority (>50% of active votes) expressed as minimum integer votes needed. */
export function majorityThreshold(activeVotes: number): number {
  if (activeVotes <= 0) return 0;
  return Math.floor(activeVotes / 2) + 1;
}

/**
 * Compute exactly where each eliminated candidate's ballots go in the next round
 * (either transferred to a remaining candidate or newly exhausted), plus whether
 * a lowest-vote tie-break occurred.
 */
export function analyzeRoundElimination(
  candidates: string[],
  ballots: Ballot[],
  round: RunoffRoundSnapshot,
): RoundTransferDetail | null {
  if (round.outcome.tag !== "eliminate") return null;

  const elimCand = round.outcome.candidate;
  const elimVotes = round.outcome.votes;

  const eliminatedBefore = new Set(round.eliminatedBefore);
  const eliminatedAfter = new Set(round.eliminatedBefore);
  eliminatedAfter.add(elimCand);

  const tiedForLowest = candidates.filter(
    c => !eliminatedBefore.has(c) && (round.counts[c] ?? 0) === elimVotes,
  );

  const byDest = new Map<string, string[]>();
  const newlyExhausted: string[] = [];

  for (const b of ballots) {
    const prevChoice = firstActiveChoice(b.ranking, eliminatedBefore);
    if (prevChoice !== elimCand) continue;

    const nextChoice = firstActiveChoice(b.ranking, eliminatedAfter);
    if (!nextChoice) {
      newlyExhausted.push(b.voterId);
    } else {
      const list = byDest.get(nextChoice);
      if (list) list.push(b.voterId);
      else byDest.set(nextChoice, [b.voterId]);
    }
  }

  const transfers: VoteTransferGroup[] = [...byDest.entries()]
    .map(([to, voters]) => ({ to, voters }))
    .sort((a, b) => b.voters.length - a.voters.length || a.to.localeCompare(b.to));

  return {
    eliminatedCandidate: elimCand,
    eliminatedVotes: elimVotes,
    tiedForLowest,
    transfers,
    newlyExhausted,
  };
}

/** Describe where a single ballot is counting under a given set of eliminated candidates. */
export function getBallotStanding(ballot: Ballot, eliminated: ReadonlySet<string>): BallotStanding {
  const active = firstActiveChoice(ballot.ranking, eliminated);
  if (!active) {
    return { activeChoice: null, rankIndex: 0, transferred: true };
  }
  const idx = ballot.ranking.indexOf(active);
  const rankIndex = idx >= 0 ? idx + 1 : 1;
  return {
    activeChoice: active,
    rankIndex,
    transferred: rankIndex > 1,
  };
}

/**
 * Inspect how a single ballot behaves during a specific counting round,
 * including which choices are already crossed out, which choice is counting right now,
 * and whether the ballot just moved or became exhausted entering this round.
 */
export function inspectBallotInRound(
  ballot: Ballot,
  round: RunoffRoundSnapshot,
  prevRound?: RunoffRoundSnapshot,
): BallotRoundView {
  const eliminatedBefore = new Set(round.eliminatedBefore);
  const active = firstActiveChoice(ballot.ranking, eliminatedBefore);
  const activeIdx = active ? ballot.ranking.indexOf(active) : -1;

  const prevChoice = prevRound
    ? firstActiveChoice(ballot.ranking, new Set(prevRound.eliminatedBefore))
    : "";

  const arrivedThisRound = Boolean(prevRound && active && prevChoice && prevChoice !== active);
  const exhausted = !active;
  const exhaustedThisRound = Boolean(prevRound && exhausted && prevChoice);

  const pills: BallotPillView[] = ballot.ranking.map((choice, idx) => {
    let state: BallotPillState;
    if (eliminatedBefore.has(choice)) {
      state = "eliminated";
    } else if (choice === active) {
      if (round.outcome.tag === "winner" && round.outcome.candidate === choice) {
        state = "active-win";
      } else if (round.outcome.tag === "eliminate" && round.outcome.candidate === choice) {
        state = "active-elim";
      } else {
        state = "active";
      }
    } else {
      state = "backup";
    }
    return { choice, rank: idx + 1, state };
  });

  return {
    pills,
    activeChoice: active || null,
    rankIndex: activeIdx >= 0 ? activeIdx + 1 : 0,
    transferred: activeIdx > 0,
    arrivedThisRound,
    exhausted,
    exhaustedThisRound,
    previousChoice: prevChoice || null,
  };
}

/**
 * Compute which exact voters count toward each candidate (and who is exhausted)
 * during a given round.
 */
export function getRoundAttribution(
  candidates: string[],
  ballots: Ballot[],
  round: RunoffRoundSnapshot,
  prevRound?: RunoffRoundSnapshot,
): RoundAttribution {
  const byCandidate: Record<string, RoundVoterCredit[]> = {};
  for (const c of candidates) {
    byCandidate[c] = [];
  }
  const exhausted: Array<{ voterId: string; exhaustedThisRound: boolean }> = [];

  for (const b of ballots) {
    const view = inspectBallotInRound(b, round, prevRound);
    if (view.activeChoice && byCandidate[view.activeChoice]) {
      byCandidate[view.activeChoice].push({
        voterId: b.voterId,
        rankIndex: view.rankIndex,
        transferred: view.transferred,
        arrivedThisRound: view.arrivedThisRound,
      });
    } else {
      exhausted.push({
        voterId: b.voterId,
        exhaustedThisRound: view.exhaustedThisRound,
      });
    }
  }

  return { byCandidate, exhausted };
}

/** Ordinal helper: 1 -> "1st", 2 -> "2nd", 3 -> "3rd", 4 -> "4th". */
export function ordinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}
