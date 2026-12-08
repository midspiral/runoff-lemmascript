interface AboutPageProps {
  hasReturnPoll: boolean;
  onBack: () => void;
  onOpenHelp: () => void;
}

const REPO_URL = "https://github.com/midspiral/runoff-lemmascript";

interface StackLink {
  name: string;
  badge: string;
  href: string;
  displayUrl: string;
  description: string;
  secondaryHref?: string;
  secondaryLabel?: string;
}

const STACK_LINKS: StackLink[] = [
  {
    name: "LemmaScript",
    badge: "UNBOUNDED CORE · DAFNY",
    href: "https://lemmascript.org",
    displayUrl: "lemmascript.org",
    description:
      "Verified TypeScript compiled to Dafny. Proves Runoff's core tally, tie-breaking, admission guards, and email redaction logic (53 VCs, 0 errors) for any number of voters and options.",
    secondaryHref: "https://github.com/midspiral/LemmaScript",
    secondaryLabel: "GitHub",
  },
  {
    name: "lemmascript-quint",
    badge: "CONTRACTS · MBT · MUTATION",
    href: "https://github.com/midspiral/lemmascript-quint",
    displayUrl: "github.com/midspiral/lemmascript-quint",
    description:
      "Bridges LemmaScript and Quint: emits formal Quint contracts from src/tally.ts, replays 60 Quint traces (1,560 steps) against the real runtime via lemmascript-quint/connect, and runs contract mutation checks.",
  },
  {
    name: "Quint",
    badge: "PROTOCOLS · TLC EXHAUSTIVE",
    href: "https://quint-lang.org/",
    displayUrl: "quint-lang.org",
    description:
      "Executable specification language backed by TLA+ / TLC. Models both the multi-voter IRV lifecycle and the browser-bound Email OTP handshake, checked with simulation, non-vacuity witnesses, and exhaustive TLC.",
  },
  {
    name: "Runoff Source",
    badge: "OPEN SOURCE · CLOUDFLARE DO",
    href: REPO_URL,
    displayUrl: "github.com/midspiral/runoff-lemmascript",
    description:
      "Complete source code for the React UI, Cloudflare Worker + SQLite Durable Object backend, Dafny and Quint specifications, Miniflare integration tests, and architecture notes.",
    secondaryHref: `${REPO_URL}/blob/main/DESIGN.md`,
    secondaryLabel: "DESIGN.md",
  },
];

const ARTIFACT_LINKS = [
  { label: "DESIGN.md", path: "DESIGN.md", note: "Four-layer verification architecture & trust boundary" },
  { label: "src/tally.ts", path: "src/tally.ts", note: "Verified IRV tally & redaction core (53 Dafny VCs)" },
  {
    label: "src/tally.guarded.ts",
    path: "src/tally.guarded.ts",
    note: "Generated lsc guard runtime precondition wrappers",
  },
  {
    label: "src/tally.contracts.qnt",
    path: "src/tally.contracts.qnt",
    note: "Generated Quint contracts from tally.ts",
  },
  {
    label: "specs/runoff.qnt",
    path: "specs/runoff.qnt",
    note: "Multi-voter IRV protocol (TLC: 114,290 states)",
  },
  {
    label: "specs/runoff_auth.qnt",
    path: "specs/runoff_auth.qnt",
    note: "Email OTP + wire-level redaction (TLC: 28,745 states)",
  },
];

export default function AboutPage({ hasReturnPoll, onBack, onOpenHelp }: AboutPageProps) {
  return (
    <div className="help-page">
      <div className="help-top">
        <button type="button" className="btn btn-sm" onClick={onBack}>
          ← {hasReturnPoll ? "Back to poll" : "Back to home"}
        </button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={onOpenHelp}>
          ? How Instant-Runoff Voting works
        </button>
      </div>

      <section className="hero help-hero">
        <div className="outcome-kicker">About Runoff</div>
        <h1>Verified ranked-choice polls, from proof to browser.</h1>
        <p>
          Runoff is a live Instant-Runoff Voting group poll app running on a single{" "}
          <strong>Cloudflare Worker + SQLite Durable Object</strong>. Its counting rules, protocol
          transitions, and email privacy boundaries are formally verified across four layers using{" "}
          <a
            className="inline-link"
            href="https://lemmascript.org"
            target="_blank"
            rel="noopener noreferrer"
          >
            LemmaScript
          </a>
          ,{" "}
          <a
            className="inline-link"
            href="https://github.com/midspiral/lemmascript-quint"
            target="_blank"
            rel="noopener noreferrer"
          >
            <code>lemmascript-quint</code>
          </a>
          , and{" "}
          <a
            className="inline-link"
            href="https://quint-lang.org/"
            target="_blank"
            rel="noopener noreferrer"
          >
            Quint
          </a>
          .
        </p>
      </section>

      {/* 1. Core Tools & Source Repository */}
      <section className="card help-section" style={{ marginTop: 0 }}>
        <h2>Built with &amp; source code</h2>
        <p className="help-lead">
          Explore the verification toolchain behind Runoff and inspect the open-source repository.
        </p>
        <div className="about-links-grid">
          {STACK_LINKS.map(item => (
            <div key={item.name} className="about-link-card">
              <div className="about-link-head">
                <a
                  href={item.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="about-link-title"
                >
                  {item.name} ↗
                </a>
                <span className="pill">{item.badge}</span>
              </div>
              <p className="about-link-desc">{item.description}</p>
              <div className="about-link-foot">
                <a
                  href={item.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="about-link-url"
                >
                  {item.displayUrl}
                </a>
                {item.secondaryHref && item.secondaryLabel && (
                  <a
                    href={item.secondaryHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="about-link-secondary"
                  >
                    {item.secondaryLabel} ↗
                  </a>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 2. What the verification badge guarantees */}
      <section className="card help-section">
        <h2>What the verification guarantees</h2>
        <p className="help-lead">
          Runoff&apos;s core tally &amp; redaction logic (
          <a
            className="inline-link"
            href={`${REPO_URL}/blob/main/src/tally.ts`}
            target="_blank"
            rel="noopener noreferrer"
          >
            <code>src/tally.ts</code>
          </a>
          ) is proved in <strong>LemmaScript / Dafny (53 VCs, 0 errors)</strong> for any number of
          voters and options, and both its multi-voter IRV protocol (
          <a
            className="inline-link"
            href={`${REPO_URL}/blob/main/specs/runoff.qnt`}
            target="_blank"
            rel="noopener noreferrer"
          >
            <code>specs/runoff.qnt</code>
          </a>
          ) and Email OTP + redaction protocol (
          <a
            className="inline-link"
            href={`${REPO_URL}/blob/main/specs/runoff_auth.qnt`}
            target="_blank"
            rel="noopener noreferrer"
          >
            <code>specs/runoff_auth.qnt</code>
          </a>
          ) are exhaustively checked with <strong>Quint + TLC</strong>:
        </p>
        <ul className="verify-list">
          <li>
            <strong>Exact ballot conservation:</strong> In every round,{" "}
            <code>active votes + exhausted ballots = total ballots</code> — no ballot is ever
            dropped, duplicated, or invented during transfers.
          </li>
          <li>
            <strong>One voter, one ballot:</strong> Re-submitting under the same voter identity
            always replaces that voter&apos;s entry without duplicating it.
          </li>
          <li>
            <strong>Strict majority soundness:</strong> A declared winner always holds strictly more
            than 50% of active votes, and every eliminated candidate always had the minimum vote
            count among active options.
          </li>
          <li>
            <strong>Email verification &amp; wire-level redaction:</strong> On email-verified polls,
            unverified ballots and cross-voter impersonation are rejected; setting an optional
            display name strips your raw email from the public wire payload while preserving exact
            counts in every round.
          </li>
          <li>
            <strong>Closed-poll enforcement:</strong> Once closed, ballots are rejected by both the
            browser and the Durable Object server.
          </li>
        </ul>
      </section>

      {/* 3. Key files in the repository */}
      <section className="card help-section">
        <h2>Inspect the proofs &amp; specs</h2>
        <div className="artifact-list">
          {ARTIFACT_LINKS.map(a => (
            <a
              key={a.path}
              href={`${REPO_URL}/blob/main/${a.path}`}
              target="_blank"
              rel="noopener noreferrer"
              className="artifact-row"
            >
              <code>{a.label}</code>
              <span className="artifact-note">{a.note}</span>
              <span className="artifact-arrow">↗</span>
            </a>
          ))}
        </div>
      </section>
    </div>
  );
}
