// Proof statement:
// "This record uses the supported schema and test/unit codes, its values are
//  within the defined bounds, and the proof is bound to this exact record."
//
// The proof says nothing about a real analyzer or about how the JSON was parsed.
// Every witness field is a bounded integer. There are no free-text fields.

global SUPPORTED_SCHEMA: u32 = 1;
global MAX_DEVICE_ID: u32 = 65535;
global MAX_SCALE: u32 = 6;
global VALUE_ABS_MAX: u64 = 1000000;
// Shifted value = value + VALUE_OFFSET, so the witness is never negative.
global VALUE_OFFSET: u64 = 1000001;

// Bit layout of the packed commitment (widths must stay injective):
//   bits 0-7 schema, 8-23 device, 24-31 test, 32-39 unit,
//   40-63 shifted value, 64-71 scale.

global W8: Field = 256; // 2^8
global W24: Field = 16777216; // 2^24
global W32: Field = 4294967296; // 2^32
global W40: Field = 1099511627776; // 2^40
global W64: Field = 18446744073709551616; // 2^64

fn supported_test_code(code: u32) -> bool {
    (code == 1) | (code == 2) | (code == 3)
}

fn supported_unit_code(code: u32) -> bool {
    (code == 1) | (code == 2) | (code == 3)
}

fn main(
    schema_version: u32,
    device_id: u32,
    test_code: u32,
    unit_code: u32,
    value_shifted: u64,
    scale: u32,
) -> pub Field {
    // Supported schema.
    assert(schema_version == SUPPORTED_SCHEMA);

    // Values fit their fixed bit widths, so the packing below is injective.
    assert(device_id <= MAX_DEVICE_ID);
    assert(test_code < 256);
    assert(unit_code < 256);
    assert(scale <= MAX_SCALE);
    assert(value_shifted >= VALUE_OFFSET - VALUE_ABS_MAX);
    assert(value_shifted <= VALUE_OFFSET + VALUE_ABS_MAX);

    // Allow-lists for the codes used in this demo.
    assert(supported_test_code(test_code));
    assert(supported_unit_code(unit_code));

    // Deterministic packed commitment over the private witness.
    let commitment: Field = (schema_version as Field)
        + (device_id as Field) * W8
        + (test_code as Field) * W24
        + (unit_code as Field) * W32
        + (value_shifted as Field) * W40
        + (scale as Field) * W64;

    commitment
}
