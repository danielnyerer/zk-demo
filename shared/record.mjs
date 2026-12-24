// One place for the record format, the witness encoding and the commitment.
// The Pi and the verifier both import this file, so they cannot drift apart.
//
// Stage 1 used one value. This version uses a complete blood count (CBC):
// six analytes in a fixed order. Each analyte has a LOINC code (the standard
// code for a lab test) and a UCUM unit (the standard code for a unit).

export const SCHEMA_VERSION = 2;
export const CIRCUIT_VERSION = "cbc_proof/v2";
export const MAX_DEVICE_ID = 65535;
export const SUPPORTED_PANEL_CODES = [1];
export const VALUE_OFFSET = 1000001n;

// UCUM unit codes used by this panel.
export const UNITS = {
  1: "10*3/uL",
  2: "10*6/uL",
  3: "g/dL",
  4: "%",
  5: "fL",
};

// Fixed analyte order. `value` is an integer: value / 10^scale is the number
// in the unit. `min` and `max` are the reportable limits as raw integers.
// The circuit holds the same limits. Change one, change the other.
export const ANALYTES = [
  { key: "wbc", loinc: "6690-2", name: "White blood cells", unitCode: 1, scale: 2, min: 10, max: 50000 },
  { key: "rbc", loinc: "789-8", name: "Red blood cells", unitCode: 2, scale: 2, min: 10, max: 1000 },
  { key: "hgb", loinc: "718-7", name: "Hemoglobin", unitCode: 3, scale: 2, min: 10, max: 3000 },
  { key: "hct", loinc: "4544-3", name: "Hematocrit", unitCode: 4, scale: 1, min: 10, max: 800 },
  { key: "plt", loinc: "777-3", name: "Platelets", unitCode: 1, scale: 2, min: 100, max: 200000 },
  { key: "mcv", loinc: "787-2", name: "Mean cell volume", unitCode: 5, scale: 1, min: 200, max: 2000 },
];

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
  if (!SUPPORTED_PANEL_CODES.includes(record.panelCode)) {
    errors.push(`panelCode not supported: ${record.panelCode}`);
  }

  const list = record.analytes;
  if (!Array.isArray(list) || list.length !== ANALYTES.length) {
    errors.push(`analytes must be an array of ${ANALYTES.length} entries`);
    return errors;
  }

  ANALYTES.forEach((expected, i) => {
    const a = list[i] ?? {};
    const at = `analytes[${i}]`;
    if (a.loinc !== expected.loinc) {
      errors.push(`${at}.loinc must be ${expected.loinc} (${expected.name}), got ${a.loinc}`);
      return;
    }
    if (a.unitCode !== expected.unitCode) {
      errors.push(
        `${at}.unitCode must be ${expected.unitCode} (${UNITS[expected.unitCode]}) for ${expected.loinc}, got ${a.unitCode}`,
      );
    }
    if (a.scale !== expected.scale) {
      errors.push(`${at}.scale must be ${expected.scale} for ${expected.loinc}, got ${a.scale}`);
    }
    if (!isInt(a.value) || a.value < expected.min || a.value > expected.max) {
      errors.push(
        `${at}.value must be an integer in [${expected.min}, ${expected.max}] for ${expected.loinc}, got ${a.value}`,
      );
    }
  });

  return errors;
}

/** Record -> circuit witness. Throws when the record is not valid. */
export function toWitness(record) {
  const errors = validateRecord(record);
  if (errors.length > 0) {
    throw new Error(`invalid record: ${errors.join("; ")}`);
  }
  const witness = {
    schema_version: record.schemaVersion,
    device_id: record.deviceId,
    panel_code: record.panelCode,
  };
  ANALYTES.forEach((a, i) => {
    const entry = record.analytes[i];
    witness[`u_${a.key}`] = entry.unitCode;
    witness[`v_${a.key}`] = BigInt(entry.value) + VALUE_OFFSET;
  });
  return witness;
}

// Bit layout of the packed commitment (widths must stay injective):
//   bits 0-7   schema version
//   bits 8-23  device id
//   bits 24-31 panel code
//   slot i (i = 0..5), starting at bit 32 + 27*i:
//     bits +0..+23   value_shifted (24 bits)
//     bits +24..+26  unit code (3 bits)
// Highest bit in use: 193, so it fits in one BN254 Field element.
export const SLOT_START = 32;
export const SLOT_BITS = 27;

/** Packed commitment. Must match the bit layout in circuit/src/main.nr. */
export function commitment(witness) {
  let c =
    BigInt(witness.schema_version) +
    BigInt(witness.device_id) * 2n ** 8n +
    BigInt(witness.panel_code) * 2n ** 24n;
  ANALYTES.forEach((a, i) => {
    const base = BigInt(SLOT_START + SLOT_BITS * i);
    c += BigInt(witness[`v_${a.key}`]) * 2n ** base;
    c += BigInt(witness[`u_${a.key}`]) * 2n ** (base + 24n);
  });
  return "0x" + c.toString(16).padStart(64, "0");
}

/** Commitment of a record, as the verifier computes it from what it received. */
export function commitmentOfRecord(record) {
  return commitment(toWitness(record));
}

export function proverToml(witness) {
  const lines = [
    `schema_version = ${witness.schema_version}`,
    `device_id = ${witness.device_id}`,
    `panel_code = ${witness.panel_code}`,
  ];
  for (const a of ANALYTES) {
    lines.push(`u_${a.key} = ${witness[`u_${a.key}`]}`);
    lines.push(`v_${a.key} = "${witness[`v_${a.key}`].toString()}"`);
  }
  return lines.join("\n") + "\n";
}
