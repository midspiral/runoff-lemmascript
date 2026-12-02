/**
 * RemotePollStore — live multi-client synchronization over Cloudflare Worker
 * HTTP + hibernatable Durable Object WebSockets, plus Email OTP auth helpers.
 *
 * Injectable transport seams (`RemoteStoreDeps`) allow deterministic testing
 * without monkey-patching globals.
 */

import { applyPollOp, pollAuthMode, type AuthMode, type PollData } from "./engine.js";
import type { AuthSessionInfo, ConnectionState, PollStore, ViewerInfo, VoteResult } from "./store.js";

export interface PollSocket {
  readonly readyState: number;
  onopen: ((ev?: unknown) => void) | null;
  onmessage: ((ev: { data: string }) => void) | null;
  onclose: ((ev: { code: number }) => void) | null;
  onerror: ((ev?: unknown) => void) | null;
  send(data: string): void;
  close(code?: number): void;
}

export interface RemoteStoreDeps {
  fetch: (input: string, init?: RequestInit) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
  openSocket: (url: string) => PollSocket;
  baseUrl: () => string;
  setTimeout: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeout: (id: ReturnType<typeof setTimeout> | undefined) => void;
  wsOpenState: number;
}

function defaultRemoteDeps(): RemoteStoreDeps {
  return {
    fetch: (input, init) => fetch(input, init),
    openSocket: url => new WebSocket(url) as unknown as PollSocket,
    baseUrl: () => location.href,
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: id => clearTimeout(id),
    wsOpenState: typeof WebSocket !== "undefined" ? WebSocket.OPEN : 1,
  };
}

export async function createRemotePoll(
  question: string,
  candidates: string[],
  authMode: AuthMode = "open",
  fetchFn: RemoteStoreDeps["fetch"] = defaultRemoteDeps().fetch,
): Promise<{ code: string; creatorToken: string; poll: PollData }> {
  const res = await fetchFn("/api/polls", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question, candidates, authMode }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || `Failed to create poll (${res.status})`);
  }
  return (await res.json()) as { code: string; creatorToken: string; poll: PollData };
}

export async function fetchAuthSession(
  fetchFn: RemoteStoreDeps["fetch"] = defaultRemoteDeps().fetch,
): Promise<AuthSessionInfo> {
  const res = await fetchFn("/api/auth/session", { credentials: "same-origin" });
  if (!res.ok) {
    return { email: null, mode: "unconfigured" };
  }
  return (await res.json()) as AuthSessionInfo;
}

export async function requestEmailOtp(
  email: string,
  fetchFn: RemoteStoreDeps["fetch"] = defaultRemoteDeps().fetch,
): Promise<{ sent: boolean; email: string; devCode?: string }> {
  const res = await fetchFn("/api/auth/otp/send", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    sent?: boolean;
    email?: string;
    devCode?: string;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(body.error || `Could not send verification code (${res.status})`);
  }
  return { sent: Boolean(body.sent), email: body.email || email, devCode: body.devCode };
}

export async function verifyEmailOtp(
  code: string,
  fetchFn: RemoteStoreDeps["fetch"] = defaultRemoteDeps().fetch,
): Promise<{ email: string }> {
  const res = await fetchFn("/api/auth/otp/verify", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code }),
  });
  const body = (await res.json().catch(() => ({}))) as { email?: string; error?: string };
  if (!res.ok || !body.email) {
    throw new Error(body.error || `Verification failed (${res.status})`);
  }
  return { email: body.email };
}

export async function logoutEmailSession(
  fetchFn: RemoteStoreDeps["fetch"] = defaultRemoteDeps().fetch,
): Promise<void> {
  await fetchFn("/api/auth/logout", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
}

export class RemotePollStore implements PollStore {
  private poll: PollData | null = null;
  private viewer: ViewerInfo | null = null;
  private connection: ConnectionState = "connecting";
  private listeners = new Set<() => void>();
  private ws?: PollSocket;
  private retry?: ReturnType<typeof setTimeout>;
  private stopped = false;
  private attempts = 0;
  private readonly deps: RemoteStoreDeps;

  constructor(private readonly code: string, initialPoll?: PollData, deps?: Partial<RemoteStoreDeps>) {
    this.deps = { ...defaultRemoteDeps(), ...deps };
    if (initialPoll) this.poll = initialPoll;
    void this.connect();
  }

  getSnapshot(): PollData | null {
    return this.poll;
  }

  getViewer(): ViewerInfo | null {
    return this.viewer;
  }

  getConnection(): ConnectionState {
    return this.connection;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    if (this.stopped) return;
    for (const fn of this.listeners) fn();
  }

  private setConnection(next: ConnectionState): void {
    if (this.connection !== next) {
      this.connection = next;
      this.notify();
    }
  }

  async refresh(): Promise<void> {
    if (this.stopped) return;
    try {
      const res = await this.deps.fetch(`/api/polls/${encodeURIComponent(this.code)}`, {
        credentials: "same-origin",
      });
      if (!res.ok) return;
      const data = (await res.json()) as { poll: PollData; viewer?: ViewerInfo };
      if (this.stopped) return;
      this.poll = data.poll;
      this.viewer = data.viewer ?? null;
      this.notify();
    } catch {
      // ignore transient refresh failure
    }
  }

  private async connect(): Promise<void> {
    if (this.stopped) return;
    this.deps.clearTimeout(this.retry);
    this.setConnection("connecting");
    try {
      const res = await this.deps.fetch(`/api/polls/${encodeURIComponent(this.code)}`, {
        credentials: "same-origin",
      });
      if (!res.ok) {
        this.setConnection("error");
        return;
      }
      const data = (await res.json()) as { poll: PollData; viewer?: ViewerInfo };
      if (this.stopped) return;
      this.poll = data.poll;
      this.viewer = data.viewer ?? null;
      this.notify();

      const wsUrl = new URL(`/api/polls/${encodeURIComponent(this.code)}/socket`, this.deps.baseUrl());
      wsUrl.protocol = wsUrl.protocol === "https:" ? "wss:" : "ws:";
      const ws = this.deps.openSocket(wsUrl.toString());
      this.ws = ws;

      ws.onopen = () => {
        if (this.stopped) return;
        this.attempts = 0;
        this.setConnection("synced");
        ws.send(JSON.stringify({ type: "hello" }));
      };
      ws.onmessage = ev => {
        if (this.stopped) return;
        try {
          const msg = JSON.parse(ev.data) as { type: string; poll?: PollData };
          if (msg.type === "state" && msg.poll) {
            this.poll = msg.poll;
            this.setConnection("synced");
            this.notify();
          }
        } catch {
          // ignore malformed frames
        }
      };
      ws.onclose = () => {
        if (this.ws === ws) this.ws = undefined;
        if (this.stopped) return;
        this.setConnection("offline");
        this.scheduleReconnect();
      };
      ws.onerror = () => {
        if (!this.stopped) this.setConnection("offline");
      };
    } catch {
      if (!this.stopped) {
        this.setConnection("offline");
        this.scheduleReconnect();
      }
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped) return;
    const delay = Math.min(1000 * 2 ** this.attempts++, 15000);
    this.retry = this.deps.setTimeout(() => void this.connect(), delay);
  }

  async submitVote(voterId: string, ranking: string[], displayName?: string): Promise<VoteResult> {
    const isEmail = this.poll ? pollAuthMode(this.poll) === "email" : false;
    if (this.poll && !isEmail) {
      // Optimistic local validation using the exact verified core (open polls)
      const optimistic = applyPollOp(this.poll, { kind: "vote", voterId, ranking });
      if (!optimistic.accepted) {
        return { accepted: false, error: "Ballot rejected — voting is closed." };
      }
      this.poll = optimistic.poll;
      this.notify();
    }
    const payload = isEmail
      ? { displayName: displayName ?? "", ranking }
      : { voterId, ranking };
    const res = await this.deps.fetch(`/api/polls/${encodeURIComponent(this.code)}/vote`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as {
      accepted?: boolean;
      poll?: PollData;
      viewer?: ViewerInfo;
      error?: string;
    };
    if (data.poll) {
      this.poll = data.poll;
      if (data.viewer !== undefined) this.viewer = data.viewer;
      this.notify();
    }
    if (!res.ok) {
      return {
        accepted: false,
        error: data.error || (res.status === 401 ? "Verify your email before voting." : "Ballot rejected — voting is closed."),
      };
    }
    return { accepted: Boolean(data.accepted), error: data.error };
  }

  private async setStatus(action: "close" | "reopen", creatorToken: string): Promise<boolean> {
    const res = await this.deps.fetch(`/api/polls/${encodeURIComponent(this.code)}/status`, {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${creatorToken}`,
      },
      body: JSON.stringify({ action }),
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { accepted: boolean; poll: PollData };
    this.poll = data.poll;
    this.notify();
    return data.accepted;
  }

  async closePoll(creatorToken: string): Promise<boolean> {
    return this.setStatus("close", creatorToken);
  }

  async reopenPoll(creatorToken: string): Promise<boolean> {
    return this.setStatus("reopen", creatorToken);
  }

  stop(): void {
    this.stopped = true;
    this.deps.clearTimeout(this.retry);
    this.ws?.close();
    this.listeners.clear();
  }
}
