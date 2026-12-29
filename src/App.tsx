import { Activity, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  CircleHelp,
  History,
  Link2,
  LockKeyhole,
  LockKeyholeOpen,
  Play,
  Plus,
  Settings2,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import CreatePoll from "./CreatePoll.js";
import Dropdown from "./Dropdown.js";
import mark from "./mark.svg";
import AboutPage from "./AboutPage.js";
import { computeFullRunoff, getBallotLabel, pollAuthMode, type PollData } from "./engine.js";
import HelpPage from "./HelpPage.js";
import {
  createRemotePoll,
  logoutEmailSession,
  RemotePollStore,
  requestEmailOtp,
  verifyEmailOtp,
} from "./remoteStore.js";
import Ranking from "./Ranking.js";
import Results from "./Results.js";
import { BallotPillChain, BallotPillLegend } from "./RoundVisuals.js";
import { inspectBallotInRound, ordinal } from "./runoffExplain.js";
import {
  createLocalPoll,
  getSavedRecentPolls,
  getSavedVoterName,
  loadLocalPollRecord,
  LocalPollStore,
  rememberPoll,
  saveVoterName,
  type ConnectionState,
  type PollStore,
  type SavedPollMeta,
  type ViewerInfo,
} from "./store.js";

const DEMO_BALLOTS: Array<{ voterId: string; ranking: string[] }> = [
  { voterId: "Alice", ranking: ["Ramen", "Wood-Fired Pizza", "Tacos"] },
  { voterId: "Bob", ranking: ["Ramen", "Sushi"] },
  { voterId: "Carol", ranking: ["Sushi", "Tacos", "Ramen"] },
  { voterId: "Dave", ranking: ["Sushi", "Wood-Fired Pizza"] },
  { voterId: "Erin", ranking: ["Tacos", "Sushi"] },
  { voterId: "Frank", ranking: ["Wood-Fired Pizza"] },
];

type SubView = "help" | "about" | null;

interface Route {
  code: string | null;
  manage: string | null;
  local: boolean;
  view: SubView;
}

function parseHash(): Route {
  const raw = window.location.hash.replace(/^#/, "");
  if (raw === "help") {
    return { code: null, manage: null, local: false, view: "help" };
  }
  if (raw === "about") {
    return { code: null, manage: null, local: false, view: "about" };
  }
  const params = new URLSearchParams(raw);
  const code = params.get("p");
  const manage = params.get("manage");
  const local = params.get("mode") === "local";
  const rawView = params.get("view");
  const view: SubView = rawView === "help" || rawView === "about" ? rawView : null;
  return { code, manage, local, view };
}

function navigateTo(route: Route): void {
  if (!route.code && route.view) {
    window.location.hash = route.view;
    return;
  }
  const params = new URLSearchParams();
  if (route.code) {
    params.set("p", route.code);
    if (route.local) params.set("mode", "local");
    if (route.manage) params.set("manage", route.manage);
  }
  if (route.view) {
    params.set("view", route.view);
  }
  const next = params.toString();
  window.location.hash = next ? next : "";
}

function rankingsEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export default function App() {
  const [route, setRoute] = useState<Route>(() => parseHash());
  const [recent, setRecent] = useState<SavedPollMeta[]>(() => getSavedRecentPolls());

  // Active poll room state
  const storeRef = useRef<PollStore | null>(null);
  const loadedVoterRef = useRef<string | null>(null);
  const loadedDisplayEmailRef = useRef<string | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);

  const [poll, setPoll] = useState<PollData | null>(null);
  const [viewer, setViewer] = useState<ViewerInfo | null>(null);
  const [conn, setConn] = useState<ConnectionState>("connecting");
  const [voterName, setVoterName] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [ranking, setRanking] = useState<string[]>([]);
  const [voteFeedback, setVoteFeedback] = useState<{
    kind: "ok" | "error";
    text: string;
  } | null>(null);

  // Email OTP verification state (for email-verified polls)
  const [otpEmail, setOtpEmail] = useState("");
  const [otpSentTo, setOtpSentTo] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState("");
  const [otpDevCode, setOtpDevCode] = useState<string | null>(null);
  const [otpBusy, setOtpBusy] = useState(false);
  const [otpError, setOtpError] = useState<string | null>(null);
  const [copiedWhich, setCopiedWhich] = useState<"vote" | "manage" | null>(null);
  const [showShareGuide, setShowShareGuide] = useState(true);
  // null = automatically follow the latest round; number = pinned to that 0-based round index
  const [inspectedRoundIdx, setInspectedRoundIdx] = useState<number | null>(null);
  const [showAllRounds, setShowAllRounds] = useState(false);

  useEffect(() => {
    const onHash = () => {
      setRoute(parseHash());
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // Connect store when entering a poll room
  useEffect(() => {
    storeRef.current?.stop();
    storeRef.current = null;
    loadedVoterRef.current = null;
    loadedDisplayEmailRef.current = null;
    setVoteFeedback(null);
    setRanking([]);
    setViewer(null);
    setDisplayName("");
    setOtpSentTo(null);
    setOtpCode("");
    setOtpDevCode(null);
    setOtpError(null);
    setCopiedWhich(null);
    setShowShareGuide(true);
    setInspectedRoundIdx(null);
    setShowAllRounds(false);

    if (!route.code) {
      setPoll(null);
      setRecent(getSavedRecentPolls());
      return;
    }

    const code = route.code;
    const savedName = getSavedVoterName(code);
    setVoterName(savedName);

    const hasLocal = Boolean(loadLocalPollRecord(code));
    const useLocal = route.local || hasLocal;
    const store: PollStore = useLocal ? new LocalPollStore(code) : new RemotePollStore(code);
    storeRef.current = store;

    const syncFromStore = () => {
      const snap = store.getSnapshot();
      setPoll(snap);
      setViewer(store.getViewer());
      setConn(store.getConnection());
      if (snap) {
        rememberPoll({
          code: snap.id,
          question: snap.question,
          creatorToken: route.manage ?? undefined,
          mode: useLocal ? "local" : "remote",
          openedAt: Date.now(),
        });
        setRecent(getSavedRecentPolls());
      }
    };

    const unsub = store.subscribe(syncFromStore);
    syncFromStore();

    return () => {
      unsub();
      store.stop();
    };
  }, [route.code, route.local, route.manage]);

  const isEmailPoll = poll ? pollAuthMode(poll) === "email" : false;

  // Sync optional display name from verified viewer when switching signed-in email.
  useEffect(() => {
    if (!isEmailPoll) return;
    if (viewer) {
      if (loadedDisplayEmailRef.current !== viewer.email) {
        setDisplayName(viewer.displayName);
        loadedDisplayEmailRef.current = viewer.email;
      }
    } else if (loadedDisplayEmailRef.current !== null) {
      setDisplayName("");
      loadedDisplayEmailRef.current = null;
    }
  }, [isEmailPoll, viewer?.email, viewer?.displayName]);

  // Synchronize ranking cleanly when switching between existing voters and new voters.
  // - Open polls: typing a name that already has a ballot loads that ballot; switching away clears.
  // - Email-verified polls: once verified, loads the signed-in voter's own ballot if one exists,
  //   while preserving any in-progress ranking arranged before verifying.
  const trimmedName = voterName.trim();
  useEffect(() => {
    if (!poll) return;
    if (isEmailPoll) {
      if (!viewer) {
        if (loadedVoterRef.current !== null) {
          setRanking([]);
          loadedVoterRef.current = null;
        }
        return;
      }
      const existing =
        poll.ballots.find(b => b.voterId === viewer.opaqueId || b.voterId === viewer.email) ?? null;
      if (existing) {
        if (loadedVoterRef.current !== viewer.email) {
          setRanking([...existing.ranking]);
          loadedVoterRef.current = viewer.email;
        }
      } else if (loadedVoterRef.current !== null && loadedVoterRef.current !== viewer.email) {
        setRanking([]);
        loadedVoterRef.current = null;
      }
      return;
    }

    const existing = trimmedName
      ? (poll.ballots.find(b => b.voterId === trimmedName) ?? null)
      : null;

    if (existing) {
      if (loadedVoterRef.current !== existing.voterId) {
        setRanking([...existing.ranking]);
        loadedVoterRef.current = existing.voterId;
      }
    } else if (loadedVoterRef.current !== null) {
      setRanking([]);
      loadedVoterRef.current = null;
    }
  }, [poll?.id, poll?.ballots, isEmailPoll, viewer?.email, viewer?.opaqueId, trimmedName]);

  const creatorToken = useMemo(() => {
    if (route.manage) return route.manage;
    if (!route.code) return null;
    const saved = recent.find(r => r.code === route.code);
    return saved?.creatorToken ?? null;
  }, [route.code, route.manage, recent]);

  const runoff = useMemo(() => {
    if (!poll) return null;
    return computeFullRunoff(poll.candidates, poll.ballots);
  }, [poll]);

  const roundCount = runoff?.rounds.length ?? 0;
  const activeRoundIdx =
    roundCount === 0
      ? 0
      : inspectedRoundIdx === null
        ? roundCount - 1
        : Math.min(inspectedRoundIdx, roundCount - 1);
  const activeRound = runoff?.rounds[activeRoundIdx] ?? null;
  const prevActiveRound = activeRoundIdx > 0 ? runoff?.rounds[activeRoundIdx - 1] : undefined;

  const existingBallot = useMemo(() => {
    if (!poll) return null;
    if (isEmailPoll) {
      if (!viewer) return null;
      return (
        poll.ballots.find(b => b.voterId === viewer.opaqueId || b.voterId === viewer.email) ?? null
      );
    }
    if (!trimmedName) return null;
    return poll.ballots.find(b => b.voterId === trimmedName) ?? null;
  }, [poll, isEmailPoll, viewer, trimmedName]);

  const caseMismatchBallot = useMemo(() => {
    if (!poll || isEmailPoll || !trimmedName || existingBallot) return null;
    const lower = trimmedName.toLowerCase();
    return poll.ballots.find(b => b.voterId.toLowerCase() === lower) ?? null;
  }, [poll, isEmailPoll, trimmedName, existingBallot]);

  const hasUnsavedEdits = useMemo(() => {
    if (!existingBallot) return ranking.length > 0;
    const rankingChanged = !rankingsEqual(ranking, existingBallot.ranking);
    if (isEmailPoll) {
      return rankingChanged || displayName.trim() !== (viewer?.displayName ?? "");
    }
    return rankingChanged;
  }, [existingBallot, ranking, isEmailPoll, displayName, viewer]);

  const handleCreate = async (question: string, choices: string[], requireEmail: boolean) => {
    try {
      const created = await createRemotePoll(question, choices, requireEmail ? "email" : "open");
      rememberPoll({
        code: created.code,
        question: created.poll.question,
        creatorToken: created.creatorToken,
        mode: "remote",
        openedAt: Date.now(),
      });
      setRecent(getSavedRecentPolls());
      navigateTo({ code: created.code, manage: created.creatorToken, local: false, view: null });
    } catch (err) {
      if (requireEmail) throw err;
      // Keep open polls usable without the Worker.
      const local = createLocalPoll(question, choices);
      navigateTo({ code: local.code, manage: local.creatorToken, local: true, view: null });
    }
  };

  const handleTryDemo = async () => {
    const demo = createLocalPoll("Where should we go for Friday dinner?", [
      "Ramen",
      "Tacos",
      "Sushi",
      "Wood-Fired Pizza",
    ]);
    const store = new LocalPollStore(demo.code);
    for (const b of DEMO_BALLOTS) {
      await store.submitVote(b.voterId, b.ranking);
    }
    store.stop();
    setRecent(getSavedRecentPolls());
    navigateTo({ code: demo.code, manage: demo.creatorToken, local: true, view: null });
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = otpEmail.trim();
    if (!clean) {
      setOtpError("Enter your email address.");
      return;
    }
    setOtpBusy(true);
    setOtpError(null);
    try {
      const res = await requestEmailOtp(clean);
      setOtpSentTo(res.email);
      setOtpCode("");
      setOtpDevCode(res.devCode ?? null);
    } catch (err) {
      setOtpError(err instanceof Error ? err.message : "Could not send verification code.");
    } finally {
      setOtpBusy(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = otpCode.trim();
    if (!/^\d{6}$/.test(clean)) {
      setOtpError("Enter the 6-digit verification code.");
      return;
    }
    setOtpBusy(true);
    setOtpError(null);
    try {
      await verifyEmailOtp(clean);
      setOtpSentTo(null);
      setOtpCode("");
      setOtpDevCode(null);
      setVoteFeedback(null);
      await storeRef.current?.refresh();
    } catch (err) {
      setOtpError(err instanceof Error ? err.message : "Invalid or expired verification code.");
    } finally {
      setOtpBusy(false);
    }
  };

  const handleResendOtp = async () => {
    if (!otpSentTo) return;
    setOtpBusy(true);
    setOtpError(null);
    try {
      const res = await requestEmailOtp(otpSentTo);
      setOtpSentTo(res.email);
      setOtpCode("");
      setOtpDevCode(res.devCode ?? null);
    } catch (err) {
      setOtpError(err instanceof Error ? err.message : "Could not resend verification code.");
    } finally {
      setOtpBusy(false);
    }
  };

  const handleSignOutEmail = async () => {
    setOtpBusy(true);
    setOtpError(null);
    try {
      await logoutEmailSession();
      setOtpSentTo(null);
      setOtpCode("");
      setOtpDevCode(null);
      setVoteFeedback(null);
      await storeRef.current?.refresh();
    } catch (err) {
      setOtpError(err instanceof Error ? err.message : "Could not sign out.");
    } finally {
      setOtpBusy(false);
    }
  };

  const handleSubmitVote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!storeRef.current || !poll) return;
    if (ranking.length === 0) {
      setVoteFeedback({ kind: "error", text: "Rank at least one choice before submitting." });
      return;
    }
    if (isEmailPoll) {
      if (!viewer) {
        setVoteFeedback({ kind: "error", text: "Verify your email above before submitting." });
        return;
      }
      const alreadyVoted = Boolean(existingBallot);
      const cleanDisplay = displayName.trim();
      const result = await storeRef.current.submitVote(viewer.email, ranking, cleanDisplay);
      if (result.accepted) {
        loadedVoterRef.current = viewer.email;
        const shownAs = cleanDisplay || viewer.email;
        setVoteFeedback({
          kind: "ok",
          text: alreadyVoted ? `Updated your ballot as ${shownAs}.` : `Ballot saved as ${shownAs}.`,
        });
      } else {
        setVoteFeedback({
          kind: "error",
          text: result.error || "Ballot rejected — voting is closed.",
        });
      }
      return;
    }

    const who = voterName.trim();
    if (!who) {
      setVoteFeedback({ kind: "error", text: "Enter your name first." });
      return;
    }
    saveVoterName(poll.id, who);
    const alreadyVoted = poll.ballots.some(b => b.voterId === who);
    const result = await storeRef.current.submitVote(who, ranking);
    if (result.accepted) {
      loadedVoterRef.current = who;
      setVoteFeedback({
        kind: "ok",
        text: alreadyVoted ? `Updated ${who}'s ballot.` : `Ballot saved for ${who}.`,
      });
    } else {
      setVoteFeedback({
        kind: "error",
        text: result.error || "Ballot rejected — voting is closed.",
      });
    }
  };

  const handleToggleStatus = async () => {
    if (!storeRef.current || !poll || !creatorToken) return;
    if (poll.status === "open") {
      await storeRef.current.closePoll(creatorToken);
    } else {
      await storeRef.current.reopenPoll(creatorToken);
    }
  };

  const handleSelectVoterFromLedger = (voterId: string, savedRanking: string[]) => {
    if (!poll || poll.status === "closed") return;
    loadedVoterRef.current = voterId;
    setVoterName(voterId);
    setRanking([...savedRanking]);
    setVoteFeedback(null);
    nameInputRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const handleSwitchToNewVoter = () => {
    loadedVoterRef.current = null;
    setVoterName("");
    setRanking([]);
    setVoteFeedback(null);
    nameInputRef.current?.focus();
  };

  useEffect(() => {
    if (!copiedWhich) return;
    const timer = window.setTimeout(() => setCopiedWhich(null), 2000);
    return () => window.clearTimeout(timer);
  }, [copiedWhich]);

  const copyShareLink = useCallback(
    async (kind: "vote" | "manage") => {
      if (!route.code) return;
      const params = new URLSearchParams();
      params.set("p", route.code);
      if (route.local) params.set("mode", "local");
      if (kind === "manage" && creatorToken) params.set("manage", creatorToken);
      const url = `${window.location.origin}${window.location.pathname}#${params.toString()}`;
      try {
        await navigator.clipboard.writeText(url);
        setCopiedWhich(kind);
      } catch {
        window.prompt("Copy link:", url);
      }
    },
    [route.code, route.local, creatorToken],
  );

  const hasVoted = Boolean(existingBallot);
  const goHome = () => navigateTo({ code: null, manage: null, local: false, view: null });
  const openHelp = () => navigateTo({ ...route, view: "help" });
  const openAbout = () => navigateTo({ ...route, view: "about" });
  const closeSubView = () => navigateTo({ ...route, view: null });

  return (
    <div className="page">
      <header className="header">
        <button type="button" className="brand-btn" onClick={goHome} aria-label="Runoff home">
          <img src={mark} alt="" width="42" height="40" /> Runoff
        </button>

        <nav className="header-actions" aria-label="Main">
          {recent.length > 0 && (
            <Dropdown label="Recent polls" icon={<History size={17} />} className="recent-menu">
              <div className="menu-heading">Recent polls on this browser</div>
              {recent.map(r => (
                <button
                  key={r.code}
                  type="button"
                  onClick={() =>
                    navigateTo({
                      code: r.code,
                      manage: r.creatorToken ?? null,
                      local: r.mode === "local",
                      view: null,
                    })
                  }
                >
                  <span>
                    {r.question}
                    <span className="recent-meta">
                      #{r.code} · {r.mode === "local" ? "Local" : "Shared"}
                      {r.creatorToken ? " · Creator" : ""}
                    </span>
                  </span>
                  <ArrowRight size={16} />
                </button>
              ))}
            </Dropdown>
          )}
          <button
            className="help-link"
            aria-label="How it works"
            onClick={openHelp}
            aria-current={route.view === "help" ? "page" : undefined}
          >
            <CircleHelp size={20} />
            <span>How it works</span>
          </button>
          <button
            className="about-link"
            onClick={openAbout}
            aria-current={route.view === "about" ? "page" : undefined}
          >
            About
          </button>
          {route.code || route.view ? (
            <button className="nav-cta" onClick={goHome}>
              <Plus size={17} /> New poll
            </button>
          ) : (
            <button className="nav-cta" onClick={() => void handleTryDemo()}>
              <Play size={14} fill="currentColor" /> Try demo
            </button>
          )}
        </nav>
      </header>

      {/* ── Dedicated Help / Walkthrough Page ── */}
      {route.view === "help" && (
        <HelpPage
          hasReturnPoll={Boolean(route.code)}
          onBack={closeSubView}
          onOpenAbout={openAbout}
        />
      )}

      {/* ── Dedicated About / Verification & Source Page ── */}
      {route.view === "about" && (
        <AboutPage
          hasReturnPoll={Boolean(route.code)}
          onBack={closeSubView}
          onOpenHelp={openHelp}
        />
      )}

      {/* Keep the draft while looking at the guide or trying the demo. */}
      <Activity mode={!route.view && !route.code ? "visible" : "hidden"}>
        <CreatePoll onCreate={handleCreate} />
      </Activity>

      {/* ── Live Poll Room ── */}
      {!route.view && route.code && !poll && (
        <section className="card" style={{ marginBlock: "24px auto" }}>
          {conn === "error" ? (
            <p style={{ margin: 0 }}>Poll not found. Check the share link or create a new poll.</p>
          ) : (
            <p style={{ margin: 0 }}>Connecting to poll #{route.code}…</p>
          )}
        </section>
      )}

      {!route.view && route.code && poll && runoff && (
        <main className="poll-room">
          <section className="poll-banner">
            <div className="poll-meta-row">
              <span className={`pill ${poll.status === "open" ? "pill-open" : "pill-closed"}`}>
                {poll.status === "open" ? "Voting open" : "Voting closed"}
              </span>
              <span className="ballot-count">
                <Users size={15} /> {poll.ballots.length} ballot
                {poll.ballots.length === 1 ? "" : "s"}
              </span>
              <span>{poll.candidates.length} choices</span>
              {isEmailPoll && <span>Email verified</span>}
              <span className={conn === "synced" ? "live" : ""}>
                {conn === "synced" ? "Live" : conn === "local" ? "This browser only" : conn}
              </span>
            </div>
            <div className="poll-title-row">
              <h1>{poll.question}</h1>
              <div className="poll-actions">
                <button className="btn btn-primary" onClick={() => void copyShareLink("vote")}>
                  <Link2 size={17} />
                  {conn === "local" ? "Copy local link" : "Copy vote link"}
                </button>
                {creatorToken && (
                  <Dropdown label="Manage" icon={<Settings2 size={16} />} className="manage-menu">
                    <div className="menu-heading">Creator controls</div>
                    <button onClick={() => void copyShareLink("manage")}>
                      <Link2 size={17} /> Copy private creator link
                    </button>
                    <button onClick={() => void handleToggleStatus()}>
                      {poll.status === "open" ? (
                        <>
                          <LockKeyhole size={17} /> Close poll
                        </>
                      ) : (
                        <>
                          <LockKeyholeOpen size={17} /> Reopen poll
                        </>
                      )}
                    </button>
                  </Dropdown>
                )}
              </div>
            </div>
          </section>
          {copiedWhich && (
            <div className="copy-feedback" role="status">
              <Check size={17} />
              {copiedWhich === "vote" ? "Link copied" : "Creator link copied"}
            </div>
          )}
          {creatorToken &&
            showShareGuide &&
            poll.status === "open" &&
            poll.ballots.length === 0 && (
              <div className="share-bar">
                {conn === "local" ? (
                  <span>This poll is saved locally. Its link only works in this browser.</span>
                ) : (
                  <span>
                    <strong>Your poll is ready.</strong> Share the vote link with your group. Keep
                    your creator link private.
                  </span>
                )}
                <button type="button" aria-label="Dismiss" onClick={() => setShowShareGuide(false)}>
                  <X size={17} />
                </button>
              </div>
            )}

          <div className="room-grid">
            <div className="ballots">
              <section className="card vote-card">
                <div className="card-head-row">
                  <h2>{poll.status === "closed" ? "Voting closed" : "Your ballot"}</h2>
                  <button type="button" className="link-btn" onClick={openHelp}>
                    {poll.status === "closed" ? "How it works" : "How to vote"}
                  </button>
                </div>

                {poll.status === "closed" && (
                  <>
                    <p className="field-hint">
                      Ballots are locked. You can still review the count.
                    </p>
                    {viewer && (
                      <button
                        type="button"
                        className="link-btn"
                        disabled={otpBusy}
                        onClick={handleSignOutEmail}
                      >
                        Sign out of {viewer.email}
                      </button>
                    )}
                  </>
                )}

                {isEmailPoll && !viewer && poll.status === "open" && (
                  <div className="otp-panel">
                    <div className="otp-panel-head">
                      <span className="pill pill-open">EMAIL VERIFICATION</span>
                      <span className="otp-panel-caption">1 ballot per verified email</span>
                    </div>

                    {!otpSentTo ? (
                      <form onSubmit={e => void handleSendOtp(e)} className="otp-form">
                        <label htmlFor="otp-email">Your email address</label>
                        <div className="otp-row">
                          <input
                            id="otp-email"
                            type="email"
                            className="text-input"
                            autoComplete="email"
                            maxLength={254}
                            value={otpEmail}
                            disabled={otpBusy}
                            onChange={e => {
                              setOtpEmail(e.target.value);
                              setOtpError(null);
                            }}
                            placeholder="you@example.com"
                          />
                          <button type="submit" className="btn btn-primary" disabled={otpBusy}>
                            {otpBusy ? "Sending…" : "Send code"}
                          </button>
                        </div>
                        <p className="field-hint">
                          We&apos;ll email a 6-digit verification code. You can arrange your ranking
                          below while you wait.
                        </p>
                      </form>
                    ) : (
                      <form onSubmit={e => void handleVerifyOtp(e)} className="otp-form">
                        <div className="field-label-row">
                          <label htmlFor="otp-code">
                            6-digit code sent to <strong>{otpSentTo}</strong>
                          </label>
                          <div className="inline-actions">
                            <button
                              type="button"
                              className="link-btn"
                              disabled={otpBusy}
                              onClick={() => void handleResendOtp()}
                            >
                              Resend
                            </button>
                            <button
                              type="button"
                              className="link-btn link-muted"
                              disabled={otpBusy}
                              onClick={() => {
                                setOtpSentTo(null);
                                setOtpCode("");
                                setOtpDevCode(null);
                                setOtpError(null);
                              }}
                            >
                              Change email
                            </button>
                          </div>
                        </div>
                        {otpDevCode && (
                          <div className="otp-dev-badge">
                            Local dev mode · code: <code>{otpDevCode}</code>
                          </div>
                        )}
                        <div className="otp-row">
                          <input
                            id="otp-code"
                            type="text"
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            maxLength={6}
                            className="text-input otp-code-input"
                            value={otpCode}
                            disabled={otpBusy}
                            onChange={e => {
                              setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6));
                              setOtpError(null);
                            }}
                            placeholder="123456"
                          />
                          <button
                            type="submit"
                            className="btn btn-primary"
                            disabled={otpBusy || otpCode.length !== 6}
                          >
                            {otpBusy ? "Verifying…" : "Verify"}
                          </button>
                        </div>
                      </form>
                    )}

                    {otpError && <div className="notice notice-closed">{otpError}</div>}
                  </div>
                )}

                {poll.status === "open" && (
                  <form onSubmit={e => void handleSubmitVote(e)}>
                    {isEmailPoll ? (
                      viewer && (
                        <div className="field">
                          <div className="mode-banner mode-verified">
                            <div className="mode-banner-top">
                              <span className="pill pill-open">VERIFIED EMAIL</span>
                              <strong>{viewer.email}</strong>
                              <button
                                type="button"
                                className="link-btn"
                                style={{ marginLeft: "auto" }}
                                disabled={otpBusy}
                                onClick={() => void handleSignOutEmail()}
                              >
                                Switch email
                              </button>
                            </div>
                            {existingBallot && (
                              <div className="mode-banner-sub">
                                {hasUnsavedEdits
                                  ? "Changes will replace your saved ballot."
                                  : "Your ballot is saved."}
                              </div>
                            )}
                          </div>

                          <div style={{ marginTop: 10 }}>
                            <label htmlFor="voter-display-name">Display name (optional)</label>
                            <input
                              ref={nameInputRef}
                              id="voter-display-name"
                              className="text-input"
                              maxLength={64}
                              value={displayName}
                              onChange={e => {
                                setDisplayName(e.target.value);
                                setVoteFeedback(null);
                              }}
                              placeholder={`Leave blank to show ${viewer.email}`}
                            />
                            <p className="field-hint">
                              Enter a display name to hide your email from other voters. Leave it
                              blank to show your email.
                            </p>
                          </div>
                        </div>
                      )
                    ) : (
                      <div className="field">
                        <div className="field-label-row">
                          <label htmlFor="voter-name">Your name</label>
                          {hasVoted && (
                            <button
                              type="button"
                              className="link-btn"
                              onClick={handleSwitchToNewVoter}
                            >
                              Switch voter
                            </button>
                          )}
                        </div>
                        <input
                          ref={nameInputRef}
                          id="voter-name"
                          className="text-input"
                          maxLength={64}
                          value={voterName}
                          onChange={e => {
                            setVoterName(e.target.value);
                            setVoteFeedback(null);
                          }}
                          placeholder="e.g. Alice"
                        />

                        {existingBallot ? (
                          <div className="mode-banner mode-update">
                            {hasUnsavedEdits ? "You have unsaved changes. " : ""}
                            Submitting replaces <strong>{existingBallot.voterId}</strong>&apos;s
                            saved ballot. Use another name for a new ballot.
                          </div>
                        ) : caseMismatchBallot ? (
                          <div className="mode-banner mode-warn">
                            <div className="mode-banner-top">
                              <span className="pill pill-warn">CASE SENSITIVE</span>
                              <span>
                                <strong>{caseMismatchBallot.voterId}</strong> already voted
                              </span>
                            </div>
                            <div className="mode-banner-sub">
                              Submitting as <code>{trimmedName}</code> will create a{" "}
                              <strong>separate ballot</strong>.{" "}
                              <button
                                type="button"
                                className="inline-link"
                                onClick={() =>
                                  handleSelectVoterFromLedger(
                                    caseMismatchBallot.voterId,
                                    caseMismatchBallot.ranking,
                                  )
                                }
                              >
                                Update &ldquo;{caseMismatchBallot.voterId}&rdquo; instead
                              </button>
                            </div>
                          </div>
                        ) : (
                          <p className="field-hint">
                            Everyone can see the ballots. Reusing a name lets you edit that ballot.
                          </p>
                        )}
                      </div>
                    )}

                    <Ranking
                      candidates={poll.candidates}
                      ranking={ranking}
                      onChange={next => {
                        setRanking(next);
                        setVoteFeedback(null);
                      }}
                    />

                    {voteFeedback && (
                      <div
                        role="status"
                        className={`notice ${
                          voteFeedback.kind === "ok" ? "notice-ok" : "notice-closed"
                        }`}
                      >
                        {voteFeedback.text}
                      </div>
                    )}

                    <button
                      type="submit"
                      className="btn btn-primary btn-create"
                      disabled={ranking.length === 0 || (isEmailPoll ? !viewer : !trimmedName)}
                    >
                      {isEmailPoll && !viewer
                        ? "Verify email to submit"
                        : hasVoted
                          ? "Update ballot"
                          : "Submit ballot"}
                      <ArrowRight size={18} />
                    </button>
                  </form>
                )}
              </section>

              {poll.ballots.length > 0 && (
                <section className="card ledger-card">
                  <div className="card-head-row">
                    <div className="ledger-head-left">
                      <h2>Ballot ledger ({poll.ballots.length})</h2>
                      {activeRound && roundCount > 1 && (
                        <span className="pill pill-sync">Round {activeRound.round}</span>
                      )}
                    </div>
                    {poll.status === "open" && (
                      <span className="recent-meta">
                        {isEmailPoll ? "1 verified ballot per email" : "Click a voter to edit"}
                      </span>
                    )}
                  </div>
                  {activeRound && <BallotPillLegend />}
                  <div className="ballot-ledger">
                    {poll.ballots.map(b => {
                      const view = activeRound
                        ? inspectBallotInRound(b, activeRound, prevActiveRound)
                        : null;
                      const label = getBallotLabel(poll, b.voterId);
                      const isOwnEmailBallot = Boolean(
                        isEmailPoll &&
                        viewer &&
                        (b.voterId === viewer.opaqueId || b.voterId === viewer.email),
                      );
                      const isEditing =
                        poll.status === "open" && existingBallot?.voterId === b.voterId;
                      const canClickRow =
                        poll.status === "open" && (!isEmailPoll || isOwnEmailBallot);
                      return (
                        <button
                          key={b.voterId}
                          type="button"
                          disabled={!canClickRow}
                          className={`ballot-row ballot-row-btn ${isEditing ? "is-editing" : ""} ${
                            !canClickRow && isEmailPoll ? "is-readonly-ballot" : ""
                          } ${
                            view?.arrivedThisRound
                              ? "is-just-moved"
                              : view?.exhaustedThisRound
                                ? "is-just-exhausted"
                                : view?.exhausted
                                  ? "is-exhausted"
                                  : ""
                          }`}
                          onClick={() => {
                            if (isEmailPoll) {
                              if (isOwnEmailBallot) {
                                nameInputRef.current?.scrollIntoView({
                                  behavior: "smooth",
                                  block: "center",
                                });
                              }
                            } else {
                              handleSelectVoterFromLedger(b.voterId, b.ranking);
                            }
                          }}
                        >
                          <div className="ballot-row-main">
                            <div className="ballot-voter-line">
                              <strong>{label}</strong>
                              {isOwnEmailBallot && <span className="pill pill-open">you</span>}
                              {isEditing && !isEmailPoll && (
                                <span className="pill pill-sync">editing</span>
                              )}
                              {view?.arrivedThisRound && view.previousChoice && (
                                <span className="pill pill-sync">
                                  moved from {view.previousChoice}
                                </span>
                              )}
                              {view?.exhaustedThisRound && view.previousChoice && (
                                <span className="pill pill-warn">
                                  {view.previousChoice} out · no backups
                                </span>
                              )}
                            </div>
                            {view ? (
                              <BallotPillChain view={view} />
                            ) : (
                              <span className="ballot-chain">{b.ranking.join(" → ")}</span>
                            )}
                          </div>
                          {view && (
                            <div className="ballot-standing">
                              {view.activeChoice ? (
                                <span
                                  className={`standing-tag ${
                                    view.transferred ? "standing-transferred" : "standing-first"
                                  }`}
                                  title={
                                    view.transferred
                                      ? `Higher choice(s) crossed out — counting for ${ordinal(view.rankIndex)} pick in Round ${activeRound?.round}`
                                      : `Counting for 1st choice in Round ${activeRound?.round}`
                                  }
                                >
                                  {view.transferred
                                    ? `↳ ${view.activeChoice} (${ordinal(view.rankIndex)})`
                                    : `→ ${view.activeChoice}`}
                                </span>
                              ) : (
                                <span
                                  className="standing-tag standing-exhausted"
                                  title="All ranked choices on this ballot were eliminated"
                                >
                                  exhausted
                                </span>
                              )}
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}
            </div>

            <Results
              poll={poll}
              runoff={runoff}
              roundIndex={activeRoundIdx}
              onSelect={idx => setInspectedRoundIdx(idx === roundCount - 1 ? null : idx)}
              showAll={showAllRounds}
              onToggleAll={() => setShowAllRounds(value => !value)}
              onAbout={openAbout}
            />
          </div>
        </main>
      )}

      <footer className="site-footer">
        <span className="verification">
          <ShieldCheck size={17} />
          <span>
            Verified with{" "}
            <a href="https://lemmascript.org" target="_blank" rel="noopener noreferrer">
              LemmaScript
            </a>{" "}
            and{" "}
            <a href="https://quint-lang.org/" target="_blank" rel="noopener noreferrer">
              Quint
            </a>
          </span>
        </span>
        <span className="site-footer-links">
          <button className="footer-about" onClick={openAbout}>
            About
          </button>
          <a
            href="https://github.com/midspiral/runoff-lemmascript"
            target="_blank"
            rel="noopener noreferrer"
          >
            Source code <ArrowUpRight size={15} />
          </a>
        </span>
      </footer>
    </div>
  );
}
