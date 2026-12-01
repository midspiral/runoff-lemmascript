import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const lsRoot = resolve(process.env.LEMMASCRIPT_ROOT || process.env.LEMMASCRIPT || "../LemmaScript");
const lscCli = resolve(lsRoot, "tools/dist/lsc.js");
if (!existsSync(lscCli)) {
  throw new Error("Build LemmaScript first (or set LEMMASCRIPT_ROOT).");
}

const backend = process.argv[2] || "dafny";

function resolveLsqCli() {
  const candidates = [
    process.env.LEMMASCRIPT_QUINT_ROOT && resolve(process.env.LEMMASCRIPT_QUINT_ROOT, "dist/cli.js"),
    resolve(".tooling/lemmascript-quint/dist/cli.js"),
    resolve("../lemmascript-quint/dist/cli.js"),
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error("Build lemmascript-quint first (or set LEMMASCRIPT_QUINT_ROOT).");
}

if (backend === "quint") {
  const lsqCli = resolveLsqCli();
  execFileSync(process.execPath, [lsqCli, "check", "src/tally.ts"], {
    stdio: "inherit",
    env: { ...process.env, LEMMASCRIPT: lsRoot },
  });
} else if (backend === "quint-verify") {
  const lsqCli = resolveLsqCli();
  execFileSync(
    process.execPath,
    [lsqCli, "verify", "specs/runoff.qnt", "--main=runoff_exhaustive", "--invariant=RunoffSafety", "--verifier=tlc"],
    { stdio: "inherit" },
  );
} else {
  execFileSync(process.execPath, [lscCli, "check", "--backend=" + backend, "src/tally.ts"], { stdio: "inherit" });
}
