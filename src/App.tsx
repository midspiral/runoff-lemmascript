import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { computeFullRunoff, type PollData } from "./engine.js";
import HelpPage from "./HelpPage.js";
import { createRemotePoll, RemotePollStore } from "./remoteStore.js";
import {
  analyzeRoundElimination,
  getBallotStanding,
  majorityThreshold,
  ordinal,
} from "./runoffExplain.js";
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
} from "./store.js";

const TEMPLATES = [
  {
    label: "Friday Team Dinner",
    question: "Where should we go for Friday dinner?",
    candidates: ["Ramen", "Tacos", "Sushi", "Wood-Fired Pizza"],
  },
  {
    label: "Workshop Topic",
    question: "Which topic for next week's deep-dive?",
    candidates: ["Formal Methods", "CRDT Sync", "Distributed Queues", "Compiler Passes"],
  },
  {
    label: "Book Club Pick",
    question: "Next reading group book?",
    candidates: [
      "Designing Data-Intensive Apps",
      "Crafting Interpreters",
      "Types and Programming Languages",
    ],
  },
];

const DEMO_BALLOTS: Array<{ voterId: string; ranking: string[] }> = [
  { voterId: "Alice", ranking: ["Ramen", "Wood-Fired Pizza", "Tacos"] },
  { voterId: "Bob", ranking: ["Ramen", "Sushi"] },
  { voterId: "Carol", ranking: ["Sushi", "Tacos", "Ramen"] },
  { voterId: "Dave", ranking: ["Sushi", "Wood-Fired Pizza"] },
  { voterId: "Erin", ranking: ["Tacos", "Sushi"] },
  { voterId: "Frank", ranking: ["Wood-Fired Pizza"] },
];

interface Route {
  code: string | null;
  manage: string | null;
  local: boolean;
  help: boolean;
}

function parseHash(): Route {
  const raw = window.location.hash.replace(/^#/, "");
  if (raw === "help") {
    return { code: null, manage: null, local: false, help: true };
  }
  const params = new URLSearchParams(raw);
  const code = params.get("p");
  const manage = params.get("manage");
  const local = params.get("mode") === "local";
  const help = params.get("view") === "help";
  return { code, manage, local, help };
}

function navigateTo(route: Route): void {
  const params = new URLSearchParams();
  if (route.code) {
    params.set("p", route.code);
    if (route.local) params.set("mode", "local");
    if (route.manage) params.set("manage", route.manage);
  }
  if (route.help) {
    params.set("view", "help");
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

  // Create form state
  const [question, setQuestion] = useState("Where should we go for Friday dinner?");
  const [options, setOptions] = useState<string[]>([
    "Ramen",
    "Tacos",
    "Sushi",
    "Wood-Fired Pizza",
  ]);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Active poll room state
  const storeRef = useRef<PollStore | null>(null);
  const loadedVoterRef = useRef<string | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);

  const [poll, setPoll] = useState<PollData | null>(null);
  const [conn, setConn] = useState<ConnectionState>("connecting");
  const [voterName, setVoterName] = useState("");
  const [ranking, setRanking] = useState<string[]>([]);
  const [voteFeedback, setVoteFeedback] = useState<{
    kind: "ok" | "error";
    text: string;
  } | null>(null);
  const [copiedWhich, setCopiedWhich] = useState<"vote" | "manage" | null>(null);
  const [showShareGuide, setShowShareGuide] = useState(true);

  // Drag-and-drop state for ranking list
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);

  useEffect(() => {
    const onHash = () => setRoute(parseHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // Connect store when entering a poll room
  useEffect(() => {
    storeRef.current?.stop();
    storeRef.current = null;
    loadedVoterRef.current = null;
    setVoteFeedback(null);
    setRanking([]);
    setShowShareGuide(true);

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
      setConn(store.getConnection());
      if (snap) {
        rememberPoll({
          code: snap.id,
          question: snap.question,
          creatorToken: route.manage ?? undefined,
          mode: useLocal ? "local" : "remote",
          openedAt: Date.now(),
        });
      }
    };

    const unsub = store.subscribe(syncFromStore);
    syncFromStore();

    return () => {
      unsub();
      store.stop();
    };
  }, [route.code, route.local, route.manage]);

  // Synchronize ranking cleanly when switching between existing voters and new voters.
  // - Typing a name that already has a ballot loads that ballot into the editor.
  // - Switching *away* from a loaded existing voter to a brand-new name clears the old
  //   voter's ranking so you don't accidentally reuse someone else's picks.
  // - Ranking options first while the name is blank and *then* typing a new name keeps
  //   your in-progress picks intact.
  const trimmedName = voterName.trim();
  useEffect(() => {
    if (!poll) return;
    const existing = trimmedName
      ? poll.ballots.find(b => b.voterId === trimmedName) ?? null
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
  }, [poll?.id, poll?.ballots, trimmedName]);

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

  const finalEliminatedSet = useMemo(() => {
    return new Set(runoff?.eliminated ?? []);
  }, [runoff]);

  const existingBallot = useMemo(() => {
    if (!poll || !trimmedName) return null;
    return poll.ballots.find(b => b.voterId === trimmedName) ?? null;
  }, [poll, trimmedName]);

  const caseMismatchBallot = useMemo(() => {
    if (!poll || !trimmedName || existingBallot) return null;
    const lower = trimmedName.toLowerCase();
    return poll.ballots.find(b => b.voterId.toLowerCase() === lower) ?? null;
  }, [poll, trimmedName, existingBallot]);

  const hasUnsavedEdits = useMemo(() => {
    if (!existingBallot) return ranking.length > 0;
    return !rankingsEqual(ranking, existingBallot.ranking);
  }, [existingBallot, ranking]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = question.trim();
    const cleaned: string[] = [];
    const seen = new Set<string>();
    for (const raw of options) {
      const c = raw.trim();
      if (c && !seen.has(c)) {
        seen.add(c);
        cleaned.push(c);
      }
    }
    if (!q || cleaned.length < 2) {
      setCreateError("Enter a question and at least 2 distinct choices.");
      return;
    }
    setCreateError(null);
    setCreating(true);
    try {
      const created = await createRemotePoll(q, cleaned);
      rememberPoll({
        code: created.code,
        question: created.poll.question,
        creatorToken: created.creatorToken,
        mode: "remote",
        openedAt: Date.now(),
      });
      setRanking([]);
      navigateTo({ code: created.code, manage: created.creatorToken, local: false, help: false });
    } catch {
      // Fallback gracefully to LocalPollStore when running without Worker backend
      const local = createLocalPoll(q, cleaned);
      setRanking([]);
      navigateTo({ code: local.code, manage: local.creatorToken, local: true, help: false });
    } finally {
      setCreating(false);
    }
  };

  const handleTryDemo = async () => {
    const demo = createLocalPoll(
      "Where should we go for Friday dinner? (Interactive Demo)",
      ["Ramen", "Tacos", "Sushi", "Wood-Fired Pizza"],
    );
    const store = new LocalPollStore(demo.code);
    for (const b of DEMO_BALLOTS) {
      await store.submitVote(b.voterId, b.ranking);
    }
    store.stop();
    setRecent(getSavedRecentPolls());
    navigateTo({ code: demo.code, manage: demo.creatorToken, local: true, help: false });
  };

  const handleSubmitVote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!storeRef.current || !poll) return;
    const who = voterName.trim();
    if (!who) {
      setVoteFeedback({ kind: "error", text: "Enter your name first." });
      return;
    }
    if (ranking.length === 0) {
      setVoteFeedback({ kind: "error", text: "Rank at least one choice before submitting." });
      return;
    }
    saveVoterName(poll.id, who);
    const alreadyVoted = poll.ballots.some(b => b.voterId === who);
    const ok = await storeRef.current.submitVote(who, ranking);
    if (ok) {
      loadedVoterRef.current = who;
      setVoteFeedback({
        kind: "ok",
        text: alreadyVoted
          ? `Updated ${who}'s ballot in place (total ballots unchanged).`
          : `Added new ballot for ${who}.`,
      });
    } else {
      setVoteFeedback({ kind: "error", text: "Ballot rejected — voting is closed." });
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
        setTimeout(() => setCopiedWhich(null), 1800);
      } catch {
        window.prompt("Copy link:", url);
      }
    },
    [route.code, route.local, creatorToken],
  );

  const moveRank = (idx: number, dir: -1 | 1) => {
    const next = idx + dir;
    if (next < 0 || next >= ranking.length) return;
    const copy = [...ranking];
    [copy[idx], copy[next]] = [copy[next], copy[idx]];
    setRanking(copy);
  };

  const handleDropRank = (targetIdx: number) => {
    if (dragIdx === null || dragIdx === targetIdx) {
      setDragIdx(null);
      setDragOverIdx(null);
      return;
    }
    const copy = [...ranking];
    const [moved] = copy.splice(dragIdx, 1);
    copy.splice(targetIdx, 0, moved);
    setRanking(copy);
    setDragIdx(null);
    setDragOverIdx(null);
  };

  const unranked = poll ? poll.candidates.filter(c => !ranking.includes(c)) : [];
  const hasVoted = Boolean(existingBallot);
  const openHelp = () => navigateTo({ ...route, help: true });
  const closeHelp = () => navigateTo({ ...route, help: false });

  return (
    <div className="page">
      <header className="header">
        <button
          className="brand-btn"
          onClick={() => navigateTo({ code: null, manage: null, local: false, help: false })}
        >
          <span className="brand-icon" aria-hidden="true">
            1→2
          </span>
          <div>
            <div className="brand-title">Runoff</div>
            <div className="brand-tag">Verified Ranked-Choice Group Polls</div>
          </div>
        </button>

        <div className="header-actions">
          {route.code && poll && !route.help && (
            <>
              <span className={`pill ${poll.status === "open" ? "pill-open" : "pill-closed"}`}>
                {poll.status.toUpperCase()}
              </span>
              <span className="pill pill-sync">
                {conn === "synced" ? "Live Sync" : conn === "local" ? "Local Mode" : conn}
              </span>
              <button
                className="btn btn-sm"
                title="Share this link with voters so they can cast or update ballots"
                onClick={() => void copyShareLink("vote")}
              >
                {copiedWhich === "vote" ? "Copied Vote Link!" : "Share Vote Link"}
              </button>
              {creatorToken && (
                <>
                  <button
                    className="btn btn-sm"
                    title="Private management link — keep secret; allows closing or reopening the poll"
                    onClick={() => void copyShareLink("manage")}
                  >
                    {copiedWhich === "manage" ? "Copied Creator Link!" : "Creator Link"}
                  </button>
                  <button
                    className={`btn btn-sm ${poll.status === "open" ? "btn-danger" : "btn-win"}`}
                    onClick={() => void handleToggleStatus()}
                  >
                    {poll.status === "open" ? "Close Poll" : "Reopen Poll"}
                  </button>
                </>
              )}
            </>
          )}

          <button
            type="button"
            className={`btn btn-sm ${route.help ? "btn-primary" : "btn-ghost"}`}
            onClick={route.help ? closeHelp : openHelp}
          >
            {route.help ? (route.code ? "← Back to Poll" : "← Back Home") : "? How it works"}
          </button>
        </div>
      </header>

      {/* ── Dedicated Help / Walkthrough Page ── */}
      {route.help && <HelpPage hasReturnPoll={Boolean(route.code)} onBack={closeHelp} />}

      {/* ── Home: Create a Poll ── */}
      {!route.help && !route.code && (
        <>
          <section className="hero">
            <h1>Pick the option your group actually agrees on.</h1>
            <p>
              Create an unlisted ranked-choice poll, share one link, and watch Instant-Runoff Voting
              eliminate bottom choices and transfer votes round by round — backed by LemmaScript,
              Dafny, and Quint proofs.
            </p>
            <div className="hero-actions">
              <button type="button" className="btn btn-sm" onClick={() => void handleTryDemo()}>
                Try interactive 6-voter demo →
              </button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={openHelp}>
                How ballots &amp; rounds work
              </button>
            </div>
          </section>

          <div className="create-grid">
            <section className="card">
              <h2>Start a Ranked-Choice Poll</h2>
              <div className="templates">
                {TEMPLATES.map(t => (
                  <button
                    key={t.label}
                    type="button"
                    className="template-chip"
                    onClick={() => {
                      setQuestion(t.question);
                      setOptions([...t.candidates]);
                    }}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <form onSubmit={e => void handleCreate(e)}>
                <div className="field">
                  <label htmlFor="poll-question">Question</label>
                  <input
                    id="poll-question"
                    className="text-input"
                    value={question}
                    onChange={e => setQuestion(e.target.value)}
                    placeholder="What are we deciding?"
                  />
                </div>

                <div className="field">
                  <label>Choices (voters will rank these in preference order)</label>
                  {options.map((opt, idx) => (
                    <div key={idx} className="option-row">
                      <input
                        className="text-input"
                        value={opt}
                        placeholder={`Option ${idx + 1}`}
                        onChange={e => {
                          const next = [...options];
                          next[idx] = e.target.value;
                          setOptions(next);
                        }}
                      />
                      {options.length > 2 && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          aria-label={`Remove option ${idx + 1}`}
                          onClick={() => setOptions(options.filter((_, i) => i !== idx))}
                        >
                          ×
                        </button>
                      )}
                    </div>
                  ))}
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setOptions([...options, ""])}
                  >
                    + Add Choice
                  </button>
                </div>

                {createError && <div className="notice notice-closed">{createError}</div>}

                <button type="submit" className="btn btn-primary" disabled={creating}>
                  {creating ? "Creating Poll…" : "Create Poll & Get Share Link"}
                </button>
              </form>
            </section>

            <div>
              <section className="card">
                <div className="card-head-row">
                  <h2>How It Works</h2>
                  <button type="button" className="link-btn" onClick={openHelp}>
                    Full guide →
                  </button>
                </div>
                <ol className="quick-guide">
                  <li>
                    <strong>Rank your picks</strong> — 1st choice down. Partial rankings are fine.
                  </li>
                  <li>
                    <strong>One ballot per name</strong> — resubmit under the exact same name to
                    update; use a different name for another voter.
                  </li>
                  <li>
                    <strong>Automatic transfers</strong> — lowest option drops and its ballots move
                    to their next active preference until someone clears &gt;50%.
                  </li>
                </ol>
              </section>

              <section className="card">
                <h2>Recent Polls on This Device</h2>
                {recent.length === 0 ? (
                  <p style={{ margin: 0, fontSize: 13.5, color: "var(--ink-muted)" }}>
                    Polls you create or open appear here for quick return.
                  </p>
                ) : (
                  <div className="recent-list">
                    {recent.map(r => (
                      <button
                        key={r.code}
                        className="recent-item"
                        onClick={() =>
                          navigateTo({
                            code: r.code,
                            manage: r.creatorToken ?? null,
                            local: r.mode === "local",
                            help: false,
                          })
                        }
                      >
                        <div>
                          <div className="recent-q">{r.question}</div>
                          <div className="recent-meta">
                            #{r.code} · {r.mode === "remote" ? "synced" : "local"}
                            {r.creatorToken ? " · creator" : ""}
                          </div>
                        </div>
                        <span className="recent-meta">Open →</span>
                      </button>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </div>
        </>
      )}

      {/* ── Live Poll Room ── */}
      {!route.help && route.code && !poll && (
        <section className="card" style={{ marginTop: 24 }}>
          {conn === "error" ? (
            <p style={{ margin: 0 }}>Poll not found. Check the share link or create a new poll.</p>
          ) : (
            <p style={{ margin: 0 }}>Connecting to poll #{route.code}…</p>
          )}
        </section>
      )}

      {!route.help && route.code && poll && runoff && (
        <>
          <section className="poll-banner">
            <div>
              <h1>{poll.question}</h1>
              <div className="poll-meta-row">
                <span className="pill">
                  {poll.ballots.length} ballot{poll.ballots.length === 1 ? "" : "s"}
                </span>
                <span className="pill">{poll.candidates.length} choices</span>
                <span className="pill">
                  {runoff.rounds.length} runoff round{runoff.rounds.length === 1 ? "" : "s"}
                </span>
                {route.local && (
                  <span className="pill pill-warn" title="Stored locally in this browser">
                    Local sandbox
                  </span>
                )}
              </div>
            </div>
          </section>

          {creatorToken && showShareGuide && poll.ballots.length === 0 && (
            <div className="share-callout">
              <div className="share-callout-body">
                <strong>Poll created — two links to know:</strong> Use{" "}
                <button
                  type="button"
                  className="inline-link"
                  onClick={() => void copyShareLink("vote")}
                >
                  Share Vote Link
                </button>{" "}
                to invite voters (no login required). Keep your{" "}
                <button
                  type="button"
                  className="inline-link"
                  onClick={() => void copyShareLink("manage")}
                >
                  Creator Link
                </button>{" "}
                private — it lets you close or reopen voting.
              </div>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                aria-label="Dismiss share tip"
                onClick={() => setShowShareGuide(false)}
              >
                ×
              </button>
            </div>
          )}

          <div className="room-grid">
            {/* Left: Cast / Update Ranked Ballot */}
            <div>
              <section className="card">
                <div className="card-head-row">
                  <h2>{hasVoted ? "Update Ranked Ballot" : "Cast a Ranked Ballot"}</h2>
                  <button type="button" className="link-btn" onClick={openHelp}>
                    How ballots work?
                  </button>
                </div>

                {poll.status === "closed" && (
                  <div className="notice notice-closed">
                    Voting is closed. Ballots are locked while the final Instant-Runoff tally stands.
                  </div>
                )}

                <form onSubmit={e => void handleSubmitVote(e)}>
                  <div className="field">
                    <div className="field-label-row">
                      <label htmlFor="voter-name">Voter Name</label>
                      {hasVoted && poll.status === "open" && (
                        <button
                          type="button"
                          className="link-btn"
                          onClick={handleSwitchToNewVoter}
                        >
                          + Switch to new voter
                        </button>
                      )}
                    </div>
                    <input
                      ref={nameInputRef}
                      id="voter-name"
                      className="text-input"
                      value={voterName}
                      disabled={poll.status === "closed"}
                      onChange={e => {
                        setVoterName(e.target.value);
                        setVoteFeedback(null);
                      }}
                      placeholder="e.g. Alice"
                    />

                    {/* Explicit voter identity mode banner */}
                    {poll.status === "open" && (
                      <>
                        {existingBallot ? (
                          <div className="mode-banner mode-update">
                            <div className="mode-banner-top">
                              <span className="pill pill-sync">UPDATING EXISTING</span>
                              <span>
                                Editing <strong>{existingBallot.voterId}</strong>&apos;s ballot
                                {hasUnsavedEdits ? " · unsaved changes" : " · matches saved ballot"}
                              </span>
                            </div>
                            <div className="mode-banner-sub">
                              Submitting replaces <strong>{existingBallot.voterId}</strong>&apos;s
                              current ranking (total stays {poll.ballots.length}). Use a different
                              name to add another person.
                            </div>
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
                        ) : trimmedName ? (
                          <div className="mode-banner mode-new">
                            <div className="mode-banner-top">
                              <span className="pill pill-open">NEW VOTER</span>
                              <span>
                                Will record ballot #{poll.ballots.length + 1} for{" "}
                                <strong>{trimmedName}</strong>
                              </span>
                            </div>
                          </div>
                        ) : (
                          <p className="field-hint">
                            No login needed — each unique name gets 1 ballot. Click any row in the
                            Ballot Ledger below to edit an existing ballot.
                          </p>
                        )}
                      </>
                    )}
                  </div>

                  <div className="field">
                    <div className="field-label-row">
                      <label>
                        Preference Order ({ranking.length} of {poll.candidates.length} ranked)
                      </label>
                      {poll.status === "open" && (
                        <div className="inline-actions">
                          {unranked.length > 0 && (
                            <button
                              type="button"
                              className="link-btn"
                              onClick={() => setRanking([...ranking, ...unranked])}
                            >
                              + Add remaining
                            </button>
                          )}
                          {ranking.length > 0 && (
                            <button
                              type="button"
                              className="link-btn link-muted"
                              onClick={() => setRanking([])}
                            >
                              Clear
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {ranking.length === 0 ? (
                      <div className="empty-rank-box">
                        Click choices below in preference order (1st choice first). You don&apos;t
                        have to rank every option.
                      </div>
                    ) : (
                      <div className="rank-list">
                        {ranking.map((cand, idx) => (
                          <div
                            key={cand}
                            className={`rank-item ${idx === 0 ? "rank-top" : ""} ${
                              dragIdx === idx ? "is-dragging" : ""
                            } ${dragOverIdx === idx && dragIdx !== idx ? "is-drag-over" : ""}`}
                            draggable={poll.status === "open"}
                            onDragStart={() => setDragIdx(idx)}
                            onDragOver={e => {
                              e.preventDefault();
                              if (dragOverIdx !== idx) setDragOverIdx(idx);
                            }}
                            onDragLeave={() => {
                              if (dragOverIdx === idx) setDragOverIdx(null);
                            }}
                            onDrop={e => {
                              e.preventDefault();
                              handleDropRank(idx);
                            }}
                            onDragEnd={() => {
                              setDragIdx(null);
                              setDragOverIdx(null);
                            }}
                          >
                            <div className="rank-left">
                              {poll.status === "open" && (
                                <span
                                  className="drag-handle"
                                  title="Drag to reorder"
                                  aria-hidden="true"
                                >
                                  ⋮⋮
                                </span>
                              )}
                              <span className="rank-num">{ordinal(idx + 1)}</span>
                              <span>{cand}</span>
                            </div>
                            <div className="rank-controls">
                              <button
                                type="button"
                                className="btn btn-sm"
                                aria-label={`Move ${cand} up`}
                                disabled={idx === 0 || poll.status === "closed"}
                                onClick={() => moveRank(idx, -1)}
                              >
                                ↑
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm"
                                aria-label={`Move ${cand} down`}
                                disabled={idx === ranking.length - 1 || poll.status === "closed"}
                                onClick={() => moveRank(idx, 1)}
                              >
                                ↓
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm"
                                aria-label={`Remove ${cand}`}
                                disabled={poll.status === "closed"}
                                onClick={() => setRanking(ranking.filter(c => c !== cand))}
                              >
                                ×
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {unranked.length > 0 && (
                      <>
                        <div className="pool-caption">
                          {ranking.length === 0
                            ? "Click to pick your 1st choice:"
                            : `Click to add as ${ordinal(ranking.length + 1)} choice:`}
                        </div>
                        <div className="unranked-pool">
                          {unranked.map(cand => (
                            <button
                              key={cand}
                              type="button"
                              className="pool-chip"
                              disabled={poll.status === "closed"}
                              onClick={() => setRanking([...ranking, cand])}
                            >
                              + {cand}
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                  </div>

                  {voteFeedback && (
                    <div
                      className={`notice ${
                        voteFeedback.kind === "ok" ? "notice-ok" : "notice-closed"
                      }`}
                    >
                      {voteFeedback.text}
                    </div>
                  )}

                  <div className="submit-row">
                    <button
                      type="submit"
                      className="btn btn-primary"
                      disabled={poll.status === "closed" || ranking.length === 0 || !trimmedName}
                    >
                      {hasVoted
                        ? `Update ${existingBallot?.voterId}'s Ballot`
                        : trimmedName
                          ? `Submit Ballot as ${trimmedName}`
                          : "Submit Ranked Ballot"}
                    </button>
                    {hasVoted && !hasUnsavedEdits && (
                      <span className="recent-meta">Saved in ledger</span>
                    )}
                  </div>
                </form>
              </section>

              <section className="card">
                <div className="card-head-row">
                  <h2>Ballot Ledger ({poll.ballots.length})</h2>
                  {poll.ballots.length > 0 && poll.status === "open" && (
                    <span className="recent-meta">Click a voter to edit</span>
                  )}
                </div>
                {poll.ballots.length === 0 ? (
                  <p style={{ margin: 0, fontSize: 13.5, color: "var(--ink-muted)" }}>
                    No ballots yet. Share the Vote Link or cast the first ballot above!
                  </p>
                ) : (
                  <div className="ballot-ledger">
                    {poll.ballots.map(b => {
                      const standing = getBallotStanding(b, finalEliminatedSet);
                      const isEditing = existingBallot?.voterId === b.voterId;
                      return (
                        <button
                          key={b.voterId}
                          type="button"
                          disabled={poll.status === "closed"}
                          className={`ballot-row ballot-row-btn ${isEditing ? "is-editing" : ""}`}
                          onClick={() => handleSelectVoterFromLedger(b.voterId, b.ranking)}
                        >
                          <div className="ballot-row-main">
                            <div className="ballot-voter-line">
                              <strong>{b.voterId}</strong>
                              {isEditing && <span className="pill pill-sync">editing</span>}
                            </div>
                            <span className="ballot-chain">{b.ranking.join(" → ")}</span>
                          </div>
                          <div className="ballot-standing">
                            {standing.activeChoice ? (
                              <span
                                className={`standing-tag ${
                                  standing.transferred ? "standing-transferred" : "standing-first"
                                }`}
                                title={
                                  standing.transferred
                                    ? `Higher choice(s) eliminated — currently counting for ${ordinal(standing.rankIndex)} pick`
                                    : "Counting for 1st choice"
                                }
                              >
                                {standing.transferred
                                  ? `↳ ${standing.activeChoice} (${ordinal(standing.rankIndex)})`
                                  : `→ ${standing.activeChoice}`}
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
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>

            {/* Right: Live Instant-Runoff Breakdown */}
            <div>
              <div
                className={`outcome-card ${
                  runoff.finalOutcome.tag === "winner"
                    ? "winner"
                    : runoff.finalOutcome.tag === "tie"
                      ? "tie"
                      : ""
                }`}
              >
                <div className="outcome-kicker">
                  {poll.status === "closed"
                    ? "Final Verified Result"
                    : "Live Standing (updates as ballots arrive)"}
                </div>
                {runoff.finalOutcome.tag === "winner" ? (
                  <>
                    <div className="outcome-headline">{runoff.finalOutcome.candidate}</div>
                    <p className="outcome-sub">
                      Strict majority with <strong>{runoff.finalOutcome.votes}</strong> of{" "}
                      <strong>{runoff.finalOutcome.activeVotes}</strong> active vote
                      {runoff.finalOutcome.activeVotes === 1 ? "" : "s"} (
                      {Math.round(
                        (runoff.finalOutcome.votes / runoff.finalOutcome.activeVotes) * 100,
                      )}
                      %, needed {majorityThreshold(runoff.finalOutcome.activeVotes)}) in Round{" "}
                      {runoff.rounds.length}.
                    </p>
                  </>
                ) : runoff.finalOutcome.tag === "tie" ? (
                  <>
                    <div className="outcome-headline">Exact Tie</div>
                    <p className="outcome-sub">
                      All remaining active choices tied at {runoff.finalOutcome.votes} vote
                      {runoff.finalOutcome.votes === 1 ? "" : "s"} each in Round{" "}
                      {runoff.rounds.length}.
                    </p>
                  </>
                ) : (
                  <>
                    <div className="outcome-headline">Awaiting Ballots</div>
                    <p className="outcome-sub">
                      Cast a ranked ballot on the left to watch Instant-Runoff rounds calculate live.
                    </p>
                  </>
                )}
              </div>

              {poll.ballots.length > 0 &&
                runoff.rounds.map(r => {
                  const need = majorityThreshold(r.activeVotes);
                  const elimDetail = analyzeRoundElimination(poll.candidates, poll.ballots, r);
                  const tiedOthers =
                    elimDetail && elimDetail.tiedForLowest.length > 1
                      ? elimDetail.tiedForLowest.filter(c => c !== elimDetail.eliminatedCandidate)
                      : [];

                  return (
                    <section key={r.round} className="round-card">
                      <div className="round-head">
                        <div>
                          <span className="round-title">Round {r.round}</span>
                          <span className="round-sub">
                            {" "}
                            · need {need} of {r.activeVotes} active (&gt;50%)
                          </span>
                        </div>
                        <span className="pill">
                          {r.activeVotes} active
                          {r.exhausted > 0 ? ` · ${r.exhausted} exhausted` : ""}
                        </span>
                      </div>

                      {poll.candidates.map(c => {
                        const alreadyOut = r.eliminatedBefore.includes(c);
                        const votes = r.counts[c] ?? 0;
                        const pct = r.activeVotes > 0 ? Math.round((votes / r.activeVotes) * 100) : 0;
                        const isWinner = r.outcome.tag === "winner" && r.outcome.candidate === c;
                        const isElimNow = r.outcome.tag === "eliminate" && r.outcome.candidate === c;

                        return (
                          <div key={c} className={`bar-row ${alreadyOut ? "eliminated" : ""}`}>
                            <div className="bar-label">
                              <span>
                                <strong>{c}</strong>{" "}
                                {isWinner && <span className="pill pill-open">MAJORITY WINNER</span>}
                                {isElimNow && <span className="pill pill-closed">ELIMINATED</span>}
                                {alreadyOut && <span className="recent-meta">(eliminated earlier)</span>}
                              </span>
                              <span className="recent-meta">
                                {alreadyOut ? "—" : `${votes} vote${votes === 1 ? "" : "s"} (${pct}%)`}
                              </span>
                            </div>
                            <div className="bar-track">
                              <div
                                className={`bar-fill ${isWinner ? "win" : isElimNow ? "elim" : ""}`}
                                style={{ width: `${alreadyOut ? 0 : pct}%` }}
                              />
                              <div
                                className="majority-line"
                                title={`50% mark — need ${need} votes to win`}
                              />
                            </div>
                          </div>
                        );
                      })}

                      <div className="round-note">
                        <div className="round-note-main">
                          {r.outcome.tag === "eliminate" && elimDetail ? (
                            <>
                              <span>
                                No majority — <strong>{elimDetail.eliminatedCandidate}</strong> (
                                {elimDetail.eliminatedVotes} vote
                                {elimDetail.eliminatedVotes === 1 ? "" : "s"}) eliminated.
                                {tiedOthers.length > 0 && (
                                  <>
                                    {" "}
                                    <span className="tie-break-note">
                                      (Tied with {tiedOthers.join(", ")}; earliest-listed option
                                      drops first.)
                                    </span>
                                  </>
                                )}
                              </span>
                              {(elimDetail.transfers.length > 0 ||
                                elimDetail.newlyExhausted.length > 0) && (
                                <div className="transfer-chips">
                                  {elimDetail.transfers.map(t => (
                                    <span key={t.to} className="transfer-chip transfer-move">
                                      +{t.voters.length} → {t.to} ({t.voters.join(", ")})
                                    </span>
                                  ))}
                                  {elimDetail.newlyExhausted.length > 0 && (
                                    <span className="transfer-chip transfer-exhaust">
                                      {elimDetail.newlyExhausted.length} exhausted (
                                      {elimDetail.newlyExhausted.join(", ")})
                                    </span>
                                  )}
                                </div>
                              )}
                            </>
                          ) : r.outcome.tag === "winner" ? (
                            <span>
                              <strong>{r.outcome.candidate}</strong> cleared &gt;50% majority (
                              {r.outcome.votes} of {r.outcome.activeVotes} active votes).
                            </span>
                          ) : r.outcome.tag === "tie" ? (
                            <span>
                              All remaining active choices tied at {r.outcome.votes} vote
                              {r.outcome.votes === 1 ? "" : "s"} each.
                            </span>
                          ) : (
                            <span>No active votes.</span>
                          )}
                        </div>
                        <span className="proof-ok" title="active votes + exhausted = total ballots">
                          {r.conserved ? "✓ conserved" : "✗ drift"}
                        </span>
                      </div>
                    </section>
                  );
                })}

              <div className="proof-footer">
                <span>
                  <span className="proof-ok">✓ ballotConservation</span> (
                  {runoff.rounds.at(-1)?.activeVotes ?? 0} active +{" "}
                  {runoff.rounds.at(-1)?.exhausted ?? 0} exhausted = {poll.ballots.length})
                </span>
                <button type="button" className="link-btn" onClick={openHelp}>
                  Dafny 47 VCs · Quint + TLC →
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
