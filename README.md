# Pi -> proof -> verifier: synthetic blood count demo

> **New here? Start with [`GUIDE.md`](GUIDE.md)** — a step-by-step walkthrough
> of the whole process (concepts, install, build, prove, tamper experiments,
> moving to the Pi). This README is the reference underneath it.

This is stage 1 of our MVP plan: **the Pi makes a proof, the server will then check it**.
There is no analyzer, no AI and no TEE (Trusted Execution Environment). The data is synthetic.

The record is a complete blood count (CBC): six analytes, each with a LOINC code
and a UCUM unit. LOINC is the standard code for a lab test. UCUM is the standard
code for a unit.

```text
fixtures/record.json
   -> Pi: check the record, build the witness
   -> Pi: bb prove, bound to a commitment of the record
   -> Pi: POST record + commitment + proof
   -> server: rebuild the commitment, verify with the pinned key
   -> ACCEPTED / REJECTED
```

## 1. What this proves

The Pi sends four things: the record, a number called the commitment, a proof,
and two version labels. The server does not trust any of them. It reads the
record, computes the commitment itself, and runs `bb verify` with **its own**
verification key. `ACCEPTED` means one thing only: a proof exists for this
exact record, made with this exact circuit, and the proof came with the key that
the server knows. It does **not** mean that a real analyzer measured the data,
and it does not hide the data from the server.

## 2. Words used here

| word | what it means in this demo |
| --- | --- |
| **record** | the JSON object. One device reading of one blood count. |
| **analyte** | one measured item in the blood count, for example white blood cells. |
| **LOINC** | the standard code for a lab test. `718-7` means hemoglobin. |
| **UCUM** | the standard code for a unit. `g/dL` means grams per decilitre. |
| **panel** | the set of analytes measured together. Here it is the six-part blood count. |
| **circuit** | the small program in `circuit/src/main.nr`. It takes the record fields as private inputs and does the checks. |
| **witness** | the record fields in the form the circuit reads them. `nargo execute` writes it. It is **not** a proof. |
| **proof** | the bytes from `bb prove`. They show that the circuit accepted a witness, without showing the witness. Here the record is sent anyway, so secrecy is not the point. |
| **public input** | the one number the circuit makes public: the packed commitment. |
| **commitment** | a single number built from every field of the record. Change one field and the number changes. |
| **verification key (vk)** | the key that checks proofs. It is **pinned**: the server keeps its own copy in `server/keys/vk` and the Pi never sends one. |
| **pinned** | fixed to a known version or value. Small changes in a tool or a circuit change the vk. |
| **analyser** | the machine in a medical laboratory that tests a patient's sample and makes results. |

## 3. The record

`fixtures/record.json`, with one analyte shown:

```json
{
  "schemaVersion": 2,
  "deviceId": 7,
  "panelCode": 1,
  "analytes": [
    { "loinc": "6690-2", "unitCode": 1, "value": 750, "scale": 2 },
    ...
  ]
}
```

`value` is an integer. `value / 10^scale` is the number in the unit, so
`750` with `scale` 2 means 7.50. The six analytes have a fixed order:

| place | LOINC | analyte | unit | value | limits |
| --- | --- | --- | --- | --- | --- |
| 0 | 6690-2 | white blood cells | 10*3/uL (1) | 7.50 | 0.10 to 500.00 |
| 1 | 789-8 | red blood cells | 10*6/uL (2) | 4.80 | 0.10 to 10.00 |
| 2 | 718-7 | hemoglobin | g/dL (3) | 14.30 | 0.10 to 30.00 |
| 3 | 4544-3 | hematocrit | % (4) | 42.1 | 1.0 to 80.0 |
| 4 | 777-3 | platelets | 10*3/uL (1) | 245.00 | 1.00 to 2000.00 |
| 5 | 787-2 | mean cell volume | fL (5) | 87.7 | 20.0 to 200.0 |

The order, the codes, the units, the scales and the limits all live in
`ANALYTES` in `shared/record.mjs`. The circuit holds the same limits. Change one
side, change the other, or every proof is rejected.

## 4. What the proof says

> "This record is a supported panel. Each analyte uses the LOINC and unit code
> that belongs in its place. Each value is inside the reportable limit. And the
> proof is bound to this exact record."

The circuit checks these rules (`circuit/src/main.nr`):

- `schema_version` is 2 and `panel_code` is 1.
- `device_id` is 0 to 65535.
- In each of the six places: the unit code is the expected one, and the value is
  inside the limit for that analyte.
- Each value fits its 24-bit slot, so the packing below cannot mix two records.

It does **not** say that a real analyzer made the data, that the value is
clinically right, or that the JSON parser worked correctly.

## 5. The commitment, and why the server must rebuild it

The commitment is one number. First, shift each value so it is never negative:

```text
value_shifted = value + 1_000_001
```

Then pack the fields into one integer, mod the BN254 field:

```text
bits 0-7    schema version
bits 8-23   device id
bits 24-31  panel code
slot 0..5   start at bit 32 + 27*i:
              +0..+23   value_shifted (24 bits)
              +24..+26  unit code (3 bits)
```

The highest bit in use is 193, so the number fits in one field element. Each of
the six slots has its own value and unit, so the order of the analytes is part of
the commitment. Swap two analytes and the number changes.

`shared/record.mjs` builds it in JavaScript. `circuit/src/main.nr` builds the
same number in Noir. The two layouts must stay identical.

The order of trust matters:

1. The server receives the record.
2. The server checks the schema, the codes and the limits.
3. The server computes the commitment **from that record**.
4. The server uses **that** number as the public input to `bb verify`.
5. The Pi's own commitment is only compared. If it differs, the server rejects
   the package before it calls `bb`.

So a Pi cannot send a good proof for record A and the record B it wants to
claim. The proof is tied to the bytes the server actually received.

The check is in `server/verify.mjs`, step 2. The Pi cannot send a key either:
`VK_PATH` is a file on the server. If a Pi could send its own key, it could make
its own circuit with no rules and prove anything. That is why the key is pinned
and the hash is printed at startup.

## 6. Steps

### Step 1: toolchain (pinned)

```bash
bash scripts/setup-toolchain.sh   # nargo 1.0.0, bb 6.0.0 (matching pair)
nargo --version && bb --version
```

`nargo` compiles the circuit and builds the witness. `bb` makes and checks the
proof. They must match. The pin is real: `nargo` must print `1.0.0` and `bb`
must print `6.0.0`. A different `nargo` can change the circuit and the vk.

Call the `.sh` files with `bash`. If you copied the files instead of using git,
the execute permission can be missing. `npm run build:circuit` uses `bash` for
this reason. The test does the same.

### Step 2: build the circuit and the pinned key

```bash
npm run build:circuit
```

Writes three things:

- `circuit/target/record_proof.json`: the compiled circuit.
- `server/keys/vk`: the verification key.
- `server/keys/vk_hash`: the sha256 of `vk`, as text. The server prints the same
  hash at startup and at `/health`, so you can compare it.

This step exists to check a match. If you build on two machines with the pinned
toolchain, the vk file must be the same on both — so compare the two machines'
hashes with each other:

```bash
cat server/keys/vk_hash
sha256sum server/keys/vk   # must print the same hash
```

There is no magic constant to memorise: the correct hash is whatever your
pinned build produces, and `build-circuit.sh` now writes it to `vk_hash`
(it previously did not, and the committed `vk`/`vk_hash` pair had drifted
apart — regenerate both with this step before trusting either). A hash that
differs between two pinned builds means a different circuit or tool version,
and the server will reject every proof. Keep `server/keys/vk` with the server only.

### Step 3: run the server

```bash
npm run server                    # listens on http://0.0.0.0:3100
curl -s localhost:3100/health
```

`/health` prints the circuit version (`cbc_proof/v2`) and the vk hash. The server
keeps running in that terminal by design. Use a second terminal for the next
steps.

### Step 4: prove and send (the Pi step)

```bash
node scripts/prove.mjs fixtures/record.json http://127.0.0.1:3100/verify
```

This runs three things in order:

1. `nargo execute`: builds the witness. This is **not** a proof.
2. `bb prove`: makes the proof. This is the step that must run on the Pi.
3. `POST /verify`: sends the record, the commitment and the proof.

It prints the witness time, the **proof** time, the proof size, the commitment,
and then the server answer. A good answer looks like:

```text
witness built in 1443 ms (not a proof)
proof generated in 182 ms, 14656 bytes
commitment 0x000000000000000287a2d710fa1f581e87ccc3d1f5d07a21090f452f01000702
server http://127.0.0.1:3100/verify -> 200
{"status":"ACCEPTED","reasons":[],"ms":52}
```

### Step 5: tests

```bash
npm test
```

Sixteen tests run in total. One uses the honest record and the proof for it.
Eight send tampered or wrong input (`test/verify.test.mjs`, needs nargo + bb).
Seven more (`test/record.test.mjs`, run anytime with `npm run test:record`)
cover the record rules and the pinned commitment value with no toolchain at all:

| test | what it shows |
| --- | --- |
| valid CBC record and proof | the honest path gives `ACCEPTED` |
| one analyte value changed | the rebuilt commitment no longer matches |
| analytes swapped | the LOINC check catches the wrong place |
| wrong commitment | the claimed number is compared and rejected |
| invalid proof bytes | `bb verify` fails on a damaged proof |
| unsupported LOINC code | the record fails the rules before any proof work |
| wrong unit for an analyte | the unit must belong to the analyte |
| value outside the limit | the reportable limit is enforced |
| wrong circuit version | the label must be `cbc_proof/v2` |

The first five are the ones that matter for security. The rest are cheap policy
and label checks.

## 7. What the numbers mean

Measured on the x86 development machine, not on a Pi:

| step | time | note |
| --- | --- | --- |
| `nargo execute` (witness) | about 1.4 s | one time per record, not a proof |
| `bb prove` | about 0.2 s | this is the cost that moves to the Pi |
| proof size | 14 656 bytes | the Pi must send this, so its uplink matters |
| `bb verify` on the server | about 50 ms | cheap, so the server stays simple |

Proof size follows the tool and the circuit, not the data. In this test the
six-part blood count circuit gave the same 14 656 bytes as the older one-value
circuit, because the two circuits have almost the same size. A much bigger
circuit will grow the proof.

This says nothing about the Pi. The Pi has an ARM CPU, less memory and possible
throttling. Treat the ARM64 run as a go/no-go test, not as a detail.

## 8. Problems you can hit

| message | cause | fix |
| --- | --- | --- |
| `UNC paths are not supported` and `C:\Windows\server\server.mjs` | WSL used the Windows `npm` | use the Linux Node, see section 9 |
| `build-circuit.sh failed`, `null !== 0` | the script had no execute permission | call it with `bash`, as the repo now does |
| `command not found: nargo` or `bb` | toolchain is not on `PATH` | `export PATH="$HOME/.bb:$HOME/.nargo/bin:$PATH"`, or use `setup-toolchain.sh` |
| `UltraHonk public inputs file size must be a multiple of 32 bytes` | the public input was sent as text | send 32 raw bytes, as `server/verify.mjs` does |
| `proof verification failed` | other circuit, other tool version or other key | rebuild with the pinned versions and compare the vk hash |
| `commitment mismatch` | the record and the proof do not belong together | expected: this is the binding check at work |
| `unitCode must be 3 (g/dL) for 718-7` | the unit does not belong to the analyte | use the unit in section 3 |
| `value must be an integer in [...]` | the value is outside the reportable limit | check the limit in section 3 |

## 9. Windows and WSL

**Save the project folder inside the WSL filesystem** — e.g. `~/zk-demo`
(`/home/<you>/zk-demo`) — **not** on the Windows drive (`/mnt/c/...`).
The toolchain (`nargo`/`bb`), the `bash` scripts, file permissions and
`sha256sum` are all Linux tools; a folder on `/mnt/c/` is slow, can mangle
permissions and line endings, and tends to make WSL reach for the Windows
Node/npm. If you already unzipped/cloned it onto `C:\`, move it with:

```bash
mv /mnt/c/Users/<you>/zk-demo ~/zk-demo   # adjust the source path
cd ~/zk-demo && pwd                       # must print /home/<you>/zk-demo
```

(Clone directly into WSL instead: `cd ~ && git clone ...` — see GUIDE.md.)
In Windows Explorer the same folder appears at
`\\wsl$\<distro>\home\<you>\zk-demo`; in VS Code, opening it from inside WSL
(`code .`) keeps the editor attached to the Linux side.

Run these commands inside WSL, and use the Linux Node. If WSL uses the Windows
Node, `npm run server` fails with `UNC paths are not supported` and a path
`C:\Windows\server\server.mjs`.

Check which Node you have:

```bash
which -a node npm
```

A path that starts with `/mnt/c/` is the Windows Node. Install the Linux Node
with nvm, then open a new shell:

```bash
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
exec bash
nvm install 22
nvm use 22
```

`which node` must then print a path under `/home/...`. Run `nvm use 22` in each
new shell.

`npm run server` stays in the terminal by design. Use a second terminal for
`curl` and `node scripts/prove.mjs`.

## 10. Move to the Pi

1. `uname -m` must print `aarch64` (64-bit OS).
2. Run `bash scripts/setup-toolchain.sh` on the Pi. `bbup` installs the
   `linux-arm64` build. If no prebuilt binary exists for your version, you must
   build `bb` from source. Test this early.
3. Copy the repo, then run `npm run build:circuit` on the Pi and compare the vk
   hash with the server's. Different versions produce a different vk, and the
   server will reject the proof.
4. Run `node scripts/prove.mjs fixtures/record.json http://<laptop-ip>:3100/verify`.
5. Record: proof time, peak memory (`/usr/bin/time -v`), proof size, throttling
   or `Out of memory` messages.

The server stays on the laptop. The Pi only needs Node, `nargo` and `bb`.

## 11. Limits of this demo

- The server receives the record. This proves **integrity binding**: the record
  and the proof belong together. It does not prove privacy from the server.
- The record is synthetic. The limits are made up. Real reportable limits come
  from the lab that runs the analyzer.
- A proof of this shape shows that the checks ran on the given numbers. It does
  not show where the numbers came from. That is what the later stages (analyzer
  signature, AI, TEE) are for.
- The panel is fixed at six analytes in a fixed order. A different panel needs a
  new schema, a new circuit and a new vk.
- Keep the endpoint on the local network. Do not expose it publicly.
- The vk must travel with the server. If an attacker can replace
  `server/keys/vk`, the whole check means nothing. Compare its hash out of band.
- Nothing has run on a real Pi. All timings are from x86.
- There is no analyzer, no AI stage and no TEE.
- There is no authentication on `/verify`, and no rate limit.
