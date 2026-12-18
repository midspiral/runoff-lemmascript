# Guarantees: src/tally.ts

Generated: 2026-12-18

> Verification is **assumed** (run `lsc check` to discharge the proofs). This report vets only that each `//@ contract` faithfully describes its formal `requires`/`ensures`, via claimcheck's blind round-trip.

## Coverage

- **20** backed contracts: 20 confirmed, 0 disputed
- **0** gaps (contract with no formal spec behind it)

## Claimcheck Results

| Function | Contract | Status |
|----------|----------|--------|
| `firstActiveChoice` | When it returns "", every entry in ranking is empty or eliminated; when it returns a non-empty string, that candidate is not eliminated and appears in ranking (earliest-preference order is not part of the proven contract). | ✅ confirmed |
| `countVotesFor` | A vote count between 0 and the total number of ballots (inclusive). | ✅ confirmed |
| `countExhausted` | An exhausted-ballot count between 0 and the total number of ballots (inclusive). | ✅ confirmed |
| `sumActiveVotes` | A non-negative total of active votes. | ✅ confirmed |
| `ballotConservation` | For distinct non-empty candidates covering every entry in every ballot's ranking, returns true and establishes that countExhausted plus sumActiveVotes equals the total number of ballots. | ✅ confirmed |
| `isMajority` | Returns true if and only if activeVotes is positive and votes is strictly greater than half of activeVotes (votes * 2 > activeVotes). | ✅ confirmed |
| `resolveVoterId` | Returns claimedVoterId when authMode is "open" and verifiedEmail when authMode is "email". | ✅ confirmed |
| `canAcceptBallot` | Returns true if and only if the poll is open, voterId is non-empty, either authMode is "open" or verifiedEmail is non-empty and matches voterId, the ranking is non-empty, and every candidate in the ranking is in validCandidates. | ✅ confirmed |
| `redactBallots` | Given equal-length ballots, pairwise-distinct voterIds, pairwise-distinct opaqueIds disjoint from all voterIds, and hasDisplayName flags, returns a same-length ballot list with identical rankings where each email-mode ballot with a display name uses its opaqueId (so its original voterId appears nowhere in the output), all other ballots keep their original voterId, and output voterIds remain pairwise distinct. | ✅ confirmed |
| `redactionPreservesCounts` | Given a redacted ballot list of the same length with identical rankings at every index, returns true and establishes that countVotesFor and countExhausted match the original ballots for the given candidate and eliminated set. | ✅ confirmed |
| `findVoterFrom` | Starting at index idx (0 <= idx <= ballots.length), returns the smallest index at or after idx whose ballot has voterId, or -1 if no ballot from idx onward has that voterId. | ✅ confirmed |
| `findVoter` | Returns the smallest index in ballots whose voterId matches, or -1 if no ballot has that voterId. | ✅ confirmed |
| `replaceBallotAt` | For a valid index idx in ballots, returns a same-length ballot list with updated at idx and every other entry unchanged. | ✅ confirmed |
| `upsertBallot` | Given a non-empty voterId and ballots with pairwise-distinct voterIds, preserves the list length if voterId already exists or increases it by 1 otherwise, includes a ballot with (voterId, ranking), and preserves voterId uniqueness (unchangedness of other voters' ballots is not part of the proven contract). | ✅ confirmed |
| `findMajorityFrom` | Starting at index idx (0 <= idx <= candidates.length), returns the smallest index at or after idx of a non-eliminated candidate whose vote count is a majority of activeVotes, or -1 if none from idx onward qualifies. | ✅ confirmed |
| `findMajorityWinner` | Returns the smallest index of a non-eliminated candidate whose vote count is a majority of activeVotes, or -1 if no active candidate has a majority. | ✅ confirmed |
| `findLowestFrom` | Starting at index idx (0 <= idx <= candidates.length), returns the smallest index at or after idx of a non-eliminated candidate attaining the minimum vote count among active candidates from idx onward, or -1 if all candidates from idx onward are eliminated. | ✅ confirmed |
| `findLowestActive` | Returns the smallest index of a non-eliminated candidate attaining the minimum vote count among all active candidates, or -1 if every candidate is eliminated. | ✅ confirmed |
| `allActiveEqual` | Returns true if and only if every non-eliminated candidate has vote count equal to targetVotes. | ✅ confirmed |
| `tallyRound` | On a "winner" outcome, the returned candidate is not eliminated and its reported votes form a majority of its reported activeVotes; on "eliminate", the candidate is not eliminated and every active candidate has at least the reported votes; on "tie", every active candidate has vote count equal to the reported votes ("empty" outcomes and exact vote-field bindings are not part of the proven contract). | ✅ confirmed |

## Confirmed Guarantees

**When it returns "", every entry in ranking is empty or eliminated; when it returns a non-empty string, that candidate is not eliminated and appears in ranking (earliest-preference order is not part of the proven contract).** — `firstActiveChoice`
```
firstActiveChoice(ranking: string[], eliminated: ReadonlySet<string>): string
  ensures \result === "" ==> forall(i, 0 <= i && i < ranking.length ==> (eliminated.has(ranking[i]) || ranking[i] === ""))
  ensures \result !== "" ==> !eliminated.has(\result) && exists(i, 0 <= i && i < ranking.length && ranking[i] === \result)
```
- Back-translation: Returns either the empty string or a string from the ranking array. If it returns the empty string, then every position in the ranking array is either eliminated or already the empty string. If it returns a non-empty string, that returned string is not eliminated and appears somewhere in the ranking array.

**A vote count between 0 and the total number of ballots (inclusive).** — `countVotesFor`
```
countVotesFor(ballots: Ballot[], eliminated: ReadonlySet<string>, candidate: string): number
  ensures 0 <= \result && \result <= ballots.length
```
- Back-translation: Returns a number between 0 and the number of ballots, inclusive.

**An exhausted-ballot count between 0 and the total number of ballots (inclusive).** — `countExhausted`
```
countExhausted(ballots: Ballot[], eliminated: ReadonlySet<string>): number
  ensures 0 <= \result && \result <= ballots.length
```
- Back-translation: Returns a number between 0 and the number of ballots, inclusive.

**A non-negative total of active votes.** — `sumActiveVotes`
```
sumActiveVotes(candidates: string[], ballots: Ballot[], eliminated: ReadonlySet<string>): number
  ensures \result >= 0
```
- Back-translation: Returns a nonnegative number.

**For distinct non-empty candidates covering every entry in every ballot's ranking, returns true and establishes that countExhausted plus sumActiveVotes equals the total number of ballots.** — `ballotConservation`
```
ballotConservation(candidates: string[], ballots: Ballot[], eliminated: ReadonlySet<string>): boolean
  requires forall(i, 0 <= i && i < candidates.length ==> candidates[i] !== "")
  requires forall(i, 0 <= i && i < candidates.length ==> forall(j, i < j && j < candidates.length ==> candidates[i] !== candidates[j]))
  requires forall(b, 0 <= b && b < ballots.length ==> forall(k, 0 <= k && k < ballots[b].ranking.length ==> candidates.includes(ballots[b].ranking[k])))
  ensures \result === (countExhausted(ballots, eliminated) + sumActiveVotes(candidates, ballots, eliminated) === ballots.length)
  ensures \result
```
- Back-translation: Under the stated input assumptions, this function's boolean result is exactly whether the number of exhausted ballots plus the sum of active votes equals the number of ballots, and the contract also guarantees that the result is true. So, under the preconditions, countExhausted(ballots, eliminated) + sumActiveVotes(candidates, ballots, eliminated) === ballots.length holds.

**Returns true if and only if activeVotes is positive and votes is strictly greater than half of activeVotes (votes * 2 > activeVotes).** — `isMajority`
```
isMajority(votes: number, activeVotes: number): boolean
  ensures \result === (activeVotes > 0 && votes * 2 > activeVotes)
```
- Back-translation: Returns exactly whether activeVotes is positive and votes*2 is greater than activeVotes.

**Returns claimedVoterId when authMode is "open" and verifiedEmail when authMode is "email".** — `resolveVoterId`
```
resolveVoterId(authMode: AuthMode, claimedVoterId: string, verifiedEmail: string): string
  ensures authMode === "open" ==> \result === claimedVoterId
  ensures authMode === "email" ==> \result === verifiedEmail
```
- Back-translation: If authMode is "open", the result must equal claimedVoterId. If authMode is "email", the result must equal verifiedEmail. The contract says nothing about the result for other authMode values, if any exist.

**Returns true if and only if the poll is open, voterId is non-empty, either authMode is "open" or verifiedEmail is non-empty and matches voterId, the ranking is non-empty, and every candidate in the ranking is in validCandidates.** — `canAcceptBallot`
```
canAcceptBallot(status: PollStatus, authMode: AuthMode, voterId: string, verifiedEmail: string, ranking: string[], validCandidates: ReadonlySet<string>): boolean
  ensures \result === (status === "open" && voterId !== "" && (authMode === "open" || (verifiedEmail !== "" && voterId === verifiedEmail)) && ranking.length > 0 && forall(i, 0 <= i && i < ranking.length ==> validCandidates.has(ranking[i])))
```
- Back-translation: Returns exactly whether all of the listed acceptance conditions hold at once: status is "open"; voterId is non-empty; either authMode is "open" or else verifiedEmail is non-empty and voterId equals verifiedEmail; ranking has positive length; and every ranking entry is in validCandidates.

**Given equal-length ballots, pairwise-distinct voterIds, pairwise-distinct opaqueIds disjoint from all voterIds, and hasDisplayName flags, returns a same-length ballot list with identical rankings where each email-mode ballot with a display name uses its opaqueId (so its original voterId appears nowhere in the output), all other ballots keep their original voterId, and output voterIds remain pairwise distinct.** — `redactBallots`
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
- Back-translation: Produces an array of ballots of the same length as the input. Each output ballot keeps the same ranking as the corresponding input ballot. For each index i, if authMode is "email" and hasDisplayName[i] is true, then the output voterId at i is opaqueIds[i]; otherwise it remains the original ballots[i].voterId. For every i where authMode is "email" and hasDisplayName[i] is true, no output ballot has voterId equal to that original ballots[i].voterId. Also, all output voterIds are pairwise distinct.

**Given a redacted ballot list of the same length with identical rankings at every index, returns true and establishes that countVotesFor and countExhausted match the original ballots for the given candidate and eliminated set.** — `redactionPreservesCounts`
```
redactionPreservesCounts(ballots: Ballot[], redacted: Ballot[], eliminated: ReadonlySet<string>, candidate: string): boolean
  requires redacted.length === ballots.length
  requires forall(i, 0 <= i && i < ballots.length ==> redacted[i].ranking === ballots[i].ranking)
  ensures \result === (countVotesFor(redacted, eliminated, candidate) === countVotesFor(ballots, eliminated, candidate) && countExhausted(redacted, eliminated) === countExhausted(ballots, eliminated))
  ensures \result
```
- Back-translation: Assuming the redacted array has the same length as the original and preserves each ballot's ranking at the same index, this function's boolean result is exactly the claim that the vote count for the given candidate is unchanged and the exhausted-ballot count is unchanged, and the contract also guarantees that the result is true. So those two equalities hold under the preconditions.

**Starting at index idx (0 <= idx <= ballots.length), returns the smallest index at or after idx whose ballot has voterId, or -1 if no ballot from idx onward has that voterId.** — `findVoterFrom`
```
findVoterFrom(ballots: Ballot[], voterId: string, idx: number): number
  requires 0 <= idx && idx <= ballots.length
  ensures \result === -1 || (idx <= \result && \result < ballots.length)
  ensures \result >= 0 ==> ballots[\result].voterId === voterId
  ensures \result >= 0 ==> forall(j, idx <= j && j < \result ==> ballots[j].voterId !== voterId)
  ensures \result === -1 ==> forall(j, idx <= j && j < ballots.length ==> ballots[j].voterId !== voterId)
```
- Back-translation: Search result from a starting index. The result is either -1 or an index between idx and ballots.length-1 inclusive. If the result is nonnegative, ballots[result].voterId equals the requested voterId, and no earlier position from idx up to result-1 has that voterId. If the result is -1, then no position from idx to the end has that voterId.

**Returns the smallest index in ballots whose voterId matches, or -1 if no ballot has that voterId.** — `findVoter`
```
findVoter(ballots: Ballot[], voterId: string): number
  ensures \result === -1 || (0 <= \result && \result < ballots.length)
  ensures \result >= 0 ==> ballots[\result].voterId === voterId
  ensures \result >= 0 ==> forall(j, 0 <= j && j < \result ==> ballots[j].voterId !== voterId)
  ensures \result === -1 ==> forall(j, 0 <= j && j < ballots.length ==> ballots[j].voterId !== voterId)
```
- Back-translation: Search result over the whole ballots array. The result is either -1 or an index within the array. If the result is nonnegative, ballots[result].voterId equals the requested voterId, and no earlier position has that voterId. If the result is -1, then no position in the array has that voterId.

**For a valid index idx in ballots, returns a same-length ballot list with updated at idx and every other entry unchanged.** — `replaceBallotAt`
```
replaceBallotAt(ballots: Ballot[], idx: number, updated: Ballot): Ballot[]
  requires 0 <= idx && idx < ballots.length
  ensures \result.length === ballots.length
  ensures \result[idx] === updated
  ensures forall(j, 0 <= j && j < ballots.length && j !== idx ==> \result[j] === ballots[j])
```
- Back-translation: Returns an array of the same length as ballots, with position idx replaced by updated and every other position unchanged.

**Given a non-empty voterId and ballots with pairwise-distinct voterIds, preserves the list length if voterId already exists or increases it by 1 otherwise, includes a ballot with (voterId, ranking), and preserves voterId uniqueness (unchangedness of other voters' ballots is not part of the proven contract).** — `upsertBallot`
```
upsertBallot(ballots: Ballot[], voterId: string, ranking: string[]): Ballot[]
  requires voterId !== ""
  requires forall(i, 0 <= i && i < ballots.length ==> forall(j, i < j && j < ballots.length ==> ballots[i].voterId !== ballots[j].voterId))
  ensures findVoter(ballots, voterId) >= 0 ==> \result.length === ballots.length
  ensures findVoter(ballots, voterId) === -1 ==> \result.length === ballots.length + 1
  ensures exists(i, 0 <= i && i < \result.length && \result[i].voterId === voterId && \result[i].ranking === ranking)
  ensures forall(i, 0 <= i && i < \result.length ==> forall(j, i < j && j < \result.length ==> \result[i].voterId !== \result[j].voterId))
```
- Back-translation: Given a non-empty voterId and an input ballot array whose voterIds are pairwise distinct, the result has the same length if that voterId was already present, otherwise length one greater. The result contains at least one ballot whose voterId is the given voterId and whose ranking is the given ranking. The result's voterIds are pairwise distinct.

**Starting at index idx (0 <= idx <= candidates.length), returns the smallest index at or after idx of a non-eliminated candidate whose vote count is a majority of activeVotes, or -1 if none from idx onward qualifies.** — `findMajorityFrom`
```
findMajorityFrom(candidates: string[], ballots: Ballot[], eliminated: ReadonlySet<string>, activeVotes: number, idx: number): number
  requires 0 <= idx && idx <= candidates.length
  ensures \result === -1 || (idx <= \result && \result < candidates.length)
  ensures \result >= 0 ==> !eliminated.has(candidates[\result]) && isMajority(countVotesFor(ballots, eliminated, candidates[\result]), activeVotes)
  ensures \result >= 0 ==> forall(j, idx <= j && j < \result ==> (eliminated.has(candidates[j]) || !isMajority(countVotesFor(ballots, eliminated, candidates[j]), activeVotes)))
  ensures \result === -1 ==> forall(j, idx <= j && j < candidates.length ==> (eliminated.has(candidates[j]) || !isMajority(countVotesFor(ballots, eliminated, candidates[j]), activeVotes)))
```
- Back-translation: Searches candidates starting at idx. The result is either -1 or an index between idx and candidates.length-1. If the result is nonnegative, that candidate is not eliminated and has a majority according to isMajority(countVotesFor(...), activeVotes). Also, every earlier candidate position from idx up to result-1 is either eliminated or does not have a majority. If the result is -1, then every candidate from idx onward is either eliminated or does not have a majority.

**Returns the smallest index of a non-eliminated candidate whose vote count is a majority of activeVotes, or -1 if no active candidate has a majority.** — `findMajorityWinner`
```
findMajorityWinner(candidates: string[], ballots: Ballot[], eliminated: ReadonlySet<string>, activeVotes: number): number
  ensures \result === -1 || (0 <= \result && \result < candidates.length)
  ensures \result >= 0 ==> !eliminated.has(candidates[\result]) && isMajority(countVotesFor(ballots, eliminated, candidates[\result]), activeVotes)
  ensures \result >= 0 ==> forall(j, 0 <= j && j < \result ==> (eliminated.has(candidates[j]) || !isMajority(countVotesFor(ballots, eliminated, candidates[j]), activeVotes)))
  ensures \result === -1 ==> forall(j, 0 <= j && j < candidates.length ==> (eliminated.has(candidates[j]) || !isMajority(countVotesFor(ballots, eliminated, candidates[j]), activeVotes)))
```
- Back-translation: Searches the whole candidates array. The result is either -1 or an index within the array. If the result is nonnegative, that candidate is not eliminated and has a majority according to isMajority(countVotesFor(...), activeVotes). Also, every earlier candidate position is either eliminated or does not have a majority. If the result is -1, then every candidate is either eliminated or does not have a majority.

**Starting at index idx (0 <= idx <= candidates.length), returns the smallest index at or after idx of a non-eliminated candidate attaining the minimum vote count among active candidates from idx onward, or -1 if all candidates from idx onward are eliminated.** — `findLowestFrom`
```
findLowestFrom(candidates: string[], ballots: Ballot[], eliminated: ReadonlySet<string>, idx: number): number
  requires 0 <= idx && idx <= candidates.length
  ensures \result === -1 || (idx <= \result && \result < candidates.length)
  ensures \result >= 0 ==> !eliminated.has(candidates[\result])
  ensures \result >= 0 ==> forall(j, idx <= j && j < candidates.length ==> (eliminated.has(candidates[j]) || countVotesFor(ballots, eliminated, candidates[\result]) <= countVotesFor(ballots, eliminated, candidates[j])))
  ensures \result >= 0 ==> forall(j, idx <= j && j < \result ==> (eliminated.has(candidates[j]) || countVotesFor(ballots, eliminated, candidates[\result]) < countVotesFor(ballots, eliminated, candidates[j])))
  ensures \result === -1 ==> forall(j, idx <= j && j < candidates.length ==> eliminated.has(candidates[j]))
```
- Back-translation: Searches candidates starting at idx for a lowest-vote non-eliminated candidate. The result is either -1 or an index between idx and candidates.length-1. If the result is nonnegative, that candidate is not eliminated. Its vote count is less than or equal to the vote count of every non-eliminated candidate from idx onward. In addition, every earlier non-eliminated candidate between idx and result-1 has strictly more votes than the returned candidate. If the result is -1, then every candidate from idx onward is eliminated.

**Returns the smallest index of a non-eliminated candidate attaining the minimum vote count among all active candidates, or -1 if every candidate is eliminated.** — `findLowestActive`
```
findLowestActive(candidates: string[], ballots: Ballot[], eliminated: ReadonlySet<string>): number
  ensures \result === -1 || (0 <= \result && \result < candidates.length)
  ensures \result >= 0 ==> !eliminated.has(candidates[\result])
  ensures \result >= 0 ==> forall(j, 0 <= j && j < candidates.length ==> (eliminated.has(candidates[j]) || countVotesFor(ballots, eliminated, candidates[\result]) <= countVotesFor(ballots, eliminated, candidates[j])))
  ensures \result >= 0 ==> forall(j, 0 <= j && j < \result ==> (eliminated.has(candidates[j]) || countVotesFor(ballots, eliminated, candidates[\result]) < countVotesFor(ballots, eliminated, candidates[j])))
  ensures \result === -1 ==> forall(j, 0 <= j && j < candidates.length ==> eliminated.has(candidates[j]))
```
- Back-translation: Searches the whole candidates array for a lowest-vote non-eliminated candidate. The result is either -1 or an index within the array. If the result is nonnegative, that candidate is not eliminated. Its vote count is less than or equal to the vote count of every non-eliminated candidate in the array. In addition, every earlier non-eliminated candidate has strictly more votes than the returned candidate. If the result is -1, then every candidate is eliminated.

**Returns true if and only if every non-eliminated candidate has vote count equal to targetVotes.** — `allActiveEqual`
```
allActiveEqual(candidates: string[], ballots: Ballot[], eliminated: ReadonlySet<string>, targetVotes: number): boolean
  ensures \result === forall(i, 0 <= i && i < candidates.length ==> (eliminated.has(candidates[i]) || countVotesFor(ballots, eliminated, candidates[i]) === targetVotes))
```
- Back-translation: Returns exactly whether every candidate is either eliminated or has vote count equal to targetVotes.

**On a "winner" outcome, the returned candidate is not eliminated and its reported votes form a majority of its reported activeVotes; on "eliminate", the candidate is not eliminated and every active candidate has at least the reported votes; on "tie", every active candidate has vote count equal to the reported votes ("empty" outcomes and exact vote-field bindings are not part of the proven contract).** — `tallyRound`
```
tallyRound(candidates: string[], ballots: Ballot[], eliminated: ReadonlySet<string>): RoundOutcome
  ensures \result.tag === "winner" ==> (!eliminated.has(\result.candidate) && isMajority(\result.votes, \result.activeVotes))
  ensures \result.tag === "eliminate" ==> (!eliminated.has(\result.candidate) && forall(i, 0 <= i && i < candidates.length ==> (eliminated.has(candidates[i]) || countVotesFor(ballots, eliminated, candidates[i]) >= \result.votes)))
  ensures \result.tag === "tie" ==> forall(i, 0 <= i && i < candidates.length ==> (eliminated.has(candidates[i]) || countVotesFor(ballots, eliminated, candidates[i]) === \result.votes))
```
- Back-translation: Constrains the returned RoundOutcome by tag. If the tag is "winner", then the returned candidate is not eliminated and the returned votes and activeVotes satisfy isMajority. If the tag is "eliminate", then the returned candidate is not eliminated and every non-eliminated candidate in candidates has vote count at least result.votes. If the tag is "tie", then every non-eliminated candidate in candidates has vote count exactly result.votes. The contract does not state that one of these tags must occur, nor does it relate result.candidate or result.votes to candidates except through these implications.

