# Runoff — Design & Verification Methodology

Runoff is a ranked-choice (Instant-Runoff Voting) group poll app built from day 1 on **LemmaScript**, **`lemmascript-quint`**, and **Quint**, and deployed as a single **Cloudflare Worker + SQLite Durable Object** (zero D1 database required).

Create either an **open** poll (login-free, chosen display name) or an **email-verified** poll (6-digit Email OTP, 1 ballot per verified email, with an optional display name that triggers wire-level email redaction). Share the voter link (`#p=<code>`), let everyone rank their choices in preference order, and watch live Instant-Runoff Voting eliminate bottom choices and transfer votes round by round. A separate private creator link (`#p=<code>&manage=<token>`) locks or reopens voting without requiring creator sign-in.

---

## Four-Layer Verification Architecture

Runoff splits unbounded voting & privacy math from multi-voter temporal protocols and real Cloudflare Worker runtime execution:

### 1. Unbounded Pure Core ([`src/tally.ts`](src/tally.ts) → LemmaScript / Dafny)
Written in production TypeScript with `//@` contracts and proved in Dafny for **all ballot counts $N \ge 0$** and **all candidate list lengths $C \ge 0$**:

- **First Active Choice (`firstActiveChoice`):** scans a ballot's ranking against `eliminated: ReadonlySet<string>` and returns the highest-ranked active choice (or `""` if exhausted), proved sound and complete.
- **Exact Ballot Conservation (`ballotConservation`):** proves `countExhausted(ballots, eliminated) + sumActiveVotes(candidates, ballots, eliminated) === ballots.length` for arbitrary numbers of ballots and candidates — no vote is ever created, dropped, or double-counted across elimination rounds.
- **Identity Resolution, Admission & Majority Guards (`resolveVoterId`, `canAcceptBallot`, `isMajority`):** definitional boolean guards enforcing `"open"` poll status, non-empty voter ID, immutable `AuthMode = "open" | "email"` authorization (`authMode === "email"` requires `verifiedEmail !== "" && voterId === verifiedEmail`, preventing both unverified ballots and cross-voter impersonation), non-empty valid rankings (`validCandidates.has(...)`), and strict `votes * 2 > activeVotes`.
- **Wire-Level Email Redaction & Tally Invariance (`redactBallots`, `redactionPreservesCounts`):** proves for all $N \ge 0$ that in an `"email"` poll:
  - Any voter who supplies an optional display name (`hasDisplayName[i]`) has their raw email replaced by an opaque per-poll ID (`opaqueIds[i]`) and their raw email does not appear in **any** ballot's `voterId` in the redacted wire payload.
  - Any voter who leaves display name blank retains their full verified email (`result[i].voterId === ballots[i].voterId`).
  - Distinctness (`OneVoterOneBallot`) is preserved on the redacted wire view.
  - Redaction preserves `countVotesFor` and `countExhausted` identically for every candidate and elimination set — guaranteeing browser IRV tallies over redacted ballots match the server's canonical ballots exactly.
- **One-Voter-One-Ballot (`findVoter`, `upsertBallot`):** sound, leftmost, complete voter lookup and in-place revote replacement (preserving ballot count on revotes and incrementing by 1 on new voters).
- **Round Evaluation (`findMajorityWinner`, `findLowestActive`, `allActiveEqual`, `tallyRound`):** returns a 4-variant discriminated-union ADT (`RoundOutcome = winner | eliminate | tie | empty`), proving majority soundness, global minimum vote count for eliminated candidates (with leftmost tie-break), and exact equality on ties.

**Result:** **53 verified, 0 errors**, zero axioms (strictly additions-only proofs in [`src/tally.dfy`](src/tally.dfy)).

### 2. Generated Quint Contract Seam ([`src/tally.contracts.qnt`](src/tally.contracts.qnt) via `lemmascript-quint`)
Consumes `lsc info --typed --bodies src/tally.ts` with zero duplicated IRV or redaction math in Quint. Exercises:
- `AuthMode` and `PollStatus` union types, `ReadonlySet<string>` → `Set[str]` membership, and `xs.indices()` quantification
- 4-variant discriminated-union `RoundOutcome` ADT + match accessors
- First-match structural fold (`firstActiveChoice`) and counting/sum folds (`countVotesFor`, `countExhausted`, `sumActiveVotes`)
- Bounded nondeterministic contract oracles (`canAcceptBallot_valid`, `findVoter_valid`, `findMajorityWinner_valid`, `findLowestActive_valid`) and redaction contracts (`redactBallots_requires`/`_ensures`, `redactionPreservesCounts`).

### 3. Multi-Voter & Email OTP Protocols ([`specs/runoff.qnt`](specs/runoff.qnt) + [`specs/runoff_auth.qnt`](specs/runoff_auth.qnt) → Quint + Exhaustive TLC)

1. **Core Multi-Voter IRV + Auth Mode ([`specs/runoff.qnt`](specs/runoff.qnt)):**
   Models concurrent voters across both `"open"` and `"email"` polls, email verification (`verifyVoter`), adversarial unverified and cross-voter impersonation attempts, late ballot attempts racing with `closePoll`, step-by-step IRV elimination rounds (`stepRunoff`), and creator `reopenPoll`:
   - **Invariants (`RunoffSafety`):** `OneVoterOneBallotInv`, `BallotConservationInv`, `EliminatedValidInv`, `WinnerSoundInv`, `AuthModeImmutableInv`, `VerifiedBallotsOnlyInv`, `NoImpersonationInv`, and `ContractsInv`.
   - **Simulation (`module runoff`):** 4/4 `quint test` scenarios + 1,000 traces × 25 steps (`2.25 s`), with all 7 non-vacuity witnesses firing (`revoteWitness` 47.8%, `lateRejectedWitness` 98.9%, `multiRoundWinnerWitness` 5.6%, `reopenWitness` 76.0%, `verifiedVoteWitness` 24.9%, `unverifiedRejectedWitness` 39.5%, `impersonationRejectedWitness` 41.7%).
   - **Exhaustive Verification (`module runoff_exhaustive` via `npm run quint:verify`):** TLC exhaustively checks **100% of all reachable states** — **114,290 states generated / 3,555 distinct states**, `0 states left on queue`, complete graph depth 10 — in **`1.33 s`**.

2. **Email OTP Handshake & Wire-Level Redaction ([`specs/runoff_auth.qnt`](specs/runoff_auth.qnt)):**
   Models multi-browser 6-digit Email OTP verification (`sendOtp`, `verifyOtp`, `logout`), browser-bound `HttpOnly` challenge cookies, single-use OTP invalidation, cross-browser OTP hijacking attempts, optional display names, wire-level email redaction, and concurrent voting/close races:
   - **Invariants (`AuthProtocolSafety`):** `OneVoterOneBallotInv`, `BallotConservationInv`, `VerifiedBallotsOnlyInv`, `SessionVerifiedInv`, `NoImpersonationInv`, `RedactionPrivacyInv` (no labeled voter's email ever appears in the redacted wire payload; unlabeled voters show full email; redaction preserves exact counts), and `contractsOk`.
   - **Simulation (`module runoff_auth`):** 1/1 `quint test` scenario + 1,000 traces × 25 steps (`1.48 s`), with all 8 non-vacuity witnesses firing (`verifiedVoteWitness` 8.2%, `redactedDisplayNameWitness` 5.5%, `fullEmailShownWitness` 3.5%, `badOtpRejectedWitness` 99.6%, `crossBrowserOtpRejectedWitness` 69.9%, `unverifiedVoteRejectedWitness` 92.4%, `impersonationRejectedWitness` 8.9%, `logoutBlocksVoteWitness` 31.2%).
   - **Exhaustive Verification (`module runoff_auth_exhaustive` via `npm run quint:verify`):** TLC exhaustively checks **100% of all reachable states** — **28,745 states generated / 1,288 distinct states**, `0 states left on queue`, complete graph depth 10 — in **`1.09 s`**.

*(Note on Apalache vs. TLC: emitting `xs.indices()` clears array-length range limits in Apalache, while dynamic upper bounds like `0..(res - 1)` from leftmost uniqueness clauses require TLC's explicit-state engine.)*

### 4. Runtime Conformance & Cloudflare Deployment ([`worker/index.ts`](worker/index.ts), [`worker/stytch.ts`](worker/stytch.ts), [`src/engine.ts`](src/engine.ts), [`src/remoteStore.ts`](src/remoteStore.ts))
- **Same verified core everywhere:** both the browser (`LocalPollStore` / `RemotePollStore`) and the SQLite-backed `RunoffPoll` Durable Object import `applyPollOp`, `redactPollForPublic`, and `computeFullRunoff` over `src/tally.ts`.
- **Stateless Email OTP Auth (zero D1):**
  - Worker integrates with Stytch Consumer Email OTP (`/v1/otps/email/login_or_create` + `/v1/otps/authenticate`) via two plain `fetch` calls ([`worker/stytch.ts`](worker/stytch.ts)), plus a loopback-only local dev OTP mode (`DEV_AUTH=local`, see [`.dev.vars.example`](.dev.vars.example)).
  - Uses HMAC-SHA256-signed `HttpOnly; SameSite=Lax` (`__Host-` + `Secure` on HTTPS) cookies signed with `AUTH_SECRET`: a 10-minute `otp` challenge cookie binding `(email, methodId)` to the requesting browser (preventing cross-browser OTP hijacking / login CSRF), and a 30-day `session` cookie holding the normalized verified email.
  - On email-verified polls, the Worker constructs a fresh internal DO request injecting `verifiedEmail` (never trusting client headers or body), rejects WebSocket `vote` frames (keeping WS broadcast-only), and runs `redactPollForPublic` on every `GET`, `POST /vote`, and WebSocket broadcast.
- **`lemmascript-quint/connect` MBT ([`test/mbt.ts`](test/mbt.ts)):** replays **60 Quint `--mbt` traces (1,560 verified steps)** against `RunoffSession` + `tally.ts` with 0 mismatches and 100% action coverage across `init`, `verifyVoter`, `submitVote`, `closePoll`, `stepRunoff`, and `reopenPoll`.
- **Unit & Stytch Tests ([`test/tally.test.ts`](test/tally.test.ts), [`test/explain.test.ts`](test/explain.test.ts), [`test/stytch.test.ts`](test/stytch.test.ts)):** 10/10 passing, covering IRV transfers, 500-voter conservation, email auth & redaction invariance, and Stytch config/OTP endpoint binding.
- **Real Worker + DO Integration ([`test/integration.test.ts`](test/integration.test.ts)):** Miniflare tests both open polls (creation, live WS fan-out, WS revoting, creator auth, close lock, DO restart durability) and email-verified polls (fail-closed when unconfigured, OTP send/verify, wrong/replayed/cross-browser OTP rejection, impersonation rejection, WS vote block, wire-level email redaction vs. full-email default across HTTP & WS, logout invalidation, creator close without login, and DO restart durability).

---

## Contract Mutation Findings (`npm run test:mutate`)

Running `lemmascript-quint mutate` against `RunoffSafety` kills **7 core safety, authorization & optimality clauses** immediately:
- `canAcceptBallot[0.0]` (sub-conjunct `status === "open"`) → **killed** (10-state counterexample: allows voting after `closePoll`)
- `canAcceptBallot[0.2]` (sub-conjunct `authMode === "open" || (verifiedEmail !== "" && voterId === verifiedEmail)`) → **killed** (8-state counterexample: violates `VerifiedBallotsOnlyInv` / `NoImpersonationInv`)
- `findVoter[1]` (soundness) & `findVoter[3]` (completeness) → **killed** (13 & 23 states: violates `OneVoterOneBallotInv`)
- `findMajorityWinner[1]` (soundness) → **killed** (15 states: violates `WinnerSoundInv`)
- `findLowestActive[1]` (not eliminated) & `findLowestActive[2]` (minimum vote count) → **killed** (7 & 5 states)

---

## Worker Secrets & Local Dev Configuration

To enable email-verified polls on a deployed Cloudflare Worker (no Stytch redirect URL allowlist is required for Email OTP):

```sh
npx wrangler secret put AUTH_SECRET        # random secret >= 16 chars (HMAC cookie signing)
npx wrangler secret put STYTCH_PROJECT_ID  # project-test-... or project-live-...
npx wrangler secret put STYTCH_SECRET      # secret-test-... or secret-live-...
npx wrangler secret put STYTCH_ENV         # "test" or "live" (must match project ID prefix)
```

For local `wrangler dev` without sending emails, copy [`.dev.vars.example`](.dev.vars.example) to `.dev.vars` (`DEV_AUTH=local`).

---

## Explicit Trust Boundary

What remains outside the formal proof:
- **Open polls:** voter identity is a chosen display name per ballot (same unlisted capability-URL trust model as Quorum and Folio).
- **Email-verified polls:** email delivery, 6-digit OTP generation/single-use/rate-limiting inside Stytch, WebCrypto HMAC/SHA-256 primitives, browser `HttpOnly` cookie isolation, and per-poll opaque ID collision resistance (`"v:" + sha256(...).slice(0, 16)`).
- **Creator management:** gated by a SHA-256-hashed secret token in the management URL (`#p=<code>&manage=<token>`).
- **Platform & UI:** Cloudflare Durable Object storage durability, WebSocket transport reliability, abuse/rate-limiting on `/api/polls`, and React DOM rendering (`src/App.tsx`, `src/styles.css`).
