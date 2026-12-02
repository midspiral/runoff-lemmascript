import { useMemo, useState } from "react";
import { computeFullRunoff } from "./engine.js";
import { analyzeRoundElimination, majorityThreshold } from "./runoffExplain.js";
import type { Ballot } from "./tally.js";

interface HelpPageProps {
  hasReturnPoll: boolean;
  onBack: () => void;
}

interface ExampleScenario {
  id: string;
  label: string;
  summary: string;
  candidates: string[];
  ballots: Ballot[];
  takeaway: string;
}

const EXAMPLES: ExampleScenario[] = [
  {
    id: "transfer",
    label: "Vote transfer decides the winner",
    summary:
      "5 voters rank 3 dinner options. Nobody crosses 50% in Round 1, so Tacos is eliminated and Erin's vote automatically moves to her 2nd choice (Sushi).",
    candidates: ["Ramen", "Tacos", "Sushi"],
    ballots: [
      { voterId: "Alice", ranking: ["Ramen", "Tacos"] },
      { voterId: "Bob", ranking: ["Ramen", "Sushi"] },
      { voterId: "Carol", ranking: ["Sushi", "Tacos"] },
      { voterId: "Dave", ranking: ["Sushi", "Ramen"] },
      { voterId: "Erin", ranking: ["Tacos", "Sushi"] },
    ],
    takeaway:
      "Even though Ramen and Sushi started tied 2–2, Erin's backup preference breaks the deadlock without needing a second poll.",
  },
  {
    id: "exhausted",
    label: "Partial ranking & exhausted ballot",
    summary:
      "6 voters rank dinner options, and Erin only ranks Tacos (no backup choice). When Tacos is eliminated in Round 1, Erin's ballot becomes exhausted — active votes drop from 6 to 5, lowering the majority bar from 4 to 3.",
    candidates: ["Ramen", "Tacos", "Sushi"],
    ballots: [
      { voterId: "Alice", ranking: ["Ramen", "Sushi"] },
      { voterId: "Bob", ranking: ["Ramen"] },
      { voterId: "Carol", ranking: ["Ramen", "Tacos"] },
      { voterId: "Dave", ranking: ["Sushi", "Tacos"] },
      { voterId: "Erin", ranking: ["Tacos"] },
      { voterId: "Frank", ranking: ["Sushi", "Ramen"] },
    ],
    takeaway:
      "In Round 1, Ramen has 3 of 6 active votes (exactly 50%, not >50%). Once Tacos is eliminated and Erin's partial ballot exhausts, active votes drop to 5 — and Ramen's 3 of 5 (60%) immediately wins.",
  },
];

export default function HelpPage({ hasReturnPoll, onBack }: HelpPageProps) {
  const [scenarioId, setScenarioId] = useState<string>(EXAMPLES[0].id);

  const scenario = EXAMPLES.find(s => s.id === scenarioId) ?? EXAMPLES[0];
  const runoff = useMemo(
    () => computeFullRunoff(scenario.candidates, scenario.ballots),
    [scenario],
  );

  return (
    <div className="help-page">
      <div className="help-top">
        <button type="button" className="btn btn-sm" onClick={onBack}>
          ← {hasReturnPoll ? "Back to poll" : "Back to home"}
        </button>
      </div>

      <section className="hero help-hero">
        <div className="outcome-kicker">How Runoff Works</div>
        <h1>Ranked-choice polls, explained.</h1>
        <p>
          How Instant-Runoff Voting turns preference rankings into a majority winner, how voter names
          distinguish new ballots from updates, and what the verification badges guarantee.
        </p>
      </section>

      {/* 1. Three-step overview */}
      <section className="help-steps">
        <div className="card step-card">
          <span className="step-num">1</span>
          <h3>Rank your choices</h3>
          <p>
            Order options from 1st choice down. You can rank all of them or stop after the ones you
            actually want.
          </p>
        </div>
        <div className="card step-card">
          <span className="step-num">2</span>
          <h3>Count active top picks</h3>
          <p>
            Every ballot gives <strong>1 vote</strong> to its highest-ranked choice still in the race.
            First option strictly over <strong>50% of active votes</strong> wins.
          </p>
        </div>
        <div className="card step-card">
          <span className="step-num">3</span>
          <h3>Eliminate &amp; transfer</h3>
          <p>
            If nobody has &gt;50%, the lowest-scoring choice is eliminated and its ballots immediately
            transfer to each voter&apos;s next active choice.
          </p>
        </div>
      </section>

      {/* 2. New voter vs updating a ballot */}
      <section className="card help-section">
        <h2>Different voters vs. updating a ballot</h2>
        <p className="help-lead">
          Runoff has <strong>no login or hidden device ID</strong>. Each ballot is keyed strictly by
          the <strong>exact trimmed name</strong> entered in the <em>Your Name</em> box.
        </p>

        <div className="compare-grid">
          <div className="compare-box compare-new">
            <div className="compare-title">
              <span className="pill pill-open">NEW BALLOT</span>
              <span>Different name</span>
            </div>
            <p>
              Typing a name that isn&apos;t in the Ballot Ledger yet (e.g. switching from{" "}
              <code>Alice</code> to <code>Bob</code>) creates a <strong>new voter&apos;s ballot</strong>{" "}
              and increases the ballot count by 1.
            </p>
            <p className="compare-note">
              <strong>Heads up:</strong> Names are <strong>case-sensitive</strong> —{" "}
              <code>Alice</code> and <code>alice</code> count as two different voters. The poll form
              warns you if a different-case match already exists.
            </p>
          </div>

          <div className="compare-box compare-update">
            <div className="compare-title">
              <span className="pill pill-sync">UPDATE IN PLACE</span>
              <span>Exact same name</span>
            </div>
            <p>
              Submitting again under a name already in the ledger (e.g. <code>Alice</code> again, even
              from another tab or phone) <strong>replaces that voter&apos;s ballot in place</strong>.
              Total ballots stay the same.
            </p>
            <p className="compare-note">
              Click any voter row in the <strong>Ballot Ledger</strong> to load and revise their
              ranking, or click <strong>Switch to new voter</strong> to cast a ballot for someone else
              on the same device.
            </p>
          </div>
        </div>

        <div className="trust-grid">
          <div className="trust-item">
            <strong>Vote Link</strong> (<code>#p=code</code>)
            <span>
              Share with everyone in your group. Anyone with this link can submit a new ballot or
              update a ballot by name (honor-system model, like When2meet).
            </span>
          </div>
          <div className="trust-item">
            <strong>Creator Link</strong> (<code>#p=code&amp;manage=…</code>)
            <span>
              Keep private. Includes a secret management token so only the creator can{" "}
              <strong>Close Poll</strong> (locking all ballots) or <strong>Reopen Poll</strong>.
            </span>
          </div>
        </div>
      </section>

      {/* 3. Live worked example */}
      <section className="card help-section">
        <div className="help-section-head">
          <div>
            <h2>Walkthrough: how rounds &amp; transfers work</h2>
            <p className="help-lead" style={{ marginBottom: 0 }}>
              Computed live by the exact same verified tally engine used in every poll.
            </p>
          </div>
          <div className="templates" style={{ marginBottom: 0 }}>
            {EXAMPLES.map(ex => (
              <button
                key={ex.id}
                type="button"
                className={`template-chip ${ex.id === scenario.id ? "active" : ""}`}
                onClick={() => setScenarioId(ex.id)}
              >
                {ex.label}
              </button>
            ))}
          </div>
        </div>

        <p className="example-summary">{scenario.summary}</p>

        <div className="example-grid">
          <div>
            <div className="example-subhead">Sample Ballots ({scenario.ballots.length})</div>
            <div className="ballot-ledger">
              {scenario.ballots.map(b => (
                <div key={b.voterId} className="ballot-row">
                  <strong>{b.voterId}</strong>
                  <span className="ballot-chain">{b.ranking.join(" → ")}</span>
                </div>
              ))}
            </div>
          </div>

          <div>
            <div className="example-subhead">Round-by-Round Tally</div>
            {runoff.rounds.map(r => {
              const need = majorityThreshold(r.activeVotes);
              const detail = analyzeRoundElimination(scenario.candidates, scenario.ballots, r);
              return (
                <div key={r.round} className="round-card example-round">
                  <div className="round-head">
                    <span className="round-title">Round {r.round}</span>
                    <span className="pill">
                      need {need} of {r.activeVotes} active
                      {r.exhausted > 0 ? ` · ${r.exhausted} exhausted` : ""}
                    </span>
                  </div>
                  <div className="example-counts">
                    {scenario.candidates.map(c => {
                      const out = r.eliminatedBefore.includes(c);
                      const isWin = r.outcome.tag === "winner" && r.outcome.candidate === c;
                      const isElim = r.outcome.tag === "eliminate" && r.outcome.candidate === c;
                      return (
                        <div
                          key={c}
                          className={`example-count-chip ${
                            isWin ? "is-win" : isElim ? "is-elim" : out ? "is-out" : ""
                          }`}
                        >
                          <span>{c}</span>
                          <strong>{out ? "out" : r.counts[c]}</strong>
                        </div>
                      );
                    })}
                  </div>
                  <div className="round-note">
                    {r.outcome.tag === "winner" ? (
                      <span>
                        <strong>{r.outcome.candidate}</strong> reaches {r.outcome.votes}/{r.activeVotes}{" "}
                        (&gt;50%) and wins.
                      </span>
                    ) : detail ? (
                      <div className="transfer-summary">
                        <span>
                          <strong>{detail.eliminatedCandidate}</strong> eliminated ({detail.eliminatedVotes}{" "}
                          vote{detail.eliminatedVotes === 1 ? "" : "s"}).
                        </span>
                        <div className="transfer-chips">
                          {detail.transfers.map(t => (
                            <span key={t.to} className="transfer-chip transfer-move">
                              +{t.voters.length} → {t.to} ({t.voters.join(", ")})
                            </span>
                          ))}
                          {detail.newlyExhausted.length > 0 && (
                            <span className="transfer-chip transfer-exhaust">
                              {detail.newlyExhausted.length} exhausted ({detail.newlyExhausted.join(", ")})
                            </span>
                          )}
                        </div>
                      </div>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="notice notice-info" style={{ marginTop: 14, marginBottom: 0 }}>
          <strong>Takeaway:</strong> {scenario.takeaway}
        </div>
      </section>

      {/* 4. Rules & Edge Cases */}
      <section className="card help-section">
        <h2>Edge cases &amp; rules</h2>
        <div className="faq-grid">
          <div className="faq-item">
            <h3>What is an &ldquo;exhausted&rdquo; ballot?</h3>
            <p>
              If you only rank a subset of choices and every choice on your ballot gets eliminated,
              your ballot has no remaining active preference. It becomes <strong>exhausted</strong>: it
              stops counting toward <code>active votes</code>, which also lowers the &gt;50% majority
              bar for the remaining choices.
            </p>
          </div>
          <div className="faq-item">
            <h3>What if two choices tie for last place?</h3>
            <p>
              If multiple active choices share the lowest vote count (and aren&apos;t all tied with
              everyone else), Runoff breaks the elimination tie deterministically by eliminating the{" "}
              <strong>earliest-listed choice</strong> in the poll&apos;s option order. Whenever this
              happens, the round card flags it explicitly.
            </p>
          </div>
          <div className="faq-item">
            <h3>When does a poll end in an Exact Tie?</h3>
            <p>
              If <em>every</em> remaining active choice has the exact same number of votes (for example
              2 vs. 2, or 1 vs. 1 vs. 1), elimination stops and the poll ends in an{" "}
              <strong>Exact Tie</strong> rather than picking an arbitrary loser.
            </p>
          </div>
          <div className="faq-item">
            <h3>Live Standing vs. Final Verified Result</h3>
            <p>
              While a poll is <strong>OPEN</strong>, the tally recalculates live as ballots arrive or
              change. Once the creator clicks <strong>Close Poll</strong>, late submissions and edits
              are rejected and the final tally locks (unless reopened).
            </p>
          </div>
        </div>
      </section>

      {/* 5. Formal verification plain-English summary */}
      <section className="card help-section">
        <h2>What the verification badge guarantees</h2>
        <p className="help-lead">
          Runoff&apos;s core tally logic (<code>src/tally.ts</code>) is proved in{" "}
          <strong>LemmaScript / Dafny</strong> for any number of voters and options, and its
          multi-voter protocol is exhaustively checked with <strong>Quint + TLC</strong>:
        </p>
        <ul className="verify-list">
          <li>
            <strong>Exact ballot conservation:</strong> In every round,{" "}
            <code>active votes + exhausted ballots = total ballots</code> — no ballot is ever
            dropped, duplicated, or invented during transfers.
          </li>
          <li>
            <strong>One voter, one ballot:</strong> Re-submitting under the same name always replaces
            that voter&apos;s entry without duplicating it.
          </li>
          <li>
            <strong>Strict majority soundness:</strong> A declared winner always holds strictly more
            than 50% of active votes, and every eliminated candidate always had the minimum vote count
            among active options.
          </li>
          <li>
            <strong>Closed-poll enforcement:</strong> Once closed, ballots are rejected by both the
            browser and the Durable Object server.
          </li>
        </ul>
      </section>
    </div>
  );
}
