import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { BallotPillChain, BallotPillLegend, RoundCard } from "./RoundVisuals.js";
import { inspectBallotInRound, majorityThreshold, ordinal } from "./runoffExplain.js";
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

const MAX_CHOICES = 20;

const TEMPLATES = [
  {
    label: "Team dinner",
    question: "Where should we go for Friday dinner?",
    candidates: ["Ramen", "Tacos", "Sushi", "Wood-Fired Pizza"],
  },
  {
    label: "Workshop topic",
    question: "Which topic for next week's deep-dive?",
    candidates: ["Formal Methods", "CRDT Sync", "Distributed Queues", "Compiler Passes"],
  },
  {
    label: "Book club",
    question: "Next reading group book?",
    candidates: [
      "Designing Data-Intensive Apps",
      "Crafting Interpreters",
      "Types and Programming Languages",
    ],
  },
];

const INITIAL_OPTIONS = ["", "", ""];

function cleanChoices(rawOptions: string[]): string[] {
  const cleaned: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawOptions) {
    const c = raw.trim();
    if (c && !seen.has(c)) {
      seen.add(c);
      cleaned.push(c);
    }
  }
  return cleaned;
}

function parsePastedChoices(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map(line => line.trim().replace(/^(?:[-*•–—]|\d+[.)])\s+/, "").trim())
    .filter(Boolean);
}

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

  // Create form state
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState<string[]>(INITIAL_OPTIONS);
  const [requireEmail, setRequireEmail] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const questionInputRef = useRef<HTMLInputElement | null>(null);
  const optionInputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const pendingFocusOptionRef = useRef<number | null>(null);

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

  // Drag-and-drop state for ranking list
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);

  useEffect(() => {
    const onHash = () => setRoute(parseHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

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

  const cleanedChoices = useMemo(() => cleanChoices(options), [options]);
  const nonEmptyCount = useMemo(
    () => options.reduce((n, o) => n + (o.trim() ? 1 : 0), 0),
    [options],
  );
  const duplicateChoiceCount = nonEmptyCount - cleanedChoices.length;
  const canCreate = question.trim().length > 0 && cleanedChoices.length >= 2 && !creating;
  const hasDraftInput = question.trim().length > 0 || nonEmptyCount > 0;

  const submitCreatePoll = async () => {
    const q = question.trim();
    const cleaned = cleanChoices(options);
    if (!q || cleaned.length < 2) {
      setCreateError("Enter a question and at least 2 distinct choices.");
      return;
    }
    setCreateError(null);
    setCreating(true);
    try {
      const created = await createRemotePoll(q, cleaned, requireEmail ? "email" : "open");
      rememberPoll({
        code: created.code,
        question: created.poll.question,
        creatorToken: created.creatorToken,
        mode: "remote",
        openedAt: Date.now(),
      });
      setRecent(getSavedRecentPolls());
      setRanking([]);
      setQuestion("");
      setOptions(INITIAL_OPTIONS);
      navigateTo({ code: created.code, manage: created.creatorToken, local: false, view: null });
    } catch (err) {
      if (requireEmail) {
        setCreateError(
          err instanceof Error
            ? err.message
            : "Email-verified polls require the live server.",
        );
      } else {
        // Fallback gracefully to LocalPollStore when running without Worker backend
        const local = createLocalPoll(q, cleaned);
        setRanking([]);
        setQuestion("");
        setOptions(INITIAL_OPTIONS);
        navigateTo({ code: local.code, manage: local.creatorToken, local: true, view: null });
      }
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
      // Auto-append a fresh blank row as soon as the last row gets text
      if (idx === next.length - 1 && value.trim().length > 0 && next.length < MAX_CHOICES) {
        next.push("");
      }
      return next;
    });
  };

  const removeOption = (idx: number, focusPrev = false) => {
    setOptions(prev => {
      if (prev.length <= 2) {
        const next = [...prev];
        next[idx] = "";
        return next;
      }
      const next = prev.filter((_, i) => i !== idx);
      if (focusPrev) {
        pendingFocusOptionRef.current = Math.max(0, idx - 1);
      }
      return next;
    });
  };

  const handleOptionKeyDown = (idx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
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
        pendingFocusOptionRef.current = idx + 1;
        setOptions(prev => [...prev, ""]);
      } else if (val.length === 0 && canCreate) {
        void submitCreatePoll();
      }
      return;
    }
    if (e.key === "Backspace" && options[idx] === "" && idx > 0 && options.length > 2) {
      e.preventDefault();
      removeOption(idx, true);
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
    setCreateError(null);
    setOptions(prev => {
      const before = prev.slice(0, idx);
      const after = prev.slice(idx + 1).filter(s => s.trim().length > 0);
      const existing = new Set([...before, ...after].map(s => s.trim()).filter(Boolean));
      const inserted: string[] = [];
      for (const line of lines) {
        const clipped = line.slice(0, 80);
        if (!existing.has(clipped)) {
          existing.add(clipped);
          inserted.push(clipped);
        }
      }
      const merged = [...before, ...inserted, ...after].slice(0, MAX_CHOICES);
      while (merged.length < 2) merged.push("");
      if (merged.length < MAX_CHOICES && merged[merged.length - 1].trim().length > 0) {
        merged.push("");
      }
      pendingFocusOptionRef.current = Math.min(
        before.length + inserted.length,
        merged.length - 1,
      );
      return merged;
    });
  };

  const applyTemplate = (t: (typeof TEMPLATES)[number]) => {
    setCreateError(null);
    setQuestion(t.question);
    const next = [...t.candidates];
    if (next.length < MAX_CHOICES) next.push("");
    setOptions(next);
  };

  const clearCreateForm = () => {
    setCreateError(null);
    setQuestion("");
    setOptions(INITIAL_OPTIONS);
    questionInputRef.current?.focus();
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
          text: alreadyVoted
            ? `Updated your verified ballot (shown as ${shownAs}; total ballots unchanged).`
            : `Recorded verified ballot (shown as ${shownAs}).`,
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
        text: alreadyVoted
          ? `Updated ${who}'s ballot in place (total ballots unchanged).`
          : `Added new ballot for ${who}.`,
      });
    } else {
      setVoteFeedback({ kind: "error", text: result.error || "Ballot rejected — voting is closed." });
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
  const openHelp = () => navigateTo({ ...route, view: "help" });
  const openAbout = () => navigateTo({ ...route, view: "about" });
  const closeSubView = () => navigateTo({ ...route, view: null });

  return (
    <div className="page">
      <header className="header">
        <button
          className="brand-btn"
          onClick={() => navigateTo({ code: null, manage: null, local: false, view: null })}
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
          {route.code && poll && !route.view && (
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
            className={`btn btn-sm ${route.view === "help" ? "btn-primary" : "btn-ghost"}`}
            onClick={route.view === "help" ? closeSubView : openHelp}
          >
            {route.view === "help"
              ? route.code
                ? "← Back to Poll"
                : "← Back Home"
              : "? How it works"}
          </button>

          <button
            type="button"
            className={`btn btn-sm ${route.view === "about" ? "btn-primary" : "btn-ghost"}`}
            onClick={route.view === "about" ? closeSubView : openAbout}
          >
            {route.view === "about"
              ? route.code
                ? "← Back to Poll"
                : "← Back Home"
              : "About"}
          </button>
        </div>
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

      {/* ── Home: Create a Poll ── */}
      {!route.view && !route.code && (
        <main className="create-shell">
          <section className="hero hero-compact">
            <h1>Pick the option your group actually agrees on.</h1>
          </section>

          <section className="card create-card">
            <form onSubmit={handleCreate}>
              <div className="field">
                <div className="field-label-row">
                  <label htmlFor="poll-question">Question</label>
                  {hasDraftInput && (
                    <button
                      type="button"
                      className="link-btn link-muted"
                      onClick={clearCreateForm}
                    >
                      Clear
                    </button>
                  )}
                </div>
                <input
                  ref={questionInputRef}
                  id="poll-question"
                  className="text-input text-input-lg"
                  autoFocus
                  enterKeyHint="next"
                  maxLength={160}
                  value={question}
                  onChange={e => {
                    setQuestion(e.target.value);
                    setCreateError(null);
                  }}
                  onKeyDown={e => {
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                      e.preventDefault();
                      if (canCreate) void submitCreatePoll();
                    } else if (e.key === "Enter" || e.key === "ArrowDown") {
                      e.preventDefault();
                      optionInputRefs.current[0]?.focus();
                    }
                  }}
                  placeholder="Where should we go for Friday dinner?"
                />
              </div>

              <div className="field">
                <div className="field-label-row">
                  <label>Choices</label>
                  <span className="field-meta">
                    {cleanedChoices.length > 0
                      ? `${cleanedChoices.length} ready${
                          duplicateChoiceCount > 0
                            ? ` · ${duplicateChoiceCount} duplicate ignored`
                            : ""
                        }`
                      : "At least 2"}
                  </span>
                </div>
                <div className="option-stack">
                  {options.map((opt, idx) => {
                    const isTrailingBlank =
                      idx === options.length - 1 && opt === "" && options.length > 2;
                    const showRemove = options.length > 2 && !isTrailingBlank;
                    return (
                      <div key={idx} className="option-row">
                        <span className="option-idx" aria-hidden="true">
                          {idx + 1}
                        </span>
                        <input
                          ref={el => {
                            optionInputRefs.current[idx] = el;
                          }}
                          className="text-input"
                          enterKeyHint={isTrailingBlank && canCreate ? "done" : "next"}
                          maxLength={80}
                          value={opt}
                          placeholder={
                            isTrailingBlank ? "Add another choice…" : `Option ${idx + 1}`
                          }
                          onChange={e => updateOption(idx, e.target.value)}
                          onKeyDown={e => handleOptionKeyDown(idx, e)}
                          onPaste={e => handleOptionPaste(idx, e)}
                        />
                        {showRemove && (
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost option-remove"
                            aria-label={`Remove option ${idx + 1}`}
                            tabIndex={-1}
                            onClick={() => removeOption(idx)}
                          >
                            ×
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
                <p className="field-hint">
                  Press <code>Enter</code> for next · Paste a list to fill all
                </p>
              </div>

              <div className="field">
                <label>Who can vote</label>
                <div className="mode-seg" role="radiogroup" aria-label="Voting access mode">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={!requireEmail}
                    className={`mode-seg-btn ${!requireEmail ? "is-active" : ""}`}
                    onClick={() => {
                      setRequireEmail(false);
                      setCreateError(null);
                    }}
                  >
                    Open
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={requireEmail}
                    className={`mode-seg-btn ${requireEmail ? "is-active" : ""}`}
                    onClick={() => {
                      setRequireEmail(true);
                      setCreateError(null);
                    }}
                  >
                    Email verified
                  </button>
                </div>
                <p className="field-hint">
                  {requireEmail
                    ? "1 ballot per verified email (6-digit code), with an optional private display name."
                    : "Anyone with the link votes by name — no sign-in required."}
                </p>
              </div>

              {createError && <div className="notice notice-closed">{createError}</div>}

              <button
                type="submit"
                className="btn btn-primary btn-create"
                disabled={!canCreate}
              >
                {creating
                  ? "Creating poll…"
                  : cleanedChoices.length >= 2
                    ? `Create poll · ${cleanedChoices.length} choices`
                    : "Create poll"}
              </button>
            </form>
          </section>

          <div className="create-subbar">
            <span className="create-subbar-label">Try an example:</span>
            {TEMPLATES.map((t, i) => (
              <span key={t.label} className="create-subbar-item">
                {i > 0 && <span aria-hidden="true">·</span>}
                <button
                  type="button"
                  className="link-btn link-muted"
                  onClick={() => applyTemplate(t)}
                >
                  {t.label}
                </button>
              </span>
            ))}
            <span className="create-subbar-sep" aria-hidden="true">
              |
            </span>
            <button
              type="button"
              className="link-btn"
              onClick={() => void handleTryDemo()}
            >
              Launch 6-voter demo →
            </button>
          </div>

          {recent.length > 0 && (
            <section className="card recent-card">
              <h2>Recent Polls</h2>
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
                        view: null,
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
            </section>
          )}
        </main>
      )}

      {/* ── Live Poll Room ── */}
      {!route.view && route.code && !poll && (
        <section className="card" style={{ marginTop: 24 }}>
          {conn === "error" ? (
            <p style={{ margin: 0 }}>Poll not found. Check the share link or create a new poll.</p>
          ) : (
            <p style={{ margin: 0 }}>Connecting to poll #{route.code}…</p>
          )}
        </section>
      )}

      {!route.view && route.code && poll && runoff && (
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
                {isEmailPoll && (
                  <span
                    className="pill pill-open"
                    title="Voters confirm their email with a 6-digit code (1 ballot per verified email)"
                  >
                    Email Verified
                  </span>
                )}
                {route.local && (
                  <span className="pill pill-warn" title="Stored locally in this browser">
                    Local sandbox
                  </span>
                )}
              </div>
            </div>
          </section>

          {creatorToken && showShareGuide && poll.ballots.length === 0 && (
            <div className="share-bar">
              <div className="share-bar-url" title="Vote link to share with participants">
                <span className="share-bar-label">Share link</span>
                <code>
                  {window.location.host}
                  {window.location.pathname}#p={route.code}
                  {route.local ? "&mode=local" : ""}
                </code>
              </div>
              <div className="share-bar-actions">
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => void copyShareLink("vote")}
                >
                  {copiedWhich === "vote" ? "✓ Copied" : "Copy Vote Link"}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  title="Private link — lets you close or reopen voting later"
                  onClick={() => void copyShareLink("manage")}
                >
                  {copiedWhich === "manage" ? "✓ Copied" : "Copy Creator Link"}
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  aria-label="Dismiss share bar"
                  onClick={() => setShowShareGuide(false)}
                >
                  ×
                </button>
              </div>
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

                {isEmailPoll && !viewer && poll.status === "open" && (
                  <div className="otp-panel">
                    <div className="otp-panel-head">
                      <span className="pill pill-open">EMAIL VERIFICATION</span>
                      <span className="otp-panel-caption">1 ballot per verified email</span>
                    </div>

                    {!otpSentTo ? (
                      <form onSubmit={e => void handleSendOtp(e)} className="otp-form">
                        <label htmlFor="otp-email">Your Email Address</label>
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
                          {poll.status === "open" && (
                            <div className="mode-banner-sub">
                              {existingBallot
                                ? `Editing your saved ballot${hasUnsavedEdits ? " · unsaved changes" : " · matches saved ballot"}. Submitting replaces it in place.`
                                : `Ready to record ballot #${poll.ballots.length + 1} for ${viewer.email}.`}
                            </div>
                          )}
                        </div>

                        <div style={{ marginTop: 10 }}>
                          <label htmlFor="voter-display-name">Display Name (optional)</label>
                          <input
                            ref={nameInputRef}
                            id="voter-display-name"
                            className="text-input"
                            maxLength={64}
                            value={displayName}
                            disabled={poll.status === "closed"}
                            onChange={e => {
                              setDisplayName(e.target.value);
                              setVoteFeedback(null);
                            }}
                            placeholder={`Leave blank to show ${viewer.email}`}
                          />
                          <p className="field-hint">
                            Optional — if you enter a display name, your email stays hidden from
                            other voters in the ballot ledger.
                          </p>
                        </div>
                      </div>
                    )
                  ) : (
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
                        maxLength={64}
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
                  )}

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
                      disabled={
                        poll.status === "closed" ||
                        ranking.length === 0 ||
                        (isEmailPoll ? !viewer : !trimmedName)
                      }
                    >
                      {poll.status === "closed"
                        ? "Voting Closed"
                        : isEmailPoll
                          ? !viewer
                            ? "Verify Email Above to Submit"
                            : hasVoted
                              ? "Update Your Ballot"
                              : "Submit Verified Ballot"
                          : hasVoted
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
                  <div className="ledger-head-left">
                    <h2>Ballot Ledger ({poll.ballots.length})</h2>
                    {activeRound && roundCount > 1 && (
                      <span className="pill pill-sync">Round {activeRound.round} view</span>
                    )}
                  </div>
                  {poll.ballots.length > 0 && poll.status === "open" && (
                    <span className="recent-meta">
                      {isEmailPoll ? "1 verified ballot per email" : "Click a voter to edit"}
                    </span>
                  )}
                </div>
                {poll.ballots.length === 0 ? (
                  <p style={{ margin: 0, fontSize: 13.5, color: "var(--ink-muted)" }}>
                    No ballots yet. Share the Vote Link or cast the first ballot above!
                  </p>
                ) : (
                  <>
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
                        const isEditing = existingBallot?.voterId === b.voterId;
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
                  </>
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

              {poll.ballots.length > 0 && activeRound && (
                <>
                  {roundCount > 1 && (
                    <div className="stepper-box">
                      <div className="stepper-box-head">
                        <span className="stepper-hint">
                          Automatic counting rounds — everyone votes once; step through to watch
                          ballots shift on the left
                        </span>
                        <button
                          type="button"
                          className="link-btn"
                          onClick={() => setShowAllRounds(v => !v)}
                        >
                          {showAllRounds ? "Step one round" : `Show all ${roundCount} rounds`}
                        </button>
                      </div>
                      <div className="stepper-bar" style={{ marginBottom: 0 }}>
                        <div className="stepper-tabs" role="tablist" aria-label="Counting rounds">
                          {runoff.rounds.map((r, idx) => (
                            <button
                              key={r.round}
                              type="button"
                              role="tab"
                              aria-selected={idx === activeRoundIdx}
                              className={`stepper-tab ${idx === activeRoundIdx ? "is-active" : ""}`}
                              onClick={() => setInspectedRoundIdx(idx)}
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
                            disabled={activeRoundIdx === 0}
                            onClick={() => setInspectedRoundIdx(Math.max(0, activeRoundIdx - 1))}
                          >
                            ← Prev
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={activeRoundIdx >= roundCount - 1}
                            onClick={() =>
                              setInspectedRoundIdx(Math.min(roundCount - 1, activeRoundIdx + 1))
                            }
                          >
                            Next →
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {showAllRounds ? (
                    runoff.rounds.map((r, idx) => (
                      <RoundCard
                        key={r.round}
                        candidates={poll.candidates}
                        ballots={poll.ballots}
                        voterLabels={poll.voterLabels}
                        round={r}
                        prevRound={idx > 0 ? runoff.rounds[idx - 1] : undefined}
                        isInspected={roundCount > 1 && idx === activeRoundIdx}
                        onInspect={roundCount > 1 ? () => setInspectedRoundIdx(idx) : undefined}
                      />
                    ))
                  ) : (
                    <RoundCard
                      candidates={poll.candidates}
                      ballots={poll.ballots}
                      voterLabels={poll.voterLabels}
                      round={activeRound}
                      prevRound={prevActiveRound}
                    />
                  )}
                </>
              )}

              <div className="proof-footer">
                <span>
                  <span className="proof-ok">✓ ballotConservation</span> (
                  {runoff.rounds.at(-1)?.activeVotes ?? 0} active +{" "}
                  {runoff.rounds.at(-1)?.exhausted ?? 0} exhausted = {poll.ballots.length})
                </span>
                <button type="button" className="link-btn" onClick={openAbout}>
                  Dafny 53 VCs · Quint + TLC →
                </button>
              </div>
            </div>
          </div>
        </>
      )}

      <footer className="site-footer">
        <span>
          Runoff · built with{" "}
          <a href="https://lemmascript.org" target="_blank" rel="noopener noreferrer">
            LemmaScript
          </a>
          ,{" "}
          <a
            href="https://github.com/midspiral/lemmascript-quint"
            target="_blank"
            rel="noopener noreferrer"
          >
            lemmascript-quint
          </a>
          , and{" "}
          <a href="https://quint-lang.org/" target="_blank" rel="noopener noreferrer">
            Quint
          </a>
        </span>
        <span className="site-footer-links">
          <button type="button" className="link-btn" onClick={openAbout}>
            About
          </button>
          <span aria-hidden="true">·</span>
          <a
            href="https://github.com/midspiral/runoff-lemmascript"
            target="_blank"
            rel="noopener noreferrer"
          >
            Source
          </a>
        </span>
      </footer>
    </div>
  );
}
