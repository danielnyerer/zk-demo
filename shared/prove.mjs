// Pi-side proving step. This is the code that must run ON THE PI.
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { nargo, bb } from "./bb.mjs";
import { toWitness, commitment, proverToml } from "./record.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
export const CIRCUIT_DIR = path.join(ROOT, "circuit");
export const CIRCUIT_JSON = path.join(CIRCUIT_DIR, "target", "record_proof.json");
export const WITNESS_PATH = path.join(CIRCUIT_DIR, "target", "record_proof.gz");
export const VK_DIR = path.join(ROOT, "server", "keys");
export const VK_PATH = process.env.VK_PATH ?? path.join(VK_DIR, "vk");

const fail = (step, res) => {
  throw new Error(`${step} failed (exit ${res.code}):\n${res.stderr || res.stdout}`);
};

/**
 * Record -> witness -> proof.
 * Returns the proof bytes, the commitment the circuit exposed, and timings.
 */
export async function generateProof(record) {
  const witness = toWitness(record);
  const expected = commitment(witness);
  const dir = await mkdtemp(path.join(tmpdir(), "record-proof-"));

  try {
    // 1. Write the private witness inputs for the circuit.
    await writeFile(path.join(CIRCUIT_DIR, "Prover.toml"), proverToml(witness));

    // 2. Execute the circuit. This only builds a witness. It is NOT a proof.
    const t0 = performance.now();
    const exec = await nargo(["execute"], CIRCUIT_DIR);
    if (exec.code !== 0) fail("nargo execute", exec);
    const witnessMs = performance.now() - t0;

    // 3. Generate the proof with bb. This is the step that must run on the Pi.
    const proofDir = path.join(dir, "proof");
    const t1 = performance.now();
    const prove = await bb([
      "prove",
      "-b", CIRCUIT_JSON,
      "-w", WITNESS_PATH,
      "-k", VK_PATH,
      "-o", proofDir,
    ]);
    if (prove.code !== 0) fail("bb prove", prove);
    const proveMs = performance.now() - t1;

    // 4. Check that the circuit really committed to this record.
    const proof = await readFile(path.join(proofDir, "proof"));
    const publicInputs = await readFile(path.join(proofDir, "public_inputs"));
    const exposed = "0x" + publicInputs.toString("hex");
    if (BigInt(exposed) !== BigInt(expected)) {
      throw new Error(
        `commitment mismatch: circuit exposed ${exposed}, record packs to ${expected}`,
      );
    }

    return {
      proof,
      commitment: expected,
      witnessMs,
      proveMs,
      proofBytes: proof.length,
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
