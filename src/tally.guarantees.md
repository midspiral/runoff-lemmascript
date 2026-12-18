# Guarantees: src/tally.ts

Generated: 2026-12-18

> Verification is **assumed** (run `lsc check` to discharge the proofs). This report vets only that each `//@ contract` faithfully describes its formal `requires`/`ensures`, via claimcheck's blind round-trip.

## Coverage

- **20** backed contracts: 20 confirmed, 0 disputed
- **0** gaps (contract with no formal spec behind it)

## Claimcheck Results

| Function | Contract | Status |
|----------|----------|--------|
| `firstActiveChoice` | Returns an empty string only when every ranked choice is empty or eliminated, and any non-empty choice it returns is still active and present in the ranking (preference order itself is not part of the proven contract). | ✅ confirmed |
| `countVotesFor` | Bounded between 0 and the number of ballots; what the number counts comes from the function body, not the proven contract. | ✅ confirmed |
| `countExhausted` | Bounded between 0 and the number of ballots; what the number counts comes from the function body, not the proven contract. | ✅ confirmed |
| `sumActiveVotes` | Always non-negative; what the sum totals comes from the function body, not the proven contract. | ✅ confirmed |
| `ballotConservation` | Ballot conservation: for valid ballots over distinct non-empty candidates, no vote is created, dropped, or double-counted — exhausted ballots plus active votes always equal the total ballot count. | ✅ confirmed |
| `isMajority` | Strict majority: true exactly when there is at least one active vote and the candidate holds strictly more than half of them. | ✅ confirmed |
| `resolveVoterId` | Uses the claimed voter ID in open polls and the verified email in email-verified polls. | ✅ confirmed |
| `canAcceptBallot` | Admission guard: accepts a ballot exactly when the poll is open, the voter is identified (and email-verified without impersonation in email polls), and the ranking has at least one choice with every choice in the valid candidate set. | ✅ confirmed |
| `redactBallots` | Privacy-preserving wire redaction: in email polls, replaces each ballot with a display name using its disjoint opaque ID so that voter's original ID appears nowhere in the output, preserves all rankings and all other voter IDs, and keeps output voter IDs distinct. | ✅ confirmed |
| `redactionPreservesCounts` | Tally invariance under redaction: rewriting voter IDs while keeping every ballot's ranking intact leaves every candidate's vote count and the exhausted count identical. | ✅ confirmed |
| `findVoterFrom` | Leftmost voter search from a starting offset: returns the earliest matching ballot at or after idx, or -1 if none remains. | ✅ confirmed |
| `findVoter` | One-voter lookup: returns the earliest ballot belonging to this voter, or -1 if they have not voted. | ✅ confirmed |
| `replaceBallotAt` | In-place ballot replacement: updates the ballot at idx while leaving every other ballot untouched. | ✅ confirmed |
| `upsertBallot` | One-voter-one-ballot upsert: keeps the ballot count unchanged on a revote and grows it by one for a new voter, records the voter's new ranking, and preserves voter uniqueness (leaving other voters untouched is not part of the proven contract). | ✅ confirmed |
| `findMajorityFrom` | Leftmost majority search from a starting offset: returns the earliest active candidate at or after idx holding a majority of active votes, or -1 if none qualifies. | ✅ confirmed |
| `findMajorityWinner` | Majority winner search: returns the earliest active candidate holding a majority of active votes, or -1 if no active candidate has a majority. | ✅ confirmed |
| `findLowestFrom` | Minimum-vote search from a starting offset: returns the earliest active candidate at or after idx with the fewest votes in that suffix, or -1 if all remaining candidates are eliminated. | ✅ confirmed |
| `findLowestActive` | Elimination target selection: returns the active candidate with the fewest votes (breaking ties by earliest candidate order), or -1 if all candidates are eliminated. | ✅ confirmed |
| `allActiveEqual` | Exact tie check: true exactly when every non-eliminated candidate has the target vote count. | ✅ confirmed |
| `tallyRound` | Round outcome soundness: a winner is active with a reported majority, an elimination target is active with no active candidate holding fewer votes, and a tie means all active candidates share the reported vote count (empty outcomes and exact vote-field bindings are not part of the proven contract). | ✅ confirmed |

## Confirmed Guarantees

**Returns an empty string only when every ranked choice is empty or eliminated, and any non-empty choice it returns is still active and present in the ranking (preference order itself is not part of the proven contract).** — `firstActiveChoice`
```
firstActiveChoice(ranking: string[], eliminated: ReadonlySet<string>): string
  ensures \result === "" ==> forall(i, 0 <= i && i < ranking.length ==> (eliminated.has(ranking[i]) || ranking[i] === ""))
  ensures \result !== "" ==> !eliminated.has(\result) && exists(i, 0 <= i && i < ranking.length && ranking[i] === \result)
```
- Back-translation: Given a ranking array and a set of eliminated names, this returns a string. If the returned string is empty, then every entry of the ranking array is either eliminated or the empty string. If the returned string is nonempty, then the returned string is not eliminated and appears somewhere in the ranking array.

**Bounded between 0 and the number of ballots; what the number counts comes from the function body, not the proven contract.** — `countVotesFor`
```
countVotesFor(ballots: Ballot[], eliminated: ReadonlySet<string>, candidate: string): number
  ensures 0 <= \result && \result <= ballots.length
```
- Back-translation: Given a ballot array, an eliminated set, and a candidate string, this returns a number between 0 and the number of ballots inclusive.

**Bounded between 0 and the number of ballots; what the number counts comes from the function body, not the proven contract.** — `countExhausted`
```
countExhausted(ballots: Ballot[], eliminated: ReadonlySet<string>): number
  ensures 0 <= \result && \result <= ballots.length
```
- Back-translation: Given a ballot array and an eliminated set, this returns a number between 0 and the number of ballots inclusive.

**Always non-negative; what the sum totals comes from the function body, not the proven contract.** — `sumActiveVotes`
```
sumActiveVotes(candidates: string[], ballots: Ballot[], eliminated: ReadonlySet<string>): number
  ensures \result >= 0
```
- Back-translation: Given candidate, ballot, and eliminated inputs, this returns a nonnegative number.

**Ballot conservation: for valid ballots over distinct non-empty candidates, no vote is created, dropped, or double-counted — exhausted ballots plus active votes always equal the total ballot count.** — `ballotConservation`
```
ballotConservation(candidates: string[], ballots: Ballot[], eliminated: ReadonlySet<string>): boolean
  requires forall(i, 0 <= i && i < candidates.length ==> candidates[i] !== "")
  requires forall(i, 0 <= i && i < candidates.length ==> forall(j, i < j && j < candidates.length ==> candidates[i] !== candidates[j]))
  requires forall(b, 0 <= b && b < ballots.length ==> forall(k, 0 <= k && k < ballots[b].ranking.length ==> candidates.includes(ballots[b].ranking[k])))
  ensures \result === (countExhausted(ballots, eliminated) + sumActiveVotes(candidates, ballots, eliminated) === ballots.length)
  ensures \result
```
- Back-translation: Under the stated input assumptions, this returns true, and its result is exactly the truth value of the equation countExhausted(ballots, eliminated) + sumActiveVotes(candidates, ballots, eliminated) === ballots.length. Because the function is also guaranteed to return true, the equality must hold under the preconditions.

**Strict majority: true exactly when there is at least one active vote and the candidate holds strictly more than half of them.** — `isMajority`
```
isMajority(votes: number, activeVotes: number): boolean
  ensures \result === (activeVotes > 0 && votes * 2 > activeVotes)
```
- Back-translation: This boolean result is exactly whether activeVotes is positive and votes * 2 is greater than activeVotes.

**Uses the claimed voter ID in open polls and the verified email in email-verified polls.** — `resolveVoterId`
```
resolveVoterId(authMode: AuthMode, claimedVoterId: string, verifiedEmail: string): string
  ensures authMode === "open" ==> \result === claimedVoterId
  ensures authMode === "email" ==> \result === verifiedEmail
```
- Back-translation: If authMode is "open", the result is exactly claimedVoterId. If authMode is "email", the result is exactly verifiedEmail. The contract says nothing for other authMode values.

**Admission guard: accepts a ballot exactly when the poll is open, the voter is identified (and email-verified without impersonation in email polls), and the ranking has at least one choice with every choice in the valid candidate set.** — `canAcceptBallot`
```
canAcceptBallot(status: PollStatus, authMode: AuthMode, voterId: string, verifiedEmail: string, ranking: string[], validCandidates: ReadonlySet<string>): boolean
  ensures \result === (status === "open" && voterId !== "" && (authMode === "open" || (verifiedEmail !== "" && voterId === verifiedEmail)) && ranking.length > 0 && forall(i, 0 <= i && i < ranking.length ==> validCandidates.has(ranking[i])))
```
- Back-translation: This boolean result is exactly the truth value of a conjunction: status is "open"; voterId is nonempty; and either authMode is "open" or both verifiedEmail is nonempty and voterId equals verifiedEmail; and ranking has positive length; and every ranking entry is contained in validCandidates.

**Privacy-preserving wire redaction: in email polls, replaces each ballot with a display name using its disjoint opaque ID so that voter's original ID appears nowhere in the output, preserves all rankings and all other voter IDs, and keeps output voter IDs distinct.** — `redactBallots`
```
redactBallots(authMode: AuthMode, ballots: Ballot[], opaqueIds: string[], hasDisplayName: boolean[]): Ballot[]
  requires opaqueIds.length === ballots.length
  requires hasDisplayName.length === ballots.length
  requires forall(i, 0 <= i && i < ballots.length ==> forall(j, i < j && j < ballots.length ==> ballots[i].voterId !== ballots[j].voterId))
  requires forall(i, 0 <= i && i < ballots.length ==> forall(j, i < j && j < ballots.length ==> opaqueIds[i] !== opaqueIds[j]))
  requires forall(i, 0 <= i && i < ballots.length ==> forall(j, 0 <= j && j < ballots.length ==> opaqueIds[i] !== ballots[j].voterId))
  ensures \result.length === ballots.length
  ensures forall(i, 0 <= i && i < ballots.length ==> \result[i].ranking === ballots[i].ranking)
  ensures forall(i, 0 <= i && i < ballots.length ==> ((authMode === "email" && hasDisplayName[i]) ==> \result[i].voterId === opaqueIds[i]))
  ensures forall(i, 0 <= i && i < ballots.length ==> (!(authMode === "email" && hasDisplayName[i]) ==> \result[i].voterId === ballots[i].voterId))
  ensures forall(i, 0 <= i && i < ballots.length ==> ((authMode === "email" && hasDisplayName[i]) ==> forall(j, 0 <= j && j < \result.length ==> \result[j].voterId !== ballots[i].voterId)))
  ensures forall(i, 0 <= i && i < \result.length ==> forall(j, i < j && j < \result.length ==> \result[i].voterId !== \result[j].voterId))
```
- Back-translation: Under the stated assumptions about lengths and ID uniqueness, this returns a ballot array of the same length. Each output ballot keeps the same ranking as the corresponding input ballot. For each index i, if authMode is "email" and hasDisplayName[i] is true, then output voterId i is replaced by opaqueIds[i]; otherwise output voterId i stays equal to ballots[i].voterId. Also, whenever an input ballot is redacted in that way, no output ballot has that original voterId. Finally, all output voterIds are pairwise distinct.

**Tally invariance under redaction: rewriting voter IDs while keeping every ballot's ranking intact leaves every candidate's vote count and the exhausted count identical.** — `redactionPreservesCounts`
```
redactionPreservesCounts(ballots: Ballot[], redacted: Ballot[], eliminated: ReadonlySet<string>, candidate: string): boolean
  requires redacted.length === ballots.length
  requires forall(i, 0 <= i && i < ballots.length ==> redacted[i].ranking === ballots[i].ranking)
  ensures \result === (countVotesFor(redacted, eliminated, candidate) === countVotesFor(ballots, eliminated, candidate) && countExhausted(redacted, eliminated) === countExhausted(ballots, eliminated))
  ensures \result
```
- Back-translation: If redacted has the same length as ballots and each corresponding ranking is identical, then this returns true, and its result is exactly the conjunction that countVotesFor on redacted equals countVotesFor on ballots for the given candidate and countExhausted on redacted equals countExhausted on ballots. Because the function is also guaranteed to return true, those equalities hold under the preconditions.

**Leftmost voter search from a starting offset: returns the earliest matching ballot at or after idx, or -1 if none remains.** — `findVoterFrom`
```
findVoterFrom(ballots: Ballot[], voterId: string, idx: number): number
  requires 0 <= idx && idx <= ballots.length
  ensures \result === -1 || (idx <= \result && \result < ballots.length)
  ensures \result >= 0 ==> ballots[\result].voterId === voterId
  ensures \result >= 0 ==> forall(j, idx <= j && j < \result ==> ballots[j].voterId !== voterId)
  ensures \result === -1 ==> forall(j, idx <= j && j < ballots.length ==> ballots[j].voterId !== voterId)
```
- Back-translation: Starting from index idx, this returns either -1 or an index within ballots from idx onward. If it returns a nonnegative index, that ballot's voterId equals the requested voterId, and no earlier index from idx up to just before the result has that voterId. If it returns -1, then no ballot from idx to the end has that voterId.

**One-voter lookup: returns the earliest ballot belonging to this voter, or -1 if they have not voted.** — `findVoter`
```
findVoter(ballots: Ballot[], voterId: string): number
  ensures \result === -1 || (0 <= \result && \result < ballots.length)
  ensures \result >= 0 ==> ballots[\result].voterId === voterId
  ensures \result >= 0 ==> forall(j, 0 <= j && j < \result ==> ballots[j].voterId !== voterId)
  ensures \result === -1 ==> forall(j, 0 <= j && j < ballots.length ==> ballots[j].voterId !== voterId)
```
- Back-translation: This returns either -1 or an index within the ballots array. If it returns a nonnegative index, that ballot's voterId equals the requested voterId, and no earlier ballot has that voterId. If it returns -1, then no ballot in the array has that voterId.

**In-place ballot replacement: updates the ballot at idx while leaving every other ballot untouched.** — `replaceBallotAt`
```
replaceBallotAt(ballots: Ballot[], idx: number, updated: Ballot): Ballot[]
  requires 0 <= idx && idx < ballots.length
  ensures \result.length === ballots.length
  ensures \result[idx] === updated
  ensures forall(j, 0 <= j && j < ballots.length && j !== idx ==> \result[j] === ballots[j])
```
- Back-translation: This returns a ballot array of the same length as the input, with position idx replaced by updated and every other position unchanged.

**One-voter-one-ballot upsert: keeps the ballot count unchanged on a revote and grows it by one for a new voter, records the voter's new ranking, and preserves voter uniqueness (leaving other voters untouched is not part of the proven contract).** — `upsertBallot`
```
upsertBallot(ballots: Ballot[], voterId: string, ranking: string[]): Ballot[]
  requires voterId !== ""
  requires forall(i, 0 <= i && i < ballots.length ==> forall(j, i < j && j < ballots.length ==> ballots[i].voterId !== ballots[j].voterId))
  ensures findVoter(ballots, voterId) >= 0 ==> \result.length === ballots.length
  ensures findVoter(ballots, voterId) === -1 ==> \result.length === ballots.length + 1
  ensures exists(i, 0 <= i && i < \result.length && \result[i].voterId === voterId && \result[i].ranking === ranking)
  ensures forall(i, 0 <= i && i < \result.length ==> forall(j, i < j && j < \result.length ==> \result[i].voterId !== \result[j].voterId))
```
- Back-translation: Assuming the given voterId is nonempty and all input ballot voterIds are pairwise distinct, this either keeps the same length if findVoter(ballots, voterId) is nonnegative, or increases the length by 1 if findVoter(ballots, voterId) is -1. In all cases, the result contains some ballot whose voterId equals voterId and whose ranking equals the given ranking, and all voterIds in the result are pairwise distinct.

**Leftmost majority search from a starting offset: returns the earliest active candidate at or after idx holding a majority of active votes, or -1 if none qualifies.** — `findMajorityFrom`
```
findMajorityFrom(candidates: string[], ballots: Ballot[], eliminated: ReadonlySet<string>, activeVotes: number, idx: number): number
  requires 0 <= idx && idx <= candidates.length
  ensures \result === -1 || (idx <= \result && \result < candidates.length)
  ensures \result >= 0 ==> !eliminated.has(candidates[\result]) && isMajority(countVotesFor(ballots, eliminated, candidates[\result]), activeVotes)
  ensures \result >= 0 ==> forall(j, idx <= j && j < \result ==> (eliminated.has(candidates[j]) || !isMajority(countVotesFor(ballots, eliminated, candidates[j]), activeVotes)))
  ensures \result === -1 ==> forall(j, idx <= j && j < candidates.length ==> (eliminated.has(candidates[j]) || !isMajority(countVotesFor(ballots, eliminated, candidates[j]), activeVotes)))
```
- Back-translation: Starting from candidate index idx, this returns either -1 or an index within candidates from idx onward. If it returns a nonnegative index, that candidate is not eliminated and has a majority according to isMajority(countVotesFor(...), activeVotes). Also, no earlier index from idx up to just before the result names a non-eliminated candidate with majority. If it returns -1, then no candidate from idx onward is both non-eliminated and a majority candidate.

**Majority winner search: returns the earliest active candidate holding a majority of active votes, or -1 if no active candidate has a majority.** — `findMajorityWinner`
```
findMajorityWinner(candidates: string[], ballots: Ballot[], eliminated: ReadonlySet<string>, activeVotes: number): number
  ensures \result === -1 || (0 <= \result && \result < candidates.length)
  ensures \result >= 0 ==> !eliminated.has(candidates[\result]) && isMajority(countVotesFor(ballots, eliminated, candidates[\result]), activeVotes)
  ensures \result >= 0 ==> forall(j, 0 <= j && j < \result ==> (eliminated.has(candidates[j]) || !isMajority(countVotesFor(ballots, eliminated, candidates[j]), activeVotes)))
  ensures \result === -1 ==> forall(j, 0 <= j && j < candidates.length ==> (eliminated.has(candidates[j]) || !isMajority(countVotesFor(ballots, eliminated, candidates[j]), activeVotes)))
```
- Back-translation: This returns either -1 or an index within the candidates array. If it returns a nonnegative index, that candidate is not eliminated and has a majority according to isMajority(countVotesFor(...), activeVotes). Also, no earlier candidate in the array is both non-eliminated and a majority candidate. If it returns -1, then no candidate in the array is both non-eliminated and a majority candidate.

**Minimum-vote search from a starting offset: returns the earliest active candidate at or after idx with the fewest votes in that suffix, or -1 if all remaining candidates are eliminated.** — `findLowestFrom`
```
findLowestFrom(candidates: string[], ballots: Ballot[], eliminated: ReadonlySet<string>, idx: number): number
  requires 0 <= idx && idx <= candidates.length
  ensures \result === -1 || (idx <= \result && \result < candidates.length)
  ensures \result >= 0 ==> !eliminated.has(candidates[\result])
  ensures \result >= 0 ==> forall(j, idx <= j && j < candidates.length ==> (eliminated.has(candidates[j]) || countVotesFor(ballots, eliminated, candidates[\result]) <= countVotesFor(ballots, eliminated, candidates[j])))
  ensures \result >= 0 ==> forall(j, idx <= j && j < \result ==> (eliminated.has(candidates[j]) || countVotesFor(ballots, eliminated, candidates[\result]) < countVotesFor(ballots, eliminated, candidates[j])))
  ensures \result === -1 ==> forall(j, idx <= j && j < candidates.length ==> eliminated.has(candidates[j]))
```
- Back-translation: Starting from candidate index idx, this returns either -1 or an index within candidates from idx onward. If it returns a nonnegative index, that candidate is not eliminated. It has a vote count less than or equal to every non-eliminated candidate from idx onward, and it has a strictly smaller vote count than every non-eliminated candidate that appears earlier between idx and the result. If it returns -1, then every candidate from idx onward is eliminated.

**Elimination target selection: returns the active candidate with the fewest votes (breaking ties by earliest candidate order), or -1 if all candidates are eliminated.** — `findLowestActive`
```
findLowestActive(candidates: string[], ballots: Ballot[], eliminated: ReadonlySet<string>): number
  ensures \result === -1 || (0 <= \result && \result < candidates.length)
  ensures \result >= 0 ==> !eliminated.has(candidates[\result])
  ensures \result >= 0 ==> forall(j, 0 <= j && j < candidates.length ==> (eliminated.has(candidates[j]) || countVotesFor(ballots, eliminated, candidates[\result]) <= countVotesFor(ballots, eliminated, candidates[j])))
  ensures \result >= 0 ==> forall(j, 0 <= j && j < \result ==> (eliminated.has(candidates[j]) || countVotesFor(ballots, eliminated, candidates[\result]) < countVotesFor(ballots, eliminated, candidates[j])))
  ensures \result === -1 ==> forall(j, 0 <= j && j < candidates.length ==> eliminated.has(candidates[j]))
```
- Back-translation: This returns either -1 or an index within the candidates array. If it returns a nonnegative index, that candidate is not eliminated. It has a vote count less than or equal to every non-eliminated candidate in the array, and it has a strictly smaller vote count than every non-eliminated candidate that appears earlier in the array. If it returns -1, then every candidate in the array is eliminated.

**Exact tie check: true exactly when every non-eliminated candidate has the target vote count.** — `allActiveEqual`
```
allActiveEqual(candidates: string[], ballots: Ballot[], eliminated: ReadonlySet<string>, targetVotes: number): boolean
  ensures \result === forall(i, 0 <= i && i < candidates.length ==> (eliminated.has(candidates[i]) || countVotesFor(ballots, eliminated, candidates[i]) === targetVotes))
```
- Back-translation: This boolean result is exactly whether every candidate is either eliminated or has vote count exactly targetVotes.

**Round outcome soundness: a winner is active with a reported majority, an elimination target is active with no active candidate holding fewer votes, and a tie means all active candidates share the reported vote count (empty outcomes and exact vote-field bindings are not part of the proven contract).** — `tallyRound`
```
tallyRound(candidates: string[], ballots: Ballot[], eliminated: ReadonlySet<string>): RoundOutcome
  ensures \result.tag === "winner" ==> (!eliminated.has(\result.candidate) && isMajority(\result.votes, \result.activeVotes))
  ensures \result.tag === "eliminate" ==> (!eliminated.has(\result.candidate) && forall(i, 0 <= i && i < candidates.length ==> (eliminated.has(candidates[i]) || countVotesFor(ballots, eliminated, candidates[i]) >= \result.votes)))
  ensures \result.tag === "tie" ==> forall(i, 0 <= i && i < candidates.length ==> (eliminated.has(candidates[i]) || countVotesFor(ballots, eliminated, candidates[i]) === \result.votes))
```
- Back-translation: This returns a RoundOutcome. If the outcome tag is "winner", then the reported candidate is not eliminated and the reported votes constitute a majority of the reported activeVotes according to isMajority. If the tag is "eliminate", then the reported candidate is not eliminated and every non-eliminated candidate in candidates has at least result.votes votes. If the tag is "tie", then every non-eliminated candidate in candidates has exactly result.votes votes. The contract does not say that one of these tags must occur, nor does it relate activeVotes or votes to actual counts except through the stated implications.

