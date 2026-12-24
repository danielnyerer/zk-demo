// Acceptance tests: one valid proof, then tampered cases.
// Needs the pinned toolchain (nargo + bb) on PATH, or NARGO_BIN / BB_BIN.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { generateProof } from "../shared/prove.mjs";
import { CIRCUIT_VERSION, SCHEMA_VERSION } from "../shared/record.mjs";
import { verifyPackage } from "../server/verify.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = JSON.parse(await readFile(path.join(ROOT, "fixtures", "record.json"), "utf8"));

let proof;
let commitment;

before(async () => {
  // Build the circuit and pinned vk if they are missing.
  const build = spawnSync("bash", [path.join(ROOT, "scripts", "build-circuit.sh")], {
    stdio: "inherit",
  });
  if (build.error) throw build.error;
  assert.equal(build.status, 0, "build-circuit.sh failed");

  const made = await generateProof(fixture);
  proof = made.proof;
  commitment = made.commitment;
});

const payload = (overrides = {}) => ({
  record: fixture,
  commitment,
  proof: proof.toString("base64"),
  schemaVersion: SCHEMA_VERSION,
  circuitVersion: CIRCUIT_VERSION,
  ...overrides,
});

test("valid CBC record and proof are ACCEPTED", async () => {
  const result = await verifyPackage(payload());
  assert.deepEqual(result, { status: "ACCEPTED", reasons: [] });
});

test("one analyte value changed after proving is REJECTED", async () => {
  const tampered = structuredClone(fixture);
  tampered.analytes[4].value += 1; // platelets
  const result = await verifyPackage(payload({ record: tampered }));
  assert.equal(result.status, "REJECTED");
  assert.match(result.reasons.join(" "), /commitment mismatch/);
});

test("analytes swapped after proving are REJECTED", async () => {
  const tampered = structuredClone(fixture);
  const a = tampered.analytes[0];
  tampered.analytes[0] = tampered.analytes[1];
  tampered.analytes[1] = a;
  const result = await verifyPackage(payload({ record: tampered }));
  assert.equal(result.status, "REJECTED");
  assert.match(result.reasons.join(" "), /loinc must be/);
});

test("wrong commitment is REJECTED", async () => {
  const result = await verifyPackage(payload({ commitment: "0x01" }));
  assert.equal(result.status, "REJECTED");
  assert.match(result.reasons.join(" "), /commitment mismatch/);
});

test("invalid proof bytes are REJECTED", async () => {
  const bad = Buffer.from(proof);
  bad[bad.length - 1] ^= 0xff;
  const result = await verifyPackage(payload({ proof: bad.toString("base64") }));
  assert.equal(result.status, "REJECTED");
  assert.match(result.reasons.join(" "), /proof verification failed/);
});

test("unsupported LOINC code is REJECTED", async () => {
  const tampered = structuredClone(fixture);
  tampered.analytes[2].loinc = "1234-5";
  const result = await verifyPackage(payload({ record: tampered }));
  assert.equal(result.status, "REJECTED");
  assert.match(result.reasons.join(" "), /718-7/);
});

test("wrong unit for an analyte is REJECTED", async () => {
  const tampered = structuredClone(fixture);
  tampered.analytes[2].unitCode = 1; // hemoglobin in 10*3/uL
  const result = await verifyPackage(payload({ record: tampered }));
  assert.equal(result.status, "REJECTED");
  assert.match(result.reasons.join(" "), /unitCode must be 3/);
});

test("value outside the reportable limit is REJECTED", async () => {
  const tampered = structuredClone(fixture);
  tampered.analytes[1].value = 9900; // red blood cells 99.00, limit is 10.00
  const result = await verifyPackage(payload({ record: tampered }));
  assert.equal(result.status, "REJECTED");
  assert.match(result.reasons.join(" "), /value must be an integer in/);
});

test("proof from a different circuit version is REJECTED", async () => {
  const result = await verifyPackage(payload({ circuitVersion: "record_proof/v1" }));
  assert.equal(result.status, "REJECTED");
});
