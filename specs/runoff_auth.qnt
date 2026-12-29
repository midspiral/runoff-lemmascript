// Runoff — Email OTP Authentication & Wire-Level Email Redaction Protocol
//
// Models the full multi-browser Email OTP verification handshake, optional
// display-name wire redaction, session logout, and concurrent voting/close races
// against the LemmaScript-verified contracts in `src/tally.contracts.qnt`:
//   - `canAcceptBallot_valid` (email auth & impersonation guard)
//   - `findVoter_valid` + `upsertBallot_requires`/`upsertBallot_ensures`
//   - `redactBallots_requires`/`redactBallots_ensures` (wire-level email privacy)
//   - `redactionPreservesCounts` (tally invariance under email redaction)

module runoff_auth {
  import tally_contracts.* from "../src/tally.contracts"

  pure val CANDIDATES: List[str] = ["A", "B", "C"]
  pure val CANDIDATE_SET: Set[str] = Set("A", "B", "C")
  pure val BROWSERS: Set[str] = Set("b1", "b2")
  pure val EMAILS: Set[str] = Set("a@x", "b@x")
  pure val CODES: Set[str] = Set("111", "222", "333")
  pure val LABELS: Set[str] = Set("", "Alice", "Bob")
  pure val RANKINGS: Set[List[str]] = Set(["A", "B"], ["B", "C"], ["C"])

  pure def opaqueFor(email: str): str =
    if (email == "a@x") "v:aaa"
    else if (email == "b@x") "v:bbb"
    else "v:other"

  pure def buildOpaqueIds(bs: List[Ballot]): List[str] =
    bs.foldl([], (acc, b) => acc.append(opaqueFor(b.voterId)))

  pure def buildHasLabel(bs: List[Ballot], lbls: str -> str): List[bool] =
    bs.foldl([], (acc, b) => acc.append(lbls.get(b.voterId) != ""))

  pure def redactView(bs: List[Ballot], lbls: str -> str): List[Ballot] =
    bs.foldl([], (acc, b) => {
      val hasLbl = lbls.get(b.voterId) != ""
      val pubId = if (hasLbl) opaqueFor(b.voterId) else b.voterId
      acc.append({ voterId: pubId, ranking: b.ranking })
    })

  var status: PollStatus
  var ballots: List[Ballot]
  var voterLabels: str -> str
  var pendingEmail: str -> str
  var pendingCode: str -> str
  var usedCodes: Set[str]
  var sessions: str -> str
  var everVerified: Set[str]
  var impersonationOccurred: bool
  var contractsOk: bool

  // Non-vacuity witness counters
  var verifiedVoteCount: int
  var redactedBallotCount: int
  var fullEmailBallotCount: int
  var badOtpRejectedCount: int
  var crossBrowserOtpRejectedCount: int
  var unverifiedVoteRejectedCount: int
  var impersonationRejectedCount: int
  var logoutRejectedCount: int

  action init = all {
    status' = "open",
    ballots' = [],
    voterLabels' = EMAILS.mapBy(_ => ""),
    pendingEmail' = BROWSERS.mapBy(_ => ""),
    pendingCode' = BROWSERS.mapBy(_ => ""),
    usedCodes' = Set(),
    sessions' = BROWSERS.mapBy(_ => ""),
    everVerified' = Set(),
    impersonationOccurred' = false,
    contractsOk' = true,
    verifiedVoteCount' = 0,
    redactedBallotCount' = 0,
    fullEmailBallotCount' = 0,
    badOtpRejectedCount' = 0,
    crossBrowserOtpRejectedCount' = 0,
    unverifiedVoteRejectedCount' = 0,
    impersonationRejectedCount' = 0,
    logoutRejectedCount' = 0,
  }

  // Browser requests an Email OTP; Stytch issues an unused code bound to (browser, email)
  // via the HttpOnly signed pending challenge cookie.
  action sendOtp(browser: str, email: str, code: str): bool = all {
    not(code.in(usedCodes)),
    BROWSERS.forall(b => pendingCode.get(b) != code),
    status' = status,
    ballots' = ballots,
    voterLabels' = voterLabels,
    pendingEmail' = pendingEmail.set(browser, email),
    pendingCode' = pendingCode.set(browser, code),
    usedCodes' = usedCodes,
    sessions' = sessions,
    everVerified' = everVerified,
    impersonationOccurred' = impersonationOccurred,
    contractsOk' = contractsOk,
    verifiedVoteCount' = verifiedVoteCount,
    redactedBallotCount' = redactedBallotCount,
    fullEmailBallotCount' = fullEmailBallotCount,
    badOtpRejectedCount' = badOtpRejectedCount,
    crossBrowserOtpRejectedCount' = crossBrowserOtpRejectedCount,
    unverifiedVoteRejectedCount' = unverifiedVoteRejectedCount,
    impersonationRejectedCount' = impersonationRejectedCount,
    logoutRejectedCount' = logoutRejectedCount,
  }

  // Browser submits a 6-digit OTP code. Models legitimate verification, wrong/replayed
  // codes, and cross-browser code hijacking (code issued to a different browser).
  action verifyOtp(browser: str, submittedCode: str): bool = {
    val reqEmail = pendingEmail.get(browser)
    val reqCode = pendingCode.get(browser)
    val isCrossBrowser = BROWSERS.exists(other => other != browser and pendingCode.get(other) == submittedCode)
    val ok = reqEmail != "" and reqCode == submittedCode and not(submittedCode.in(usedCodes))
    if (ok) all {
      status' = status,
      ballots' = ballots,
      voterLabels' = voterLabels,
      pendingEmail' = pendingEmail.set(browser, ""),
      pendingCode' = pendingCode.set(browser, ""),
      usedCodes' = usedCodes.union(Set(submittedCode)),
      sessions' = sessions.set(browser, reqEmail),
      everVerified' = everVerified.union(Set(reqEmail)),
      impersonationOccurred' = impersonationOccurred,
      contractsOk' = contractsOk,
      verifiedVoteCount' = verifiedVoteCount,
      redactedBallotCount' = redactedBallotCount,
      fullEmailBallotCount' = fullEmailBallotCount,
      badOtpRejectedCount' = badOtpRejectedCount,
      crossBrowserOtpRejectedCount' = crossBrowserOtpRejectedCount,
      unverifiedVoteRejectedCount' = unverifiedVoteRejectedCount,
      impersonationRejectedCount' = impersonationRejectedCount,
      logoutRejectedCount' = logoutRejectedCount,
    } else all {
      status' = status,
      ballots' = ballots,
      voterLabels' = voterLabels,
      pendingEmail' = pendingEmail,
      pendingCode' = pendingCode,
      usedCodes' = usedCodes,
      sessions' = sessions,
      everVerified' = everVerified,
      impersonationOccurred' = impersonationOccurred,
      contractsOk' = contractsOk,
      verifiedVoteCount' = verifiedVoteCount,
      redactedBallotCount' = redactedBallotCount,
      fullEmailBallotCount' = fullEmailBallotCount,
      badOtpRejectedCount' = badOtpRejectedCount + 1,
      crossBrowserOtpRejectedCount' = if (isCrossBrowser) crossBrowserOtpRejectedCount + 1 else crossBrowserOtpRejectedCount,
      unverifiedVoteRejectedCount' = unverifiedVoteRejectedCount,
      impersonationRejectedCount' = impersonationRejectedCount,
      logoutRejectedCount' = logoutRejectedCount,
    }
  }

  // Browser signs out, clearing its verified session cookie.
  action logout(browser: str): bool = all {
    sessions.get(browser) != "",
    status' = status,
    ballots' = ballots,
    voterLabels' = voterLabels,
    pendingEmail' = pendingEmail,
    pendingCode' = pendingCode,
    usedCodes' = usedCodes,
    sessions' = sessions.set(browser, ""),
    everVerified' = everVerified,
    impersonationOccurred' = impersonationOccurred,
    contractsOk' = contractsOk,
    verifiedVoteCount' = verifiedVoteCount,
    redactedBallotCount' = redactedBallotCount,
    fullEmailBallotCount' = fullEmailBallotCount,
    badOtpRejectedCount' = badOtpRejectedCount,
    crossBrowserOtpRejectedCount' = crossBrowserOtpRejectedCount,
    unverifiedVoteRejectedCount' = unverifiedVoteRejectedCount,
    impersonationRejectedCount' = impersonationRejectedCount,
    logoutRejectedCount' = logoutRejectedCount,
  }

  // Browser attempts to cast/update a ballot with an optional display name.
  // Models unverified attempts, cross-voter impersonation, revoting with changed
  // display names, and verifies wire-level email redaction contracts on every write.
  action submitVote(browser: str, claimedVoter: str, displayName: str, ranking: List[str]): bool = {
    val verifiedEmail = sessions.get(browser)
    val acceptSet = canAcceptBallot_valid(status, "email", claimedVoter, verifiedEmail, ranking, CANDIDATE_SET)
    all {
      acceptSet.size() > 0,
      nondet accepted = acceptSet.oneOf()
      if (accepted) {
        val idxSet = findVoter_valid(ballots, claimedVoter)
        all {
          idxSet.size() > 0,
          nondet idx = idxSet.oneOf()
          val entry: Ballot = { voterId: claimedVoter, ranking: ranking }
          val nextBallots =
            if (idx >= 0) ballots.replaceAt(idx, entry)
            else ballots.append(entry)
          val nextLabels = voterLabels.set(claimedVoter, displayName)
          val opaqueIds = buildOpaqueIds(nextBallots)
          val hasLabel = buildHasLabel(nextBallots, nextLabels)
          val redacted = redactView(nextBallots, nextLabels)
          // Constant lambda is exact here: every `findVoter` call in `upsertBallot_ensures`
          // queries this exact `(ballots, claimedVoter)` pair, for which `idx` was drawn from `findVoter_valid`.
          val upsertOk = upsertBallot_requires(ballots, claimedVoter, ranking) and
                         upsertBallot_ensures((_bs, _who) => idx, ballots, claimedVoter, ranking, nextBallots)
          val redactOk = redactBallots_requires("email", nextBallots, opaqueIds, hasLabel) and
                         redactBallots_ensures("email", nextBallots, opaqueIds, hasLabel, redacted) and
                         CANDIDATE_SET.forall(c =>
                           redactionPreservesCounts_requires(nextBallots, redacted, Set(), c) and
                           redactionPreservesCounts(nextBallots, redacted, Set(), c)
                         )
          val badAuth = verifiedEmail == "" or verifiedEmail != claimedVoter
          all {
            status' = status,
            ballots' = nextBallots,
            voterLabels' = nextLabels,
            pendingEmail' = pendingEmail,
            pendingCode' = pendingCode,
            usedCodes' = usedCodes,
            sessions' = sessions,
            everVerified' = everVerified,
            impersonationOccurred' = (impersonationOccurred or badAuth),
            contractsOk' = (contractsOk and upsertOk and redactOk),
            verifiedVoteCount' = verifiedVoteCount + 1,
            redactedBallotCount' = if (displayName != "") redactedBallotCount + 1 else redactedBallotCount,
            fullEmailBallotCount' = if (displayName == "") fullEmailBallotCount + 1 else fullEmailBallotCount,
            badOtpRejectedCount' = badOtpRejectedCount,
            crossBrowserOtpRejectedCount' = crossBrowserOtpRejectedCount,
            unverifiedVoteRejectedCount' = unverifiedVoteRejectedCount,
            impersonationRejectedCount' = impersonationRejectedCount,
            logoutRejectedCount' = logoutRejectedCount,
          }
        }
      } else all {
        status' = status,
        ballots' = ballots,
        voterLabels' = voterLabels,
        pendingEmail' = pendingEmail,
        pendingCode' = pendingCode,
        usedCodes' = usedCodes,
        sessions' = sessions,
        everVerified' = everVerified,
        impersonationOccurred' = impersonationOccurred,
        contractsOk' = contractsOk,
        verifiedVoteCount' = verifiedVoteCount,
        redactedBallotCount' = redactedBallotCount,
        fullEmailBallotCount' = fullEmailBallotCount,
        badOtpRejectedCount' = badOtpRejectedCount,
        crossBrowserOtpRejectedCount' = crossBrowserOtpRejectedCount,
        unverifiedVoteRejectedCount' =
          if (status == "open" and verifiedEmail == "") unverifiedVoteRejectedCount + 1
          else unverifiedVoteRejectedCount,
        impersonationRejectedCount' =
          if (status == "open" and verifiedEmail != "" and verifiedEmail != claimedVoter)
            impersonationRejectedCount + 1
          else impersonationRejectedCount,
        logoutRejectedCount' =
          if (status == "open" and verifiedEmail == "" and claimedVoter.in(everVerified))
            logoutRejectedCount + 1
          else logoutRejectedCount,
      },
    }
  }

  action closePoll: bool = all {
    status == "open",
    status' = "closed",
    ballots' = ballots,
    voterLabels' = voterLabels,
    pendingEmail' = pendingEmail,
    pendingCode' = pendingCode,
    usedCodes' = usedCodes,
    sessions' = sessions,
    everVerified' = everVerified,
    impersonationOccurred' = impersonationOccurred,
    contractsOk' = contractsOk,
    verifiedVoteCount' = verifiedVoteCount,
    redactedBallotCount' = redactedBallotCount,
    fullEmailBallotCount' = fullEmailBallotCount,
    badOtpRejectedCount' = badOtpRejectedCount,
    crossBrowserOtpRejectedCount' = crossBrowserOtpRejectedCount,
    unverifiedVoteRejectedCount' = unverifiedVoteRejectedCount,
    impersonationRejectedCount' = impersonationRejectedCount,
    logoutRejectedCount' = logoutRejectedCount,
  }

  action reopenPoll: bool = all {
    status == "closed",
    status' = "open",
    ballots' = ballots,
    voterLabels' = voterLabels,
    pendingEmail' = pendingEmail,
    pendingCode' = pendingCode,
    usedCodes' = usedCodes,
    sessions' = sessions,
    everVerified' = everVerified,
    impersonationOccurred' = impersonationOccurred,
    contractsOk' = contractsOk,
    verifiedVoteCount' = verifiedVoteCount,
    redactedBallotCount' = redactedBallotCount,
    fullEmailBallotCount' = fullEmailBallotCount,
    badOtpRejectedCount' = badOtpRejectedCount,
    crossBrowserOtpRejectedCount' = crossBrowserOtpRejectedCount,
    unverifiedVoteRejectedCount' = unverifiedVoteRejectedCount,
    impersonationRejectedCount' = impersonationRejectedCount,
    logoutRejectedCount' = logoutRejectedCount,
  }

  action step = any {
    { nondet b = BROWSERS.oneOf(); nondet e = EMAILS.oneOf(); nondet c = CODES.oneOf(); sendOtp(b, e, c) },
    { nondet b = BROWSERS.oneOf(); nondet c = CODES.oneOf(); verifyOtp(b, c) },
    { nondet b = BROWSERS.oneOf(); logout(b) },
    {
      nondet b = BROWSERS.oneOf()
      nondet claimed = EMAILS.oneOf()
      nondet lbl = LABELS.oneOf()
      nondet r = RANKINGS.oneOf()
      submitVote(b, claimed, lbl, r)
    },
    closePoll,
    reopenPoll,
  }

  // ── Safety Invariants ────────────────────────────────────────

  val OneVoterOneBallotInv =
    ballots.indices().forall(i =>
      ballots.indices().forall(j =>
        (i < j) implies (ballots[i].voterId != ballots[j].voterId)
      )
    )

  val BallotConservationInv =
    ballotConservation_requires(CANDIDATES, ballots, Set()) and
    ballotConservation(CANDIDATES, ballots, Set())

  val VerifiedBallotsOnlyInv =
    ballots.indices().forall(i => ballots[i].voterId.in(everVerified))

  val SessionVerifiedInv =
    BROWSERS.forall(b => sessions.get(b) == "" or sessions.get(b).in(everVerified))

  val NoImpersonationInv = not(impersonationOccurred)

  // Wire-level email redaction safety:
  // 1. Any voter who chose a display name has their raw email completely absent from the redacted wire view.
  // 2. Any voter who left display name blank shows their full email.
  // 3. Redacted wire view preserves exact vote counts & exhausted counts for all candidates.
  val RedactionPrivacyInv = {
    val redacted = redactView(ballots, voterLabels)
    ballots.indices().forall(i =>
      if (voterLabels.get(ballots[i].voterId) != "")
        redacted.indices().forall(j => redacted[j].voterId != ballots[i].voterId)
      else
        redacted[i].voterId == ballots[i].voterId
    ) and
    CANDIDATE_SET.forall(c => redactionPreservesCounts(ballots, redacted, Set(), c))
  }

  val AuthProtocolSafety =
    OneVoterOneBallotInv and
    BallotConservationInv and
    VerifiedBallotsOnlyInv and
    SessionVerifiedInv and
    NoImpersonationInv and
    RedactionPrivacyInv and
    contractsOk

  // ── Non-Vacuity Witnesses ────────────────────────────────────

  val verifiedVoteWitness = verifiedVoteCount >= 1
  val redactedDisplayNameWitness = redactedBallotCount >= 1
  val fullEmailShownWitness = fullEmailBallotCount >= 1
  val badOtpRejectedWitness = badOtpRejectedCount >= 1
  val crossBrowserOtpRejectedWitness = crossBrowserOtpRejectedCount >= 1
  val unverifiedVoteRejectedWitness = unverifiedVoteRejectedCount >= 1
  val impersonationRejectedWitness = impersonationRejectedCount >= 1
  val logoutBlocksVoteWitness = logoutRejectedCount >= 1

  // ── Deterministic Protocol Tests ─────────────────────────────

  run otpHandshakeAndRedactionTest = {
    init
      // Unverified vote rejected
      .then(submitVote("b1", "a@x", "Alice", ["A", "B"]))
      .expect(ballots.length() == 0 and unverifiedVoteRejectedCount == 1)
      // b1 requests OTP for a@x
      .then(sendOtp("b1", "a@x", "111"))
      // Cross-browser hijack attempt by b2 with b1's code rejected!
      .then(verifyOtp("b2", "111"))
      .expect(sessions.get("b2") == "" and crossBrowserOtpRejectedCount == 1)
      // Wrong code on b1 rejected
      .then(verifyOtp("b1", "222"))
      .expect(sessions.get("b1") == "")
      // Valid code on b1 succeeds
      .then(verifyOtp("b1", "111"))
      .expect(sessions.get("b1") == "a@x" and "a@x".in(everVerified))
      // Replay of already-used code fails even after logout
      .then(logout("b1"))
      .then(verifyOtp("b1", "111"))
      .expect(sessions.get("b1") == "")
      // Logged-out b1 cannot vote
      .then(submitVote("b1", "a@x", "Alice", ["A", "B"]))
      .expect(ballots.length() == 0 and logoutRejectedCount == 1)
      // Re-verify b1 with fresh code 222
      .then(sendOtp("b1", "a@x", "222"))
      .then(verifyOtp("b1", "222"))
      // Impersonation attempt: b1 (a@x) tries to vote as b@x -> rejected
      .then(submitVote("b1", "b@x", "", ["B", "C"]))
      .expect(ballots.length() == 0 and impersonationRejectedCount == 1)
      // Legitimate vote with optional display name "Alice" -> email redacted on wire!
      .then(submitVote("b1", "a@x", "Alice", ["A", "B"]))
      .expect(ballots.length() == 1 and redactView(ballots, voterLabels)[0].voterId == "v:aaa" and AuthProtocolSafety)
      // Revote clearing display name -> still 1 ballot, full email now shown on wire!
      .then(submitVote("b1", "a@x", "", ["C"]))
      .expect(ballots.length() == 1 and redactView(ballots, voterLabels)[0].voterId == "a@x" and AuthProtocolSafety)
  }
}

// Finite-state exhaustive verification module (zero unbounded counters) for TLC:
// `quint verify specs/runoff_auth.qnt --main=runoff_auth_exhaustive --backend=tlc --invariant=AuthProtocolSafety`
module runoff_auth_exhaustive {
  import tally_contracts.* from "../src/tally.contracts"

  pure val CANDIDATES: List[str] = ["A", "B", "C"]
  pure val CANDIDATE_SET: Set[str] = Set("A", "B", "C")
  pure val BROWSERS: Set[str] = Set("b1", "b2")
  pure val EMAILS: Set[str] = Set("a@x", "b@x")
  pure val CODES: Set[str] = Set("111", "222")
  pure val LABELS: Set[str] = Set("", "Alice")
  pure val RANKINGS: Set[List[str]] = Set(["A", "B"], ["C"])

  pure def opaqueFor(email: str): str =
    if (email == "a@x") "v:aaa" else "v:bbb"

  pure def buildOpaqueIds(bs: List[Ballot]): List[str] =
    bs.foldl([], (acc, b) => acc.append(opaqueFor(b.voterId)))

  pure def buildHasLabel(bs: List[Ballot], lbls: str -> str): List[bool] =
    bs.foldl([], (acc, b) => acc.append(lbls.get(b.voterId) != ""))

  pure def redactView(bs: List[Ballot], lbls: str -> str): List[Ballot] =
    bs.foldl([], (acc, b) => {
      val hasLbl = lbls.get(b.voterId) != ""
      val pubId = if (hasLbl) opaqueFor(b.voterId) else b.voterId
      acc.append({ voterId: pubId, ranking: b.ranking })
    })

  var status: PollStatus
  var ballots: List[Ballot]
  var voterLabels: str -> str
  var pendingEmail: str -> str
  var pendingCode: str -> str
  var usedCodes: Set[str]
  var sessions: str -> str
  var everVerified: Set[str]
  var impersonationOccurred: bool
  var contractsOk: bool

  action init = all {
    status' = "open",
    ballots' = [],
    voterLabels' = EMAILS.mapBy(_ => ""),
    pendingEmail' = BROWSERS.mapBy(_ => ""),
    pendingCode' = BROWSERS.mapBy(_ => ""),
    usedCodes' = Set(),
    sessions' = BROWSERS.mapBy(_ => ""),
    everVerified' = Set(),
    impersonationOccurred' = false,
    contractsOk' = true,
  }

  action sendOtp(browser: str, email: str, code: str): bool = all {
    not(code.in(usedCodes)),
    BROWSERS.forall(b => pendingCode.get(b) != code),
    status' = status,
    ballots' = ballots,
    voterLabels' = voterLabels,
    pendingEmail' = pendingEmail.set(browser, email),
    pendingCode' = pendingCode.set(browser, code),
    usedCodes' = usedCodes,
    sessions' = sessions,
    everVerified' = everVerified,
    impersonationOccurred' = impersonationOccurred,
    contractsOk' = contractsOk,
  }

  action verifyOtp(browser: str, submittedCode: str): bool = {
    val reqEmail = pendingEmail.get(browser)
    val reqCode = pendingCode.get(browser)
    val ok = reqEmail != "" and reqCode == submittedCode and not(submittedCode.in(usedCodes))
    if (ok) all {
      status' = status,
      ballots' = ballots,
      voterLabels' = voterLabels,
      pendingEmail' = pendingEmail.set(browser, ""),
      pendingCode' = pendingCode.set(browser, ""),
      usedCodes' = usedCodes.union(Set(submittedCode)),
      sessions' = sessions.set(browser, reqEmail),
      everVerified' = everVerified.union(Set(reqEmail)),
      impersonationOccurred' = impersonationOccurred,
      contractsOk' = contractsOk,
    } else all {
      status' = status,
      ballots' = ballots,
      voterLabels' = voterLabels,
      pendingEmail' = pendingEmail,
      pendingCode' = pendingCode,
      usedCodes' = usedCodes,
      sessions' = sessions,
      everVerified' = everVerified,
      impersonationOccurred' = impersonationOccurred,
      contractsOk' = contractsOk,
    }
  }

  action logout(browser: str): bool = all {
    sessions.get(browser) != "",
    status' = status,
    ballots' = ballots,
    voterLabels' = voterLabels,
    pendingEmail' = pendingEmail,
    pendingCode' = pendingCode,
    usedCodes' = usedCodes,
    sessions' = sessions.set(browser, ""),
    everVerified' = everVerified,
    impersonationOccurred' = impersonationOccurred,
    contractsOk' = contractsOk,
  }

  action submitVote(browser: str, claimedVoter: str, displayName: str, ranking: List[str]): bool = {
    val verifiedEmail = sessions.get(browser)
    val acceptSet = canAcceptBallot_valid(status, "email", claimedVoter, verifiedEmail, ranking, CANDIDATE_SET)
    all {
      acceptSet.size() > 0,
      nondet accepted = acceptSet.oneOf()
      if (accepted) {
        val idxSet = findVoter_valid(ballots, claimedVoter)
        all {
          idxSet.size() > 0,
          nondet idx = idxSet.oneOf()
          val entry: Ballot = { voterId: claimedVoter, ranking: ranking }
          val nextBallots =
            if (idx >= 0) ballots.replaceAt(idx, entry)
            else ballots.append(entry)
          val nextLabels = voterLabels.set(claimedVoter, displayName)
          val opaqueIds = buildOpaqueIds(nextBallots)
          val hasLabel = buildHasLabel(nextBallots, nextLabels)
          val redacted = redactView(nextBallots, nextLabels)
          // Constant lambda is exact here: every `findVoter` call in `upsertBallot_ensures`
          // queries this exact `(ballots, claimedVoter)` pair, for which `idx` was drawn from `findVoter_valid`.
          val upsertOk = upsertBallot_requires(ballots, claimedVoter, ranking) and
                         upsertBallot_ensures((_bs, _who) => idx, ballots, claimedVoter, ranking, nextBallots)
          val redactOk = redactBallots_requires("email", nextBallots, opaqueIds, hasLabel) and
                         redactBallots_ensures("email", nextBallots, opaqueIds, hasLabel, redacted) and
                         CANDIDATE_SET.forall(c =>
                           redactionPreservesCounts_requires(nextBallots, redacted, Set(), c) and
                           redactionPreservesCounts(nextBallots, redacted, Set(), c)
                         )
          val badAuth = verifiedEmail == "" or verifiedEmail != claimedVoter
          all {
            status' = status,
            ballots' = nextBallots,
            voterLabels' = nextLabels,
            pendingEmail' = pendingEmail,
            pendingCode' = pendingCode,
            usedCodes' = usedCodes,
            sessions' = sessions,
            everVerified' = everVerified,
            impersonationOccurred' = (impersonationOccurred or badAuth),
            contractsOk' = (contractsOk and upsertOk and redactOk),
          }
        }
      } else all {
        status' = status,
        ballots' = ballots,
        voterLabels' = voterLabels,
        pendingEmail' = pendingEmail,
        pendingCode' = pendingCode,
        usedCodes' = usedCodes,
        sessions' = sessions,
        everVerified' = everVerified,
        impersonationOccurred' = impersonationOccurred,
        contractsOk' = contractsOk,
      },
    }
  }

  action closePoll: bool = all {
    status == "open",
    status' = "closed",
    ballots' = ballots,
    voterLabels' = voterLabels,
    pendingEmail' = pendingEmail,
    pendingCode' = pendingCode,
    usedCodes' = usedCodes,
    sessions' = sessions,
    everVerified' = everVerified,
    impersonationOccurred' = impersonationOccurred,
    contractsOk' = contractsOk,
  }

  action reopenPoll: bool = all {
    status == "closed",
    status' = "open",
    ballots' = ballots,
    voterLabels' = voterLabels,
    pendingEmail' = pendingEmail,
    pendingCode' = pendingCode,
    usedCodes' = usedCodes,
    sessions' = sessions,
    everVerified' = everVerified,
    impersonationOccurred' = impersonationOccurred,
    contractsOk' = contractsOk,
  }

  action step = any {
    { nondet b = BROWSERS.oneOf(); nondet e = EMAILS.oneOf(); nondet c = CODES.oneOf(); sendOtp(b, e, c) },
    { nondet b = BROWSERS.oneOf(); nondet c = CODES.oneOf(); verifyOtp(b, c) },
    { nondet b = BROWSERS.oneOf(); logout(b) },
    {
      nondet b = BROWSERS.oneOf()
      nondet claimed = EMAILS.oneOf()
      nondet lbl = LABELS.oneOf()
      nondet r = RANKINGS.oneOf()
      submitVote(b, claimed, lbl, r)
    },
    closePoll,
    reopenPoll,
  }

  val AuthProtocolSafety = {
    val redacted = redactView(ballots, voterLabels)
    ballots.indices().forall(i =>
      ballots.indices().forall(j =>
        (i < j) implies (ballots[i].voterId != ballots[j].voterId)
      )
    ) and
    ballotConservation_requires(CANDIDATES, ballots, Set()) and
    ballotConservation(CANDIDATES, ballots, Set()) and
    ballots.indices().forall(i => ballots[i].voterId.in(everVerified)) and
    BROWSERS.forall(b => sessions.get(b) == "" or sessions.get(b).in(everVerified)) and
    not(impersonationOccurred) and
    ballots.indices().forall(i =>
      if (voterLabels.get(ballots[i].voterId) != "")
        redacted.indices().forall(j => redacted[j].voterId != ballots[i].voterId)
      else
        redacted[i].voterId == ballots[i].voterId
    ) and
    CANDIDATE_SET.forall(c => redactionPreservesCounts(ballots, redacted, Set(), c)) and
    contractsOk
  }
}
