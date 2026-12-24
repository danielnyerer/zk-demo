# Pi -> proof -> verifier: synthetic record demo

This is stage 1 of our MVP plan: **the Pi makes a proof, the server will then check it**.
There is no analyzer, no AI and no TEE (Trusted Execution Environment). The data is synthetic.

```text
fixtures/record.json
   -> Pi: check the record, build the witness
   -> Pi: bb prove, bound to a commitment of the record
   -> Pi: POST record + commitment + proof
   -> server: rebuild the commitment, verify with the pinned key
   -> ACCEPTED / REJECTED
```

## 1. What this proves,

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
| **record** | the JSON object. One device reading, one value. |
| **circuit** | the small program in `circuit/src/main.nr`. It takes the record fields as private inputs and does the checks. |
| **witness** | the record fields in the form the circuit reads them. `nargo execute` writes it. It is **not** a proof. |
| **proof** | the bytes from `bb prove`. They show that the circuit accepted a witness, without showing the witness. Here the record is sent anyway, so secrecy is not the point. |
| **public input** | the one number the circuit makes public: the packed commitment. |
| **commitment** | a single number built from every field of the record. Change one field and the number changes. |
| **verification key (vk)** | the key that checks proofs. It is **pinned**: the server keeps its own copy in `server/keys/vk` and the Pi never sends one. |
| **pinned** | fixed to a known version or value. Small changes in a tool or a circuit change the vk. |
|**analyser**| the machine in a medical laboratory that tests a patient’s sample and produces results.|

## 3. What the proof says

> "This record uses the supported schema and the supported test and unit codes.
> Its values are inside the defined limits. And the proof is bound to this exact
> record."

The circuit checks these rules (`circuit/src/main.nr`):

- `schema_version` is 1.
- `device_id` is 0 to 65535.
- `test_code` is 1, 2 or 3. `unit_code` is 1, 2 or 3.
- `scale` is 0 to 6.
- `value` is -1 000 000 to +1 000 000, after the shift.
- Every field fits its bit width, so the packing below cannot mix two records.

It does **not** say that a real analyzer made the data, or that the JSON parser
worked correctly, or that the server never sees the data.

## 4. The commitment, and why the server must rebuild it

The commitment is one number. First, shift the value so it is never negative:

```text
value_shifted = value + 1_000_001
```

Then pack the fields into one integer, mod the BN254 field:

```text
schema | device(16) | test | unit | value_shifted(24) | scale
```

`shared/record.mjs` builds it in JavaScript. `circuit/src/main.nr` builds the
same number in Noir. The two layouts must stay identical.

The order of trust matters:

1. The server receives the record.
2. The server computes the commitment **from that record**.
3. The server uses **that** number as the public input to `bb verify`.
4. The Pi's own commitment is only compared. If it differs, the server rejects
   the package before it calls `bb`.

So a Pi cannot send a good proof for record A and the record B it wants to
claim. The proof is tied to the bytes the server actually received.

The check is in `server/verify.mjs`, 
step 2. The Pi cannot send a key either:
`VK_PATH` is a file on the server. If a Pi could send its own key, it could make
its own circuit with no rules and prove anything. That is why the key is pinned
and the hash is printed at startup.

## 5. Steps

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

Writes two things:

- `circuit/target/record_proof.json`: the compiled circuit.
- `server/keys/vk`: the verification key, plus its hash in `vk_hash`.

This step exists to check a match. If you build on two machines, the vk file must
be the same on both. Here it is always:

```text
5d8f3cee1a553749d145de154449fb40565e1f1ecd9e438ed70708d12389a742
```

Compare it with `sha256sum server/keys/vk`. A different hash means a different
circuit or a different tool version, and the server will reject every proof.
Keep `server/keys/vk` with the server only.

### Step 3: run the server

```bash
npm run server                    # listens on http://0.0.0.0:3100
curl -s localhost:3100/health
```

`/health` prints the circuit version and the vk hash. The server keeps running
in that terminal by design. Use a second terminal for the next steps.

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
server http://127.0.0.1:3100/verify -> 200
{"status":"ACCEPTED","reasons":[],"ms":47}
```

### Step 5: tests

```bash
npm test
```

Six tests run. One uses the honest record and the proof for it. Five send
tampered or wrong input:

| test | what it shows |
| --- | --- |
| valid record and proof | the honest path gives `ACCEPTED` |
| value changed after proving | the rebuilt commitment no longer matches |
| wrong commitment | the claimed number is compared and rejected |
| invalid proof bytes | `bb verify` fails on a damaged proof |
| unsupported test code | the record fails the rules before any proof work |
| wrong circuit version | the label must be `record_proof/v1` |

The first four are the ones that matter for security. The last two are cheap
label and policy checks.

## 6. What the numbers mean

Measured on the x86 development machine, not on a Pi:

| step | time | note |
| --- | --- | --- |
| `nargo execute` (witness) | about 1 s | one time per record, not a proof |
| `bb prove` | about 0.2 s | this is the cost that moves to the Pi |
| proof size | 14 656 bytes | the Pi must send this, so its uplink matters |
| `bb verify` on the server | about 50 ms | cheap, so the server stays simple |

Proof size is fixed by the circuit, not by the data. A larger proof costs more
to send, and a bigger circuit costs more to prove. Both costs follow the
circuit, so watch them when the circuit grows.

This says nothing about the Pi. The Pi has an ARM CPU, less memory and possible
throttling. Treat the ARM64 run as a go/no-go test, not as a detail.

## 7. Problems you can hit

| message | cause | fix |
| --- | --- | --- |
| `UNC paths are not supported` and `C:\Windows\server\server.mjs` | WSL used the Windows `npm` | use the Linux Node, see section 8 |
| `build-circuit.sh failed`, `null !== 0` | the script had no execute permission | call it with `bash`, as the repo now does |
| `command not found: nargo` or `bb` | toolchain is not on `PATH` | `export PATH="$HOME/.bb:$HOME/.nargo/bin:$PATH"`, or use `setup-toolchain.sh` |
| `UltraHonk public inputs file size must be a multiple of 32 bytes` | the public input was sent as text | send 32 raw bytes, as `server/verify.mjs` does |
| `proof verification failed` | other circuit, other tool version or other key | rebuild with the pinned versions and compare the vk hash |
| `commitment mismatch` | the record and the proof do not belong together | expected: this is the binding check at work |

## 8. Windows and WSL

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

## 9. Move to the Pi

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

## 10. Limits of this demo

- The server receives the record. This proves **integrity binding**: the record
  and the proof belong together. It does not prove privacy from the server.
- The record is synthetic. The limits and the allow-lists are made up.
- A proof of this shape shows that the checks ran on the given numbers. It does
  not show where the numbers came from. That is what the later stages (analyzer
  signature, AI, TEE) are for.
- Keep the endpoint on the local network. Do not expose it publicly.
- The vk must travel with the server. If an attacker can replace
  `server/keys/vk`, the whole check means nothing. Compare its hash out of band.
- Nothing has run on a real Pi. All timings are from x86.
- There is no analyzer, no AI stage and no TEE.
- There is no authentication on `/verify`, and no rate limit.
- The record holds one observation. More observations need a longer circuit and
  a wider commitment.
