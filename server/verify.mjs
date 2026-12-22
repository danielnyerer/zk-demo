// Verifier logic. Uses the pinned verification key only.
// The commitment is always recomputed from the record we received.
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { bb } from "../shared/bb.mjs";
import {
  CIRCUIT_VERSION,
  SCHEMA_VERSION,
  commitmentOfRecord,
  validateRecord,
} from "../shared/record.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
export const VK_PATH = process.env.VK_PATH ?? path.join(ROOT, "server", "keys", "vk");

/** Pinned verification key id. The Pi never sends a key. */
export async function vkHash() {
  const vk = await readFile(VK_PATH);
  return createHash("sha256").update(vk).digest("hex");
}

function fieldToBytes(hex) {
  const buf = Buffer.alloc(32);
  const big = BigInt(hex);
  const hexStr = big.toString(16).padStart(64, "0");
  Buffer.from(hexStr, "hex").copy(buf);
  return buf;
}

/**
 * payload: { record, commitment, proof (base64), schemaVersion, circuitVersion }
 * Returns { status: "ACCEPTED" | "REJECTED", reasons: string[] }
 */
export async function verifyPackage(payload) {
  const reasons = [];
  const reject = () => ({ status: "REJECTED", reasons });

  if (!payload || typeof payload !== "object") return reject();
  if (payload.circuitVersion !== CIRCUIT_VERSION) {
    reasons.push(`circuitVersion must be ${CIRCUIT_VERSION}, got ${payload.circuitVersion}`);
  }
  if (payload.schemaVersion !== SCHEMA_VERSION) {
    reasons.push(`schemaVersion must be ${SCHEMA_VERSION}, got ${payload.schemaVersion}`);
  }
  if (typeof payload.proof !== "string" || payload.proof.length === 0) {
    reasons.push("proof must be a non-empty base64 string");
  }
  if (reasons.length > 0) return reject();

  // 1. Validate the record against the demo policy.
  const recordErrors = validateRecord(payload.record);
  if (recordErrors.length > 0) {
    reasons.push(...recordErrors.map((e) => `record: ${e}`));
    return reject();
  }

  // 2. Recompute the commitment from the received record.
  const computed = commitmentOfRecord(payload.record);
  if (payload.commitment !== computed) {
    reasons.push(
      `commitment mismatch: claimed ${payload.commitment}, recomputed ${computed}`,
    );
    return reject();
  }

  const proof = Buffer.from(payload.proof, "base64");
  if (proof.length === 0) {
    reasons.push("proof did not decode from base64");
    return reject();
  }

  // 3. Verify the proof against the pinned key and the recomputed commitment.
  const dir = await mkdtemp(path.join(tmpdir(), "record-verify-"));
  try {
    const proofPath = path.join(dir, "proof");
    const piPath = path.join(dir, "public_inputs");
    await writeFile(proofPath, proof);
    await writeFile(piPath, fieldToBytes(computed));

    const res = await bb([
      "verify",
      "-k", VK_PATH,
      "-p", proofPath,
      "-i", piPath,
    ]);
    if (res.code !== 0) {
      reasons.push("proof verification failed: the proof is not valid for this circuit");
      return reject();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }

  return { status: "ACCEPTED", reasons: [] };
}
