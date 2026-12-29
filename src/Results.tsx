import { ChevronLeft, ChevronRight, ShieldCheck } from "lucide-react";
import type { FullRunoffResult, PollData } from "./engine.js";
import { RoundCard } from "./RoundVisuals.js";
import trophy from "./trophy.svg";
import ballot from "./ballot.svg";

interface ResultsProps {
  poll: PollData;
  runoff: FullRunoffResult;
  roundIndex: number;
  onSelect: (index: number) => void;
  showAll: boolean;
  onToggleAll: () => void;
  onAbout: () => void;
}

export default function Results({
  poll,
  runoff,
  roundIndex,
  onSelect,
  showAll,
  onToggleAll,
  onAbout,
}: ResultsProps) {
  const { rounds, finalOutcome: outcome } = runoff;
  const active = rounds[roundIndex];
  const closed = poll.status === "closed";
  const multiple = rounds.length > 1;
  const showAllRounds = multiple && showAll;

  return (
    <section className="results" aria-label="Results">
      <div className={`outcome-card ${outcome.tag}`} aria-live="polite">
        <div>
          <div className="outcome-kicker">{closed ? "Final result" : "Live result"}</div>
          {outcome.tag === "winner" ? (
            <>
              <h2 className="outcome-headline">{outcome.candidate}</h2>
              <p className="outcome-sub">
                {outcome.votes} of {outcome.activeVotes} active vote
                {outcome.activeVotes === 1 ? "" : "s"} (
                {Math.round((outcome.votes / outcome.activeVotes) * 100)}%) · Round&nbsp;
                {rounds.length}
              </p>
            </>
          ) : outcome.tag === "tie" ? (
            <>
              <h2 className="outcome-headline">Exact tie</h2>
              <p className="outcome-sub">
                {outcome.votes} vote{outcome.votes === 1 ? "" : "s"} each · Round&nbsp;
                {rounds.length}
              </p>
            </>
          ) : (
            <>
              <h2 className="outcome-headline">{closed ? "No ballots" : "Waiting for votes"}</h2>
              <p className="outcome-sub">
                {closed
                  ? "Voting closed before anyone voted."
                  : "The count starts with the first ballot."}
              </p>
            </>
          )}
        </div>
        <img src={outcome.tag === "winner" ? trophy : ballot} alt="" />
      </div>

      {active && (
        <>
          <div className="card count-card">
            <div className="card-head-row">
              <h2>Vote count</h2>
              {multiple && (
                <button
                  type="button"
                  className="link-btn"
                  aria-expanded={showAllRounds}
                  onClick={onToggleAll}
                >
                  {showAllRounds ? "Show one round" : "Show all rounds"}
                </button>
              )}
            </div>
            {multiple && (
              <div className="round-picker" role="group" aria-label="Counting rounds">
                <button
                  aria-label="Previous round"
                  disabled={roundIndex === 0}
                  onClick={() => onSelect(roundIndex - 1)}
                >
                  <ChevronLeft size={17} />
                </button>
                <div className="stepper-tabs">
                  {rounds.map((round, idx) => (
                    <button
                      key={round.round}
                      aria-pressed={roundIndex === idx}
                      className={`stepper-tab ${idx === roundIndex ? "is-active" : ""}`}
                      onClick={() => onSelect(idx)}
                    >
                      Round {round.round}
                    </button>
                  ))}
                </div>
                <button
                  aria-label="Next round"
                  disabled={roundIndex === rounds.length - 1}
                  onClick={() => onSelect(roundIndex + 1)}
                >
                  <ChevronRight size={17} />
                </button>
              </div>
            )}
            {rounds.map(
              (round, idx) =>
                (showAllRounds || idx === roundIndex) && (
                  <RoundCard
                    key={round.round}
                    candidates={poll.candidates}
                    ballots={poll.ballots}
                    voterLabels={poll.voterLabels}
                    round={round}
                    prevRound={rounds[idx - 1]}
                    isInspected={showAllRounds && idx === roundIndex}
                    onInspect={showAllRounds ? () => onSelect(idx) : undefined}
                  />
                ),
            )}
          </div>
          {poll.ballots.length > 0 && (
            <div className="proof-footer">
              <span>
                <ShieldCheck size={16} />
                {active.activeVotes} active + {active.exhausted} exhausted = {poll.ballots.length}{" "}
                total
              </span>
              <button className="link-btn" onClick={onAbout}>
                How we verify
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
