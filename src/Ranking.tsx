import { useState } from "react";
import { ArrowDown, ArrowUp, GripVertical, Plus, X } from "lucide-react";
import { ChoiceBadge } from "./RoundVisuals.js";
import { ordinal } from "./runoffExplain.js";

interface RankingProps {
  candidates: string[];
  ranking: string[];
  onChange: (next: string[]) => void;
}

export default function Ranking({ candidates, ranking, onChange }: RankingProps) {
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);
  const unranked = candidates.filter(c => !ranking.includes(c));

  const moveRank = (from: number, to: number) => {
    if (from === to || to < 0 || to >= ranking.length) return;
    const next = [...ranking];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    onChange(next);
  };

  const endDrag = () => {
    setDragIdx(null);
    setDragOverIdx(null);
  };

  return (
    <div className="field ranking">
      <div className="field-label-row">
        <strong>Rank your choices</strong>
        <div className="inline-actions">
          {unranked.length > 0 && (
            <button
              type="button"
              className="link-btn"
              onClick={() => onChange([...ranking, ...unranked])}
            >
              {ranking.length ? "Add remaining" : "Rank all"}
            </button>
          )}
          {ranking.length > 0 && (
            <button type="button" className="link-btn link-muted" onClick={() => onChange([])}>
              Clear
            </button>
          )}
        </div>
      </div>
      <p className="field-hint">
        {ranking.length
          ? "Drag or use the arrows to change your order."
          : "Pick your favorite first. Rank as many as you like."}
      </p>
      {ranking.length > 0 && (
        <ol className="rank-list" aria-label="Your ranking">
          {ranking.map((cand, idx) => (
            <li
              key={cand}
              className={`rank-item ${dragIdx === idx ? "is-dragging" : ""} ${
                dragOverIdx === idx && dragIdx !== idx ? "is-drag-over" : ""
              }`}
              draggable
              onDragStart={event => {
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("text/plain", cand);
                setDragIdx(idx);
              }}
              onDragOver={event => {
                event.preventDefault();
                setDragOverIdx(idx);
              }}
              onDragLeave={() => {
                if (dragOverIdx === idx) setDragOverIdx(null);
              }}
              onDrop={event => {
                event.preventDefault();
                if (dragIdx !== null) moveRank(dragIdx, idx);
                endDrag();
              }}
              onDragEnd={endDrag}
            >
              <div className="rank-left">
                <GripVertical size={16} className="drag-handle" />
                <span className="rank-num">{ordinal(idx + 1)}</span>
                <span>{cand}</span>
              </div>
              <div className="rank-controls">
                <button
                  type="button"
                  aria-label={`Move ${cand} up`}
                  disabled={idx === 0}
                  onClick={() => moveRank(idx, idx - 1)}
                >
                  <ArrowUp size={16} />
                </button>
                <button
                  type="button"
                  aria-label={`Move ${cand} down`}
                  disabled={idx === ranking.length - 1}
                  onClick={() => moveRank(idx, idx + 1)}
                >
                  <ArrowDown size={16} />
                </button>
                <button
                  type="button"
                  aria-label={`Remove ${cand}`}
                  onClick={() => onChange(ranking.filter(c => c !== cand))}
                >
                  <X size={16} />
                </button>
              </div>
            </li>
          ))}
        </ol>
      )}
      {unranked.length > 0 && (
        <>
          {ranking.length > 0 && (
            <p className="pool-caption">Add a {ordinal(ranking.length + 1)} choice</p>
          )}
          <div className="unranked-pool">
            {unranked.map(cand => (
              <button
                key={cand}
                type="button"
                className="pool-choice"
                onClick={() => onChange([...ranking, cand])}
              >
                <ChoiceBadge index={candidates.indexOf(cand)} />
                {cand}
                <Plus size={18} />
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
