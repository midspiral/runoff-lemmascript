# Runoff — Verified Ranked-Choice Group Polls

A real ranked-choice (Instant-Runoff Voting) group poll app deployed as a single **Cloudflare Worker + SQLite Durable Object** (matching [Quorum](https://github.com/midspiral/quorum-lemmascript) and [Folio](https://github.com/midspiral/folio-lemmascript)), built from day 1 on [LemmaScript](https://github.com/midspiral/LemmaScript) + [`lemmascript-quint`](https://github.com/midspiral/lemmascript-quint) + [Quint](https://quint-lang.org/).

Try the deployed app: [runoff.lemmascript.app](https://runoff.lemmascript.app/).

Read [DESIGN.md](DESIGN.md) for the four-layer verification architecture, exhaustive TLC verification results, contract-mutation findings, Worker secrets setup, and explicit trust boundary.

Create either an **open** poll (login-free, chosen name) or an **email-verified** poll (6-digit Email OTP, 1 ballot per verified email, with optional display names and wire-level email redaction). Share one link, let everyone drag/click to rank options, and step through live Instant-Runoff rounds as lowest-ranked choices drop and votes transfer — backed by Dafny proofs, Quint simulation, **TLC exhaustive model checking**, and `lemmascript-quint/connect` model-based testing (MBT).

## Run & Deploy

```sh
npm install
cp .dev.vars.example .dev.vars  # Optional: enables keyless local dev Email OTP on localhost
npm run dev                     # Local Vite + Cloudflare Worker + Durable Object
npm run deploy                  # Production build + wrangler deploy
```

For production email-verified polls, configure `AUTH_SECRET`, `STYTCH_PROJECT_ID`, `STYTCH_SECRET`, and `STYTCH_ENV` via `npx wrangler secret put` (see [DESIGN.md](DESIGN.md#worker-secrets--local-dev-configuration)).

## Verification Stack

1. **Unbounded Pure Core ([src/tally.ts](src/tally.ts) → LemmaScript / Dafny, 53 VCs, 0 errors):**
   - `firstActiveChoice` over `ReadonlySet<string>` eliminated candidates.
   - `ballotConservation`: proves `countExhausted + sumActiveVotes === ballots.length` for **all** ballot counts $N \ge 0$ and candidate counts $C \ge 0$.
   - `resolveVoterId`, `canAcceptBallot` (status, immutable `AuthMode = "open" | "email"`, verified-email / anti-impersonation, and valid-ranking admission guard), and `isMajority`.
   - `redactBallots` & `redactionPreservesCounts`: proves wire-level email redaction for voters with optional display names never leaks their raw email, preserves distinctness, and leaves `countVotesFor` / `countExhausted` identical for all $N \ge 0$.
   - `findVoter` / `upsertBallot` (one-voter-one-ballot), `findMajorityWinner`, `findLowestActive` (minimum-vote elimination with leftmost tie-break), `allActiveEqual`, and `tallyRound` returning a 4-variant discriminated-union `RoundOutcome` ADT.
2. **Runtime Boundary Precondition Guards ([src/tally.guarded.ts](src/tally.guarded.ts) via `lsc guard`):**
   - Compiles the quantified Dafny `//@ requires` from `src/tally.ts` into fail-closed runtime wrappers imported by [src/engine.ts](src/engine.ts), [src/runoffExplain.ts](src/runoffExplain.ts), and [worker/index.ts](worker/index.ts): enforces candidate non-emptiness/distinctness & ballot validity (`ballotConservation`), one-voter-one-ballot distinctness (`upsertBallot`), and wire-level email/opaque-ID disjointness (`redactBallots`) fail-closed at the Worker/UI boundary.
3. **Generated Quint Contracts ([src/tally.contracts.qnt](src/tally.contracts.qnt) via `lemmascript-quint`):**
   - Exercises `AuthMode`/`PollStatus` unions, `Set[str]`, `RoundOutcome` 4-variant ADT, `firstActiveChoice` first-match fold, `count*`/`sum*` structural folds, redaction contracts, and bounded nondeterministic `*_valid` oracles.
3. **Multi-Voter & Email OTP Protocols ([specs/runoff.qnt](specs/runoff.qnt) + [specs/runoff_auth.qnt](specs/runoff_auth.qnt) → Quint + TLC Exhaustive):**
   - `runoff`: 4/4 `quint test` scenarios + 1,000-trace simulation with 7 non-vacuity witnesses (`revoteWitness`, `lateRejectedWitness`, `multiRoundWinnerWitness`, `reopenWitness`, `verifiedVoteWitness`, `unverifiedRejectedWitness`, `impersonationRejectedWitness`), plus exhaustive TLC verification (`runoff_exhaustive`: 114,290 states / 3,555 distinct).
   - `runoff_auth`: 1/1 `quint test` scenario + 1,000-trace simulation with 8 non-vacuity witnesses (browser-bound OTP handshake, cross-browser/replay rejection, logout invalidation, wire-level email redaction), plus exhaustive TLC verification (`runoff_auth_exhaustive`: 28,745 states / 1,288 distinct).
4. **Runtime Conformance & Worker Integration ([test/mbt.ts](test/mbt.ts), [test/integration.test.ts](test/integration.test.ts), [test/stytch.test.ts](test/stytch.test.ts), [test/explain.test.ts](test/explain.test.ts)):**
   - Replays 60 Quint `--mbt` traces (1,560 steps) via `lemmascript-quint/connect` against real `RunoffSession` + `tally.ts`.
   - Miniflare integration tests verify real Worker + SQLite Durable Object WebSocket fan-out, revoting, creator capability-token auth, close locking, Email OTP handshake, cross-browser/replay/impersonation rejection, WS vote block, wire-level email redaction, and durable restart.

## Commands

```sh
npm test              # Build + unit/Stytch/explain tests + real Miniflare Worker/DO integration tests
npm run verify:core   # Dafny verification of src/tally.ts (53 VCs)
npm run guard         # Regenerate src/tally.guarded.ts fail-closed runtime boundary guards
npm run quint:check   # lemmascript-quint check + quint test + 1,000-trace simulation + witnesses (both specs)
npm run quint:verify  # Exhaustive TLC model checking on runoff_exhaustive + runoff_auth_exhaustive
npm run test:mbt      # 60 traces / 1,560 steps via lemmascript-quint/connect
npm run test:mutate   # Clause + sub-conjunct mutation suite via lemmascript-quint
npm run verify:all    # Everything end-to-end
```
