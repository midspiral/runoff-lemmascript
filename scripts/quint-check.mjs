import { execFileSync } from "node:child_process";

execFileSync(process.execPath, ["scripts/verify.mjs", "quint"], { stdio: "inherit" });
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
    "--max-samples=1000",
    "--max-steps=25",
    "--seed=0x42",
    "--verbosity=1",
  ],
  { stdio: "inherit" },
);
