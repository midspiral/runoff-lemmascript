//@ backend dafny

// ═══════════════════════════════════════════════════════════════
// Runoff — Verified Unbounded Instant-Runoff Voting (IRV) Core
//
// Proved in LemmaScript (Dafny) for ALL ballot counts N >= 0 and
// ALL candidate lists C >= 0, exported to Quint via `lemmascript-quint`:
//   1. First active choice selection (`firstActiveChoice`) over
//      `ReadonlySet<string>` eliminated candidates.
//   2. Exact ballot conservation (`ballotConservation`):
//      `countExhausted + sumActiveVotes === ballots.length`.
//   3. One-voter-one-ballot lookup & upsert (`findVoter`, `upsertBallot`).
//   4. Ballot admission guard (`canAcceptBallot`) and majority test
//      (`isMajority`).
//   5. Majority winner search (`findMajorityWinner`), minimum-vote
//      elimination selection (`findLowestActive`), tie check
//      (`allActiveEqual`), and discriminated-union `tallyRound`.
// ═══════════════════════════════════════════════════════════════

export type PollStatus = "open" | "closed";

export type AuthMode = "open" | "email";

export interface Ballot {
  voterId: string;
  ranking: string[];
}

export type RoundOutcome =
  | { tag: "winner"; candidate: string; votes: number; activeVotes: number }
  | { tag: "eliminate"; candidate: string; votes: number; activeVotes: number }
  | { tag: "tie"; votes: number; activeVotes: number }
  | { tag: "empty" };

export function firstActiveChoice(ranking: string[], eliminated: ReadonlySet<string>): string {
  //@ contract When it returns "", every entry in ranking is empty or eliminated; when it returns a non-empty string, that candidate is not eliminated and appears in ranking (earliest-preference order is not part of the proven contract).
  //@ ensures \result === "" ==> forall(i, 0 <= i && i < ranking.length ==> (eliminated.has(ranking[i]) || ranking[i] === ""))
  //@ ensures \result !== "" ==> !eliminated.has(\result) && exists(i, 0 <= i && i < ranking.length && ranking[i] === \result)
  //@ decreases ranking.length
  if (ranking.length === 0) return "";
  const h = ranking[0];
  if (h !== "" && !eliminated.has(h)) return h;
  return firstActiveChoice(ranking.slice(1), eliminated);
}

export function countVotesFor(
  ballots: Ballot[],
  eliminated: ReadonlySet<string>,
  candidate: string,
): number {
  //@ contract A vote count between 0 and the total number of ballots (inclusive).
  //@ ensures 0 <= \result && \result <= ballots.length
  //@ decreases ballots.length
  if (ballots.length === 0) return 0;
  const h = ballots[0];
  const add = candidate !== "" && firstActiveChoice(h.ranking, eliminated) === candidate ? 1 : 0;
  return add + countVotesFor(ballots.slice(1), eliminated, candidate);
}

export function countExhausted(ballots: Ballot[], eliminated: ReadonlySet<string>): number {
  //@ contract An exhausted-ballot count between 0 and the total number of ballots (inclusive).
  //@ ensures 0 <= \result && \result <= ballots.length
  //@ decreases ballots.length
  if (ballots.length === 0) return 0;
  const h = ballots[0];
  const add = firstActiveChoice(h.ranking, eliminated) === "" ? 1 : 0;
  return add + countExhausted(ballots.slice(1), eliminated);
}

export function sumActiveVotes(
  candidates: string[],
  ballots: Ballot[],
  eliminated: ReadonlySet<string>,
): number {
  //@ contract A non-negative total of active votes.
  //@ ensures \result >= 0
  //@ decreases candidates.length
  if (candidates.length === 0) return 0;
  const c = candidates[0];
  const add = !eliminated.has(c) ? countVotesFor(ballots, eliminated, c) : 0;
  return add + sumActiveVotes(candidates.slice(1), ballots, eliminated);
}

export function ballotConservation(
  candidates: string[],
  ballots: Ballot[],
  eliminated: ReadonlySet<string>,
): boolean {
  //@ contract For distinct non-empty candidates covering every entry in every ballot's ranking, returns true and establishes that countExhausted plus sumActiveVotes equals the total number of ballots.
  //@ requires forall(i, 0 <= i && i < candidates.length ==> candidates[i] !== "")
  //@ requires forall(i, 0 <= i && i < candidates.length ==> forall(j, i < j && j < candidates.length ==> candidates[i] !== candidates[j]))
  //@ requires forall(b, 0 <= b && b < ballots.length ==> forall(k, 0 <= k && k < ballots[b].ranking.length ==> candidates.includes(ballots[b].ranking[k])))
  //@ ensures \result === (countExhausted(ballots, eliminated) + sumActiveVotes(candidates, ballots, eliminated) === ballots.length)
  //@ ensures \result
  return countExhausted(ballots, eliminated) + sumActiveVotes(candidates, ballots, eliminated) === ballots.length;
}

export function isMajority(votes: number, activeVotes: number): boolean {
  //@ contract Returns true if and only if activeVotes is positive and votes is strictly greater than half of activeVotes (votes * 2 > activeVotes).
  //@ ensures \result === (activeVotes > 0 && votes * 2 > activeVotes)
  return activeVotes > 0 && votes * 2 > activeVotes;
}

export function resolveVoterId(
  authMode: AuthMode,
  claimedVoterId: string,
  verifiedEmail: string,
): string {
  //@ contract Returns claimedVoterId when authMode is "open" and verifiedEmail when authMode is "email".
  //@ ensures authMode === "open" ==> \result === claimedVoterId
  //@ ensures authMode === "email" ==> \result === verifiedEmail
  if (authMode === "email") return verifiedEmail;
  return claimedVoterId;
}

export function canAcceptBallot(
  status: PollStatus,
  authMode: AuthMode,
  voterId: string,
  verifiedEmail: string,
  ranking: string[],
  validCandidates: ReadonlySet<string>,
): boolean {
  //@ contract Returns true if and only if the poll is open, voterId is non-empty, either authMode is "open" or verifiedEmail is non-empty and matches voterId, the ranking is non-empty, and every candidate in the ranking is in validCandidates.
  //@ ensures \result === (status === "open" && voterId !== "" && (authMode === "open" || (verifiedEmail !== "" && voterId === verifiedEmail)) && ranking.length > 0 && forall(i, 0 <= i && i < ranking.length ==> validCandidates.has(ranking[i])))
  if (status !== "open" || voterId === "" || ranking.length === 0) return false;
  if (authMode === "email" && (verifiedEmail === "" || voterId !== verifiedEmail)) return false;
  for (let i = 0; i < ranking.length; i++) {
    //@ invariant 0 <= i && i <= ranking.length
    //@ invariant forall(j, 0 <= j && j < i ==> validCandidates.has(ranking[j]))
    if (!validCandidates.has(ranking[i])) return false;
  }
  return true;
}

export function redactBallots(
  authMode: AuthMode,
  ballots: Ballot[],
  opaqueIds: string[],
  hasDisplayName: boolean[],
): Ballot[] {
  //@ contract Given equal-length ballots, pairwise-distinct voterIds, pairwise-distinct opaqueIds disjoint from all voterIds, and hasDisplayName flags, returns a same-length ballot list with identical rankings where each email-mode ballot with a display name uses its opaqueId (so its original voterId appears nowhere in the output), all other ballots keep their original voterId, and output voterIds remain pairwise distinct.
  //@ requires opaqueIds.length === ballots.length
  //@ requires hasDisplayName.length === ballots.length
  //@ requires forall(i, 0 <= i && i < ballots.length ==> forall(j, i < j && j < ballots.length ==> ballots[i].voterId !== ballots[j].voterId))
  //@ requires forall(i, 0 <= i && i < ballots.length ==> forall(j, i < j && j < ballots.length ==> opaqueIds[i] !== opaqueIds[j]))
  //@ requires forall(i, 0 <= i && i < ballots.length ==> forall(j, 0 <= j && j < ballots.length ==> opaqueIds[i] !== ballots[j].voterId))
  //@ ensures \result.length === ballots.length
  //@ ensures forall(i, 0 <= i && i < ballots.length ==> \result[i].ranking === ballots[i].ranking)
  //@ ensures forall(i, 0 <= i && i < ballots.length ==> ((authMode === "email" && hasDisplayName[i]) ==> \result[i].voterId === opaqueIds[i]))
  //@ ensures forall(i, 0 <= i && i < ballots.length ==> (!(authMode === "email" && hasDisplayName[i]) ==> \result[i].voterId === ballots[i].voterId))
  //@ ensures forall(i, 0 <= i && i < ballots.length ==> ((authMode === "email" && hasDisplayName[i]) ==> forall(j, 0 <= j && j < \result.length ==> \result[j].voterId !== ballots[i].voterId)))
  //@ ensures forall(i, 0 <= i && i < \result.length ==> forall(j, i < j && j < \result.length ==> \result[i].voterId !== \result[j].voterId))
  const out: Ballot[] = [];
  for (let i = 0; i < ballots.length; i++) {
    //@ invariant 0 <= i && i <= ballots.length
    //@ invariant out.length === i
    //@ invariant forall(j, 0 <= j && j < i ==> out[j].ranking === ballots[j].ranking)
    //@ invariant forall(j, 0 <= j && j < i ==> ((authMode === "email" && hasDisplayName[j]) ==> out[j].voterId === opaqueIds[j]))
    //@ invariant forall(j, 0 <= j && j < i ==> (!(authMode === "email" && hasDisplayName[j]) ==> out[j].voterId === ballots[j].voterId))
    const b = ballots[i];
    const id = authMode === "email" && hasDisplayName[i] ? opaqueIds[i] : b.voterId;
    out.push({ voterId: id, ranking: b.ranking });
  }
  return out;
}

export function redactionPreservesCounts(
  ballots: Ballot[],
  redacted: Ballot[],
  eliminated: ReadonlySet<string>,
  candidate: string,
): boolean {
  //@ contract Given a redacted ballot list of the same length with identical rankings at every index, returns true and establishes that countVotesFor and countExhausted match the original ballots for the given candidate and eliminated set.
  //@ requires redacted.length === ballots.length
  //@ requires forall(i, 0 <= i && i < ballots.length ==> redacted[i].ranking === ballots[i].ranking)
  //@ ensures \result === (countVotesFor(redacted, eliminated, candidate) === countVotesFor(ballots, eliminated, candidate) && countExhausted(redacted, eliminated) === countExhausted(ballots, eliminated))
  //@ ensures \result
  return (
    countVotesFor(redacted, eliminated, candidate) === countVotesFor(ballots, eliminated, candidate) &&
    countExhausted(redacted, eliminated) === countExhausted(ballots, eliminated)
  );
}

export function findVoterFrom(ballots: Ballot[], voterId: string, idx: number): number {
  //@ contract Starting at index idx (0 <= idx <= ballots.length), returns the smallest index at or after idx whose ballot has voterId, or -1 if no ballot from idx onward has that voterId.
  //@ requires 0 <= idx && idx <= ballots.length
  //@ ensures \result === -1 || (idx <= \result && \result < ballots.length)
  //@ ensures \result >= 0 ==> ballots[\result].voterId === voterId
  //@ ensures \result >= 0 ==> forall(j, idx <= j && j < \result ==> ballots[j].voterId !== voterId)
  //@ ensures \result === -1 ==> forall(j, idx <= j && j < ballots.length ==> ballots[j].voterId !== voterId)
  //@ decreases ballots.length - idx
  if (idx >= ballots.length) return -1;
  if (ballots[idx].voterId === voterId) return idx;
  return findVoterFrom(ballots, voterId, idx + 1);
}

export function findVoter(ballots: Ballot[], voterId: string): number {
  //@ contract Returns the smallest index in ballots whose voterId matches, or -1 if no ballot has that voterId.
  //@ ensures \result === -1 || (0 <= \result && \result < ballots.length)
  //@ ensures \result >= 0 ==> ballots[\result].voterId === voterId
  //@ ensures \result >= 0 ==> forall(j, 0 <= j && j < \result ==> ballots[j].voterId !== voterId)
  //@ ensures \result === -1 ==> forall(j, 0 <= j && j < ballots.length ==> ballots[j].voterId !== voterId)
  return findVoterFrom(ballots, voterId, 0);
}

export function replaceBallotAt(ballots: Ballot[], idx: number, updated: Ballot): Ballot[] {
  //@ contract For a valid index idx in ballots, returns a same-length ballot list with updated at idx and every other entry unchanged.
  //@ requires 0 <= idx && idx < ballots.length
  //@ ensures \result.length === ballots.length
  //@ ensures \result[idx] === updated
  //@ ensures forall(j, 0 <= j && j < ballots.length && j !== idx ==> \result[j] === ballots[j])
  const out: Ballot[] = [];
  for (let i = 0; i < ballots.length; i++) {
    //@ invariant 0 <= i && i <= ballots.length
    //@ invariant out.length === i
    //@ invariant forall(j, 0 <= j && j < i && j !== idx ==> out[j] === ballots[j])
    //@ invariant i > idx ==> out[idx] === updated
    out.push(i === idx ? updated : ballots[i]);
  }
  return out;
}

export function upsertBallot(ballots: Ballot[], voterId: string, ranking: string[]): Ballot[] {
  //@ contract Given a non-empty voterId and ballots with pairwise-distinct voterIds, preserves the list length if voterId already exists or increases it by 1 otherwise, includes a ballot with (voterId, ranking), and preserves voterId uniqueness (unchangedness of other voters' ballots is not part of the proven contract).
  //@ requires voterId !== ""
  //@ requires forall(i, 0 <= i && i < ballots.length ==> forall(j, i < j && j < ballots.length ==> ballots[i].voterId !== ballots[j].voterId))
  //@ ensures findVoter(ballots, voterId) >= 0 ==> \result.length === ballots.length
  //@ ensures findVoter(ballots, voterId) === -1 ==> \result.length === ballots.length + 1
  //@ ensures exists(i, 0 <= i && i < \result.length && \result[i].voterId === voterId && \result[i].ranking === ranking)
  //@ ensures forall(i, 0 <= i && i < \result.length ==> forall(j, i < j && j < \result.length ==> \result[i].voterId !== \result[j].voterId))
  const idx = findVoter(ballots, voterId);
  const entry: Ballot = { voterId, ranking };
  if (idx >= 0) {
    return replaceBallotAt(ballots, idx, entry);
  }
  return [...ballots, entry];
}

export function findMajorityFrom(
  candidates: string[],
  ballots: Ballot[],
  eliminated: ReadonlySet<string>,
  activeVotes: number,
  idx: number,
): number {
  //@ contract Starting at index idx (0 <= idx <= candidates.length), returns the smallest index at or after idx of a non-eliminated candidate whose vote count is a majority of activeVotes, or -1 if none from idx onward qualifies.
  //@ requires 0 <= idx && idx <= candidates.length
  //@ ensures \result === -1 || (idx <= \result && \result < candidates.length)
  //@ ensures \result >= 0 ==> !eliminated.has(candidates[\result]) && isMajority(countVotesFor(ballots, eliminated, candidates[\result]), activeVotes)
  //@ ensures \result >= 0 ==> forall(j, idx <= j && j < \result ==> (eliminated.has(candidates[j]) || !isMajority(countVotesFor(ballots, eliminated, candidates[j]), activeVotes)))
  //@ ensures \result === -1 ==> forall(j, idx <= j && j < candidates.length ==> (eliminated.has(candidates[j]) || !isMajority(countVotesFor(ballots, eliminated, candidates[j]), activeVotes)))
  //@ decreases candidates.length - idx
  if (idx >= candidates.length) return -1;
  const c = candidates[idx];
  if (!eliminated.has(c) && isMajority(countVotesFor(ballots, eliminated, c), activeVotes)) {
    return idx;
  }
  return findMajorityFrom(candidates, ballots, eliminated, activeVotes, idx + 1);
}

export function findMajorityWinner(
  candidates: string[],
  ballots: Ballot[],
  eliminated: ReadonlySet<string>,
  activeVotes: number,
): number {
  //@ contract Returns the smallest index of a non-eliminated candidate whose vote count is a majority of activeVotes, or -1 if no active candidate has a majority.
  //@ ensures \result === -1 || (0 <= \result && \result < candidates.length)
  //@ ensures \result >= 0 ==> !eliminated.has(candidates[\result]) && isMajority(countVotesFor(ballots, eliminated, candidates[\result]), activeVotes)
  //@ ensures \result >= 0 ==> forall(j, 0 <= j && j < \result ==> (eliminated.has(candidates[j]) || !isMajority(countVotesFor(ballots, eliminated, candidates[j]), activeVotes)))
  //@ ensures \result === -1 ==> forall(j, 0 <= j && j < candidates.length ==> (eliminated.has(candidates[j]) || !isMajority(countVotesFor(ballots, eliminated, candidates[j]), activeVotes)))
  return findMajorityFrom(candidates, ballots, eliminated, activeVotes, 0);
}

export function findLowestFrom(
  candidates: string[],
  ballots: Ballot[],
  eliminated: ReadonlySet<string>,
  idx: number,
): number {
  //@ contract Starting at index idx (0 <= idx <= candidates.length), returns the smallest index at or after idx of a non-eliminated candidate attaining the minimum vote count among active candidates from idx onward, or -1 if all candidates from idx onward are eliminated.
  //@ requires 0 <= idx && idx <= candidates.length
  //@ ensures \result === -1 || (idx <= \result && \result < candidates.length)
  //@ ensures \result >= 0 ==> !eliminated.has(candidates[\result])
  //@ ensures \result >= 0 ==> forall(j, idx <= j && j < candidates.length ==> (eliminated.has(candidates[j]) || countVotesFor(ballots, eliminated, candidates[\result]) <= countVotesFor(ballots, eliminated, candidates[j])))
  //@ ensures \result >= 0 ==> forall(j, idx <= j && j < \result ==> (eliminated.has(candidates[j]) || countVotesFor(ballots, eliminated, candidates[\result]) < countVotesFor(ballots, eliminated, candidates[j])))
  //@ ensures \result === -1 ==> forall(j, idx <= j && j < candidates.length ==> eliminated.has(candidates[j]))
  //@ decreases candidates.length - idx
  if (idx >= candidates.length) return -1;
  const rest = findLowestFrom(candidates, ballots, eliminated, idx + 1);
  if (eliminated.has(candidates[idx])) return rest;
  if (rest < 0 || rest >= candidates.length) return idx;
  const curVotes = countVotesFor(ballots, eliminated, candidates[idx]);
  const restVotes = countVotesFor(ballots, eliminated, candidates[rest]);
  if (curVotes <= restVotes) return idx;
  return rest;
}

export function findLowestActive(
  candidates: string[],
  ballots: Ballot[],
  eliminated: ReadonlySet<string>,
): number {
  //@ contract Returns the smallest index of a non-eliminated candidate attaining the minimum vote count among all active candidates, or -1 if every candidate is eliminated.
  //@ ensures \result === -1 || (0 <= \result && \result < candidates.length)
  //@ ensures \result >= 0 ==> !eliminated.has(candidates[\result])
  //@ ensures \result >= 0 ==> forall(j, 0 <= j && j < candidates.length ==> (eliminated.has(candidates[j]) || countVotesFor(ballots, eliminated, candidates[\result]) <= countVotesFor(ballots, eliminated, candidates[j])))
  //@ ensures \result >= 0 ==> forall(j, 0 <= j && j < \result ==> (eliminated.has(candidates[j]) || countVotesFor(ballots, eliminated, candidates[\result]) < countVotesFor(ballots, eliminated, candidates[j])))
  //@ ensures \result === -1 ==> forall(j, 0 <= j && j < candidates.length ==> eliminated.has(candidates[j]))
  return findLowestFrom(candidates, ballots, eliminated, 0);
}

export function allActiveEqual(
  candidates: string[],
  ballots: Ballot[],
  eliminated: ReadonlySet<string>,
  targetVotes: number,
): boolean {
  //@ contract Returns true if and only if every non-eliminated candidate has vote count equal to targetVotes.
  //@ ensures \result === forall(i, 0 <= i && i < candidates.length ==> (eliminated.has(candidates[i]) || countVotesFor(ballots, eliminated, candidates[i]) === targetVotes))
  for (let i = 0; i < candidates.length; i++) {
    //@ invariant 0 <= i && i <= candidates.length
    //@ invariant forall(j, 0 <= j && j < i ==> (eliminated.has(candidates[j]) || countVotesFor(ballots, eliminated, candidates[j]) === targetVotes))
    if (!eliminated.has(candidates[i]) && countVotesFor(ballots, eliminated, candidates[i]) !== targetVotes) {
      return false;
    }
  }
  return true;
}

export function tallyRound(
  candidates: string[],
  ballots: Ballot[],
  eliminated: ReadonlySet<string>,
): RoundOutcome {
  //@ contract On a "winner" outcome, the returned candidate is not eliminated and its reported votes form a majority of its reported activeVotes; on "eliminate", the candidate is not eliminated and every active candidate has at least the reported votes; on "tie", every active candidate has vote count equal to the reported votes ("empty" outcomes and exact vote-field bindings are not part of the proven contract).
  //@ ensures \result.tag === "winner" ==> (!eliminated.has(\result.candidate) && isMajority(\result.votes, \result.activeVotes))
  //@ ensures \result.tag === "eliminate" ==> (!eliminated.has(\result.candidate) && forall(i, 0 <= i && i < candidates.length ==> (eliminated.has(candidates[i]) || countVotesFor(ballots, eliminated, candidates[i]) >= \result.votes)))
  //@ ensures \result.tag === "tie" ==> forall(i, 0 <= i && i < candidates.length ==> (eliminated.has(candidates[i]) || countVotesFor(ballots, eliminated, candidates[i]) === \result.votes))
  const exhausted = countExhausted(ballots, eliminated);
  const activeVotes = ballots.length - exhausted;
  if (activeVotes <= 0) {
    return { tag: "empty" };
  }
  const winIdx = findMajorityWinner(candidates, ballots, eliminated, activeVotes);
  if (winIdx >= 0) {
    const c = candidates[winIdx];
    return { tag: "winner", candidate: c, votes: countVotesFor(ballots, eliminated, c), activeVotes };
  }
  const lowIdx = findLowestActive(candidates, ballots, eliminated);
  if (lowIdx < 0) {
    return { tag: "empty" };
  }
  const lowCand = candidates[lowIdx];
  const lowVotes = countVotesFor(ballots, eliminated, lowCand);
  if (allActiveEqual(candidates, ballots, eliminated, lowVotes)) {
    return { tag: "tie", votes: lowVotes, activeVotes };
  }
  return { tag: "eliminate", candidate: lowCand, votes: lowVotes, activeVotes };
}
