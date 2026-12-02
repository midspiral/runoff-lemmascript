import { execFileSync } from "node:child_process";

execFileSync(process.execPath, ["scripts/verify.mjs", "quint"], { stdio: "inherit" });

// 1. Core multi-voter IRV + authMode spec
execFileSync("quint", ["typecheck", "specs/runoff.qnt"], { stdio: "inherit" });
execFileSync(
  "quint",
  [
    "test",
    "specs/runoff.qnt",
    "--main=runoff",
    "--backend=typescript",
    "--max-samples=20",
  ],
  { stdio: "inherit" },
);
execFileSync(
  "quint",
  [
    "run",
    "specs/runoff.qnt",
    "--main=runoff",
    "--backend=typescript",
    "--invariant=RunoffSafety",
    "--witnesses",
    "revoteWitness",
    "lateRejectedWitness",
    "multiRoundWinnerWitness",
    "reopenWitness",
    "verifiedVoteWitness",
    "unverifiedRejectedWitness",
    "impersonationRejectedWitness",
    "--max-samples=1000",
    "--max-steps=25",
    "--seed=0x42",
    "--verbosity=1",
  ],
  { stdio: "inherit" },
);

// 2. Email OTP + wire-level email redaction protocol spec
execFileSync("quint", ["typecheck", "specs/runoff_auth.qnt"], { stdio: "inherit" });
execFileSync(
  "quint",
  [
    "test",
    "specs/runoff_auth.qnt",
    "--main=runoff_auth",
    "--backend=typescript",
    "--max-samples=20",
  ],
  { stdio: "inherit" },
);
execFileSync(
  "quint",
  [
    "run",
    "specs/runoff_auth.qnt",
    "--main=runoff_auth",
    "--backend=typescript",
    "--invariant=AuthProtocolSafety",
    "--witnesses",
    "verifiedVoteWitness",
    "redactedDisplayNameWitness",
    "fullEmailShownWitness",
    "badOtpRejectedWitness",
    "crossBrowserOtpRejectedWitness",
    "unverifiedVoteRejectedWitness",
    "impersonationRejectedWitness",
    "logoutBlocksVoteWitness",
    "--max-samples=1000",
    "--max-steps=25",
    "--seed=0x42",
    "--verbosity=1",
  ],
  { stdio: "inherit" },
);
