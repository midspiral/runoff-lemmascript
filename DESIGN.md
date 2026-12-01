# Runoff — Design & Verification Methodology

Runoff is a login-free ranked-choice (Instant-Runoff Voting) group poll app built from day 1 on **LemmaScript**, **`lemmascript-quint`**, and **Quint**, and deployed as a single **Cloudflare Worker + SQLite Durable Object**.

Create a poll, share the voter link (`#p=<code>`), let everyone rank their choices in preference order, and watch live Instant-Runoff Voting eliminate bottom choices and transfer votes round by round. A separate private creator link (`#p=<code>&manage=<token>`) locks or reopens voting.

---

## Four-Layer Verification Architecture

Runoff splits unbounded voting math from multi-voter temporal protocols and real Cloudflare Worker runtime execution:

### 1. Unbounded Pure Core ([`src/tally.ts`](src/tally.ts) → LemmaScript / Dafny)
Written in production TypeScript with `//@` contracts and proved in Dafny for **all ballot counts $N \ge 0$** and **all candidate list lengths $C \ge 0$**:

- **First Active Choice (`firstActiveChoice`):** scans a ballot's ranking against `eliminated: ReadonlySet<string>` and returns the highest-ranked active choice (or `""` if exhausted), proved sound and complete.
- **Exact Ballot Conservation (`ballotConservation`):** proves `countExhausted(ballots, eliminated) + sumActiveVotes(candidates, ballots, eliminated) === ballots.length` for arbitrary numbers of ballots and candidates — no vote is ever created, dropped, or double-counted across elimination rounds.
- **Admission & Majority Guards (`canAcceptBallot`, `isMajority`):** definitional boolean guards enforcing `"open"` poll status, non-empty voter ID, non-empty valid rankings (`validCandidates.has(...)`), and strict `votes * 2 > activeVotes`.
- **One-Voter-One-Ballot (`findVoter`, `upsertBallot`):** sound, leftmost, complete voter lookup and in-place revote replacement (preserving ballot count on revotes and incrementing by 1 on new voters).
- **Round Evaluation (`findMajorityWinner`, `findLowestActive`, `allActiveEqual`, `tallyRound`):** returns a 4-variant discriminated-union ADT (`RoundOutcome = winner | eliminate | tie | empty`), proving majority soundness, global minimum vote count for eliminated candidates (with leftmost tie-break), and exact equality on ties.

**Result:** **47 verified, 0 errors**, zero axioms (additions-only proofs in [`src/tally.dfy`](src/tally.dfy)).

### 2. Generated Quint Contract Seam ([`src/tally.contracts.qnt`](src/tally.contracts.qnt) via `lemmascript-quint`)
Consumes `lsc info --typed --bodies src/tally.ts` with zero duplicated IRV math in Quint. Exercises:
- `ReadonlySet<string>` → `Set[str]` membership and `xs.indices()` quantification
- 4-variant discriminated-union `RoundOutcome` ADT + match accessors
- First-match structural fold (`firstActiveChoice`) and counting/sum folds (`countVotesFor`, `countExhausted`, `sumActiveVotes`)
- Bounded nondeterministic contract oracles (`canAcceptBallot_valid`, `findVoter_valid`, `findMajorityWinner_valid`, `findLowestActive_valid`).

### 3. Multi-Voter Protocol ([`specs/runoff.qnt`](specs/runoff.qnt) → Quint + Exhaustive TLC)
Models concurrent voters submitting and updating ranked ballots, late ballot attempts racing with `closePoll`, step-by-step IRV elimination rounds (`stepRunoff`), and creator `reopenPoll`:

- **Invariants (`RunoffSafety`):** `OneVoterOneBallotInv`, `BallotConservationInv`, `EliminatedValidInv`, `WinnerSoundInv`, and `ContractsInv`.
- **Simulation (`module runoff`):** 3/3 `quint test` scenarios + 1,000 traces × 25 steps (`2.87 s`), with all 4 non-vacuity witnesses firing (`revoteWitness` 85.6%, `lateRejectedWitness` 98.8%, `multiRoundWinnerWitness` 12.4%, `reopenWitness` 99.5%).
- **Exhaustive Verification (`module runoff_exhaustive` via `npm run quint:verify`):** TLC exhaustively checks **100% of all reachable states** — **20,561 transitions / 1,539 distinct states**, `0 states left on queue`, complete graph depth 7 — in **`1.16 s`**.
- *(Note on Apalache vs. TLC: emitting `xs.indices()` clears array-length range limits in Apalache, while dynamic upper bounds like `0..(res - 1)` from leftmost uniqueness clauses require TLC's explicit-state engine.)*

### 4. Runtime Conformance & Cloudflare Deployment ([`worker/index.ts`](worker/index.ts), [`src/engine.ts`](src/engine.ts), [`src/remoteStore.ts`](src/remoteStore.ts))
- **Same verified core everywhere:** both the browser (`LocalPollStore` / `RemotePollStore`) and the SQLite-backed `RunoffPoll` Durable Object import `applyPollOp` and `computeFullRunoff` over `src/tally.ts`.
- **`lemmascript-quint/connect` MBT ([`test/mbt.ts`](test/mbt.ts)):** replays **60 Quint `--mbt` traces (1,560 verified steps)** against `RunoffSession` + `tally.ts` with 0 mismatches and 100% action coverage.
- **Real Worker + DO Integration ([`test/integration.test.ts`](test/integration.test.ts)):** Miniflare tests real poll creation, live WebSocket fan-out across 2 clients, WS revoting, 403 rejection of invalid creator tokens, creator close + broadcast, 409 rejection of late votes, and state durability across Durable Object restarts.

---

## Contract Mutation Findings (`npm run test:mutate`)

Running `lemmascript-quint mutate` against `RunoffSafety` kills **6 core safety & optimality clauses** immediately:
- `canAcceptBallot[0.0]` (sub-conjunct `status === "open"`) → **killed** (10-state counterexample: allows voting after `closePoll`)
- `findVoter[1]` (soundness) & `findVoter[3]` (completeness) → **killed** (15 & 25 states: violates `OneVoterOneBallotInv`)
- `findMajorityWinner[1]` (soundness) → **killed** (19 states: violates `WinnerSoundInv`)
- `findLowestActive[1]` (not eliminated) & `findLowestActive[2]` (minimum vote count) → **killed** (23 & 16 states)

---

## Explicit Trust Boundary

What remains outside the formal proof:
- No login: voter identity is a chosen display name per ballot (same unlisted capability-URL trust model as Quorum and Folio); creator close/reopen is gated by a SHA-256-hashed secret token in the management URL.
- Cloudflare Durable Object storage durability, WebSocket transport reliability, abuse/rate-limiting, and React DOM rendering (`src/App.tsx`, `src/styles.css`).
