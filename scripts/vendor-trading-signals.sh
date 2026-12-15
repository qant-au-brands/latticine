#!/usr/bin/env bash
# Copy trading-signals (MIT, https://github.com/bennycode/trading-signals) into
# vendor/trading-signals/ at an upstream release tag, unchanged.
#
#   scripts/vendor-trading-signals.sh 8.4.1
#
# The vendored copy is never edited by hand: our own indicators live in our own
# package and extend its exported base classes, so taking a newer upstream release
# is a re-run of this script with a new version.
set -euo pipefail

version="${1:?usage: $0 <version, e.g. 8.4.1>}"
tag="trading-signals@${version}"
repo="https://github.com/bennycode/trading-signals.git"
root="$(cd "$(dirname "$0")/.." && pwd)"
dest="${root}/vendor/trading-signals"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

git clone --quiet --depth 1 --branch "$tag" "$repo" "$tmp/upstream" 2>/dev/null
commit="$(git -C "$tmp/upstream" rev-parse HEAD)"
src="$tmp/upstream/packages/trading-signals"

rm -rf "$dest"
mkdir -p "$dest"
# Everything in the upstream package except its coding-agent notes.
(cd "$src" && tar --exclude ./CLAUDE.md -cf - .) | (cd "$dest" && tar -xf -)

cat > "$dest/UPSTREAM.md" <<EOF
# trading-signals, vendored

Unchanged copy of \`packages/trading-signals\` from $repo
at tag \`$tag\` (commit \`$commit\`), MIT licensed (see LICENSE in this folder).
Upstream's \`CLAUDE.md\` is left out. Do not edit these files: re-run
\`scripts/vendor-trading-signals.sh <version>\` to take a newer release.
EOF

echo "vendored $tag ($commit) into vendor/trading-signals"
