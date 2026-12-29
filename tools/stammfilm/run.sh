#!/bin/bash
set -eu
mkdir -p .cache
OUT=$(mktemp -d "$PWD/.cache/stamm-$1-XXXXXX")
echo "$OUT"
mkdir "$OUT/tmp"
export OUT TMPDIR="/proc/$$/cwd/.cache/${OUT##*/}/tmp" XDG_CACHE_HOME="$OUT/tmp" __GL_SHADER_DISK_CACHE_PATH="$OUT/tmp"
export STROM_ASSETS="$HOME/.cache/strom-assets" RAYON_NUM_THREADS=1
python3 tools/rides/gpu_job.py --wait 5400 --seconds 1150 "$OUT/gpu.jsonl" nice -n14 /bin/bash -ec '
 unset DISPLAY
 export CHROME=chrome STROM_VULKAN=1
 node tools/rides/probe.mjs
 node tools/stammfilm/render.mjs "$@"
' bash "$@"
