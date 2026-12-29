// Runoff — Multi-Voter Ranked-Choice (Instant-Runoff) Poll Protocol
//
// Imports types (including `AuthMode`, `RoundOutcome` 4-variant ADT, and `Set[str]`),
// structural folds (`firstActiveChoice`, `countVotesFor`, `countExhausted`,
// `sumActiveVotes`), `*_requires`/`*_ensures`, and bounded nondeterministic
// oracles (`canAcceptBallot_valid`, `findVoter_valid`, `findMajorityWinner_valid`,
// `findLowestActive_valid`) generated from `src/tally.ts` by `lemmascript-quint`.

module runoff {
  import tally_contracts.* from "../src/tally.contracts"

  pure val CANDIDATES: List[str] = ["A", "B", "C"]
  pure val CANDIDATE_SET: Set[str] = Set("A", "B", "C")
  pure val VOTERS: Set[str] = Set("v1", "v2", "v3", "v4")
  pure val AUTH_MODES: Set[AuthMode] = Set("open", "email")
  pure val RANKINGS: Set[List[str]] = Set(
    ["A"],
    ["B"],
    ["C"],
    ["A", "B"],
    ["B", "C"],
    ["C", "A"],
    ["A", "C", "B"],
    ["C", "B", "A"],
  )

  var authMode: AuthMode
  var initialAuthMode: AuthMode
  var verifiedVoters: Set[str]
  var status: PollStatus
  var ballots: List[Ballot]
  var eliminated: Set[str]
  var finalized: bool
  var outcome: RoundOutcome
  var roundsRun: int
  var contractsOk: bool
  var impersonationOccurred: bool

  // Non-vacuity witness counters
  var revoteCount: int
  var lateRejectedCount: int
  var eliminationCount: int
  var reopenCount: int
  var verifiedVoteCount: int
  var unverifiedRejectedCount: int
  var impersonationRejectedCount: int

  // ── Actions ──────────────────────────────────────────────────

  action init = {
    nondet mode = AUTH_MODES.oneOf()
    all {
      authMode' = mode,
      initialAuthMode' = mode,
      verifiedVoters' = Set(),
      status' = "open",
      ballots' = [],
      eliminated' = Set(),
      finalized' = false,
      outcome' = Empty,
      roundsRun' = 0,
      contractsOk' = true,
      impersonationOccurred' = false,
      revoteCount' = 0,
      lateRejectedCount' = 0,
      eliminationCount' = 0,
      reopenCount' = 0,
      verifiedVoteCount' = 0,
      unverifiedRejectedCount' = 0,
      impersonationRejectedCount' = 0,
    }
  }

  action initWithMode(mode: AuthMode): bool = all {
    authMode' = mode,
    initialAuthMode' = mode,
    verifiedVoters' = Set(),
    status' = "open",
    ballots' = [],
    eliminated' = Set(),
    finalized' = false,
    outcome' = Empty,
    roundsRun' = 0,
    contractsOk' = true,
    impersonationOccurred' = false,
    revoteCount' = 0,
    lateRejectedCount' = 0,
    eliminationCount' = 0,
    reopenCount' = 0,
    verifiedVoteCount' = 0,
    unverifiedRejectedCount' = 0,
    impersonationRejectedCount' = 0,
  }

  // A voter completes email OTP verification.
  action verifyVoter(voter: str): bool = all {
    authMode == "email",
    not(voter.in(verifiedVoters)),
    authMode' = authMode,
    initialAuthMode' = initialAuthMode,
    verifiedVoters' = verifiedVoters.union(Set(voter)),
    status' = status,
    ballots' = ballots,
    eliminated' = eliminated,
    finalized' = finalized,
    outcome' = outcome,
    roundsRun' = roundsRun,
    contractsOk' = contractsOk,
    impersonationOccurred' = impersonationOccurred,
    revoteCount' = revoteCount,
    lateRejectedCount' = lateRejectedCount,
    eliminationCount' = eliminationCount,
    reopenCount' = reopenCount,
    verifiedVoteCount' = verifiedVoteCount,
    unverifiedRejectedCount' = unverifiedRejectedCount,
    impersonationRejectedCount' = impersonationRejectedCount,
  }

  // Voter submits or updates a ranked ballot.
  // Models legitimate votes, late votes racing with closePoll, unverified attempts
  // (verifiedEmail == ""), and impersonation attempts (verifiedEmail != voter).
  action submitVote(voter: str, verifiedEmail: str, ranking: List[str]): bool = {
    val acceptSet = canAcceptBallot_valid(status, authMode, voter, verifiedEmail, ranking, CANDIDATE_SET)
    all {
      acceptSet.size() > 0,
      nondet accepted = acceptSet.oneOf()
      if (accepted) {
        val idxSet = findVoter_valid(ballots, voter)
        all {
          idxSet.size() > 0,
          nondet idx = idxSet.oneOf()
          val entry: Ballot = { voterId: voter, ranking: ranking }
          val nextBallots =
            if (idx >= 0) ballots.replaceAt(idx, entry)
            else ballots.append(entry)
          // Constant lambda is exact here: every `findVoter` call in `upsertBallot_ensures`
          // queries this exact `(ballots, voter)` pair, for which `idx` was drawn from `findVoter_valid`.
          val upsertOk = upsertBallot_requires(ballots, voter, ranking) and
                         upsertBallot_ensures((_bs, _who) => idx, ballots, voter, ranking, nextBallots)
          val badAuth = authMode == "email" and (verifiedEmail == "" or verifiedEmail != voter)
          all {
            authMode' = authMode,
            initialAuthMode' = initialAuthMode,
            verifiedVoters' = verifiedVoters,
            status' = status,
            ballots' = nextBallots,
            eliminated' = eliminated,
            finalized' = finalized,
            outcome' = outcome,
            roundsRun' = roundsRun,
            contractsOk' = (contractsOk and upsertOk),
            impersonationOccurred' = (impersonationOccurred or badAuth),
            revoteCount' = if (idx >= 0) revoteCount + 1 else revoteCount,
            lateRejectedCount' = lateRejectedCount,
            eliminationCount' = eliminationCount,
            reopenCount' = reopenCount,
            verifiedVoteCount' = if (authMode == "email") verifiedVoteCount + 1 else verifiedVoteCount,
            unverifiedRejectedCount' = unverifiedRejectedCount,
            impersonationRejectedCount' = impersonationRejectedCount,
          }
        }
      } else all {
        authMode' = authMode,
        initialAuthMode' = initialAuthMode,
        verifiedVoters' = verifiedVoters,
        status' = status,
        ballots' = ballots,
        eliminated' = eliminated,
        finalized' = finalized,
        outcome' = outcome,
        roundsRun' = roundsRun,
        contractsOk' = contractsOk,
        impersonationOccurred' = impersonationOccurred,
        revoteCount' = revoteCount,
        lateRejectedCount' = if (status == "closed") lateRejectedCount + 1 else lateRejectedCount,
        eliminationCount' = eliminationCount,
        reopenCount' = reopenCount,
        verifiedVoteCount' = verifiedVoteCount,
        unverifiedRejectedCount' =
          if (status == "open" and authMode == "email" and verifiedEmail == "") unverifiedRejectedCount + 1
          else unverifiedRejectedCount,
        impersonationRejectedCount' =
          if (status == "open" and authMode == "email" and verifiedEmail != "" and verifiedEmail != voter)
            impersonationRejectedCount + 1
          else impersonationRejectedCount,
      },
    }
  }

  // Poll creator closes voting so ballots are locked for instant-runoff counting.
  action closePoll: bool = all {
    status == "open",
    authMode' = authMode,
    initialAuthMode' = initialAuthMode,
    verifiedVoters' = verifiedVoters,
    status' = "closed",
    ballots' = ballots,
    eliminated' = Set(),
    finalized' = false,
    outcome' = Empty,
    roundsRun' = 0,
    contractsOk' = contractsOk,
    impersonationOccurred' = impersonationOccurred,
    revoteCount' = revoteCount,
    lateRejectedCount' = lateRejectedCount,
    eliminationCount' = eliminationCount,
    reopenCount' = reopenCount,
    verifiedVoteCount' = verifiedVoteCount,
    unverifiedRejectedCount' = unverifiedRejectedCount,
    impersonationRejectedCount' = impersonationRejectedCount,
  }

  // Advance one Instant-Runoff Voting round using the LemmaScript contract oracles.
  action stepRunoff: bool = {
    val exhausted = countExhausted(ballots, eliminated)
    val activeVotes = ballots.length() - exhausted
    all {
      status == "closed",
      not(finalized),
      if (activeVotes <= 0) {
        val nextOutcome: RoundOutcome = Empty
        val ensOk = tallyRound_ensures(CANDIDATES, ballots, eliminated, nextOutcome)
        all {
          authMode' = authMode,
          initialAuthMode' = initialAuthMode,
          verifiedVoters' = verifiedVoters,
          status' = status,
          ballots' = ballots,
          eliminated' = eliminated,
          finalized' = true,
          outcome' = nextOutcome,
          roundsRun' = roundsRun + 1,
          contractsOk' = (contractsOk and ensOk),
          impersonationOccurred' = impersonationOccurred,
          revoteCount' = revoteCount,
          lateRejectedCount' = lateRejectedCount,
          eliminationCount' = eliminationCount,
          reopenCount' = reopenCount,
          verifiedVoteCount' = verifiedVoteCount,
          unverifiedRejectedCount' = unverifiedRejectedCount,
          impersonationRejectedCount' = impersonationRejectedCount,
        }
      } else {
        val winSet = findMajorityWinner_valid(CANDIDATES, ballots, eliminated, activeVotes)
        all {
          winSet.size() > 0,
          nondet winIdx = winSet.oneOf()
          if (winIdx >= 0) {
            val c = CANDIDATES[winIdx]
            val v = countVotesFor(ballots, eliminated, c)
            val nextOutcome: RoundOutcome = Winner({ candidate: c, votes: v, activeVotes: activeVotes })
            val ensOk = tallyRound_ensures(CANDIDATES, ballots, eliminated, nextOutcome)
            all {
              authMode' = authMode,
              initialAuthMode' = initialAuthMode,
              verifiedVoters' = verifiedVoters,
              status' = status,
              ballots' = ballots,
              eliminated' = eliminated,
              finalized' = true,
              outcome' = nextOutcome,
              roundsRun' = roundsRun + 1,
              contractsOk' = (contractsOk and ensOk),
              impersonationOccurred' = impersonationOccurred,
              revoteCount' = revoteCount,
              lateRejectedCount' = lateRejectedCount,
              eliminationCount' = eliminationCount,
              reopenCount' = reopenCount,
              verifiedVoteCount' = verifiedVoteCount,
              unverifiedRejectedCount' = unverifiedRejectedCount,
              impersonationRejectedCount' = impersonationRejectedCount,
            }
          } else {
            val lowSet = findLowestActive_valid(CANDIDATES, ballots, eliminated)
            all {
              lowSet.size() > 0,
              nondet lowIdx = lowSet.oneOf()
              if (lowIdx < 0) {
                val nextOutcome: RoundOutcome = Empty
                val ensOk = tallyRound_ensures(CANDIDATES, ballots, eliminated, nextOutcome)
                all {
                  authMode' = authMode,
                  initialAuthMode' = initialAuthMode,
                  verifiedVoters' = verifiedVoters,
                  status' = status,
                  ballots' = ballots,
                  eliminated' = eliminated,
                  finalized' = true,
                  outcome' = nextOutcome,
                  roundsRun' = roundsRun + 1,
                  contractsOk' = (contractsOk and ensOk),
                  impersonationOccurred' = impersonationOccurred,
                  revoteCount' = revoteCount,
                  lateRejectedCount' = lateRejectedCount,
                  eliminationCount' = eliminationCount,
                  reopenCount' = reopenCount,
                  verifiedVoteCount' = verifiedVoteCount,
                  unverifiedRejectedCount' = unverifiedRejectedCount,
                  impersonationRejectedCount' = impersonationRejectedCount,
                }
              } else {
                val lowCand = CANDIDATES[lowIdx]
                val lowVotes = countVotesFor(ballots, eliminated, lowCand)
                if (allActiveEqual(CANDIDATES, ballots, eliminated, lowVotes)) {
                  val nextOutcome: RoundOutcome = Tie({ votes: lowVotes, activeVotes: activeVotes })
                  val ensOk = tallyRound_ensures(CANDIDATES, ballots, eliminated, nextOutcome)
                  all {
                    authMode' = authMode,
                    initialAuthMode' = initialAuthMode,
                    verifiedVoters' = verifiedVoters,
                    status' = status,
                    ballots' = ballots,
                    eliminated' = eliminated,
                    finalized' = true,
                    outcome' = nextOutcome,
                    roundsRun' = roundsRun + 1,
                    contractsOk' = (contractsOk and ensOk),
                    impersonationOccurred' = impersonationOccurred,
                    revoteCount' = revoteCount,
                    lateRejectedCount' = lateRejectedCount,
                    eliminationCount' = eliminationCount,
                    reopenCount' = reopenCount,
                    verifiedVoteCount' = verifiedVoteCount,
                    unverifiedRejectedCount' = unverifiedRejectedCount,
                    impersonationRejectedCount' = impersonationRejectedCount,
                  }
                } else {
                  val nextOutcome: RoundOutcome = Eliminate({ candidate: lowCand, votes: lowVotes, activeVotes: activeVotes })
                  val ensOk = tallyRound_ensures(CANDIDATES, ballots, eliminated, nextOutcome)
                  all {
                    authMode' = authMode,
                    initialAuthMode' = initialAuthMode,
                    verifiedVoters' = verifiedVoters,
                    status' = status,
                    ballots' = ballots,
                    eliminated' = eliminated.union(Set(lowCand)),
                    finalized' = false,
                    outcome' = nextOutcome,
                    roundsRun' = roundsRun + 1,
                    contractsOk' = (contractsOk and ensOk),
                    impersonationOccurred' = impersonationOccurred,
                    revoteCount' = revoteCount,
                    lateRejectedCount' = lateRejectedCount,
                    eliminationCount' = eliminationCount + 1,
                    reopenCount' = reopenCount,
                    verifiedVoteCount' = verifiedVoteCount,
                    unverifiedRejectedCount' = unverifiedRejectedCount,
                    impersonationRejectedCount' = impersonationRejectedCount,
                  }
                }
              },
            }
          },
        }
      },
    }
  }

  // Poll creator reopens a closed poll, clearing elimination rounds while preserving all ballots.
  action reopenPoll: bool = all {
    status == "closed",
    authMode' = authMode,
    initialAuthMode' = initialAuthMode,
    verifiedVoters' = verifiedVoters,
    status' = "open",
    ballots' = ballots,
    eliminated' = Set(),
    finalized' = false,
    outcome' = Empty,
    roundsRun' = 0,
    contractsOk' = contractsOk,
    impersonationOccurred' = impersonationOccurred,
    revoteCount' = revoteCount,
    lateRejectedCount' = lateRejectedCount,
    eliminationCount' = eliminationCount,
    reopenCount' = reopenCount + 1,
    verifiedVoteCount' = verifiedVoteCount,
    unverifiedRejectedCount' = unverifiedRejectedCount,
    impersonationRejectedCount' = impersonationRejectedCount,
  }

  action step = any {
    { nondet v = VOTERS.oneOf(); verifyVoter(v) },
    {
      nondet v = VOTERS.union(Set("")).oneOf()
      nondet ve = verifiedVoters.union(Set("")).oneOf()
      nondet r = RANKINGS.union(Set([], ["unknown"])).oneOf()
      submitVote(v, ve, r)
    },
    closePoll,
    stepRunoff,
    reopenPoll,
  }

  // ── Safety Invariants ────────────────────────────────────────

  // 1. One voter, at most one ballot (no duplicate voterIds)
  val OneVoterOneBallotInv =
    ballots.indices().forall(i =>
      ballots.indices().forall(j =>
        (i < j) implies (ballots[i].voterId != ballots[j].voterId)
      )
    )

  // 2. Exact ballot conservation: exhausted + sum(active candidate votes) == total ballots
  val BallotConservationInv =
    ballotConservation_requires(CANDIDATES, ballots, eliminated) and
    ballotConservation(CANDIDATES, ballots, eliminated)

  // 3. Eliminated candidates are always valid candidates; open polls have no eliminations
  val EliminatedValidInv =
    eliminated.subseteq(CANDIDATE_SET) and
    (status == "open" implies (eliminated == Set() and not(finalized)))

  // 4. Winner soundness: a finalized winner is not eliminated and holds strict majority
  val WinnerSoundInv =
    RoundOutcome_is_winner(outcome) implies (
      finalized and
      status == "closed" and
      not(RoundOutcome_candidate(outcome).in(eliminated)) and
      isMajority(RoundOutcome_votes(outcome), RoundOutcome_activeVotes(outcome)) and
      countVotesFor(ballots, eliminated, RoundOutcome_candidate(outcome)) == RoundOutcome_votes(outcome)
    )

  // 5. Auth mode never changes after poll creation
  val AuthModeImmutableInv = authMode == initialAuthMode

  // 6. Email-verified polls only contain ballots from verified emails
  val VerifiedBallotsOnlyInv =
    authMode == "email" implies ballots.indices().forall(i => ballots[i].voterId.in(verifiedVoters))

  // 7. No unverified or cross-voter ballot impersonation ever succeeded
  val NoImpersonationInv = not(impersonationOccurred)

  // 8. All LemmaScript contract postconditions held on every step
  val ContractsInv = contractsOk

  // 9. Every stored ballot contains at least one choice
  val NonemptyRankingsInv =
    ballots.indices().forall(i => ballots[i].ranking.length() > 0)

  val RunoffSafety =
    OneVoterOneBallotInv and
    BallotConservationInv and
    EliminatedValidInv and
    WinnerSoundInv and
    AuthModeImmutableInv and
    VerifiedBallotsOnlyInv and
    NoImpersonationInv and
    ContractsInv and
    NonemptyRankingsInv

  // ── Non-Vacuity Witnesses ────────────────────────────────────

  val revoteWitness = revoteCount >= 1
  val lateRejectedWitness = lateRejectedCount >= 1
  val multiRoundWinnerWitness = eliminationCount >= 1 and finalized and RoundOutcome_is_winner(outcome)
  val reopenWitness = reopenCount >= 1 and ballots.length() >= 1
  val verifiedVoteWitness = verifiedVoteCount >= 1
  val unverifiedRejectedWitness = unverifiedRejectedCount >= 1
  val impersonationRejectedWitness = impersonationRejectedCount >= 1

  // ── Deterministic Protocol Tests (quint test --main=runoff) ──

  run multiRoundTransferWinnerTest = {
    initWithMode("open")
      .then(submitVote("v1", "", ["A"]))
      .then(submitVote("v2", "", ["C"]))
      .then(submitVote("v3", "", ["B", "C"]))
      .then(closePoll)
      .then(stepRunoff)
      .expect(finalized and RoundOutcome_is_tie(outcome))
      .then(reopenPoll)
      .then(submitVote("v1", "", ["A", "B"]))
      .then(submitVote("v2", "", ["A", "B"]))
      .then(submitVote("v3", "", ["C", "B"]))
      .then(closePoll)
      .then(stepRunoff)
      .expect(finalized and RoundOutcome_is_winner(outcome) and RoundOutcome_candidate(outcome) == "A")
  }

  run eliminationTransferComebackTest = {
    initWithMode("open")
      .then(submitVote("v1", "", ["A", "B"]))
      .then(submitVote("v2", "", ["A", "B"]))
      .then(submitVote("v3", "", ["C", "B"]))
      .then(submitVote("v4", "", ["B", "C"]))
      .then(submitVote("v5", "", ["C", "B"]))
      .then(closePoll)
      .then(stepRunoff)
      .expect(not(finalized) and RoundOutcome_is_eliminate(outcome) and RoundOutcome_candidate(outcome) == "B")
      .then(stepRunoff)
      .expect(finalized and RoundOutcome_is_winner(outcome) and RoundOutcome_candidate(outcome) == "C" and RoundOutcome_votes(outcome) == 3)
  }

  run lateVoteRejectedAfterCloseTest = {
    initWithMode("open")
      .then(submitVote("v1", "", ["A"]))
      .then(closePoll)
      .then(submitVote("v2", "", ["B"]))
      .expect(ballots.length() == 1 and lateRejectedCount == 1)
  }

  run emailVerifiedPollAuthTest = {
    initWithMode("email")
      // Unverified vote rejected
      .then(submitVote("v1", "", ["A"]))
      .expect(ballots.length() == 0 and unverifiedRejectedCount == 1)
      // Verify v1, then attempt to vote as v2 -> impersonation rejected
      .then(verifyVoter("v1"))
      .then(submitVote("v2", "v1", ["B"]))
      .expect(ballots.length() == 0 and impersonationRejectedCount == 1)
      // Legitimate verified vote & revote in place
      .then(submitVote("v1", "v1", ["A", "B"]))
      .expect(ballots.length() == 1 and verifiedVoteCount == 1)
      .then(submitVote("v1", "v1", ["C", "B"]))
      .expect(ballots.length() == 1 and revoteCount == 1 and RunoffSafety)
  }
}

// Finite-state exhaustive verification module (zero unbounded counters) for
// TLC (`quint verify --main=runoff_exhaustive --backend=tlc --invariant=RunoffSafety`).
module runoff_exhaustive {
  import tally_contracts.* from "../src/tally.contracts"

  pure val CANDIDATES: List[str] = ["A", "B", "C"]
  pure val CANDIDATE_SET: Set[str] = Set("A", "B", "C")
  pure val VOTERS: Set[str] = Set("v1", "v2", "v3")
  pure val AUTH_MODES: Set[AuthMode] = Set("open", "email")
  pure val RANKINGS: Set[List[str]] = Set(["A", "B"], ["B", "C"], ["C", "A"], ["A"])

  var authMode: AuthMode
  var initialAuthMode: AuthMode
  var verifiedVoters: Set[str]
  var status: PollStatus
  var ballots: List[Ballot]
  var eliminated: Set[str]
  var finalized: bool
  var outcome: RoundOutcome
  var contractsOk: bool
  var impersonationOccurred: bool

  action init = {
    nondet mode = AUTH_MODES.oneOf()
    all {
      authMode' = mode,
      initialAuthMode' = mode,
      verifiedVoters' = Set(),
      status' = "open",
      ballots' = [],
      eliminated' = Set(),
      finalized' = false,
      outcome' = Empty,
      contractsOk' = true,
      impersonationOccurred' = false,
    }
  }

  action verifyVoter(voter: str): bool = all {
    authMode == "email",
    not(voter.in(verifiedVoters)),
    authMode' = authMode,
    initialAuthMode' = initialAuthMode,
    verifiedVoters' = verifiedVoters.union(Set(voter)),
    status' = status,
    ballots' = ballots,
    eliminated' = eliminated,
    finalized' = finalized,
    outcome' = outcome,
    contractsOk' = contractsOk,
    impersonationOccurred' = impersonationOccurred,
  }

  action submitVote(voter: str, verifiedEmail: str, ranking: List[str]): bool = {
    val acceptSet = canAcceptBallot_valid(status, authMode, voter, verifiedEmail, ranking, CANDIDATE_SET)
    all {
      acceptSet.size() > 0,
      nondet accepted = acceptSet.oneOf()
      if (accepted) {
        val idxSet = findVoter_valid(ballots, voter)
        all {
          idxSet.size() > 0,
          nondet idx = idxSet.oneOf()
          val entry: Ballot = { voterId: voter, ranking: ranking }
          val nextBallots =
            if (idx >= 0) ballots.replaceAt(idx, entry)
            else ballots.append(entry)
          // Constant lambda is exact here: every `findVoter` call in `upsertBallot_ensures`
          // queries this exact `(ballots, voter)` pair, for which `idx` was drawn from `findVoter_valid`.
          val upsertOk = upsertBallot_requires(ballots, voter, ranking) and
                         upsertBallot_ensures((_bs, _who) => idx, ballots, voter, ranking, nextBallots)
          val badAuth = authMode == "email" and (verifiedEmail == "" or verifiedEmail != voter)
          all {
            authMode' = authMode,
            initialAuthMode' = initialAuthMode,
            verifiedVoters' = verifiedVoters,
            status' = status,
            ballots' = nextBallots,
            eliminated' = eliminated,
            finalized' = finalized,
            outcome' = outcome,
            contractsOk' = (contractsOk and upsertOk),
            impersonationOccurred' = (impersonationOccurred or badAuth),
          }
        }
      } else all {
        authMode' = authMode,
        initialAuthMode' = initialAuthMode,
        verifiedVoters' = verifiedVoters,
        status' = status,
        ballots' = ballots,
        eliminated' = eliminated,
        finalized' = finalized,
        outcome' = outcome,
        contractsOk' = contractsOk,
        impersonationOccurred' = impersonationOccurred,
      },
    }
  }

  action closePoll: bool = all {
    status == "open",
    authMode' = authMode,
    initialAuthMode' = initialAuthMode,
    verifiedVoters' = verifiedVoters,
    status' = "closed",
    ballots' = ballots,
    eliminated' = Set(),
    finalized' = false,
    outcome' = Empty,
    contractsOk' = contractsOk,
    impersonationOccurred' = impersonationOccurred,
  }

  action stepRunoff: bool = {
    val exhausted = countExhausted(ballots, eliminated)
    val activeVotes = ballots.length() - exhausted
    all {
      status == "closed",
      not(finalized),
      if (activeVotes <= 0) {
        val nextOutcome: RoundOutcome = Empty
        val ensOk = tallyRound_ensures(CANDIDATES, ballots, eliminated, nextOutcome)
        all {
          authMode' = authMode,
          initialAuthMode' = initialAuthMode,
          verifiedVoters' = verifiedVoters,
          status' = status,
          ballots' = ballots,
          eliminated' = eliminated,
          finalized' = true,
          outcome' = nextOutcome,
          contractsOk' = (contractsOk and ensOk),
          impersonationOccurred' = impersonationOccurred,
        }
      } else {
        val winSet = findMajorityWinner_valid(CANDIDATES, ballots, eliminated, activeVotes)
        all {
          winSet.size() > 0,
          nondet winIdx = winSet.oneOf()
          if (winIdx >= 0) {
            val c = CANDIDATES[winIdx]
            val v = countVotesFor(ballots, eliminated, c)
            val nextOutcome: RoundOutcome = Winner({ candidate: c, votes: v, activeVotes: activeVotes })
            val ensOk = tallyRound_ensures(CANDIDATES, ballots, eliminated, nextOutcome)
            all {
              authMode' = authMode,
              initialAuthMode' = initialAuthMode,
              verifiedVoters' = verifiedVoters,
              status' = status,
              ballots' = ballots,
              eliminated' = eliminated,
              finalized' = true,
              outcome' = nextOutcome,
              contractsOk' = (contractsOk and ensOk),
              impersonationOccurred' = impersonationOccurred,
            }
          } else {
            val lowSet = findLowestActive_valid(CANDIDATES, ballots, eliminated)
            all {
              lowSet.size() > 0,
              nondet lowIdx = lowSet.oneOf()
              val lowCand = CANDIDATES[lowIdx]
              val lowVotes = countVotesFor(ballots, eliminated, lowCand)
              if (allActiveEqual(CANDIDATES, ballots, eliminated, lowVotes)) {
                val nextOutcome: RoundOutcome = Tie({ votes: lowVotes, activeVotes: activeVotes })
                val ensOk = tallyRound_ensures(CANDIDATES, ballots, eliminated, nextOutcome)
                all {
                  authMode' = authMode,
                  initialAuthMode' = initialAuthMode,
                  verifiedVoters' = verifiedVoters,
                  status' = status,
                  ballots' = ballots,
                  eliminated' = eliminated,
                  finalized' = true,
                  outcome' = nextOutcome,
                  contractsOk' = (contractsOk and ensOk),
                  impersonationOccurred' = impersonationOccurred,
                }
              } else {
                val nextOutcome: RoundOutcome = Eliminate({ candidate: lowCand, votes: lowVotes, activeVotes: activeVotes })
                val ensOk = tallyRound_ensures(CANDIDATES, ballots, eliminated, nextOutcome)
                all {
                  authMode' = authMode,
                  initialAuthMode' = initialAuthMode,
                  verifiedVoters' = verifiedVoters,
                  status' = status,
                  ballots' = ballots,
                  eliminated' = eliminated.union(Set(lowCand)),
                  finalized' = false,
                  outcome' = nextOutcome,
                  contractsOk' = (contractsOk and ensOk),
                  impersonationOccurred' = impersonationOccurred,
                }
              },
            }
          },
        }
      },
    }
  }

  action reopenPoll: bool = all {
    status == "closed",
    authMode' = authMode,
    initialAuthMode' = initialAuthMode,
    verifiedVoters' = verifiedVoters,
    status' = "open",
    ballots' = ballots,
    eliminated' = Set(),
    finalized' = false,
    outcome' = Empty,
    contractsOk' = contractsOk,
    impersonationOccurred' = impersonationOccurred,
  }

  action step = any {
    { nondet v = VOTERS.oneOf(); verifyVoter(v) },
    {
      nondet v = VOTERS.oneOf()
      nondet ve = verifiedVoters.union(Set("")).oneOf()
      nondet r = RANKINGS.oneOf()
      submitVote(v, ve, r)
    },
    closePoll,
    stepRunoff,
    reopenPoll,
  }

  val RunoffSafety =
    ballots.indices().forall(i =>
      ballots.indices().forall(j =>
        (i < j) implies (ballots[i].voterId != ballots[j].voterId)
      )
    ) and
    ballotConservation_requires(CANDIDATES, ballots, eliminated) and
    ballotConservation(CANDIDATES, ballots, eliminated) and
    eliminated.subseteq(CANDIDATE_SET) and
    (status == "open" implies (eliminated == Set() and not(finalized))) and
    (RoundOutcome_is_winner(outcome) implies (
      finalized and
      status == "closed" and
      not(RoundOutcome_candidate(outcome).in(eliminated)) and
      isMajority(RoundOutcome_votes(outcome), RoundOutcome_activeVotes(outcome))
    )) and
    (authMode == initialAuthMode) and
    (authMode == "email" implies ballots.indices().forall(i => ballots[i].voterId.in(verifiedVoters))) and
    not(impersonationOccurred) and
    contractsOk
}
