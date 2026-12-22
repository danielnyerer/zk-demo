#!/usr/bin/env bash
# Pin the toolchain. Same versions on the development computer and on the Pi.
set -euo pipefail
NOIR_VERSION="${NOIR_VERSION:-1.0.0}"

curl -L https://raw.githubusercontent.com/noir-lang/noirup/main/install | bash
curl -L https://raw.githubusercontent.com/AztecProtocol/aztec-packages/refs/heads/next/barretenberg/bbup/install | bash

export PATH="$HOME/.nargo/bin:$HOME/.bb:$PATH"
noirup -v "$NOIR_VERSION"
# bbup picks the bb version that matches the installed nargo version.
bbup

echo "nargo: $(nargo --version | head -1)"
echo "bb:    $(bb --version)"
