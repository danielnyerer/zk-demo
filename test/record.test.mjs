// Fast unit tests for the record rules only. No nargo/bb needed:
// these run anywhere Node >= 22 runs, so use them as the first feedback
// loop while the toolchain installs. The full proof tests are in
// test/verify.test.mjs (npm test runs both files).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ANALYTES,
  commitmentOfRecord,
  toWitness,
  validateRecord,
} from "../shared/record.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = JSON.parse(await readFile(path.join(ROOT, "fixtures", "record.json"), "utf8"));

// Pinned by the bit layout in shared/record.mjs + circuit/src/main.nr.
// If this changes, the witness encoding changed: update the circuit too.
const EXPECTED_COMMITMENT =
  "0x000000000000000287a2d710fa1f581e87ccc3d1f5d07a21090f452f01000702";

test("fixture record is valid", () => {
  assert.deepEqual(validateRecord(fixture), []);
});

test("witness shifts every value by the offset (never negative)", () => {
  const w = toWitness(fixture);
  for (const a of ANALYTES) {
    assert.equal(Number(w[`v_${a.key}`]), fixture.analytes[ANALYTES.indexOf(a)].value + 1000001);
    assert.equal(w[`u_${a.key}`], a.unitCode);
  }
});

test("commitment of the fixture matches the pinned value", () => {
  assert.equal(commitmentOfRecord(fixture), EXPECTED_COMMITMENT);
});

test("changing any one analyte value changes the commitment", () => {
  for (let i = 0; i < fixture.analytes.length; i++) {
    const tampered = structuredClone(fixture);
    tampered.analytes[i].value += 1;
    assert.notEqual(commitmentOfRecord(tampered), EXPECTED_COMMITMENT, `analyte ${i}`);
  }
});

test("swapping two analytes fails validation (order is part of the format)", () => {
  const tampered = structuredClone(fixture);
  [tampered.analytes[0], tampered.analytes[1]] = [tampered.analytes[1], tampered.analytes[0]];
  assert.match(validateRecord(tampered).join(" "), /loinc must be/);
  // commitmentOfRecord refuses it outright rather than packing a bad record.
  assert.throws(() => commitmentOfRecord(tampered), /invalid record/);
});

test("each rule rejects independently", () => {
  const cases = [
    [(r) => (r.schemaVersion = 1), /unsupported schemaVersion/],
    [(r) => (r.deviceId = 70000), /deviceId must be/],
    [(r) => (r.panelCode = 9), /panelCode not supported/],
    [(r) => (r.analytes[2].loinc = "1234-5"), /718-7/],
    [(r) => (r.analytes[2].unitCode = 1), /unitCode must be 3/],
    [(r) => (r.analytes[2].scale = 1), /scale must be 2/],
    [(r) => (r.analytes[1].value = 9900), /value must be an integer in/],
    [(r) => (r.analytes.pop()), /analytes must be an array of 6/],
  ];
  for (const [mutate, pattern] of cases) {
    const tampered = structuredClone(fixture);
    mutate(tampered);
    assert.match(validateRecord(tampered).join(" "), pattern);
  }
});

test("toWitness refuses an invalid record instead of proving garbage", () => {
  const tampered = structuredClone(fixture);
  tampered.analytes[1].value = 9900; // red blood cells 99.00, limit is 10.00
  assert.throws(() => toWitness(tampered), /invalid record/);
});
