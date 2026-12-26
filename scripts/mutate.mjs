import { execFileSync } from "node:child_process";
import { resolveLsRoot, resolveLsqCli } from "./tooling.mjs";

const fns = process.argv[2] || "canAcceptBallot,isMajority,findVoter,findMajorityWinner,findLowestActive";
const mode = process.argv[3] || "simulate";
execFileSync(
  process.execPath,
  [
    resolveLsqCli(),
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
    "--explain",
  ],
  { stdio: "inherit", env: { ...process.env, LEMMASCRIPT: resolveLsRoot() } },
);
