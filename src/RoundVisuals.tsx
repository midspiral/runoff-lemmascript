import type { RunoffRoundSnapshot } from "./engine.js";
import {
  analyzeRoundElimination,
  getRoundAttribution,
  majorityThreshold,
  ordinal,
  type BallotRoundView,
} from "./runoffExplain.js";
import type { Ballot } from "./tally.js";

const MAX_VOTER_CHIPS = 12;

export function ChoiceBadge({ index }: { index: number }) {
  return (
    <span aria-hidden="true" className="choice-badge" data-color={index % 4}>
      {String.fromCharCode(65 + index)}
    </span>
  );
}

export function BallotPillLegend() {
  return (
    <div className="pill-legend" aria-label="Ballot pill legend">
      <span className="legend-item">
        <span className="bp bp-active">1st</span> Counting now
      </span>
      <span className="legend-item">
        <span className="bp bp-backup">2nd</span> Backup
      </span>
      <span className="legend-item">
        <span className="bp bp-eliminated">Out</span> Crossed out
      </span>
    </div>
  );
}

export function BallotPillChain({ view }: { view: BallotRoundView }) {
  return (
    <div className="bp-chain">
      {view.pills.map((p, idx) => (
        <span key={p.choice} className="bp-step">
          {idx > 0 && (
            <span className="bp-arrow" aria-hidden="true">
              →
            </span>
          )}
          <span
            className={`bp bp-${p.state}`}
            title={
              p.state === "eliminated"
                ? `${p.choice} (${ordinal(p.rank)} choice) was already eliminated`
                : p.state === "backup"
                  ? `${p.choice} (${ordinal(p.rank)} choice) — waiting in reserve`
                  : p.state === "active-win"
                    ? `${p.choice} (${ordinal(p.rank)} choice) — counting toward winner`
                    : p.state === "active-elim"
                      ? `${p.choice} (${ordinal(p.rank)} choice) — eliminated at the end of this round`
                      : `${p.choice} (${ordinal(p.rank)} choice) — counting now`
            }
          >
            {p.choice}
          </span>
        </span>
      ))}
    </div>
  );
}

interface RoundCardProps {
  candidates: string[];
  ballots: Ballot[];
  voterLabels?: Record<string, string>;
  round: RunoffRoundSnapshot;
  prevRound?: RunoffRoundSnapshot;
  isInspected?: boolean;
  onInspect?: () => void;
}

export function RoundCard({
  candidates,
  ballots,
  voterLabels,
  round,
  prevRound,
  isInspected = false,
  onInspect,
}: RoundCardProps) {
  const labelOf = (voterId: string) => voterLabels?.[voterId]?.trim() || voterId;
  const need = majorityThreshold(round.activeVotes);
  const elimDetail = analyzeRoundElimination(candidates, ballots, round);
  const attribution = getRoundAttribution(candidates, ballots, round, prevRound);
  const tiedOthers =
    elimDetail && elimDetail.tiedForLowest.length > 1
      ? elimDetail.tiedForLowest.filter(c => c !== elimDetail.eliminatedCandidate)
      : [];

  return (
    <section
      className={`round-card ${isInspected ? "is-inspected" : ""} ${
        onInspect ? "is-clickable" : ""
      }`}
      onClick={onInspect}
    >
      {ballots.length > 0 && (
        <div className="round-head">
          <div>
            {onInspect ? (
              <button className="round-title" aria-pressed={isInspected}>
                Round {round.round}
              </button>
            ) : (
              <span className="round-title">Round {round.round}</span>
            )}
            <span className="round-sub"> · {need} to win</span>
          </div>
          <span className="pill">
            {round.activeVotes} active
            {round.exhausted > 0 ? ` · ${round.exhausted} exhausted` : ""}
          </span>
        </div>
      )}

      {candidates.map((c, idx) => {
        const alreadyOut = round.eliminatedBefore.includes(c);
        const votes = round.counts[c] ?? 0;
        const pct = round.activeVotes > 0 ? Math.round((votes / round.activeVotes) * 100) : 0;
        const isWinner = round.outcome.tag === "winner" && round.outcome.candidate === c;
        const isElimNow = round.outcome.tag === "eliminate" && round.outcome.candidate === c;
        const voters = attribution.byCandidate[c] ?? [];
        const visibleVoters = voters.slice(0, MAX_VOTER_CHIPS);
        const hiddenCount = voters.length - visibleVoters.length;

        return (
          <div key={c} className={`bar-row ${alreadyOut ? "eliminated" : ""}`}>
            <div className="bar-label">
              <span className="bar-choice">
                <ChoiceBadge index={idx} />
                <strong>{c}</strong> {isWinner && <span className="pill pill-open">Winner</span>}
                {isElimNow && <span className="pill pill-closed">Eliminated</span>}
                {alreadyOut && <span className="recent-meta">Out</span>}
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
                title="A choice needs more than 50% of active votes to win"
              />
            </div>
            {!alreadyOut && voters.length > 0 && (
              <div className="voter-chips">
                {visibleVoters.map(v => {
                  const name = labelOf(v.voterId);
                  return (
                    <span
                      key={v.voterId}
                      className={`voter-chip ${v.arrivedThisRound ? "is-new-transfer" : ""}`}
                      title={
                        v.arrivedThisRound
                          ? `${name}'s vote just transferred here (${ordinal(v.rankIndex)} choice)`
                          : v.transferred
                            ? `${name}'s ${ordinal(v.rankIndex)} choice`
                            : `${name}'s 1st choice`
                      }
                    >
                      {name}
                      {v.transferred && (
                        <span className="voter-chip-rank">
                          {v.arrivedThisRound
                            ? ` ↳${ordinal(v.rankIndex)}`
                            : ` (${ordinal(v.rankIndex)})`}
                        </span>
                      )}
                    </span>
                  );
                })}
                {hiddenCount > 0 && <span className="voter-chip">+{hiddenCount} more</span>}
              </div>
            )}
          </div>
        );
      })}

      {attribution.exhausted.length > 0 && (
        <div className="exhausted-strip">
          <span className="exhausted-label">Exhausted ballots</span>
          <div className="voter-chips">
            {attribution.exhausted.slice(0, MAX_VOTER_CHIPS).map(e => (
              <span
                key={e.voterId}
                className={`voter-chip voter-chip-exhaust ${
                  e.exhaustedThisRound ? "is-just-exhausted" : ""
                }`}
              >
                {labelOf(e.voterId)}
                {e.exhaustedThisRound ? " (new)" : ""}
              </span>
            ))}
            {attribution.exhausted.length > MAX_VOTER_CHIPS && (
              <span className="voter-chip voter-chip-exhaust">
                +{attribution.exhausted.length - MAX_VOTER_CHIPS} more
              </span>
            )}
          </div>
        </div>
      )}

      <div className="round-note">
        <div className="round-note-main">
          {round.outcome.tag === "eliminate" && elimDetail ? (
            <>
              <span>
                {elimDetail.eliminatedVotes === 0 ? (
                  <>
                    No majority yet — <strong>{elimDetail.eliminatedCandidate}</strong> has 0 votes
                    and is dropped before recounting.
                  </>
                ) : (
                  <>
                    No majority — <strong>{elimDetail.eliminatedCandidate}</strong> (
                    {elimDetail.eliminatedVotes} vote
                    {elimDetail.eliminatedVotes === 1 ? "" : "s"}) is eliminated.
                  </>
                )}
                {tiedOthers.length > 0 && (
                  <>
                    {" "}
                    <span className="tie-break-note">
                      The tie with {tiedOthers.join(", ")} goes against the first option listed.
                    </span>
                  </>
                )}
              </span>
              {(elimDetail.transfers.length > 0 || elimDetail.newlyExhausted.length > 0) && (
                <div className="transfer-chips">
                  {elimDetail.transfers.map(t => (
                    <span key={t.to} className="transfer-chip transfer-move">
                      Next round · +{t.voters.length} → {t.to} ({t.voters.map(labelOf).join(", ")})
                    </span>
                  ))}
                  {elimDetail.newlyExhausted.length > 0 && (
                    <span className="transfer-chip transfer-exhaust">
                      Next round · {elimDetail.newlyExhausted.length} exhausted (
                      {elimDetail.newlyExhausted.map(labelOf).join(", ")})
                    </span>
                  )}
                </div>
              )}
            </>
          ) : round.outcome.tag === "winner" ? (
            <span>
              <strong>{round.outcome.candidate}</strong> has more than half of the active votes.
              Counting stops here.
            </span>
          ) : round.outcome.tag === "tie" ? (
            <span>
              All remaining active choices tied at {round.outcome.votes} vote
              {round.outcome.votes === 1 ? "" : "s"} each — counting stops.
            </span>
          ) : (
            <span>Each ballot counts for its highest remaining choice. A majority wins.</span>
          )}
        </div>
        {ballots.length > 0 && (
          <span className="proof-ok" title="active votes + exhausted = total ballots">
            {round.conserved ? "✓ All ballots counted" : "Count mismatch"}
          </span>
        )}
      </div>
    </section>
  );
}
