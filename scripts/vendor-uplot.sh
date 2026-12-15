#!/usr/bin/env bash
# Copy uPlot (MIT, https://github.com/leeoniya/uPlot) into vendor/uplot/ at an
# upstream release tag, unchanged.
#
#   scripts/vendor-uplot.sh 1.6.32
#
# Only the published package (package.json, README.md, LICENSE, dist/) and its
# source (src/) are kept; upstream's demos, benchmarks and images are left out.
# The vendored copy is never edited by hand: take a newer release by re-running
# this script with a new version.
set -euo pipefail

version="${1:?usage: $0 <version, e.g. 1.6.32>}"
tag="${version}"
repo="https://github.com/leeoniya/uPlot.git"
root="$(cd "$(dirname "$0")/.." && pwd)"
dest="${root}/vendor/uplot"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

git clone --quiet --depth 1 --branch "$tag" "$repo" "$tmp/upstream" 2>/dev/null
commit="$(git -C "$tmp/upstream" rev-parse HEAD)"

rm -rf "$dest"
mkdir -p "$dest"
(cd "$tmp/upstream" && tar -cf - package.json README.md LICENSE dist src) | (cd "$dest" && tar -xf -)

cat > "$dest/UPSTREAM.md" <<EOF
# uPlot, vendored

Unchanged copy of $repo at tag \`$tag\` (commit \`$commit\`), MIT licensed
(see LICENSE in this folder). Kept: package.json, README.md, LICENSE, dist/ and src/.
Left out: demos, benchmarks, docs and images. Do not edit these files: re-run
\`scripts/vendor-uplot.sh <version>\` to take a newer release.
EOF

echo "vendored uPlot $tag ($commit) into vendor/uplot"
