// Thin wrapper around the nargo and bb command-line tools.
import { spawn } from "node:child_process";

function run(cmd, args, cwd) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (err) => resolve({ code: -1, stdout, stderr: String(err) }));
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

export const nargo = (args, cwd) => run(process.env.NARGO_BIN ?? "nargo", args, cwd);
export const bb = (args, cwd) => run(process.env.BB_BIN ?? "bb", args, cwd);
