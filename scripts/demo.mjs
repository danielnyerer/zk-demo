// One-command end-to-end demo: verifier server + honest proof + tamper check.
//
//   node scripts/demo.mjs [record.json]
//
// Starts the verifier on PORT (default 3100), proves the record, posts it
// (expect ACCEPTED), then posts the same proof with one analyte changed
// (expect REJECTED: commitment mismatch) and shuts the server down.
// Needs the pinned toolchain:  bash scripts/setup-toolchain.sh
// and a built circuit:         npm run build:circuit
import { spawn } from "node:child_process";
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { CIRCUIT_VERSION, SCHEMA_VERSION, validateRecord } from "../shared/record.mjs";
import { CIRCUIT_JSON, generateProof } from "../shared/prove.mjs";
import { nargo, bb } from "../shared/bb.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const recordPath = process.argv[2] ?? path.join(ROOT, "fixtures", "record.json");
const PORT = Number(process.env.PORT ?? 3100);
const base = `http://127.0.0.1:${PORT}`;

async function preflight() {
  for (const [name, run] of [["nargo", nargo], ["bb", bb]]) {
    const res = await run(["--version"], ROOT);
    if (res.code !== 0) {
      throw new Error(
        `${name} not found. Install the pinned toolchain first:\n` +
          `  bash scripts/setup-toolchain.sh\n` +
          `  export PATH="$HOME/.nargo/bin:$HOME/.bb:$PATH"`,
      );
    }
  }
  try {
    await access(CIRCUIT_JSON);
  } catch {
    throw new Error("circuit not built. Run first:\n  npm run build:circuit");
  }
}

async function waitForHealth(server) {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error(`verifier exited early (code ${server.exitCode})`);
    try {
      const res = await fetch(`${base}/health`);
      if (res.ok) return await res.json();
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`verifier did not answer /health on ${base} within 15s (is PORT ${PORT} free?)`);
}

async function postVerify(payload) {
  const res = await fetch(`${base}/verify`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  return { http: res.status, body: await res.json() };
}

let server;
let ok = false;
try {
  await preflight();

  const record = JSON.parse(await readFile(path.resolve(recordPath), "utf8"));
  const errors = validateRecord(record);
  if (errors.length > 0) throw new Error(`record is not valid, stop before proving: ${errors.join("; ")}`);

  server = spawn(process.execPath, [path.join(ROOT, "server", "server.mjs")], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT) },
    stdio: "inherit",
  });
  const health = await waitForHealth(server);
  console.log(`verifier healthy: circuit ${health.circuitVersion}, vk sha256 ${health.vkHash}`);

  console.log("\n[1/3] proving (this is the Pi step: nargo execute + bb prove)...");
  const { proof, commitment, witnessMs, proveMs, proofBytes } = await generateProof(record);
  console.log(`      witness built in ${witnessMs.toFixed(0)} ms (not a proof)`);
  console.log(`      proof generated in ${proveMs.toFixed(0)} ms, ${proofBytes} bytes`);
  console.log(`      commitment ${commitment}`);

  const payload = {
    record,
    commitment,
    proof: proof.toString("base64"),
    schemaVersion: SCHEMA_VERSION,
    circuitVersion: CIRCUIT_VERSION,
  };

  console.log("\n[2/3] honest record + proof -> expect ACCEPTED");
  const honest = await postVerify(payload);
  console.log(`      HTTP ${honest.http} ${JSON.stringify(honest.body)}`);

  console.log("\n[3/3] same proof, platelets changed after proving -> expect REJECTED");
  const tampered = structuredClone(record);
  tampered.analytes[4].value += 1; // platelets
  const forged = await postVerify({ ...payload, record: tampered });
  console.log(`      HTTP ${forged.http} ${JSON.stringify(forged.body)}`);

  ok = honest.body.status === "ACCEPTED" && forged.body.status === "REJECTED";
  console.log(ok ? "\nDEMO PASSED" : "\nDEMO FAILED (unexpected status above)");
} catch (err) {
  console.error(`\nDEMO FAILED: ${err.message}`);
} finally {
  if (server && server.exitCode === null) {
    server.kill("SIGTERM");
    await new Promise((r) => server.once("exit", r));
  }
}
process.exit(ok ? 0 : 1);
