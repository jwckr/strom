#!/bin/bash
set -eu
export STROM_ASSETS="${STROM_ASSETS:-$PWD/public}"
case "${1:-}" in
  scout|render|render-wide|render-tall|lead|survey)
    (cd "$STROM_ASSETS/panorama" && nice -n18 sha256sum --quiet -c "$OLDPWD/tools/entdecken/media.sha256") ;;
  review) test "$#" -ge 3 ;;
  *) echo 'Usage: run.sh survey|scout|render|lead SCENE... or review MEDIA CAPTURE...' >&2; exit 2 ;;
esac
mkdir -p .cache
OUT=$(mktemp -d "$PWD/.cache/move-XXXXXX")
echo "$OUT"
mkdir "$OUT/tmp"
export OUT XDG_CACHE_HOME="$OUT/tmp" __GL_SHADER_DISK_CACHE_PATH="$OUT/tmp"
export RAYON_NUM_THREADS=1
python3 tools/rides/gpu_job.py --wait 5400 --seconds 1150 "$OUT/gpu.jsonl" nice -n14 /bin/bash -ec '
  unset DISPLAY
  export TMPDIR="/proc/$$/cwd/.cache/${OUT##*/}/tmp"
  export CHROME=chrome STROM_VULKAN=1
  unset SOFTWARE
  node tools/rides/probe.mjs
  if [[ "$1" == review ]]; then
    shift
    node tools/entdecken/motion/review.mjs "$@"
  else
    node --experimental-strip-types tools/entdecken/motion/render.mjs "$@"
  fi
' bash "$@"
