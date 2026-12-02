import { firstActiveChoice, type Ballot } from "./tally.js";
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
