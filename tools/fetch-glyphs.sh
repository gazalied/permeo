#!/usr/bin/env bash
set -euo pipefail

font_dir='dist/fonts/Noto Sans Regular'
mkdir -p "$font_dir"
origin='https://raw.githubusercontent.com/protomaps/basemaps-assets/028c18f713baecad011301ff7a69acc39bcc2ae7/fonts/Noto%20Sans%20Regular'
for range in 0-255 256-511 8192-8447; do
  curl --fail --silent --show-error --location --retry 3 --max-time 30 "$origin/$range.pbf" -o "$font_dir/$range.pbf"
done
curl --fail --silent --show-error --location --retry 3 --max-time 30 \
  'https://raw.githubusercontent.com/google/fonts/main/ofl/notosans/OFL.txt' -o dist/fonts/OFL-Noto-Sans.txt
