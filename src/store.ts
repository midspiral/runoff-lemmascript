/**
 * Unified PollStore transport seam for Runoff.
 *
 * Mirrors Quorum's clean separation: the React UI talks ONLY to `PollStore`,
 * backed either by `RemotePollStore` (Cloudflare Worker + Durable Object over
 * WebSockets for real multi-user shared polls) or `LocalPollStore` (fallback
 * for standalone offline/dev usage).
 */

import { applyPollOp, type PollData, type PollOp } from "./engine.js";

export type ConnectionState = "local" | "connecting" | "synced" | "offline" | "error";

export interface ViewerInfo {
  email: string;
  opaqueId: string;
  displayName: string;
}

export interface AuthSessionInfo {
  email: string | null;
  mode: "email" | "development" | "unconfigured";
}

export interface VoteResult {
  accepted: boolean;
  error?: string;
}

export interface PollStore {
  getSnapshot(): PollData | null;
  getViewer(): ViewerInfo | null;
  getConnection(): ConnectionState;
  subscribe(listener: () => void): () => void;
  refresh(): Promise<void>;
  submitVote(voterId: string, ranking: string[], displayName?: string): Promise<VoteResult>;
  closePoll(creatorToken: string): Promise<boolean>;
  reopenPoll(creatorToken: string): Promise<boolean>;
  stop(): void;
}

export interface SavedPollMeta {
  code: string;
  question: string;
  creatorToken?: string;
  mode: "remote" | "local";
  openedAt: number;
}

const RECENT_KEY = "runoff:recent-polls";
const LOCAL_PREFIX = "runoff:poll:";
const VOTER_PREFIX = "runoff:voter:";

export function shortCode(): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  const bytes = new Uint8Array(7);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => alphabet[b % alphabet.length]).join("");
}

export function secretToken(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}

export function getSavedRecentPolls(): SavedPollMeta[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SavedPollMeta[];
    return Array.isArray(parsed) ? parsed.sort((a, b) => b.openedAt - a.openedAt) : [];
  } catch {
    return [];
  }
}

export function rememberPoll(meta: SavedPollMeta): void {
  try {
    const existingList = getSavedRecentPolls();
    const prev = existingList.find(p => p.code === meta.code);
    const merged: SavedPollMeta = {
      ...meta,
      creatorToken: meta.creatorToken ?? prev?.creatorToken,
    };
    const list = existingList.filter(p => p.code !== meta.code);
    list.unshift(merged);
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 20)));
  } catch {
    // ignore storage quota errors
  }
}

export function getSavedVoterName(code: string): string {
  try {
    return localStorage.getItem(VOTER_PREFIX + code) || "";
  } catch {
    return "";
  }
}

export function saveVoterName(code: string, name: string): void {
  try {
    localStorage.setItem(VOTER_PREFIX + code, name);
  } catch {
    // ignore
  }
}

export function createLocalPoll(
  question: string,
  candidates: string[],
): { code: string; creatorToken: string; poll: PollData } {
  const code = shortCode();
  const creatorToken = secretToken();
  const poll: PollData = {
    id: code,
    question: question.trim(),
    candidates,
    status: "open",
    authMode: "open",
    ballots: [],
    createdAt: Date.now(),
  };
  localStorage.setItem(LOCAL_PREFIX + code, JSON.stringify({ poll, creatorToken }));
  rememberPoll({ code, question: poll.question, creatorToken, mode: "local", openedAt: Date.now() });
  return { code, creatorToken, poll };
}

export function loadLocalPollRecord(code: string): { poll: PollData; creatorToken: string } | null {
  try {
    const raw = localStorage.getItem(LOCAL_PREFIX + code);
    if (!raw) return null;
    return JSON.parse(raw) as { poll: PollData; creatorToken: string };
  } catch {
    return null;
  }
}

export class LocalPollStore implements PollStore {
  private poll: PollData | null = null;
  private creatorToken = "";
  private listeners = new Set<() => void>();

  constructor(private readonly code: string) {
    const rec = loadLocalPollRecord(code);
    if (rec) {
      this.poll = rec.poll;
      this.creatorToken = rec.creatorToken;
    }
  }

  getSnapshot(): PollData | null {
    return this.poll;
  }

  getViewer(): ViewerInfo | null {
    return null;
  }

  getConnection(): ConnectionState {
    return "local";
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async refresh(): Promise<void> {
    const rec = loadLocalPollRecord(this.code);
    if (rec) {
      this.poll = rec.poll;
      this.notify();
    }
  }

  private notify(): void {
    for (const fn of this.listeners) fn();
  }

  private persistAndNotify(next: PollData): void {
    this.poll = next;
    localStorage.setItem(LOCAL_PREFIX + this.code, JSON.stringify({ poll: next, creatorToken: this.creatorToken }));
    this.notify();
  }

  private apply(op: PollOp): boolean {
    if (!this.poll) return false;
    const { poll: next, accepted } = applyPollOp(this.poll, op);
    if (!accepted) return false;
    this.persistAndNotify(next);
    return true;
  }

  async submitVote(voterId: string, ranking: string[]): Promise<VoteResult> {
    const accepted = this.apply({ kind: "vote", voterId, ranking });
    return accepted ? { accepted: true } : { accepted: false, error: "Ballot rejected — voting is closed." };
  }

  async closePoll(token: string): Promise<boolean> {
    if (token !== this.creatorToken) return false;
    return this.apply({ kind: "close" });
  }

  async reopenPoll(token: string): Promise<boolean> {
    if (token !== this.creatorToken) return false;
    return this.apply({ kind: "reopen" });
  }

  stop(): void {
    this.listeners.clear();
  }
}
