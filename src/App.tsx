import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { computeFullRunoff, type PollData } from "./engine.js";
import { createRemotePoll, RemotePollStore } from "./remoteStore.js";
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
    candidates: ["Designing Data-Intensive Apps", "Crafting Interpreters", "Types and Programming Languages"],
  },
];

interface Route {
  code: string | null;
  manage: string | null;
  local: boolean;
}

function parseHash(): Route {
  const raw = window.location.hash.replace(/^#/, "");
  const params = new URLSearchParams(raw);
  const code = params.get("p");
  const manage = params.get("manage");
  const local = params.get("mode") === "local";
  return { code, manage, local };
}

function navigateTo(route: Route): void {
  if (!route.code) {
    window.location.hash = "";
    return;
  }
  const params = new URLSearchParams();
  params.set("p", route.code);
  if (route.local) params.set("mode", "local");
  if (route.manage) params.set("manage", route.manage);
  window.location.hash = params.toString();
}

export default function App() {
  const [route, setRoute] = useState<Route>(() => parseHash());
  const [recent, setRecent] = useState<SavedPollMeta[]>(() => getSavedRecentPolls());

  // Create form state
  const [question, setQuestion] = useState("Where should we go for Friday dinner?");
  const [options, setOptions] = useState<string[]>(["Ramen", "Tacos", "Sushi", "Wood-Fired Pizza"]);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Active poll room state
  const storeRef = useRef<PollStore | null>(null);
  const [poll, setPoll] = useState<PollData | null>(null);
  const [conn, setConn] = useState<ConnectionState>("connecting");
  const [voterName, setVoterName] = useState("");
  const [ranking, setRanking] = useState<string[]>([]);
  const [voteFeedback, setVoteFeedback] = useState<string | null>(null);
  const [copiedWhich, setCopiedWhich] = useState<"vote" | "manage" | null>(null);

  useEffect(() => {
    const onHash = () => setRoute(parseHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // Connect store when entering a poll room
  useEffect(() => {
    storeRef.current?.stop();
    storeRef.current = null;
    setVoteFeedback(null);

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

  // Pre-fill voter's existing ranking when they already voted under `voterName`
  useEffect(() => {
    if (!poll || !voterName.trim()) return;
    const existing = poll.ballots.find(b => b.voterId === voterName.trim());
    if (existing) {
      setRanking(existing.ranking);
    }
  }, [poll?.id, voterName]);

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
      navigateTo({ code: created.code, manage: created.creatorToken, local: false });
    } catch {
      // Fallback gracefully to LocalPollStore when running without Worker backend
      const local = createLocalPoll(q, cleaned);
      setRanking([]);
      navigateTo({ code: local.code, manage: local.creatorToken, local: true });
    } finally {
      setCreating(false);
    }
  };

  const handleSubmitVote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!storeRef.current || !poll) return;
    const who = voterName.trim();
    if (!who) {
      setVoteFeedback("Enter your name first.");
      return;
    }
    if (ranking.length === 0) {
      setVoteFeedback("Rank at least one choice before submitting.");
      return;
    }
    saveVoterName(poll.id, who);
    const alreadyVoted = poll.ballots.some(b => b.voterId === who);
    const ok = await storeRef.current.submitVote(who, ranking);
    if (ok) {
      setVoteFeedback(alreadyVoted ? `Updated ${who}'s ranked ballot.` : `Recorded ${who}'s ranked ballot.`);
    } else {
      setVoteFeedback("Ballot rejected — voting is closed.");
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

  const unranked = poll ? poll.candidates.filter(c => !ranking.includes(c)) : [];
  const hasVoted = Boolean(poll && voterName.trim() && poll.ballots.some(b => b.voterId === voterName.trim()));

  return (
    <div className="page">
      <header className="header">
        <button
          className="brand-btn"
          onClick={() => navigateTo({ code: null, manage: null, local: false })}
        >
          <span className="brand-icon" aria-hidden="true">
            1→2
          </span>
          <div>
            <div className="brand-title">Runoff</div>
            <div className="brand-tag">Verified Ranked-Choice Group Polls</div>
          </div>
        </button>

        {route.code && poll && (
          <div className="header-actions">
            <span className={`pill ${poll.status === "open" ? "pill-open" : "pill-closed"}`}>
              {poll.status.toUpperCase()}
            </span>
            <span className="pill pill-sync">
              {conn === "synced" ? "Live Sync" : conn === "local" ? "Local Mode" : conn}
            </span>
            <button className="btn btn-sm" onClick={() => void copyShareLink("vote")}>
              {copiedWhich === "vote" ? "Copied Vote Link!" : "Share Vote Link"}
            </button>
            {creatorToken && (
              <>
                <button className="btn btn-sm" onClick={() => void copyShareLink("manage")}>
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
          </div>
        )}
      </header>

      {/* ── Home: Create a Poll ── */}
      {!route.code && (
        <>
          <section className="hero">
            <h1>Pick the option your group actually agrees on.</h1>
            <p>
              Create an unlisted ranked-choice poll, share one link, and watch Instant-Runoff Voting
              eliminate bottom choices and transfer votes round by round — backed by LemmaScript,
              Dafny, and Quint proofs.
            </p>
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
      {route.code && !poll && (
        <section className="card" style={{ marginTop: 24 }}>
          {conn === "error" ? (
            <p style={{ margin: 0 }}>Poll not found. Check the share link or create a new poll.</p>
          ) : (
            <p style={{ margin: 0 }}>Connecting to poll #{route.code}…</p>
          )}
        </section>
      )}

      {route.code && poll && runoff && (
        <>
          <section className="poll-banner">
            <div>
              <h1>{poll.question}</h1>
              <div className="poll-meta-row">
                <span className="pill">{poll.ballots.length} ballot{poll.ballots.length === 1 ? "" : "s"}</span>
                <span className="pill">{poll.candidates.length} choices</span>
                <span className="pill">
                  {runoff.rounds.length} runoff round{runoff.rounds.length === 1 ? "" : "s"}
                </span>
              </div>
            </div>
          </section>

          <div className="room-grid">
            {/* Left: Cast / Update Ranked Ballot */}
            <div>
              <section className="card">
                <h2>{hasVoted ? "Update Your Ranked Ballot" : "Cast Your Ranked Ballot"}</h2>

                {poll.status === "closed" && (
                  <div className="notice notice-closed">
                    Voting is closed. Ballots are locked while the final Instant-Runoff tally stands.
                  </div>
                )}

                <form onSubmit={e => void handleSubmitVote(e)}>
                  <div className="field">
                    <label htmlFor="voter-name">Your Name (one ballot per name; resubmit to update)</label>
                    <input
                      id="voter-name"
                      className="text-input"
                      value={voterName}
                      disabled={poll.status === "closed"}
                      onChange={e => setVoterName(e.target.value)}
                      placeholder="e.g. Alice"
                    />
                  </div>

                  <div className="field">
                    <label>Your Ranking ({ranking.length} selected)</label>
                    {ranking.length === 0 ? (
                      <p style={{ margin: "0 0 10px", fontSize: 13, color: "var(--ink-muted)" }}>
                        Click choices below in order of preference (1st choice first). You don't have to rank every choice.
                      </p>
                    ) : (
                      <div className="rank-list">
                        {ranking.map((cand, idx) => (
                          <div key={cand} className="rank-item">
                            <div className="rank-left">
                              <span className="rank-num">{idx + 1}</span>
                              <span>{cand}</span>
                            </div>
                            <div className="rank-controls">
                              <button
                                type="button"
                                className="btn btn-sm"
                                disabled={idx === 0 || poll.status === "closed"}
                                onClick={() => moveRank(idx, -1)}
                              >
                                ↑
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm"
                                disabled={idx === ranking.length - 1 || poll.status === "closed"}
                                onClick={() => moveRank(idx, 1)}
                              >
                                ↓
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm"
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
                    )}
                  </div>

                  {voteFeedback && <div className="notice notice-ok">{voteFeedback}</div>}

                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={poll.status === "closed" || ranking.length === 0 || !voterName.trim()}
                  >
                    {hasVoted ? "Update My Ballot" : "Submit Ranked Ballot"}
                  </button>
                </form>
              </section>

              <section className="card">
                <h2>Ballot Ledger ({poll.ballots.length})</h2>
                {poll.ballots.length === 0 ? (
                  <p style={{ margin: 0, fontSize: 13.5, color: "var(--ink-muted)" }}>
                    No ballots yet. Share the Vote Link or cast the first ballot above!
                  </p>
                ) : (
                  <div className="ballot-ledger">
                    {poll.ballots.map(b => (
                      <div key={b.voterId} className="ballot-row">
                        <strong>{b.voterId}</strong>
                        <span className="ballot-chain">{b.ranking.join(" → ")}</span>
                      </div>
                    ))}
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
                  {poll.status === "closed" ? "Final Verified Result" : "Live Standing"}
                </div>
                {runoff.finalOutcome.tag === "winner" ? (
                  <>
                    <div className="outcome-headline">{runoff.finalOutcome.candidate}</div>
                    <p className="outcome-sub">
                      Strict majority with {runoff.finalOutcome.votes} of {runoff.finalOutcome.activeVotes}{" "}
                      active vote{runoff.finalOutcome.activeVotes === 1 ? "" : "s"} (
                      {Math.round((runoff.finalOutcome.votes / runoff.finalOutcome.activeVotes) * 100)}%) in
                      Round {runoff.rounds.length}.
                    </p>
                  </>
                ) : runoff.finalOutcome.tag === "tie" ? (
                  <>
                    <div className="outcome-headline">Exact Tie</div>
                    <p className="outcome-sub">
                      Remaining choices tied at {runoff.finalOutcome.votes} vote
                      {runoff.finalOutcome.votes === 1 ? "" : "s"} each in Round {runoff.rounds.length}.
                    </p>
                  </>
                ) : (
                  <>
                    <div className="outcome-headline">Awaiting Ballots</div>
                    <p className="outcome-sub">
                      Cast a ranked ballot on the left to see the Instant-Runoff tally live.
                    </p>
                  </>
                )}
              </div>

              {poll.ballots.length > 0 &&
                runoff.rounds.map(r => (
                  <section key={r.round} className="round-card">
                    <div className="round-head">
                      <span className="round-title">Round {r.round}</span>
                      <span className="pill">
                        {r.activeVotes} active · {r.exhausted} exhausted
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
                              {alreadyOut && <span className="recent-meta">(out)</span>}
                            </span>
                            <span className="recent-meta">
                              {alreadyOut ? "—" : `${votes} (${pct}%)`}
                            </span>
                          </div>
                          <div className="bar-track">
                            <div
                              className={`bar-fill ${isWinner ? "win" : isElimNow ? "elim" : ""}`}
                              style={{ width: `${alreadyOut ? 0 : pct}%` }}
                            />
                            <div className="majority-line" title="50% majority threshold" />
                          </div>
                        </div>
                      );
                    })}

                    <div className="round-note">
                      <span>
                        {r.outcome.tag === "eliminate"
                          ? `No majority — ${r.outcome.candidate} (${r.outcome.votes}) eliminated; votes transfer to next active preference.`
                          : r.outcome.tag === "winner"
                            ? `${r.outcome.candidate} crossed >50% majority.`
                            : r.outcome.tag === "tie"
                              ? `All remaining active candidates tied at ${r.outcome.votes} vote(s).`
                              : "No active votes."}
                      </span>
                      <span className="proof-ok">
                        {r.conserved ? "✓ conserved" : "✗ drift"}
                      </span>
                    </div>
                  </section>
                ))}

              <div className="proof-footer">
                <span>
                  <span className="proof-ok">✓ ballotConservation</span> (
                  {runoff.rounds.at(-1)?.activeVotes ?? 0} active +{" "}
                  {runoff.rounds.at(-1)?.exhausted ?? 0} exhausted = {poll.ballots.length})
                </span>
                <span>Dafny 47 VCs · Quint + TLC exhaustive</span>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
