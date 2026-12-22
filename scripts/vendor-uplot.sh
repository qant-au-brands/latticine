#!/usr/bin/env bash
# Copy uPlot (MIT, https://github.com/leeoniya/uPlot) into vendor/uplot/ at an
# upstream release tag, unchanged.
#
#   scripts/vendor-uplot.sh 1.6.32 e995b061e9fc5476a6d862cd2fb2ebc7452ca012
#
# The second argument is the commit the tag is expected to be at, in full. A tag that is
# anywhere else is not taken.
#
# Only the published package (package.json, README.md, LICENSE, dist/) and its
# source (src/) are kept; upstream's demos, benchmarks and images are left out.
# The new copy is compared with the package as published before it takes the place of the
# old one; VENDOR_SKIP_REGISTRY=1 leaves that out, for where there is no network.
# The vendored copy is never edited by hand: take a newer release by re-running
# this script with a new version and its commit.
set -euo pipefail

name="uplot"
package="uplot"
repo="https://github.com/leeoniya/uPlot.git"
version="${1:-}"
commit="${2:-}"
tag="${version}"
usage="usage: $0 <version> <commit>, such as $0 1.6.32 e995b061e9fc5476a6d862cd2fb2ebc7452ca012"

. "$(dirname "$0")/vendor-common.sh"

begin
need "$upstream" "Upstream at tag $tag" package.json README.md LICENSE dist src
(cd "$upstream" && tar -cf - package.json README.md LICENSE dist src) | (cd "$stage" && tar -xf -)

cat > "$stage/UPSTREAM.md" <<EOF
# uPlot, vendored

Unchanged copy of $repo at tag \`$tag\` (commit \`$commit\`), MIT licensed
(see LICENSE in this folder). Kept: package.json, README.md, LICENSE, dist/ and src/.
Left out: demos, benchmarks, docs and images. Do not edit these files: re-run
\`scripts/vendor-uplot.sh <version> <commit>\` to take a newer release.
EOF

finish package.json README.md LICENSE dist src
