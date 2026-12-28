#!/usr/bin/env bash
# Pin the toolchain. Same versions on the development computer and on the Pi.
#
# Primary route: noirup + bbup (the upstream installers).
# Fallback route: download the release tarballs straight from github.com.
# The fallback matters on locked-down networks (some CI/sandbox/Pi setups can
# reach github.com but not raw.githubusercontent.com or the release-asset CDN)
# and documents exactly which pinned binaries you end up with.
set -euo pipefail
NOIR_VERSION="${NOIR_VERSION:-1.0.0}"
BB_VERSION="${BB_VERSION:-6.0.0}"

export PATH="$HOME/.nargo/bin:$HOME/.bb:$PATH"
mkdir -p "$HOME/.nargo/bin" "$HOME/.bb"

install_via_updaters() {
  curl -L https://raw.githubusercontent.com/noir-lang/noirup/main/install | bash
  curl -L https://raw.githubusercontent.com/AztecProtocol/aztec-packages/refs/heads/next/barretenberg/bbup/install | bash
  export PATH="$HOME/.nargo/bin:$HOME/.bb:$PATH"
  noirup -v "$NOIR_VERSION"
  # bbup picks the bb version that matches the installed nargo version.
  bbup
}

install_from_github_releases() {
  local os arch noir_asset bb_asset tmp
  case "$(uname -s)" in
    Linux)  os="linux" ;;
    Darwin) os="darwin" ;;
    *) echo "fallback: unsupported OS $(uname -s)" >&2; return 1 ;;
  esac
  case "$(uname -m)" in
    x86_64) arch="x86_64"; bb_asset="barretenberg-amd64-${os}.tar.gz" ;;
    arm64|aarch64) arch="aarch64"; bb_asset="barretenberg-arm64-${os}.tar.gz" ;;
    *) echo "fallback: unsupported arch $(uname -m)" >&2; return 1 ;;
  esac
  if [ "$os" = "linux" ]; then
    noir_asset="noir-${arch}-unknown-linux-gnu.tar.gz"
  else
    noir_asset="noir-${arch}-apple-darwin.tar.gz"
  fi

  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' RETURN
  echo "downloading noir v${NOIR_VERSION}: ${noir_asset}"
  curl -fL "https://github.com/noir-lang/noir/releases/download/v${NOIR_VERSION}/${noir_asset}" -o "$tmp/noir.tar.gz"
  echo "downloading bb v${BB_VERSION}: ${bb_asset}"
  curl -fL "https://github.com/AztecProtocol/barretenberg/releases/download/v${BB_VERSION}/${bb_asset}" -o "$tmp/bb.tar.gz"

  mkdir -p "$tmp/noir" "$tmp/bb"
  tar -xzf "$tmp/noir.tar.gz" -C "$tmp/noir"
  tar -xzf "$tmp/bb.tar.gz" -C "$tmp/bb"

  # Tarball layouts differ between releases: find the binary, don't assume a path.
  local nargo_bin bb_bin
  nargo_bin="$(find "$tmp/noir" -type f -name nargo | head -n 1)"
  bb_bin="$(find "$tmp/bb" -type f -name bb | head -n 1)"
  [ -n "$nargo_bin" ] || { echo "fallback: nargo binary not found in tarball" >&2; return 1; }
  [ -n "$bb_bin" ] || { echo "fallback: bb binary not found in tarball" >&2; return 1; }
  cp "$nargo_bin" "$HOME/.nargo/bin/nargo"
  cp "$bb_bin" "$HOME/.bb/bb"
  chmod +x "$HOME/.nargo/bin/nargo" "$HOME/.bb/bb"
}

if ! install_via_updaters; then
  echo "noirup/bbup route failed, falling back to direct GitHub release tarballs..." >&2
  install_from_github_releases
fi

export PATH="$HOME/.nargo/bin:$HOME/.bb:$PATH"
echo "nargo: $(nargo --version | head -1)"
echo "bb:    $(bb --version)"
echo "expected pinned: nargo ${NOIR_VERSION}, bb ${BB_VERSION} (bbup route: the bb matching nargo ${NOIR_VERSION})"
