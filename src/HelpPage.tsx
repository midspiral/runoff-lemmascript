import { useMemo, useState } from "react";
import { computeFullRunoff } from "./engine.js";
import { BallotPillChain, BallotPillLegend, RoundCard } from "./RoundVisuals.js";
import { inspectBallotInRound, ordinal } from "./runoffExplain.js";
import type { Ballot } from "./tally.js";

interface HelpPageProps {
  hasReturnPoll: boolean;
  onBack: () => void;
  onOpenAbout: () => void;
}

interface ExampleScenario {
  id: string;
  label: string;
  candidates: string[];
  ballots: Ballot[];
  roundCaptions: string[];
}

const EXAMPLES: ExampleScenario[] = [
  {
    id: "full-demo",
    label: "Dinner for six · 3 rounds",
    candidates: ["Ramen", "Tacos", "Sushi", "Wood-Fired Pizza"],
    ballots: [
      { voterId: "Alice", ranking: ["Ramen", "Wood-Fired Pizza", "Tacos"] },
      { voterId: "Bob", ranking: ["Ramen", "Sushi"] },
      { voterId: "Carol", ranking: ["Sushi", "Tacos", "Ramen"] },
      { voterId: "Dave", ranking: ["Sushi", "Wood-Fired Pizza"] },
      { voterId: "Erin", ranking: ["Tacos", "Sushi"] },
      { voterId: "Frank", ranking: ["Wood-Fired Pizza"] },
    ],
    roundCaptions: [
      "Round 1 counts first choices. Nobody has the 4 votes needed to win. Tacos and Wood-Fired Pizza tie for last. Tacos comes first on the poll, so it drops out.",
      "Erin’s vote moves from Tacos to Sushi. Sushi now has exactly half the votes. It needs more than half, so Wood-Fired Pizza drops out.",
      "Frank only ranked Wood-Fired Pizza, so his ballot has no remaining choice. With 5 ballots still active, Sushi wins with 3 votes (60%).",
    ],
  },
  {
    id: "simple-transfer",
    label: "Dinner for five · 2 rounds",
    candidates: ["Ramen", "Tacos", "Sushi"],
    ballots: [
      { voterId: "Alice", ranking: ["Ramen", "Tacos"] },
      { voterId: "Bob", ranking: ["Ramen", "Sushi"] },
      { voterId: "Carol", ranking: ["Sushi", "Tacos"] },
      { voterId: "Dave", ranking: ["Sushi", "Ramen"] },
      { voterId: "Erin", ranking: ["Tacos", "Sushi"] },
    ],
    roundCaptions: [
      "Ramen and Sushi each get 2 first choices. Tacos gets 1. Since nobody has the 3 votes needed to win, Tacos drops out.",
      "Erin ranked Sushi second. Her vote moves from Tacos to Sushi, breaking the tie. Sushi wins with 3 of 5 votes (60%).",
    ],
  },
];

export default function HelpPage({ hasReturnPoll, onBack, onOpenAbout }: HelpPageProps) {
  const [scenarioId, setScenarioId] = useState<string>(EXAMPLES[0].id);
  const [stepIdx, setStepIdx] = useState<number>(0);

  const scenario = EXAMPLES.find(s => s.id === scenarioId) ?? EXAMPLES[0];
  const runoff = useMemo(
    () => computeFullRunoff(scenario.candidates, scenario.ballots),
    [scenario],
  );

  const safeIdx = Math.min(stepIdx, runoff.rounds.length - 1);
  const activeRound = runoff.rounds[safeIdx];
  const prevRound = safeIdx > 0 ? runoff.rounds[safeIdx - 1] : undefined;
  const caption = scenario.roundCaptions[safeIdx] ?? "";

  const selectScenario = (id: string) => {
    setScenarioId(id);
    setStepIdx(0);
  };

  return (
    <main className="help-page">
      <div className="help-top">
        <button type="button" className="btn btn-sm" onClick={onBack}>
          ← {hasReturnPoll ? "Back to poll" : "Back to home"}
        </button>
      </div>

      <section className="help-hero">
        <div className="outcome-kicker">How Runoff Works</div>
        <h1>One ballot, <em>round by round.</em></h1>
        <p>
          Rank your favorites once. If your first choice drops out, your vote moves to
          your next remaining choice. Counting stops when one choice has more than half
          the active votes, or all remaining choices tie.
        </p>
      </section>

      {/* 1. Interactive step-by-step simulator */}
      <section className="card help-section" style={{ marginTop: 0 }}>
        <div className="help-section-head">
          <div>
            <h2>Try a dinner vote</h2>
            <p className="help-lead" style={{ marginBottom: 0 }}>
              Move through the rounds to see where each vote goes.
            </p>
          </div>
          <div className="templates" style={{ marginBottom: 0 }}>
            {EXAMPLES.map(ex => (
              <button
                key={ex.id}
                type="button"
                className={`template-chip ${ex.id === scenario.id ? "active" : ""}`}
                aria-pressed={ex.id === scenario.id}
                onClick={() => selectScenario(ex.id)}
              >
                {ex.label}
              </button>
            ))}
          </div>
        </div>

        {/* Stepper controls */}
        <div className="stepper-bar">
          <div className="stepper-tabs" role="group" aria-label="Counting rounds">
            {runoff.rounds.map((r, idx) => (
              <button
                key={r.round}
                type="button"
                aria-pressed={idx === safeIdx}
                className={`stepper-tab ${idx === safeIdx ? "is-active" : ""}`}
                onClick={() => setStepIdx(idx)}
              >
                Round {r.round}
                {r.outcome.tag === "winner" ? " ★" : ""}
              </button>
            ))}
          </div>
          <div className="stepper-nav">
            <button
              type="button"
              className="btn btn-sm"
              disabled={safeIdx === 0}
              onClick={() => setStepIdx(i => Math.max(0, i - 1))}
            >
              ← Previous
            </button>
            {safeIdx < runoff.rounds.length - 1 ? (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => setStepIdx(i => Math.min(runoff.rounds.length - 1, i + 1))}
              >
                Next round →
              </button>
            ) : (
              <button type="button" className="btn btn-sm" onClick={() => setStepIdx(0)}>
                ↺ Replay from Round 1
              </button>
            )}
          </div>
        </div>

        {/* Plain-English narrative for the current step */}
        <div className="step-narrative">{caption}</div>

        {/* Side-by-side ballots + round tally */}
        <div className="example-grid">
          <div>
            <div className="example-subhead-row">
              <span className="example-subhead">
                {scenario.ballots.length} ballots · Round {activeRound.round}
              </span>
            </div>
            <BallotPillLegend />
            <div className="ballot-ledger">
              {scenario.ballots.map(b => {
                const view = inspectBallotInRound(b, activeRound, prevRound);
                return (
                  <div
                    key={b.voterId}
                    className={`ballot-row ${
                      view.arrivedThisRound
                        ? "is-just-moved"
                        : view.exhaustedThisRound
                          ? "is-just-exhausted"
                          : view.exhausted
                            ? "is-exhausted"
                            : ""
                    }`}
                  >
                    <div className="ballot-row-main">
                      <div className="ballot-voter-line">
                        <strong>{b.voterId}</strong>
                        {view.arrivedThisRound && view.previousChoice && (
                          <span className="pill pill-sync">
                            moved from {view.previousChoice} → {ordinal(view.rankIndex)} pick
                          </span>
                        )}
                        {view.exhaustedThisRound && view.previousChoice && (
                          <span className="pill pill-warn">
                            {view.previousChoice} out · no backups left
                          </span>
                        )}
                      </div>
                      <BallotPillChain view={view} />
                    </div>
                    <div className="ballot-standing">
                      {view.activeChoice ? (
                        <span
                          className={`standing-tag ${
                            view.transferred ? "standing-transferred" : "standing-first"
                          }`}
                        >
                          counts for {view.activeChoice}
                        </span>
                      ) : (
                        <span className="standing-tag standing-exhausted">exhausted</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div>
            <div className="example-subhead">Round {activeRound.round} Tally</div>
            <RoundCard
              candidates={scenario.candidates}
              ballots={scenario.ballots}
              round={activeRound}
              prevRound={prevRound}
            />
          </div>
        </div>
      </section>

      {/* 2. The 3-step loop summary */}
      <section className="help-steps">
        <div className="card step-card">
          <span className="step-num">1</span>
          <h3>Everyone ranks once</h3>
          <p>
            List your choices from 1st down. You don&apos;t have to rank options you dislike —
            partial rankings are completely valid.
          </p>
        </div>
        <div className="card step-card">
          <span className="step-num">2</span>
          <h3>Check for &gt;50%</h3>
          <p>
            Each ballot gives <strong>1 vote</strong> to its highest-ranked choice that hasn&apos;t
            been eliminated yet. Strictly over <strong>50% of active votes</strong> wins immediately.
          </p>
        </div>
        <div className="card step-card">
          <span className="step-num">3</span>
          <h3>Drop lowest &amp; recount</h3>
          <p>
            No majority? Cross out the single choice with the fewest votes. Ballots that pointed to
            it automatically slide to their next surviving pick.
          </p>
        </div>
      </section>

      {/* 3. Open polls vs email-verified polls */}
      <section className="card help-section">
        <h2>Poll modes &amp; updating a ballot</h2>
        <p className="help-lead">
          Each poll is created in either <strong>Open</strong> mode (login-free, keyed by exact
          trimmed name) or <strong>Email-Verified</strong> mode (6-digit Email OTP, strictly 1
          ballot per verified email). In both modes, resubmitting replaces your existing ballot in
          place without duplicating it.
        </p>

        <div className="compare-grid">
          <div className="compare-box compare-new">
            <div className="compare-title">
              <span className="pill pill-open">OPEN POLL</span>
              <span>Login-free, keyed by name</span>
            </div>
            <p>
              No sign-in or hidden device ID. Typing a new name creates a{" "}
              <strong>new ballot</strong>; submitting again under the{" "}
              <strong>exact same trimmed name</strong> (even from another tab or phone) replaces
              that voter&apos;s ballot in place.
            </p>
            <p className="compare-note">
              <strong>Heads up:</strong> Names are <strong>case-sensitive</strong> (
              <code>Alice</code> vs <code>alice</code> — the form warns you). Click any row in the{" "}
              <strong>Ballot ledger</strong> to edit it, or{" "}
              <strong>Switch voter</strong> to add someone else on the same device.
            </p>
          </div>

          <div className="compare-box compare-update">
            <div className="compare-title">
              <span className="pill pill-sync">EMAIL VERIFIED</span>
              <span>6-digit code · optional display name</span>
            </div>
            <p>
              Voters confirm their email with a one-time 6-digit code bound to their browser. Each
              verified email gets <strong>1 ballot</strong>, and only that verified session can
              submit or revise it.
            </p>
            <p className="compare-note">
              <strong>Email privacy:</strong> Enter an optional <strong>Display Name</strong> and
              your raw email is replaced by an opaque per-poll ID on the wire — other voters only
              see your display name. Leave it blank to show your verified email.
            </p>
          </div>
        </div>

        <div className="trust-grid">
          <div className="trust-item">
            <strong>Vote Link</strong> (<code>#p=code</code>)
            <span>
              Share with everyone in your group. On open polls, anyone with the link can vote by
              name (honor-system model, like When2meet); on email-verified polls, voters verify
              their email first.
            </span>
          </div>
          <div className="trust-item">
            <strong>Creator Link</strong> (<code>#p=code&amp;manage=…</code>)
            <span>
              Keep private. Includes a secret management token so only the creator can{" "}
              <strong>Close Poll</strong> (locking all ballots) or <strong>Reopen Poll</strong> —
              no creator sign-in needed in either mode.
            </span>
          </div>
        </div>
      </section>

      {/* 4. Rules & Edge Cases */}
      <section className="card help-section">
        <h2>Edge cases &amp; rules</h2>
        <div className="faq-grid">
          <div className="faq-item">
            <h3>What is an &ldquo;exhausted&rdquo; ballot?</h3>
            <p>
              If you only rank a subset of choices and every choice on your ballot gets crossed out,
              your ballot has no surviving preference left. It becomes <strong>exhausted</strong>:
              it leaves <code>active votes</code>, which also lowers the &gt;50% majority bar for
              the remaining choices.
            </p>
          </div>
          <div className="faq-item">
            <h3>Why do 0-vote options sometimes take a round?</h3>
            <p>
              When no option has &gt;50% yet, Runoff drops one lowest-scoring option per round — so
              options with 0 votes are eliminated before moving on to 1-vote options (or declaring a
              tie between the remaining choices).
            </p>
          </div>
          <div className="faq-item">
            <h3>What if two choices tie for last place?</h3>
            <p>
              If multiple active choices share the lowest vote count (and aren&apos;t all tied with
              everyone else), Runoff eliminates the <strong>earliest-listed choice</strong> in the
              poll&apos;s option order first, and flags it on the round card.
            </p>
          </div>
          <div className="faq-item">
            <h3>When does a poll end in an Exact Tie?</h3>
            <p>
              If <em>every</em> remaining active choice has the exact same number of votes (for
              example 2 vs. 2), elimination stops and the poll ends in an{" "}
              <strong>Exact Tie</strong> rather than picking an arbitrary loser.
            </p>
          </div>
        </div>
      </section>

      {/* 5. Pointer to About & Verification page */}
      <section className="card help-section">
        <div className="help-section-head" style={{ marginBottom: 0 }}>
          <div>
            <h2>How Runoff is formally verified</h2>
            <p className="help-lead" style={{ marginBottom: 0 }}>
              Runoff&apos;s tally &amp; redaction core is proved in{" "}
              <strong>LemmaScript / Dafny (53 VCs)</strong> and its voting &amp; Email OTP
              protocols are exhaustively checked with <strong>Quint + TLC</strong> and{" "}
              <code>lemmascript-quint</code>.
            </p>
          </div>
          <button type="button" className="btn btn-sm" onClick={onOpenAbout}>
            About &amp; Source →
          </button>
        </div>
      </section>
    </main>
  );
}
