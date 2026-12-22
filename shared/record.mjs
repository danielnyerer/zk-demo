// One place for the record format, the witness encoding and the commitment.
// The Pi and the verifier both import this file, so they cannot drift apart.

export const SCHEMA_VERSION = 1;
export const CIRCUIT_VERSION = "record_proof/v1";
export const VALUE_ABS_MAX = 1000000;
export const VALUE_OFFSET = 1000001n;
export const MAX_SCALE = 6;
export const MAX_DEVICE_ID = 65535;
export const SUPPORTED_TEST_CODES = [1, 2, 3];
export const SUPPORTED_UNIT_CODES = [1, 2, 3];

const isInt = (v) => Number.isInteger(v);

/** Returns a list of problems. An empty list means the record is valid. */
export function validateRecord(record) {
  const errors = [];
  if (record === null || typeof record !== "object") {
    return ["record must be a JSON object"];
  }
  if (record.schemaVersion !== SCHEMA_VERSION) {
    errors.push(`unsupported schemaVersion: ${record.schemaVersion}`);
  }
  if (!isInt(record.deviceId) || record.deviceId < 0 || record.deviceId > MAX_DEVICE_ID) {
    errors.push(`deviceId must be an integer in [0, ${MAX_DEVICE_ID}]`);
  }
  if (!SUPPORTED_TEST_CODES.includes(record.testCode)) {
    errors.push(`testCode not supported: ${record.testCode}`);
  }
  if (!SUPPORTED_UNIT_CODES.includes(record.unitCode)) {
    errors.push(`unitCode not supported: ${record.unitCode}`);
  }
  const obs = record.observations;
  if (!Array.isArray(obs) || obs.length !== 1) {
    errors.push("observations must be an array with exactly 1 entry in this demo");
  } else {
    const o = obs[0];
    if (!isInt(o.value) || Math.abs(o.value) > VALUE_ABS_MAX) {
      errors.push(`observations[0].value must be an integer in [-${VALUE_ABS_MAX}, ${VALUE_ABS_MAX}]`);
    }
    if (!isInt(o.scale) || o.scale < 0 || o.scale > MAX_SCALE) {
      errors.push(`observations[0].scale must be an integer in [0, ${MAX_SCALE}]`);
    }
  }
  return errors;
}

/** Record -> circuit witness. Throws when the record is not valid. */
export function toWitness(record) {
  const errors = validateRecord(record);
  if (errors.length > 0) {
    throw new Error(`invalid record: ${errors.join("; ")}`);
  }
  return {
    schema_version: record.schemaVersion,
    device_id: record.deviceId,
    test_code: record.testCode,
    unit_code: record.unitCode,
    value_shifted: BigInt(record.observations[0].value) + VALUE_OFFSET,
    scale: record.observations[0].scale,
  };
}

/** Packed commitment. Must match the bit layout in circuit/src/main.nr. */
export function commitment(witness) {
  const c =
    BigInt(witness.schema_version) +
    BigInt(witness.device_id) * 2n ** 8n +
    BigInt(witness.test_code) * 2n ** 24n +
    BigInt(witness.unit_code) * 2n ** 32n +
    BigInt(witness.value_shifted) * 2n ** 40n +
    BigInt(witness.scale) * 2n ** 64n;
  return "0x" + c.toString(16).padStart(64, "0");
}

/** Commitment of a record, as the verifier computes it from what it received. */
export function commitmentOfRecord(record) {
  return commitment(toWitness(record));
}

export function proverToml(witness) {
  return [
    `schema_version = ${witness.schema_version}`,
    `device_id = ${witness.device_id}`,
    `test_code = ${witness.test_code}`,
    `unit_code = ${witness.unit_code}`,
    `value_shifted = "${witness.value_shifted.toString()}"`,
    `scale = ${witness.scale}`,
    "",
  ].join("\n");
}
