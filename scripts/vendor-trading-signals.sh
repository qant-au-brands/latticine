#!/usr/bin/env bash
# Copy trading-signals (MIT, https://github.com/bennycode/trading-signals) into
# vendor/trading-signals/ at an upstream release tag, unchanged.
#
#   scripts/vendor-trading-signals.sh 8.4.1 d05b4b5b134d4a44fa77142c62dac082861ac238
#
# The second argument is the commit the tag is expected to be at, in full. A tag that is
# anywhere else is not taken.
#
# The new copy is compared with the package as published before it takes the place of the
# old one; VENDOR_SKIP_REGISTRY=1 leaves that out, for where there is no network.
# The vendored copy is never edited by hand: our own indicators live in our own
# package and extend its exported base classes, so taking a newer upstream release
# is a re-run of this script with a new version and its commit.
set -euo pipefail

name="trading-signals"
package="trading-signals"
repo="https://github.com/bennycode/trading-signals.git"
version="${1:-}"
commit="${2:-}"
tag="trading-signals@${version}"
usage="usage: $0 <version> <commit>, such as $0 8.4.1 d05b4b5b134d4a44fa77142c62dac082861ac238"

. "$(dirname "$0")/vendor-common.sh"

begin
need "$upstream" "Upstream at tag $tag" packages/trading-signals
# Everything in the upstream package except its coding-agent notes.
(cd "$upstream/packages/trading-signals" && tar --exclude ./CLAUDE.md -cf - .) | (cd "$stage" && tar -xf -)

cat > "$stage/UPSTREAM.md" <<EOF
# trading-signals, vendored

Unchanged copy of \`packages/trading-signals\` from $repo
at tag \`$tag\` (commit \`$commit\`), MIT licensed (see LICENSE in this folder).
Upstream's \`CLAUDE.md\` is left out. Do not edit these files: re-run
\`scripts/vendor-trading-signals.sh <version> <commit>\` to take a newer release.
EOF

finish package.json LICENSE src
