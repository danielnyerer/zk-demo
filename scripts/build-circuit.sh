#!/usr/bin/env bash
# Compile the circuit and regenerate the pinned verification key.
# Run this on the development computer, then copy server/keys/vk to the verifier.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.bb:$HOME/.nargo/bin:$PATH"

echo "nargo: $(nargo --version | head -1)"
echo "bb:    $(bb --version)"

(cd circuit && nargo compile)
mkdir -p server/keys
bb write_vk -b circuit/target/record_proof.json -o server/keys
sha256sum server/keys/vk

echo "done: circuit/target/record_proof.json, server/keys/vk"
