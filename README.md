# Runoff — Verified Ranked-Choice Group Polls

A real, login-free ranked-choice (Instant-Runoff Voting) group poll app deployed as a single **Cloudflare Worker + SQLite Durable Object** (matching [Quorum](https://github.com/midspiral/quorum-lemmascript) and [Folio](https://github.com/midspiral/folio-lemmascript)), built from day 1 on [LemmaScript](https://github.com/midspiral/LemmaScript) + [`lemmascript-quint`](https://github.com/midspiral/lemmascript-quint) + [Quint](https://quint-lang.org/).

Try the deployed app: [runoff.lemmascript.app](https://runoff.lemmascript.app/).

Read [DESIGN.md](DESIGN.md) for the four-layer verification architecture, exhaustive TLC verification results, contract-mutation findings, and explicit trust boundary.

Create a poll, share the link, let everyone drag/click to rank options, and watch live Instant-Runoff rounds eliminate lowest-ranked choices and transfer votes to next preferences — backed by Dafny proofs, Quint simulation, **TLC exhaustive model checking**, and `lemmascript-quint/connect` model-based testing (MBT).

## Run & Deploy

```sh
npm install
npm run dev       # Local Vite + Cloudflare Worker + Durable Object
npm run deploy    # Production build + wrangler deploy
```

## Verification Stack

1. **Unbounded Pure Core ([src/tally.ts](src/tally.ts) → LemmaScript / Dafny, 47 VCs, 0 errors):**
   - `firstActiveChoice` over `ReadonlySet<string>` eliminated candidates.
   - `ballotConservation`: proves `countExhausted + sumActiveVotes === ballots.length` for **all** ballot counts $N \ge 0$ and candidate counts $C \ge 0$.
   - `canAcceptBallot` (4-conjunct admission guard), `isMajority`, `findVoter` / `upsertBallot` (one-voter-one-ballot), `findMajorityWinner`, `findLowestActive` (minimum-vote elimination with leftmost tie-break), `allActiveEqual`, and `tallyRound` returning a 4-variant discriminated-union `RoundOutcome` ADT.
2. **Generated Quint Contracts ([src/tally.contracts.qnt](src/tally.contracts.qnt) via `lemmascript-quint`):**
   - Exercises `Set[str]`, `RoundOutcome` 4-variant ADT, `firstActiveChoice` first-match fold, `count*`/`sum*` structural folds, and bounded nondeterministic `*_valid` oracles.
3. **Multi-Voter Protocol ([specs/runoff.qnt](specs/runoff.qnt) → Quint + TLC Exhaustive):**
   - `runoff`: 3/3 `quint test` scenarios + 1,000-trace simulation with 4 non-vacuity witnesses (`revoteWitness`, `lateRejectedWitness`, `multiRoundWinnerWitness`, `reopenWitness`).
   - `runoff_exhaustive`: finite-state exhaustive verification via `quint verify --backend=tlc`.
4. **Runtime Conformance & Worker Integration ([test/mbt.ts](test/mbt.ts), [test/integration.test.ts](test/integration.test.ts)):**
   - Replays 60 Quint `--mbt` traces (1,560 steps) via `lemmascript-quint/connect` against real `RunoffSession` + `tally.ts`.
   - Miniflare integration test verifies real Worker + SQLite Durable Object WebSocket fan-out, revoting, creator capability-token auth, close locking, and durable restart.

## Commands

```sh
npm test              # Build + unit tests + real Miniflare Worker/DO integration test
npm run verify:core   # Dafny verification of src/tally.ts (47 VCs)
npm run quint:check   # lemmascript-quint check + quint test + 1,000-trace simulation + witnesses
npm run quint:verify  # Exhaustive TLC model checking on runoff_exhaustive
npm run test:mbt      # 60 traces / 1,560 steps via lemmascript-quint/connect
npm run test:mutate   # Clause + sub-conjunct mutation suite via lemmascript-quint
npm run verify:all    # Everything end-to-end
```
