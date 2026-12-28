# Start here: build this zero-knowledge project step by step

This guide takes you from zero to a working proof — on your laptop first,
then on a Raspberry Pi — using the code already in this repository.
It assumes no prior zero-knowledge (ZK) experience. Every phase ends with
**"You know it worked when…"** so you never have to guess.

The deep reference (exact limits, troubleshooting table, security notes)
is [`README.md`](README.md). This file is the walkthrough; the README is the manual.

---

## Phase 0 — What you are building (and how your literature findings fit)

### 0.1 The one-sentence version

> A small device (the Pi) proves, in zero knowledge, that a blood-test record
> follows the rules — correct tests, correct units, values in range — and a
> server checks that proof and answers `ACCEPTED` or `REJECTED`.

```text
fixtures/record.json                     (synthetic CBC blood count)
   │
   ▼  Pi side  (the prover — the expensive part, runs on the Pi)
   ├─ 1. check the record          shared/record.mjs
   ├─ 2. build the "witness"       nargo execute      (NOT a proof yet)
   ├─ 3. generate the proof        bb prove           (~14.6 KB)
   └─ 4. POST record+commitment+proof ──────────────┐
                                                    ▼
                                   server side (the verifier — cheap)
                                   ├─ 5. re-check the record
                                   ├─ 6. recompute the commitment itself
                                   └─ 7. bb verify with the server's own pinned key
                                                    ▼
                                          ACCEPTED / REJECTED
```

### 0.2 Reconciling your research with this codebase

Your literature search was about ZK in general. This repo already made the
engineering choices for you. Here is the mapping, so the papers don't send
you down the wrong path:

| Your findings (generic literature) | What this project does | Why |
| --- | --- | --- |
| Pick a proof system: Groth16 SNARK vs STARK vs PLONK | **Noir circuit + Barretenberg (`bb`), UltraHonk prover** | Groth16 proofs are tiny (~200 B) but need a per-circuit trusted-setup ceremony. UltraHonk (PLONK-family) needs no such ceremony here — `bb write_vk` derives the verification key deterministically from the circuit — at the cost of a bigger proof (~14,656 bytes). For a first Pi demo, developer speed beats proof size. |
| Express the computation as a circuit (e.g. Circom → R1CS) | `circuit/src/main.nr` in **Noir** | Same idea, friendlier language: you write plain assertions (`assert(value in range)`) and the compiler turns them into a circuit. No hand-written constraints. |
| Prototype on a PC first | Phases 1–3 below, all on your laptop | Never debug a circuit and a Pi at the same time. |
| Verification is the light part; proving is heavy (NTT + multi-scalar multiplication) | Prover (`nargo`+`bb prove`) goes on the Pi; verifier (`bb verify`, ~50 ms on x86) stays on the server | Exactly the pattern your IoT/ZK papers describe. Proving on a Pi is the open question this demo measures. |
| Test the circuit/compiler, not just the maths | 16 tests: 7 record-rule tests + 9 proof/tamper tests | Most real ZK bugs are "the circuit didn't say what I meant". The tamper tests exist to prove the *binding* works. |

**Bottom line:** don't start with Circom/Groth16. Start here, get the loop
record → proof → verdict working, measure it on the Pi, and only revisit the
proof-system choice with real numbers in hand (Phase 7 shows how).

### 0.3 Five words you must own before touching code

| Word | Plain-English meaning | In this repo |
| --- | --- | --- |
| **record** | The data being checked. | `fixtures/record.json` — one synthetic complete blood count (CBC): 6 analytes (WBC, RBC, hemoglobin, hematocrit, platelets, MCV), each a value + a LOINC lab code + a UCUM unit code. |
| **witness** | The private inputs fed to the circuit, in the circuit's format. Building it (`nargo execute`) is **not** proving. | `shared/record.mjs` (`toWitness`) → `circuit/Prover.toml`. Each value is shifted by +1,000,001 so it is never negative. |
| **circuit** | A tiny program that can only do assertions and arithmetic; it outputs one public number. | `circuit/src/main.nr`. It checks schema/panel/device range, each analyte's unit and reportable limits, then packs everything into the commitment. |
| **proof** | Bytes showing "some witness satisfied this circuit" — without revealing the witness *to the verifier math*. (Here the record is sent anyway, so secrecy is not the point yet — see §8.) | Output of `bb prove`, 14,656 bytes, sent base64-encoded. |
| **commitment** | One number that uniquely packs the whole record. Change any field → different number. | Built identically in JS (`shared/record.mjs`) and in Noir (`main.nr`). For the fixture it is `0x0000…0702` (full value pinned in `test/record.test.mjs`). |

Plus one security word: **pinned verification key (`vk`)**. The server keeps
its own copy in `server/keys/vk` and never accepts a key from the Pi. If the
Pi could supply its own key, it could use an empty circuit that accepts
everything. Pinning the key is what makes the verdict mean anything.

### 0.4 File map — who does what

| File | Role | Read it when |
| --- | --- | --- |
| `fixtures/record.json` | The synthetic record you prove about | Phase 2 |
| `shared/record.mjs` | **Single source of truth**: analyte table (LOINC, unit, scale, limits), validation, witness encoding, commitment packing. Used by *both* sides so they can't drift. | Phase 2 |
| `circuit/src/main.nr` | The circuit. Must contain the *same* limits as `record.mjs`. | Phase 2 |
| `circuit/Nargo.toml` | Circuit package, compiler pinned to 1.0.0 | — |
| `shared/prove.mjs` | Pi-side: record → witness → proof (`generateProof`) | Phase 4 |
| `scripts/prove.mjs` | Pi-side CLI: prove one record file and POST it | Phase 4 |
| `scripts/demo.mjs` | **One-command demo**: starts server, proves, checks honest=ACCEPTED and tampered=REJECTED | Phase 4 |
| `server/server.mjs` | HTTP server: `GET /health`, `POST /verify` on port 3100 | Phase 3 |
| `server/verify.mjs` | Verifier logic: re-validate, rebuild commitment, `bb verify` with pinned key | Phase 5 |
| `server/keys/vk`, `vk_hash` | Pinned verification key + its sha256 fingerprint | Phase 3 |
| `test/record.test.mjs` | 7 tests, no toolchain needed — your fast feedback loop | Phase 2 |
| `test/verify.test.mjs` | 9 tests incl. real proofs and tampering — needs nargo+bb | Phase 6 |
| `scripts/setup-toolchain.sh` | Installs pinned nargo 1.0.0 + bb 6.0.0 (with GitHub-release fallback) | Phase 1 |
| `scripts/build-circuit.sh` | Compiles circuit, regenerates `vk` + `vk_hash` | Phase 3 |

---

## Phase 1 — Install the toolchain (pinned versions matter)

ZK proof formats are **not** stable across tool versions: a different
`nargo` can produce a different circuit and a different `vk`, and then every
proof fails verification. So this project pins an exact pair:

- `nargo 1.0.0` — compiles the Noir circuit, builds the witness
- `bb 6.0.0` (Barretenberg) — proves and verifies

### 1.0 Check what you have

```bash
node --version      # need v22-ish (this repo uses import.meta.dirname, Node ≥ 21)
uname -m            # record this: x86_64 (laptop) or aarch64 (Pi)
pwd                 # Windows/WSL: must be /home/<you>/… — save the folder INSIDE
                    # WSL (~), not on /mnt/c/ (the Windows drive). See README §9.
which -a node npm   # on Windows/WSL: a /mnt/c/ path = Windows Node — fix it (README §9)
```

### 1.1 Install

```bash
npm run setup                       # = bash scripts/setup-toolchain.sh
export PATH="$HOME/.nargo/bin:$HOME/.bb:$PATH"
nargo --version && bb --version     # must print 1.0.0 and 6.0.0
```

The script first tries the upstream installers (`noirup`/`bbup`). If those
hosts are unreachable — common on locked-down networks, some Pi setups, and
sandboxes that only allow `github.com` — it falls back automatically to
downloading the pinned release tarballs from GitHub for your OS/arch
(Linux/macOS × x86_64/ARM64). Same binaries, dumber delivery truck.

> **You know it worked when…** `nargo --version` contains `1.0.0` and
> `bb --version` prints `6.0.0`. If a command is "not found", your PATH export
> didn't survive into this terminal — re-run it in every new terminal.

---

## Phase 2 — Read the record and the rules (no proofs yet)

Do this *before* generating any proof. Most beginner hours are lost proving
records the rules would have rejected for free.

### 2.1 The record

`fixtures/record.json` — one analyte shown, hemoglobin (LOINC `718-7`):

```json
{ "loinc": "718-7", "unitCode": 3, "value": 1430, "scale": 2 }
```

`value` is an integer; the real number is `value / 10^scale` = 1430/100 =
**14.30 g/dL**. Integers-only is deliberate: circuits are happiest with
bounded integers, and floats would be a debugging swamp.

### 2.2 The rules live in exactly two places

- `ANALYTES` in `shared/record.mjs` — order, LOINC, unit code, scale, min/max
  per analyte (WBC 0.10–500.00, RBC 0.10–10.00, Hgb 0.10–30.00, Hct 1.0–80.0,
  platelets 1.00–2000.00, MCV 20.0–200.0, in their UCUM units).
- The same limits inside `check_analyte(...)` calls in `circuit/src/main.nr`.

Change one side without the other and every proof is rejected — by design.
The server enforces the rules itself; the circuit enforces them again inside
the proof. Belt and braces, on purpose.

### 2.3 Run the fast tests

```bash
npm run test:record
```

Seven tests, no `nargo`/`bb` needed: fixture validity, witness shifting,
the pinned commitment value, and each rule rejecting independently
(wrong schema, device id, panel, LOINC, unit, scale, out-of-range value,
missing analyte, swapped analytes).

> **You know it worked when…** `# pass 7 / # fail 0`.
> Hack experiment: edit a value in `fixtures/record.json`, re-run, watch it
> fail — then undo. That failure *is* the validation layer working.

---

## Phase 3 — Build the circuit and pin the key

```bash
npm run build:circuit
cat server/keys/vk_hash
sha256sum server/keys/vk     # must print the same hash as vk_hash
```

This compiles `circuit/src/main.nr` → `circuit/target/record_proof.json` and
derives the verification key `server/keys/vk` (+ its `vk_hash` fingerprint —
`build-circuit.sh` writes both; earlier versions forgot `vk_hash`, which is
how the committed pair drifted apart).

**The two-machine rule:** build on your laptop; the Pi reuses the same compiled
circuit. Compare `vk_hash` across machines — identical hash = identical
circuit = proofs will verify. Different hash = stop and reconcile versions
before debugging anything else.

> **You know it worked when…** the build finishes, `vk_hash` matches
> `sha256sum server/keys/vk`, and you have noted the hash down.

---

## Phase 4 — Prove and verify (the happy path)

### Option A — one command (recommended first run)

```bash
npm run demo
```

`scripts/demo.mjs` does the whole loop for you: preflight checks → starts the
verifier → proves the fixture → POSTs it (expect `ACCEPTED`) → POSTs the same
proof with platelets secretly incremented (expect `REJECTED`) → shuts down.
It needs port 3100 free (or set `PORT=3101 npm run demo`).

### Option B — manually, two terminals (how you'll run it for real later)

Terminal 1 — the verifier (stays running):

```bash
npm run server
curl -s localhost:3100/health
# {"ok":true,"circuitVersion":"cbc_proof/v2","vkHash":"<hash from Phase 3>"}
```

Terminal 2 — the prover (this is the future Pi):

```bash
node scripts/prove.mjs fixtures/record.json http://127.0.0.1:3100/verify
```

Expected shape of the output (timings from the original x86 laptop; yours will differ):

```text
witness built in 1443 ms (not a proof)
proof generated in 182 ms, 14656 bytes
commitment 0x000000000000000287a2d710fa1f581e87ccc3d1f5d07a21090f452f01000702
server http://127.0.0.1:3100/verify -> 200
{"status":"ACCEPTED","reasons":[],"ms":52}
```

Read that output like a scientist — each line is a different cost centre:

| Line | What it tells you |
| --- | --- |
| `witness built in … ms` | Circuit execution only. **Not a proof.** Never report this as "proving time". |
| `proof generated in … ms, 14656 bytes` | The real Pi cost: time + upload size per record. |
| `commitment 0x000…0702` | The one public number. Must equal what the server recomputes. |
| server `200 ACCEPTED` | `bb verify` passed against the pinned key for *this* commitment. |

> **You know it worked when…** honest record → `ACCEPTED`, and the demo's
> tampered record → `REJECTED` with `commitment mismatch`.

---

## Phase 5 — Understand *why* tampering fails (the security core)

Run the demo's tamper step in your head against `server/verify.mjs`:

1. **Labels** — `circuitVersion`/`schemaVersion` must match, else reject.
2. **Record rules** — server re-validates the received record (LOINC order,
   units, scales, limits). Swapped analytes die here.
3. **Rebuild the commitment from the received record** and compare with the
   claimed one. Change platelets after proving → rebuilt ≠ claimed → reject
   *before any cryptography*. This is the binding: the proof is tied to the
   exact bytes received.
4. **Verify the proof** with the server's pinned `vk` and the *recomputed*
   commitment as the public input. Even a forged commitment can't help: a
   proof made for record A does not verify for record B.
5. **The Pi never sends a key.** `VK_PATH` is a file on the server.

Try each attack yourself (edit, re-prove or not, re-post) — the 9 tests in
`test/verify.test.mjs` are a checklist of attacks that must fail:

valid proof ✓ · value changed ✗ · analytes swapped ✗ · wrong commitment ✗ ·
corrupted proof bytes ✗ · bad LOINC ✗ · wrong unit ✗ · out-of-limit ✗ ·
wrong circuit version ✗

> **You know it worked when…** you can explain, without looking, why
> "send good proof for A + record B" fails (step 3) and why "send your own
> vk" is impossible (step 5).

---

## Phase 6 — Full test suite

```bash
npm test     # 7 record tests + 9 proof/tamper tests = 16
```

`test/verify.test.mjs` rebuilds the circuit, generates a real proof, then
fires the tamper cases at the verifier logic directly.

> **You know it worked when…** 16 pass, 0 fail.

---

## Phase 7 — Move to the Pi (the go / no-go experiment)

Your literature said proving on microcontrollers is the hard part. This
phase turns that claim into a measurement on *your* board.

1. **Check the board:** `uname -m` must print `aarch64` → you need the
   64-bit OS (Raspberry Pi OS 64-bit). A 32-bit OS gets no prebuilt `bb`.
2. **Install the pinned toolchain on the Pi:** same Phase 1 script
   (`npm run setup`). Test this early — if no prebuilt binary exists for
   your board/OS, that's a project-level blocker, not a detail.
3. **Copy the repo, build, compare hashes:**
   `npm run build:circuit` on the Pi; its `vk_hash` must equal the server's.
4. **Prove from the Pi** (server stays on the laptop):
   `node scripts/prove.mjs fixtures/record.json http://<laptop-ip>:3100/verify`
5. **Measure and record** — fill this table in, don't eyeball it:

   | Metric | How | Pi result | Budget (decide yours) |
   | --- | --- | --- | --- |
   | `nargo execute` time | printed by prove script | | |
   | `bb prove` time | printed by prove script | | |
   | Peak memory | `/usr/bin/time -v node scripts/prove.mjs …` (Maximum resident set size) | | |
   | Proof size | printed (`14656 bytes` on x86) | | uplink? |
   | `bb verify` time | server response `ms` | | |
   | Throttling / heat | `vcgencmd get_throttled` before/after; watch for `Out of memory` | | |

> **You know it worked when…** the Pi's proof is `ACCEPTED` by the laptop
> server and the table above is filled in. That table — not an opinion — is
> what decides Phase 8.

### If the Pi is too slow / runs out of memory

In order of escalating surgery (your papers' menu, applied):

1. **Shrink the circuit's workload** — fewer/smaller checks = faster proving.
2. **Flip the topology** — Pi *verifies* (cheap), server *proves* (expensive).
   Works when the Pi holds the data but a server may compute. (Changes the
   trust story — the server then sees the witness; decide consciously.)
3. **Change proof system** — revisit Groth16 (tiny proofs, trusted setup) vs
   STARK (transparent, big proofs, hash-heavy proving) with your Phase-7
   numbers. Don't switch on literature vibes.
4. **Hardware acceleration** — FPGA/accelerator for NTT + multi-scalar
   multiplication. Research project; last resort, exactly as the papers say.

---

## 8 — What this proof does *not* say (read before demoing to anyone)

- It does **not** hide the record from the server — the record is sent in
  plain JSON. Secrecy is a later stage (send commitment + proof only, keep
  witness on the Pi; the circuit already supports that split).
- It does **not** prove a real analyser measured anything. Anyone can type
  a plausible record. Provenance needs the next stage: analyser signature
  over the record (checked inside/outside the circuit), then AI/TEE stages.
- It does **not** prove clinical correctness. Limits here are synthetic.
- The endpoint has **no authentication and no rate limit** — keep it on a
  LAN. Do not expose port 3100 to the internet.
- If an attacker can replace `server/keys/vk`, all guarantees evaporate.
  Guard that file; compare its hash out-of-band.

---

## Troubleshooting (the greatest hits)

| Symptom | Cause | Fix |
| --- | --- | --- |
| `nargo: command not found` | Toolchain not installed or PATH lost | `bash scripts/setup-toolchain.sh`, then `export PATH="$HOME/.nargo/bin:$HOME/.bb:$PATH"` (every new terminal) |
| `curl: (35) SSL connect error … raw.githubusercontent.com` | Network blocks raw GitHub (seen in restricted sandboxes) | Re-run setup — it now falls back to direct `github.com` release tarballs automatically |
| `UNC paths are not supported`, `C:\Windows\…` | WSL picked the Windows Node | Install Linux Node via nvm; `which node` must be under `/home/…` (README §9) |
| `vk_hash` ≠ `sha256sum server/keys/vk` | Stale/mismatched key pair (the original committed pair had this bug) | `npm run build:circuit` regenerates both; compare hashes across machines |
| `proof verification failed` | Wrong circuit/tool version/key, or tampered proof | Pinned versions everywhere (`nargo 1.0.0`, `bb 6.0.0`); compare `vk_hash` laptop vs Pi |
| `commitment mismatch` | Record and proof don't belong together | Expected when tampering — this is the binding check working |
| `unitCode must be 3 (g/dL) for 718-7` / `value must be an integer in […]` | Record broke the rules in `shared/record.mjs` | Fix the record, or change limits in **both** `record.mjs` and `main.nr` |
| Demo: `verifier did not answer /health` | Port 3100 taken, or manual `npm run server` already running | Stop the other server, or `PORT=3101 npm run demo` |
| Demo: `nargo not found …` / `circuit not built …` | Preflight doing its job | Run the two commands it prints (setup, then `build:circuit`) |
| `UltraHonk public inputs file size must be a multiple of 32 bytes` | Public input sent as text, not 32 raw bytes | Already handled in `server/verify.mjs` (`fieldToBytes`); shown here so you recognise it |
| Pi: no `bb` binary / `Out of memory` | 32-bit OS, or proving exceeds RAM | 64-bit OS first; then measure (Phase 7) and use the Phase-7 fallbacks |

---

## Exercises (in order — each takes minutes, each teaches one layer)

1. **Break a rule cheaply:** change hemoglobin's unit in the fixture →
   `npm run test:record` and `validateRecord` reject it before any proving.
2. **Break the binding:** prove honestly, then increment platelets and
   re-POST → `commitment mismatch`. (The demo does this for you.)
3. **Corrupt the proof:** flip the last byte of a proof → `bb verify` fails.
4. **Change a limit in one place only** (`record.mjs` *or* `main.nr`) →
   watch every proof fail, then fix the other side. Feel why "single source
   of truth" still needs the vk-hash check.
5. **Time it properly:** `/usr/bin/time -v` around `bb prove` on laptop *and*
   Pi; fill the Phase-7 table.
6. **Privacy sketch (paper exercise):** what would the server need to still
   say `ACCEPTED` if the Pi sent *only* commitment + proof? (Hint: it already
   recomputes the commitment — it would stop being able to. Which checks move
   into the circuit, which stay policy?)

## Where to go next

1. **Provenance:** analyser signs the record; verifier checks the signature.
2. **Privacy:** stop sending the record; send commitment + proof only.
3. **Hardening:** auth on `/verify`, rate limiting, TLS, protect `vk`.
4. **New panel:** new schema version + new circuit + new pinned `vk`
   (the old proofs must stop verifying — version labels enforce this).
5. **The Pi table:** decide prover-on-Pi vs verifier-on-Pi with Phase-7 numbers.

Good luck — prove the honest path, break it on purpose, then measure the Pi.
Everything else is commentary.
