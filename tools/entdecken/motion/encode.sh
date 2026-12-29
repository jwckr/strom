#!/bin/bash
# Encode only completed captures. Keep one encoder and a single worker on the recording machine.
set -eu
source_dir=${1:?capture directory}
lead_dir=${2:?approach directory with the same name}
out=${3:?new media directory}
name=$(basename "$source_dir")
case "$name" in
  *-wide) rate=6200k ;;
  *-tall) rate=5100k ;;
  *) exit 2 ;;
esac
test -s "$source_dir/449.jpg"
test -s "$lead_dir/019.jpg"
graph=$(node --experimental-strip-types "$(dirname "$0")/loop.mjs" "$source_dir:$lead_dir")
mkdir -p "$out"
nice -n18 ffmpeg -hide_banner -loglevel error -nostdin -n -filter_complex_threads 1 \
  -threads 1 -framerate 30 -start_number 0 -i "$source_dir/%03d.jpg" \
  -threads 1 -framerate 30 -start_number 0 -i "$lead_dir/%03d.jpg" \
  -filter_complex "$graph" -map '[film]' -frames:v 450 \
  -threads 1 -c:v libx264 -preset fast -crf 19 -maxrate "$rate" -bufsize 7500k -g 60 \
  -colorspace bt709 -color_range tv -color_trc iec61966-2-1 -color_primaries bt709 -an -movflags +faststart "$out/$name.mp4"
