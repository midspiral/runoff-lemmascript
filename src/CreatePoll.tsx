import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  Check,
  ClipboardList,
  LayoutGrid,
  Link2,
  MailCheck,
  Plus,
  Presentation,
  Utensils,
  X,
} from "lucide-react";
import { ChoiceBadge } from "./RoundVisuals.js";
import Dropdown from "./Dropdown.js";
import ballotArt from "./ballot.svg";

const MAX_CHOICES = 20;
const MAX_CHOICE_LENGTH = 80;

const TEMPLATES = [
  {
    label: "Team dinner",
    Icon: Utensils,
    question: "Where should we go for Friday dinner?",
    candidates: ["Ramen", "Tacos", "Sushi", "Wood-Fired Pizza"],
  },
  {
    label: "Workshop topic",
    Icon: Presentation,
    question: "Which topic for next week's deep-dive?",
    candidates: ["Formal Methods", "CRDT Sync", "Distributed Queues", "Compiler Passes"],
  },
  {
    label: "Book club",
    Icon: BookOpen,
    question: "Next reading group book?",
    candidates: [
      "Designing Data-Intensive Apps",
      "Crafting Interpreters",
      "Types and Programming Languages",
    ],
  },
];

const INITIAL_OPTIONS = ["", "", ""];

function listWarning(choices: string[]) {
  if (choices.length > MAX_CHOICES) return `Use at most ${MAX_CHOICES} choices.`;
  if (choices.some(choice => choice.length > MAX_CHOICE_LENGTH)) {
    return `Use at most ${MAX_CHOICE_LENGTH} characters per choice.`;
  }
  return null;
}

function parsePastedChoices(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map(line =>
      line
        .trim()
        .replace(/^(?:[-*•–—]|\d+[.)])\s+/, "")
        .trim(),
    )
    .filter(Boolean);
}

interface CreatePollProps {
  onCreate: (question: string, candidates: string[], requireEmail: boolean) => Promise<void>;
}

export default function CreatePoll({ onCreate }: CreatePollProps) {
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState<string[]>(INITIAL_OPTIONS);
  const [requireEmail, setRequireEmail] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const questionInputRef = useRef<HTMLInputElement | null>(null);
  const optionInputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const pasteDialog = useRef<HTMLDialogElement>(null);
  const [list, setList] = useState("");
  const lines = parsePastedChoices(list);
  const listError = listWarning(lines);
  const pendingFocusOptionRef = useRef<number | null>(null);

  useEffect(() => {
    const idx = pendingFocusOptionRef.current;
    if (idx !== null) {
      pendingFocusOptionRef.current = null;
      const el = optionInputRefs.current[idx];
      if (el) {
        el.focus();
        const len = el.value.length;
        el.setSelectionRange(len, len);
      }
    }
  }, [options]);

  const filledChoices = options.map(option => option.trim()).filter(Boolean);
  const cleanedChoices = [...new Set(filledChoices)];
  const duplicateChoiceCount = filledChoices.length - cleanedChoices.length;
  const canCreate = question.trim().length > 0 && cleanedChoices.length >= 2 && !creating;
  const hasDraftInput = question.trim().length > 0 || filledChoices.length > 0 || requireEmail;

  const submitCreatePoll = async () => {
    if (creating) return;
    const q = question.trim();
    if (!canCreate) {
      setCreateError(q ? "Add at least two different choices." : "Enter a question for your poll.");
      if (!q) questionInputRef.current?.focus();
      else
        optionInputRefs.current[
          Math.max(
            0,
            options.findIndex(option => !option.trim()),
          )
        ]?.focus();
      return;
    }
    setCreateError(null);
    setCreating(true);
    try {
      await onCreate(q, cleanedChoices, requireEmail);
      setQuestion("");
      setOptions(INITIAL_OPTIONS);
      setRequireEmail(false);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Could not create poll.");
    } finally {
      setCreating(false);
    }
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    void submitCreatePoll();
  };

  const updateOption = (idx: number, value: string) => {
    setCreateError(null);
    setOptions(prev => {
      const next = [...prev];
      next[idx] = value;
      return next;
    });
  };

  const addOption = () => {
    pendingFocusOptionRef.current = options.length;
    setOptions([...options, ""]);
  };

  const removeOption = (idx: number) => {
    setCreateError(null);
    pendingFocusOptionRef.current = Math.max(0, idx - 1);
    setOptions(options.filter((_, i) => i !== idx));
  };

  const handleOptionKeyDown = (idx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      if (canCreate) void submitCreatePoll();
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const val = options[idx].trim();
      if (idx < options.length - 1) {
        optionInputRefs.current[idx + 1]?.focus();
      } else if (val.length > 0 && options.length < MAX_CHOICES) {
        addOption();
      } else if (canCreate) {
        void submitCreatePoll();
      }
      return;
    }
    if (e.key === "Backspace" && options[idx] === "" && idx > 0 && options.length > 2) {
      e.preventDefault();
      removeOption(idx);
      return;
    }
    if (e.key === "ArrowDown" && idx < options.length - 1) {
      e.preventDefault();
      optionInputRefs.current[idx + 1]?.focus();
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (idx > 0) {
        optionInputRefs.current[idx - 1]?.focus();
      } else {
        questionInputRef.current?.focus();
      }
    }
  };

  const handleOptionPaste = (idx: number, e: React.ClipboardEvent<HTMLInputElement>) => {
    const raw = e.clipboardData.getData("text");
    if (!raw.includes("\n")) return;
    const lines = parsePastedChoices(raw);
    if (lines.length <= 1) return;
    e.preventDefault();
    const before = options.slice(0, idx).filter(choice => choice.trim());
    const after = options.slice(idx + 1).filter(choice => choice.trim());
    const merged = [...before, ...lines, ...after];
    if (listWarning(merged)) {
      // Let the creator edit the full list instead of silently truncating a paste.
      setList(merged.join("\n"));
      pasteDialog.current?.showModal();
      return;
    }
    setCreateError(null);
    pendingFocusOptionRef.current = before.length + lines.length - 1;
    setOptions(merged);
  };

  const applyTemplate = (t: (typeof TEMPLATES)[number]) => {
    setCreateError(null);
    setQuestion(t.question);
    setOptions([...t.candidates]);
    questionInputRef.current?.focus();
  };

  const clearCreateForm = () => {
    setCreateError(null);
    setQuestion("");
    setOptions(INITIAL_OPTIONS);
    setRequireEmail(false);
    questionInputRef.current?.focus();
  };

  return (
    <main className="create-shell">
      <section className="intro">
        <h1>
          Decide{" "}
          <em>
            together.
            <svg aria-hidden="true" viewBox="0 0 320 18" preserveAspectRatio="none">
              <path d="M2 14C64 2 225-5 306 6q28 5-2 6C205 7 103 9 4 17Q-3 18 2 14Z" />
            </svg>
          </em>
        </h1>
        <p>Share a ranked-choice poll with your group and follow the results round by round.</p>
        <img className="ballot-art" src={ballotArt} width="468" height="324" alt="" />
      </section>

      <section className="card create-card" aria-labelledby="create-title">
        <div className="create-head">
          <h2 id="create-title">Create a poll</h2>
          <Dropdown label="Templates" icon={<LayoutGrid size={16} />} className="template-menu">
            {TEMPLATES.map(template => (
              <button type="button" key={template.label} onClick={() => applyTemplate(template)}>
                <template.Icon size={17} /> {template.label}
              </button>
            ))}
          </Dropdown>
        </div>

        <form onSubmit={handleCreate}>
          <div className="field">
            <div className="field-label-row">
              <label htmlFor="poll-question">Question</label>
              {hasDraftInput && (
                <button type="button" className="link-btn link-muted" onClick={clearCreateForm}>
                  Clear poll
                </button>
              )}
            </div>
            <input
              ref={questionInputRef}
              id="poll-question"
              className="text-input"
              enterKeyHint="next"
              maxLength={160}
              value={question}
              onChange={e => {
                setQuestion(e.target.value);
                setCreateError(null);
              }}
              onKeyDown={e => {
                if (e.nativeEvent.isComposing) return;
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  if (canCreate) void submitCreatePoll();
                } else if (e.key === "Enter" || e.key === "ArrowDown") {
                  e.preventDefault();
                  optionInputRefs.current[0]?.focus();
                }
              }}
              placeholder="Where should we go for dinner?"
            />
          </div>

          <div className="field">
            <div className="field-label-row">
              <label htmlFor="choice-0">
                Choices <span className="field-meta">At least 2</span>
              </label>
              <button
                type="button"
                className="link-btn paste-list"
                onClick={() => {
                  setList(cleanedChoices.length ? cleanedChoices.join("\n") + "\n" : "");
                  pasteDialog.current?.showModal();
                }}
              >
                <ClipboardList size={15} /> Paste list
              </button>
            </div>
            <div className="option-stack">
              {options.map((option, idx) => (
                <div key={idx} className="option-row">
                  <ChoiceBadge index={idx} />
                  <input
                    id={`choice-${idx}`}
                    aria-label={`Choice ${idx + 1}`}
                    ref={el => {
                      optionInputRefs.current[idx] = el;
                    }}
                    className="text-input"
                    enterKeyHint={
                      idx === options.length - 1 &&
                      (!option || options.length === MAX_CHOICES) &&
                      canCreate
                        ? "done"
                        : "next"
                    }
                    maxLength={MAX_CHOICE_LENGTH}
                    value={option}
                    placeholder={`Choice ${idx + 1}`}
                    onChange={e => updateOption(idx, e.target.value)}
                    onKeyDown={e => handleOptionKeyDown(idx, e)}
                    onPaste={e => handleOptionPaste(idx, e)}
                  />
                  {options.length > 2 && (
                    <button
                      type="button"
                      className="option-remove"
                      aria-label={`Remove choice ${idx + 1}`}
                      onClick={() => removeOption(idx)}
                    >
                      <X size={16} />
                    </button>
                  )}
                </div>
              ))}
            </div>
            <div className="choice-actions">
              {options.length < MAX_CHOICES ? (
                <button type="button" className="link-btn add-choice" onClick={addOption}>
                  <Plus size={17} /> Add choice
                </button>
              ) : (
                <span>20 choices maximum</span>
              )}
              {duplicateChoiceCount > 0 && <span role="status">Duplicates count once</span>}
            </div>
          </div>

          <fieldset className="field access">
            <legend>Who can vote?</legend>
            <div className="access-options">
              {[false, true].map(email => (
                <label key={String(email)}>
                  <input
                    type="radio"
                    name="access"
                    checked={requireEmail === email}
                    onChange={() => {
                      setRequireEmail(email);
                      setCreateError(null);
                    }}
                  />
                  {email ? <MailCheck size={18} /> : <Link2 size={18} />}
                  {email ? "Verified email" : "Anyone with the link"}
                </label>
              ))}
            </div>
            <p className="field-hint">
              {requireEmail
                ? "One ballot per email, verified with a six-digit code."
                : "Voters enter a name. No sign-in required."}
            </p>
          </fieldset>

          {createError && (
            <div role="alert" className="notice notice-closed">
              {createError}
            </div>
          )}

          <button type="submit" className="btn btn-primary btn-create" disabled={creating}>
            {creating ? "Creating poll…" : "Create poll"} <ArrowRight size={20} />
          </button>
        </form>

        <dialog ref={pasteDialog} className="card paste-dialog" aria-labelledby="paste-title">
          <form
            onSubmit={e => {
              e.preventDefault();
              if (!lines.length || listError) return;
              pasteDialog.current?.close();
              setCreateError(null);
              pendingFocusOptionRef.current = Math.max(1, lines.length - 1);
              setOptions(lines.length === 1 ? [...lines, ""] : lines);
            }}
          >
            <h2 id="paste-title">Paste choices</h2>
            <label htmlFor="choice-list">Enter one choice per line, up to 20 choices.</label>
            <textarea
              id="choice-list"
              className="text-input"
              rows={7}
              value={list}
              onChange={event => setList(event.target.value)}
              placeholder={"Ramen\nTacos\nSushi"}
            />
            {listError && <p role="alert">{listError}</p>}
            <div className="inline-actions">
              <button className="btn" type="button" onClick={() => pasteDialog.current?.close()}>
                Cancel
              </button>
              <button className="btn btn-primary" disabled={!lines.length || !!listError}>
                <Check size={16} /> Use list
              </button>
            </div>
          </form>
        </dialog>
      </section>
    </main>
  );
}
