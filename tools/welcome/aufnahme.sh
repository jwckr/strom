#!/bin/bash
# bash tools/welcome/aufnahme.sh stills|clips --all|<shot> …
# Linux, from the repository root. Prints the new folder it writes to.
set -eu
MODE=${1:-}
case "$MODE" in stills|clips) shift ;; *) sed -n 2p "$0" >&2; exit 2 ;; esac
ids=$(node --input-type=module -e '
  import { choose } from "./tools/welcome/recording.mjs"
  console.log(choose(process.argv.slice(1)).map((s) => s.id).join(" "))' -- "$@")
mkdir -p .cache
OUT=$(mktemp -d "$PWD/.cache/auftakt-$MODE-XXXXXX")
echo "$OUT"
mkdir "$OUT/tmp"
# Chrome's socket paths have to stay short, even in a deep worktree.
export TMPDIR="/proc/$$/cwd/.cache/${OUT##*/}/tmp" XDG_CACHE_HOME="$OUT/tmp" __GL_SHADER_DISK_CACHE_PATH="$OUT/tmp"
export STROM_ASSETS="${STROM_ASSETS:-$PWD/public}" RAYON_NUM_THREADS=1
slot() {
  python3 tools/rides/gpu_job.py --wait 5400 --seconds 1200 "$OUT/gpu-$1.jsonl" nice -n14 /bin/bash -ec '
    unset DISPLAY
    export CHROME=chrome STROM_VULKAN=1
    node tools/rides/probe.mjs
    node tools/welcome/record.mjs "$@"
  ' bash "$OUT" "$MODE" "${@:2}"
}
if [ "$MODE" = stills ]; then slot stills $ids
# Every clip gets its own turn, so that others can use the graphics card in between.
else for id in $ids; do slot "$id" "$id"; done
fi
