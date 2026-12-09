import { execFileSync } from "node:child_process";
import { resolveLsRoot, resolveLscCli, resolveLsgCli, resolveLsqCli, tryResolveLsRoot } from "./tooling.mjs";

const backend = process.argv[2] || "dafny";
if (backend === "quint") {
  execFileSync(process.execPath, [resolveLsqCli(), "check", "src/tally.ts"], {
    stdio: "inherit",
    env: { ...process.env, LEMMASCRIPT: resolveLsRoot() },
  });
} else if (backend === "quint-verify") {
  execFileSync(
    process.execPath,
    [resolveLsqCli(), "verify", "specs/runoff.qnt", "--main=runoff_exhaustive", "--invariant=RunoffSafety", "--verifier=tlc"],
    { stdio: "inherit" },
  );
  execFileSync(
    process.execPath,
    [resolveLsqCli(), "verify", "specs/runoff_auth.qnt", "--main=runoff_auth_exhaustive", "--invariant=AuthProtocolSafety", "--verifier=tlc"],
    { stdio: "inherit" },
  );
} else if (backend === "guard") {
  const lsRoot = tryResolveLsRoot();
  execFileSync(process.execPath, [resolveLsgCli(), "src/tally.ts"], {
    stdio: "inherit",
    env: lsRoot ? { ...process.env, LEMMASCRIPT: lsRoot } : process.env,
  });
} else {
  execFileSync(process.execPath, [resolveLscCli(), "check", "--backend=" + backend, "src/tally.ts"], {
    stdio: "inherit",
  });
}
