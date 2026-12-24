// Proof statement:
// "This record is a supported panel, each analyte uses the supported LOINC and
//  unit code for its place, each value is inside the reportable limit, and the
//  proof is bound to this exact record."
//
// The witness is a complete blood count: six analytes in a fixed order.
// The proof says nothing about a real analyzer or about how the JSON was parsed.
// Every witness field is a bounded integer. There are no free-text fields.

global SUPPORTED_SCHEMA: u32 = 2;
global MAX_DEVICE_ID: u32 = 65535;
global SUPPORTED_PANEL: u32 = 1;
// Shifted value = value + VALUE_OFFSET, so the witness is never negative.
global VALUE_OFFSET: u64 = 1000001;
// Each slot holds 24 bits of value, so the packing cannot mix two records.
global VALUE_LIMIT: u64 = 16777216; // 2^24

global B8: Field = 256; // 2^8
global B24: Field = 16777216; // 2^24
global B27: Field = 134217728; // 2^27
global B32: Field = 4294967296; // 2^32

// Unit code and reportable limits for one analyte. The order and the numbers
// must match ANALYTES in shared/record.mjs.
fn check_analyte(unit_code: u32, value_shifted: u64, expected_unit: u32, min_value: u64, max_value: u64) {
    assert(unit_code == expected_unit);
    assert(value_shifted >= VALUE_OFFSET + min_value);
    assert(value_shifted <= VALUE_OFFSET + max_value);
    assert(value_shifted < VALUE_LIMIT);
}

fn main(
    schema_version: u32,
    device_id: u32,
    panel_code: u32,
    u_wbc: u32,
    v_wbc: u64,
    u_rbc: u32,
    v_rbc: u64,
    u_hgb: u32,
    v_hgb: u64,
    u_hct: u32,
    v_hct: u64,
    u_plt: u32,
    v_plt: u64,
    u_mcv: u32,
    v_mcv: u64,
) -> pub Field {
    // Supported schema, panel and device range.
    assert(schema_version == SUPPORTED_SCHEMA);
    assert(panel_code == SUPPORTED_PANEL);
    assert(device_id <= MAX_DEVICE_ID);

    // Place 0: 6690-2 white blood cells, 10*3/uL (unit 1), 0.10 to 500.00.
    check_analyte(u_wbc, v_wbc, 1, 10, 50000);
    // Place 1: 789-8 red blood cells, 10*6/uL (unit 2), 0.10 to 10.00.
    check_analyte(u_rbc, v_rbc, 2, 10, 1000);
    // Place 2: 718-7 hemoglobin, g/dL (unit 3), 0.10 to 30.00.
    check_analyte(u_hgb, v_hgb, 3, 10, 3000);
    // Place 3: 4544-3 hematocrit, % (unit 4), 1.0 to 80.0.
    check_analyte(u_hct, v_hct, 4, 10, 800);
    // Place 4: 777-3 platelets, 10*3/uL (unit 1), 1.00 to 2000.00.
    check_analyte(u_plt, v_plt, 1, 100, 200000);
    // Place 5: 787-2 mean cell volume, fL (unit 5), 20.0 to 200.0.
    check_analyte(u_mcv, v_mcv, 5, 200, 2000);

    // Deterministic packed commitment over the private witness.
    // Slot i starts at bit 32 + 27*i: value in 24 bits, unit in the next 3.
    let p0: Field = B32;
    let p1: Field = p0 * B27;
    let p2: Field = p1 * B27;
    let p3: Field = p2 * B27;
    let p4: Field = p3 * B27;
    let p5: Field = p4 * B27;

    let commitment: Field = (schema_version as Field)
        + (device_id as Field) * B8
        + (panel_code as Field) * B24
        + (v_wbc as Field) * p0
        + (u_wbc as Field) * p0 * B24
        + (v_rbc as Field) * p1
        + (u_rbc as Field) * p1 * B24
        + (v_hgb as Field) * p2
        + (u_hgb as Field) * p2 * B24
        + (v_hct as Field) * p3
        + (u_hct as Field) * p3 * B24
        + (v_plt as Field) * p4
        + (u_plt as Field) * p4 * B24
        + (v_mcv as Field) * p5
        + (u_mcv as Field) * p5 * B24;

    commitment
}
