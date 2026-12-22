// Pi-side entry point: record -> witness -> proof -> POST /verify
// Usage: node scripts/prove.mjs [record.json] [server-url]
import { readFile } from "node:fs/promises";
import path from "node:path";
import { CIRCUIT_VERSION, SCHEMA_VERSION, validateRecord } from "../shared/record.mjs";
import { generateProof } from "../shared/prove.mjs";

const recordPath = process.argv[2] ?? "fixtures/record.json";
const serverUrl = process.argv[3] ?? process.env.SERVER_URL ?? "http://127.0.0.1:3100/verify";

const record = JSON.parse(await readFile(path.resolve(recordPath), "utf8"));
const errors = validateRecord(record);
if (errors.length > 0) {
  console.error("Record is not valid, stop before proving:", errors);
  process.exit(1);
}

console.log(`record ${recordPath}`);
const { proof, commitment, witnessMs, proveMs, proofBytes } = await generateProof(record);
console.log(`witness built in ${witnessMs.toFixed(0)} ms (not a proof)`);
console.log(`proof generated in ${proveMs.toFixed(0)} ms, ${proofBytes} bytes`);
console.log(`commitment ${commitment}`);

const payload = {
  record,
  commitment,
  proof: proof.toString("base64"),
  schemaVersion: SCHEMA_VERSION,
  circuitVersion: CIRCUIT_VERSION,
};

const res = await fetch(serverUrl, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(payload),
});
console.log(`server ${serverUrl} -> ${res.status}`);
console.log(await res.text());
