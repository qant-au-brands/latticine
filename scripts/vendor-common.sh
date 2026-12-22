#!/usr/bin/env bash
# The steps the vendor scripts share. They read this file; it is not run by itself.
#
# A refresh takes a release tag only when it is at the commit expected, builds the new copy
# beside the old one, compares it with the package as published, and moves it into place last.
# Until that move, whatever goes wrong leaves the vendored folder as it was.
#
# A script sets these before it reads this file: name (the folder under vendor/), package (the
# name in the registry), repo, tag, version, commit and usage.

# Stops with a sentence.
stop() {
  echo "$*" >&2
  exit 1
}

# Fetches the tag, and stops unless it is at the commit expected. Leaves its files in $upstream
# and an empty folder for the new copy in $stage, beside the old copy.
begin() {
  [ -n "$version" ] && [ -n "$commit" ] || stop "$usage"
  case "$commit" in
    *[!0-9a-f]*) stop "The commit is given as all 40 characters of its hash, in lower case. $usage" ;;
  esac
  [ "${#commit}" -eq 40 ] || stop "The commit is given as all 40 characters of its hash, in lower case. $usage"

  root="$(cd "$(dirname "$0")/.." && pwd)"
  dest="$root/vendor/$name"
  stage="$root/vendor/.$name.new"
  old="$root/vendor/.$name.old"
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp" "$stage"' EXIT
  upstream="$tmp/upstream"

  # git says itself why a fetch failed. The tag is fetched by its full name, so that nothing
  # else of that name is taken, and read as the commit it stands for, which an annotated tag
  # is one step away from.
  git init --quiet "$upstream"
  git -C "$upstream" fetch --quiet --depth 1 "$repo" "refs/tags/$tag" ||
    stop "Tag $tag could not be fetched from $repo. vendor/$name is as it was."
  local found
  found="$(git -C "$upstream" rev-parse 'FETCH_HEAD^{commit}')"
  [ "$found" = "$commit" ] ||
    stop "Tag $tag of $repo is at commit $found, not at $commit as expected. A release tag does not move: find out why before taking it. vendor/$name is as it was."
  git -C "$upstream" -c advice.detachedHead=false checkout --quiet "$found"

  rm -rf "$stage"
  mkdir -p "$stage"
}

# Stops unless a folder holds each of the parts named: need <folder> <what it is> <part>...
need() {
  local where="$1" what="$2" part
  shift 2
  for part in "$@"; do
    [ -e "$where/$part" ] || stop "$what has no $part: the layout has changed since this script was written. vendor/$name is as it was."
  done
}

# Whether a file of the new copy is as the published one. The package file is compared as data,
# the commit that a publish writes into it aside; every other file byte for byte.
as_published() {
  case "$1" in
    */published/package/package.json)
      node -e '
        const fs = require("fs");
        const read = file => {
          const data = JSON.parse(fs.readFileSync(file, "utf8"));
          delete data.gitHead;
          return JSON.stringify(data);
        };
        process.exit(read(process.argv[1]) === read(process.argv[2]) ? 0 : 1);
      ' "$1" "$2"
      ;;
    *) cmp -s "$1" "$2" ;;
  esac
}

# The new copy against the package as published: the commit the registry gives for the version,
# and every published file that the copy also holds. With VENDOR_SKIP_REGISTRY=1 it is left out,
# for where there is no network, and the script says so.
compare() {
  if [ "${VENDOR_SKIP_REGISTRY:-}" = "1" ]; then
    echo "not compared with the published package (VENDOR_SKIP_REGISTRY=1)"
    return 0
  fi
  local head pack file same=0 differ=""
  head="$(npm view "$package@$version" gitHead)" ||
    stop "The registry could not be asked about $package@$version. vendor/$name is as it was. Where there is no network, VENDOR_SKIP_REGISTRY=1 leaves the comparison out."
  [ "$head" = "$commit" ] ||
    stop "The registry says $package@$version was published from commit ${head:-(none given)}, not from $commit. vendor/$name is as it was."
  mkdir "$tmp/published"
  (cd "$tmp/published" && npm pack "$package@$version" --silent > /dev/null) ||
    stop "The published package $package@$version could not be fetched. vendor/$name is as it was."
  tar -xzf "$tmp/published"/*.tgz -C "$tmp/published"
  pack="$tmp/published/package"
  while IFS= read -r file; do
    [ -f "$stage/$file" ] || continue
    if as_published "$pack/$file" "$stage/$file"; then same=$((same + 1)); else differ="$differ $file"; fi
  done < <(cd "$pack" && find . -type f | sed 's|^\./||' | sort)
  [ -z "$differ" ] || stop "The new copy is not as published in $package@$version, in:$differ. vendor/$name is as it was."
  [ "$same" -gt 0 ] || stop "The published package $package@$version and the new copy have no file in common, so nothing was compared. vendor/$name is as it was."
  echo "as published: $same files of $package@$version, and the commit the registry gives"
}

# Checks that the new copy holds the parts named, compares it with the published package, and
# only then moves it into the place of the old one.
finish() {
  need "$stage" "The new copy" "$@"
  compare
  rm -rf "$old"
  if [ -e "$dest" ]; then mv "$dest" "$old"; fi
  if ! mv "$stage" "$dest"; then
    if [ -e "$old" ]; then mv "$old" "$dest"; fi
    stop "The new copy could not be moved into place. vendor/$name is as it was."
  fi
  rm -rf "$old"
  echo "vendored $package $version ($commit) into vendor/$name"
}
