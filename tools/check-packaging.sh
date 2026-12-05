#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
source="$(realpath "${1:-$root/app}")"
version="${NODE8_VERSION:-8.16.2}"
case "$version" in
  8.9.4)  node_sha=68b94aac38cd5d87ab79c5b38306e34a20575f31a3ea788d117c20fffcca3370 ;;
  8.16.2) node_sha=88617a293f5828cc94ee99c94a43fbea12b989e34fe643fc14885a14748a8da6 ;;
  *) echo "Unsupported pinned Node 8 version: $version" >&2; exit 2 ;;
esac
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
fetch() {
  curl --proto '=https' --proto-redir '=https' -fsSL --retry 3 --connect-timeout 15 --max-time 90 "$1" -o "$2"
  echo "$3  $2" | sha256sum --check
}
pin='https://raw.githubusercontent.com/robertnisipeanu/mgu-store/mgu-deploy%400.8.35/tools'
fetch "$pin/oap_link.js" "$work/oap_link.js" 1384fc0ba838d06f2181484fd008a1f53f81aa2579e64d23f6097f9e3ab6d026
fetch "$pin/oap_pack.js" "$work/oap_pack.js" e777bf1c248d918d954c064ffb07d1b20bd9a9e3fdb51debeb1e3684241d83d9
node_file="node-v$version-linux-x64"
fetch "https://nodejs.org/dist/v$version/$node_file.tar.xz" "$work/node.tar.xz" "$node_sha"
tar -xJf "$work/node.tar.xz" -C "$work" "$node_file/bin/node"
node="$work/$node_file/bin/node"
mkdir "$work/out"
python3 "$root/tools/check-packaging.py" --source "$source" --catalog
"$node" "$root/tools/store-package.js" "$work" "$source" "$work/out"
rm "$work/out/second.src.tgz"
archives=("$work/out/"*.src.tgz)
archive="${archives[0]}"
python3 "$root/tools/check-packaging.py" --source "$source" --catalog \
  --archive "$archive" --linked "$work/out/NEVER-INSTALL-synthetic.tgz" \
  --published-source "$work/published.txt"
# Export only authored files, never the synthetic donor or linked archive.
if [ "$#" -ge 2 ]; then
  # Reuse the exact published bytes when checking an already-released version.
  if [ -s "$work/published.txt" ]; then
    archive="$(cat "$work/published.txt")"
  fi
  mkdir -p "$2"
  dest="$(realpath "$2")"
  target="$dest/$(basename "$archive")"
  if [ -e "$target" ]; then
    cmp "$archive" "$target" # same version must never be silently replaced
  else
    cp --no-clobber "$archive" "$target"
  fi
  (cd "$dest" && sha256sum "$(basename "$target")" > SHA256SUMS.txt)
fi
