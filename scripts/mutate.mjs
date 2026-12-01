import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const lsRoot = resolve(process.env.LEMMASCRIPT_ROOT || process.env.LEMMASCRIPT || "../LemmaScript");
const lsqRoot = resolve(process.env.LEMMASCRIPT_QUINT_ROOT || "../lemmascript-quint");
const lsqCli = resolve(lsqRoot, "dist/cli.js");
if (!existsSync(lsqCli)) {
  throw new Error("Build lemmascript-quint first (or set LEMMASCRIPT_QUINT_ROOT).");
}

const fns = process.argv[2] || "canAcceptBallot,isMajority,findVoter,findMajorityWinner,findLowestActive";
const mode = process.argv[3] || "simulate";
execFileSync(
  process.execPath,
  [
    lsqCli,
    "mutate",
    "src/tally.ts",
    "--spec=specs/runoff.qnt",
    "--main=runoff",
    "--invariant=RunoffSafety",
    `--fn=${fns}`,
    `--mode=${mode}`,
    "--max-samples=200",
    "--max-steps=25",
    "--seed=0x42",
  ],
  { stdio: "inherit", env: { ...process.env, LEMMASCRIPT: lsRoot } },
);
