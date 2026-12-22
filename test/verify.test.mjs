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

test("valid record and proof are ACCEPTED", async () => {
  const result = await verifyPackage(payload());
  assert.deepEqual(result, { status: "ACCEPTED", reasons: [] });
});

test("value changed after proving is REJECTED", async () => {
  const tampered = structuredClone(fixture);
  tampered.observations[0].value += 1;
  const result = await verifyPackage(payload({ record: tampered }));
  assert.equal(result.status, "REJECTED");
  assert.match(result.reasons.join(" "), /commitment mismatch/);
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

test("unsupported test code is REJECTED", async () => {
  const tampered = structuredClone(fixture);
  tampered.testCode = 9;
  const result = await verifyPackage(payload({ record: tampered }));
  assert.equal(result.status, "REJECTED");
  assert.match(result.reasons.join(" "), /testCode not supported/);
});

test("proof from a different circuit version is REJECTED", async () => {
  const result = await verifyPackage(payload({ circuitVersion: "record_proof/v0" }));
  assert.equal(result.status, "REJECTED");
});
